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

/** 左侧目录：搜索框加分类，分类旁边显示有几处没保存。窄屏时变成顶部横排。 */
export const CategoryNav: React.FC<CategoryNavProps> = ({ active, query, changes, onSelect, onQueryChange }) => (
  <div className="space-y-3 lg:sticky lg:top-20 lg:self-start">
    <div className="relative">
      <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
      <input
        aria-label="搜索设置"
        value={query}
        onChange={(e) => onQueryChange(e.target.value)}
        placeholder="搜索设置"
        className="w-full rounded-lg border border-slate-700 bg-slate-950/90 py-2 pr-8 pl-8 text-xs text-slate-100 outline-none focus:border-sky-500/80 focus:ring-2 focus:ring-sky-500/20"
      />
      {query && (
        <button
          type="button"
          aria-label="清空搜索"
          onClick={() => onQueryChange('')}
          className="absolute inset-y-0 right-0 px-2.5 text-slate-400 hover:text-slate-100"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
    <nav aria-label="设置分类" className="flex flex-wrap gap-1 lg:flex-col">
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
            className={`flex items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-xs font-medium ${
              current ? 'bg-sky-500/15 text-sky-300' : 'text-slate-300 hover:bg-slate-800/60 hover:text-slate-100'
            }`}
          >
            {c.label}
            {unsaved > 0 && (
              <span
                title={`${unsaved} 处未保存`}
                className="rounded-full bg-amber-500/20 px-1.5 text-[10px] leading-4 font-semibold text-amber-300"
              >
                {unsaved}
              </span>
            )}
          </button>
        );
      })}
    </nav>
  </div>
);
