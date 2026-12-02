import { Zip, ZipDeflate, ZipPassThrough, strToU8 } from 'fflate';
import schema from './workspace.schema.json';
import { useWorkspaceStore } from '../store/useWorkspaceStore';
import type { DocumentItem, BlockNode } from '../types/document';
import type { DatabaseSchema, DatabaseRow } from '../types/database';
import { SNAPSHOT_SCHEMA_VERSION, type WorkspaceSnapshot } from '../utils/workspaceStorage';
import { refreshWorkspaceContents } from '../auth/workspaceAccess';
import { coverPrefix, readAttachment, requireWorkspace, workspaceIdentity } from '../assets/attachments';
import { serializeBlocksToMarkdown } from '../utils/blockUtils';

export function safeName(input: string) {
  const clean = input.normalize('NFC').replace(/[<>:"/\\|?*\x00-\x1f\x7f]/g, '_').replace(/^[ .]+|[ .]+$/g, '').slice(0, 140) || 'untitled';
  return /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(clean) ? '_' + clean : clean;
}

function escapeLabel(text: string) { return text.replace(/[\\\[\]]/g, '\\$&'); }
function linkTo(path: string) { return path.split('/').map(s => encodeURIComponent(s).replace(/[()]/g, ch => ch === '(' ? '%28' : '%29')).join('/'); }
function markdownText(text: string) {
  if (!/<[a-z][\s\S]*>/i.test(text)) return text;
  const root = document.createElement('template');
  root.innerHTML = text;
  function render(node: Node): string {
    if (node.nodeType === Node.TEXT_NODE) return node.textContent || '';
    if (!(node instanceof Element)) return '';
    const contents = Array.from(node.childNodes, render).join('');
    switch (node.tagName) {
      case 'B': case 'STRONG': return '**' + contents + '**';
      case 'I': case 'EM': return '*' + contents + '*';
      case 'DEL': case 'STRIKE': case 'S': return '~~' + contents + '~~';
      case 'CODE': {
        const fence = marker(96, contents, 1);
        return fence + ' ' + contents + ' ' + fence;
      }
      case 'BR': return '  \n';
      case 'A': {
        const href = node.getAttribute('href') || '';
        return /^(https?:\/\/|mailto:|#)/i.test(href) ? '[' + escapeLabel(contents) + '](<' + href.replace(/[<>\r\n]/g, encodeURIComponent) + '>)' : contents;
      }
      default: return contents;
    }
  }
  return Array.from(root.content.childNodes, render).join('');
}

function marker(code: number, text: string, minimum: number) {
  const ch = String.fromCharCode(code);
  const longest = Math.max(0, ...(text.match(new RegExp(ch + '+', 'g')) || []).map(match => match.length));
  return ch.repeat(Math.max(minimum, longest + 1));
}

function cellText(db: DatabaseSchema, row: DatabaseRow, id: string) {
  const prop = db.properties[id], value = row.cells[id];
  if (prop.type === 'createdTime') return new Date(row.createdAt).toISOString();
  if (prop.type === 'select' || prop.type === 'multiSelect') {
    return (Array.isArray(value) ? value : [value]).map(option => prop.options?.find(o => o.id === option)?.name || '').join(', ');
  }
  return value == null ? '' : String(value);
}

type Paths = Map<string, string>;
function assetPath(paths: Paths, id: unknown, name?: unknown) {
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(id)) throw new Error('文档含有无效的附件引用。');
  if (!paths.has(id)) paths.set(id, 'assets/' + id + '/' + safeName(String(name || 'cover')));
  return paths.get(id)!;
}

function walk(blocks: BlockNode[], handle: (node: BlockNode) => void) {
  for (const node of blocks) { handle(node); if (node.children) walk(node.children, handle); }
}

function pageMarkdown(doc: DocumentItem, databases: Record<string, DatabaseSchema>, paths: Paths) {
  const lines: string[] = ['# ' + doc.title.replace(/[\r\n]/g, ' ')];
  if (doc.coverImage?.startsWith(coverPrefix)) {
    lines.push('![封面](' + linkTo(assetPath(paths, doc.coverImage.slice(coverPrefix.length))) + ')');
  }
  const seen = new Set<string>();
  function emit(block: BlockNode) {
    if (block.type === 'image' || block.type === 'file') {
      const props = block.properties || {};
      const path = assetPath(paths, props.attachmentId, props.name);
      lines.push((block.type === 'image' ? '!' : '') + '[' + escapeLabel(String(props.name || '附件')) + '](' + linkTo(path) + ')');
    } else if (block.type === 'database') {
      const id = block.properties?.databaseId;
      const db = databases[id];
      if (!db) throw new Error('无法导出页面引用的数据库。');
      lines.push('### ' + db.title);
      if (seen.has(id)) return;
      seen.add(id);
      const rowText = (cells: string[]) => '| ' + cells.map(c => c.replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>')).join(' | ') + ' |';
      lines.push([rowText(db.propertyOrder.map(key => db.properties[key].name)), rowText(db.propertyOrder.map(() => '---')),
        ...db.rowOrder.map(row => rowText(db.propertyOrder.map(col => cellText(db, db.rows[row], col))))].join('\n'));
      for (const key of db.rowOrder) {
        const row = db.rows[key];
        if (row.blocks?.some(b => b.content || b.type !== 'paragraph')) {
          lines.push('#### ' + cellText(db, row, db.propertyOrder.find(p => db.properties[p].type === 'title')!));
          walk(row.blocks, emit);
        }
      }
    } else if (block.type === 'code') {
      const fence = marker(96, block.content, 3);
      lines.push(fence + (block.properties?.language || '') + '\n' + block.content + '\n' + fence);
    } else {
      lines.push(serializeBlocksToMarkdown([{ ...block, content: markdownText(block.content) }]));
    }
  }
  walk(doc.blocks || [], emit);
  return lines.join('\n\n') + '\n';
}

async function zip(entries: Record<string, Uint8Array>, paths: Paths, identity: string, signal?: AbortSignal) {
  // ZIP32 can hold up to 65535 entries; size and offsets are unsigned 32-bit.
  if (Object.keys(entries).length + paths.size >= 65535) throw new Error('文件数量超过 ZIP32 容量。');
  const chunks: BlobPart[] = [];
  let size = 0;
  const archive = new Zip((error, data) => {
    if (error) throw error;
    size += data.byteLength;
    if (size >= 0xffffffff) throw new Error('备份超过 ZIP32 的 4 GiB 容量。');
    chunks.push(new Blob([data as Uint8Array<ArrayBuffer>]));
  });
  try {
    for (const [name, bytes] of Object.entries(entries)) {
      const file = new ZipDeflate(name, { level: 3 });
      archive.add(file);
      file.push(bytes, true);
    }
    for (const [id, path] of paths) {
      requireWorkspace(identity);
      if (signal?.aborted) throw new Error('导出已取消。');
      const blob = await readAttachment(id, signal);
      const file = new ZipPassThrough(path);
      archive.add(file);
      for (let offset = 0; offset < blob.size; offset += 1024 * 1024) {
        const chunk = await blob.slice(offset, offset + 1024 * 1024).arrayBuffer();
        file.push(new Uint8Array(chunk), false);
      }
      file.push(new Uint8Array(), true);
    }
    requireWorkspace(identity);
    if (signal?.aborted) throw new Error('导出已取消。');
    archive.end();
    return new Blob(chunks, { type: 'application/zip' });
  } finally { archive.terminate(); }
}

export async function exportPage(pageId: string, signal?: AbortSignal) {
  const identity = workspaceIdentity();
  await refreshWorkspaceContents();
  requireWorkspace(identity);
  const state = useWorkspaceStore.getState();
  const doc = state.documents[pageId];
  if (!doc) throw new Error('页面已删除。');
  const paths: Paths = new Map();
  const markdown = pageMarkdown(doc, state.databases, paths);
  const base = safeName(doc.title);
  if (!paths.size) return { filename: base + '.md', blob: new Blob([markdown], { type: 'text/markdown;charset=utf-8' }) };
  return { filename: base + '.zip', blob: await zip({ [base + '.md']: strToU8(markdown) }, paths, identity, signal) };
}

export async function backupWorkspace(signal?: AbortSignal) {
  const identity = workspaceIdentity();
  await refreshWorkspaceContents();
  requireWorkspace(identity);
  const { workspace, documents, databases, activePageId, isSidebarCollapsed, theme } = useWorkspaceStore.getState();
  const paths: Paths = new Map();
  function collect(node: BlockNode) {
    if (node.type === 'image' || node.type === 'file') assetPath(paths, node.properties?.attachmentId, node.properties?.name);
  }
  for (const doc of Object.values(documents)) walk(doc.blocks || [], collect);
  for (const db of Object.values(databases)) for (const row of Object.values(db.rows)) walk(row.blocks || [], collect);
  for (const doc of Object.values(documents)) {
    if (doc.coverImage?.startsWith(coverPrefix)) assetPath(paths, doc.coverImage.slice(coverPrefix.length));
  }
  const snapshot: WorkspaceSnapshot = { version: SNAPSHOT_SCHEMA_VERSION, timestamp: Date.now(), workspace, documents, databases, activePageId, isSidebarCollapsed, theme };
  const entries = {
    'workspace.schema.json': strToU8(JSON.stringify(schema, null, 2)),
    'workspace.json': strToU8(JSON.stringify(snapshot, null, 2)),
    'attachments.json': strToU8(JSON.stringify(Object.fromEntries(paths), null, 2))
  };
  return { filename: safeName(workspace.name) + '.zip', blob: await zip(entries, paths, identity, signal) };
}
