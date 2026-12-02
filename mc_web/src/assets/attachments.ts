import { getWorkspaceAccess } from '../auth/workspaceAccess';

export interface Attachment {
  id: string;
  name: string;
  size: number;
  contentType: string;
}

const MAX_SIZE = 20 * 1024 * 1024;
export const imageTypes = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif', 'image/bmp'];
export const coverPrefix = 'attachment:';

export function workspaceIdentity() {
  const session = getWorkspaceAccess();
  return session ? JSON.stringify([session.base, session.workspaceId, session.userId]) : 'local';
}

export function requireWorkspace(identity: string) {
  if (identity !== workspaceIdentity()) throw new Error('工作区已切换，请重新操作。');
}

async function localAsset(id: string, file?: Blob): Promise<Blob> {
  const database = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open('mc_local_attachments', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('files');
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(new Error('浏览器附件存储不可用。'));
  });
  try {
    return await new Promise<Blob>((resolve, reject) => {
      const tx = database.transaction('files', file ? 'readwrite' : 'readonly');
      const store = tx.objectStore('files');
      const request = file ? store.put(file, id) : store.get(id);
      tx.oncomplete = () => {
        const result = file || request.result;
        if (result instanceof Blob) resolve(result);
        else reject(new Error('本机没有此附件。'));
      };
      tx.onabort = tx.onerror = () => reject(new Error('浏览器未能读写附件，请检查存储空间。'));
    });
  } finally { database.close(); }
}

function basePath(session: NonNullable<ReturnType<typeof getWorkspaceAccess>>) {
  return session.base + '/api/workspaces/' + encodeURIComponent(session.workspaceId) + '/attachments';
}

export async function uploadAttachment(file: File, signal?: AbortSignal): Promise<Attachment> {
  if (file.size > MAX_SIZE) throw new Error('附件不能超过 20 MiB。');
  const contentType = file.type || 'application/octet-stream';
  const session = getWorkspaceAccess();
  if (!session) {
    const random = crypto.getRandomValues(new Uint32Array(4));
    const id = 'local-' + Array.from(random, n => n.toString(16).padStart(8, '0')).join('');
    await localAsset(id, file);
    return { id, name: file.name, size: file.size, contentType };
  }
  const response = await fetch(basePath(session) + '?name=' + encodeURIComponent(file.name), {
    method: 'POST', body: file, signal, credentials: 'omit', redirect: 'error',
    headers: { Authorization: 'Bearer ' + session.accessToken, 'Content-Type': contentType }
  });
  if (!response.ok) throw new Error('附件上传失败（HTTP ' + response.status + '）。');
  const result: Attachment = await response.json();
  if (!result.id || typeof result.name !== 'string' || result.size !== file.size) throw new Error('附件服务返回了无效的文件信息。');
  return result;
}

export async function readAttachment(id: string, signal?: AbortSignal): Promise<Blob> {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(id)) throw new Error('附件标识无效。');
  const session = getWorkspaceAccess();
  if (!session) {
    if (!id.startsWith('local-')) throw new Error('请登录附件所属的工作区。');
    return localAsset(id);
  }
  const response = await fetch(basePath(session) + '/' + encodeURIComponent(id), {
    headers: { Authorization: 'Bearer ' + session.accessToken }, signal, credentials: 'omit', redirect: 'error'
  });
  if (!response.ok) throw new Error('无法读取附件（HTTP ' + response.status + '）。');
  return response.blob();
}

export function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
