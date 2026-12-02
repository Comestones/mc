import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { cp, mkdir, mkdtemp, readdir, rename, rm } from 'node:fs/promises';

const web = fileURLToPath(new URL('../mc_web/', import.meta.url));
const data = fileURLToPath(new URL('../.mc-site/', import.meta.url));
const target = join(data, 'web');
await mkdir(data, {recursive:true, mode:0o700});
const staging = await mkdtemp(join(data, 'web-build-'));
const env = {...process.env, VITE_API_URL:'/', VITE_COLLABORATION_URL:'/ws'};
try {
  for (const args of [['node_modules/typescript/bin/tsc'],['node_modules/vite/bin/vite.js','build','--outDir',staging]]) {
    const result = spawnSync(process.execPath, args, {cwd:web,env,stdio:'inherit'});
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error('Web build failed (' + result.status + ')');
  }
  await mkdir(target,{recursive:true});
  // Publish content-addressed chunks first so already-open browser sessions can finish loading.
  for (const entry of await readdir(staging)) {
    if (entry !== 'index.html') await cp(join(staging,entry),join(target,entry),{recursive:true});
  }
  await rename(join(staging,'index.html'),join(target,'index.html'));
} finally { await rm(staging,{recursive:true,force:true}); }
