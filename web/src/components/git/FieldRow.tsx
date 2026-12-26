import React from 'react';
import { RotateCcw } from 'lucide-react';
import { ComboInput } from '../ComboInput';
import { Select } from '../Select';
import type { GitFieldDef } from './catalog';
import { inputClass } from '../controls';

interface FieldRowProps {
  field: GitFieldDef;
  value: string;
  savedValue: string | undefined;
  /** 不设置时实际会用的值，例如“沿用默认：main”。 */
  unsetLabel: string;
  overriddenBy?: string;
  extraAction?: React.ReactNode;
  moveAction?: React.ReactNode;
  onChange: (value: string) => void;
}

/** 一行一个设置：左边说明，右边直接改。留空或选“不设置”就是从文件里删掉。 */
export const FieldRow: React.FC<FieldRowProps> = ({
  field,
  value,
  savedValue,
  unsetLabel,
  overriddenBy,
  extraAction,
  moveAction,
  onChange,
}) => {
  const dirty = value.trim() !== (savedValue ?? '');
  const options = field.options || [];
  const known = options.some((o) => o.value === value) || value === '';

  return (
    <div className="grid gap-2 py-3 @xl:grid-cols-[minmax(0,1fr)_minmax(0,20rem)] @xl:items-center @xl:gap-6">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className="text-xs font-medium text-slate-100">{field.label}</span>
          <code className="text-[11px] text-slate-500">
            {field.section}.{field.key}
          </code>
          {value.trim() !== '' && overriddenBy && (
            <span className="rounded-full bg-[var(--gs-warn-bg)] px-2 py-0.5 text-[10px] font-medium text-[var(--gs-warn-text)]">
              已被 {overriddenBy} 覆盖
            </span>
          )}
        </div>
        <p className="mt-0.5 text-[11px] text-slate-400">{field.description}</p>
        {field.dangerHint && value === 'false' && (
          <p className="mt-1 text-[11px] text-amber-300/90">{field.dangerHint}</p>
        )}
      </div>
      <div className="min-w-0 space-y-1">
        <div className="flex items-center gap-1.5">
          <div className="min-w-0 flex-1">
            {field.kind === 'select' ? (
              <Select
                ariaLabel={field.label}
                value={value}
                onChange={onChange}
                placeholder={unsetLabel}
                options={[
                  ...options,
                  ...(known ? [] : [{ value, label: `${value}（当前值）` }]),
                  ...(value ? [{ value: '', label: '不设置' }] : []),
                ]}
              />
            ) : field.kind === 'combo' ? (
              <ComboInput
                ariaLabel={field.label}
                value={value}
                onChange={onChange}
                suggestions={field.suggestions}
                showAllOnExactMatch
                placeholder={unsetLabel}
              />
            ) : (
              <input
                aria-label={field.label}
                value={value}
                onChange={(e) => onChange(e.target.value)}
                placeholder={unsetLabel}
                className={inputClass}
              />
            )}
          </div>
          {extraAction}
          {moveAction}
        </div>
        {dirty && (
          <div className="flex items-center justify-between gap-2 text-[11px] text-amber-300">
            <span className="truncate">{savedValue ? `原来是 ${savedValue}` : '原来没有设置'}</span>
            <button
              type="button"
              onClick={() => onChange(savedValue ?? '')}
              aria-label={`还原${field.label}`}
              className="inline-flex shrink-0 items-center gap-1 rounded px-1 hover:bg-slate-800"
            >
              <RotateCcw className="h-3 w-3" />
              还原
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
