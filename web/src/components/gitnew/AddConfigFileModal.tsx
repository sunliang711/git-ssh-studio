import React, { useCallback, useEffect, useState } from 'react';
import { ArrowUp, Check, Folder, FolderOpen, FolderPlus, RefreshCw, X } from 'lucide-react';
import { api } from '../../api/client';
import type { FSDirBrowseResult } from '../../types/api';
import { inputClass, Labeled, SmallButton } from '../controls';
import { resolvePath } from '../git/targets';
import { Modal } from '../Modal';
import { PrimaryButton, SecondaryButton } from '../ui/primitives';

export type InsertPosition = 'before_main' | 'after_main' | 'end';

interface AddConfigFileModalProps {
  home: string;
  mainPath: string;
  usedPaths: string[];
  onCancel: () => void;
  onAdd: (rawPath: string, position: InsertPosition) => void;
}

const FILENAME_SUGGESTIONS = ['common.gitconfig', 'macos.gitconfig', 'linux.gitconfig', 'work.gitconfig'];

export const AddConfigFileModal: React.FC<AddConfigFileModalProps> = ({
  home,
  mainPath,
  usedPaths,
  onCancel,
  onAdd,
}) => {
  const [rawPath, setRawPath] = useState('~/dotfiles/git/common.gitconfig');
  const [position, setPosition] = useState<InsertPosition>('before_main');
  const [browsing, setBrowsing] = useState(false);

  const trimmed = rawPath.trim();
  const resolved = trimmed ? resolvePath(trimmed, home) : '';
  const isMain = resolved === mainPath;
  const isDuplicate = Boolean(resolved && usedPaths.includes(resolved));
  const isOutsideHome = Boolean(resolved && resolved !== home && !resolved.startsWith(`${home}/`));

  const issue = !trimmed
    ? '请填写或选择配置文件路径'
    : isMain
      ? '不能重复添加主配置文件 ~/.gitconfig'
      : isDuplicate
        ? '这个配置文件已经在列表里了'
        : null;

  const pickDirectory = async () => {
    const startDir = trimmed.includes('/')
      ? trimmed.slice(0, trimmed.lastIndexOf('/')) || home
      : home;
    try {
      const res = await api.pickDir(startDir, '选择存放 Git 配置文件的目录');
      if (res.supported) {
        if (!res.canceled && res.path) {
          const baseName = trimmed.split('/').filter(Boolean).pop() || 'common.gitconfig';
          const dir = res.display_path || res.path;
          setRawPath(`${dir.replace(/\/$/, '')}/${baseName}`);
        }
        return;
      }
    } catch {
      // fallback to built-in browser
    }
    setBrowsing(true);
  };

  const applyFilename = (name: string) => {
    const idx = rawPath.lastIndexOf('/');
    const dir = idx >= 0 ? rawPath.slice(0, idx) : '~';
    setRawPath(`${dir}/${name}`);
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (issue) return;
    onAdd(trimmed, position);
  };

  return (
    <>
      <Modal onClose={onCancel}>
        <form
          onSubmit={submit}
          className="gs-card w-full max-w-lg space-y-4 border border-[var(--gs-border)] p-5 shadow-[var(--gs-shadow-pop)]"
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 className="text-[15px] font-medium text-[var(--gs-text)]">添加或新建 Git 配置文件</h3>
              <p className="mt-1 text-[12px] text-[var(--gs-text-2)]">
                支持本地盘、dotfiles、Dropbox、Syncthing 等任意目录。文件若不存在，保存时会自动创建。
              </p>
            </div>
            <button
              type="button"
              onClick={onCancel}
              aria-label="关闭"
              className="rounded-lg p-1 text-[var(--gs-text-3)] hover:bg-[var(--gs-input)] hover:text-[var(--gs-text)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <Labeled label="配置文件路径">
            <div className="flex items-center gap-2">
              <input
                autoFocus
                aria-label="配置文件路径"
                value={rawPath}
                onChange={(e) => setRawPath(e.target.value)}
                placeholder="~/dotfiles/git/common.gitconfig 或 /Volumes/Disk/git.conf"
                className={`${inputClass} font-mono`}
              />
              <SecondaryButton type="button" onClick={() => void pickDirectory()} className="shrink-0">
                <FolderOpen className="h-3.5 w-3.5" />
                选目录
              </SecondaryButton>
              <SecondaryButton type="button" onClick={() => setBrowsing(true)} className="shrink-0">
                浏览
              </SecondaryButton>
            </div>
          </Labeled>

          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className="text-[var(--gs-text-3)]">常用文件名：</span>
            {FILENAME_SUGGESTIONS.map((name) => (
              <SmallButton
                key={name}
                type="button"
                className="px-2! py-0.5! text-[11px]!"
                onClick={() => applyFilename(name)}
              >
                {name}
              </SmallButton>
            ))}
          </div>

          {resolved && (
            <div className="rounded-[12px] bg-[var(--gs-input)] px-3 py-2 text-[12px]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[var(--gs-text-3)]">实际磁盘路径</span>
                {isOutsideHome && (
                  <span className="rounded-full bg-[var(--gs-warn-bg)] px-2 py-0.5 text-[10px] font-medium text-[var(--gs-warn-text)]">
                    主目录外路径
                  </span>
                )}
              </div>
              <div className="mt-0.5 break-all font-mono text-[var(--gs-text)]">{resolved}</div>
            </div>
          )}

          <div className="space-y-2">
            <div className="text-[12px] font-medium text-[var(--gs-text-2)]">插入到加载顺序的哪个位置？</div>
            <div className="grid gap-2">
              {(
                [
                  {
                    id: 'before_main',
                    title: '放在主配置之前（推荐作为共享底座）',
                    desc: '先加载它，后面的主配置可以覆盖它',
                  },
                  {
                    id: 'after_main',
                    title: '放在主配置之后（覆盖主配置）',
                    desc: '紧跟在主配置之后加载，会覆盖主配置中的同名项',
                  },
                  {
                    id: 'end',
                    title: '放到列表最末尾（最高优先级）',
                    desc: '最后加载，覆盖前面所有无条件配置文件',
                  },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setPosition(opt.id)}
                  className={`rounded-xl border px-3 py-2 text-left transition ${
                    position === opt.id
                      ? 'border-sky-500/60 bg-sky-500/10'
                      : 'border-[var(--gs-border)] bg-[var(--gs-workspace)] hover:border-slate-600'
                  }`}
                >
                  <div className="text-[12px] font-medium text-[var(--gs-text)]">{opt.title}</div>
                  <div className="text-[11px] text-[var(--gs-text-3)]">{opt.desc}</div>
                </button>
              ))}
            </div>
          </div>

          {issue && (
            <p role="alert" className="text-[12px] text-[var(--gs-danger-text)]">
              {issue}
            </p>
          )}

          <div className="flex justify-end gap-2 pt-1">
            <SecondaryButton type="button" onClick={onCancel}>
              取消
            </SecondaryButton>
            <PrimaryButton type="submit" disabled={Boolean(issue)}>
              添加到列表
            </PrimaryButton>
          </div>
        </form>
      </Modal>

      {browsing && (
        <DirBrowserModal
          initialDir={trimmed.includes('/') ? trimmed.slice(0, trimmed.lastIndexOf('/')) : home}
          onClose={() => setBrowsing(false)}
          onSelect={(dirDisplayPath) => {
            const baseName = trimmed.split('/').filter(Boolean).pop() || 'common.gitconfig';
            setRawPath(`${dirDisplayPath.replace(/\/$/, '')}/${baseName}`);
            setBrowsing(false);
          }}
        />
      )}
    </>
  );
};

