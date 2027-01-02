import React, { useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  ArrowRight,
  CheckCircle2,
  ChevronRight,
  Copy,
  FileCode2,
  GitBranch,
  History,
  KeyRound,
  RefreshCw,
  Server,
  Unplug,
} from 'lucide-react';
import type { BackupRecord, CheckItem, DoctorResponse, TunnelInfo } from '../types/api';
import { copyText } from '../components/copyText';
import { formatTime } from '../components/formatTime';
import { HeaderActions } from '../components/HeaderActions';
import type { NavTab } from '../components/Layout';
import { PageSkeleton } from '../components/PageSkeleton';
import {
  Card,
  CountBadge,
  IconBox,
  LiveDot,
  PillTabs,
  PrimaryButton,
  SecondaryButton,
  SurfaceButton,
} from '../components/ui/primitives';
import { splitEndpoint } from '../components/tunnel/tunnelForm';

interface DoctorPageProps {
  doctor: DoctorResponse | null;
  backups: BackupRecord[];
  tunnels: TunnelInfo[];
  checkedAt?: string;
  refreshing?: boolean;
  onRefresh: () => void;
  onReconnectTunnel: (name: string) => void;
  onViewTunnelLog: (name: string) => void;
  onSelectBackup: (id: string) => void;
  onNotify: (tone: 'ok' | 'error', text: string) => void;
  onNavigate: (tab: NavTab) => void;
}

const CATEGORY_LABEL: Record<CheckItem['category'], { tab: NavTab; label: string }> = {
  git: { tab: 'git_profiles', label: 'Git 档案' },
  ssh: { tab: 'ssh', label: 'SSH 主机' },
  tunnel: { tab: 'tunnels', label: 'SSH 隧道' },
};

function backupKind(b: BackupRecord): 'git' | 'ssh' | 'other' {
  const paths = b.files.map((f) => f.display_path.toLowerCase()).join(' ');
  const sum = b.summary.toLowerCase();
  if (paths.includes('.ssh') || sum.includes('ssh') || sum.includes('主机')) return 'ssh';
  if (paths.includes('git') || paths.includes('allowed_signers') || sum.includes('git') || sum.includes('身份') || sum.includes('签名'))
    return 'git';
  return 'other';
}

function checkIcon(c: CheckItem) {
  if (c.category === 'tunnel') return { icon: <Unplug className="h-[18px] w-[18px]" />, tone: 'tunnel' as const };
  if (c.id.includes('sign')) return { icon: <KeyRound className="h-[18px] w-[18px]" />, tone: 'key' as const };
  if (c.category === 'git') return { icon: <GitBranch className="h-[18px] w-[18px]" />, tone: 'git' as const };
  return { icon: <Server className="h-[18px] w-[18px]" />, tone: 'blue' as const };
}

