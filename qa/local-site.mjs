// Isolated Linux preview using PostgreSQL, MinIO and Nginx. Compose is the deployment entry point.
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { existsSync } from 'node:fs';
import { mkdir, writeFile, readFile, mkdtemp, rm, chmod } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import net from 'node:net';

const root = fileURLToPath(new URL('..', import.meta.url));
const load = createRequire(new URL('../mc_sync/package.json', import.meta.url));
const { Client } = load('pg');
const { S3Client, HeadBucketCommand, CreateBucketCommand } = load('@aws-sdk/client-s3');
const run = promisify(execFile);
const toolFile = join(root, '.mc-site', 'tools.json');
const tools = existsSync(toolFile) ? JSON.parse(await readFile(toolFile, 'utf8')) : {};
const check = process.argv.includes('--check');
const data = check ? await mkdtemp(join(tmpdir(), 'mc-release-')) : resolve(process.env.MC_SITE_DATA || join(root, '.mc-site'));
const port = Number(process.env.MC_SITE_PORT || (check ? 3084 : 3080));
const api = port + 100, sql = port + 200, s3 = port + 300, consolePort = port + 400;
const origin = 'http://127.0.0.1:' + port;
const pgBin = process.env.MC_PG_BIN || tools.postgresBin;
const bin = name => pgBin ? join(pgBin, name) : name;
const dist = resolve(process.env.MC_SITE_DIST || join(root, '.mc-site', 'web'));
const children = [];
let stopped = false;
const stop = async () => {
  stopped = true;
  for (const child of children.reverse()) {
    if (child.exitCode !== null || child.signalCode !== null || !child.pid) continue;
    const done = new Promise(resolve => child.once('exit', resolve));
    child.kill(child.mcName === 'postgres' ? 'SIGINT' : 'SIGTERM');
    const deadline = setTimeout(() => child.kill('SIGKILL'), 10000);
    try { await done; } finally { clearTimeout(deadline); }
  }
};

