import type { HostEntry, SSHOverview } from '../../types/api';
import { collapseHome } from '../collapseHome';
import type { ComboOption } from '../ComboInput';

/** 能直接 ssh 过去的主机；Match 条件和带通配符的名字只是一类主机的公共设置。 */
export const isConcrete = (h: HostEntry) => h.kind === 'host' && isConcreteAlias(h.primary_alias);

export const isConcreteAlias = (alias: string) => Boolean(alias) && !/[*?!]/.test(alias);

/** 同名主机里只有优先的那台能用名字连上，其余的测了也是测到它。 */
export const isTestable = (h: HostEntry) => isConcrete(h) && !h.overridden_by;

/** 用这个名字 ssh 过去时实际连到的主机。 */
export const findHost = (hosts: HostEntry[], alias: string) =>
  hosts.find((h) => h.kind === 'host' && h.aliases.includes(alias));

export const hostKey = (h: HostEntry) => `${h.file}#${h.index}`;

export function hostAddress(h: HostEntry): string {
  const host = h.host_name || (isConcrete(h) ? h.primary_alias : '');
  if (!host) return h.user ? `用户 ${h.user}` : '';
  const port = h.port && h.port !== '22' ? `:${h.port}` : '';
  return `${h.user ? `${h.user}@` : ''}${host}${port}`;
}

/** 供输入框选择的主机，同名的只列一次。 */
export const hostOptions = (hosts: HostEntry[]): ComboOption[] =>
  hosts.filter(isTestable).map((h) => ({ value: h.primary_alias, description: hostAddress(h) }));

export type LayerFilter = 'all' | 'local' | 'shared';

export function matchesQuery(h: HostEntry, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return [h.header, h.host_name, h.user, h.group, h.proxy_jump, h.note].some((v) => v?.toLowerCase().includes(q));
}

export interface HostSection {
  title: string;
  hint?: string;
  hosts: HostEntry[];
}

/** 按分组整理：没分组的在最前，公共规则在最后。 */
export function buildSections(hosts: HostEntry[]): HostSection[] {
  const groups = new Map<string, HostSection>();
  const rules: HostEntry[] = [];
  for (const h of hosts) {
    if (!isConcrete(h)) {
      rules.push(h);
      continue;
    }
    const key = (h.group || '').toLowerCase();
    const section = groups.get(key) ?? { title: h.group || '未分组', hosts: [] };
    section.hosts.push(h);
    groups.set(key, section);
  }
  const ungrouped = groups.get('');
  groups.delete('');
  return [
    ...(ungrouped ? [ungrouped] : []),
    ...groups.values(),
    ...(rules.length > 0 ? [{ title: '公共规则', hint: '对符合条件的多台主机一起生效', hosts: rules }] : []),
  ];
}

/** ~/.ssh/config 按顺序引入的文件，用于显示。 */
export const layerPath = (ssh: SSHOverview, path: string) =>
  collapseHome(path, ssh.wrapper_path.replace(/\/\.ssh\/config$/, ''));

export interface WritableTarget {
  path: string;
  displayPath: string;
  layer: 'local' | 'shared';
}

/** 可以写入主机的文件；OrbStack 的配置由它自己生成，不能改。 */
export function writableTargets(ssh: SSHOverview): WritableTarget[] {
  const targets: WritableTarget[] = [];
  const add = (path: string, layer: 'local' | 'shared') => {
    if (path && !path.endsWith('/.orbstack/ssh/config') && !targets.some((t) => t.path === path)) {
      targets.push({ path, displayPath: layerPath(ssh, path), layer });
    }
  };
  add(ssh.default_local_file, 'local');
  for (const inc of ssh.includes) add(inc.path, inc.layer);
  return targets;
}

/** “移到共享 / 移到本机”的目的文件。 */
export function moveTarget(h: HostEntry, targets: WritableTarget[]): WritableTarget | undefined {
  if (h.read_only || !isConcrete(h)) return undefined;
  return targets.find((t) => t.layer !== h.layer);
}
