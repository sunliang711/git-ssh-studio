import React from 'react';
import { Plus, Trash2 } from 'lucide-react';

export const inputClass =
  'w-full rounded-[12px] border border-transparent bg-[var(--gs-input)] px-3 py-2 font-mono text-[13px] text-[var(--gs-text)] transition outline-none hover:border-[var(--gs-border)] focus:border-[var(--gs-blue)] aria-invalid:border-[var(--gs-danger)]';

const smallButton =
  'inline-flex h-8 items-center gap-1.5 rounded-full bg-[var(--gs-input)] px-3 text-[13px] font-medium text-[var(--gs-text)] hover:bg-[var(--gs-status)] active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-40';

export const SmallButton: React.FC<React.ButtonHTMLAttributes<HTMLButtonElement>> = ({ className = '', ...props }) => (
  <button type="button" className={`${smallButton} ${className}`} {...props} />
);

export const AddButton: React.FC<{ onClick: () => void; children: React.ReactNode }> = ({ onClick, children }) => (
  <SmallButton onClick={onClick}>
    <Plus className="h-3.5 w-3.5 text-[var(--gs-text-2)]" />
    {children}
  </SmallButton>
);

export const RemoveButton: React.FC<{ label: string; onClick: () => void }> = ({ label, onClick }) => (
  <button
    type="button"
    onClick={onClick}
    aria-label={label}
    title={label}
    className="shrink-0 rounded-full p-2 text-[var(--gs-text-3)] hover:bg-[var(--gs-danger-bg)] hover:text-[var(--gs-danger-text)]"
  >
    <Trash2 className="h-3.5 w-3.5" />
  </button>
);

/** 带小标题的输入项。 */
export const Labeled: React.FC<{ label: string; className?: string; children: React.ReactNode }> = ({
  label,
  className = '',
  children,
}) => (
  <div className={`min-w-0 space-y-1.5 ${className}`}>
    <div className="text-[12px] font-medium text-[var(--gs-text-2)]">{label}</div>
    {children}
  </div>
);

export const EmptyHint: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="rounded-[16px] border border-dashed border-[var(--gs-border)] bg-[var(--gs-workspace)] px-4 py-6 text-center text-[13px] text-[var(--gs-text-3)]">
    {children}
  </div>
);
