import React, { useCallback, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown } from 'lucide-react';
import { useFloatingDropdown } from '../useFloatingDropdown';

export interface FileChoice {
  path: string;
  badge?: string;
  title: string;
  displayPath: string;
  hint?: string;
  /** 选的是 Git 档案的层，而不是配置文件。 */
  isLayer?: boolean;
}

interface FileSelectPillProps {
  choices: FileChoice[];
  selectedPath: string;
  /** true 表示当前项已有值，选中文件即为“存放于此文件”；false 表示空值时的“预设写入目标”。 */
  hasValue?: boolean;
  onSelect: (targetPath: string) => void;
  ariaLabel?: string;
  disabled?: boolean;
  /** 可选自定义按钮显示前缀，例如“写入”或“所在文件：”。 */
  prefix?: string;
}

/** 每行配置右侧的「所在文件 ▾」选择器：一眼看出存在哪，点选即可切换归属文件。 */
export const FileSelectPill: React.FC<FileSelectPillProps> = ({
  choices,
  selectedPath,
  hasValue = true,
  onSelect,
  ariaLabel,
  disabled = false,
  prefix,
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
    Math.min(choices.length * 48 + 20, 280),
    240,
  );

  const current = choices.find((c) => c.path === selectedPath) ?? choices[0];
  if (!current) return null;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-label={ariaLabel || `选择配置文件，当前为 ${current.title}`}
        aria-expanded={open}
        title={`${current.title} (${current.displayPath})`}
        onClick={() => !disabled && setOpen((v) => !v)}
        className={`inline-flex h-8 max-w-[11.5rem] shrink-0 items-center gap-1.5 rounded-lg border px-2.5 text-[11px] font-medium transition ${
          hasValue
            ? 'border-sky-500/35 bg-sky-500/10 text-sky-200 hover:border-sky-400/60 hover:bg-sky-500/15'
            : 'border-[var(--gs-border)] bg-[var(--gs-input)] text-[var(--gs-text-3)] hover:text-[var(--gs-text-2)]'
        } disabled:cursor-not-allowed disabled:opacity-40`}
      >
        {prefix && <span className="shrink-0 opacity-75">{prefix}</span>}
        {current.badge && (
          <span
            className={`shrink-0 rounded px-1 py-0.5 text-[10px] font-semibold tabular-nums ${
              hasValue ? 'bg-sky-500/20 text-sky-200' : 'bg-[var(--gs-status)] text-[var(--gs-text-3)]'
            }`}
          >
            {current.badge}
          </span>
        )}
        <span className="truncate">{current.title}</span>
        <ChevronDown className={`h-3 w-3 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} />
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
              {current.isLayer
                ? '放在哪一层？'
                : hasValue
                  ? '保存到哪个配置文件？（切换即移动）'
                  : '填写后保存到哪个配置文件？'}
            </div>
            {choices.map((c) => {
              const isCurrent = c.path === selectedPath;
              return (
                <button
                  key={c.path}
                  type="button"
                  role="menuitemradio"
                  aria-checked={isCurrent}
                  onClick={() => {
                    setOpen(false);
                    if (!isCurrent) onSelect(c.path);
                  }}
                  className={`flex w-full items-start gap-2 rounded-lg px-2.5 py-1.5 text-left transition ${
                    isCurrent ? 'bg-sky-500/12' : 'hover:bg-[var(--gs-input)]'
                  }`}
                >
                  <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center text-sky-400">
                    {isCurrent && <Check className="h-3.5 w-3.5" />}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-[12px] font-medium text-[var(--gs-text)]">
                        {c.title}
                      </span>
                      {c.badge && (
                        <span className="shrink-0 rounded-full bg-[var(--gs-status)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--gs-text-2)]">
                          {c.badge}
                        </span>
                      )}
                    </div>
                    <div className="truncate font-mono text-[11px] text-[var(--gs-text-3)]">
                      {c.displayPath}
                    </div>
                    {c.hint && !isCurrent && (
                      <div className="truncate text-[11px] text-[var(--gs-warn-text)]">{c.hint}</div>
                    )}
                  </div>
                </button>
              );
            })}
          </div>,
          document.body,
        )}
    </>
  );
};
