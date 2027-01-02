import type { GitConfigEntry, GitConfigOp, GitProfileLayer, GitProfileState } from '../../types/api';
import { findField, GIT_MODULES } from '../git/catalog';
import type { ComboOption } from '../ComboInput';

/** 档案里的设置用这个路径引用附属文件，在每台机器上都相同。 */
export const FILE_REF_PREFIX = '~/.config/gsctl/git/files/';

/** 同一个键的全部值；大多数设置只有一个值。 */
export interface ProfileSetting {
  id: string;
  section: string;
  subsection?: string;
  key: string;
  values: string[];
}

export const layerLabel = (machine: string) => machine || '公共层';

/** 与后端一致：段和键不分大小写，中间的子段区分大小写。 */
export function settingId(e: { section: string; subsection?: string; key: string }): string {
  const sub = e.subsection ? `${e.subsection}.` : '';
  return `${e.section.toLowerCase()}.${sub}${e.key.toLowerCase()}`;
}

export function groupSettings(entries: GitConfigEntry[]): ProfileSetting[] {
  const map = new Map<string, ProfileSetting>();
  for (const e of entries) {
    const id = settingId(e);
    const hit = map.get(id);
    if (hit) hit.values.push(e.value);
    else map.set(id, { id, section: e.section, subsection: e.subsection, key: e.key, values: [e.value] });
  }
  return Array.from(map.values());
}

/** 给设置起一个看得懂的名字；没有收录的返回空字符串，页面只显示配置名。 */
export function settingLabel(id: string): string {
  const field = findField(id)?.field;
  if (field) return field.label;
  if (id.startsWith('alias.')) return `别名 git ${id.slice('alias.'.length)}`;
  if (id.startsWith('includeif.')) return '按条件切换身份';
  if (id.startsWith('url.')) return '地址替换';
  if (id === 'credential.helper') return '凭据保存方式';
  return '';
}

export const fieldOptions: ComboOption[] = GIT_MODULES.flatMap((m) => m.fields || []).map((f) => ({
  value: `${f.section}.${f.key}`,
  description: f.label,
}));

/** 把 section.sub.key 拆开；子段里可以有点，例如 url.https://github.com/.insteadOf。 */
export function parseSettingName(name: string): { section: string; subsection?: string; key: string } | null {
  const text = name.trim();
  const first = text.indexOf('.');
  const last = text.lastIndexOf('.');
  if (first <= 0 || last === text.length - 1) return null;
  const section = text.slice(0, first);
  const key = text.slice(last + 1);
  if (!/^[A-Za-z0-9-]+$/.test(section) || !/^[A-Za-z][A-Za-z0-9-]*$/.test(key)) return null;
  return last > first ? { section, subsection: text.slice(first + 1, last), key } : { section, key };
}

export function saveOp(s: ProfileSetting, values: string[]): GitConfigOp {
  const { section, subsection, key } = s;
  return s.values.length === 1 && values.length === 1
    ? { action: 'set', section, subsection, key, value: values[0] }
    : { action: 'replace_all', section, subsection, key, values };
}

export function findLayer(state: GitProfileState, machine: string): GitProfileLayer {
  return state.machines.find((m) => m.machine === machine) ?? state.common;
}
