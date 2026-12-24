import React, { useEffect, useState } from 'react';
import { Save } from 'lucide-react';
import type { PendingChange } from './pending';

interface SaveBarProps {
  count: number;
  changes: PendingChange[];
  onJump: (change: PendingChange) => void;
  onDiscard: () => void;
  onSave: () => void;
}

/** 固定在底部的保存条：所有配置文件的改动一起预览、一起保存。 */
export const SaveBar: React.FC<SaveBarProps> = ({ count, changes, onJump, onDiscard, onSave }) => {
  const [confirming, setConfirming] = useState(false);
  useEffect(() => setConfirming(false), [changes]);

  if (changes.length === 0) return null;
  const blocked = changes.find((c) => c.issue);

  return (
    <div
      role="region"
      aria-label="未保存的改动"
      className="sticky bottom-4 z-10 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-700 bg-slate-900/95 px-4 py-3 shadow-2xl shadow-black/40 backdrop-blur-md"
    >
      <div className="min-w-0 flex-1 space-y-1">
        {blocked ? (
          <button
            type="button"
            onClick={() => onJump(blocked)}
            className="text-left text-xs font-medium text-rose-300 underline-offset-2 hover:underline"
          >
            {blocked.issue}，去改 ›
          </button>
        ) : (
          <div className="text-xs font-medium text-amber-300">{count} 处未保存</div>
        )}
        <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px]">
          {changes.map((c) => (
            <button
              key={`${c.targetPath}-${c.module}`}
              type="button"
              onClick={() => onJump(c)}
              className="text-slate-400 hover:text-slate-100"
            >
              {c.title}
            </button>
          ))}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <button
          type="button"
          onClick={() => (confirming ? onDiscard() : setConfirming(true))}
          onBlur={() => setConfirming(false)}
          className={`rounded-lg px-3 py-2 text-xs ${
            confirming ? 'bg-rose-500/15 text-rose-300' : 'text-slate-400 hover:bg-slate-800 hover:text-slate-100'
          }`}
        >
          {confirming ? '确定全部放弃？' : '全部放弃'}
        </button>
        <button
          type="button"
          disabled={Boolean(blocked)}
          onClick={onSave}
          className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-4 py-2 text-xs font-medium text-white hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Save className="h-3.5 w-3.5" />
          预览并保存
        </button>
      </div>
    </div>
  );
};
