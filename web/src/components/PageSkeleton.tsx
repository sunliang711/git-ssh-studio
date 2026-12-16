import React from 'react';

/** 页面首次加载时的占位骨架，替代单行“正在加载...”文字。 */
export const PageSkeleton: React.FC<{ label: string; rows?: number }> = ({ label, rows = 4 }) => (
  <div className="space-y-6" aria-busy="true" aria-live="polite">
    <div className="space-y-2">
      <div className="h-6 w-56 animate-pulse rounded-md bg-slate-800/80" />
      <div className="h-4 w-96 max-w-full animate-pulse rounded-md bg-slate-800/50" />
    </div>
    <div className="grid gap-3">
      {Array.from({ length: rows }, (_, i) => (
        <div
          key={i}
          className="h-20 animate-pulse rounded-xl border border-slate-800 bg-slate-900/60"
          style={{ animationDelay: `${i * 120}ms` }}
        />
      ))}
    </div>
    <p className="text-xs text-slate-500">{label}</p>
  </div>
);
