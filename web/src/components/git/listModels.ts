import type { GitConfigEntry, GitConfigOp, GitOverview } from '../../types/api';
import type { ListDraft } from './draftTypes';

interface Row {
  id: string;
}

export interface AliasRow extends Row {
  name: string;
  command: string;
}

export interface UrlRow extends Row {
  mode: 'insteadOf' | 'pushInsteadOf';
  targetBase: string;
  matchPrefix: string;
}

export interface HostRuleRow extends Row {
  scheme: 'http' | 'https';
  hostUrl: string;
  proxy: string;
  sslVerify: string; // '' | 'true' | 'false'
}

export interface CredentialRow extends Row {
  /** 空表示对所有网站生效 */
  host: string;
  helper: string;
}

export interface DirRow extends Row {
  path: string;
}

export interface CustomRow extends Row {
  section: string;
  subsection: string;
  key: string;
  value: string;
}

export interface SignerRow extends Row {
  principal: string;
  key_type: string;
  public_key: string;
  comment: string;
}

/** 一种列表类设置：如何从配置读出、如何算出要写入的操作、有什么填写问题。 */
export interface ListModel<T extends Row> {
  parse: (entries: GitConfigEntry[]) => T[];
  ops: (base: T[], rows: T[]) => GitConfigOp[];
  issue: (rows: T[]) => string | null;
}

let rowSeq = 0;
export const newRowId = () => `new-${(rowSeq += 1)}`;

export function sameRows<T extends Row>(a: T[], b: T[]): boolean {
  const strip = (rows: T[]) => JSON.stringify(rows.map((r) => ({ ...r, id: '' })));
  return strip(a) === strip(b);
}

/** 改回原样时返回 undefined，这样就不再算作未保存。 */
export function nextListDraft<T extends Row>(
  draft: ListDraft<T> | undefined,
  saved: T[],
  rows: T[],
): ListDraft<T> | undefined {
  const base = draft?.base ?? saved;
  return sameRows(base, rows) ? undefined : { base, rows };
}

const sameValues = (a: string[] | undefined, b: string[]) =>
  Boolean(a) && a!.length === b.length && a!.every((v, i) => v === b[i]);

const isKey = (e: GitConfigEntry, section: string, key: string) =>
  e.section.toLowerCase() === section && e.key.toLowerCase() === key;

interface ValueGroup {
  section: string;
  subsection?: string;
  key: string;
  values: string[];
}

/** 同一个 key 可以有多个值的设置，按组比较并整组替换。 */
function groupOps(prev: Map<string, ValueGroup>, next: Map<string, ValueGroup>): GitConfigOp[] {
  const ops: GitConfigOp[] = [];
  const replace = ({ section, subsection, key }: ValueGroup, values: string[]) =>
    ops.push({ action: 'replace_all', section, subsection, key, values });
  for (const [id, group] of prev) if (!next.has(id)) replace(group, []);
  for (const [id, group] of next) {
    if (!sameValues(prev.get(id)?.values, group.values)) replace(group, group.values);
  }
  return ops;
}

function addToGroup(map: Map<string, ValueGroup>, id: string, group: Omit<ValueGroup, 'values'>, value: string) {
  const cur = map.get(id) || { ...group, values: [] };
  cur.values.push(value);
  map.set(id, cur);
}

export const aliasModel: ListModel<AliasRow> = {
  parse: (entries) =>
    entries
      .filter((e) => !e.subsection && e.section.toLowerCase() === 'alias')
      .map((e, i) => ({ id: `${e.key}-${i}`, name: e.key, command: e.value })),
  ops: (base, rows) => {
    const index = (list: AliasRow[]) =>
      new Map(
        list
          .filter((r) => r.name.trim() && r.command.trim())
          .map((r) => [r.name.trim().toLowerCase(), { name: r.name.trim(), command: r.command.trim() }]),
      );
    const prev = index(base);
    const next = index(rows);
    const ops: GitConfigOp[] = [];
    for (const [id, a] of prev) if (!next.has(id)) ops.push({ action: 'delete', section: 'alias', key: a.name });
    for (const [id, a] of next) {
      if (prev.get(id)?.command !== a.command) {
        ops.push({ action: 'set', section: 'alias', key: a.name, value: a.command });
      }
    }
    return ops;
  },
  issue: (rows) => {
    const seen = new Set<string>();
    for (const r of rows) {
      const name = r.name.trim();
      if (!name !== !r.command.trim()) return '有一条别名没填完整';
      if (!name) continue;
      if (!/^[A-Za-z0-9][A-Za-z0-9-]*$/.test(name)) return `别名「${name}」只能用字母、数字和 -`;
      if (seen.has(name.toLowerCase())) return `别名「${name}」重复了`;
      seen.add(name.toLowerCase());
    }
    return null;
  },
};

