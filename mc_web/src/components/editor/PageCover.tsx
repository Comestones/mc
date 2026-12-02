import { useEffect, useRef, useState } from 'react';
import { Image as ImageIcon, Upload } from 'lucide-react';
import { AssetImage } from '../../assets/AssetImage';
import { coverPrefix, imageTypes, uploadAttachment, workspaceIdentity } from '../../assets/attachments';
import { useWorkspaceStore } from '../../store/useWorkspaceStore';

const presets = [
  { name:'晨雾山脊', src:'/covers/ridge.webp' },
  { name:'沙丘光影', src:'/covers/dunes.webp' },
];

export function PageCover({ pageId, source }: {pageId:string; source?:string}) {
  const [open,setOpen] = useState(false), [busy,setBusy] = useState(false), [error,setError] = useState('');
  const request = useRef<AbortController>();
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    if (!open) return;
    const dismiss = (e:MouseEvent) => { if (!panel.current?.contains(e.target as Node)) setOpen(false); };
    const escape = (e:KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', dismiss); document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('mousedown', dismiss); document.removeEventListener('keydown', escape); };
  }, [open]);
  function choose(value?:string) {
    useWorkspaceStore.getState().updatePage(pageId,{coverImage:value});
    setOpen(false); setError('');
  }
  async function upload(file?:File) {
    if (!file) return;
    if (!imageTypes.includes(file.type)) { setError('请选择 PNG、JPEG、WebP 等图片。'); return; }
    const identity = workspaceIdentity();
    const controller = new AbortController();
    request.current?.abort(); request.current = controller;
    setBusy(true); setError('');
    try {
      const asset = await uploadAttachment(file,controller.signal);
      if (!controller.signal.aborted && workspaceIdentity() === identity && useWorkspaceStore.getState().activePageId === pageId) choose(coverPrefix + asset.id);
    } catch (cause) { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : '上传失败，请重试。'); }
    finally { if (!controller.signal.aborted) setBusy(false); }
  }
  return <div ref={panel} className="relative">
    {source && <div className="h-48 w-full overflow-hidden bg-slate-100 sm:h-64"><AssetImage source={source} alt="页面封面" className="h-full w-full object-cover" /></div>}
    <div className={source ? 'absolute right-4 bottom-3' : 'mx-auto max-w-4xl px-6 pt-4 sm:px-12'}>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="inline-flex items-center gap-1 rounded border bg-white px-2 py-1 text-xs text-slate-700 shadow-sm dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200">
        <ImageIcon size={14} />{source ? '更换封面' : '添加封面'}
      </button>
      {open && <div role="dialog" aria-label="选择页面封面" className={'absolute z-40 mt-1 w-64 rounded-lg border bg-white p-3 shadow-lg dark:border-slate-700 dark:bg-slate-900 ' + (source ? 'right-0' : '')}>
        <div className="grid grid-cols-2 gap-2">{presets.map(preset => <button type="button" key={preset.src} disabled={busy} onClick={() => choose(preset.src)} className="overflow-hidden rounded border text-xs">
          <img alt="" src={preset.src} className="h-12 w-full object-cover" />{preset.name}
        </button>)}</div>
        <label className="relative mt-2 flex items-center justify-center gap-2 rounded border p-2 text-sm"><Upload size={14}/>{busy ? '正在上传…' : '上传封面图片'}
          <input aria-label="上传封面图片" type="file" accept={imageTypes.join(',')} disabled={busy} className="absolute inset-0 cursor-pointer opacity-0" onChange={event => { const file = event.target.files?.[0]; event.target.value=''; void upload(file); }}/>
        </label>
        {source && <button type="button" disabled={busy} onClick={() => choose()} className="mt-2 text-xs underline">移除封面</button>}
        {error && <p role="alert" className="mt-2 text-xs text-red-700">{error}</p>}
      </div>}
    </div>
  </div>;
}
