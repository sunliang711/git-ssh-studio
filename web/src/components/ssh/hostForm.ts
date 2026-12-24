import type { HostEntry, HostOption, SSHHostPayload } from '../../types/api';
import type { ComboOption } from '../ComboInput';
import { hostAddress, isConcrete, isConcreteAlias, type WritableTarget } from './hostModel';

export interface HostForm {
  /** 正在编辑的主机；新增时为空。 */
  original?: HostEntry;
  targetFile: string;
  names: string;
  group: string;
  hostName: string;
  user: string;
  port: string;
  proxyJump: string;
  forwardAgent: string;
  identityFiles: string[];
  extras: HostOption[];
}

const FIELD_BY_KEY: Record<string, 'hostName' | 'user' | 'port' | 'proxyJump' | 'forwardAgent'> = {
  hostname: 'hostName',
  user: 'user',
  port: 'port',
  proxyjump: 'proxyJump',
  forwardagent: 'forwardAgent',
};

export const newHostForm = (targetFile: string): HostForm => ({
  targetFile,
  names: '',
  group: '',
  hostName: '',
  user: 'root',
  port: '',
  proxyJump: '',
  forwardAgent: '',
  identityFiles: [],
  extras: [],
});

export function editHostForm(h: HostEntry): HostForm {
  const form: HostForm = {
    ...newHostForm(h.file),
    original: h,
    names: h.aliases.join(' '),
    group: h.group || '',
    user: '',
  };
  for (const opt of h.options) {
    const key = opt.key.toLowerCase();
    const field = FIELD_BY_KEY[key];
    if (key === 'identityfile') form.identityFiles.push(opt.value);
    else if (field && !form[field]) form[field] = opt.value;
    else form.extras.push(opt);
  }
  return form;
}

/** 以已有主机为模板新增一台，名字留空。 */
export const copyHostForm = (h: HostEntry, fallbackTarget: string): HostForm => ({
  ...editHostForm(h),
  original: undefined,
  names: '',
  targetFile: h.read_only ? fallbackTarget : h.file,
});

const splitNames = (names: string) => names.trim().split(/\s+/).filter(Boolean);

export function toHostPayload(form: HostForm): SSHHostPayload {
  const options: HostOption[] = [
    { key: 'HostName', value: form.hostName },
    { key: 'User', value: form.user },
    { key: 'Port', value: form.port },
    { key: 'ProxyJump', value: form.proxyJump },
    { key: 'ForwardAgent', value: form.forwardAgent },
    ...form.identityFiles.map((value) => ({ key: 'IdentityFile', value })),
    ...form.extras,
  ]
    .map((o) => ({ key: o.key.trim(), value: o.value.trim() }))
    .filter((o) => o.key && o.value);
  return {
    original_alias: form.original?.primary_alias,
    original_file: form.original?.file,
    original_index: form.original?.index,
    target_file: form.targetFile,
    aliases: splitNames(form.names),
    group: form.group.trim(),
    options,
  };
}

/** 阻止保存的问题；没有问题时返回 null。 */
export function hostFormIssue(form: HostForm, hosts: HostEntry[]): string | null {
  const names = splitNames(form.names);
  if (names.length === 0) return '请填写名字';
  const { original } = form;
  if (original?.kind !== 'match') {
    const keptHere = original?.file === form.targetFile ? original.aliases : [];
    const taken = names.find(
      (name) =>
        !keptHere.includes(name) &&
        hosts.some((h) => h.kind === 'host' && h.file === form.targetFile && h.aliases.includes(name)),
    );
    if (taken) return `这个文件里已经有叫 ${taken} 的主机`;
  }
  const port = form.port.trim();
  if (port && !(/^\d+$/.test(port) && Number(port) >= 1 && Number(port) <= 65535)) return '端口应该是 1 到 65535 的数字';
  const half = form.extras.find((o) => Boolean(o.key.trim()) !== Boolean(o.value.trim()));
  if (half) return '其他参数的名称和值都要填';
  if (form.extras.some((o) => /\s/.test(o.key.trim()))) return '其他参数的名称里不能有空格';
  return null;
}

