import React, { useEffect, useState } from 'react';
import {
  ArrowLeftRight,
  CheckCircle2,
  ChevronRight,
  ChevronsUpDown,
  GitBranch,
  GitFork,
  History,
  LayoutGrid,
  ListChecks,
  Loader2,
  Menu,
  PanelLeft,
  Router,
  Search,
  Server,
  Settings,
  X,
  XCircle,
} from 'lucide-react';
import type { BackupRecord, CheckItem, HostEntry, TunnelInfo } from '../types/api';
import { CommandPalette } from './CommandPalette';
import { HEADER_ACTIONS_ID } from './HeaderActions';
import { NotificationMenu } from './NotificationMenu';
import { UserMenu } from './UserMenu';
import { useSessionState } from './useSessionState';

type Theme = 'dark' | 'light';
const THEME_STORAGE_KEY = 'opsctl-theme';

function getInitialTheme(): Theme {
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    // ignore storage errors
  }
  return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
}

export type NavTab =
  | 'doctor'
  | 'git_profiles'
  | 'ssh'
  | 'tunnels'
  | 'ros'
  | 'history'
  | 'jobs'
  | 'settings';

export interface Banner {
  id: number;
  tone: 'ok' | 'error';
  text: string;
}

interface LayoutProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab, detail?: string) => void;
  onRefresh: () => void;
  refreshing?: boolean;
  banner?: Banner | null;
  onClearBanner: () => void;
  headerActions?: React.ReactNode;
  hostCount?: number;
  /** 正在执行的任务数。 */
  runningJobs?: number;
  /** 当前页面里打开的对象，显示在面包屑末尾。 */
  detail?: string | string[];
  tunnelCount?: number;
  hostGroups?: { name: string; count: number }[];
  selectedHostGroup?: string;
  onSelectHostGroup?: (group: string) => void;
  onSelectHost?: (alias: string) => void;
  onSelectTunnel?: (name: string) => void;
  user?: { name: string; email: string };
  doctorChecks?: CheckItem[];
  backups?: BackupRecord[];
  hosts?: HostEntry[];
  tunnels?: TunnelInfo[];
  onQuickReconnectTunnel?: (name: string) => void;
  onQuickViewTunnelLog?: (name: string) => void;
  children: React.ReactNode;
}

interface NavItem {
  id: NavTab;
  label: string;
  icon: React.FC<{ className?: string }>;
}

/** 侧栏分组；没有标题的分组只有一项，不需要说明。 */
export const navGroups: { title: string; items: NavItem[] }[] = [
  { title: '', items: [{ id: 'doctor', label: '体检总览', icon: LayoutGrid }] },
  {
    title: '本机配置',
    items: [
      { id: 'git_profiles', label: 'Git 档案', icon: GitBranch },
      { id: 'ssh', label: 'SSH 主机', icon: Server },
      { id: 'tunnels', label: 'SSH 隧道', icon: ArrowLeftRight },
    ],
  },
  { title: '网络设备', items: [{ id: 'ros', label: 'RouterOS 脚本', icon: Router }] },
  {
    title: '记录',
    items: [
      { id: 'history', label: '修改记录', icon: History },
      { id: 'jobs', label: '执行记录', icon: ListChecks },
    ],
  },
  { title: '', items: [{ id: 'settings', label: '设置', icon: Settings }] },
];

export const navItems = navGroups.flatMap((g) => g.items);

const OK_TOAST_MS = 4500;

const Toast: React.FC<{ banner: Banner; onClose: () => void }> = ({ banner, onClose }) => {
  useEffect(() => {
    if (banner.tone !== 'ok') return;
    const timer = window.setTimeout(onClose, OK_TOAST_MS);
    return () => window.clearTimeout(timer);
  }, [banner, onClose]);

  const ok = banner.tone === 'ok';
  const Icon = ok ? CheckCircle2 : XCircle;
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-5 z-[60] flex justify-center px-4">
      <div
        key={banner.id}
        role={ok ? 'status' : 'alert'}
        className="toast-enter pointer-events-auto flex max-w-md items-center gap-2.5 rounded-full border border-[var(--gs-border)] bg-[var(--gs-card)] px-4 py-2.5 text-[13px] text-[var(--gs-text)] shadow-[var(--gs-shadow-pop)]"
      >
        <Icon className={`h-4 w-4 shrink-0 ${ok ? 'text-[var(--gs-ok-text)]' : 'text-[var(--gs-danger-text)]'}`} />
        <span className="min-w-0 flex-1 break-words">{banner.text}</span>
        <button
          type="button"
          onClick={onClose}
          aria-label="关闭提示"
          className="-mr-1 rounded-full p-1 text-[var(--gs-text-3)] hover:bg-[var(--gs-input)] hover:text-[var(--gs-text)]"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
};

