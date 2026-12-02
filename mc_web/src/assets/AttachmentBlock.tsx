import { useEffect, useRef, useState } from 'react';
import type { BlockNode } from '../types/document';
import { useImageSource } from './AssetImage';
import { coverPrefix, download, readAttachment, requireWorkspace, workspaceIdentity } from './attachments';

export function AttachmentBlock({ block, onWidth }: { block: BlockNode; onWidth: (width: number) => void }) {
  const data = block.properties || {};
  const image = useImageSource(block.type === 'image' && data.attachmentId ? coverPrefix + data.attachmentId : '');
  const name = String(data.name || '附件');
  const [error, setError] = useState('');
  const [draft, setDraft] = useState<number>();
  const [busy, setBusy] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const start = useRef<{ x: number; width: number }>();
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  async function save() {
    const identity = workspaceIdentity();
    setBusy(true);
    setError('');
    try {
      const blob = await readAttachment(data.attachmentId);
      requireWorkspace(identity);
      if (live.current) download(blob.slice(0, blob.size, 'application/octet-stream'), name);
    } catch (e) {
      if (live.current) setError(e instanceof Error ? e.message : '下载失败。');
    } finally { if (live.current) setBusy(false); }
  }
  if (!data.attachmentId) return <span>附件信息缺失</span>;
  const width = draft ?? data.width ?? 560;
  const bytes = Number(data.size);
  const size = bytes < 1024 ? bytes + ' B' : bytes < 1048576 ? (bytes / 1024).toFixed(1) + ' KiB' : (bytes / 1048576).toFixed(1) + ' MiB';
  return <figure className="my-2 max-w-full">
    {block.type === 'image' && <>
      <div className="relative max-w-full" style={{ width }}>
        <button type="button" ref={trigger} className="block w-full" aria-label={'预览图片 ' + name}
          disabled={!image.url} onClick={() => dialog.current?.showModal()}>
          {image.url ? <img src={image.url} alt={name} className="w-full rounded object-contain" /> : <span role="status">{image.status}</span>}
        </button>
        <button type="button" aria-label="调整图片宽度" title="拖动调整宽度；方向键微调"
          className="absolute right-0 bottom-0 rounded bg-black/70 px-2 text-white cursor-ew-resize touch-none"
          onPointerDown={e => {
            start.current = { x: e.clientX, width: e.currentTarget.parentElement!.getBoundingClientRect().width };
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={e => {
            if (start.current) setDraft(Math.round(Math.max(80, Math.min(1600, start.current.width + e.clientX - start.current.x))));
          }}
          onPointerUp={e => {
            if (start.current) onWidth(Math.round(Math.max(80, Math.min(1600, start.current.width + e.clientX - start.current.x))));
            start.current = undefined; setDraft(undefined);
          }}
          onPointerCancel={() => { start.current = undefined; setDraft(undefined); }}
          onKeyDown={e => {
            if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
              e.preventDefault();
              onWidth(Math.max(80, Math.min(1600, width + (e.key === 'ArrowLeft' ? -16 : 16))));
            }
          }}>↔</button>
      </div>
      <dialog ref={dialog} aria-label={name} className="m-auto max-w-[95vw] rounded-lg bg-black p-3 text-white backdrop:bg-black/80"
        onClose={() => trigger.current?.focus()}>
        <button type="button" onClick={() => dialog.current?.close()} className="mb-2">关闭预览</button>
        {image.url && <img src={image.url} alt={name} className="max-h-[82vh] max-w-full object-contain" />}
      </dialog>
    </>}
    <figcaption className="flex flex-wrap items-center gap-3 py-1 text-sm">
      <span>{name}</span><span>{size}</span>
      <button type="button" disabled={busy} onClick={() => void save()} className="text-blue-600 underline" aria-label={'下载 ' + name}>下载</button>
      {error && <span role="alert">{error}</span>}
    </figcaption>
  </figure>;
}
