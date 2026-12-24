import React, { useState } from 'react';
import type { BackupRecord } from '../../types/api';
import { EmptyHint, SmallButton } from '../controls';
import { formatTime } from '../formatTime';

const PAGE_SIZE = 8;

interface BackupListProps {
  backups: BackupRecord[];
  dir: string;
  onRestore: (backup: BackupRecord) => void;
}

/** 每次修改前自动留下的备份，可以恢复到那次修改之前。 */
export const BackupList: React.FC<BackupListProps> = ({ backups, dir, onRestore }) => {
  const [limit, setLimit] = useState(PAGE_SIZE);
  return (
    <section aria-label="修改记录" className="space-y-3">
      <div>
        <h2 className="text-base font-semibold text-slate-100">修改记录</h2>
        <p className="mt-1 text-xs text-slate-400">
          每次保存前都会自动备份。恢复时会先给你看差别；恢复本身也有备份，可以再改回来。
        </p>
      </div>
      {backups.length === 0 ? (
        <EmptyHint>还没有记录，第一次保存修改后会出现在这里</EmptyHint>
      ) : (
        <ul className="divide-y divide-slate-800/70 rounded-xl border border-slate-800 bg-slate-900/60">
          {backups.slice(0, limit).map((b) => (
            <li key={b.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
              <div className="min-w-0 text-xs">
                <div className="break-all text-slate-200">{b.summary}</div>
                <div className="mt-0.5 break-all text-slate-500">
                  {formatTime(b.created_at)} · {b.files.map((f) => f.display_path).join('、')}
                </div>
              </div>
              <SmallButton className="shrink-0" onClick={() => onRestore(b)}>
                恢复到这之前
              </SmallButton>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
        <span className="break-all">备份保存在 {dir}</span>
        {backups.length > limit && (
          <SmallButton onClick={() => setLimit(limit + PAGE_SIZE * 3)}>还有 {backups.length - limit} 条，显示更多</SmallButton>
        )}
      </div>
    </section>
  );
};
