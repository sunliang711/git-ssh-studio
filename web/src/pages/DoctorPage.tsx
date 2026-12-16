import React, { useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  History,
  RotateCcw,
  Search,
  XCircle,
} from 'lucide-react';
import { api } from '../api/client';
import type { BackupRecord, CheckItem, DoctorResponse, GitSimulateResult } from '../types/api';
import type { NavTab } from '../components/Layout';
import { PageSkeleton } from '../components/PageSkeleton';
import { StatusBadge } from '../components/StatusBadge';

const CATEGORY_TAB: Record<CheckItem['category'], { tab: NavTab; label: string }> = {
  git: { tab: 'git', label: 'Git 配置' },
  ssh: { tab: 'ssh', label: 'SSH 分层主机' },
  tunnel: { tab: 'tunnels', label: 'SSH 隧道' },
};

const STATUS_STYLE: Record<CheckItem['status'], { icon: typeof CheckCircle2; iconCls: string; cardCls: string }> = {
  ok: {
    icon: CheckCircle2,
    iconCls: 'text-emerald-400',
    cardCls: 'border-slate-800 bg-slate-900/60',
  },
  warn: {
    icon: AlertTriangle,
    iconCls: 'text-amber-400',
    cardCls: 'border-amber-500/25 bg-amber-500/[0.04]',
  },
  error: {
    icon: XCircle,
    iconCls: 'text-rose-400',
    cardCls: 'border-rose-500/30 bg-rose-500/[0.05]',
  },
};

interface DoctorPageProps {
  doctor: DoctorResponse | null;
  backups: BackupRecord[];
  onRefreshAll: () => Promise<void>;
  onNotify: (tone: 'ok' | 'error', text: string) => void;
  onNavigate: (tab: NavTab) => void;
}

