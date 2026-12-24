import React, { useCallback, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown } from 'lucide-react';
import { useFloatingDropdown } from './useFloatingDropdown';

export interface ComboOption {
  value: string;
  description?: string;
}

interface ComboInputProps {
  value: string;
  onChange: (value: string) => void;
  suggestions?: string[];
  options?: ComboOption[];
  placeholder?: string;
  className?: string;
  toggleTitle?: string;
  showAllOnExactMatch?: boolean;
  minDropdownWidth?: number;
  id?: string;
  invalid?: boolean;
  ariaLabel?: string;
}

export const ComboInput: React.FC<ComboInputProps> = ({
  value,
  onChange,
  suggestions = [],
  options,
  placeholder,
  className = '',
  toggleTitle = '展开候选列表',
  showAllOnExactMatch = false,
  minDropdownWidth,
  id,
  invalid = false,
  ariaLabel,
}) => {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const listId = useId();

  const items: ComboOption[] = options ?? suggestions.map((s) => ({ value: s }));
  const q = value.trim().toLowerCase();
  const exactMatch = showAllOnExactMatch && items.some((it) => it.value.toLowerCase() === q);
  const filtered =
    !q || exactMatch
      ? items
      : items.filter(
          (it) =>
            it.value.toLowerCase().includes(q) ||
            (it.description && it.description.toLowerCase().includes(q)),
        );
  const closeMenu = useCallback(() => setOpen(false), []);
  const pos = useFloatingDropdown(
    open,
    closeMenu,
    wrapRef,
    menuRef,
    Math.min(filtered.length * (options ? 44 : 32) + 12, 260),
    minDropdownWidth,
  );

  return (
    <div ref={wrapRef} className={`relative ${className}`}>
      <input
        id={id}
        role="combobox"
        aria-label={ariaLabel}
        aria-invalid={invalid}
        aria-expanded={open}
        aria-controls={listId}
        value={value}
        onFocus={() => items.length > 0 && setOpen(true)}
        onChange={(e) => {
          onChange(e.target.value);
          if (items.length > 0) setOpen(true);
        }}
        placeholder={placeholder}
        className="w-full rounded-lg border border-slate-700 bg-slate-950/90 py-2 pr-8 pl-3 font-mono text-xs text-slate-100 transition outline-none hover:border-slate-600 focus:border-sky-500/80 focus:ring-2 focus:ring-sky-500/20 aria-invalid:border-rose-500"
      />
      {items.length > 0 && (
        <button
          type="button"
          tabIndex={-1}
          onClick={() => setOpen((prev) => !prev)}
          className="absolute inset-y-0 right-0 flex items-center px-2.5 text-slate-400 hover:text-slate-200"
          title={toggleTitle}
        >
          <ChevronDown
            className={`h-3.5 w-3.5 transition-transform duration-150 ${
              open ? 'rotate-180 text-sky-400' : ''
            }`}
          />
        </button>
      )}

      {open &&
        pos &&
        filtered.length > 0 &&
        createPortal(
          <div
            ref={menuRef}
            id={listId}
            role="listbox"
            style={{
              position: 'fixed',
              top: pos.top,
              left: pos.left,
              width: pos.width,
              maxHeight: pos.maxHeight,
              transform: pos.openUp ? 'translateY(-100%)' : undefined,
            }}
            className="z-50 overflow-y-auto rounded-xl border border-slate-700/90 bg-slate-900/95 p-1 shadow-2xl shadow-black/60 backdrop-blur-md"
          >
            {filtered.map((item) => {
              const selected = item.value === value;
              return (
                <button
                  key={item.value}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  onClick={() => {
                    onChange(item.value);
                    setOpen(false);
                  }}
                  className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition ${
                    selected
                      ? 'bg-sky-500/15 text-sky-200'
                      : 'text-slate-300 hover:bg-slate-800/80 hover:text-slate-100'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-mono font-medium">{item.value}</div>
                    {item.description && (
                      <div className="truncate text-[11px] text-slate-400">{item.description}</div>
                    )}
                  </div>
                  {selected && <Check className="h-3.5 w-3.5 shrink-0 text-sky-400" />}
                </button>
              );
            })}
          </div>,
          document.body,
        )}
    </div>
  );
};
