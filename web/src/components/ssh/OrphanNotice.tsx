import React from 'react';
import type { SSHOverview } from '../../types/api';
import { SmallButton } from '../controls';

type Orphan = SSHOverview['orphan_files'][number];

const TEXT: Record<Orphan['kind'], { title: string; action: string }> = {
  legacy_local: { title: '~/.ssh/local 里的设置现在没有生效', action: '并入 config.local' },
  orbstack: { title: '发现 OrbStack 的主机，还没有接入', action: '接入' },
};

/** 电脑上有、但 SSH 没有读取的配置文件。 */
export const OrphanNotice: React.FC<{ orphan: Orphan; onFix: () => void }> = ({ orphan, onFix }) => (
  <div className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-500/5 px-4 py-3">
    <div className="min-w-0 flex-1 text-xs">
      <div className="py-1 font-medium text-amber-200">{TEXT[orphan.kind].title}</div>
      <details className="text-slate-400">
        <summary className="cursor-pointer hover:text-slate-200">看看 {orphan.display_path} 里有什么</summary>
        <pre className="mt-2 max-h-40 overflow-auto rounded-lg bg-slate-950/70 p-3 font-mono text-[11px] text-slate-300">
          {orphan.preview}
        </pre>
      </details>
    </div>
    <SmallButton onClick={onFix}>{TEXT[orphan.kind].action}</SmallButton>
  </div>
);
