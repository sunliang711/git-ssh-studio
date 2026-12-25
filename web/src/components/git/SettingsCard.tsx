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
    className="gs-card scroll-mt-16 space-y-4 p-5"
  >
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-[15px] font-medium text-[var(--gs-text)]">{module.title}</h2>
          <code className="font-mono text-[11px] text-[var(--gs-text-3)]">{module.code}</code>
          {pending && <StatusBadge tone="warn">未保存</StatusBadge>}
        </div>
        <p className="mt-1 text-[13px] text-[var(--gs-text-2)]">{module.subtitle}</p>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {actions}
        {pending && (
          <button
            type="button"
            onClick={onRevert}
            className="inline-flex h-7 items-center gap-1 rounded-full bg-[var(--gs-input)] px-2.5 text-[12px] text-[var(--gs-text-2)] hover:text-[var(--gs-text)]"
          >
            <RotateCcw className="h-3 w-3" />
            撤销改动
          </button>
        )}
        {onClear && (
          <button
            type="button"
            onClick={onClear}
            className="inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[12px] text-[var(--gs-text-3)] hover:bg-[var(--gs-danger-bg)] hover:text-[var(--gs-danger-text)]"
          >
            <Trash2 className="h-3 w-3" />
            删除这些配置
          </button>
        )}
      </div>
    </div>
    {pending?.issue && (
      <p role="alert" className="text-[13px] text-[var(--gs-danger-text)]">
        {pending.issue}
      </p>
    )}
    {children}
  </section>
);
