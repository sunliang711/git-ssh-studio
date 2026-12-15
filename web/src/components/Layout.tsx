import React from 'react';
import {
  Activity,
  ArrowLeftRight,
  GitBranch,
  Network,
  RefreshCw,
  Server,
  Shield,
} from 'lucide-react';

export type NavTab = 'doctor' | 'git' | 'ssh' | 'tunnels' | 'ros';

interface LayoutProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  onRefresh: () => void;
  refreshing?: boolean;
  banner?: { tone: 'ok' | 'error'; text: string } | null;
  onClearBanner: () => void;
  children: React.ReactNode;
}

const navItems: { id: NavTab; label: string; desc: string; icon: React.FC<{ className?: string }> }[] = [
  { id: 'doctor', label: '体检总览', desc: '链条健康 & 模拟器 & 备份', icon: Activity },
  { id: 'git', label: 'Git 配置', desc: '~/.gitconfig & includeIf 模块化管理', icon: GitBranch },
  { id: 'ssh', label: 'SSH 分层主机', desc: '共享层 vs ~/.ssh/config.local', icon: Server },
  { id: 'tunnels', label: 'SSH 隧道', desc: '兼容 sshTunnel 后台转发', icon: ArrowLeftRight },
  { id: 'ros', label: 'RouterOS 脚本', desc: 'portMapping & ros-setup', icon: Network },
];

export const Layout: React.FC<LayoutProps> = ({
  activeTab,
  onSelectTab,
  onRefresh,
  refreshing,
  banner,
  onClearBanner,
  children,
}) => {
  return (
    <div className="flex min-h-screen bg-slate-950 text-slate-100">
      <aside className="flex w-64 shrink-0 flex-col border-r border-slate-800/80 bg-slate-900/50">
        <div className="border-b border-slate-800/80 px-5 py-5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-sky-500/20 text-sky-400">
              <Shield className="h-5 w-5" />
            </div>
            <div>
              <div className="text-sm font-semibold tracking-tight text-slate-100">
                Git & SSH Studio
              </div>
              <div className="font-mono text-[11px] text-slate-400">gsctl · 127.0.0.1</div>
            </div>
          </div>
        </div>

        <nav className="flex-1 space-y-1.5 p-3">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                className={`flex w-full items-start gap-3 rounded-lg px-3 py-2.5 text-left transition ${
                  active
                    ? 'bg-sky-500/15 text-sky-300 ring-1 ring-sky-500/30'
                    : 'text-slate-300 hover:bg-slate-800/60 hover:text-slate-100'
                }`}
              >
                <Icon className="mt-0.5 h-4 w-4 shrink-0" />
                <div>
                  <div className="text-sm font-medium">{item.label}</div>
                  <div className="text-[11px] text-slate-400">{item.desc}</div>
                </div>
              </button>
            );
          })}
        </nav>

        <div className="border-t border-slate-800/80 p-4">
          <button
            type="button"
            onClick={onRefresh}
            disabled={refreshing}
            className="flex w-full items-center justify-center gap-2 rounded-lg border border-slate-700 bg-slate-800/60 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            刷新本机配置状态
          </button>
          <p className="mt-2.5 text-[11px] leading-relaxed text-slate-500">
            只读写配置与公钥，不读取任何私钥或 .git-credentials 明文。
          </p>
        </div>
      </aside>

      <main className="flex-1 overflow-y-auto p-6 lg:p-8">
        <div className="mx-auto max-w-6xl space-y-6">
          {banner && (
            <div
              className={`flex items-center justify-between rounded-lg border px-4 py-3 text-sm ${
                banner.tone === 'ok'
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                  : 'border-rose-500/30 bg-rose-500/10 text-rose-200'
              }`}
            >
              <span>{banner.text}</span>
              <button
                type="button"
                onClick={onClearBanner}
                className="ml-4 text-xs underline opacity-80 hover:opacity-100"
              >
                关闭
              </button>
            </div>
          )}
          {children}
        </div>
      </main>
    </div>
  );
};