export const urlModel: ListModel<UrlRow> = {
  parse: (entries) =>
    entries
      .filter((e) => e.subsection && (isKey(e, 'url', 'insteadof') || isKey(e, 'url', 'pushinsteadof')))
      .map((e, i) => ({
        id: `${e.subsection}-${i}`,
        mode: e.key.toLowerCase() === 'pushinsteadof' ? 'pushInsteadOf' : 'insteadOf',
        targetBase: e.subsection!,
        matchPrefix: e.value,
      })),
  ops: (base, rows) => {
    const group = (list: UrlRow[]) => {
      const map = new Map<string, ValueGroup>();
      for (const r of list) {
        const target = r.targetBase.trim();
        const prefix = r.matchPrefix.trim();
        const id = `${target}::${r.mode}`;
        if (!target || !prefix || map.get(id)?.values.includes(prefix)) continue;
        addToGroup(map, id, { section: 'url', subsection: target, key: r.mode }, prefix);
      }
      return map;
    };
    return groupOps(group(base), group(rows));
  },
  issue: (rows) =>
    rows.some((r) => !r.targetBase.trim() !== !r.matchPrefix.trim()) ? '有一条地址替换没填完整' : null,
};

export const hostRuleModel: ListModel<HostRuleRow> = {
  parse: (entries) => {
    const grouped = new Map<string, HostRuleRow>();
    for (const e of entries) {
      const scheme = e.section.toLowerCase();
      const key = e.key.toLowerCase();
      if (!e.subsection || (scheme !== 'http' && scheme !== 'https')) continue;
      if (key !== 'proxy' && key !== 'sslverify') continue;
      const id = `${scheme}::${e.subsection}`;
      const row = grouped.get(id) || { id, scheme, hostUrl: e.subsection, proxy: '', sslVerify: '' };
      if (key === 'proxy') row.proxy = e.value;
      else row.sslVerify = e.value;
      grouped.set(id, row);
    }
    return Array.from(grouped.values());
  },
  ops: (base, rows) => {
    const index = (list: HostRuleRow[]) =>
      new Map(list.filter((r) => r.hostUrl.trim()).map((r) => [`${r.scheme}::${r.hostUrl.trim()}`, r]));
    const prev = index(base);
    const next = index(rows);
    const ops: GitConfigOp[] = [];
    for (const id of new Set([...prev.keys(), ...next.keys()])) {
      const before = prev.get(id);
      const after = next.get(id);
      const { scheme, hostUrl } = (after || before)!;
      const compare = (key: string, a = '', b = '') => {
        if (a === b.trim()) return;
        ops.push({
          action: b.trim() ? 'set' : 'delete',
          section: scheme,
          subsection: hostUrl.trim(),
          key,
          value: b.trim(),
        });
      };
      compare('proxy', before?.proxy, after?.proxy);
      compare('sslVerify', before?.sslVerify, after?.sslVerify);
    }
    return ops;
  },
  issue: (rows) => {
    const seen = new Set<string>();
    for (const r of rows) {
      const host = r.hostUrl.trim();
      if (!host) {
        if (r.proxy.trim() || r.sslVerify) return '有一条按网站设置的代理没填网站地址';
        continue;
      }
      if (seen.has(`${r.scheme}::${host}`)) return `网站「${host}」重复了`;
      seen.add(`${r.scheme}::${host}`);
    }
    return null;
  },
};

