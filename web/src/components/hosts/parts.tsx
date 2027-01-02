import React, { useState } from 'react';
import { KeyRound, TriangleAlert } from 'lucide-react';
import type { ValueChange } from '../../types/remote';
import { inputClass } from '../controls';
import { PrimaryButton } from '../ui/primitives';
import { formatValue } from './format';

export const Notice: React.FC<{ tone: 'warn' | 'error' | 'info'; children: React.ReactNode }> = ({ tone, children }) => {
  const color =
    tone === 'warn'
      ? 'bg-[var(--gs-warn-bg)] text-[var(--gs-warn-text)]'
      : tone === 'error'
        ? 'bg-[var(--gs-danger-bg)] text-[var(--gs-danger-text)]'
        : 'bg-[var(--gs-workspace)] text-[var(--gs-text-2)]';
  return (
    <div className={`flex items-start gap-2 rounded-[12px] px-3 py-2 text-[13px] leading-5 ${color}`}>
      {tone !== 'info' && <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />}
      <div className="min-w-0 flex-1 break-words">{children}</div>
    </div>
  );
};

/** sudo 密码输入框。密码只留在输入框里，提交后立即清空。 */
export const PasswordForm: React.FC<{
  label: string;
  submit: string;
  busy?: boolean;
  disabled?: boolean;
  onSubmit: (password: string) => void;
}> = ({ label, submit, busy, disabled, onSubmit }) => {
  const [password, setPassword] = useState('');
  return (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (!password || busy || disabled) return;
        onSubmit(password);
        setPassword('');
      }}
    >
      <label className="min-w-[200px] flex-1 space-y-1.5">
        <span className="flex items-center gap-1.5 text-[12px] font-medium text-[var(--gs-text-2)]">
          <KeyRound className="h-3.5 w-3.5" />
          {label}
        </span>
        <input
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="off"
          className={inputClass}
        />
      </label>
      <PrimaryButton type="submit" disabled={!password || busy || disabled} className="h-[38px]">
        {submit}
      </PrimaryButton>
    </form>
  );
};

export const ChangeTable: React.FC<{ changes: ValueChange[]; after: string }> = ({ changes, after }) => (
  <div className="overflow-x-auto">
    <table className="w-full text-left text-[13px]">
      <thead className="text-[12px] text-[var(--gs-text-3)]">
        <tr>
          <th className="py-1 pr-4 font-normal">项目</th>
          <th className="py-1 pr-4 font-normal">原来</th>
          <th className="py-1 font-normal">{after}</th>
        </tr>
      </thead>
      <tbody>
        {changes.map((c) => {
          const changed = c.before !== c.after;
          return (
            <tr key={c.label} className="border-t border-[var(--gs-divider)]">
              <td className="py-1.5 pr-4 text-[var(--gs-text-2)]">{c.label}</td>
              <td className="py-1.5 pr-4 font-mono break-all text-[var(--gs-text-3)]">{formatValue(c.type, c.before)}</td>
              <td
                className={`py-1.5 font-mono break-all ${changed ? 'font-medium text-[var(--gs-text)]' : 'text-[var(--gs-text-3)]'}`}
              >
                {formatValue(c.type, c.after)}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  </div>
);

export const CodeBlock: React.FC<{ children: string; className?: string }> = ({ children, className = '' }) => (
  <pre
    className={`overflow-auto rounded-[12px] bg-[var(--gs-workspace)] p-3 font-mono text-[12px] leading-5 whitespace-pre-wrap break-all text-[var(--gs-text-2)] ${className}`}
  >
    {children}
  </pre>
);

export const SubTitle: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <h4 className="text-[12px] font-medium text-[var(--gs-text-3)]">{children}</h4>
);
