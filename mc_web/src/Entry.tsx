import React, { useState } from 'react';
import { desktopServer, isDesktop } from './auth/desktopServer';

const LocalApp = React.lazy(() => import('./App'));
const SetupApp = React.lazy(() => import('./auth/SetupApp'));
const serverKey = 'mc.desktop.server';
function initialServer() {
  if (isDesktop()) {
    const saved = localStorage.getItem(serverKey);
    if (saved !== null) { try { return saved ? desktopServer(saved) : ''; } catch { return ''; } }
  }
  return import.meta.env.VITE_API_URL || '';
}
export default function Entry() {
  const [url] = useState(initialServer);
  const [settings, setSettings] = useState(false);
  const [input, setInput] = useState(url);
  const [error, setError] = useState('');
  async function switchServer(value: string) {
    try {
      const next = value ? desktopServer(value) : '';
      if (next !== url) {
        if (!url) {
          const { useWorkspaceStore } = await import('./store/useWorkspaceStore');
          await useWorkspaceStore.getState().saveToStorage();
        }
        localStorage.setItem(serverKey, next);
        window.location.reload();
      } else setSettings(false);
    } catch { setError('请输入有效的 HTTPS 网站地址。'); }
  }
  const desktop = isDesktop();
  return <div className={desktop ? 'flex h-screen flex-col' : undefined}>
    {desktop && <div className="flex items-center justify-end gap-3 border-b bg-slate-50 px-4 py-1 text-xs text-slate-800">
      <span>{url || '本地工作区'}</span>
      <button type="button" className="text-blue-700" onClick={() => { setSettings(!settings); setError(''); }}>服务器设置</button>
    </div>}
    {settings && <form onSubmit={event => { event.preventDefault(); void switchServer(input); }} className="flex flex-wrap items-end gap-3 border-b p-3 text-sm">
      <label>工作区网站地址<input type="url" required className="ml-2 rounded border p-1" placeholder="https://mc.example.com" value={input} onChange={event => setInput(event.target.value)} /></label>
      <button className="rounded bg-blue-700 px-2 py-1 text-white">连接</button>
      <button type="button" onClick={() => void switchServer('')}>打开本地工作区</button>
      {error && <span role="alert">{error}</span>}
    </form>}
    <div className={desktop ? 'min-h-0 flex-1 overflow-auto [&>div]:h-full' : undefined}><React.Suspense fallback={<div role="status" className="p-8">正在加载 mc…</div>}>
      {url ? <SetupApp key={url} url={url} /> : <LocalApp />}
    </React.Suspense></div>
  </div>;
}