export const credentialModel: ListModel<CredentialRow> = {
  parse: (entries) =>
    entries
      .filter((e) => isKey(e, 'credential', 'helper'))
      .map((e, i) => ({ id: `${e.subsection || ''}-${i}`, host: e.subsection || '', helper: e.value })),
  ops: (base, rows) => {
    const group = (list: CredentialRow[]) => {
      const map = new Map<string, ValueGroup>();
      for (const r of list) {
        const host = r.host.trim();
        addToGroup(map, host, { section: 'credential', subsection: host || undefined, key: 'helper' }, r.helper.trim());
      }
      return map;
    };
    return groupOps(group(base), group(rows));
  },
  issue: () => null,
};

export const safeDirModel: ListModel<DirRow> = pathListModel('safe', 'directory');
export const includeModel: ListModel<DirRow> = pathListModel('include', 'path');

function pathListModel(section: string, key: string): ListModel<DirRow> {
  const values = (rows: DirRow[]) => Array.from(new Set(rows.map((r) => r.path.trim()).filter(Boolean)));
  return {
    parse: (entries) =>
      entries
        .filter((e) => !e.subsection && isKey(e, section, key))
        .map((e, i) => ({ id: `${e.value}-${i}`, path: e.value })),
    ops: (base, rows) =>
      sameValues(values(base), values(rows))
        ? []
        : [{ action: 'replace_all', section, key, values: values(rows) }],
    issue: () => null,
  };
}

/** entries 需先用 getCustomEntries 过滤，只留下没有专门界面的配置项。 */
export const customModel: ListModel<CustomRow> = {
  parse: (entries) =>
    entries.map((e, i) => ({
      id: `${e.section}.${e.subsection || ''}.${e.key}-${i}`,
      section: e.section,
      subsection: e.subsection || '',
      key: e.key,
      value: e.value,
    })),
  ops: (base, rows) => {
    const group = (list: CustomRow[]) => {
      const map = new Map<string, ValueGroup>();
      for (const r of list) {
        const section = r.section.trim();
        const subsection = r.subsection.trim();
        const key = r.key.trim();
        if (!section || !key) continue;
        const id = `${section.toLowerCase()}::${subsection}::${key.toLowerCase()}`;
        addToGroup(map, id, { section, subsection: subsection || undefined, key }, r.value);
      }
      return map;
    };
    const prev = group(base);
    // 单个值用 set 原位修改，保留它在文件里的位置和注释。
    return groupOps(prev, group(rows)).map((op) => {
      const before = prev.get(`${op.section.toLowerCase()}::${op.subsection || ''}::${op.key.toLowerCase()}`);
      const values = op.values || [];
      return values.length === 1 && (before?.values.length ?? 0) <= 1
        ? { action: 'set', section: op.section, subsection: op.subsection, key: op.key, value: values[0] }
        : op;
    });
  },
  issue: (rows) =>
    rows.some((r) => (r.section.trim() || r.key.trim() || r.value.trim()) && (!r.section.trim() || !r.key.trim()))
      ? '「其他设置」里有一条没填配置段或名称'
      : null,
};

/* allowed_signers 是独立文件，整份替换，因此只需要解析和检查。 */

export function parseSigners(git: GitOverview): SignerRow[] {
  return git.allowed_signers.map((a, i) => ({
    id: `${a.principal}-${i}`,
    principal: a.principal,
    key_type: a.key_type,
    public_key: a.public_key,
    comment: a.comment || '',
  }));
}

export function signersIssue(rows: SignerRow[]): string | null {
  return rows.some((r) => !r.principal.trim() || !r.key_type.trim() || !r.public_key.trim())
    ? '授权签名者的邮箱、密钥类型和公钥都要填'
    : null;
}

export function toSignerEntries(rows: SignerRow[]) {
  return rows.map((r) => ({
    principal: r.principal.trim(),
    key_type: r.key_type.trim(),
    public_key: r.public_key.trim(),
    comment: r.comment.trim() || undefined,
  }));
}
