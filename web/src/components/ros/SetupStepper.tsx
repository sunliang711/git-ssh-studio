import React from 'react';
import { AlertTriangle, Check } from 'lucide-react';

export interface SetupStepperItem {
  id: number;
  label: string;
  /** 该步骤当前取值的一句话概括。 */
  brief: string;
  issueCount: number;
  /** 用户已看过该步骤；没看过的步骤不标完成也不报错。 */
  reviewed: boolean;
}

interface SetupStepperProps {
  steps: SetupStepperItem[];
  current: number;
  onSelect: (step: number) => void;
}

export const SetupStepper: React.FC<SetupStepperProps> = ({ steps, current, onSelect }) => (
  <ol className="grid grid-cols-5 gap-1 rounded-xl border border-slate-800 bg-slate-900/60 p-2 sm:gap-2">
    {steps.map((item) => {
      const active = item.id === current;
      const incomplete = item.reviewed && item.issueCount > 0;
      const done = item.reviewed && item.issueCount === 0 && !active;
      const brief = incomplete ? `${item.issueCount} 项待补全` : item.brief;
      return (
        <li key={item.id} className="min-w-0">
          <button
            type="button"
            aria-current={active ? 'step' : undefined}
            aria-label={`第 ${item.id + 1} 步 ${item.label}，${brief}`}
            title={`${item.label} · ${brief}`}
            onClick={() => onSelect(item.id)}
            className={`flex w-full items-center justify-center gap-2.5 rounded-lg px-2 py-2 text-left transition sm:justify-start sm:px-3 ${
              active ? 'bg-sky-500/15 ring-1 ring-sky-500/60' : 'hover:bg-slate-800/60'
            }`}
          >
            <span
              className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${
                incomplete
                  ? 'bg-amber-500/20 text-amber-300'
                  : active
                    ? 'bg-sky-600 text-white'
                    : done
                      ? 'bg-emerald-500/20 text-emerald-300'
                      : 'bg-slate-800 text-slate-400'
              }`}
            >
              {incomplete ? (
                <AlertTriangle className="h-3.5 w-3.5" />
              ) : done ? (
                <Check className="h-3.5 w-3.5" />
              ) : (
                item.id + 1
              )}
            </span>
            <span className="hidden min-w-0 sm:block">
              <span
                className={`block truncate text-xs font-medium ${active ? 'text-slate-100' : 'text-slate-300'}`}
              >
                {item.label}
              </span>
              <span
                className={`block truncate text-[11px] ${incomplete ? 'text-amber-300' : 'text-slate-500'}`}
              >
                {brief}
              </span>
            </span>
          </button>
        </li>
      );
    })}
  </ol>
);
