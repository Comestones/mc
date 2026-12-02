import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { S3Client, CreateBucketCommand, ListObjectsV2Command } from '@aws-sdk/client-s3';
import * as Y from 'yjs';
import pgClient from 'pg';
import { startTestPostgres } from './postgresHarness.mjs';
import { createSyncServer, listenSyncServer } from '../src/server.mjs';

let pg, server, minio, stopped, directory, s3, workspace, token, otherToken, sqlPool;
const bucket = 'mc-test-attachments';
const credentials = {accessKeyId:'mc-test',secretAccessKey:randomBytes(32).toString('hex')};
const setupToken = randomBytes(32).toString('hex');
async function address() {
  const socket = net.createServer();
  socket.listen(0,'127.0.0.1'); await once(socket,'listening');
  const { port } = socket.address(); socket.close(); await once(socket,'close');
  return '127.0.0.1:' + port;
}
function api(url, options = {}) {
  return fetch(server.httpURL + url, { ...options, headers: { Authorization:'Bearer '+token, ...options.headers } });
}
function post(url, data) {
  return api(url, {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(data)});
}
const documents = () => '/api/workspaces/' + workspace + '/documents';
const attachments = () => '/api/workspaces/' + workspace + '/attachments';
before(async () => {
  const host = await address();
  directory = await mkdtemp(path.join(tmpdir(),'mc-test-minio-'));
  minio = spawn(process.env.MC_TEST_MINIO_BIN || 'minio', ['server', directory, '--address',host, '--console-address',await address()],
    {stdio:'ignore', env:{...process.env,MINIO_ROOT_USER:credentials.accessKeyId, MINIO_ROOT_PASSWORD:credentials.secretAccessKey}});
  stopped = once(minio,'exit').catch(() => {});
  const endpoint = 'http://' + host;
  let ready = false;
  for (let attempt = 0; attempt < 160; attempt++) {
    if (minio.exitCode !== null || !minio.pid) throw new Error('Install the MinIO server or set MC_TEST_MINIO_BIN');
    if (await fetch(endpoint+'/minio/health/ready').then(res => res.ok, () => false)) { ready = true; break; }
    await delay(100);
  }
  assert.ok(ready,'MinIO startup');
  const config = {endpoint, region:'us-east-1', forcePathStyle:true, credentials};
  s3 = new S3Client(config);
  await s3.send(new CreateBucketCommand({Bucket:bucket}));
  pg = await startTestPostgres();
  server = await listenSyncServer(createSyncServer({port:0, databaseUrl:pg.url,authMode:'required',authSecret:randomBytes(32).toString('hex'),setupToken,s3:{...config,bucket}}));
  const login = {email:'files@example.test', password:'test-asset-password-2026'};
  await server.auth.setup({...login,displayName:'测试',workspaceName:'附件测试',setupToken});
  token = (await server.auth.login(login.email,login.password)).accessToken;
  const me = await (await api('/api/me')).json(); workspace = me.workspaces[0].id;
  sqlPool = new pgClient.Pool({connectionString:pg.url});
  const other = (await sqlPool.query(`INSERT INTO mc_users (id,email,password_hash,display_name)
    SELECT gen_random_uuid(),'other@example.test',password_hash,'另一成员' FROM mc_users WHERE email=$1 RETURNING id`,[login.email])).rows[0].id;
  await sqlPool.query("INSERT INTO mc_workspaces (id,name,created_by) VALUES ('other','另一个空间',$1)",[other]);
  await sqlPool.query("INSERT INTO mc_memberships (workspace_id,user_id,role) VALUES ('other',$1,'owner')",[other]);
  otherToken = (await server.auth.login('other@example.test',login.password)).accessToken;
});
after(async () => {
  try { await server?.destroy(); await sqlPool?.end(); await pg?.stop(); }
  finally {
    s3?.destroy();
    if (minio?.pid && minio.exitCode === null) { minio.kill(); await stopped; }
    if (directory) await rm(directory,{recursive:true, force:true});
  }
});
test('directory includes only the active member count, also when the workspace has no documents', async () => {
  const directory = async () => (await api(documents())).json();
  assert.deepEqual(await directory(), {documents:[], memberCount:1});
  const other = (await server.auth.authenticate(otherToken)).userId;
  await sqlPool.query("INSERT INTO mc_memberships (workspace_id,user_id,role) VALUES ($1,$2,'editor')", [workspace,other]);
  try {
    assert.deepEqual(await directory(), {documents:[], memberCount:2});
    await sqlPool.query('UPDATE mc_users SET disabled_at=now() WHERE id=$1',[other]);
    assert.deepEqual(await directory(), {documents:[], memberCount:1});
  } finally {
    await sqlPool.query('UPDATE mc_users SET disabled_at=NULL WHERE id=$1',[other]);
    await sqlPool.query('DELETE FROM mc_memberships WHERE workspace_id=$1 AND user_id=$2',[workspace,other]);
  }
  const forbidden = await api(documents(), {headers:{Authorization:'Bearer '+otherToken}});
  assert.equal(forbidden.status,403);
  assert.deepEqual(await forbidden.json(), {error:'Forbidden'});
});
test('member registers/discovers page and database, reads stored state, merges metadata and soft deletes',async () => {
  const page = {kind:'page',id:'meeting',title:'第一次会议', icon:'📝'};
  const first = await post(documents(),page); assert.equal(first.status,200);
  const created = (await first.json()).document; assert.equal(created.title,page.title); assert.ok(created.createdAt > 0);
  const second = await post(documents(),{kind:'database',id:'tasks'}); assert.equal(second.status,200);
  const modified = await (await post(documents(),{...page,coverImage:'/covers/sea.webp'})).json();
  assert.equal(modified.document.coverImage,'/covers/sea.webp'); assert.equal(modified.document.createdAt,created.createdAt);
  const index = await (await api(documents())).json(); assert.deepEqual(index.documents.map(d=>d.id),['meeting','tasks']); assert.equal(index.memberCount,1);
  const statePath = documents() + '/page/meeting/state';
  assert.equal((await api(statePath)).status,204);
  assert.equal((await api(documents(),{headers:{Authorization:'Bearer '+otherToken}})).status,403);
  assert.equal((await api(statePath,{headers:{Authorization:'Bearer '+otherToken}})).status,403);
  const snapshot = new Y.Doc(); snapshot.getMap('page').set('schema',1); snapshot.getMap('page').set('title','保存状态');
  await server.persistence.store.save('mc/v1/'+workspace+'/meeting',Y.encodeStateAsUpdate(snapshot)); snapshot.destroy();
  const response = await api(statePath); assert.equal(response.status,200);
  const recovered = new Y.Doc(); Y.applyUpdate(recovered,new Uint8Array(await response.arrayBuffer()));
  assert.equal(recovered.getMap('page').get('title'),'保存状态'); recovered.destroy();
  assert.equal((await api(documents()+'/page/meeting',{method:'DELETE'})).status,200);
  assert.equal((await post(documents(),page)).status,410);
  assert.equal((await api(statePath)).status,403);
});
test('real private MinIO stores uploaded bytes, supports authenticated download and isolates workspaces',async () => {
  const bytes = randomBytes(196609), filename='会议 报告.pdf';
  const result = await api(attachments()+'?name='+encodeURIComponent(filename),{method:'POST',body:bytes,headers:{'Content-Type':'application/pdf'}});
  assert.equal(result.status,200); const item = await result.json();
  assert.equal(item.size,bytes.length); assert.equal(item.name,filename);
  const listed = await s3.send(new ListObjectsV2Command({Bucket:bucket}));
  assert.equal(listed.Contents[0].Key,'workspaces/'+workspace+'/'+item.id);
  const response = await api(attachments()+'/'+item.id);
  assert.equal(response.status,200); assert.equal(response.headers.get('content-type'),'application/pdf');
  assert.match(response.headers.get('content-disposition'),/^attachment;/);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()),bytes);
  const sameItemOtherSpace = attachments().replace(workspace,'other')+'/'+item.id;
  assert.equal((await api(sameItemOtherSpace)).status,403);
  assert.equal((await api(attachments()+'/'+item.id,{headers:{Authorization:'Bearer '+otherToken}})).status,403);
  assert.equal((await api(sameItemOtherSpace,{headers:{Authorization:'Bearer '+otherToken}})).status,404);
  assert.equal((await api(attachments()+'/'+item.id, {headers:{Authorization:''}})).status,401);
  assert.equal((await api(attachments()+'/'+item.id,{headers:{Origin:'https://other.test'}})).status,403);
  const missing = await api(attachments()+'/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'); assert.equal(missing.status,404);
});
test('oversized uploads are rejected and leave bucket contents unchanged',async () => {
  const previous = (await s3.send(new ListObjectsV2Command({Bucket:bucket}))).KeyCount;
  const response = await api(attachments()+'?name=too-large.bin', {method:'POST',body:Buffer.alloc(20*1024*1024+1)});
  assert.equal(response.status,413);
  assert.equal((await s3.send(new ListObjectsV2Command({Bucket:bucket}))).KeyCount,previous);
});

test('failed SQL registration rolls back a successful object upload', async () => {
  const list = async () => (await s3.send(new ListObjectsV2Command({Bucket:bucket}))).KeyCount;
  const previous = await list();
  await sqlPool.query(`CREATE FUNCTION fail_test_attachment() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'Simulated failure'; END $$;
    CREATE TRIGGER fail_test_attachment BEFORE INSERT ON mc_attachments FOR EACH ROW EXECUTE FUNCTION fail_test_attachment()`);
  try {
    const failed = await api(attachments()+'?name=retry.txt',{method:'POST',body:'retry'});
    assert.equal(failed.status,503);
    assert.equal(await list(),previous);
  } finally {
    await sqlPool.query('DROP TRIGGER fail_test_attachment ON mc_attachments; DROP FUNCTION fail_test_attachment()');
  }
  assert.equal((await api(attachments()+'?name=retry.txt',{method:'POST',body:'retry'})).status,200);
  assert.equal(await list(),previous+1);
});
