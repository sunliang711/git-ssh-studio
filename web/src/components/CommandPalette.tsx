import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  CornerDownLeft,
  FolderKanban,
  GitBranch,
  History,
  LayoutGrid,
  ListChecks,
  MonitorCog,
  Moon,
  RefreshCw,
  Router,
  Search,
  Server,
  Settings,
  Sun,
} from 'lucide-react';
import type { HostEntry, TunnelInfo } from '../types/api';
import type { NavTab } from './Layout';
import { Modal } from './Modal';

export interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  onSelectTab: (tab: NavTab, detail?: string) => void;
  onSelectHostGroup: (group: string) => void;
  onSelectHost: (alias: string) => void;
  onSelectTunnel: (name: string) => void;
  onRefresh: () => void;
  onToggleTheme: () => void;
  isLight: boolean;
  hostGroups: { name: string; count: number }[];
  hosts: HostEntry[];
  tunnels: TunnelInfo[];
}

interface CommandItem {
  id: string;
  section: string;
  label: string;
  hint?: string;
  icon: React.ReactNode;
  run: () => void;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  open,
  onClose,
  onSelectTab,
  onSelectHostGroup,
  onSelectHost,
  onSelectTunnel,
  onRefresh,
  onToggleTheme,
  isLight,
  hostGroups,
  hosts,
  tunnels,
}) => {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActiveIndex(0);
    const id = window.requestAnimationFrame(() => inputRef.current?.focus());
    return () => window.cancelAnimationFrame(id);
  }, [open]);

  const items = useMemo<CommandItem[]>(() => {
    const pages: CommandItem[] = [
      { id: 'tab-doctor', section: '页面', label: '体检总览', icon: <LayoutGrid className="h-4 w-4" />, run: () => onSelectTab('doctor') },
      { id: 'tab-git-profiles', section: '页面', label: 'Git 档案', icon: <GitBranch className="h-4 w-4" />, run: () => onSelectTab('git_profiles') },
      { id: 'tab-ssh', section: '页面', label: 'SSH 主机', icon: <Server className="h-4 w-4" />, run: () => onSelectTab('ssh') },
      { id: 'tab-tunnels', section: '页面', label: 'SSH 隧道', icon: <ArrowLeftRight className="h-4 w-4" />, run: () => onSelectTab('tunnels') },
      { id: 'tab-hosts', section: '页面', label: '主机状态', icon: <MonitorCog className="h-4 w-4" />, run: () => onSelectTab('ssh', 'status') },
      { id: 'tab-ros', section: '页面', label: 'RouterOS 脚本', icon: <Router className="h-4 w-4" />, run: () => onSelectTab('ros') },
      { id: 'tab-history', section: '页面', label: '修改记录', icon: <History className="h-4 w-4" />, run: () => onSelectTab('history') },
      { id: 'tab-jobs', section: '页面', label: '执行记录', icon: <ListChecks className="h-4 w-4" />, run: () => onSelectTab('jobs') },
      { id: 'tab-settings', section: '页面', label: '设置', icon: <Settings className="h-4 w-4" />, run: () => onSelectTab('settings') },
    ];

    const groups: CommandItem[] = hostGroups.map((g) => ({
      id: `group-${g.name}`,
      section: '主机分组',
      label: g.name,
      hint: `${g.count} 台`,
      icon: <FolderKanban className="h-4 w-4" />,
      run: () => onSelectHostGroup(g.name),
    }));

    const q = query.trim().toLowerCase();
    const hostItems: CommandItem[] = q
      ? hosts
          .filter((h) => h.kind === 'host')
          .filter((h) =>
            [h.primary_alias, h.host_name, h.user, h.group, h.proxy_jump]
              .filter(Boolean)
              .join(' ')
              .toLowerCase()
              .includes(q),
          )
          .slice(0, 6)
          .map((h) => ({
            id: `host-${h.file}-${h.index}-${h.primary_alias}`,
            section: 'SSH 主机',
            label: h.primary_alias,
            hint: [h.user, h.host_name].filter(Boolean).join('@'),
            icon: <Server className="h-4 w-4" />,
            run: () => onSelectHost(h.primary_alias),
          }))
      : [];

    const tunnelItems: CommandItem[] = q
      ? tunnels
          .filter((t) =>
            [t.name, t.ssh_dest, t.listen, t.target].filter(Boolean).join(' ').toLowerCase().includes(q),
          )
          .slice(0, 6)
          .map((t) => ({
            id: `tunnel-${t.name}`,
            section: 'SSH 隧道',
            label: t.name,
            hint: `${t.listen} → ${t.target}`,
            icon: <ArrowLeftRight className="h-4 w-4" />,
            run: () => onSelectTunnel(t.name),
          }))
      : [];

    const actions: CommandItem[] = [
      {
        id: 'act-theme',
        section: '操作',
        label: isLight ? '切换到深色模式' : '切换到浅色模式',
        icon: isLight ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />,
        run: onToggleTheme,
      },
      {
        id: 'act-refresh',
        section: '操作',
        label: '重新检查本机配置',
        icon: <RefreshCw className="h-4 w-4" />,
        run: onRefresh,
      },
    ];

    const all = [...pages, ...groups, ...hostItems, ...tunnelItems, ...actions];
    if (!q) return [...pages, ...groups, ...actions];
    return all.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        (item.hint && item.hint.toLowerCase().includes(q)) ||
        item.section.toLowerCase().includes(q),
    );
  }, [hostGroups, hosts, tunnels, query, isLight, onSelectTab, onSelectHostGroup, onSelectHost, onSelectTunnel, onToggleTheme, onRefresh]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  if (!open) return null;

  const exec = (item: CommandItem) => {
    onClose();
    item.run();
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((i) => (items.length === 0 ? 0 : (i + 1) % items.length));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((i) => (items.length === 0 ? 0 : (i - 1 + items.length) % items.length));
    } else if (e.key === 'Enter' && items[activeIndex]) {
      e.preventDefault();
      exec(items[activeIndex]);
    }
  };

  return (
    <Modal zIndex="z-50" dismissible onClose={onClose}>
      <div
        onKeyDown={handleKeyDown}
        className="flex w-full max-w-[540px] flex-col overflow-hidden rounded-[24px] border border-[var(--gs-border)] bg-[var(--gs-card)] shadow-[var(--gs-shadow-pop)]"
      >
        <div className="flex h-12 items-center gap-3 border-b border-[var(--gs-divider)] px-4">
          <Search className="h-4 w-4 shrink-0 text-[var(--gs-text-3)]" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="搜索 ops-studio"
            placeholder="搜索 ops-studio"
            className="w-full border-none bg-transparent text-[14px] text-[var(--gs-text)] shadow-none! outline-none placeholder:text-[var(--gs-text-3)]"
          />
        </div>

        <div className="max-h-[380px] overflow-y-auto p-2">
          {items.length === 0 ? (
            <div className="px-3 py-8 text-center text-[13px] text-[var(--gs-text-3)]">
              没有匹配的结果
            </div>
          ) : (
            <ul role="listbox" aria-label="搜索结果" className="space-y-0.5">
              {items.map((item, idx) => {
                const prevSection = idx > 0 ? items[idx - 1].section : null;
                const showHeading = item.section !== prevSection;
                const selected = idx === activeIndex;
                return (
                  <React.Fragment key={item.id}>
                    {showHeading && (
                      <li className="px-3 pt-2 pb-1 text-[11px] font-medium text-[var(--gs-text-3)]">
                        {item.section}
                      </li>
                    )}
                    <li>
                      <button
                        type="button"
                        role="option"
                        aria-selected={selected}
                        onMouseEnter={() => setActiveIndex(idx)}
                        onClick={() => exec(item)}
                        className={`flex h-9 w-full items-center justify-between gap-3 rounded-[10px] px-3 text-left text-[13px] transition-colors ${
                          selected
                            ? 'bg-[var(--gs-input)] text-[var(--gs-text)]'
                            : 'text-[var(--gs-text-2)] hover:bg-[var(--gs-input)] hover:text-[var(--gs-text)]'
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-2.5">
                          <span className="shrink-0 text-[var(--gs-text-3)]">{item.icon}</span>
                          <span className="truncate font-medium text-[var(--gs-text)]">{item.label}</span>
                        </span>
                        {item.hint && (
                          <span className="truncate font-mono text-[12px] text-[var(--gs-text-3)]">
                            {item.hint}
                          </span>
                        )}
                      </button>
                    </li>
                  </React.Fragment>
                );
              })}
            </ul>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-[var(--gs-divider)] px-4 py-2.5 text-[11px] text-[var(--gs-text-3)]">
          <div className="flex items-center gap-4">
            <span>↑ ↓ 切换</span>
            <span className="inline-flex items-center gap-1">
              <CornerDownLeft className="h-3 w-3" /> 打开
            </span>
          </div>
          <span>Esc 关闭</span>
        </div>
      </div>
    </Modal>
  );
};
