import type { GitConfigEntry, GitConfigFileSnapshot, GitOverview } from '../../types/api';
import { collapseHome } from '../collapseHome';
import type { GitDrafts, StackItem } from './draftTypes';
import { includeModel, type DirRow } from './listModels';
import { describeCondition, parseRules, type RuleRow } from './rulesModel';

/** 一个可以编辑的配置文件：默认配置、按条件加载的身份文件，或公共配置文件。 */
export interface GitTarget {
  path: string;
  displayPath: string;
  title: string;
  isGlobal: boolean;
  /** 有哪些条件会加载它；公共配置文件和默认配置为空。 */
  rules: RuleRow[];
  /** 本次新增、还没有保存过的文件。 */
  isNew: boolean;
  entries: GitConfigEntry[];
  /** 只有 Git 档案里的一层才有：显示用的层名。 */
  layerLabel?: string;
}

export const homeOf = (git: GitOverview) => git.global_config.path.replace(/\/[^/]*$/, '');

/** 与后端一致：~ 展开为主目录，相对路径以 ~/.gitconfig 所在目录为准。 */
export function resolvePath(raw: string, home: string): string {
  const path = raw.trim().replace(/^~(?=\/|$)/, home);
  const parts: string[] = [];
  for (const part of (path.startsWith('/') ? path : `${home}/${path}`).split('/')) {
    if (part === '..') parts.pop();
    else if (part && part !== '.') parts.push(part);
  }
  return `/${parts.join('/')}`;
}

export const currentRules = (git: GitOverview, drafts: GitDrafts): RuleRow[] =>
  drafts.rules?.rows ?? parseRules(git.include_if_rules, git.global_config.path);

export const currentIncludes = (git: GitOverview, drafts: GitDrafts): DirRow[] =>
  drafts.includes?.rows ?? includeModel.parse(git.global_config.entries);

export function parseStack(git: GitOverview): StackItem[] {
  const before = git.include_rules
    .filter((r) => !r.after_main)
    .map((r, i) => ({ id: `inc-b-${i}-${r.path}`, path: r.path, rawPath: r.raw_path, isMain: false }));
  const main: StackItem = {
    id: 'main',
    path: git.global_config.path,
    rawPath: git.global_config.display_path,
    isMain: true,
  };
  const after = git.include_rules
    .filter((r) => r.after_main)
    .map((r, i) => ({ id: `inc-a-${i}-${r.path}`, path: r.path, rawPath: r.raw_path, isMain: false }));
  return [...before, main, ...after];
}

export const currentStack = (git: GitOverview, drafts: GitDrafts): StackItem[] =>
  drafts.stackOrder?.rows ?? parseStack(git);

export function buildTargets(
  git: GitOverview,
  drafts: GitDrafts,
  useStackOrder = false,
  extraSnapshots?: Record<string, GitConfigFileSnapshot>,
): GitTarget[] {
  const home = homeOf(git);
  const snapshots = new Map<string, GitConfigFileSnapshot>();
  if (extraSnapshots) {
    for (const [k, snap] of Object.entries(extraSnapshots)) snapshots.set(k, snap);
  }
  for (const r of [...git.include_rules, ...git.include_if_rules]) snapshots.set(r.path, r.config);

  const targets = new Map<string, GitTarget>();
  const add = (rawPath: string, title: string, rule?: RuleRow) => {
    if (!rawPath.trim()) return;
    const path = resolvePath(rawPath, home);
    const existing = targets.get(path);
    if (existing) {
      if (rule) existing.rules.push(rule);
      return;
    }
    const snapshot = snapshots.get(path);
    targets.set(path, {
      path,
      displayPath: collapseHome(path, home),
      title,
      isGlobal: false,
      rules: rule ? [rule] : [],
      isNew: !snapshot || !snapshot.exists,
      entries: snapshot?.entries ?? [],
    });
  };

  const addMain = () => {
    targets.set(git.global_config.path, {
      path: git.global_config.path,
      displayPath: git.global_config.display_path,
      title: '主配置（~/.gitconfig）',
      isGlobal: true,
      rules: [],
      isNew: false,
      entries: git.global_config.entries,
    });
  };

  if (useStackOrder || drafts.stackOrder) {
    for (const item of currentStack(git, drafts)) {
      if (item.isMain) {
        addMain();
      } else {
        const baseName = item.rawPath.split('/').filter(Boolean).pop() || '配置文件';
        add(item.rawPath, baseName);
      }
    }
    if (!targets.has(git.global_config.path)) addMain();
  } else {
    targets.set(git.global_config.path, {
      path: git.global_config.path,
      displayPath: git.global_config.display_path,
      title: '默认（所有仓库）',
      isGlobal: true,
      rules: [],
      isNew: false,
      entries: git.global_config.entries,
    });
    for (const inc of currentIncludes(git, drafts)) add(inc.path, '公共配置文件');
  }

  for (const rule of currentRules(git, drafts)) add(rule.path, describeCondition(rule.condition), rule);
  return Array.from(targets.values());
}
