import React, { useState } from 'react';
import { AlertTriangle, ChevronDown } from 'lucide-react';
import { setupTargetId } from './setupValidation';

interface SetupToggleCardProps {
  /** 模块名，与校验结果里的 target 对应。 */
  name: string;
  title: string;
  desc: string;
  enabled: boolean;
  onToggle: (next: boolean) => void;
  /** 收起时展示的当前取值，免去逐个展开查看。 */
  summary?: string;
  issues?: string[];
  defaultOpen?: boolean;
  children: React.ReactNode;
}

/** 可开关的功能模块：开关负责启停，标题区负责展开/收起参数；有未补全项时保持展开。 */
export const SetupToggleCard: React.FC<SetupToggleCardProps> = ({
  name,
  title,
  desc,
  enabled,
  onToggle,
  summary,
  issues = [],
  defaultOpen = false,
  children,
}) => {
  const [open, setOpen] = useState(defaultOpen);
  const hasIssues = enabled && issues.length > 0;
  const expanded = enabled && (open || hasIssues);

  const toggle = (next: boolean) => {
    onToggle(next);
    setOpen(next);
  };

  return (
    <div
      id={setupTargetId(name)}
      tabIndex={-1}
      className={`scroll-mt-16 rounded-xl border outline-none transition ${
        hasIssues
          ? 'border-rose-500/50 bg-slate-900/80'
          : enabled
            ? 'border-slate-700 bg-slate-900/80'
            : 'border-slate-800 bg-slate-950/40'
      }`}
    >
      <div className="flex items-center gap-3 px-4 py-3">
        <button
          type="button"
          role="switch"
          aria-checked={enabled}
          aria-label={title}
          onClick={() => toggle(!enabled)}
          className={`relative h-5 w-9 shrink-0 rounded-full ${enabled ? 'bg-sky-600' : 'bg-slate-700'}`}
        >
          <span
            className={`absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform ${
              enabled ? 'translate-x-4' : ''
            }`}
          />
        </button>

        <button
          type="button"
          aria-expanded={enabled ? expanded : undefined}
          onClick={() => (enabled ? setOpen(!expanded) : toggle(true))}
          className="flex min-w-0 flex-1 items-center gap-3 text-left"
        >
          <span className="min-w-0 flex-1 sm:flex sm:items-center sm:gap-4">
            <span className="block min-w-0 flex-1">
              <span
                className={`block text-sm font-medium ${enabled ? 'text-slate-100' : 'text-slate-300'}`}
              >
                {title}
              </span>
              <span className="mt-0.5 block text-xs text-slate-400">{desc}</span>
            </span>
            {enabled && !expanded && summary && (
              <span className="mt-1 block break-words font-mono text-[11px] text-sky-300 sm:mt-0 sm:max-w-[50%] sm:text-right">
                {summary}
              </span>
            )}
          </span>
          {enabled && (
            <ChevronDown
              className={`h-4 w-4 shrink-0 text-slate-400 transition-transform ${expanded ? 'rotate-180' : ''}`}
            />
          )}
        </button>
      </div>

      {expanded && (
        <div className="space-y-3 border-t border-slate-800 p-4">
          {hasIssues && (
            <ul className="space-y-1 text-xs text-rose-400">
              {issues.map((msg) => (
                <li key={msg} className="flex items-start gap-1.5">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  {msg}
                </li>
              ))}
            </ul>
          )}
          {children}
        </div>
      )}
    </div>
  );
};
