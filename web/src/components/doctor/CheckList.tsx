import React from 'react';
import { AlertTriangle, ArrowRight, CheckCircle2, Copy, XCircle } from 'lucide-react';
import type { CheckItem } from '../../types/api';
import { SmallButton } from '../controls';
import type { NavTab } from '../Layout';

const PAGE: Record<CheckItem['category'], { tab: NavTab; label: string }> = {
  git: { tab: 'git', label: 'Git 配置' },
  ssh: { tab: 'ssh', label: 'SSH 主机' },
  tunnel: { tab: 'tunnels', label: 'SSH 隧道' },
};

interface CheckListProps {
  checks: CheckItem[];
  onNavigate: (tab: NavTab) => void;
  onCopy: (command: string) => void;
}

const Problem: React.FC<{ check: CheckItem } & Omit<CheckListProps, 'checks'>> = ({ check, onNavigate, onCopy }) => {
  const isError = check.status === 'error';
  const Icon = isError ? XCircle : AlertTriangle;
  const page = PAGE[check.category];
  return (
    <li
      className={`flex flex-wrap items-start gap-3 rounded-xl border p-4 ${
        isError ? 'border-rose-500/30 bg-rose-500/5' : 'border-amber-500/25 bg-amber-500/5'
      }`}
    >
      <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${isError ? 'text-rose-400' : 'text-amber-400'}`} />
      <div className="min-w-0 flex-1 basis-60 space-y-1">
        <h2 className="text-sm font-medium break-words text-slate-100">{check.title}</h2>
        <p className="text-xs break-words text-slate-400">{check.detail}</p>
        {check.suggestion && <p className="text-xs break-words text-slate-200">{check.suggestion}</p>}
        {check.command && <code className="block pt-1 text-xs break-all text-slate-100">{check.command}</code>}
      </div>
      {check.command ? (
        <SmallButton onClick={() => onCopy(check.command!)}>
          <Copy className="h-3.5 w-3.5" />
          复制命令
        </SmallButton>
      ) : (
        <SmallButton onClick={() => onNavigate(page.tab)}>
          去 {page.label}
          <ArrowRight className="h-3.5 w-3.5" />
        </SmallButton>
      )}
    </li>
  );
};

/** 有问题的排前面并给出处理办法，正常的只列一行。 */
export const CheckList: React.FC<CheckListProps> = ({ checks, onNavigate, onCopy }) => {
  const problems = [
    ...checks.filter((c) => c.status === 'error'),
    ...checks.filter((c) => c.status === 'warn'),
  ];
  const passed = checks.filter((c) => c.status === 'ok');

  return (
    <div className="space-y-4">
      {problems.length > 0 && (
        <ul aria-label="需要处理" className="space-y-2.5">
          {problems.map((c) => (
            <Problem key={c.id} check={c} onNavigate={onNavigate} onCopy={onCopy} />
          ))}
        </ul>
      )}
      {passed.length > 0 && (
        <ul
          aria-label="正常"
          className="divide-y divide-slate-800/70 rounded-xl border border-slate-800 bg-slate-900/60 px-4"
        >
          {passed.map((c) => (
            <li key={c.id} className="flex items-start gap-3 py-2.5 text-xs">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
              <span className="flex min-w-0 flex-wrap gap-x-3">
                <span className="text-slate-200">{c.title}</span>
                <span className="break-all text-slate-500">{c.detail}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};
