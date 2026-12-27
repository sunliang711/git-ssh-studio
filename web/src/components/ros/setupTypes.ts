import type {
  ROSExtraServiceConfig,
  ROSNetworkCalc,
  ROSSetupConfig,
  ROSSetupModule,
} from '../../types/api';

export const DEFAULT_EXTRA_SERVICES: ROSExtraServiceConfig[] = [
  { name: 'telnet', enabled: false, port: '23', lan_only: true },
  { name: 'ftp', enabled: false, port: '21', lan_only: true },
  { name: 'api', enabled: false, port: '8728', lan_only: true },
  { name: 'api-ssl', enabled: false, port: '8729', lan_only: true },
  { name: 'reverse-proxy', enabled: false, port: '443', lan_only: true },
];

export const SUBNET_PRESETS = [
  { value: '10.1.0.0/24', label: '10.1.0.0/24', description: '推荐 · 避开常见光猫网段' },
  { value: '10.1.1.0/24', label: '10.1.1.0/24', description: '与 shros 现网一致' },
  { value: '192.168.1.0/24', label: '192.168.1.0/24', description: '注意勿与光猫默认段冲突' },
  { value: '192.168.10.0/24', label: '192.168.10.0/24', description: '常见家庭内网段' },
  { value: '192.168.31.0/24', label: '192.168.31.0/24', description: '常见家庭内网段' },
  { value: '192.168.88.0/24', label: '192.168.88.0/24', description: 'MikroTik 默认网段' },
  { value: '172.16.0.0/24', label: '172.16.0.0/24', description: 'B 类私有网段' },
];

export const defaultSetupConfig: ROSSetupConfig = {
  target_ros_version: '7.25',
  startup_delay_sec: 10,
  self_delete_script: true,
  script_filename: 'setup.rsc',

  subnet: '10.1.0.0/24',
  router_ip: '',
  dhcp_gateway: '',
  dhcp_dns: '',
  dns_server: '223.5.5.5,119.29.29.29',
  dns_cache_size: '10M',
  br_name: 'br-lan',
  pool_name: 'dhcpPool1',
  dhcp_pool_start: '',
  dhcp_pool_end: '',
  lease_time: '1d',
  wan_port: 1,
  wan_eth_name: '',

  enable_time_ntp: true,
  time_zone: 'Asia/Shanghai',
  enable_ntp: true,
  ntp_servers: 'time.apple.com,time.windows.com',

  wan_mode: 'pppoe',
  pppoe_user: '',
  pppoe_password: '',
  pppoe_name: 'pppoe-out1',
  enable_modem_access: false,
  modem_interface_ip: '192.168.1.2/24',

  admin_user: 'userxx1',
  admin_user_password: '',
  disable_default_admin: true,

  enable_services: true,
  ssh_port: '20000',
  www_port: '8000',
  winbox_port: '8291',
  ssh_lan_only: false,
  www_lan_only: true,
  winbox_lan_only: false,
  disable_legacy_svcs: true,
  mac_server_lan_only: true,
  neighbor_discovery_lan_only: true,
  enable_mgmt_brute_force_guard: true,
  mgmt_guard_max_attempts: 4,
  mgmt_guard_window: '1m',
  mgmt_guard_ban_duration: '1h',
  mgmt_whitelist: '',
  enable_mgmt_mode_switch: false,
  mgmt_default_mode: 'whitelist',

  enable_ssh_config: false,
  ssh_strong_crypto: true,
  ssh_public_key: '',
  ssh_key_comment: '',
  ssh_host_key_type: 'rsa',
  ssh_known_hosts_validation: undefined,

  enable_firewall: true,
  enable_ddns: true,
  enable_upnp_drop: true,

  enable_upnp: false,
  upnp_allow_disable_ext: true,
  upnp_whitelist: '',

  enable_log_filter: true,
  log_filter_topics: 'info,!fetch',
  enable_conntrack_tuning: true,
  conntrack_udp_timeout: '10s',

  enable_fasttrack: true,

  enable_ipv6: false,
  ipv6_pool_name: 'v6Pool',
  ipv6_prefix_length: 64,
  ipv6_interface: '',
  ipv6_nd_mtu: 0,
  ipv6_nd_advertise_dns: true,
  ipv6_enable_firewall: true,
  ipv6_drop_non_lan: true,

  enable_email: false,
  email_host: 'smtp.163.com',
  email_port: '',
  email_tls: '',
  email_user: '',
  email_from: '',
  email_password: '',

  enable_backup: false,
  backup_email_to: '',
  backup_prefix: 'ROS-Backup-',
  backup_interval: '3d',
  backup_encrypt: false,
  backup_password: '',
  backup_include_rsc: true,

  enable_cf_ddns: false,
  cf_ddns_zone_id: '',
  cf_ddns_token: '',
  cf_ddns_domain: '',
  cf_ddns_record_v4: true,
  cf_ddns_record_v6: true,
  cf_ddns_email_to: '',
  cf_ddns_title: '[RouterOS]',
  cf_ddns_ttl: 300,
  cf_ddns_proxied: false,
  cf_ddns_v4_interface: '',
  cf_ddns_v6_interface: '',
  cf_ddns_v4_cache_list: 'pub_ip_cf',
  cf_ddns_v6_cache_list: 'pub_ipv6_cf',
  cf_ddns_sync_pub_ip: true,
  cf_ddns_v4_pub_list: 'pub_ip',
  cf_ddns_fast_interval: '2m',
  cf_ddns_sync_interval: '1d',
  cf_ddns_ppp_on_up: true,

  enable_lan_routes: false,
  lan_route_option_name: 'opt121-lan-routes',
  lan_routes: [],
  static_routes: [],
};

