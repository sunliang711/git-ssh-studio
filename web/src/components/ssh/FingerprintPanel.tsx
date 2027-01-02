import React, { useState } from 'react';
import { X } from 'lucide-react';
import { SmallButton } from '../controls';
import { conflictKey, type HostChecks } from './useHostChecks';

/** 主机指纹检查结果：列出对不上的记录，确认后删除旧指纹或直接核对替换。 */
export const FingerprintPanel: React.FC<{
  checks: HostChecks;
  showPath: (path: string) => string;
  onInspectConflict?: (alias: string) => void;
}> = ({ checks, showPath, onInspectConflict }) => {
  const { conflicts, scan, cleaning } = checks;
  const [confirmAll, setConfirmAll] = useState(false);

  if (conflicts.length === 0) {
    if (!scan) return null;
    const skipped = scan.unreachable_aliases || [];
    return (
      <div className="flex items-start justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900/60 px-4 py-3 text-xs">
        <div className="min-w-0 space-y-1">
          <p className="text-emerald-300">检查了 {scan.checked_targets} 个地址，没有发现对不上的指纹。</p>
          {scan.unreachable > 0 && (
            <p className="break-words text-slate-400">
              {scan.unreachable} 个连不上，没法检查
              {skipped.length > 0 && `：${skipped.slice(0, 8).join('、')}${skipped.length > 8 ? '…' : ''}`}
            </p>
          )}
        </div>
        <button
          type="button"
          aria-label="关闭检查结果"
          onClick={checks.closeScan}
          className="text-slate-400 hover:text-slate-100"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    );
  }

  return (
    <section
      aria-label="指纹对不上的主机"
      className="space-y-3 rounded-xl border border-amber-500/30 bg-amber-500/5 p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-amber-200">{conflicts.length} 台主机的指纹对不上</h2>
          <p className="mt-1 text-xs text-slate-300">
            主机重装过、或者 IP 换了机器，指纹就会变，删掉旧记录即可。如果都没有，先别连，可能有人在冒充它。
          </p>
        </div>
        {conflicts.length > 1 && (
          <SmallButton
            disabled={cleaning}
            onBlur={() => setConfirmAll(false)}
            onClick={() => {
              if (confirmAll) void checks.clean(conflicts);
              setConfirmAll(!confirmAll);
            }}
          >
            {confirmAll ? `确定删除 ${conflicts.length} 条？` : '全部删除旧指纹'}
          </SmallButton>
        )}
      </div>
      <ul className="divide-y divide-amber-500/20">
        {conflicts.map((c) => (
          <li key={conflictKey(c)} className="flex items-center justify-between gap-3 py-2.5">
            <div className="min-w-0 space-y-0.5">
              <div className="text-xs text-slate-100">
                <span className="font-mono font-medium">{c.aliases.join('、') || c.target}</span>
                <span className="ml-2 font-mono text-slate-400">{c.target}</span>
              </div>
              <div className="font-mono text-[11px] break-all text-slate-400">
                {c.remote_fingerprint && `现在的指纹 ${c.key_type || ''} ${c.remote_fingerprint} · `}
                旧记录在 {showPath(c.display_file)}
                {c.line ? ` 第 ${c.line} 行` : ''}
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {c.aliases.length > 0 && onInspectConflict && (
                <SmallButton disabled={cleaning} onClick={() => onInspectConflict(c.aliases[0])}>
                  核对并替换
                </SmallButton>
              )}
              <SmallButton disabled={cleaning} onClick={() => void checks.clean([c])}>
                删除旧指纹
              </SmallButton>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
};
