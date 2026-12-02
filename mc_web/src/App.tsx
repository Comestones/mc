import React, { useEffect } from 'react';
import { AppLayout } from './components/layout/AppLayout';
import { DocumentPage } from './pages/DocumentPage';
import { useWorkspaceStore } from './store/useWorkspaceStore';

import { getWorkspaceAccess, workspaceSocketUrl } from './auth/workspaceAccess';

const CollaborationChannel = React.lazy(() => import('./collaboration/CollaborationChannel'));

export const App: React.FC = () => {
  const theme = useWorkspaceStore(state => state.theme);
  const isHydrated = useWorkspaceStore(state => state.isHydrated);
  const hydrateStore = useWorkspaceStore(state => state.hydrateStore);

  useEffect(() => {
    if (!getWorkspaceAccess()) void hydrateStore();
  }, [hydrateStore]);

  useEffect(() => {
    if (theme === 'dark') {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  }, [theme]);

  if (!isHydrated) {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-background-light dark:bg-background-dark text-text-muted-light dark:text-text-muted-dark select-none">
        <div className="flex flex-col items-center gap-3">
          <div className="w-7 h-7 rounded-full border-2 border-blue-500 border-t-transparent animate-spin" />
          <span className="text-xs font-medium tracking-wide">正在载入知识库工作区...</span>
        </div>
      </div>
    );
  }

  return (
    <AppLayout>
      {workspaceSocketUrl(import.meta.env.VITE_COLLABORATION_URL) && <React.Suspense fallback={null}><CollaborationChannel /></React.Suspense>}
      <DocumentPage />
    </AppLayout>
  );
};

export default App;
