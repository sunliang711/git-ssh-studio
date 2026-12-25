import React from 'react';
import { AlertTriangle, Check, ChevronRight } from 'lucide-react';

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
  title?: string;
  subtitle?: string;
  action?: React.ReactNode;
}

export const SetupStepper: React.FC<SetupStepperProps> = ({
  steps,
  current,
  onSelect,
  title = '初始化脚本',
  subtitle = '按步骤填写参数并生成 setup.rsc',
  action,
}) => (
  <div className="gs-card p-5">
    <div className="flex items-start justify-between gap-2">
      <div>
        <h2 className="text-[15px] font-medium text-[var(--gs-text)]">{title}</h2>
        <p className="mt-0.5 text-[12px] text-[var(--gs-text-3)]">{subtitle}</p>
      </div>
      {action}
    </div>

    <ol className="mt-4 space-y-1.5">
      {steps.map((item) => {
        const active = item.id === current;
        const incomplete = item.reviewed && item.issueCount > 0;
        const done = item.reviewed && item.issueCount === 0 && !active;
        const brief = incomplete ? `${item.issueCount} 项待补全` : item.brief;
        return (
          <li key={item.id}>
            <button
              type="button"
              aria-current={active ? 'step' : undefined}
              aria-label={`第 ${item.id + 1} 步 ${item.label}，${brief}`}
              onClick={() => onSelect(item.id)}
              className={`flex w-full items-center gap-3 rounded-[14px] px-3 py-2.5 text-left transition ${
                active ? 'bg-[var(--gs-input)]' : 'hover:bg-[var(--gs-workspace)]'
              }`}
            >
              <span
                className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[13px] font-medium ${
                  incomplete
                    ? 'bg-[var(--gs-warn-bg)] text-[var(--gs-warn-text)]'
                    : active
                      ? 'bg-[var(--gs-primary)] text-[var(--gs-primary-fg)]'
                      : done
                        ? 'bg-[var(--gs-ok-bg)] text-[var(--gs-ok-text)]'
                        : 'bg-[var(--gs-status)] text-[var(--gs-text-2)]'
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
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[14px] font-medium text-[var(--gs-text)]">
                  {item.label}
                </span>
                <span
                  className={`block truncate text-[12px] ${
                    incomplete ? 'text-[var(--gs-warn-text)]' : 'text-[var(--gs-text-3)]'
                  }`}
                >
                  {brief}
                </span>
              </span>
              <ChevronRight className="h-4 w-4 shrink-0 text-[var(--gs-text-3)]" />
            </button>
          </li>
        );
      })}
    </ol>
  </div>
);
