import { afterEach, expect, it, vi } from 'vitest';
import { Blob as NodeBlob, File as NodeFile } from 'node:buffer';
import { unzipSync, strFromU8 } from 'fflate';
import { useWorkspaceStore } from '../store/useWorkspaceStore';
import { setWorkspaceAccess, type WorkspaceAccess } from '../auth/workspaceAccess';
import { readAttachment, uploadAttachment } from '../assets/attachments';
import { rasterType } from '../assets/AssetImage';
import { backupWorkspace, exportPage, safeName } from '../transfer/exportFiles';
import { csvDatabase, parseCsv, parseMarkdown, importFile } from '../transfer/importFiles';
import { validateWorkspaceSnapshot } from '../utils/workspaceStorage';
import { normalizeBlock } from '../utils/blockUtils';

const initial = useWorkspaceStore.getState();
const session: WorkspaceAccess = { base: 'https://workspace.test', workspaceId: 'example', userId: 'member', accessToken: 'fixture',
  refreshContents: async () => {}, tokenForRoom: async () => 'fixture' };
function prepare() {
  vi.stubGlobal('Blob', NodeBlob);
  vi.stubGlobal('File', NodeFile);
  setWorkspaceAccess(session);
}
afterEach(() => { useWorkspaceStore.setState(initial); setWorkspaceAccess(null); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it('解析 Markdown 标题、嵌套列表、清单、行内格式和代码；导入 HTML 保持文本', () => {
  const source = '# 摘要\n\n- [x] **完成**\n  - 子项\n\n~~~js\nconst x = 1;\n~~~\n\n<strong>文本</strong>';
  const blocks = parseMarkdown(source);
  expect(blocks.map(b => b.type)).toEqual(['heading1','todo','bulletList','code','paragraph']);
  expect(blocks[1]).toMatchObject({ content: '<strong>完成</strong>', properties: { checked: true, level: 0 } });
  expect(blocks[2].properties?.level).toBe(1);
  expect(blocks[3]).toMatchObject({ content: 'const x = 1;', properties: { language: 'javascript' } });
  expect(blocks[4].content).toContain('&lt;strong&gt;');
});

it('解析 CSV 的 BOM、引号、换行和空字段，拒绝列数错误且不修改工作区', async () => {
  prepare();
  const source = '\uFEFF标题,备注\r\n"带,逗号","A""B\r\nC"\r\n末行,\r\n';
  const db = csvDatabase('采购', source);
  expect(db.rows[db.rowOrder[0]].cells).toEqual({ 'column-0':'带,逗号', 'column-1':'A"B\r\nC' });
  expect(db.rows[db.rowOrder[1]].cells['column-1']).toBe('');
  expect(() => parseCsv('a,"abc')).toThrow();
  await expect(importFile(new File(['A,B\nC'],'bad.csv'))).rejects.toThrow('列数');
  expect(useWorkspaceStore.getState().documents).toBe(initial.documents);
  const id = await importFile(new File([source], '采购.csv'));
  const store = useWorkspaceStore.getState();
  expect(store.activePageId).toBe(id);
  expect(store.databases[store.documents[id].blocks![0].properties!.databaseId].rowOrder).toHaveLength(2);
});

it('附件使用带令牌的工作区请求，预览校验文件签名', async () => {
  prepare();
  const bytes = new Uint8Array([137,80,78,71,13,10,26,10]);
  const file = new File([bytes], '头图.png', { type:'image/png' });
  const fetcher = vi.fn(async (_url: string, init: RequestInit) => init.method === 'POST'
    ? Response.json({id:'asset-1',name:file.name,size:file.size,contentType:file.type})
    : new Response(bytes));
  vi.stubGlobal('fetch', fetcher);
  const result = await uploadAttachment(file);
  expect(fetcher.mock.calls[0][0]).toMatch(/workspaces\/example\/attachments\?name=/);
  expect(fetcher.mock.calls[0][1].headers).toMatchObject({ Authorization: 'Bearer fixture' });
  expect(await rasterType(await readAttachment(result.id))).toBe('image/png');
  await expect(rasterType(new Blob(['<html>'],{type:'image/png'}))).rejects.toThrow('预览');
  expect(normalizeBlock({id:'b', type:'image',content:'',properties:{attachmentId:'asset-1',width:3000}}).properties?.width).toBe(1600);
});

it('单页及整库 ZIP 包含稳定路径和完整附件内容；缺失附件显式报错', async () => {
  prepare();
  const input = new Uint8Array([37,80,68,70,10]);
  const reader = vi.fn(async () => new Response(input));
  vi.stubGlobal('fetch', reader);
  const id = initial.activePageId;
  const page = { ...initial.documents[id], title: '../CON', coverImage: undefined,
    blocks: [{id:'asset-block',type:'file' as const,content:'',properties:{ attachmentId:'uuid',name:'采购 2026.pdf',size:5,contentType:'application/pdf' }}] };
  useWorkspaceStore.setState({ documents:{ [id]:page }, databases:{} });
  const single = await exportPage(id);
  const pageEntries = unzipSync(new Uint8Array(await single.blob.arrayBuffer()));
  expect(pageEntries['assets/uuid/采购 2026.pdf']).toEqual(input);
  expect(strFromU8(pageEntries[safeName(page.title)+'.md'])).toContain('assets/uuid/%E9%87%87%E8%B4%AD%202026.pdf');
  const whole = await backupWorkspace();
  const entries = unzipSync(new Uint8Array(await whole.blob.arrayBuffer()));
  expect(validateWorkspaceSnapshot(JSON.parse(strFromU8(entries['workspace.json'])))).toBe(true);
  expect(JSON.parse(strFromU8(entries['attachments.json']))).toEqual({ uuid:'assets/uuid/采购 2026.pdf' });
  expect(entries['workspace.schema.json']).toBeDefined();
  expect(entries['assets/uuid/采购 2026.pdf']).toEqual(input);
  reader.mockResolvedValueOnce(new Response(null,{status:403}));
  await expect(backupWorkspace()).rejects.toThrow('403');
});

it('工作区在刷新期间发生切换时不打包其他用户的数据', async () => {
  prepare();
  setWorkspaceAccess({ ...session, refreshContents: async () => { setWorkspaceAccess(null); } });
  await expect(backupWorkspace()).rejects.toThrow('切换');
});
