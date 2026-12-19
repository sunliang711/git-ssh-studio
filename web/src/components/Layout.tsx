import React, { useEffect, useState } from 'react';
import {
  Activity,
  ArrowLeftRight,
  CheckCircle2,
  GitBranch,
  Moon,
  Network,
  RefreshCw,
  Server,
  Shield,
  Sun,
  X,
  XCircle,
} from 'lucide-react';

type Theme = 'dark' | 'light';
const THEME_STORAGE_KEY = 'gsctl-theme';

function getInitialTheme(): Theme {
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    // ignore storage errors
  }
  return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
}

export type NavTab = 'doctor' | 'git' | 'ssh' | 'tunnels' | 'ros';

export interface Banner {
  id: number;
  tone: 'ok' | 'error';
  text: string;
}

interface LayoutProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  onRefresh: () => void;
  refreshing?: boolean;
  banner?: Banner | null;
  onClearBanner: () => void;
  /** 体检页导航上的问题计数（警告 + 错误）。 */
  doctorIssues?: { warn: number; error: number } | null;
  children: React.ReactNode;
}

export const navItems: {
  id: NavTab;
  label: string;
  desc: string;
  icon: React.FC<{ className?: string }>;
}[] = [
  { id: 'doctor', label: '体检总览', desc: '链条健康 & 模拟器 & 备份', icon: Activity },
  { id: 'git', label: 'Git 配置', desc: '~/.gitconfig & includeIf 模块化管理', icon: GitBranch },
  { id: 'ssh', label: 'SSH 分层主机', desc: '共享层 vs ~/.ssh/config.local', icon: Server },
  { id: 'tunnels', label: 'SSH 隧道', desc: '兼容 sshTunnel 后台转发', icon: ArrowLeftRight },
  { id: 'ros', label: 'RouterOS 脚本', desc: 'portMapping & ros-setup', icon: Network },
];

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
    <div className="pointer-events-none fixed inset-x-0 top-14 z-[60] flex justify-center px-4 sm:justify-end sm:pr-6">
      <div
        key={banner.id}
        role={ok ? 'status' : 'alert'}
        className={`toast-enter pointer-events-auto flex w-full max-w-md items-start gap-3 rounded-xl border px-4 py-3 text-sm shadow-2xl shadow-black/50 backdrop-blur-md ${
          ok
            ? 'border-emerald-500/30 bg-emerald-950/85 text-emerald-100'
            : 'border-rose-500/40 bg-rose-950/90 text-rose-100'
        }`}
      >
        <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${ok ? 'text-emerald-400' : 'text-rose-400'}`} />
        <span className="min-w-0 flex-1 break-words leading-relaxed">{banner.text}</span>
        <button
          type="button"
          onClick={onClose}
          aria-label="关闭提示"
          className="-mr-1 rounded-md p-1 opacity-70 hover:bg-slate-500/15 hover:opacity-100"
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
  refreshing,
  banner,
  onClearBanner,
  doctorIssues,
  children,
}) => {
  const [theme, setTheme] = useState<Theme>(getInitialTheme);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // ignore storage errors
    }
  }, [theme]);

  const isLight = theme === 'light';
  const toggleTheme = () => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));

  return (
    <div className="flex min-h-screen bg-slate-950 text-slate-100">
      <aside className="sticky top-0 flex h-screen w-16 shrink-0 flex-col border-r border-slate-800/80 bg-slate-900/50 lg:w-64">
        <div className="border-b border-slate-800/80 px-3 py-4 lg:px-5 lg:py-5">
          <div className="flex items-center justify-center gap-2.5 lg:justify-start">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-sky-500/30 to-indigo-500/20 text-sky-300 ring-1 ring-sky-400/20">
              <Shield className="h-5 w-5" />
            </div>
            <div className="hidden lg:block">
              <div className="text-sm font-semibold tracking-tight text-slate-100">
                Git & SSH Studio
              </div>
              <div className="font-mono text-[11px] text-slate-400">gsctl · 127.0.0.1</div>
            </div>
          </div>
        </div>

        <nav className="flex-1 space-y-1 overflow-y-auto p-2 lg:p-3" aria-label="主导航">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            const issues =
              item.id === 'doctor' && doctorIssues
                ? doctorIssues.warn + doctorIssues.error
                : 0;
            const issueTone = doctorIssues?.error ? 'bg-rose-500' : 'bg-amber-500';
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                aria-current={active ? 'page' : undefined}
                title={`${item.label} · ${item.desc}`}
                className={`group relative flex w-full items-start justify-center gap-3 rounded-lg px-2 py-2.5 text-left transition lg:justify-start lg:px-3 ${
                  active
                    ? 'bg-sky-500/15 text-sky-300 ring-1 ring-sky-500/30'
                    : 'text-slate-300 hover:bg-slate-800/60 hover:text-slate-100'
                }`}
              >
                {active && (
                  <span className="absolute inset-y-2 left-0 w-0.5 rounded-full bg-sky-400" aria-hidden />
                )}
                <span className="relative mt-0.5 shrink-0">
                  <Icon className="h-4 w-4" />
                  {issues > 0 && (
                    <span
                      className={`absolute -right-1.5 -top-1.5 h-2 w-2 rounded-full ${issueTone} ring-2 ring-slate-900 lg:hidden`}
                      aria-hidden
                    />
                  )}
                </span>
                <div className="hidden min-w-0 flex-1 lg:block">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-medium">{item.label}</span>
                    {issues > 0 && (
                      <span
                        className={`rounded-full px-1.5 py-px text-[10px] font-semibold leading-4 ${
                          doctorIssues?.error
                            ? 'bg-rose-500/20 text-rose-300'
                            : 'bg-amber-500/20 text-amber-300'
                        }`}
                        title={`${doctorIssues?.warn ?? 0} 警告 · ${doctorIssues?.error ?? 0} 错误`}
                      >
                        {issues}
                      </span>
                    )}
                  </div>
                  <div
                    className={`truncate text-[11px] ${
                      active ? 'text-sky-300/70' : 'text-slate-500 group-hover:text-slate-400'
                    }`}
                  >
                    {item.desc}
                  </div>
                </div>
              </button>
            );
          })}
        </nav>

        <div className="hidden border-t border-slate-800/80 p-4 lg:block">
          <p className="text-[11px] leading-relaxed text-slate-500">
            只读写配置与公钥，不读取任何私钥或 .git-credentials 明文。
          </p>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex h-12 shrink-0 items-center justify-end gap-1.5 border-b border-slate-800/70 bg-slate-950/85 px-4 backdrop-blur-md sm:px-6 lg:px-8">
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={isLight ? '切换到暗色主题' : '切换到亮色主题'}
            title={isLight ? '切换到暗色主题' : '切换到亮色主题'}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-700/80 bg-slate-900/80 text-slate-300 hover:border-slate-600 hover:bg-slate-800 hover:text-slate-100"
          >
            {isLight ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}
          </button>
          <button
            type="button"
            onClick={onRefresh}
            disabled={refreshing}
            aria-label={refreshing ? '正在刷新本机配置状态' : '刷新本机配置状态'}
            title="刷新本机配置状态"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-700/80 bg-slate-900/80 text-slate-300 hover:border-slate-600 hover:bg-slate-800 hover:text-slate-100 disabled:opacity-60"
          >
            <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
          </button>
        </header>

        <main className="min-w-0 flex-1 p-4 sm:p-6 lg:p-8">
          <div key={activeTab} className="page-enter mx-auto max-w-6xl space-y-6">
            {children}
          </div>
        </main>
      </div>

      {banner && <Toast banner={banner} onClose={onClearBanner} />}
    </div>
  );
};
