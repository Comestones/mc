import { directoryJournal, type DirectoryEdit } from './directoryJournal';
import type { DocumentItem } from '../types/document';
import { useWorkspaceStore } from '../store/useWorkspaceStore';
import { useCollaborationStore } from '../collaboration/store';
import { useDatabaseChannelStore } from '../collaboration/databaseChannelStore';
import { repairPageTree } from '../utils/workspaceUtils';
import { createWorkspaceStorage, MemoryStorage } from '../utils/workspaceStorage';
import { ApiError, call } from './api';
import { getWorkspaceAccess, setWorkspaceAccess, type DocumentKind, type WorkspaceAccess } from './workspaceAccess';

interface Entry extends Omit<DocumentItem, 'blocks'> { kind: DocumentKind }
type Edit = DirectoryEdit & { receipts: string[] };
const keyOf = (kind: DocumentKind, id: string) => kind + '/' + id;
const pathPart = encodeURIComponent;

function pageFields(page: DocumentItem) {
  return { title: page.title, parentId: page.parentId, icon: page.icon ?? null, coverImage: page.coverImage ?? null,
    isArchived: !!page.isArchived, isFavorite: !!page.isFavorite };
}

export function openDirectory(base: string, userId: string, workspace: { id: string; name: string },
  token: () => string, report: (message: string) => void, denied: () => void, displayName?: string) {
  const scope = [base, userId, workspace.id].map(pathPart).join(':');
  const storage = createWorkspaceStorage({ dbName: 'mc.workspace.account:' + scope });
  const journal = directoryJournal(scope);
  const rejected = new Set<string>();
  const path = '/api/workspaces/' + pathPart(workspace.id) + '/documents';
  const documentsUrl = base + path;
  const known = new Map<string, Entry>();
  const pending = new Map<string, Edit>();
  const revisions = new Map<string, number>();
  let closed = false, initialized = false, applying = false;
  let unsubscribe: (() => void) | undefined;
  let writing: Promise<void> | undefined, timer: ReturnType<typeof setTimeout> | undefined;
  let listing: Promise<void> | undefined;
  const abort = new AbortController();
  const store = useWorkspaceStore;

  function checkActive() {
    if (closed || getWorkspaceAccess() !== access) throw new Error('工作区已关闭');
  }
  function failed(error: unknown) {
    if (closed) return;
    if (error instanceof ApiError && (error.status === 401 || error.status === 403)) { denied(); return; }
    report('工作区同步未完成，将在连接恢复后重试。');
  }
  function flush(): Promise<void> {
    if (writing) return writing;
    writing = (async () => {
      for (;;) {
        checkActive();
        const next = Array.from(pending.entries()).find(([key]) => !rejected.has(key));
        if (!next) return;
        const [key, edit] = next;
        if (edit.changes === null) {
          const result = await fetch(documentsUrl + '/' + edit.kind + '/' + pathPart(edit.id), {
            method: 'DELETE', headers: { Authorization: 'Bearer ' + token() }, signal: abort.signal });
          if (!result.ok && ![404,410].includes(result.status)) throw new ApiError(result.status);
          checkActive();
          known.delete(key);
        } else {
          try {
            const { document } = await call<{document: Entry}>(base, path, { kind: edit.kind, id: edit.id, ...edit.changes }, token());
            checkActive();
            known.set(key, document);
          } catch (error) {
            if (error instanceof ApiError && [400,413,415].includes(error.status)) {
              if (pending.get(key) === edit) rejected.add(key);
              report('部分目录信息未通过校验，请修改对应页面的标题、图标或封面。');
              continue;
            }
            if (!(error instanceof ApiError) || error.status !== 410) throw error;
            known.delete(key);
          }
        }
        if (pending.get(key) === edit) pending.delete(key);
        journal.acknowledge(edit.receipts);
      }
    })().finally(() => { writing = undefined; });
    return writing;
  }
  function queue(kind: DocumentKind, id: string, before: Record<string, unknown> | undefined, after: Record<string, unknown> | undefined) {
    const key = keyOf(kind, id);
    const changes = after ? Object.fromEntries(Object.entries(after).filter(([k, value]) => !before || before[k] !== value)) : null;
    if (changes && !Object.keys(changes).length) return;
    const previous = pending.get(key);
    const edit: DirectoryEdit = { kind, id, changes: changes && { ...previous?.changes, ...changes } };
    let receipts = previous?.receipts ?? [];
    try {
      const receipt = journal.add(edit);
      journal.acknowledge(receipts);
      receipts = [receipt];
    } catch { report('浏览器无法保存待同步目录，保持当前页面打开直至同步完成。'); }
    pending.set(key, { ...edit, receipts });
    rejected.delete(key);
    revisions.set(key, (revisions.get(key) || 0) + 1);
    clearTimeout(timer);
    timer = setTimeout(() => { void flush().catch(failed); }, 200);
  }

  function listen() {
    unsubscribe = store.subscribe((next, prev) => {
      if (applying || closed) return;
      if (next.documents !== prev.documents) {
        for (const id of new Set([...Object.keys(next.documents), ...Object.keys(prev.documents)])) {
          const a = prev.documents[id], b = next.documents[id];
          if (a !== b) queue('page', id, a && pageFields(a), b && pageFields(b));
        }
      }
      if (next.databases !== prev.databases) {
        for (const id of new Set([...Object.keys(next.databases), ...Object.keys(prev.databases)])) {
          const a = prev.databases[id], b = next.databases[id];
          if (a?.title !== b?.title) queue('database', id, a && { title: a.title }, b && { title: b.title });
        }
      }
    });
  }

  async function list() {
    if (listing) return listing;
    listing = (async () => {
      await flush();
      const atRequest = new Map(revisions);
      const changed = (key: string) => pending.has(key) || revisions.get(key) !== atRequest.get(key);
      const { documents: entries, memberCount } = await call<{documents: Entry[]; memberCount?:number}>(base, path, undefined, token());
      checkActive();
      const state = store.getState();
      const documents = { ...state.documents }, databases = { ...state.databases };
      const found = new Set<string>();
      for (const entry of entries) {
        const key = keyOf(entry.kind, entry.id);
        found.add(key);
        if (changed(key)) continue;
        known.set(key, entry);
        if (entry.kind !== 'page') continue;
        const previous = documents[entry.id];
        const title = previous && entry.id === useCollaborationStore.getState().boundPageId ? previous.title : entry.title;
        documents[entry.id] = { id: entry.id, title, parentId: entry.parentId, icon: entry.icon || undefined,
          coverImage: entry.coverImage || undefined, isArchived: entry.isArchived, isFavorite: entry.isFavorite,
          createdAt: entry.createdAt, updatedAt: Math.max(entry.updatedAt, previous?.updatedAt || 0), blocks: previous?.blocks ?? [] };
      }
      for (const id of Object.keys(documents)) if (!found.has(keyOf('page', id)) && !changed(keyOf('page', id))) delete documents[id];
      for (const id of Object.keys(databases)) if (!found.has(keyOf('database', id)) && !changed(keyOf('database', id))) delete databases[id];
      for (const key of known.keys()) if (!found.has(key) && !changed(key)) known.delete(key);
      applying = true;
      try { store.setState({ workspace: { ...state.workspace, memberCount: memberCount ?? state.workspace.memberCount }, documents: repairPageTree(documents), databases, activePageId: documents[state.activePageId] ? state.activePageId : Object.keys(documents)[0] || '' }); }
      finally { applying = false; }
      report(rejected.size ? '部分页面的目录信息未通过校验，请修改对应页面后重试。' : '');
    })().finally(() => { listing = undefined; });
    return listing;
  }

  async function refreshContents() {
    await list();
    const [{ Doc, applyUpdate }, { readPage }, { readDatabase }] = await Promise.all([
      import('yjs'), import('../collaboration/pageModel'), import('../collaboration/databaseModel')]);
    const entries = Array.from(known.values());
    async function read() {
      for (let entry = entries.shift(); entry; entry = entries.shift()) {
        checkActive();
        const { id, kind } = entry;
        // Live rooms already contain the latest local edits, including edits still in transit.
        const live = () => kind === 'page' ? useCollaborationStore.getState().boundPageId === id :
          !!useDatabaseChannelStore.getState().channels[id]?.bound;
        if (live()) continue;
        const result = await fetch(documentsUrl + '/' + kind + '/' + pathPart(id) + '/state', {
          headers: { Authorization: 'Bearer ' + token() }, signal: abort.signal });
        if (!result.ok) throw new ApiError(result.status);
        if (result.status === 204) continue;
        const bytes = new Uint8Array(await result.arrayBuffer());
        checkActive();
        if (live() || pending.has(keyOf(kind, id))) continue;
        const shared = new Doc();
        applying = true;
        try {
          applyUpdate(shared, bytes);
          const state = store.getState();
          if (kind === 'page' && state.documents[id]) {
            const page = readPage(shared);
            if (page) store.setState({ documents: { ...state.documents, [id]: { ...state.documents[id], ...page } } });
          } else if (kind === 'database') {
            const database = readDatabase(shared);
            if (database) state.applyCollaborativeDatabase(id, database);
          }
        } finally { applying = false; shared.destroy(); }
      }
    }
    await Promise.all([read(), read()]);
  }

  const access: WorkspaceAccess = { base, workspaceId: workspace.id, userId, displayName, get accessToken() { return token(); },
    async tokenForRoom(kind, id) {
      checkActive();
      const key = keyOf(kind, id);
      while (!known.has(key) && pending.get(key)?.changes && !rejected.has(key)) {
        try { await flush(); }
        catch (error) {
          checkActive();
          if (error instanceof ApiError && error.status < 500 && error.status !== 429) throw error;
          failed(error);
          await new Promise(resolve => setTimeout(resolve, 1500));
        }
        checkActive();
      }
      if (!known.has(key)) throw new Error('文档尚未登记');
      return token();
    }, refreshContents };
  setWorkspaceAccess(access);
  const ready = (async () => {
    const snapshot = await storage.load();
    checkActive();
    const saved = snapshot?.workspace.id === workspace.id ? snapshot : null;
    for (const { receipt, ...edit } of journal.read()) {
      const key = keyOf(edit.kind, edit.id), previous = pending.get(key);
      pending.set(key, { ...edit, changes: edit.changes && { ...previous?.changes, ...edit.changes },
        receipts: [...previous?.receipts ?? [], receipt] });
    }
    store.getState().setStorageAdapter(storage);
    store.setState({ workspace: { id: workspace.id, name: workspace.name, icon: '📚', memberCount: 1 },
      documents: saved?.documents || {}, databases: saved?.databases || {}, activePageId: saved?.activePageId || '',
      isHydrated: false, storageStatus: 'idle', storageError: null, isSearchOpen: false });
    await list();
    checkActive();
    listen();
    initialized = true;
    store.setState({ isHydrated: true, storageStatus: storage.isPersistent ? 'saved' : 'degraded' });
  })();
  return { ready, refresh: list, failed, async leave() {
    clearTimeout(timer);
    await flush();
    await store.getState().saveToStorage();
  }, close() {
    closed = true; abort.abort(); clearTimeout(timer); unsubscribe?.();
    if (getWorkspaceAccess() !== access) return;
    setWorkspaceAccess(null);
    if (initialized) void store.getState().saveToStorage();
    store.getState().setStorageAdapter(new MemoryStorage());
    store.setState({ documents: {}, databases: {}, activePageId: '', isHydrated: false, isSearchOpen: false });
  } };
}
