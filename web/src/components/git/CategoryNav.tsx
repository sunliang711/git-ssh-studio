import React from 'react';
import { Search, X } from 'lucide-react';
import { getModuleCategory, GIT_CATEGORIES, type GitCategoryId } from './catalog';
import type { PendingChange } from './pending';

interface CategoryNavProps {
  active: GitCategoryId;
  query: string;
  changes: PendingChange[];
  onSelect: (id: GitCategoryId) => void;
  onQueryChange: (query: string) => void;
}

/** 顶部胶囊分类栏 + 右侧搜索框，匹配 Figma 02 Git 配置。 */
export const CategoryNav: React.FC<CategoryNavProps> = ({ active, query, changes, onSelect, onQueryChange }) => (
  <div className="flex flex-wrap items-center justify-between gap-3">
    <nav aria-label="设置分类" className="inline-flex flex-wrap items-center rounded-full bg-[var(--gs-input)] p-1">
      {GIT_CATEGORIES.map((c) => {
        const current = !query && active === c.id;
        const unsaved = changes
          .filter((p) => getModuleCategory(p.module) === c.id)
          .reduce((sum, p) => sum + p.count, 0);
        return (
          <button
            key={c.id}
            type="button"
            aria-current={current ? 'true' : undefined}
            onClick={() => onSelect(c.id)}
            className={`inline-flex h-7 items-center gap-1.5 rounded-full px-3.5 text-[13px] font-medium transition-all ${
              current
                ? 'bg-[var(--gs-card)] text-[var(--gs-text)] shadow-xs'
                : 'text-[var(--gs-text-2)] hover:text-[var(--gs-text)]'
            }`}
          >
            <span>{c.label}</span>
            {unsaved > 0 && (
              <span
                title={`${unsaved} 处未保存`}
                className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--gs-warn-bg)] px-1 text-[10px] font-semibold text-[var(--gs-warn-text)] tabular-nums"
              >
                {unsaved}
              </span>
            )}
          </button>
        );
      })}
    </nav>

    <div className="relative min-w-[210px] sm:w-64">
      <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[var(--gs-text-3)]" />
      <input
        aria-label="搜索设置"
        value={query}
        onChange={(e) => onQueryChange(e.target.value)}
        placeholder="搜索 Git 设置"
        className="h-9 w-full rounded-full bg-[var(--gs-card)] pr-8 pl-9 text-[13px] text-[var(--gs-text)] shadow-[var(--gs-shadow-card)] outline-none placeholder:text-[var(--gs-text-3)]"
      />
      {query && (
        <button
          type="button"
          aria-label="清空搜索"
          onClick={() => onQueryChange('')}
          className="absolute inset-y-0 right-0 px-3 text-[var(--gs-text-3)] hover:text-[var(--gs-text)]"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  </div>
);
