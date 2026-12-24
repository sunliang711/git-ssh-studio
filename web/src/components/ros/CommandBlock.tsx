import React from 'react';
import { Copy } from 'lucide-react';

interface CommandBlockProps {
  label: React.ReactNode;
  command: string;
  /** 复制成功提示里的名称。 */
  copyLabel: string;
  onCopy: (text: string, label: string) => void;
}

/** 一条可复制的命令：说明、复制按钮与命令正文。 */
export const CommandBlock: React.FC<CommandBlockProps> = ({ label, command, copyLabel, onCopy }) => (
  <div className="space-y-1">
    <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400">
      <span>{label}</span>
      <button
        type="button"
        onClick={() => onCopy(command, copyLabel)}
        aria-label={`复制${copyLabel}`}
        className="inline-flex shrink-0 items-center gap-1 text-sky-300 hover:text-sky-200"
      >
        <Copy className="h-3 w-3" />
        复制
      </button>
    </div>
    <pre className="overflow-x-auto rounded border border-slate-800 bg-slate-900 px-2.5 py-1.5 font-mono text-[11px] text-slate-200">
      {command}
    </pre>
  </div>
);
