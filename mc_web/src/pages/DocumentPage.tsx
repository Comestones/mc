import React from 'react';
import { PageTitleInput } from '../components/editor/PageTitleInput';
import {
  Smile,
  Calendar,
  Clock,
} from 'lucide-react';
import { useWorkspaceStore } from '../store/useWorkspaceStore';
import { IconPicker } from '../components/common/IconPicker';
import { BlockEditor } from '../components/editor/BlockEditor';
import { cn } from '../utils/cn';

import { PageCover } from '../components/editor/PageCover';
import { TransferMenu } from '../transfer/TransferMenu';

export const DocumentPage: React.FC = () => {
  const { activePageId, documents, updatePage } = useWorkspaceStore();
  const doc = documents[activePageId];

  if (!doc) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center text-text-muted-light dark:text-text-muted-dark p-8">
        <div className="text-5xl mb-4">🌌</div>
        <h2 className="text-lg font-semibold text-text-primary-light dark:text-text-primary-dark">
          选择一个页面开始阅读与创作
        </h2>
        <p className="text-xs mt-1">从左侧目录选择现有文档，或点击加号新建页面</p>
      </div>
    );
  }

  const handleSelectIcon = (icon: string) => {
    updatePage(doc.id, { icon });
  };

  return (
    <div className="flex-1 overflow-y-auto bg-background-light dark:bg-background-dark transition-colors pb-32">
      <PageCover key={doc.id} pageId={doc.id} source={doc.coverImage} />

      {/* 2. 主页面内容限制容器 (Max Width Layout) */}
      <div className="max-w-4xl mx-auto px-6 sm:px-12">
        {/* 顶部操作区 (Icon + Hover Actions) */}
        <div className="relative mb-4">
          {/* 悬浮快捷添加图标/封面按钮（在没有封面或图标时展示） */}
          <div className="flex items-center gap-2 text-xs text-text-muted-light dark:text-text-muted-dark mb-2">
            {!doc.icon && (
              <button
                onClick={() => handleSelectIcon('📄')}
                className="flex items-center gap-1 hover:text-text-primary-light dark:hover:text-text-primary-dark transition-colors"
              >
                <Smile className="w-3.5 h-3.5" />
                <span>添加图标</span>
              </button>
            )}

          </div>

          {/* 页面 Icon */}
          {doc.icon && (
            <div className={cn(doc.coverImage ? '-mt-14 mb-2' : 'mb-2')}>
              <IconPicker currentIcon={doc.icon} onSelect={handleSelectIcon} />
            </div>
          )}

          {/* 页面大标题输入框 */}
          <PageTitleInput pageId={doc.id} value={doc.title} onChange={value => updatePage(doc.id, { title: value })} />

          {/* 页面时间元信息 */}
          <div className="flex items-center gap-4 text-xs text-text-muted-light dark:text-text-muted-dark mt-2 pb-4 border-b border-border-light/60 dark:border-border-dark/60">
            <span className="flex items-center gap-1">
              <Calendar className="w-3 h-3" />
              创建于 {new Date(doc.createdAt).toLocaleDateString()}
            </span>
            <span className="flex items-center gap-1">
              <Clock className="w-3 h-3" />
              最后更新 {new Date(doc.updatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
            </span>
            <TransferMenu pageId={doc.id} />
          </div>
        </div>

        {/* 3. Block 块级内容编辑区 */}
        <BlockEditor
          key={doc.id}
          documentId={doc.id}
          blocks={doc.blocks}
        />
      </div>
    </div>
  );
};