export const DoctorPage: React.FC<DoctorPageProps> = ({
  doctor,
  backups,
  tunnels,
  checkedAt,
  refreshing,
  onRefresh,
  onReconnectTunnel,
  onViewTunnelLog,
  onSelectBackup,
  onNotify,
  onNavigate,
}) => {
  const [historyFilter, setHistoryFilter] = useState<'all' | 'git' | 'ssh'>('all');

  const gitBackups = useMemo(() => backups.filter((b) => backupKind(b) === 'git'), [backups]);
  const sshBackups = useMemo(() => backups.filter((b) => backupKind(b) === 'ssh'), [backups]);
  const visibleBackups = useMemo(() => {
    const list = historyFilter === 'git' ? gitBackups : historyFilter === 'ssh' ? sshBackups : backups;
    return list.slice(0, 3);
  }, [backups, gitBackups, sshBackups, historyFilter]);

  if (!doctor) return <PageSkeleton label="正在检查..." rows={6} />;

  const { checks } = doctor.report;
  const problems = [...checks.filter((c) => c.status === 'error'), ...checks.filter((c) => c.status === 'warn')];
  const passed = checks.filter((c) => c.status === 'ok');

  const runningTunnels = tunnels.filter((t) => t.status === 'running');
  const staleTunnels = tunnels.filter((t) => t.status === 'stale');
  const stoppedTunnels = tunnels.filter((t) => t.status === 'stopped');
  const totalTunnels = tunnels.length;
  const runPct = totalTunnels > 0 ? (runningTunnels.length / totalTunnels) * 100 : 0;
  const stalePct = totalTunnels > 0 ? (staleTunnels.length / totalTunnels) * 100 : 0;
  const previewTunnels = [...runningTunnels, ...staleTunnels, ...stoppedTunnels].slice(0, 3);

  return (
    <>
      <HeaderActions>
        <SurfaceButton onClick={() => onNavigate('history')}>
          <History className="h-3.5 w-3.5" />
          修改记录
        </SurfaceButton>
        <PrimaryButton disabled={refreshing} onClick={onRefresh}>
          <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          重新检查
        </PrimaryButton>
      </HeaderActions>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        {/* 左列：需要处理 + 最近修改 */}
        <div className="space-y-4">
          <Card>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h2 className="text-[15px] font-medium text-[var(--gs-text)]">需要处理</h2>
                <CountBadge count={problems.length} />
              </div>
              {checkedAt && <span className="text-[12px] text-[var(--gs-text-3)]">检查于 {checkedAt}</span>}
            </div>

            {problems.length === 0 ? (
              <div className="mt-4 flex items-center gap-3 rounded-[14px] bg-[var(--gs-workspace)] px-4 py-5">
                <CheckCircle2 className="h-5 w-5 shrink-0 text-[var(--gs-ok-text)]" />
                <div>
                  <div className="text-[14px] font-medium text-[var(--gs-text)]">一切正常</div>
                  <div className="text-[13px] text-[var(--gs-text-2)]">当前没有需要处理的问题或警告。</div>
                </div>
              </div>
            ) : (
              <ul className="mt-3 divide-y divide-[var(--gs-divider)]">
                {problems.map((c) => {
                  const cat = CATEGORY_LABEL[c.category];
                  const { icon, tone } = checkIcon(c);
                  const tunnelName = c.category === 'tunnel' && c.id.startsWith('tunnel:') ? c.id.slice(7) : null;
                  return (
                    <li key={c.id} className="py-3.5 first:pt-2 last:pb-1">
                      <div className="flex items-start gap-3">
                        <IconBox tone={tone}>{icon}</IconBox>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex min-w-0 items-center gap-2">
                              <span className="truncate text-[14px] font-medium text-[var(--gs-text)]">
                                {c.title}
                              </span>
                              {c.status === 'warn' && c.id.includes('sign') && (
                                <span className="rounded-full bg-[var(--gs-input)] px-2 py-0.5 text-[11px] font-medium text-[var(--gs-text-2)]">
                                  可选
                                </span>
                              )}
                            </div>
                            <button
                              type="button"
                              onClick={() => onNavigate(cat.tab)}
                              className="shrink-0 rounded-full bg-[var(--gs-input)] px-2.5 py-0.5 text-[12px] font-medium text-[var(--gs-text-2)] hover:text-[var(--gs-text)]"
                            >
                              {cat.label}
                            </button>
                          </div>
                          <p className="mt-1 text-[13px] leading-5 text-[var(--gs-text-2)]">{c.detail}</p>
                          {c.suggestion && (
                            <p className="mt-0.5 text-[12px] leading-5 text-[var(--gs-text-3)]">{c.suggestion}</p>
                          )}
                          {c.command && (
                            <code className="mt-1.5 block rounded-[10px] bg-[var(--gs-input)] px-3 py-1.5 font-mono text-[12px] break-all text-[var(--gs-text)]">
                              {c.command}
                            </code>
                          )}
                          <div className="mt-3 flex flex-wrap items-center gap-2">
                            {tunnelName ? (
                              <>
                                <PrimaryButton onClick={() => onReconnectTunnel(tunnelName)}>
                                  重新连接
                                </PrimaryButton>
                                <SecondaryButton onClick={() => onViewTunnelLog(tunnelName)}>
                                  查看日志
                                </SecondaryButton>
                              </>
                            ) : c.command ? (
                              <>
                                <PrimaryButton onClick={() => void copyText(c.command!, onNotify)}>
                                  <Copy className="h-3.5 w-3.5" />
                                  复制命令
                                </PrimaryButton>
                                <SecondaryButton onClick={() => onNavigate(cat.tab)}>
                                  去{cat.label}
                                </SecondaryButton>
                              </>
                            ) : (
                              <SecondaryButton onClick={() => onNavigate(cat.tab)}>
                                去{cat.label}
                              </SecondaryButton>
                            )}
                          </div>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>

          <Card>
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[15px] font-medium text-[var(--gs-text)]">最近修改</h2>
              <button
                type="button"
                onClick={() => onNavigate('history')}
                className="inline-flex items-center gap-1 text-[13px] text-[var(--gs-text-2)] hover:text-[var(--gs-text)]"
              >
                全部记录
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="mt-3">
              <PillTabs
                ariaLabel="筛选最近修改"
                value={historyFilter}
                onChange={setHistoryFilter}
                options={[
                  { id: 'all', label: '全部', count: backups.length },
                  { id: 'git', label: 'Git', count: gitBackups.length },
                  { id: 'ssh', label: 'SSH', count: sshBackups.length },
                ]}
              />
            </div>

            {visibleBackups.length === 0 ? (
              <p className="mt-4 rounded-[14px] bg-[var(--gs-workspace)] px-4 py-6 text-center text-[13px] text-[var(--gs-text-3)]">
                还没有自动备份记录
              </p>
            ) : (
              <ul className="mt-3 space-y-1">
                {visibleBackups.map((b) => {
                  const kind = backupKind(b);
                  const tone = kind === 'git' ? 'git' : kind === 'ssh' ? 'blue' : 'neutral';
                  const Icon = kind === 'git' ? GitBranch : kind === 'ssh' ? Server : FileCode2;
                  return (
                    <li key={b.id}>
                      <button
                        type="button"
                        onClick={() => {
                          onSelectBackup(b.id);
                          onNavigate('history');
                        }}
                        className="flex w-full items-center gap-3 rounded-[12px] px-2.5 py-2.5 text-left transition hover:bg-[var(--gs-workspace)]"
                      >
                        <IconBox size="sm" tone={tone}>
                          <Icon className="h-4 w-4" />
                        </IconBox>
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-[14px] font-medium text-[var(--gs-text)]">{b.summary}</div>
                          <div className="truncate font-mono text-[12px] text-[var(--gs-text-3)]">
                            {b.files.map((f) => f.display_path).join('、')}
                          </div>
                        </div>
                        <span className="shrink-0 text-[12px] text-[var(--gs-text-3)]">
                          {formatTime(b.created_at)}
                        </span>
                        <ChevronRight className="h-4 w-4 shrink-0 text-[var(--gs-text-3)]" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        </div>

        {/* 右列：检查通过 + SSH 隧道 */}
        <div className="space-y-4">
          <Card>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h2 className="text-[15px] font-medium text-[var(--gs-text)]">检查通过</h2>
                <CountBadge count={passed.length} />
              </div>
              <span className="text-[12px] text-[var(--gs-text-3)]">共检查 {checks.length} 项</span>
            </div>

            {passed.length === 0 ? (
              <p className="mt-4 rounded-[14px] bg-[var(--gs-workspace)] px-4 py-6 text-center text-[13px] text-[var(--gs-text-3)]">
                暂无通过项
              </p>
            ) : (
              <ul className="mt-3 space-y-1">
                {passed.map((c) => {
                  const target = CATEGORY_LABEL[c.category].tab;
                  return (
                    <li key={c.id}>
                      <button
                        type="button"
                        onClick={() => onNavigate(target)}
                        className="flex w-full items-center gap-3 rounded-[12px] px-2.5 py-2.5 text-left transition hover:bg-[var(--gs-workspace)]"
                      >
                        <CheckCircle2 className="h-[18px] w-[18px] shrink-0 text-[var(--gs-ok-text)]" />
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-[14px] font-medium text-[var(--gs-text)]">{c.title}</div>
                          <div className="truncate text-[13px] text-[var(--gs-text-2)]">{c.detail}</div>
                        </div>
                        <ChevronRight className="h-4 w-4 shrink-0 text-[var(--gs-text-3)]" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>

          <Card>
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[15px] font-medium text-[var(--gs-text)]">SSH 隧道</h2>
              <button
                type="button"
                onClick={() => onNavigate('tunnels')}
                className="inline-flex items-center gap-1 text-[13px] text-[var(--gs-text-2)] hover:text-[var(--gs-text)]"
              >
                管理隧道
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="mt-4 flex items-baseline gap-2">
              <span className="text-[28px] font-medium leading-9 text-[var(--gs-text)] tabular-nums">
                {runningTunnels.length}
              </span>
              <span className="text-[13px] text-[var(--gs-text-2)]">
                条运行中，共 {totalTunnels} 条
              </span>
            </div>

            <div className="mt-3 flex h-2 w-full overflow-hidden rounded-full bg-[var(--gs-status)]">
              {runPct > 0 && (
                <div className="h-full bg-[var(--gs-blue)] transition-all" style={{ width: `${runPct}%` }} />
              )}
              {stalePct > 0 && (
                <div className="h-full bg-[var(--gs-warn)] transition-all" style={{ width: `${stalePct}%` }} />
              )}
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-5 text-[12px] text-[var(--gs-text-2)]">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-[var(--gs-blue)]" />
                运行中 {runningTunnels.length}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-[var(--gs-warn)]" />
                已断开 {staleTunnels.length}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-[var(--gs-text-3)]" />
                已停止 {stoppedTunnels.length}
              </span>
            </div>

            {previewTunnels.length === 0 ? (
              <p className="mt-4 rounded-[14px] bg-[var(--gs-workspace)] px-4 py-6 text-center text-[13px] text-[var(--gs-text-3)]">
                还没有 SSH 隧道
              </p>
            ) : (
              <div className="mt-4 border-t border-[var(--gs-divider)] pt-3">
                <div className="grid grid-cols-[minmax(0,1.2fr)_auto_auto_minmax(0,1fr)_auto] items-center gap-2 px-2 pb-1.5 text-[12px] text-[var(--gs-text-3)]">
                  <span>隧道</span>
                  <span className="text-right">本机端口</span>
                  <span />
                  <span>SSH 主机</span>
                  <span className="text-right">目标端口</span>
                </div>
                <ul className="space-y-0.5">
                  {previewTunnels.map((t) => {
                    const listenPort = splitEndpoint(t.listen).port || t.listen;
                    const targetPort = splitEndpoint(t.target).port || t.target;
                    return (
                      <li key={t.name}>
                        <button
                          type="button"
                          onClick={() => onNavigate('tunnels')}
                          className="grid w-full grid-cols-[minmax(0,1.2fr)_auto_auto_minmax(0,1fr)_auto] items-center gap-2 rounded-[10px] px-2 py-2 text-left text-[13px] transition hover:bg-[var(--gs-workspace)]"
                        >
                          <span className="flex min-w-0 items-center gap-2">
                            <ArrowLeftRight className="h-3.5 w-3.5 shrink-0 text-[var(--gs-text-3)]" />
                            <span className="truncate font-mono text-[var(--gs-text)]">{t.name}</span>
                            {t.status === 'running' && <LiveDot tone="ok" pulse />}
                          </span>
                          <span className="font-mono text-[12px] text-[var(--gs-text)] tabular-nums">
                            {listenPort}
                          </span>
                          <ArrowRight className="h-3 w-3 text-[var(--gs-text-3)]" />
                          <span className="truncate font-mono text-[12px] text-[var(--gs-text-2)]">
                            {t.ssh_dest}
                          </span>
                          <span className="text-right font-mono text-[12px] text-[var(--gs-text)] tabular-nums">
                            {targetPort}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
          </Card>
        </div>
      </div>
    </>
  );
};