let failed;
let signal;
const finish = new Promise(resolve => { signal = resolve; });
process.once('SIGINT', () => { stopped = true; signal(); });
process.once('SIGTERM', () => { stopped = true; signal(); });
function service(name, command, args, options = {}) {
  const child = spawn(command, args, { stdio: ['ignore', 'inherit', 'inherit'], ...options });
  child.mcName = name;
  children.push(child);
  const fail = () => { if (!stopped) { failed = new Error(name + ' stopped unexpectedly'); signal(); } };
  child.once('error', fail); child.once('exit', fail);
  return child;
}
async function waitFor(name, probe) {
  for (let attempt = 0; attempt < 120; attempt++) {
    if (failed || stopped) throw failed || new Error('Stopping');
    try { if (await probe()) return; } catch { /* services can take time to bind */ }
    await delay(250);
  }
  throw new Error(name + ' did not become ready');
}
async function free(p) {
  const server = net.createServer();
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(p, '127.0.0.1', resolve); });
  await new Promise(resolve => server.close(resolve));
}
try {
  if (!existsSync(join(dist, 'index.html'))) throw new Error('Build mc_web with VITE_API_URL=/ into MC_SITE_DIST first');
  for (const p of [port, api, sql, s3, consolePort]) await free(p);
  await mkdir(data, { recursive: true, mode: 0o700 });
  await chmod(data, 0o700);
  const configFile = join(data, 'private.json'), setupFile = join(data, 'setup-token');
  const random = () => randomBytes(32).toString('hex');
  if (!existsSync(configFile)) {
    await writeFile(configFile, JSON.stringify({pg:random(),auth:random(),s3:random(),setup:random()}), {mode:0o600,flag:'wx'});
  }
  const secrets = JSON.parse(await readFile(configFile, 'utf8'));
  await writeFile(setupFile, secrets.setup + '\n', {mode:0o600});
  const dbDir = join(data, 'postgres');
  if (!existsSync(join(dbDir, 'PG_VERSION'))) {
    const pwfile = join(data, 'init-pw');
    await writeFile(pwfile, secrets.pg + '\n', {mode:0o600});
    try { await run(bin('initdb'), ['-D',dbDir,'-U','mc','--pwfile='+pwfile,'--auth=scram-sha-256','--encoding=UTF8','--no-locale']); }
    finally { await rm(pwfile, {force:true}); }
  }
  service('postgres', bin('postgres'), ['-D',dbDir,'-h','127.0.0.1','-p',String(sql),'-k',data]);
  const databaseUrl = 'postgresql://mc:' + secrets.pg + '@127.0.0.1:' + sql + '/postgres';
  await waitFor('PostgreSQL', async () => {
    const client = new Client({connectionString: databaseUrl, connectionTimeoutMillis: 1000});
    try { await client.connect(); await client.query('SELECT 1'); return true; } finally { await client.end(); }
  });
  const endpoint = 'http://127.0.0.1:' + s3, bucket = 'mc-attachments', accessKeyId = 'mc-local';
  service('MinIO', process.env.MC_MINIO_BIN || tools.minio || 'minio', ['server','--quiet',join(data,'objects'),'--address','127.0.0.1:'+s3,'--console-address','127.0.0.1:'+consolePort],
    {env:{...process.env, MINIO_ROOT_USER:accessKeyId, MINIO_ROOT_PASSWORD:secrets.s3, MINIO_BROWSER:'off'}});
  await waitFor('MinIO', async () => (await fetch(endpoint + '/minio/health/ready')).ok);
  const client = new S3Client({endpoint,region:'us-east-1',forcePathStyle:true,credentials:{accessKeyId,secretAccessKey:secrets.s3}});
  try {
    try { await client.send(new HeadBucketCommand({Bucket:bucket})); }
    catch (error) { if (error.$metadata?.httpStatusCode !== 404) throw error; await client.send(new CreateBucketCommand({Bucket:bucket})); }
  } finally { client.destroy(); }
  service('mc_sync', process.execPath, [join(root,'mc_sync/src/index.mjs')], {env:{...process.env, MC_SYNC_HOST:'127.0.0.1',MC_SYNC_PORT:String(api),
    MC_AUTH_MODE:'required',MC_AUTH_SECRET:secrets.auth,MC_SETUP_TOKEN:secrets.setup,MC_SYNC_DATABASE_URL:databaseUrl,MC_SYNC_ORIGINS:origin,
    MC_S3_ENDPOINT:endpoint,MC_S3_REGION:'us-east-1',MC_S3_BUCKET:bucket,MC_S3_ACCESS_KEY_ID:accessKeyId,MC_S3_SECRET_ACCESS_KEY:secrets.s3,MC_S3_FORCE_PATH_STYLE:'true'}});
  await waitFor('mc_sync', async () => (await fetch('http://127.0.0.1:' + api + '/healthz')).ok);
  const config = join(data, 'nginx.conf');
  if (/["$\\\r\n]/.test(dist + data)) throw new Error('Unsupported path characters for local Nginx');
  const deployment = await readFile(new URL('../mc_web/nginx.conf',import.meta.url),'utf8');
  const routes = deployment.replace('listen 8080;', 'listen 127.0.0.1:' + port + ';')
    .replace('root /usr/share/nginx/html;', 'root "' + dist + '";')
    .replace('http://sync:1234', 'http://127.0.0.1:' + api);
  await writeFile(join(data, 'site.conf'), routes);
  const template = await readFile(new URL('./preview-nginx.conf',import.meta.url),'utf8');
  await writeFile(config, template.replaceAll('@DATA@', data).replaceAll('@DIST@',dist).replaceAll('@API@',String(api)).replaceAll('@PORT@',String(port)));
  service('Nginx', process.env.MC_NGINX_BIN || tools.nginx || 'nginx', ['-p',data,'-c',config,'-g','daemon off;']);
  await waitFor('website', async () => (await fetch(origin + '/api/setup')).ok);
  console.log('Website ready: ' + origin + '/');
  if (check) {
    await run(process.execPath, [join(root,'qa/website.mjs')], {env:{...process.env,MC_QA_URL:origin,MC_QA_BROWSER:process.env.MC_QA_BROWSER || tools.browser,MC_QA_SETUP_TOKEN:secrets.setup},timeout:360000})
      .then(({stdout}) => process.stdout.write(stdout)).catch(error => { throw new Error(error.stdout + '\n' + error.stderr); });
  } else {
    console.log('First administrator setup key: ' + setupFile);
    await finish;
    if (failed) throw failed;
  }
} finally {
  await stop();
  if (check) await rm(data, {recursive:true, force:true});
}
