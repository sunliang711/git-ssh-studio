import React from 'react';
import { Plus, Trash2 } from 'lucide-react';

export const inputClass =
  'w-full rounded-lg border border-slate-700 bg-slate-950/90 px-3 py-2 font-mono text-xs text-slate-100 transition outline-none hover:border-slate-600 focus:border-sky-500/80 focus:ring-2 focus:ring-sky-500/20 aria-invalid:border-rose-500';

const smallButton =
  'inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs text-slate-200 hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40';

export const SmallButton: React.FC<React.ButtonHTMLAttributes<HTMLButtonElement>> = ({ className = '', ...props }) => (
  <button type="button" className={`${smallButton} ${className}`} {...props} />
);

export const AddButton: React.FC<{ onClick: () => void; children: React.ReactNode }> = ({ onClick, children }) => (
  <SmallButton onClick={onClick}>
    <Plus className="h-3.5 w-3.5 text-sky-400" />
    {children}
  </SmallButton>
);

export const RemoveButton: React.FC<{ label: string; onClick: () => void }> = ({ label, onClick }) => (
  <button
    type="button"
    onClick={onClick}
    aria-label={label}
    title={label}
    className="shrink-0 rounded-lg p-2 text-slate-500 hover:bg-rose-500/15 hover:text-rose-300"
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
  <div className={`min-w-0 space-y-1 ${className}`}>
    <div className="text-[11px] text-slate-400">{label}</div>
    {children}
  </div>
);

export const EmptyHint: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="rounded-lg border border-dashed border-slate-700 bg-slate-950/40 px-4 py-4 text-center text-xs text-slate-400">
    {children}
  </div>
);
