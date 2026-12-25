import React, { useEffect, useState } from 'react';
import { Save } from 'lucide-react';
import type { PendingChange } from './pending';
import { PrimaryButton, SecondaryButton } from '../ui/primitives';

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
      className="sticky bottom-4 z-10 flex flex-wrap items-center justify-between gap-3 rounded-[20px] border border-[var(--gs-border)] bg-[var(--gs-card)] px-5 py-3.5 shadow-[var(--gs-shadow-pop)]"
    >
      <div className="min-w-0 flex-1 space-y-1">
        {blocked ? (
          <button
            type="button"
            onClick={() => onJump(blocked)}
            className="text-left text-[13px] font-medium text-[var(--gs-danger-text)] underline-offset-2 hover:underline"
          >
            {blocked.issue}，去修改 ›
          </button>
        ) : (
          <div className="text-[13px] font-medium text-[var(--gs-warn-text)]">
            已修改 {count} 项，写入前自动备份
          </div>
        )}
        <div className="flex flex-wrap gap-x-3 gap-y-1 text-[12px]">
          {changes.map((c) => (
            <button
              key={`${c.targetPath}-${c.module}`}
              type="button"
              onClick={() => onJump(c)}
              className="text-[var(--gs-text-2)] hover:text-[var(--gs-text)]"
            >
              {c.title}
            </button>
          ))}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <SecondaryButton
          onClick={() => (confirming ? onDiscard() : setConfirming(true))}
          onBlur={() => setConfirming(false)}
          className={confirming ? 'bg-[var(--gs-danger-bg)]! text-[var(--gs-danger-text)]!' : ''}
        >
          {confirming ? '确定还原？' : '还原'}
        </SecondaryButton>
        <PrimaryButton disabled={Boolean(blocked)} onClick={onSave}>
          <Save className="h-3.5 w-3.5" />
          预览修改
        </PrimaryButton>
      </div>
    </div>
  );
};
