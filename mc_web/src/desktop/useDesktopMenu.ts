import { useEffect } from 'react';
import { useWorkspaceStore } from '../store/useWorkspaceStore';

export function useDesktopMenu() {
  useEffect(() => {
    if (!('__TAURI_INTERNALS__' in window)) return;
    const newPage = () => useWorkspaceStore.getState().createPage(null, '新建页面', '📄');
    const findPage = () => useWorkspaceStore.getState().setIsSearchOpen(true);
    window.addEventListener('mc-desktop-new-page', newPage);
    window.addEventListener('mc-desktop-find-page', findPage);
    return () => {
      window.removeEventListener('mc-desktop-new-page', newPage);
      window.removeEventListener('mc-desktop-find-page', findPage);
    };
  }, []);
}
