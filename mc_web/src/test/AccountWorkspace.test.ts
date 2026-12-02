import { afterEach, expect, test, vi } from 'vitest';
import { openDirectory } from '../auth/workspaceDirectory';
import { getWorkspaceAccess } from '../auth/workspaceAccess';
import { cacheName } from '../collaboration/offlineCache';
import { useWorkspaceStore } from '../store/useWorkspaceStore';
import { searchPages } from '../utils/searchPages';
import type { DocumentItem } from '../types/document';

const original = useWorkspaceStore.getState();
let directory: ReturnType<typeof openDirectory> | undefined;
afterEach(() => {
  directory?.close();
  directory = undefined;
  sessionStorage.clear();
  useWorkspaceStore.setState(original, true);
  vi.unstubAllGlobals();
});

test('account workspace starts from its server directory and registers a new room before giving it the token', async () => {
  const catalog = new Map<string, Record<string, unknown>>();
  const requests: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    expect(new Headers(init.headers).get('Authorization')).toBe('Bearer access');
    expect(url).toBe('http://localhost/api/workspaces/space/documents');
    requests.push(init.method!);
    if (init.method === 'POST') {
      const edit = JSON.parse(String(init.body));
      const document = { ...edit, createdAt: 1, updatedAt: 1 };
      catalog.set(edit.id, document);
      return Response.json({ document });
    }
    return Response.json({documents:[...catalog.values()]});
  }));
  directory = openDirectory('http://localhost', 'user', {id:'space', name:'测试空间'}, ()=>'access', ()=>{}, ()=>{});
  await directory.ready;
  expect(useWorkspaceStore.getState().documents).toEqual({});
  const id = useWorkspaceStore.getState().createPage(null, '成员文档');
  await expect(getWorkspaceAccess()!.tokenForRoom('page', id)).resolves.toBe('access');
  expect(requests).toEqual(['GET', 'POST']);
  expect(catalog.get(id)?.title).toBe('成员文档');
  await expect(getWorkspaceAccess()!.tokenForRoom('page', 'unlisted')).rejects.toThrow();
  expect(cacheName('ws://localhost','room','user')).not.toBe(cacheName('ws://localhost','room','other'));
  directory.close();
  expect(getWorkspaceAccess()).toBeNull();
  expect(useWorkspaceStore.getState().documents).toEqual({});
});

test('search ranks exact titles and finds nested text using ordered partial characters', () => {
  const page: DocumentItem = {id:'a',title:'附件',parentId:null,createdAt:0,updatedAt:0,blocks:[]};
  const second: DocumentItem = {...page,id:'b',title:'会议',blocks:[{id:'p',type:'paragraph',content:'',
    children:[{id:'c',type:'paragraph',content:'附加文件清单'}]}]};
  const results = searchPages({b:second,a:page,c:{...page,id:'c',isArchived:true}},' 附件 ');
  expect(results.map(item => item.page.id)).toEqual(['a','b']);
  expect(results[1].preview).toBe('附加文件清单');
});

test('two accounts in the same space keep independent IndexedDB snapshots across close and reopen', async () => {
  const { IDBFactory } = await import('fake-indexeddb');
  vi.stubGlobal('indexedDB', new IDBFactory());
  const entry = { id:'shared',kind:'page',title:'共享页',createdAt:1,updatedAt:1,parentId:null };
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ documents:[entry] })));
  const enter = async (user: string) => {
    directory = openDirectory('http://localhost',user,{id:'same-space',name:'空间'},()=>user,()=>{},()=>{});
    await directory.ready;
    return directory;
  };
  const a = await enter('A');
  useWorkspaceStore.getState().updateDocumentBlocks('shared',[{id:'p',type:'paragraph',content:'A 的离线修改'}]);
  await a.leave();
  a.close();
  const b = await enter('B');
  expect(useWorkspaceStore.getState().documents.shared.blocks).toEqual([]);
  await b.leave();
  b.close();
  await enter('A');
  expect(useWorkspaceStore.getState().documents.shared.blocks?.[0].content).toBe('A 的离线修改');
});

test('pending directory edits survive closing a tab before the debounced HTTP write', async () => {
  const { IDBFactory } = await import('fake-indexeddb');
  vi.stubGlobal('indexedDB', new IDBFactory());
  const records = new Map<string, unknown>();
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
    if (init.method === 'POST') {
      const edit = JSON.parse(String(init.body));
      const document = {...edit,createdAt:1,updatedAt:2};
      records.set(edit.id,document);
      return Response.json({document});
    }
    return Response.json({documents:Array.from(records.values())});
  }));
  const enter = () => openDirectory('http://localhost','owner',{id:'offline',name:'空间'},()=>'access',()=>{},()=>{});
  directory = enter(); await directory.ready;
  const id = useWorkspaceStore.getState().createPage(null, '离线草稿');
  await useWorkspaceStore.getState().saveToStorage();
  directory.close();
  sessionStorage.clear();
  directory = enter(); await directory.ready;
  expect(records.has(id)).toBe(true);
  expect(useWorkspaceStore.getState().documents[id].title).toBe('离线草稿');
  expect(Object.keys(localStorage).filter(key=>key.startsWith('mc.directory.v1:'))).toEqual([]);
});

test('desktop invite links open the configured website and server settings accept HTTPS origins', async () => {
  const { desktopServer, invitationUrl } = await import('../auth/desktopServer');
  vi.stubGlobal('__TAURI_INTERNALS__',{});
  expect(desktopServer(' https://workspace.example.test/ ')).toBe('https://workspace.example.test');
  expect(() => desktopServer('https://example.test/admin')).toThrow();
  expect(() => desktopServer('http://example.test')).toThrow();
  expect(invitationUrl('demo-token','https://workspace.example.test')).toBe('https://workspace.example.test/#invite=demo-token');
});