export function trimConfigField<K extends keyof ROSSetupConfig>(
  cfg: ROSSetupConfig,
  key: K,
  onChange: (patch: Partial<ROSSetupConfig>) => void,
): void {
  const raw = cfg[key];
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (trimmed !== raw) {
      onChange({ [key]: trimmed } as Partial<ROSSetupConfig>);
    }
  }
}

export function normalizeSetupConfig(incoming?: Partial<ROSSetupConfig> | null): ROSSetupConfig {
  const merged: ROSSetupConfig = {
    ...defaultSetupConfig,
    ...(incoming || {}),
  };
  // Strip deprecated legacy field so old profiles remain clean and diff-free.
  delete (merged as unknown as Record<string, unknown>).lan_list_name;
  if (incoming && incoming.enable_email === undefined) {
    merged.enable_email = Boolean(
      merged.email_user?.trim() && merged.email_password && merged.email_host?.trim(),
    );
  }
  return merged;
}

function canonicalizeValue(val: unknown): unknown {
  if (Array.isArray(val)) {
    return val.map(canonicalizeValue);
  }
  if (val && typeof val === 'object') {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(val as Record<string, unknown>).sort()) {
      const child = (val as Record<string, unknown>)[k];
      if (child !== undefined) {
        out[k] = canonicalizeValue(child);
      }
    }
    return out;
  }
  return val;
}

export function canonicalEqual(a: unknown, b: unknown): boolean {
  return JSON.stringify(canonicalizeValue(a)) === JSON.stringify(canonicalizeValue(b));
}

export function stableConfigSignature(cfg: ROSSetupConfig): string {
  return JSON.stringify(canonicalizeValue(normalizeSetupConfig(cfg)));
}

export function cloneSetupConfig(cfg: ROSSetupConfig): ROSSetupConfig {
  return JSON.parse(JSON.stringify(normalizeSetupConfig(cfg))) as ROSSetupConfig;
}

export function effectiveScriptFilename(cfg: ROSSetupConfig): string {
  const name = (cfg.script_filename || '').trim();
  return name || 'setup.rsc';
}

export function validateScriptFilenameInput(raw?: string): string | null {
  const name = (raw || '').trim();
  if (!name) return null;
  if (name.length > 64) {
    return '脚本文件名长度不能超过 64 个字符';
  }
  if (name.startsWith('.') || name.includes('..') || /[/\\\s"'$]/.test(name)) {
    return '脚本文件名只能是单层文件名，不能包含路径、空格或特殊符号';
  }
  if (!name.endsWith('.rsc') || name === '.rsc') {
    return '脚本文件名必须以 .rsc 结尾且不能为空名称';
  }
  return null;
}

export function effectiveWanEthName(cfg: ROSSetupConfig): string {
  const explicit = (cfg.wan_eth_name || '').trim();
  if (explicit) return explicit;
  const port = cfg.wan_port && cfg.wan_port > 0 ? cfg.wan_port : 1;
  return `ether${port}.wan`;
}

export function effectiveIPv6Interface(cfg: ROSSetupConfig): string {
  const explicit = (cfg.ipv6_interface || '').trim();
  if (explicit) return explicit;
  if (cfg.wan_mode === 'dhcp') return effectiveWanEthName(cfg);
  return (cfg.pppoe_name || 'pppoe-out1').trim();
}

export function uint32ToIPv4(v: number): string {
  return [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255].join('.');
}

export function parseIPv4ToUint32(ip: string): number | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip.trim());
  if (!m) return null;
  const octets = m.slice(1, 5).map(Number);
  if (octets.some((o) => o < 0 || o > 255)) return null;
  return (((octets[0] << 24) | (octets[1] << 16) | (octets[2] << 8) | octets[3]) >>> 0);
}

