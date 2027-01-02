import React, { useCallback, useEffect, useState } from 'react';
import { ArrowUp, Check, FileText, Folder, FolderPlus, RefreshCw, X } from 'lucide-react';
import { api } from '../../api/client';
import type { FSDirBrowseResult } from '../../types/api';
import { inputClass, SmallButton } from '../controls';
import { Modal } from '../Modal';
import { PrimaryButton, SecondaryButton } from '../ui/primitives';

interface DirBrowserModalProps {
  initialDir: string;
  includeFiles?: boolean;
  onSelect: (dirDisplayPath: string) => void;
  onSelectFile?: (fileDisplayPath: string) => void;
  onClose: () => void;
}

export const DirBrowserModal: React.FC<DirBrowserModalProps> = ({
  initialDir,
  includeFiles = false,
  onSelect,
  onSelectFile,
  onClose,
}) => {
  const [data, setData] = useState<FSDirBrowseResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [showHidden, setShowHidden] = useState(true);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');

  const load = useCallback(async (dir?: string, hidden = showHidden) => {
    setLoading(true);
    setError('');
    try {
      setData(await api.browseDirs(dir, hidden, includeFiles));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [showHidden, includeFiles]);

  useEffect(() => {
    void load(initialDir, true);
  }, [initialDir]);

  const createFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!data || !newName.trim()) return;
    try {
      const created = await api.createDir(data.current_dir, newName.trim());
      setNewName('');
      setCreating(false);
      await load(created.path, showHidden);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const files = data?.files || [];

  return (
    <Modal onClose={onClose} zIndex="z-50">
      <div className="gs-card w-full max-w-lg space-y-3 border border-[var(--gs-border)] p-5 shadow-[var(--gs-shadow-pop)]">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h4 className="text-[14px] font-medium text-[var(--gs-text)]">
              {includeFiles ? '选择文件或所在目录' : '选择目录'}
            </h4>
            {includeFiles && (
              <p className="mt-0.5 text-[11px] text-[var(--gs-text-3)]">
                点击文件夹进入下一级，点击文件直接选用；若要新建，进入目标目录后点底部「使用当前目录」。
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭目录浏览"
            className="rounded-lg p-1 text-[var(--gs-text-3)] hover:bg-[var(--gs-input)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {data?.shortcuts && data.shortcuts.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {data.shortcuts.map((s) => (
              <SmallButton
                key={s.path}
                type="button"
                onClick={() => void load(s.path, showHidden)}
                className={data.current_dir === s.path ? 'border-sky-500/60!' : ''}
              >
                {s.label}
              </SmallButton>
            ))}
          </div>
        )}

        <div className="flex items-center gap-2 rounded-lg bg-[var(--gs-input)] px-3 py-2 text-[12px]">
          <SmallButton
            type="button"
            disabled={loading || !data?.parent_dir}
            onClick={() => data?.parent_dir && void load(data.parent_dir, showHidden)}
          >
            <ArrowUp className="h-3 w-3" />
            上级
          </SmallButton>
          <code className="min-w-0 flex-1 truncate font-mono text-[var(--gs-text)]">
            {data?.display_dir || initialDir}
          </code>
          <button
            type="button"
            onClick={() => void load(data?.current_dir, showHidden)}
            aria-label="刷新目录"
            className="rounded p-1 text-[var(--gs-text-3)] hover:text-[var(--gs-text)]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--gs-text-3)]">
          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={showHidden}
                onChange={(e) => {
                  setShowHidden(e.target.checked);
                  void load(data?.current_dir, e.target.checked);
                }}
              />
              显示隐藏目录
            </label>
          </div>
          <SmallButton type="button" onClick={() => setCreating((v) => !v)}>
            <FolderPlus className="h-3 w-3" />
            新建文件夹
          </SmallButton>
        </div>

        {creating && (
          <form onSubmit={createFolder} className="flex items-center gap-2">
            <input
              autoFocus
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="文件夹名，例如 git"
              className={inputClass}
            />
            <PrimaryButton type="submit" disabled={!newName.trim()}>
              创建
            </PrimaryButton>
          </form>
        )}

        {error && <p className="text-[12px] text-[var(--gs-danger-text)]">{error}</p>}

        <div className="max-h-64 overflow-y-auto rounded-lg border border-[var(--gs-border)] bg-[var(--gs-workspace)] p-1.5">
          {data?.entries.length === 0 && files.length === 0 ? (
            <div className="py-6 text-center text-[12px] text-[var(--gs-text-3)]">此目录下没有内容</div>
          ) : (
            <>
              {data?.entries.map((entry) => (
                <button
                  key={entry.path}
                  type="button"
                  onClick={() => void load(entry.path, showHidden)}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] text-[var(--gs-text)] hover:bg-[var(--gs-input)]"
                >
                  <Folder className="h-3.5 w-3.5 shrink-0 text-sky-400" />
                  <span className="truncate">{entry.name}</span>
                </button>
              ))}
              {includeFiles &&
                onSelectFile &&
                files.map((file) => (
                  <button
                    key={file.path}
                    type="button"
                    onClick={() => onSelectFile(file.display_path || file.path)}
                    className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] text-[var(--gs-text)] hover:bg-sky-500/15"
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <FileText className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                      <span className="truncate font-mono">{file.name}</span>
                    </span>
                    <span className="shrink-0 text-[11px] text-sky-300">选择此文件</span>
                  </button>
                ))}
            </>
          )}
        </div>

        <div className="flex justify-end gap-2">
          <SecondaryButton type="button" onClick={onClose}>
            取消
          </SecondaryButton>
          <PrimaryButton
            type="button"
            disabled={!data}
            onClick={() => data && onSelect(data.display_dir || data.current_dir)}
          >
            <Check className="h-3.5 w-3.5" />
            使用当前目录
          </PrimaryButton>
        </div>
      </div>
    </Modal>
  );
};
