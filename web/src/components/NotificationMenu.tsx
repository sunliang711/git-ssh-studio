import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Bell, GitBranch, History, Server, Unplug } from 'lucide-react';
import type { BackupRecord, CheckItem } from '../types/api';
import type { NavTab } from './Layout';
import { formatTime } from './formatTime';
import { IconBox, PillTabs, PrimaryButton, SecondaryButton } from './ui/primitives';

interface NotificationMenuProps {
  checks: CheckItem[];
  backups: BackupRecord[];
  onNavigate: (tab: NavTab) => void;
  onReconnectTunnel?: (name: string) => void;
  onViewTunnelLog?: (name: string) => void;
}

const CATEGORY_TAB: Record<CheckItem['category'], { tab: NavTab; label: string }> = {
  git: { tab: 'git_profiles', label: 'Git 档案' },
  ssh: { tab: 'ssh', label: 'SSH 主机' },
  tunnel: { tab: 'tunnels', label: 'SSH 隧道' },
};

function extractTunnelName(check: CheckItem): string | null {
  if (check.category !== 'tunnel') return null;
  if (check.id.startsWith('tunnel:')) return check.id.slice('tunnel:'.length);
  return null;
}

export const NotificationMenu: React.FC<NotificationMenuProps> = ({
  checks,
  backups,
  onNavigate,
  onReconnectTunnel,
  onViewTunnelLog,
}) => {
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState<'all' | 'pending' | 'unread'>('all');
  const [readIds, setReadIds] = useState<ReadonlySet<string>>(new Set());
  const wrapRef = useRef<HTMLDivElement>(null);

  const problems = useMemo(
    () => [...checks.filter((c) => c.status === 'error'), ...checks.filter((c) => c.status === 'warn')],
    [checks],
  );
  const unreadCount = useMemo(
    () => problems.filter((p) => !readIds.has(p.id)).length,
    [problems, readIds],
  );

  useEffect(() => {
    if (!open) return;
    const onPointer = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('mousedown', onPointer);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onPointer);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const markAllRead = () => setReadIds(new Set(problems.map((p) => p.id)));

  const visibleProblems = problems.filter((p) => (filter === 'unread' ? !readIds.has(p.id) : true));
  const recentBackup = filter === 'all' ? backups[0] : undefined;

  return (
    <div ref={wrapRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-label={unreadCount > 0 ? `通知中心（${unreadCount} 条未读）` : '通知中心'}
        className="relative inline-flex h-8 w-8 items-center justify-center rounded-full text-[var(--gs-text-2)] transition hover:bg-[var(--gs-input)] hover:text-[var(--gs-text)]"
      >
        <Bell className="h-[18px] w-[18px]" />
        {unreadCount > 0 && (
          <span className="absolute -top-0.5 -right-0.5 inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full border-2 border-[var(--gs-workspace)] bg-[var(--gs-danger)] px-1 text-[10px] font-semibold text-white tabular-nums">
            {unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="通知中心"
          className="popover-enter absolute right-0 top-11 z-50 w-[360px] max-w-[calc(100vw-2rem)] rounded-[20px] border border-[var(--gs-border)] bg-[var(--gs-card)] p-4 shadow-[var(--gs-shadow-pop)]"
        >
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-[15px] font-medium text-[var(--gs-text)]">通知</h3>
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={markAllRead}
                className="text-[12px] text-[var(--gs-text-2)] hover:text-[var(--gs-text)]"
              >
                全部标为已读
              </button>
            )}
          </div>

          <div className="mt-3">
            <PillTabs
              ariaLabel="通知筛选"
              value={filter}
              onChange={setFilter}
              options={[
                { id: 'all', label: '全部' },
                { id: 'pending', label: '待处理' },
                { id: 'unread', label: '未读', count: unreadCount },
              ]}
            />
          </div>

          <div className="mt-3 max-h-[360px] space-y-2 overflow-y-auto pr-0.5">
            {visibleProblems.length === 0 && !recentBackup ? (
              <p className="py-8 text-center text-[13px] text-[var(--gs-text-3)]">暂无待处理通知</p>
            ) : (
              <>
                {visibleProblems.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="px-1 text-[11px] font-medium text-[var(--gs-text-3)]">今天</div>
                    {visibleProblems.map((p) => {
                      const unread = !readIds.has(p.id);
                      const tunnelName = extractTunnelName(p);
                      const target = CATEGORY_TAB[p.category];
                      const iconTone =
                        p.category === 'tunnel' ? 'tunnel' : p.category === 'git' ? 'git' : 'blue';
                      const Icon =
                        p.category === 'tunnel' ? Unplug : p.category === 'git' ? GitBranch : Server;
                      return (
                        <div
                          key={p.id}
                          className="rounded-[14px] p-2.5 transition hover:bg-[var(--gs-workspace)]"
                        >
                          <div className="flex items-start gap-2.5">
                            <IconBox size="sm" tone={iconTone}>
                              <Icon className="h-4 w-4" />
                            </IconBox>
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center justify-between gap-2">
                                <span className="truncate text-[13px] font-medium text-[var(--gs-text)]">
                                  {p.title}
                                </span>
                                {unread && (
                                  <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--gs-text)]" />
                                )}
                              </div>
                              <p className="mt-0.5 text-[12px] text-[var(--gs-text-3)]">{target.label}</p>
                              <div className="mt-2 flex flex-wrap gap-1.5">
                                {tunnelName && onReconnectTunnel ? (
                                  <>
                                    <PrimaryButton
                                      className="h-7! px-3! text-[12px]!"
                                      onClick={() => {
                                        onReconnectTunnel(tunnelName);
                                        setOpen(false);
                                      }}
                                    >
                                      重新连接
                                    </PrimaryButton>
                                    {onViewTunnelLog && (
                                      <SecondaryButton
                                        className="h-7! px-3! text-[12px]!"
                                        onClick={() => {
                                          onViewTunnelLog(tunnelName);
                                          setOpen(false);
                                        }}
                                      >
                                        查看
                                      </SecondaryButton>
                                    )}
                                  </>
                                ) : (
                                  <SecondaryButton
                                    className="h-7! px-3! text-[12px]!"
                                    onClick={() => {
                                      onNavigate(target.tab);
                                      setOpen(false);
                                    }}
                                  >
                                    去{target.label}
                                  </SecondaryButton>
                                )}
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {recentBackup && (
                  <div className="space-y-1.5 pt-1">
                    <div className="px-1 text-[11px] font-medium text-[var(--gs-text-3)]">更早</div>
                    <button
                      type="button"
                      onClick={() => {
                        onNavigate('history');
                        setOpen(false);
                      }}
                      className="flex w-full items-start gap-2.5 rounded-[14px] p-2.5 text-left transition hover:bg-[var(--gs-workspace)]"
                    >
                      <IconBox size="sm" tone="neutral">
                        <History className="h-4 w-4" />
                      </IconBox>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[13px] font-medium text-[var(--gs-text)]">
                          {recentBackup.summary}
                        </div>
                        <div className="mt-0.5 text-[12px] text-[var(--gs-text-3)]">
                          {formatTime(recentBackup.created_at)} · 修改记录
                        </div>
                      </div>
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
