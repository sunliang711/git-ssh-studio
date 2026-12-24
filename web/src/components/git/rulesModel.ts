import type { GitIncludeIfRule } from '../../types/api';

/** 一条 includeIf 规则：满足 condition 时额外加载 path。 */
export interface RuleRow {
  id: string;
  /** 已保存规则的原条件；新增的为 null。 */
  original: string | null;
  condition: string;
  path: string;
}

export type ConditionKind = 'dir' | 'remote' | 'branch' | 'raw';

const PREFIXES: Record<Exclude<ConditionKind, 'raw'>, string> = {
  dir: 'gitdir:',
  remote: 'hasconfig:remote.*.url:',
  branch: 'onbranch:',
};

export const parseRules = (rules: GitIncludeIfRule[]): RuleRow[] =>
  rules.map((r, i) => ({ id: `rule-${i}`, original: r.condition, condition: r.condition, path: r.raw_path }));

export function splitCondition(condition: string): { kind: ConditionKind; value: string } {
  for (const kind of ['dir', 'remote', 'branch'] as const) {
    if (condition.startsWith(PREFIXES[kind])) return { kind, value: condition.slice(PREFIXES[kind].length) };
  }
  return { kind: 'raw', value: condition };
}

export function buildCondition(kind: ConditionKind, rawValue: string): string {
  const value = rawValue.trim();
  if (kind === 'raw' || !value) return value;
  // Git 只有在以 / 结尾时才匹配目录下的所有仓库。
  const needsSlash = kind === 'dir' && !/[/*]$/.test(value) && !value.endsWith('.git');
  return `${PREFIXES[kind]}${value}${needsSlash ? '/' : ''}`;
}

export function describeCondition(condition: string): string {
  const { kind, value } = splitCondition(condition);
  if (kind === 'dir') return `${value} 目录`;
  if (kind === 'remote') return `远程仓库 ${value}`;
  if (kind === 'branch') return `分支 ${value}`;
  return condition;
}

/** `git@host:**` 匹配不到 org/repo 这种两级路径，返回修正后的条件；没有问题时返回 null。 */
export function fixedCondition(condition: string): string | null {
  return condition.startsWith(`${PREFIXES.remote}git@`) && condition.endsWith(':**')
    ? condition.replace(/:\*\*$/, ':*/**')
    : null;
}

export function suggestRulePath(kind: ConditionKind, value: string): string {
  const words = value.split(/[^A-Za-z0-9_-]+/).filter(Boolean);
  const name = kind === 'raw' ? undefined : words[words.length - 1];
  return `~/.gitconfig-${(name || 'custom').toLowerCase()}`;
}

export interface RuleChanges {
  deletes: string[];
  upserts: { original_condition?: string; condition: string; raw_path: string }[];
}

export function ruleChanges(base: RuleRow[], rows: RuleRow[]): RuleChanges {
  const remaining = new Set(rows.map((r) => r.id));
  const before = new Map(base.map((r) => [r.id, r]));
  // 后端按条件删除，条件相同的规则会一起删掉，所以同条件里保留下来的要重新写入。
  const deletes = new Set(base.filter((r) => !remaining.has(r.id)).map((r) => r.original!));
  return {
    deletes: Array.from(deletes),
    upserts: rows
      .filter((r) => {
        const old = before.get(r.id);
        return !old || deletes.has(r.original!) || old.condition !== r.condition || old.path !== r.path;
      })
      .map((r) => ({
        original_condition: r.original ?? undefined,
        condition: r.condition.trim(),
        raw_path: r.path.trim(),
      })),
  };
}

export function rulesIssue(rows: RuleRow[]): string | null {
  const seen = new Set<string>();
  for (const r of rows) {
    if (!r.condition.trim() || !r.path.trim()) return '有一条身份规则没填完整';
    if (r.original === null && seen.has(r.condition)) return `「${describeCondition(r.condition)}」已经有身份了`;
    seen.add(r.condition);
  }
  return null;
}
