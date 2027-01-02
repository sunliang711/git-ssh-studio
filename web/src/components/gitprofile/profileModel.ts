import type { GitProfileLayer, GitProfileState, GitProfileTarget } from '../../types/api';
import { findField } from '../git/catalog';

/** 档案里的设置用这个路径引用附属文件，在每台机器上都相同。 */
export const FILE_REF_PREFIX = '~/.config/opsctl/git/files/';

export const layerLabel = (machine: string) => machine || '公共层';

export const targetLabel = (target: GitProfileTarget) => target.alias || '本机';

export const TARGET_STATUS: Record<GitProfileTarget['status'], { label: string; tone: 'ok' | 'warn' | 'info' }> = {
  current: { label: '已是最新', tone: 'ok' },
  outdated: { label: '待应用', tone: 'warn' },
  never: { label: '还没应用', tone: 'info' },
  unlinked: { label: '没有生效', tone: 'warn' },
};

/** 应用过、但档案后来有改动的机器。第一次应用要核对目标机器原有的设置，不能批量做。 */
export const outdatedMachines = (state: GitProfileState) =>
  state.machines.filter((m) => m.target && (m.target.status === 'outdated' || m.target.status === 'unlinked'));

export const localMachine = (state: GitProfileState) => state.machines.find((m) => m.target?.alias === '');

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

export function findLayer(state: GitProfileState, machine: string): GitProfileLayer {
  return state.machines.find((m) => m.machine === machine) ?? state.common;
}
