import { isDesktop } from './desktopServer';
export type DocumentKind = 'page' | 'database';
export interface WorkspaceAccess {
  base: string;
  userId: string;
  displayName?: string;
  workspaceId: string;
  readonly accessToken: string;
  tokenForRoom(kind: DocumentKind, id: string): Promise<string>;
  refreshContents(): Promise<void>;
}

let active: WorkspaceAccess | null = null;

export function getWorkspaceAccess() {
  return active;
}

export function setWorkspaceAccess(access: WorkspaceAccess | null) {
  active = access;
}

export async function refreshWorkspaceContents() {
  await active?.refreshContents();
}

export function workspaceSocketUrl(configured?: string) {
  const access = getWorkspaceAccess();
  if (access && isDesktop() && localStorage.getItem('mc.desktop.server')) configured = '/ws';
  if ((configured?.startsWith('/') && !configured.startsWith('//')) || (!configured && access)) {
    const url = new URL(configured || '/ws', access?.base || window.location.origin);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    return url.href;
  }
  return configured;
}