export const DoctorPage: React.FC<DoctorPageProps> = ({
  doctor,
  backups,
  onRefreshAll,
  onNotify,
  onNavigate,
}) => {
  const [simInput, setSimInput] = useState('https://github.com/sunliang711/init');
  const [simResult, setSimResult] = useState<GitSimulateResult | null>(null);
  const [simBusy, setSimBusy] = useState(false);
  const [restoringId, setRestoringId] = useState<string | null>(null);

  const handleSimulate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!simInput.trim()) return;
    setSimBusy(true);
    try {
      const res = await api.simulateGit(simInput);
      setSimResult(res);
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setSimBusy(false);
    }
  };

  const handleRestore = async (id: string) => {
    if (!window.confirm(`确认把配置文件回滚到快照 ${id} 吗？`)) return;
    setRestoringId(id);
    try {
      await api.restoreBackup(id);
      onNotify('ok', `已回滚至快照 ${id}`);
      await onRefreshAll();
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setRestoringId(null);
    }
  };

  if (!doctor) {
    return <PageSkeleton label="正在加载本机体检信息..." rows={6} />;
  }

  const { counts, checks } = doctor.report;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-100">环境体检总览</h1>
          <p className="mt-1 text-sm text-slate-400">
            实时检查 Git、SSH 分层 Include、1Password 签名组件与后台隧道状态
          </p>
        </div>
        <div className="flex items-center gap-2">
          <StatusBadge tone="ok">{counts.ok} 通过</StatusBadge>
          <StatusBadge tone="warn">{counts.warn} 警告</StatusBadge>
          <StatusBadge tone="error">{counts.error} 错误</StatusBadge>
        </div>
      </div>

      {/* Diagnostic checklist */}
      <div className="grid gap-3">
        {checks.map((c) => {
          const style = STATUS_STYLE[c.status] ?? STATUS_STYLE.error;
          const Icon = style.icon;
          const target = CATEGORY_TAB[c.category];
          return (
            <div key={c.id} className={`rounded-xl border p-4 ${style.cardCls}`}>
              <div className="flex items-start gap-3">
                <Icon className={`mt-0.5 h-5 w-5 shrink-0 ${style.iconCls}`} />
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium text-slate-100">{c.title}</span>
                    <span className="rounded border border-slate-700 bg-slate-800/60 px-1.5 py-px font-mono text-[10px] tracking-wide text-slate-400">
                      {c.category.toUpperCase()}
                    </span>
                  </div>
                  <p className="text-xs leading-relaxed break-words text-slate-300">{c.detail}</p>
                  {c.suggestion && (
                    <p className="text-xs text-amber-300/90">建议：{c.suggestion}</p>
                  )}
                </div>
                {c.status !== 'ok' && target && (
                  <button
                    type="button"
                    onClick={() => onNavigate(target.tab)}
                    className="inline-flex shrink-0 items-center gap-1 self-center rounded-md border border-slate-700 bg-slate-800/60 px-2.5 py-1 text-xs text-slate-200 hover:border-slate-600 hover:bg-slate-800"
                  >
                    前往 {target.label}
                    <ArrowRight className="h-3 w-3" />
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Git identity simulator */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
        <h2 className="text-base font-semibold text-slate-100">Git 生效身份模拟器</h2>
        <p className="mt-1 text-xs text-slate-400">
          输入本地仓库路径（如 ~/Sync/eagle/nomad-deck）或任意 Remote URL，查看实际命中的邮箱与签名配置
        </p>
        <form onSubmit={handleSimulate} className="mt-3 flex flex-wrap gap-2">
          <input
            type="text"
            value={simInput}
            onChange={(e) => setSimInput(e.target.value)}
            placeholder="例如：git@gitlab.finex18.com:team/repo.git 或 /Users/eagle/.local/apps/init"
            className="min-w-72 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
          />
          <button
            type="submit"
            disabled={simBusy}
            className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-4 py-2 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-50"
          >
            <Search className="h-3.5 w-3.5" />
            {simBusy ? '模拟中...' : '检测生效配置'}
          </button>
        </form>

        {simResult && (
          <div className="mt-4 grid gap-3 rounded-lg border border-slate-800 bg-slate-950/70 p-4 text-xs sm:grid-cols-2">
            <div>
              <div className="text-slate-400">生效姓名 (user.name)</div>
              <div className="mt-0.5 font-mono text-slate-100">{simResult.effective.name || '-'}</div>
              <div className="mt-0.5 truncate text-[11px] text-slate-500">
                来源：{simResult.sources['user.name'] || '未设置'}
              </div>
            </div>
            <div>
              <div className="text-slate-400">生效邮箱 (user.email)</div>
              <div className="mt-0.5 font-mono text-slate-100">{simResult.effective.email || '-'}</div>
              <div className="mt-0.5 truncate text-[11px] text-slate-500">
                来源：{simResult.sources['user.email'] || '未设置'}
              </div>
            </div>
            <div>
              <div className="text-slate-400">提交签名 (commit.gpgsign / signingkey)</div>
              <div className="mt-0.5 font-mono text-slate-100">
                {simResult.commit_sign ? '开启' : '关闭'} · {simResult.effective.signing_key || '-'}
              </div>
            </div>
            <div>
              <div className="text-slate-400">签名程序 (gpg.ssh.program)</div>
              <div className="mt-0.5 font-mono text-slate-100">
                {simResult.ssh_program || '默认 ssh-agent'}
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Backups */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
        <div className="flex items-center gap-2">
          <History className="h-4 w-4 text-sky-400" />
          <h2 className="text-base font-semibold text-slate-100">配置变更备份快照</h2>
        </div>
        <p className="mt-1 text-xs text-slate-400">
          存放于 <code className="text-slate-300">{doctor.paths.backup_dir}</code>，每次修改前自动留档
        </p>
        {backups.length === 0 ? (
          <p className="mt-3 text-xs text-slate-500">暂无备份记录（第一次通过工具修改配置后会自动生成）。</p>
        ) : (
          <div className="mt-3 divide-y divide-slate-800 rounded-lg border border-slate-800 bg-slate-950/60">
            {backups.slice(0, 8).map((b) => (
              <div key={b.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs">
                <div>
                  <div className="font-medium text-slate-200">{b.summary}</div>
                  <div className="mt-0.5 font-mono text-[11px] text-slate-400">
                    {b.id} · 涉及 {b.files.map((f) => f.display_path).join(', ')}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={restoringId === b.id}
                  onClick={() => handleRestore(b.id)}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-700 px-2.5 py-1 text-xs text-slate-300 hover:border-slate-600 hover:bg-slate-800 disabled:opacity-50"
                >
                  <RotateCcw className={`h-3 w-3 ${restoringId === b.id ? 'animate-spin' : ''}`} />
                  {restoringId === b.id ? '回滚中...' : '回滚至此版本'}
                </button>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
