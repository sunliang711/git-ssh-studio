import React, { useEffect, useRef, useState } from 'react';
import { ChevronsUpDown, FolderOpen, GitBranch, History, Monitor, Moon, Sun } from 'lucide-react';
import type { NavTab } from './Layout';

interface UserMenuProps {
  name: string;
  email: string;
  collapsed: boolean;
  isLight: boolean;
  onToggleTheme: () => void;
  onNavigate: (tab: NavTab) => void;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return 'GS';
}

export const UserMenu: React.FC<UserMenuProps> = ({
  name,
  email,
  collapsed,
  isLight,
  onToggleTheme,
  onNavigate,
}) => {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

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

  const displayName = name.trim() || '本机用户';
  const initials = getInitials(displayName);

  const go = (tab: NavTab) => {
    setOpen(false);
    onNavigate(tab);
  };

  return (
    <div ref={wrapRef} className="relative px-3 pb-3 pt-2">
      {open && (
        <div
          role="menu"
          aria-label="本机用户菜单"
          className="popover-enter absolute bottom-16 left-3 z-50 w-[236px] rounded-[20px] border border-[var(--gs-border)] bg-[var(--gs-card)] p-2 shadow-[var(--gs-shadow-pop)]"
        >
          <div className="px-3 py-2">
            <div className="truncate text-[14px] font-medium text-[var(--gs-text)]">{displayName}</div>
            <div className="truncate text-[12px] text-[var(--gs-text-3)]">{email || '未配置默认邮箱'}</div>
          </div>
          <div className="my-1 h-px bg-[var(--gs-divider)]" />
          <button
            type="button"
            role="menuitem"
            onClick={() => go('git_profiles')}
            className="flex h-9 w-full items-center gap-2.5 rounded-[10px] px-3 text-left text-[13px] text-[var(--gs-text)] hover:bg-[var(--gs-input)]"
          >
            <GitBranch className="h-4 w-4 text-[var(--gs-text-2)]" />
            默认 Git 身份
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => go('doctor')}
            className="flex h-9 w-full items-center gap-2.5 rounded-[10px] px-3 text-left text-[13px] text-[var(--gs-text)] hover:bg-[var(--gs-input)]"
          >
            <Monitor className="h-4 w-4 text-[var(--gs-text-2)]" />
            本机配置
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => go('history')}
            className="flex h-9 w-full items-center gap-2.5 rounded-[10px] px-3 text-left text-[13px] text-[var(--gs-text)] hover:bg-[var(--gs-input)]"
          >
            <FolderOpen className="h-4 w-4 text-[var(--gs-text-2)]" />
            备份目录
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => go('history')}
            className="flex h-9 w-full items-center gap-2.5 rounded-[10px] px-3 text-left text-[13px] text-[var(--gs-text)] hover:bg-[var(--gs-input)]"
          >
            <History className="h-4 w-4 text-[var(--gs-text-2)]" />
            修改记录
          </button>
          <div className="my-1 h-px bg-[var(--gs-divider)]" />
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onToggleTheme();
              setOpen(false);
            }}
            className="flex h-9 w-full items-center gap-2.5 rounded-[10px] px-3 text-left text-[13px] text-[var(--gs-text)] hover:bg-[var(--gs-input)]"
          >
            {isLight ? (
              <Moon className="h-4 w-4 text-[var(--gs-text-2)]" />
            ) : (
              <Sun className="h-4 w-4 text-[var(--gs-text-2)]" />
            )}
            {isLight ? '切换到深色' : '切换到浅色'}
          </button>
        </div>
      )}

      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        title={collapsed ? `${displayName} · 本机 127.0.0.1` : undefined}
        className={`flex w-full items-center gap-2.5 rounded-[12px] p-1.5 text-left transition hover:bg-[var(--gs-workspace)]/60 ${
          collapsed ? 'justify-center' : ''
        }`}
      >
        <span className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--gs-avatar-bg)] text-[12px] font-semibold text-[var(--gs-avatar-fg)]">
          {initials}
          <span
            className="absolute -right-0.5 -bottom-0.5 h-2.5 w-2.5 rounded-full border-2 border-[var(--gs-shell)] bg-[var(--gs-ok)]"
            aria-hidden
          />
        </span>
        {!collapsed && (
          <>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[14px] font-medium leading-5 text-[var(--gs-text)]">
                {displayName}
              </span>
              <span className="block truncate text-[12px] leading-4 text-[var(--gs-text-2)]">
                本机 · 127.0.0.1
              </span>
            </span>
            <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 text-[var(--gs-text-3)]" />
          </>
        )}
      </button>
    </div>
  );
};
