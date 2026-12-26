import type { GitIncludeIfRule } from '../../types/api';

/** 一条 includeIf 规则：满足 condition 时额外加载 path。 */
export interface RuleRow {
  id: string;
  /** 已保存规则的原条件；新增的为 null。 */
  original: string | null;
  /** 已保存规则原先写在哪个配置文件里；新增时为 null。 */
  originalSourceFile?: string | null;
  condition: string;
  path: string;
  /** 这条 [includeIf] 规则本身保存在哪个配置文件中（默认 ~/.gitconfig）。 */
  sourceFile?: string;
}

export type ConditionKind = 'dir' | 'remote' | 'branch' | 'raw';

const PREFIXES: Record<Exclude<ConditionKind, 'raw'>, string> = {
  dir: 'gitdir:',
  remote: 'hasconfig:remote.*.url:',
  branch: 'onbranch:',
};

export const parseRules = (rules: GitIncludeIfRule[], defaultSourceFile?: string): RuleRow[] =>
  rules.map((r, i) => ({
    id: `rule-${i}`,
    original: r.condition,
    originalSourceFile: r.source_file || defaultSourceFile,
    condition: r.condition,
    path: r.raw_path,
    sourceFile: r.source_file || defaultSourceFile,
  }));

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

const DOMAIN_TLDS = new Set(['com', 'org', 'net', 'io', 'dev', 'cn', 'app', 'co', 'ai', 'me']);

export function suggestRulePath(kind: ConditionKind, value: string, dirPrefix = '~'): string {
  const base = dirPrefix.replace(/\/$/, '') || '~';
  const slugify = (name?: string) => {
    const clean = (name || '').toLowerCase().replace(/[^a-z0-9_-]+/g, '');
    return clean || 'custom';
  };

  if (kind === 'raw') return `${base}/custom.identity.gitconfig`;

  if (kind === 'dir') {
    const cleaned = value.trim().replace(/[/*]+$/g, '');
    const parts = cleaned.split('/').filter((p) => p && p !== '~' && p !== '.');
    return `${base}/${slugify(parts.at(-1))}.identity.gitconfig`;
  }

  if (kind === 'branch') {
    const cleaned = value.trim().replace(/[*]+/g, '');
    const parts = cleaned.split('/').filter(Boolean);
    return `${base}/${slugify(parts[0])}.identity.gitconfig`;
  }

  // remote URL: 去掉协议、通配符和常见后缀，优先取组织名，其次取域名主体（避免出现 -com）。
  const stripped = value
    .trim()
    .replace(/^[a-z]+:\/\//i, '')
    .replace(/^git@/i, '')
    .replace(/(\/\*\*|\/\*|:\*\*|:\*|\.git)+$/gi, '');
  const segments = stripped.split(/[/:]+/).filter((s) => s && !s.includes('*'));
  if (segments.length >= 2) {
    return `${base}/${slugify(segments.at(-1))}.identity.gitconfig`;
  }
  if (segments.length === 1) {
    const hostParts = segments[0].split('.').filter(Boolean);
    while (hostParts.length > 1 && DOMAIN_TLDS.has(hostParts[hostParts.length - 1].toLowerCase())) {
      hostParts.pop();
    }
    return `${base}/${slugify(hostParts.at(-1))}.identity.gitconfig`;
  }
  return `${base}/custom.identity.gitconfig`;
}

export interface RuleChanges {
  deletes: string[];
  deleteRules: { condition: string; source_file?: string }[];
  upserts: {
    original_condition?: string;
    original_source_file?: string;
    condition: string;
    raw_path: string;
    source_file?: string;
  }[];
}

export function ruleChanges(base: RuleRow[], rows: RuleRow[], sourceAware = false): RuleChanges {
  const remaining = new Set(rows.map((r) => r.id));
  const before = new Map(base.map((r) => [r.id, r]));
  const removedRows = base.filter((r) => !remaining.has(r.id));
  const deletes = new Set(removedRows.map((r) => r.original!));
  const deletedKeys = new Set(
    removedRows.map((r) => `${r.originalSourceFile || ''}::${r.original!}`),
  );

  return {
    deletes: Array.from(deletes),
    deleteRules: removedRows.map((r) => ({
      condition: r.original!,
      source_file: r.originalSourceFile || undefined,
    })),
    upserts: rows
      .filter((r) => {
        const old = before.get(r.id);
        if (!old) return true;
        const key = `${r.originalSourceFile || ''}::${r.original!}`;
        if (sourceAware ? deletedKeys.has(key) : deletes.has(r.original!)) return true;
        return (
          old.condition !== r.condition ||
          old.path !== r.path ||
          (sourceAware && old.sourceFile !== r.sourceFile)
        );
      })
      .map((r) => ({
        original_condition: r.original ?? undefined,
        original_source_file: sourceAware ? r.originalSourceFile || undefined : undefined,
        condition: r.condition.trim(),
        raw_path: r.path.trim(),
        source_file: sourceAware ? r.sourceFile || undefined : undefined,
      })),
  };
}

export function rulesIssue(rows: RuleRow[]): string | null {
  const seen = new Set<string>();
  for (const r of rows) {
    if (!r.condition.trim() || !r.path.trim()) return '有一条身份规则没填完整';
    const key = `${r.sourceFile || ''}::${r.condition}`;
    if (r.original === null && seen.has(key)) return `「${describeCondition(r.condition)}」已经有身份了`;
    seen.add(key);
  }
  return null;
}
