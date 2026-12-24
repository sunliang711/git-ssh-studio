import React from 'react';
import { ArrowRight, Lock } from 'lucide-react';
import type { diffProfileChanges } from './setupProfileDiff';

interface ProfileDiffListProps {
  changes: ReturnType<typeof diffProfileChanges>;
}

export const ProfileDiffList: React.FC<ProfileDiffListProps> = ({ changes }) => (
  <div className="max-h-60 divide-y divide-slate-800/80 overflow-y-auto rounded-lg border border-amber-500/30 bg-slate-950/60 text-xs">
    {changes.map((item) => (
      <div
        key={item.id}
        className="grid gap-1.5 px-3 py-2 sm:grid-cols-[minmax(180px,auto)_1fr] sm:items-center sm:gap-3"
      >
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="rounded border border-slate-700/80 bg-slate-800/80 px-1.5 py-0.5 text-[10px] text-slate-400">
            {item.group}
          </span>
          <span className="font-medium text-slate-200">{item.label}</span>
          {item.isSecret && <Lock className="h-3 w-3 text-slate-500" aria-label="凭据已脱敏展示" />}
        </div>
        <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px]">
          <span className="break-all rounded bg-rose-500/10 px-1.5 py-0.5 text-rose-300/90 line-through">
            {item.before}
          </span>
          <ArrowRight className="h-3 w-3 shrink-0 text-slate-500" />
          <span className="break-all rounded bg-emerald-500/10 px-1.5 py-0.5 text-emerald-300">
            {item.after}
          </span>
        </div>
      </div>
    ))}
  </div>
);
