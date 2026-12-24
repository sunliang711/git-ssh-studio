import React from 'react';
import { RotateCcw, Trash2 } from 'lucide-react';
import { StatusBadge } from '../StatusBadge';
import type { GitModuleDef } from './catalog';
import type { PendingChange } from './pending';

interface SettingsCardProps {
  module: GitModuleDef;
  pending?: PendingChange;
  /** 撤销本卡片未保存的改动。 */
  onRevert: () => void;
  /** 删除本卡片在文件里的全部配置；没有内容可删时不传。 */
  onClear?: () => void;
  actions?: React.ReactNode;
  children: React.ReactNode;
}

/** 所有设置卡片共用的外框：标题、未保存标记、撤销和删除。 */
export const SettingsCard: React.FC<SettingsCardProps> = ({
  module,
  pending,
  onRevert,
  onClear,
  actions,
  children,
}) => (
  <section
    id={`git-${module.id}`}
    aria-label={module.title}
    className="scroll-mt-16 space-y-4 rounded-xl border border-slate-800 bg-slate-900/60 p-5"
  >
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-base font-semibold text-slate-100">{module.title}</h2>
          <code className="text-[11px] text-slate-500">{module.code}</code>
          {pending && <StatusBadge tone="warn">未保存</StatusBadge>}
        </div>
        <p className="mt-1 text-xs text-slate-400">{module.subtitle}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {actions}
        {pending && (
          <button
            type="button"
            onClick={onRevert}
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs text-slate-400 hover:bg-slate-800 hover:text-slate-100"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            撤销改动
          </button>
        )}
        {onClear && (
          <button
            type="button"
            onClick={onClear}
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs text-slate-400 hover:bg-rose-500/15 hover:text-rose-300"
          >
            <Trash2 className="h-3.5 w-3.5" />
            删除这些配置
          </button>
        )}
      </div>
    </div>
    {pending?.issue && (
      <p role="alert" className="text-xs text-rose-300">
        {pending.issue}
      </p>
    )}
    {children}
  </section>
);
