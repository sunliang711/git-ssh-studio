import type { HostStatus, JobState, Revision, ValueType } from '../../types/remote';

/** 1536 显示为 1.5 KiB。 */
export function formatBytes(n: number): string {
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB'];
  let i = 0;
  // 1023.9 会四舍五入成 1024，直接进到下一个单位。
  while (n >= 1023.5 && i < units.length - 1) {
    n /= 1024;
    i += 1;
  }
  return `${i === 0 || n >= 100 ? Math.round(n) : Number(n.toFixed(1))} ${units[i]}`;
}

export function formatValue(type: ValueType, value: string): string {
  // 数量和是否读不到就是没有，不存在“设置”一说。
  if (value === '') return type === 'int' || type === 'bool' || type === 'bytes' ? '—' : '未设置';
  if (type === 'bool') return value === 'true' ? '是' : value === 'false' ? '否' : value;
  if (type === 'bytes' && /^\d+$/.test(value)) return formatBytes(Number(value));
  return value;
}

export function formatSeconds(s: number): string {
  const days = Math.floor(s / 86400);
  const hours = Math.floor((s % 86400) / 3600);
  const minutes = Math.floor((s % 3600) / 60);
  if (days > 0) return `${days} 天 ${hours} 小时`;
  if (hours > 0) return `${hours} 小时 ${minutes} 分钟`;
  return minutes > 0 ? `${minutes} 分 ${s % 60} 秒` : `${s} 秒`;
}

export const formatRevision = (r: Revision) =>
  r.commit ? `${r.commit}${r.dirty ? '（含未提交的修改）' : ''}` : '不在 Git 仓库中';

const PRIVILEGE: Record<NonNullable<HostStatus['privilege']>, string> = {
  root: 'root 登录',
  sudo: '免密 sudo',
  password: 'sudo 需要密码',
  none: '没有管理员权限',
};

export const privilegeLabel = (h: HostStatus) => (h.privilege ? PRIVILEGE[h.privilege] : '');

const FAILURE: Record<NonNullable<HostStatus['failure']>['kind'], string> = {
  host_key_unknown: '指纹未确认',
  host_key_changed: '指纹变了',
  auth: '拒绝登录',
  unreachable: '连不上',
  unsupported: '不支持',
};

export type Tone = 'ok' | 'warn' | 'error' | 'info';

/** 一台主机当前最值得说的一句话。 */
export function hostState(h: HostStatus): { tone: Tone; label: string } {
  if (h.failure) {
    return { tone: h.failure.kind === 'unsupported' ? 'info' : 'error', label: FAILURE[h.failure.kind] ?? '读取失败' };
  }
  if (!h.probed_at) return { tone: 'info', label: '未读取' };
  const alerts = alertCount(h);
  return alerts > 0 ? { tone: 'warn', label: `${alerts} 条提醒` } : { tone: 'ok', label: '正常' };
}

/** 各个工具的提醒，没读到状态也算一条。 */
export const alertsOf = (h: HostStatus): string[] =>
  Object.values(h.tools).flatMap((t) => (t.error ? [t.error] : t.alerts.map((a) => a.message)));

export const alertCount = (h: HostStatus) => alertsOf(h).length;

export const needsAttention = (h: HostStatus) =>
  alertCount(h) > 0 || (h.failure !== undefined && h.failure.kind !== 'unsupported');

export const JOB_STATE: Record<JobState, { tone: Tone; label: string }> = {
  preparing: { tone: 'info', label: '准备中' },
  running: { tone: 'info', label: '执行中' },
  verifying: { tone: 'info', label: '核对中' },
  succeeded: { tone: 'ok', label: '成功' },
  unverified: { tone: 'warn', label: '结果未确认' },
  failed: { tone: 'error', label: '失败' },
  interrupted: { tone: 'error', label: '中断' },
};

export const isActive = (state: JobState) => state === 'preparing' || state === 'running' || state === 'verifying';
