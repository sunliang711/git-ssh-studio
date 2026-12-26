import React, { useCallback, useEffect, useState } from 'react';
import { ArrowUp, Check, FileText, Folder, FolderOpen, FolderPlus, RefreshCw, X } from 'lucide-react';
import { api } from '../../api/client';
import type { FSDirBrowseResult, GitConfigFileSnapshot } from '../../types/api';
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
  onAdd: (rawPath: string, position: InsertPosition, snapshot?: GitConfigFileSnapshot) => void;
}

const FILENAME_SUGGESTIONS = ['common.gitconfig', 'macos.gitconfig', 'linux.gitconfig', 'work.gitconfig'];

export const isGitConfigFilename = (name: string) => {
  const lower = name.toLowerCase();
  return lower.endsWith('.gitconfig') || lower.startsWith('.gitconfig');
};

export const isIdentityGitConfig = (name: string) =>
  name.toLowerCase().endsWith('.identity.gitconfig');

export const withGitconfigSuffix = (raw: string) => {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.endsWith('/')) return trimmed;
  return trimmed.toLowerCase().endsWith('.gitconfig') ? trimmed : `${trimmed}.gitconfig`;
};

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
  const [inspecting, setInspecting] = useState(false);
  const [snapshot, setSnapshot] = useState<GitConfigFileSnapshot | null>(null);
  const [inspectError, setInspectError] = useState('');

  const trimmed = rawPath.trim();
  const suffixedRaw = trimmed && !trimmed.endsWith('/') ? withGitconfigSuffix(trimmed) : trimmed;
  const resolved = trimmed ? resolvePath(trimmed, home) : '';
  const isMain = resolved === mainPath;
  const isDuplicate = Boolean(resolved && usedPaths.includes(resolved));
  const isOutsideHome = Boolean(resolved && resolved !== home && !resolved.startsWith(`${home}/`));

  const effectiveRaw = snapshot?.exists ? trimmed : suffixedRaw;
  const effectiveResolved = effectiveRaw ? resolvePath(effectiveRaw, home) : '';
  const effectiveIsMain = effectiveResolved === mainPath;
  const effectiveIsDuplicate = Boolean(effectiveResolved && usedPaths.includes(effectiveResolved));

  const issue = !trimmed || trimmed.endsWith('/')
    ? '请填写或选择配置文件路径'
    : effectiveIsMain
      ? '不能重复添加主配置文件 ~/.gitconfig'
      : effectiveIsDuplicate
        ? '这个配置文件已经在列表里了'
        : inspectError || null;

  useEffect(() => {
    if (!trimmed || trimmed.endsWith('/') || isMain || isDuplicate) {
      setSnapshot(null);
      setInspectError('');
      setInspecting(false);
      return;
    }
    let cancelled = false;
    setInspecting(true);
    setInspectError('');
    const timer = window.setTimeout(async () => {
      try {
        let snap = await api.inspectGitFile(trimmed);
        if (!snap.exists && suffixedRaw !== trimmed) {
          const suffixedSnap = await api.inspectGitFile(suffixedRaw);
          snap = suffixedSnap;
        }
        if (!cancelled) {
          setSnapshot(snap);
          setInspectError('');
        }
      } catch (err) {
        if (!cancelled) {
          setSnapshot(null);
          setInspectError((err as Error).message);
        }
      } finally {
        if (!cancelled) setInspecting(false);
      }
    }, 200);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [trimmed, suffixedRaw, isMain, isDuplicate]);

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

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (issue) return;
    const finalRaw = effectiveRaw;
    const finalResolved = effectiveResolved;
    let snap = snapshot && snapshot.path === finalResolved ? snapshot : undefined;
    if (!snap) {
      try {
        snap = await api.inspectGitFile(finalRaw);
      } catch (err) {
        setInspectError((err as Error).message);
        return;
      }
    }
    onAdd(finalRaw, position, snap);
  };

  return (
    <>
      <Modal onClose={onCancel}>
        <form
          onSubmit={(e) => void submit(e)}
          className="gs-card w-full max-w-lg space-y-4 border border-[var(--gs-border)] p-5 shadow-[var(--gs-shadow-pop)]"
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 className="text-[15px] font-medium text-[var(--gs-text)]">添加或新建 Git 配置文件</h3>
              <p className="mt-1 text-[12px] text-[var(--gs-text-2)]">
                可点「浏览」直接选择 Dropbox / dotfiles / 本地盘里已有的文件，或指定新路径（保存时自动新建）。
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
                placeholder="~/Dropbox/git/common.gitconfig 或 /Volumes/Disk/git.conf"
                className={`${inputClass} font-mono`}
              />
              <SecondaryButton type="button" onClick={() => setBrowsing(true)} className="shrink-0">
                <FolderOpen className="h-3.5 w-3.5" />
                浏览
              </SecondaryButton>
              <SecondaryButton type="button" onClick={() => void pickDirectory()} className="shrink-0">
                选目录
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

          {effectiveResolved && (
            <div className="space-y-1.5 rounded-[12px] bg-[var(--gs-input)] px-3 py-2 text-[12px]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[var(--gs-text-3)]">实际磁盘路径</span>
                <div className="flex items-center gap-1.5">
                  {effectiveRaw !== trimmed && !snapshot?.exists && (
                    <span className="rounded-full bg-[var(--gs-status)] px-2 py-0.5 text-[10px] font-medium text-[var(--gs-text-2)]">
                      自动补全 .gitconfig 后缀
                    </span>
                  )}
                  {isOutsideHome && (
                    <span className="rounded-full bg-[var(--gs-warn-bg)] px-2 py-0.5 text-[10px] font-medium text-[var(--gs-warn-text)]">
                      主目录外路径
                    </span>
                  )}
                </div>
              </div>
              <div className="break-all font-mono text-[var(--gs-text)]">{effectiveResolved}</div>
              {!effectiveIsMain && !effectiveIsDuplicate && (
                <div className="text-[11px]">
                  {inspecting ? (
                    <span className="text-[var(--gs-text-3)]">正在检查磁盘文件…</span>
                  ) : snapshot?.exists ? (
                    <span className="text-[var(--gs-ok-text)]">
                      已找到现有文件（共 {snapshot.entries.length} 项配置）— 将直接加载并引入，不会覆盖原文件
                    </span>
                  ) : !inspectError ? (
                    <span className="text-[var(--gs-text-3)]">磁盘上暂无此文件 — 保存时将自动新建</span>
                  ) : null}
                </div>
              )}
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
            <PrimaryButton type="submit" disabled={Boolean(issue) || inspecting}>
              {snapshot?.exists ? '加载并添加到列表' : '添加到列表'}
            </PrimaryButton>
          </div>
        </form>
      </Modal>

      {browsing && (
        <DirBrowserModal
          initialDir={trimmed.includes('/') ? trimmed.slice(0, trimmed.lastIndexOf('/')) : home}
          includeFiles
          onClose={() => setBrowsing(false)}
          onSelectFile={(fileDisplayPath) => {
            setRawPath(fileDisplayPath);
            setBrowsing(false);
          }}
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
  includeFiles?: boolean;
  fileRole?: 'include' | 'identity' | 'any';
  onSelect: (dirDisplayPath: string) => void;
  onSelectFile?: (fileDisplayPath: string) => void;
  onClose: () => void;
}

export const DirBrowserModal: React.FC<DirBrowserModalProps> = ({
  initialDir,
  includeFiles = false,
  fileRole = 'include',
  onSelect,
  onSelectFile,
  onClose,
}) => {
  const [data, setData] = useState<FSDirBrowseResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [showHidden, setShowHidden] = useState(true);
  const [onlyGitConfig, setOnlyGitConfig] = useState(fileRole !== 'any');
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

  const allFiles = data?.files || [];
  const files = onlyGitConfig
    ? allFiles.filter((f) => {
        if (!isGitConfigFilename(f.name)) return false;
        if (fileRole === 'include' && isIdentityGitConfig(f.name)) return false;
        return true;
      })
    : allFiles;

  return (
    <Modal onClose={onClose} zIndex="z-50">
      <div className="gs-card w-full max-w-lg space-y-3 border border-[var(--gs-border)] p-5 shadow-[var(--gs-shadow-pop)]">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h4 className="text-[14px] font-medium text-[var(--gs-text)]">
              {includeFiles ? '选择现有配置文件或所在目录' : '选择目录'}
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
            {includeFiles && fileRole !== 'any' && (
              <label className="inline-flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={onlyGitConfig}
                  onChange={(e) => setOnlyGitConfig(e.target.checked)}
                />
                {fileRole === 'include'
                  ? '仅显示普通 .gitconfig（隐藏身份文件与其他文件）'
                  : '仅显示 .gitconfig 文件'}
              </label>
            )}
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
                files.map((file) => {
                  const isIdentity = isIdentityGitConfig(file.name);
                  return (
                    <button
                      key={file.path}
                      type="button"
                      onClick={() => onSelectFile(file.display_path || file.path)}
                      className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] text-[var(--gs-text)] hover:bg-sky-500/15"
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <FileText className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                        <span className="truncate font-mono">{file.name}</span>
                        {isIdentity && (
                          <span className="shrink-0 rounded-full bg-[var(--gs-warn-bg)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--gs-warn-text)]">
                            {fileRole === 'include' ? '条件身份文件' : '身份文件'}
                          </span>
                        )}
                      </span>
                      <span className="shrink-0 text-[11px] text-sky-300">选择此文件</span>
                    </button>
                  );
                })}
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
