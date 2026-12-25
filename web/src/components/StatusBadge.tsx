import React from 'react';

interface StatusBadgeProps {
  tone: 'ok' | 'warn' | 'error' | 'info' | 'shared' | 'local';
  children: React.ReactNode;
}

const styles: Record<StatusBadgeProps['tone'], string> = {
  ok: 'bg-[var(--gs-ok-bg)] text-[var(--gs-ok-text)] border-transparent',
  warn: 'bg-[var(--gs-warn-bg)] text-[var(--gs-warn-text)] border-transparent',
  error: 'bg-[var(--gs-danger-bg)] text-[var(--gs-danger-text)] border-transparent',
  info: 'bg-[var(--gs-status)] text-[var(--gs-text-2)] border-transparent',
  shared: 'bg-violet-500/15 text-violet-400 border-transparent',
  local: 'bg-[var(--gs-status)] text-[var(--gs-text-2)] border-transparent',
};

export const StatusBadge: React.FC<StatusBadgeProps> = ({ tone, children }) => (
  <span
    className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium ${styles[tone]}`}
  >
    {children}
  </span>
);
