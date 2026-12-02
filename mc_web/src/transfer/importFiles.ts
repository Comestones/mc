import { marked, type Token, type Tokens } from 'marked';
import { useWorkspaceStore } from '../store/useWorkspaceStore';
import type { BlockNode } from '../types/document';
import { createDefaultParagraph, generateBlockId, normalizeBlock } from '../utils/blockUtils';
import { createDatabase, validateDatabaseSchema } from '../utils/databaseUtils';
import { sanitizeHtml } from '../utils/sanitizeHtml';
import { requireWorkspace, workspaceIdentity } from '../assets/attachments';

function literal(text: string) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// Render only the inline formats supported by the editor. Raw HTML stays literal.
function inline(tokens: Token[]): string {
  const render = (token: Token): string => {
    switch (token.type) {
      case 'strong': return '<strong>' + (token.tokens || []).map(render).join('') + '</strong>';
      case 'em': return '<em>' + (token.tokens || []).map(render).join('') + '</em>';
      case 'del': return '<del>' + (token.tokens || []).map(render).join('') + '</del>';
      case 'codespan': return '<code>' + literal(token.text) + '</code>';
      case 'br': return '<br>';
      case 'image':
      case 'link': {
        const label = (token.tokens || []).map(render).join('') || literal(token.href);
        return /^(https?:\/\/|mailto:)/i.test(token.href)
          ? '<a href="' + literal(token.href) + '">' + label + '</a>' : label;
      }
      case 'text': return token.tokens ? (token.tokens || []).map(render).join('') : literal(token.text);
      default: return literal('text' in token ? token.text : token.raw);
    }
  };
  const html = sanitizeHtml(tokens.map(render).join(''));
  return html.includes('&') && !html.includes('<') ? '<span>' + html + '</span>' : html;
}

export function parseMarkdown(source: string): BlockNode[] {
  const blocks: BlockNode[] = [];
  function append(type: BlockNode['type'], content: string, properties?: BlockNode['properties']) {
    if (blocks.length >= 5000 || content.length > 500000) throw new Error('Markdown 超出文档容量。');
    blocks.push(normalizeBlock({ id: generateBlockId(), type, content, properties }));
  }
  function list(token: Tokens.List, level = 0) {
    for (const item of token.items) {
      const text = item.tokens.filter(part => part.type !== 'list');
      append(item.task ? 'todo' : token.ordered ? 'numberedList' : 'bulletList', inline(text), { level, checked: item.checked });
      for (const part of item.tokens) if (part.type === 'list') list(part as Tokens.List, level + 1);
    }
  }
  for (const token of marked.lexer(source.replace(/^\uFEFF/, ''))) {
    switch (token.type) {
      case 'space': case 'def': break;
      case 'list': list(token as Tokens.List); break;
      case 'hr': append('divider', ''); break;
      case 'heading': append((['heading1', 'heading2', 'heading3'] as const)[Math.min(token.depth, 3) - 1], inline(token.tokens || [])); break;
      case 'code': append('code', token.text, { language: token.lang }); break;
      case 'paragraph': append('paragraph', inline(token.tokens || [])); break;
      case 'blockquote': append('quote', inline((token.tokens || []).flatMap((item: Token) => ('tokens' in item && item.tokens) || [item]))); break;
      default: append('paragraph', '<span>' + literal(token.raw.trim()) + '</span>');
    }
  }
  return blocks.length ? blocks : [createDefaultParagraph()];
}

/** CSV quoting and embedded line breaks follow RFC 4180; both LF and CRLF records are accepted. */
export function parseCsv(input: string): string[][] {
  const text = input.replace(/^\uFEFF/, '');
  const records: string[][] = [];
  let record: string[] = [], field = '', quoted = false, closed = false;
  function endField() { record.push(field); field = ''; closed = false; }
  function endRow() {
    endField();
    records.push(record); record = [];
    if (records.length > 5001) throw new Error('CSV 最多支持 5000 条记录。');
  }
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char !== '"') field += char;
      else if (text[i + 1] === '"') { field += '"'; i++; }
      else { quoted = false; closed = true; }
    } else if (char === ',') endField();
    else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[i + 1] === '\n') i++;
      endRow();
    } else if (char === '"' && !closed && !field) quoted = true;
    else if (closed || char === '"') throw new Error('CSV 引号或字段分隔符无效。');
    else field += char;
  }
  if (quoted) throw new Error('CSV 有未闭合的引号。');
  if (field || closed || record.length) endRow();
  if (!records.length || records[0].length > 128) throw new Error('CSV 需要包含表头，最多支持 128 列。');
  const columns = records[0].length;
  for (const row of records) if (row.length !== columns) throw new Error('CSV 的列数与表头不一致。');
  return records;
}

export function csvDatabase(title: string, source: string) {
  const [header, ...rows] = parseCsv(source);
  const database = createDatabase(title, header.map((name, i) => ({
    id: 'column-' + i, name: name.trim() || '列 ' + (i + 1), type: i === 0 ? 'title' : 'text'
  })));
  for (const [i, values] of rows.entries()) {
    const id = 'row-' + i;
    database.rowOrder.push(id);
    database.rows[id] = { id, databaseId: database.id, createdAt: database.createdAt, updatedAt: database.updatedAt,
      cells: Object.fromEntries(values.map((value, j) => [database.propertyOrder[j], value])) };
  }
  if (!validateDatabaseSchema(database)) throw new Error('CSV 生成的表格无效。');
  return database;
}

export async function importFile(file: File, signal?: AbortSignal) {
  if (!/\.(md|markdown|csv)$/i.test(file.name)) throw new Error('请选择 Markdown 或 CSV 文件。');
  // New collaboration rooms initialize from a single frame bounded to 1 MiB.
  if (file.size > 1024 * 1024) throw new Error('导入文件超过 1 MiB，请拆分后导入。');
  const identity = workspaceIdentity();
  const text = await file.text();
  const title = file.name.replace(/\.[^.]+$/, '') || '导入的文档';
  const database = /\.csv$/i.test(file.name) ? csvDatabase(title, text) : null;
  const blocks = database ? [{ id: generateBlockId(), type: 'database' as const, content: '', properties: { databaseId: database.id } }] : parseMarkdown(text);
  if (new Blob([JSON.stringify(database || blocks)]).size > 950_000) throw new Error('文档结构超出协同容量，请拆分文件。');
  requireWorkspace(identity);
  if (signal?.aborted) throw new Error('导入已取消。');
  const store = useWorkspaceStore.getState();
  if (database) store.applyCollaborativeDatabase(database.id, database);
  const id = store.createPage(null, title);
  store.updateDocumentBlocks(id, blocks);
  store.setActivePage(id);
  return id;
}
