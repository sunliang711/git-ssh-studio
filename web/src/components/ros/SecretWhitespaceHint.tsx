import React from 'react';
import { AlertTriangle } from 'lucide-react';

interface SecretWhitespaceHintProps {
  value?: string;
  onTrim: (trimmed: string) => void;
}

export function countEdgeWhitespace(value?: string): number {
  if (!value) return 0;
  const leading = value.length - value.trimStart().length;
  const trailing = leading === value.length ? 0 : value.length - value.trimEnd().length;
  return leading + trailing;
}

export const SecretWhitespaceHint: React.FC<SecretWhitespaceHintProps> = ({ value, onTrim }) => {
  const total = countEdgeWhitespace(value);
  if (total === 0 || value === undefined) return null;

  return (
    <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-500/35 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-200">
      <span className="flex items-center gap-1.5">
        <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-400" />
        <span>检测到首尾包含空格（共 {total} 个），若是误复制可点击去除</span>
      </span>
      <button
        type="button"
        onClick={() => onTrim(value.trim())}
        className="shrink-0 rounded border border-amber-400/40 bg-amber-500/20 px-2 py-0.5 font-medium text-amber-100 hover:bg-amber-500/30"
      >
        去除首尾空格
      </button>
    </div>
  );
};