/** Client-side IPv4 CIDR preview matching backend CalculateNetwork + applyCustomNetworkOverrides. */
export function previewIPv4Network(
  subnet: string,
  routerIP?: string,
  dhcpGateway?: string,
  poolStart?: string,
  poolEnd?: string,
): { calc?: ROSNetworkCalc; error?: string } {
  const raw = subnet.trim();
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\/(\d{1,2})$/.exec(raw);
  if (!match) {
    return { error: '请输入合法的 IPv4 网段，如 10.1.0.0/24' };
  }
  const octets = match.slice(1, 5).map(Number);
  const ones = Number(match[5]);
  if (octets.some((o) => o < 0 || o > 255) || ones < 0 || ones > 32) {
    return { error: 'IP 或掩码超出范围' };
  }
  if (ones >= 31) {
    return { error: '可用主机地址不足，无法划分网关和 DHCP 池' };
  }
  const ipInt =
    (((octets[0] << 24) | (octets[1] << 16) | (octets[2] << 8) | octets[3]) >>> 0);
  const maskInt = ones === 0 ? 0 : ((0xffffffff << (32 - ones)) >>> 0);
  const netInt = (ipInt & maskInt) >>> 0;
  const bcastInt = (netInt | (~maskInt >>> 0)) >>> 0;
  const hostMinInt = (netInt + 1) >>> 0;
  const hostMaxInt = (bcastInt - 1) >>> 0;
  if (hostMinInt + 1 > hostMaxInt) {
    return { error: '可用主机地址不足，无法划分 DHCP 池' };
  }

  let routerInt = hostMinInt;
  if (routerIP?.trim()) {
    const parsed = parseIPv4ToUint32(routerIP);
    if (parsed === null || parsed < hostMinInt || parsed > hostMaxInt) {
      return { error: `路由器管理 IP 须在 ${uint32ToIPv4(hostMinInt)}-${uint32ToIPv4(hostMaxInt)} 内` };
    }
    routerInt = parsed;
  }
  let gwInt = routerInt;
  if (dhcpGateway?.trim()) {
    const parsed = parseIPv4ToUint32(dhcpGateway);
    if (parsed === null || parsed < hostMinInt || parsed > hostMaxInt) {
      return { error: `默认网关须在 ${uint32ToIPv4(hostMinInt)}-${uint32ToIPv4(hostMaxInt)} 内` };
    }
    gwInt = parsed;
  }

  const hostMin = uint32ToIPv4(hostMinInt);
  const hostMax = uint32ToIPv4(hostMaxInt);
  const routerStr = uint32ToIPv4(routerInt);
  const gwStr = uint32ToIPv4(gwInt);

  let autoStart = hostMinInt;
  let autoEnd = hostMaxInt;
  if (routerInt === autoStart) autoStart++;
  else if (routerInt === autoEnd) autoEnd--;
  if (gwInt === autoStart) autoStart++;
  else if (gwInt === autoEnd) autoEnd--;
  let dhcpRange = `${uint32ToIPv4(autoStart)}-${uint32ToIPv4(autoEnd)}`;

  const startRaw = (poolStart || '').trim();
  const endRaw = (poolEnd || '').trim();
  if (startRaw || endRaw) {
    if (!startRaw || !endRaw) {
      return { error: '请同时填写 DHCP 起始 IP 和结束 IP，或都留空使用自动范围' };
    }
    const sInt = parseIPv4ToUint32(startRaw);
    const eInt = parseIPv4ToUint32(endRaw);
    if (sInt === null || eInt === null) {
      return { error: 'DHCP 起始或结束 IP 格式无效' };
    }
    if (sInt < hostMinInt || sInt > hostMaxInt || eInt < hostMinInt || eInt > hostMaxInt) {
      return { error: `DHCP 地址池范围须在 ${hostMin}-${hostMax} 内` };
    }
    if (sInt > eInt) {
      return { error: 'DHCP 起始 IP 不能大于结束 IP' };
    }
    if (sInt <= routerInt && routerInt <= eInt) {
      return { error: `DHCP 地址池不能包含路由器管理 IP (${routerStr})` };
    }
    if (sInt <= gwInt && gwInt <= eInt) {
      return { error: `DHCP 地址池不能包含默认网关 (${gwStr})` };
    }
    dhcpRange = `${startRaw}-${endRaw}`;
  }
  const netStr = uint32ToIPv4(netInt);
  return {
    calc: {
      subnet: raw,
      host_min: hostMin,
      host_max: hostMax,
      netmask_prefix: ones,
      admin_ip: `${routerStr}/${ones}`,
      gateway: gwStr,
      dhcp_network: `${netStr}/${ones}`,
      dhcp_range: dhcpRange,
    },
  };
}

