import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { GitOverview } from '../../types/api';
import type { FileDraft, GitDrafts, SharedDraft } from './draftTypes';

const EMPTY: GitDrafts = { files: {} };

/** 合并补丁并去掉值为 undefined 的键，这样“没有键”就等于“没有改动”。 */
function mergeDefined<T extends object>(prev: T, patch: Partial<T>): T {
  const next = { ...prev, ...patch };
  for (const key of Object.keys(next) as (keyof T)[]) if (next[key] === undefined) delete next[key];
  return next;
}

/** 去掉已经保存的草稿，保留保存之后又新改的部分。 */
function withoutSaved(prev: GitDrafts, saved: GitDrafts): GitDrafts {
  if (prev === saved) return EMPTY;
  const dropSame = <T extends object>(cur: T, old: T | undefined): T =>
    Object.fromEntries(Object.entries(cur).filter(([key, v]) => v !== old?.[key as keyof T])) as T;
  const files = Object.entries(prev.files)
    .map(([path, file]) => [path, dropSame(file, saved.files[path])] as const)
    .filter(([, file]) => Object.keys(file).length > 0);
  const { files: _files, ...shared } = prev;
  return { ...dropSame<SharedDraft>(shared, saved), files: Object.fromEntries(files) };
}

export interface GitDraftsController {
  drafts: GitDrafts;
  updateFile: (path: string, patch: FileDraft) => void;
  updateShared: (patch: Partial<SharedDraft>) => void;
  discard: () => void;
  /** 保存成功后调用：等新的配置读回来再清掉这批草稿，界面不会闪回旧值。 */
  markSaved: (saved: GitDrafts) => void;
}

/**
 * Git 页所有未保存的改动。放在 App 里，切换页面、切换配置文件、刷新状态都不会丢；
 * 只留在内存中，因为代理地址里可能带有账号密码。
 */
export function useGitDrafts(git: GitOverview | null): GitDraftsController {
  const [drafts, setDrafts] = useState<GitDrafts>(EMPTY);
  const savedRef = useRef<GitDrafts | null>(null);

  const updateFile = useCallback((path: string, patch: FileDraft) => {
    setDrafts((prev) => {
      const file = mergeDefined(prev.files[path] || {}, patch);
      const files = { ...prev.files, [path]: file };
      if (Object.keys(file).length === 0) delete files[path];
      return { ...prev, files };
    });
  }, []);

  const updateShared = useCallback((patch: Partial<SharedDraft>) => {
    setDrafts((prev) => mergeDefined<GitDrafts>(prev, patch));
  }, []);

  const discard = useCallback(() => setDrafts(EMPTY), []);
  const markSaved = useCallback((saved: GitDrafts) => {
    savedRef.current = saved;
  }, []);

  useEffect(() => {
    const saved = savedRef.current;
    if (!saved) return;
    savedRef.current = null;
    setDrafts((prev) => withoutSaved(prev, saved));
  }, [git]);

  const hasDrafts = drafts !== EMPTY && (Object.keys(drafts.files).length > 0 || Object.keys(drafts).length > 1);
  useEffect(() => {
    if (!hasDrafts) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [hasDrafts]);

  return useMemo(
    () => ({ drafts, updateFile, updateShared, discard, markSaved }),
    [drafts, updateFile, updateShared, discard, markSaved],
  );
}
