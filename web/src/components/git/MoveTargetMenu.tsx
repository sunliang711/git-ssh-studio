import React, { useCallback, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowRightLeft, ChevronDown } from 'lucide-react';
import { useFloatingDropdown } from '../useFloatingDropdown';

export interface MoveDestination {
  path: string;
  title: string;
  displayPath: string;
  badge?: string;
  hint?: string;
}

interface MoveTargetMenuProps {
  destinations: MoveDestination[];
  onMove: (targetPath: string) => void;
  label?: string;
  ariaLabel?: string;
  disabled?: boolean;
}

/** 跨文件一键移动菜单：点击选择目标配置文件后，立即从当前文件移出并写入目标文件草稿。 */
export const MoveTargetMenu: React.FC<MoveTargetMenuProps> = ({
  destinations,
  onMove,
  label = '移到',
  ariaLabel,
  disabled = false,
}) => {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  const pos = useFloatingDropdown(
    open,
    close,
    triggerRef,
    menuRef,
    Math.min(destinations.length * 48 + 16, 260),
    240,
  );

  if (destinations.length === 0) return null;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-label={ariaLabel || label}
        aria-expanded={open}
        title="一键移动到其他配置文件"
        onClick={() => !disabled && setOpen((v) => !v)}
        className="inline-flex h-7 shrink-0 items-center gap-1 rounded-full bg-[var(--gs-input)] px-2.5 text-[11px] font-medium text-[var(--gs-text-2)] transition hover:bg-[var(--gs-status)] hover:text-[var(--gs-text)] disabled:cursor-not-allowed disabled:opacity-40"
      >
        <ArrowRightLeft className="h-3 w-3" />
        <span>{label}</span>
        <ChevronDown className={`h-3 w-3 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open &&
        pos &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            style={{
              position: 'fixed',
              top: pos.openUp ? undefined : pos.top,
              bottom: pos.openUp ? window.innerHeight - pos.top : undefined,
              left: pos.left,
              minWidth: pos.width,
              maxWidth: 'min(340px, calc(100vw - 24px))',
              maxHeight: pos.maxHeight,
            }}
            className="z-[90] overflow-y-auto rounded-xl border border-[var(--gs-border)] bg-[var(--gs-card)] p-1.5 shadow-[var(--gs-shadow-pop)]"
          >
            <div className="px-2.5 py-1 text-[11px] font-medium text-[var(--gs-text-3)]">
              选择目标配置文件
            </div>
            {destinations.map((dest) => (
              <button
                key={dest.path}
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpen(false);
                  onMove(dest.path);
                }}
                className="flex w-full flex-col gap-0.5 rounded-lg px-2.5 py-1.5 text-left transition hover:bg-[var(--gs-input)]"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-[12px] font-medium text-[var(--gs-text)]">
                    {dest.title}
                  </span>
                  {dest.badge && (
                    <span className="shrink-0 rounded-full bg-[var(--gs-status)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--gs-text-2)]">
                      {dest.badge}
                    </span>
                  )}
                </div>
                <span className="truncate font-mono text-[11px] text-[var(--gs-text-3)]">
                  {dest.displayPath}
                </span>
                {dest.hint && (
                  <span className="truncate text-[11px] text-[var(--gs-warn-text)]">{dest.hint}</span>
                )}
              </button>
            ))}
          </div>,
          document.body,
        )}
    </>
  );
};
