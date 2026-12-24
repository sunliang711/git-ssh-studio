import React from 'react';
import type { PendingChange } from './pending';
import type { GitTarget } from './targets';

interface TargetPickerProps {
  targets: GitTarget[];
  selected: string;
  changes: PendingChange[];
  onSelect: (path: string) => void;
}

/** 选择下面的设置对谁生效；每一项对应一个配置文件。 */
export const TargetPicker: React.FC<TargetPickerProps> = ({ targets, selected, changes, onSelect }) => (
  <div className="space-y-2">
    <div className="text-xs text-slate-400">下面的设置对谁生效？</div>
    <div role="radiogroup" aria-label="设置对谁生效" className="flex flex-wrap gap-2">
      {targets.map((t) => {
        const active = t.path === selected;
        const extra = t.rules.length > 1 ? ` 等 ${t.rules.length} 个条件` : '';
        return (
          <button
            key={t.path}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onSelect(t.path)}
            className={`max-w-full rounded-lg border px-3 py-2 text-left transition ${
              active ? 'border-sky-500/60 bg-sky-500/10' : 'border-slate-800 bg-slate-900/60 hover:border-slate-700'
            }`}
          >
            <div className="flex items-center gap-1.5 text-xs font-medium text-slate-100">
              <span className="truncate">
                {t.title}
                {extra}
              </span>
              {changes.some((c) => c.targetPath === t.path) && (
                <span title="有未保存的改动" className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-400" />
              )}
            </div>
            <div className="mt-0.5 truncate font-mono text-[11px] text-slate-500">{t.displayPath}</div>
          </button>
        );
      })}
    </div>
  </div>
);
