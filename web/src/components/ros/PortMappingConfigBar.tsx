import React, { useEffect, useState } from 'react';
import { ChevronDown, FileText, FolderOpen, Save } from 'lucide-react';
import type { ROSOverview } from '../../types/api';
import { StatusBadge } from '../StatusBadge';
import { ScriptPreviewModal } from './ScriptPreviewModal';

interface PortMappingConfigBarProps {
  overview: ROSOverview | null;
  loading: boolean;
  /** 传空字符串读取默认 config。 */
  onLoad: (path: string) => void;
  onSaveTo: (path: string) => void;
}

const secondaryBtnCls =
  'inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs text-slate-200 hover:bg-slate-700 disabled:opacity-40';

export const PortMappingConfigBar: React.FC<PortMappingConfigBarProps> = ({
  overview,
  loading,
  onLoad,
  onSaveTo,
}) => {
  const loadedPath = overview?.config_path ?? '';
  const [open, setOpen] = useState(false);
  const [path, setPath] = useState(loadedPath);
  const [showRaw, setShowRaw] = useState(false);

  useEffect(() => setPath(loadedPath), [loadedPath]);

  const target = path.trim();
  const isDefault = loadedPath === overview?.default_config_path;

  return (
    <div className="space-y-3 px-4 py-3">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <FolderOpen className="h-4 w-4 shrink-0 text-sky-400" />
        <span className="font-medium text-slate-200">配置文件</span>
        <code className="min-w-0 break-all text-slate-400" title={loadedPath}>
          {overview?.display_path || '读取中...'}
        </code>
        {overview?.parse_error ? (
          <StatusBadge tone="error">解析失败</StatusBadge>
        ) : (
          overview && !overview.config_exists && <StatusBadge tone="warn">文件还不存在，保存时新建</StatusBadge>
        )}
        <div className="flex gap-2 sm:ml-auto">
          {overview?.raw_config && (
            <button type="button" onClick={() => setShowRaw(true)} className={secondaryBtnCls}>
              <FileText className="h-3.5 w-3.5" />
              查看原文
            </button>
          )}
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setOpen((v) => !v)}
            className={secondaryBtnCls}
          >
            换个文件
            <ChevronDown className={`h-3.5 w-3.5 transition-transform ${open ? 'rotate-180' : ''}`} />
          </button>
        </div>
      </div>

      {overview?.parse_error && (
        <p role="alert" className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
          {overview.parse_error}
        </p>
      )}

      {open && (
        <form
          className="flex flex-wrap gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (target) onLoad(target);
          }}
        >
          <input
            value={path}
            onChange={(e) => setPath(e.target.value)}
            aria-label="配置文件路径"
            placeholder="例如 ~/router/config"
            className="min-w-60 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
          />
          <button type="submit" disabled={loading || !target} className={secondaryBtnCls}>
            {loading ? '读取中...' : target === loadedPath ? '重新读取' : '读取'}
          </button>
          {target && target !== loadedPath && (
            <button
              type="button"
              disabled={loading}
              onClick={() => onSaveTo(target)}
              className={secondaryBtnCls}
              title="把当前条目保存到这个文件，保存前会先预览差异"
            >
              <Save className="h-3.5 w-3.5" />
              另存到这里
            </button>
          )}
          {!isDefault && (
            <button type="button" disabled={loading} onClick={() => onLoad('')} className={secondaryBtnCls}>
              用回默认文件
            </button>
          )}
        </form>
      )}

      {showRaw && overview && (
        <ScriptPreviewModal
          title={overview.display_path}
          content={overview.raw_config}
          onClose={() => setShowRaw(false)}
        />
      )}
    </div>
  );
};
