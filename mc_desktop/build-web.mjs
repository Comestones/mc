import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const webRoot = fileURLToPath(new URL('../mc_web/', import.meta.url));
const env = {
  ...process.env,
  // The generic installer opens a local workspace even if the web developer uses .env.local.
  VITE_API_URL: process.env.MC_DESKTOP_API_URL || '',
  // Resolve /ws from the selected team server when a user switches accounts.
  VITE_COLLABORATION_URL: '',
};
if (env.VITE_API_URL) {
  const endpoint = new URL(env.VITE_API_URL);
  if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password ||
      endpoint.pathname !== '/' || endpoint.search || endpoint.hash) {
    throw new Error('MC_DESKTOP_API_URL must be an HTTPS origin, for example https://mc.example.com');
  }
  env.VITE_API_URL = endpoint.origin;
}
for (const args of [
  ['node_modules/typescript/bin/tsc'],
  ['node_modules/vite/bin/vite.js', 'build', '--outDir', '../mc_desktop/dist', '--emptyOutDir'],
]) {
  const result = spawnSync(process.execPath, args, { cwd: webRoot, env, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
