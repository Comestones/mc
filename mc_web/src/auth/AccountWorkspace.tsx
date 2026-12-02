import { useEffect, useRef, useState } from 'react';
import App from '../App';
import { openDirectory } from './workspaceDirectory';

type Props = { base: string; workspace: { id: string; name: string }; userId: string; displayName:string; accessToken: string; onClose: () => void };

export default function AccountWorkspace({ base, workspace, userId, displayName, accessToken, onClose }: Props) {
  const token = useRef(accessToken), exit = useRef(onClose);
  token.current = accessToken; exit.current = onClose;
  const directory = useRef<ReturnType<typeof openDirectory>>();
  const [ready, setReady] = useState(false), [notice, setNotice] = useState(''), [retry, setRetry] = useState(0);
  const [leaving, setLeaving] = useState(false);
  useEffect(() => {
    let mounted = true;
    setReady(false); setNotice('');
    const current = openDirectory(base, userId, workspace, () => token.current, setNotice, () => exit.current(), displayName);
    directory.current = current;
    let interval: ReturnType<typeof setInterval> | undefined;
    const refresh = () => { void current.refresh().catch(current.failed); };
    void current.ready.then(() => {
      if (!mounted) return;
      setReady(true);
      interval = setInterval(refresh, 15000);
      window.addEventListener('online', refresh);
      window.addEventListener('focus', refresh);
    }).catch(error => { if (mounted) current.failed(error); });
    return () => { mounted = false; clearInterval(interval); window.removeEventListener('online', refresh); window.removeEventListener('focus', refresh); current.close(); };
  }, [base, userId, displayName, workspace.id, workspace.name, retry]);
  async function leave() {
    if (!ready) return onClose();
    setLeaving(true);
    try { await directory.current?.leave(); onClose(); }
    catch { setNotice('目录更改尚未同步，请恢复连接后再离开工作区。'); }
    finally { setLeaving(false); }
  }
  return <div className="flex h-screen flex-col">
    <div className="flex shrink-0 items-center gap-4 border-b bg-slate-50 px-4 py-1.5 text-sm text-slate-800">
      <button type="button" disabled={leaving} onClick={leave} className="text-blue-700">返回账户</button>
      {notice && <span role="alert">{notice} <button type="button" onClick={() => ready ? void directory.current?.refresh().catch(directory.current.failed) : setRetry(value => value + 1)} className="underline">重试</button></span>}
    </div>
    {ready ? <div className="min-h-0 flex-1 [&>div]:h-full"><App /></div> : <p role="status" className="p-6">正在读取工作区目录…</p>}
  </div>;
}
