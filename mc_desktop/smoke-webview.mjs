// Executed against the temporary WebView2 profile created by smoke-windows.ps1.
import { setTimeout as sleep } from 'node:timers/promises';

const deadline = Date.now() + 60_000;
let page;
while (!page && Date.now() < deadline) {
  try {
    const pages = await (await fetch('http://127.0.0.1:9223/json/list')).json();
    page = pages.find(item => item.type === 'page' && item.url.startsWith('https://tauri.localhost/'));
  } catch { /* WebView2 has not started listening yet. */ }
  if (!page) await sleep(400);
}
if (!page) throw new Error('WebView2 did not open the bundled application');
const socket = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  socket.addEventListener('open', resolve, { once: true });
  socket.addEventListener('error', reject, { once: true });
});
const stage = process.argv[2];
const checks = {
  ready: `document.querySelector('main [contenteditable="true"]') !== null`,
  'new-page': `document.querySelector('main [aria-label="页面标题"]')?.value === '新建页面'`,
  search: `[...document.querySelectorAll('input')].some(input => input.placeholder.includes('搜索'))`,
};
if (!Object.hasOwn(checks, stage)) throw new Error('Unknown UI check');
const expression = `(async () => {
  for (let attempt = 0; attempt < 200; attempt++) {
    if (${checks[stage]}) return true;
    await new Promise(done => setTimeout(done, 100));
  }
  return false;
})()`;
try {
  const result = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Workspace UI check timed out')), 30_000);
    socket.addEventListener('message', ({ data }) => {
      const response = JSON.parse(data);
      if (response.id !== 1) return;
      clearTimeout(timer);
      resolve(response.result?.result?.value);
    });
    socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }));
  });
  if (result !== true) throw new Error('Workspace UI check failed: ' + stage);
  console.log('Verified installed Windows UI:', stage);
} finally {
  socket.close();
}
