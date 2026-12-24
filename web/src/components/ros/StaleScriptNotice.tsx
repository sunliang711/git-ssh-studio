import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

interface StaleScriptNoticeProps {
  generating: boolean;
  onRegenerate: () => void;
}

/** 生成脚本后又改过参数时的提示，避免把旧脚本下发到路由器。 */
export const StaleScriptNotice: React.FC<StaleScriptNoticeProps> = ({ generating, onRegenerate }) => (
  <div
    role="status"
    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-200"
  >
    <span className="flex items-center gap-1.5">
      <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
      参数在生成之后又改过，下面仍是旧脚本，请重新生成后再使用。
    </span>
    <button
      type="button"
      disabled={generating}
      onClick={onRegenerate}
      className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 px-2.5 py-1 font-medium hover:bg-amber-500/20 disabled:opacity-50"
    >
      <RefreshCw className={`h-3.5 w-3.5 ${generating ? 'animate-spin' : ''}`} />
      重新生成
    </button>
  </div>
);