export function derivePortMappingFromSetup(cfg: ROSSetupConfig): {
  subnet: string;
  bridge: string;
  address_list: string;
  gateway: string;
  wan: string;
} {
  const subnet = (cfg.subnet || '').trim();
  const bridge = (cfg.br_name || '').trim() || 'br-lan';
  const address_list = (cfg.cf_ddns_v4_pub_list || '').trim() || 'pub_ip';
  const wan =
    (cfg.wan_mode || 'pppoe') === 'dhcp'
      ? effectiveWanEthName(cfg)
      : (cfg.pppoe_name || '').trim() || 'pppoe-out1';
  const netPreview = subnet ? previewIPv4Network(subnet).calc : undefined;
  const gateway = (cfg.router_ip || '').trim() || netPreview?.host_min || '';
  return { subnet, bridge, address_list, gateway, wan };
}

export interface SnippetModuleMeta {
  id: ROSSetupModule;
  group: 'basic' | 'advanced';
  title: string;
  subtitle: string;
}

export const SNIPPET_MODULES: SnippetModuleMeta[] = [
  { id: 'lan_dhcp', group: 'basic', title: '内网 LAN 与 DHCP', subtitle: '内网地址、地址池范围与 DHCP 服务器' },
  { id: 'wan', group: 'basic', title: '外网接入 (WAN)', subtitle: 'PPPoE 拨号或 DHCP 客户端 + NAT' },
  { id: 'time_ntp', group: 'basic', title: '时区与 NTP 对时', subtitle: '可搜索全部 IANA 时区与 NTP 服务器' },
  { id: 'admin', group: 'basic', title: '管理员账号', subtitle: '新建或更新管理员，并禁用默认 admin' },
  { id: 'firewall', group: 'advanced', title: '服务、防火墙与加速', subtitle: '先清旧规则，再整块重建服务端口、白名单/防爆破、IPv4 防火墙、FastTrack 与 UPnP' },
  { id: 'ipv6', group: 'advanced', title: 'IPv6 (PD + 防火墙)', subtitle: 'DHCPv6 前缀委派、SLAAC 与防火墙' },
  { id: 'ssh', group: 'advanced', title: 'SSH 公钥与参数', subtitle: '导入 SSH 公钥、主机算法与校验策略' },
  { id: 'logging', group: 'advanced', title: '日志降噪', subtitle: '屏蔽 !fetch 等高频刷屏日志' },
  { id: 'conntrack', group: 'advanced', title: '连接跟踪 UDP 超时', subtitle: '调整 udp-timeout 回收空闲会话' },
  { id: 'email', group: 'advanced', title: 'Email 邮件通知', subtitle: 'SMTP 服务器、端口、TLS 与发件账号' },
  { id: 'backup', group: 'advanced', title: '自动备份', subtitle: '定期生成 .backup / .rsc 并邮件发送' },
  { id: 'cf_ddns', group: 'advanced', title: 'Cloudflare DDNS', subtitle: 'A/AAAA 双栈快检与每日兜底校准' },
  { id: 'lan_routes', group: 'advanced', title: '跨网段旁路与静态路由', subtitle: 'Option 121 + 静态路由 + Raw Notrack' },
];
