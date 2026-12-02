import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { randomBytes } from 'node:crypto';

const run = promisify(execFile);
export async function startTestPostgres() {
  const platform = process.platform === 'win32' ? 'windows' : process.platform;
  const binaries = process.env.MC_TEST_PG_BIN;
  const suffix = process.platform === 'win32' ? '.exe' : '';
  const { initdb, pg_ctl } = binaries
    ? { initdb: path.join(binaries, 'initdb' + suffix), pg_ctl: path.join(binaries, 'pg_ctl' + suffix) }
    : await import(`@embedded-postgres/${platform}-${process.arch}`);
  const port = await new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close(() => resolve(port)); });
  });
  const directory = await mkdtemp(path.join(tmpdir(), 'mc-test-pg-'));
  const data = path.join(directory, 'data'), pwfile = path.join(directory, 'password');
  const password = randomBytes(24).toString('hex');
  const exec = (binary, args) => run(binary, args, {timeout: 30000, windowsHide: true});
  const socket = process.platform === 'win32' ? '' : " -k '" + directory.replaceAll("'", "'\\''") + "'";
  const options = '-h 127.0.0.1 -p ' + port + ' -c max_connections=30' + socket;
  let started = false;
  async function start() {
    await exec(pg_ctl, ['start','-D',data,'-l',path.join(directory,'server.log'),'-o',options,'-w','-t','20']);
    started = true;
  }
  async function stop(mode) {
    if (!started) return;
    await exec(pg_ctl, ['stop','-D',data,'-m',mode,'-w','-t','15']);
    started = false;
  }
  try {
    await writeFile(pwfile, password, {mode:0o600});
    await exec(initdb, ['-D',data,'-U','mc_test','--pwfile',pwfile,'--encoding=UTF8','--locale=C','--auth=scram-sha-256']);
    await rm(pwfile);
    await start();
  } catch (error) {
    await stop('fast');
    await rm(directory, {recursive:true, force:true});
    throw error;
  }
  return { postgres:{ start, stop:() => stop('immediate') }, url:`postgresql://mc_test:${password}@127.0.0.1:${port}/postgres`,
    async stop() { await stop('fast'); await rm(directory,{recursive:true,force:true,maxRetries:10,retryDelay:100}); } };
}
