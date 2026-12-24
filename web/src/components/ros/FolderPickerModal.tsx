import React, { useCallback, useEffect, useState } from 'react';
import { ArrowUp, Check, Folder, FolderPlus, RefreshCw, X } from 'lucide-react';
import { api } from '../../api/client';
import type { FSDirBrowseResult } from '../../types/api';
import { Modal } from '../Modal';

interface FolderPickerModalProps {
  initialPath?: string;
  onSelect: (displayPath: string) => void;
  onClose: () => void;
}

export const FolderPickerModal: React.FC<FolderPickerModalProps> = ({
  initialPath,
  onSelect,
  onClose,
}) => {
  const [data, setData] = useState<FSDirBrowseResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [showHidden, setShowHidden] = useState(false);
  const [creating, setCreating] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [mkdirBusy, setMkdirBusy] = useState(false);

  const loadDir = useCallback(async (targetPath?: string, hidden = showHidden) => {
    setLoading(true);
    setError('');
    try {
      const res = await api.browseDirs(targetPath, hidden);
      setData(res);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [showHidden]);

  useEffect(() => {
    void loadDir(initialPath, false);
  }, [initialPath]);

  const handleToggleHidden = (nextHidden: boolean) => {
    setShowHidden(nextHidden);
    void loadDir(data?.current_dir || initialPath, nextHidden);
  };

  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!data || !newFolderName.trim()) return;
    setMkdirBusy(true);
    setError('');
    try {
      const created = await api.createDir(data.current_dir, newFolderName.trim());
      setNewFolderName('');
      setCreating(false);
      await loadDir(created.path, showHidden);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setMkdirBusy(false);
    }
  };

  return (
    <Modal onClose={onClose} zIndex="z-50">
      <div className="w-full max-w-xl space-y-3 rounded-xl border border-slate-700 bg-slate-900 p-5 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-100">选择配置档案工作目录</h3>
            <p className="mt-0.5 text-xs text-slate-400">
              浏览本机或云盘同步目录（如 Dropbox），选中后可读取或保存其中的 <code className="text-slate-300">ros-profiles.json</code>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
            aria-label="关闭"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Shortcuts */}
        {data && data.shortcuts.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {data.shortcuts.map((s) => {
              const active = data.current_dir === s.path;
              return (
                <button
                  key={s.path}
                  type="button"
                  onClick={() => void loadDir(s.path)}
                  className={`rounded-md border px-2 py-1 text-[11px] transition ${
                    active
                      ? 'border-sky-500/60 bg-sky-500/15 text-sky-200'
                      : 'border-slate-700 bg-slate-950/70 text-slate-300 hover:bg-slate-800'
                  }`}
                >
                  {s.label}
                </button>
              );
            })}
          </div>
        )}

        {/* Current directory bar */}
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-800 bg-slate-950 px-3 py-2 text-xs">
          <button
            type="button"
            disabled={loading || !data?.parent_dir}
            onClick={() => data?.parent_dir && void loadDir(data.parent_dir)}
            className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] text-slate-200 hover:bg-slate-700 disabled:opacity-40"
            title="返回上一级目录"
          >
            <ArrowUp className="h-3 w-3" />
            上级
          </button>
          <code className="min-w-0 flex-1 truncate font-mono text-slate-200" title={data?.current_dir}>
            {data?.display_dir || initialPath || '~'}
          </code>
          {data?.has_profiles_file && (
            <span className="shrink-0 rounded border border-emerald-500/40 bg-emerald-500/15 px-1.5 py-0.5 text-[10px] text-emerald-300">
              已含 ros-profiles.json
            </span>
          )}
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadDir(data?.current_dir || initialPath)}
            className="rounded border border-slate-700 p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-200 disabled:opacity-40"
            title="刷新当前目录"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>

        {/* Toolbar: show hidden + mkdir */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-400">
            <input
              type="checkbox"
              checked={showHidden}
              onChange={(e) => handleToggleHidden(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-950 accent-sky-500"
            />
            显示隐藏目录（如 .local）
          </label>
          <button
            type="button"
            onClick={() => setCreating((v) => !v)}
            className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] text-slate-200 hover:bg-slate-700"
          >
            <FolderPlus className="h-3.5 w-3.5 text-sky-400" />
            在此新建文件夹
          </button>
        </div>

        {creating && (
          <form onSubmit={(e) => void handleCreateFolder(e)} className="flex items-center gap-2">
            <input
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              autoFocus
              placeholder="输入新文件夹名称，例如 ros-setup"
              className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
            />
            <button
              type="submit"
              disabled={mkdirBusy || !newFolderName.trim()}
              className="rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-50"
            >
              {mkdirBusy ? '创建中...' : '创建'}
            </button>
          </form>
        )}

        {error && <p className="text-xs text-rose-400">{error}</p>}

        {/* Directory list */}
        <div className="max-h-64 divide-y divide-slate-800/80 overflow-y-auto rounded-lg border border-slate-800 bg-slate-950/60">
          {!data || data.entries.length === 0 ? (
            <div className="px-3 py-6 text-center text-xs text-slate-500">
              {loading ? '正在读取目录...' : '当前目录下没有子文件夹，可直接选择当前目录或新建文件夹'}
            </div>
          ) : (
            data.entries.map((entry) => (
              <button
                key={entry.path}
                type="button"
                onClick={() => void loadDir(entry.path)}
                className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs hover:bg-slate-800/70"
              >
                <span className="flex min-w-0 items-center gap-2 text-slate-200">
                  <Folder className="h-3.5 w-3.5 shrink-0 text-sky-400" />
                  <span className="truncate font-mono">{entry.name}</span>
                </span>
                {entry.has_profiles_file && (
                  <span className="shrink-0 rounded border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] text-emerald-300">
                    含档案
                  </span>
                )}
              </button>
            ))
          )}
        </div>

        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-700"
          >
            取消
          </button>
          <button
            type="button"
            disabled={!data}
            onClick={() => {
              if (!data) return;
              onSelect(data.display_dir);
              onClose();
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-50"
          >
            <Check className="h-3.5 w-3.5" />
            选择当前目录
          </button>
        </div>
      </div>
    </Modal>
  );
};
