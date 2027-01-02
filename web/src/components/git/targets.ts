import type { GitConfigEntry, GitConfigFileSnapshot, GitOverview } from '../../types/api';
import { collapseHome } from '../collapseHome';
import type { GitDrafts } from './draftTypes';
import { describeCondition, parseRules, type RuleRow } from './rulesModel';

/** 一个可以编辑的配置文件：公共层、机器层，或按条件加载的身份文件。 */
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
  /** 公共层和机器层才有：显示用的层名。身份文件没有。 */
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

/** 按加载顺序排列的无条件配置文件，后面的优先。 */
export const stackPaths = (git: GitOverview): string[] => [
  ...git.include_rules.filter((r) => !r.after_main).map((r) => r.path),
  git.global_config.path,
  ...git.include_rules.filter((r) => r.after_main).map((r) => r.path),
];

export function buildTargets(git: GitOverview, drafts: GitDrafts): GitTarget[] {
  const home = homeOf(git);
  const snapshots = new Map<string, GitConfigFileSnapshot>();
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

  for (const path of stackPaths(git)) {
    if (path !== git.global_config.path) {
      add(path, path.split('/').filter(Boolean).pop() || '配置文件');
      continue;
    }
    targets.set(path, {
      path,
      displayPath: git.global_config.display_path,
      title: '默认（所有仓库）',
      isGlobal: true,
      rules: [],
      isNew: false,
      entries: git.global_config.entries,
    });
  }

  for (const rule of currentRules(git, drafts)) add(rule.path, describeCondition(rule.condition), rule);
  return Array.from(targets.values());
}
