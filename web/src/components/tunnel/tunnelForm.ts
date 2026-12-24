import type { TunnelInfo, TunnelPayload } from '../../types/api';

export interface TunnelForm {
  /** 正在编辑的隧道；新增时为空。 */
  original?: TunnelInfo;
  mode: 'local' | 'remote';
  name: string;
  sshHost: string;
  sshPort: string;
  target: string;
  listenPort: string;
  listenBind: string;
  jumpHost: string;
  identityFile: string;
}

const LOOPBACK = '127.0.0.1';

export const newTunnelForm = (): TunnelForm => ({
  mode: 'local',
  name: '',
  sshHost: '',
  sshPort: '',
  target: '',
  listenPort: '',
  listenBind: LOOPBACK,
  jumpHost: '',
  identityFile: '',
});

export function splitEndpoint(endpoint: string): { host: string; port: string } {
  const i = endpoint.lastIndexOf(':');
  return i < 0 ? { host: '', port: endpoint } : { host: endpoint.slice(0, i), port: endpoint.slice(i + 1) };
}

export function editTunnelForm(t: TunnelInfo): TunnelForm {
  const listen = splitEndpoint(t.listen);
  return {
    original: t,
    mode: t.mode,
    name: t.name,
    sshHost: t.ssh_dest,
    sshPort: t.ssh_port || '',
    target: t.target,
    listenPort: listen.port,
    listenBind: listen.host || LOOPBACK,
    jumpHost: t.jump_host || '',
    identityFile: t.identity_file || '',
  };
}

export const isLoopback = (bind: string) => bind === LOOPBACK || bind === 'localhost';

export const withLanAccess = (form: TunnelForm, allowed: boolean): TunnelForm => ({
  ...form,
  listenBind: allowed ? '0.0.0.0' : LOOPBACK,
});

/** 只填端口时，服务就在那台机器自己上面。 */
const fullTarget = (target: string) => {
  const { host, port } = splitEndpoint(target.trim());
  return `${host || LOOPBACK}:${port}`;
};

const listenPortOf = (form: TunnelForm) => form.listenPort.trim() || splitEndpoint(form.target.trim()).port;

export const suggestedName = (form: TunnelForm) => {
  const host = form.sshHost.slice(form.sshHost.lastIndexOf('@') + 1);
  const { port } = splitEndpoint(form.target.trim());
  return host && port ? `${host}-${port}`.replace(/[^\w.-]/g, '-') : '';
};

export const tunnelName = (form: TunnelForm) => form.name.trim() || suggestedName(form);

export function toTunnelPayload(form: TunnelForm): TunnelPayload {
  const { original } = form;
  return {
    original_name: original?.name,
    name: tunnelName(form),
    mode: form.mode,
    ssh_dest: form.sshHost.trim(),
    ssh_port: form.sshPort.trim(),
    listen: `${form.listenBind}:${listenPortOf(form)}`,
    target: fullTarget(form.target),
    jump_host: form.jumpHost.trim(),
    identity_file: form.identityFile.trim(),
    strict_host_key_checking: original?.strict_host_key_checking,
    server_alive_interval: Number(original?.server_alive_interval) || undefined,
    server_alive_count_max: Number(original?.server_alive_count_max) || undefined,
    verbose: original?.verbose,
    dry_run: false,
  };
}

const isPort = (value: string) => /^\d+$/.test(value) && Number(value) >= 1 && Number(value) <= 65535;

/** 阻止保存的问题；没有问题时返回 null。 */
export function tunnelFormIssue(form: TunnelForm, tunnels: TunnelInfo[]): string | null {
  const target = splitEndpoint(form.target.trim());
  if (!form.sshHost.trim()) return '请选择 SSH 主机';
  if (!target.port) return '请填写服务的端口';
  if (!isPort(target.port)) return '服务的端口应该是 1 到 65535 的数字，例如 127.0.0.1:5432';
  if (target.host.includes(':')) return '服务地址暂不支持 IPv6';
  if (!isPort(listenPortOf(form))) return '打开用的端口应该是 1 到 65535 的数字';
  if (form.sshPort.trim() && !isPort(form.sshPort.trim())) return 'SSH 端口应该是 1 到 65535 的数字';
  const name = tunnelName(form);
  if (!/^[\w.-]+$/.test(name)) return '名称只能用字母、数字、点、下划线和中划线';
  if (name !== form.original?.name && tunnels.some((t) => t.name === name)) return `已经有叫 ${name} 的隧道`;
  const same = tunnels.find(
    (t) =>
      form.mode === 'local' &&
      t.mode === 'local' &&
      t.status === 'running' &&
      t.name !== form.original?.name &&
      splitEndpoint(t.listen).port === listenPortOf(form),
  );
  return same ? `本机的 ${listenPortOf(form)} 端口已经被隧道 ${same.name} 用了，换一个` : null;
}

/** 填完后用一句话说明这条隧道的效果。 */
export function describeTunnel(form: TunnelForm): string {
  const port = listenPortOf(form);
  if (!form.sshHost.trim() || !isPort(port) || !splitEndpoint(form.target.trim()).port) return '';
  const target = fullTarget(form.target);
  const { host } = splitEndpoint(target);
  const place = (machine: string) => (isLoopback(host) ? `${machine}上的 ${splitEndpoint(target).port} 端口` : `${machine}能访问到的 ${target}`);
  return form.mode === 'local'
    ? `在本机打开 127.0.0.1:${port}，连到的就是 ${form.sshHost} ${place('')}`
    : `在 ${form.sshHost} 上打开 127.0.0.1:${port}，连到的就是${place('本机')}`;
}