export const Layout: React.FC<LayoutProps> = ({
  activeTab,
  onSelectTab,
  onRefresh,
  banner,
  onClearBanner,
  headerActions,
  hostCount = 0,
  runningJobs = 0,
  detail = '',
  tunnelCount = 0,
  hostGroups = [],
  selectedHostGroup = '',
  onSelectHostGroup,
  onSelectHost,
  onSelectTunnel,
  user = { name: '', email: '' },
  doctorChecks = [],
  backups = [],
  hosts = [],
  tunnels = [],
  onQuickReconnectTunnel,
  onQuickViewTunnelLog,
  children,
}) => {
  const [theme, setTheme] = useState<Theme>(getInitialTheme);
  const [collapsed, setCollapsed] = useSessionState('ui.sidebarCollapsed', false, { persist: true });
  const [mobileOpen, setMobileOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // ignore storage errors
    }
  }, [theme]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const isLight = theme === 'light';
  const toggleTheme = () => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  const currentNav = navItems.find((n) => n.id === activeTab) ?? navItems[0];
  const detailParts = Array.isArray(detail) ? detail.filter(Boolean) : detail ? [detail] : [];

  const handleSelectNav = (tab: NavTab, navDetail?: string) => {
    if (tab === 'ssh' && onSelectHostGroup) onSelectHostGroup('');
    onSelectTab(tab, navDetail);
    setMobileOpen(false);
  };

  const handleSelectGroup = (group: string) => {
    if (onSelectHostGroup) onSelectHostGroup(group);
    onSelectTab('ssh');
    setMobileOpen(false);
  };

  const renderSidebarBody = (isCollapsed: boolean, onToggleCollapse?: () => void) => (
    <div className="flex h-full flex-col">
      <div className={`px-3 pt-4 pb-2 ${isCollapsed ? 'flex flex-col items-center gap-3' : ''}`}>
        <div className={`flex items-center ${isCollapsed ? 'justify-center' : 'justify-between gap-2 px-1.5'}`}>
          <button
            type="button"
            onClick={() => handleSelectNav('doctor')}
            className="flex min-w-0 items-center gap-2.5 text-left"
          >
            <span className="flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-[6px] bg-[var(--gs-text)] text-[var(--gs-shell)]">
              <GitFork className="h-3.5 w-3.5" />
            </span>
            {!isCollapsed && (
              <span className="min-w-0">
                <span className="block text-[14px] font-medium leading-5 text-[var(--gs-text)]">
                  ops-studio
                </span>
                <span className="block text-[12px] leading-4 text-[var(--gs-text-2)]">本地运维台</span>
              </span>
            )}
          </button>
          {!isCollapsed && (
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setPaletteOpen(true)}
                aria-label="快捷切换"
                className="hidden h-7 w-7 items-center justify-center rounded-lg text-[var(--gs-text-3)] hover:bg-[var(--gs-workspace)]/60 hover:text-[var(--gs-text)] lg:inline-flex"
              >
                <ChevronsUpDown className="h-3.5 w-3.5" />
              </button>
              {onToggleCollapse && (
                <button
                  type="button"
                  onClick={onToggleCollapse}
                  aria-label="收起侧栏"
                  title="收起侧栏"
                  className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-[var(--gs-text-2)] hover:bg-[var(--gs-workspace)]/60 hover:text-[var(--gs-text)]"
                >
                  <PanelLeft className="h-[17px] w-[17px]" />
                </button>
              )}
            </div>
          )}
        </div>

        {isCollapsed && onToggleCollapse && (
          <button
            type="button"
            onClick={onToggleCollapse}
            aria-label="展开侧栏"
            title="展开侧栏"
            className="inline-flex h-8 w-8 items-center justify-center rounded-[10px] text-[var(--gs-text-2)] hover:bg-[var(--gs-workspace)]/60 hover:text-[var(--gs-text)]"
          >
            <PanelLeft className="h-[17px] w-[17px]" />
          </button>
        )}

        <div className={isCollapsed ? 'mt-0.5 flex justify-center' : 'mt-3'}>
          {isCollapsed ? (
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              aria-label="搜索 (⌘K)"
              title="搜索 (⌘K)"
              className="inline-flex h-9 w-9 items-center justify-center rounded-[10px] text-[var(--gs-text-2)] hover:bg-[var(--gs-workspace)]/60 hover:text-[var(--gs-text)]"
            >
              <Search className="h-[18px] w-[18px]" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                setMobileOpen(false);
                setPaletteOpen(true);
              }}
              className="flex h-9 w-full items-center justify-between rounded-full bg-[var(--gs-card)] px-3 text-[13px] text-[var(--gs-text-3)] shadow-2xs transition hover:text-[var(--gs-text-2)]"
            >
              <span className="flex items-center gap-2">
                <Search className="h-4 w-4" />
                <span>搜索</span>
              </span>
              <span className="text-[12px]">⌘K</span>
            </button>
          )}
        </div>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-2" aria-label="主导航">
        {navGroups.map((group, groupIndex) => (
          <div key={group.items[0].id} className={groupIndex > 0 ? 'mt-3 space-y-0.5' : 'space-y-0.5'}>
            {!isCollapsed && group.title && (
              <div className="px-2.5 pb-1 text-[12px] text-[var(--gs-text-3)]">{group.title}</div>
            )}
            {group.items.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id && !(item.id === 'ssh' && selectedHostGroup);
            const count =
              item.id === 'ssh' ? hostCount : item.id === 'tunnels' ? tunnelCount : undefined;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleSelectNav(item.id)}
                aria-current={active ? 'page' : undefined}
                title={isCollapsed ? item.label : undefined}
                className={`flex items-center transition ${
                  isCollapsed
                    ? 'mx-auto h-10 w-10 justify-center rounded-[10px]'
                    : 'h-9 w-full justify-between rounded-[10px] px-2.5'
                } ${
                  active
                    ? 'bg-[var(--gs-workspace)] font-medium text-[var(--gs-text)] shadow-2xs'
                    : 'text-[var(--gs-text-2)] hover:bg-[var(--gs-workspace)]/50 hover:text-[var(--gs-text)]'
                }`}
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <Icon className="h-[18px] w-[18px] shrink-0" />
                  {!isCollapsed && <span className="truncate text-[14px]">{item.label}</span>}
                </span>
                {!isCollapsed && count !== undefined && count > 0 && (
                  <span className="text-[12px] text-[var(--gs-text-2)] tabular-nums">{count}</span>
                )}
              </button>
            );
            })}
          </div>
        ))}

        {!isCollapsed && hostGroups.length > 0 && (
          <div className="mt-6">
            <div className="px-2 pb-1.5 text-[12px] text-[var(--gs-text-3)]">主机分组</div>
            <div className="space-y-0.5">
              {hostGroups.map((g) => {
                const activeGroup = activeTab === 'ssh' && selectedHostGroup === g.name;
                return (
                  <button
                    key={g.name}
                    type="button"
                    onClick={() => handleSelectGroup(g.name)}
                    className={`flex h-8 w-full items-center justify-between rounded-[10px] px-2 text-left text-[14px] transition ${
                      activeGroup
                        ? 'bg-[var(--gs-workspace)] font-medium text-[var(--gs-text)]'
                        : 'text-[var(--gs-text-2)] hover:bg-[var(--gs-workspace)]/50 hover:text-[var(--gs-text)]'
                    }`}
                  >
                    <span className="truncate">{g.name}</span>
                    <span className="text-[12px] text-[var(--gs-text-3)] tabular-nums">{g.count}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </nav>

      <UserMenu
        name={user.name}
        email={user.email}
        collapsed={isCollapsed}
        isLight={isLight}
        onToggleTheme={toggleTheme}
        onNavigate={handleSelectNav}
      />
    </div>
  );

  return (
    <div className="flex min-h-screen bg-[var(--gs-shell)] text-[var(--gs-text)]">
      {/* 桌面侧栏（展开 232px / 收起 68px） */}
      <aside
        className={`sticky top-0 hidden h-screen shrink-0 transition-[width] duration-200 lg:block ${
          collapsed ? 'w-[68px]' : 'w-[232px]'
        }`}
      >
        {renderSidebarBody(collapsed, () => setCollapsed(!collapsed))}
      </aside>

      {/* 窄屏抽屉菜单（< 1024px） */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div
            className="modal-backdrop absolute inset-0"
            onClick={() => setMobileOpen(false)}
            aria-hidden
          />
          <aside className="relative h-full w-[232px] bg-[var(--gs-shell)] shadow-2xl">
            {renderSidebarBody(false)}
          </aside>
        </div>
      )}

      {/* 右侧圆角工作区 */}
      <div className="flex min-w-0 flex-1 flex-col lg:py-2 lg:pr-2">
        <div className="flex min-h-[calc(100vh-1rem)] min-w-0 flex-1 flex-col bg-[var(--gs-workspace)] lg:rounded-[16px]">
          <header className="sticky top-0 z-20 flex h-14 shrink-0 items-center justify-between gap-3 rounded-t-[16px] bg-[var(--gs-workspace)]/90 px-4 backdrop-blur-md sm:px-6">
            {/* 窄屏顶栏 */}
            <div className="flex min-w-0 items-center gap-3 lg:hidden">
              <span className="flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-[6px] bg-[var(--gs-text)] text-[var(--gs-shell)]">
                <GitFork className="h-3.5 w-3.5" />
              </span>
              <div className="min-w-0">
                <div className="truncate text-[14px] font-medium leading-5 text-[var(--gs-text)]">
                  {currentNav.label}
                </div>
                <div className="truncate text-[11px] leading-4 text-[var(--gs-text-2)]">
                  ops-studio
                </div>
              </div>
            </div>

            {/* 桌面面包屑 */}
            <nav aria-label="面包屑" className="hidden min-w-0 items-center gap-2 text-[14px] lg:flex">
              <button
                type="button"
                onClick={() => handleSelectNav('doctor')}
                className="text-[var(--gs-text-2)] hover:text-[var(--gs-text)]"
              >
                ops-studio
              </button>
              <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--gs-text-3)]" />
              <span className="truncate font-medium text-[var(--gs-text)]">{currentNav.label}</span>
              {activeTab === 'ssh' && selectedHostGroup && (
                <>
                  <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--gs-text-3)]" />
                  <span className="truncate text-[var(--gs-text-2)]">{selectedHostGroup}</span>
                </>
              )}
              {detailParts.map((part, idx) => (
                <React.Fragment key={`${part}-${idx}`}>
                  <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--gs-text-3)]" />
                  <span className="truncate text-[var(--gs-text-2)]">{part}</span>
                </React.Fragment>
              ))}
            </nav>

            {/* 右侧操作与通知 */}
            <div className="flex shrink-0 items-center gap-2">
              {runningJobs > 0 && (
                <button
                  type="button"
                  onClick={() => handleSelectNav('jobs')}
                  className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[var(--gs-input)] px-3 text-[13px] text-[var(--gs-text)] hover:bg-[var(--gs-status)]"
                >
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  {runningJobs} 个任务执行中
                </button>
              )}
              <div id={HEADER_ACTIONS_ID} className="hidden items-center gap-2 sm:flex">
                {headerActions}
              </div>
              <button
                type="button"
                onClick={() => setPaletteOpen(true)}
                aria-label="搜索"
                className="inline-flex h-8 w-8 items-center justify-center rounded-full text-[var(--gs-text-2)] hover:bg-[var(--gs-input)] hover:text-[var(--gs-text)] lg:hidden"
              >
                <Search className="h-[18px] w-[18px]" />
              </button>
              <NotificationMenu
                checks={doctorChecks}
                backups={backups}
                onNavigate={handleSelectNav}
                onReconnectTunnel={onQuickReconnectTunnel}
                onViewTunnelLog={onQuickViewTunnelLog}
              />
              <button
                type="button"
                onClick={() => setMobileOpen(true)}
                aria-label="打开菜单"
                className="inline-flex h-8 w-8 items-center justify-center rounded-full text-[var(--gs-text-2)] hover:bg-[var(--gs-input)] hover:text-[var(--gs-text)] lg:hidden"
              >
                <Menu className="h-[19px] w-[19px]" />
              </button>
            </div>
          </header>

          <main className="min-w-0 flex-1 px-4 pb-6 pt-2 sm:px-6">
            <div key={activeTab} className="page-enter mx-auto max-w-[1220px] space-y-4">
              {children}
            </div>
          </main>
        </div>
      </div>

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        onSelectTab={handleSelectNav}
        onSelectHostGroup={handleSelectGroup}
        onSelectHost={(alias) => {
          onSelectHost?.(alias);
          onSelectTab('ssh');
        }}
        onSelectTunnel={(name) => {
          onSelectTunnel?.(name);
          onSelectTab('tunnels');
        }}
        onRefresh={onRefresh}
        onToggleTheme={toggleTheme}
        isLight={isLight}
        hostGroups={hostGroups}
        hosts={hosts}
        tunnels={tunnels}
      />

      {banner && <Toast banner={banner} onClose={onClearBanner} />}
    </div>
  );
};
