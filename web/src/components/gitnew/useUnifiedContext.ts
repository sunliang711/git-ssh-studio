import { useMemo } from 'react';
import type { GitOverview } from '../../types/api';
import type { PendingChange } from '../git/pending';
import type { GitTarget } from '../git/targets';
import type { GitDraftsController } from '../git/useGitDrafts';
import type { ProfileCardOptions, UnifiedCardContext } from './UnifiedFieldList';
import { getScopeTargets } from './unifiedModel';

interface UnifiedContextOptions {
  git: GitOverview;
  targets: GitTarget[];
  controller: GitDraftsController;
  changes: PendingChange[];
  /** 只看某一个文件；null 表示全部。 */
  filterPath: string | null;
  /** 新设置默认写进哪个文件；找不到时用主配置。 */
  defaultTargetPath: string;
  profile?: ProfileCardOptions;
}

export interface UnifiedView {
  ctx: UnifiedCardContext;
  stackTargets: GitTarget[];
  filteredTarget: GitTarget | null;
  /** 没有筛选时新设置写入的文件。 */
  defaultStackTarget: GitTarget;
}

/** 由所有配置文件和草稿算出各设置卡片共用的上下文。 */
export function useUnifiedContext({
  git,
  targets,
  controller,
  changes,
  filterPath,
  defaultTargetPath,
  profile,
}: UnifiedContextOptions): UnifiedView {
  const { drafts } = controller;
  return useMemo(() => {
    const { stackTargets, scopeTargets, stackIndexMap, filteredTarget } = getScopeTargets(
      git,
      targets,
      drafts,
      filterPath,
    );
    const defaultStackTarget =
      stackTargets.find((t) => t.path === defaultTargetPath) ??
      stackTargets.find((t) => t.isGlobal) ??
      stackTargets[0] ??
      targets[0];
    const allTargets =
      filteredTarget && filteredTarget.rules.length > 0 ? [filteredTarget, ...stackTargets] : stackTargets;
    return {
      ctx: {
        allTargets,
        scopeTargets,
        stackIndexMap,
        defaultTarget: filteredTarget ?? defaultStackTarget,
        drafts,
        controller,
        changes,
        profile,
      },
      stackTargets,
      filteredTarget,
      defaultStackTarget,
    };
  }, [git, targets, drafts, controller, changes, filterPath, defaultTargetPath, profile]);
}
