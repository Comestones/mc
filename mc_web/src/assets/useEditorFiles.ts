import { useRef, useEffect, useState } from 'react';
import type { ClipboardEvent, DragEvent, RefObject } from 'react';
import type { BlockNode } from '../types/document';
import { useWorkspaceStore } from '../store/useWorkspaceStore';
import { generateBlockId } from '../utils/blockUtils';
import { imageTypes, uploadAttachment, requireWorkspace, workspaceIdentity } from './attachments';

type FileEvent = ClipboardEvent<HTMLElement> | DragEvent<HTMLElement>;

export function useEditorFiles(editor: RefObject<HTMLDivElement>, documentId: string | undefined,
  insert: (block: BlockNode, anchor?: string) => void) {
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const controller = useRef<AbortController>();
  const insertRef = useRef(insert);
  insertRef.current = insert;

  useEffect(() => () => { controller.current?.abort(); controller.current = undefined; }, [documentId]);
  function isTarget(event: FileEvent) {
    return event.target instanceof Element && event.target.closest('[data-file-editor]') === editor.current;
  }

  async function receive(files: File[], anchor?: string, importDocuments = false) {
    if (controller.current || !files.length) return;
    const job = new AbortController();
    const identity = workspaceIdentity();
    const page = useWorkspaceStore.getState().activePageId;
    controller.current = job;
    setBusy(true);
    try {
      for (const file of files) {
        requireWorkspace(identity);
        if (job.signal.aborted) return;
        setStatus('正在处理 ' + file.name);
        if (importDocuments && documentId && /\.(md|markdown|csv)$/i.test(file.name)) {
          const { importFile } = await import('../transfer/importFiles');
          await importFile(file, job.signal);
        } else {
          const asset = await uploadAttachment(file, job.signal);
          if (job.signal.aborted) return;
          requireWorkspace(identity);
          if (useWorkspaceStore.getState().activePageId !== page) throw new Error('页面已切换，请重新插入附件。');
          const block: BlockNode = {
            id: generateBlockId(), type: imageTypes.includes(asset.contentType) ? 'image' : 'file',
            content: '', properties: { attachmentId: asset.id, name: asset.name, size: asset.size, contentType: asset.contentType }
          };
          insertRef.current(block, anchor);
          anchor = block.id;
        }
      }
      if (!job.signal.aborted) setStatus('');
    } catch (error) {
      if (!job.signal.aborted) setStatus(error instanceof Error ? error.message : '无法处理文件。');
    } finally {
      if (controller.current === job) { controller.current = undefined; setBusy(false); }
    }
  }

  function handleFiles(event: FileEvent) {
    if (!isTarget(event)) return;
    const dt = 'clipboardData' in event ? event.clipboardData : event.dataTransfer;
    const files = Array.from(dt?.files || []);
    if (!files.length) return;
    event.preventDefault();
    event.stopPropagation();
    const anchor = (event.target as Element).closest('[data-block-wrapper-id]')?.getAttribute('data-block-wrapper-id') || undefined;
    void receive(files, anchor, event.type === 'drop');
  }
  return {
    status, busy, receive,
    handlers: {
      'data-file-editor': '',
      onPasteCapture: handleFiles,
      onDropCapture: handleFiles,
      onDragOverCapture: (event: DragEvent<HTMLElement>) => {
        if (isTarget(event) && Array.from(event.dataTransfer?.types || []).includes('Files')) event.preventDefault();
      }
    }
  };
}
