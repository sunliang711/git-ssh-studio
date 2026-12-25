import React from 'react';

interface PageSkeletonProps {
  label?: string;
  rows?: number;
}

export const PageSkeleton: React.FC<PageSkeletonProps> = ({ label = '正在加载...', rows = 4 }) => (
  <div className="space-y-4" aria-busy="true" aria-label={label}>
    <div className="gs-card space-y-3 p-5">
      <div className="h-4 w-36 animate-pulse rounded-full bg-[var(--gs-input)]" />
      <div className="space-y-2.5 pt-2">
        {Array.from({ length: rows }).map((_, i) => (
          <div key={i} className="h-12 animate-pulse rounded-[12px] bg-[var(--gs-workspace)]" />
        ))}
      </div>
    </div>
  </div>
);
