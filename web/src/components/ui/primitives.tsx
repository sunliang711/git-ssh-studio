import React from 'react';
import { Check, Copy } from 'lucide-react';

export const Card: React.FC<{
  id?: string;
  className?: string;
  children: React.ReactNode;
}> = ({ id, className = '', children }) => (
  <section id={id} className={`gs-card p-5 ${className}`}>
    {children}
  </section>
);

export const CountBadge: React.FC<{ count: number; className?: string }> = ({ count, className = '' }) => (
  <span
    className={`inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-[var(--gs-status)] px-1.5 text-xs font-medium text-[var(--gs-text)] tabular-nums ${className}`}
  >
    {count}
  </span>
);

export const PrimaryButton: React.FC<React.ButtonHTMLAttributes<HTMLButtonElement>> = ({
  className = '',
  children,
  ...props
}) => (
  <button
    type="button"
    className={`gs-btn-primary inline-flex h-8 shrink-0 items-center justify-center gap-1.5 px-3.5 text-[13px] font-medium disabled:opacity-40 ${className}`}
    {...props}
  >
    {children}
  </button>
);

export const SecondaryButton: React.FC<React.ButtonHTMLAttributes<HTMLButtonElement>> = ({
  className = '',
  children,
  ...props
}) => (
  <button
    type="button"
    className={`gs-btn-secondary inline-flex h-8 shrink-0 items-center justify-center gap-1.5 px-3.5 text-[13px] font-medium disabled:opacity-40 ${className}`}
    {...props}
  >
    {children}
  </button>
);

export const SurfaceButton: React.FC<React.ButtonHTMLAttributes<HTMLButtonElement>> = ({
  className = '',
  children,
  ...props
}) => (
  <button
    type="button"
    className={`gs-btn-surface inline-flex h-8 shrink-0 items-center justify-center gap-1.5 px-3.5 text-[13px] font-medium disabled:opacity-40 ${className}`}
    {...props}
  >
    {children}
  </button>
);

export interface PillTabOption<T extends string> {
  id: T;
  label: string;
  count?: number;
  badge?: number;
}

/** 胶囊分段选择器：匹配 Figma 的居中滑块胶囊风格。 */
export function PillTabs<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  className = '',
}: {
  options: PillTabOption<T>[];
  value: T;
  onChange: (id: T) => void;
  ariaLabel: string;
  className?: string;
}) {
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={`inline-flex flex-wrap items-center rounded-full bg-[var(--gs-input)] p-1 ${className}`}
    >
      {options.map((opt) => {
        const active = opt.id === value;
        return (
          <button
            key={opt.id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(opt.id)}
            className={`inline-flex h-6 items-center gap-1.5 rounded-full px-3 text-[13px] font-medium transition-all ${
              active
                ? 'bg-[var(--gs-card)] text-[var(--gs-text)] shadow-xs'
                : 'text-[var(--gs-text-2)] hover:text-[var(--gs-text)]'
            }`}
          >
            <span>{opt.label}</span>
            {opt.count !== undefined && (
              <span className="text-[12px] tabular-nums opacity-75">{opt.count}</span>
            )}
            {opt.badge !== undefined && opt.badge > 0 && (
              <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--gs-warn-bg)] px-1 text-[10px] font-semibold text-[var(--gs-warn-text)] tabular-nums">
                {opt.badge}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export const IconBox: React.FC<{
  size?: 'sm' | 'md';
  tone?: 'neutral' | 'tunnel' | 'git' | 'key' | 'blue' | 'ok' | 'warn';
  children: React.ReactNode;
}> = ({ size = 'md', tone = 'neutral', children }) => {
  const dim = size === 'sm' ? 'h-8 w-8 rounded-[10px]' : 'h-9 w-9 rounded-[12px]';
  const color =
    tone === 'tunnel'
      ? 'text-[var(--gs-tunnel)]'
      : tone === 'git'
        ? 'text-[var(--gs-git)]'
        : tone === 'key'
          ? 'text-[var(--gs-key)]'
          : tone === 'blue'
            ? 'text-[var(--gs-blue)]'
            : tone === 'ok'
              ? 'text-[var(--gs-ok-text)]'
              : tone === 'warn'
                ? 'text-[var(--gs-warn-text)]'
                : 'text-[var(--gs-text-2)]';
  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center border border-[var(--gs-border)] bg-[var(--gs-card)] ${dim} ${color}`}
    >
      {children}
    </span>
  );
};

export const LiveDot: React.FC<{
  tone: 'ok' | 'warn' | 'muted' | 'danger';
  pulse?: boolean;
}> = ({ tone, pulse = false }) => {
  const color =
    tone === 'ok'
      ? 'bg-[var(--gs-ok)]'
      : tone === 'warn'
        ? 'bg-[var(--gs-warn)]'
        : tone === 'danger'
          ? 'bg-[var(--gs-danger)]'
          : 'bg-[var(--gs-text-3)]';
  return (
    <span className="relative inline-flex h-2 w-2 shrink-0 items-center justify-center">
      {pulse && <span className={`gs-pulse-ring absolute inset-0 rounded-full ${color}`} aria-hidden />}
      <span className={`relative h-1.5 w-1.5 rounded-full ${color}`} />
    </span>
  );
};

export const CopyField: React.FC<{
  value: string;
  onCopy: () => void;
  mono?: boolean;
  label?: string;
}> = ({ value, onCopy, mono = true, label = '复制' }) => {
  const [copied, setCopied] = React.useState(false);
  const handle = () => {
    onCopy();
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1200);
  };
  return (
    <div className="flex h-9 items-center justify-between gap-2 rounded-[12px] bg-[var(--gs-input)] px-3">
      <span className={`min-w-0 truncate text-[13px] text-[var(--gs-text)] ${mono ? 'font-mono' : ''}`}>
        {value}
      </span>
      <button
        type="button"
        onClick={handle}
        aria-label={label}
        title={label}
        className="shrink-0 rounded-md p-1 text-[var(--gs-text-2)] hover:text-[var(--gs-text)]"
      >
        {copied ? <Check className="h-3.5 w-3.5 text-[var(--gs-ok-text)]" /> : <Copy className="h-3.5 w-3.5" />}
      </button>
    </div>
  );
};

export const ToggleSwitch: React.FC<{
  checked: boolean;
  onChange: (next: boolean) => void;
  ariaLabel: string;
  disabled?: boolean;
}> = ({ checked, onChange, ariaLabel, disabled }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={ariaLabel}
    disabled={disabled}
    onClick={() => onChange(!checked)}
    className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors disabled:opacity-40 ${
      checked ? 'bg-[var(--gs-blue)]' : 'bg-[var(--gs-status)]'
    }`}
  >
    <span
      className={`inline-block h-4 w-4 rounded-full bg-white shadow-xs transition-transform ${
        checked ? 'translate-x-4.5' : 'translate-x-0.5'
      }`}
    />
  </button>
);
