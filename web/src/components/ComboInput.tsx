import React, { useCallback, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown } from 'lucide-react';
import { useFloatingDropdown } from './useFloatingDropdown';

interface ComboInputProps {
  value: string;
  onChange: (value: string) => void;
  suggestions: string[];
  placeholder?: string;
  className?: string;
}

export const ComboInput: React.FC<ComboInputProps> = ({
  value,
  onChange,
  suggestions,
  placeholder,
  className = '',
}) => {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const listId = useId();

  const filtered = suggestions.filter(
    (s) => !value.trim() || s.toLowerCase().includes(value.trim().toLowerCase()),
  );
  const closeMenu = useCallback(() => setOpen(false), []);
  const pos = useFloatingDropdown(
    open,
    closeMenu,
    wrapRef,
    menuRef,
    Math.min(filtered.length * 32 + 12, 224),
  );

  return (
    <div ref={wrapRef} className={`relative ${className}`}>
      <input
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        value={value}
        onFocus={() => suggestions.length > 0 && setOpen(true)}
        onChange={(e) => {
          onChange(e.target.value);
          if (suggestions.length > 0) setOpen(true);
        }}
        placeholder={placeholder}
        className="w-full rounded-lg border border-slate-700 bg-slate-950/90 py-2 pr-8 pl-3 font-mono text-xs text-slate-100 transition outline-none hover:border-slate-600 focus:border-sky-500/80 focus:ring-2 focus:ring-sky-500/20"
      />
      {suggestions.length > 0 && (
        <button
          type="button"
          tabIndex={-1}
          onClick={() => setOpen((prev) => !prev)}
          className="absolute inset-y-0 right-0 flex items-center px-2.5 text-slate-400 hover:text-slate-200"
          title="展开主机列表"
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
            {filtered.map((alias) => {
              const selected = alias === value;
              return (
                <button
                  key={alias}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  onClick={() => {
                    onChange(alias);
                    setOpen(false);
                  }}
                  className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left font-mono text-xs transition ${
                    selected
                      ? 'bg-sky-500/15 text-sky-200'
                      : 'text-slate-300 hover:bg-slate-800/80 hover:text-slate-100'
                  }`}
                >
                  <span className="truncate">{alias}</span>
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