function jumpHopHost(hop: string): string {
  const rest = hop.slice(hop.lastIndexOf('@') + 1);
  if (rest.startsWith('[')) return rest.slice(1, rest.indexOf(']') > 0 ? rest.indexOf(']') : undefined);
  return rest.split(':').length === 2 ? rest.split(':')[0] : rest;
}

/** 不阻止保存，但很可能连不上的跳板设置。 */
export function jumpWarnings(form: HostForm, hosts: HostEntry[], targets: WritableTarget[]): string[] {
  const hops = form.proxyJump
    .split(',')
    .map((s) => jumpHopHost(s.trim()))
    .filter((s) => s && s.toLowerCase() !== 'none');
  const names = splitNames(form.names);
  const shared = targets.find((t) => t.path === form.targetFile)?.layer === 'shared';
  const definedIn = (alias: string, layer: string) =>
    hosts.some((h) => h.kind === 'host' && h.layer === layer && h.aliases.includes(alias));
  return [
    ...hops.filter((hop) => names.includes(hop)).map((hop) => `${hop} 不能用自己当跳板`),
    ...hops
      .filter((hop) => shared && definedIn(hop, 'local') && !definedIn(hop, 'shared'))
      .map((hop) => `跳板 ${hop} 只在这台电脑上有，别的电脑同步后会连不上`),
  ];
}

export function jumpOptions(form: HostForm, hosts: HostEntry[]): ComboOption[] {
  const names = splitNames(form.names);
  const options = hosts
    .filter((h) => isConcrete(h) && !h.aliases.some((a) => names.includes(a)))
    .map((h) => ({ value: h.primary_alias, description: hostAddress(h) }));
  return [
    ...options.filter((o, i) => options.findIndex((x) => x.value === o.value) === i),
    { value: 'none', description: '不走跳板，即使公共规则里设置了' },
  ];
}

const FLAGS_WITH_VALUE = 'BbcDEeFIiJLlmOoPpQRSWw';

/** 识别粘贴的 “ssh -p 2222 root@1.2.3.4” 或 “root@1.2.3.4:2222”，认不出时返回 null。 */
export function parsePastedTarget(text: string): Partial<HostForm> | null {
  const tokens = text.trim().split(/\s+/);
  const patch: Partial<HostForm> = {};
  let dest = '';
  if (tokens[0] === 'ssh' && tokens.length > 1) {
    const keys: string[] = [];
    for (let i = 1; i < tokens.length && !dest; i++) {
      const token = tokens[i];
      if (!token.startsWith('-')) {
        dest = token;
        continue;
      }
      if (!FLAGS_WITH_VALUE.includes(token[1])) continue;
      const value = token.length > 2 ? token.slice(2) : (tokens[++i] ?? '');
      if (token[1] === 'p') patch.port = value;
      if (token[1] === 'l') patch.user = value;
      if (token[1] === 'J') patch.proxyJump = value;
      if (token[1] === 'i') keys.push(value);
    }
    if (keys.length > 0) patch.identityFiles = keys;
  } else if (tokens.length === 1 && /^([^\s@]+@)?[\w.-]+(:\d+)?$/.test(tokens[0]) && /[@:]/.test(tokens[0])) {
    dest = tokens[0];
  }
  if (!dest) return null;
  const at = dest.lastIndexOf('@');
  if (at > 0) patch.user = dest.slice(0, at);
  const host = dest.slice(at + 1);
  const port = /^([^:]+):(\d+)$/.exec(host);
  patch.hostName = port ? port[1] : host;
  if (port) patch.port = port[2];
  return patch;
}

export const suggestName = (hostName: string) =>
  /^[\d.]+$/.test(hostName) || !isConcreteAlias(hostName) ? '' : hostName.split('.')[0];
