import { useEffect, useRef, useState } from 'react';
import { download, requireWorkspace, workspaceIdentity } from '../assets/attachments';

export function TransferMenu({ pageId }: { pageId: string }) {
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const job = useRef<AbortController>();
  useEffect(() => {
    setStatus(''); setBusy(false);
    return () => { job.current?.abort(); job.current = undefined; };
  }, [pageId]);
  async function run(action: 'page' | 'workspace' | File) {
    if (job.current) return;
    const controller = new AbortController();
    job.current = controller;
    const identity = workspaceIdentity();
    setBusy(true); setStatus('正在处理…');
    try {
      if (typeof action !== 'string') {
        const { importFile } = await import('./importFiles');
        await importFile(action, controller.signal);
      } else {
        const { exportPage, backupWorkspace } = await import('./exportFiles');
        const file = action === 'page' ? await exportPage(pageId, controller.signal) : await backupWorkspace(controller.signal);
        requireWorkspace(identity);
        if (controller.signal.aborted) return;
        download(file.blob, file.filename);
      }
      if (!controller.signal.aborted) setStatus('已完成');
    } catch (e) {
      if (!controller.signal.aborted) setStatus(e instanceof Error ? e.message : '文件处理失败。');
    } finally {
      if (job.current === controller) { job.current = undefined; setBusy(false); }
    }
  }
  return <details className="relative inline-block text-xs">
    <summary className="cursor-pointer">导入与导出</summary>
    <div className="absolute right-0 z-30 mt-2 grid w-44 gap-3 rounded border bg-white p-3 text-slate-800 shadow-lg dark:bg-slate-900 dark:text-white">
      <label className="cursor-pointer focus-within:underline">导入 Markdown 或 CSV
        <input type="file" className="sr-only" accept=".md,.markdown,.csv" aria-label="导入 Markdown 或 CSV" disabled={busy}
          onChange={e => { const file = e.target.files?.[0]; if (file) void run(file); e.target.value = ''; }} />
      </label>
      <button type="button" className="text-left" disabled={busy} onClick={() => void run('page')}>导出页面 Markdown</button>
      <button type="button" className="text-left" disabled={busy} onClick={() => void run('workspace')}>备份工作区 ZIP</button>
      {status && <span role="status">{status}</span>}
    </div>
  </details>;
}
