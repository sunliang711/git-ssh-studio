import React from 'react';
import { setupTargetId } from './setupValidation';

interface ControlProps {
  id: string;
  'aria-invalid': boolean;
  'aria-describedby'?: string;
}

interface SetupFieldProps {
  name: string;
  label: React.ReactNode;
  required?: boolean;
  hint?: React.ReactNode;
  error?: string;
  /** 标签行右侧的附加操作或标记。 */
  aside?: React.ReactNode;
  className?: string;
  children: (control: ControlProps) => React.ReactNode;
}

/** 表单字段外壳：统一标签、必填标记、说明与就地错误提示，并把标签和输入框关联起来。 */
export const SetupField: React.FC<SetupFieldProps> = ({
  name,
  label,
  required,
  hint,
  error,
  aside,
  className = '',
  children,
}) => {
  const id = setupTargetId(name);
  const noteId = `${id}-note`;
  const note = error || hint;
  return (
    <div className={className}>
      <div className="flex min-h-6 flex-wrap items-center justify-between gap-2">
        <label htmlFor={id} className="text-xs text-slate-300">
          {label}
          {required && (
            <span className="ml-1 text-rose-400" title="必填">
              *
            </span>
          )}
        </label>
        {aside}
      </div>
      <div className="mt-1">
        {children({
          id,
          'aria-invalid': Boolean(error),
          'aria-describedby': note ? noteId : undefined,
        })}
      </div>
      {note && (
        <p id={noteId} className={`mt-1 text-[11px] ${error ? 'text-rose-400' : 'text-slate-500'}`}>
          {note}
        </p>
      )}
    </div>
  );
};

export const setupInputCls =
  'w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none aria-invalid:border-rose-500';
