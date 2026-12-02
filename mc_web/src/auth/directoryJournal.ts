import { uniqueId } from '../utils/uniqueId';
import type { DocumentKind } from './workspaceAccess';

export interface DirectoryEdit {
  id: string;
  kind: DocumentKind;
  changes: Record<string, unknown> | null;
}
export interface JournalEntry extends DirectoryEdit { receipt: string; }

/** Each mutation owns its local receipt. A late response from another tab cannot clear a newer change. */
export function directoryJournal(scope: string) {
  const prefix = 'mc.directory.v1:' + scope + ':';
  let sequence = 0;
  const writer = uniqueId();
  function read(): JournalEntry[] {
    let storage: Storage;
    try { storage = window.localStorage; } catch { return []; }
    const keys = Object.keys(storage).filter(key => key.startsWith(prefix)).sort();
    return keys.flatMap(receipt => {
      const raw = storage.getItem(receipt);
      return raw ? [{...JSON.parse(raw), receipt}] : [];
    });
  }
  function add(edit: DirectoryEdit) {
    const receipt = prefix + Date.now().toString(36).padStart(10, '0') + ':' + writer + ':' + String(sequence++).padStart(7,'0');
    localStorage.setItem(receipt, JSON.stringify(edit));
    return receipt;
  }
  function acknowledge(receipts: string[]) {
    if (receipts.length) {
      try { for (const receipt of receipts) localStorage.removeItem(receipt); } catch { /* The server has already acknowledged the changes. */ }
    }
  }
  return { read, add, acknowledge };
}