interface DirBrowserModalProps {
  initialDir: string;
  onSelect: (dirDisplayPath: string) => void;
  onClose: () => void;
}

export const DirBrowserModal: React.FC<DirBrowserModalProps> = ({ initialDir, onSelect, onClose }) => {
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
      setData(await api.browseDirs(dir, hidden));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [showHidden]);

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

  return (
    <Modal onClose={onClose} zIndex="z-50">
      <div className="gs-card w-full max-w-lg space-y-3 border border-[var(--gs-border)] p-5 shadow-[var(--gs-shadow-pop)]">
        <div className="flex items-center justify-between gap-2">
          <h4 className="text-[14px] font-medium text-[var(--gs-text)]">选择目录</h4>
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

        <div className="flex items-center justify-between text-[11px] text-[var(--gs-text-3)]">
          <label className="inline-flex items-center gap-1.5">
            <input
              type="checkbox"
              checked={showHidden}
              onChange={(e) => {
                setShowHidden(e.target.checked);
                void load(data?.current_dir, e.target.checked);
              }}
            />
            显示隐藏目录（如 .dotfiles / .config）
          </label>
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

        <div className="max-h-56 overflow-y-auto rounded-lg border border-[var(--gs-border)] bg-[var(--gs-workspace)] p-1.5">
          {data?.entries.length === 0 ? (
            <div className="py-6 text-center text-[12px] text-[var(--gs-text-3)]">此目录下没有子文件夹</div>
          ) : (
            data?.entries.map((entry) => (
              <button
                key={entry.path}
                type="button"
                onClick={() => void load(entry.path, showHidden)}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] text-[var(--gs-text)] hover:bg-[var(--gs-input)]"
              >
                <Folder className="h-3.5 w-3.5 shrink-0 text-sky-400" />
                <span className="truncate">{entry.name}</span>
              </button>
            ))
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
