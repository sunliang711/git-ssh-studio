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

export const defaultSetupConfig: ROSSetupConfig = {
  subnet: '10.1.0.0/24',
  dns_server: '223.5.5.5,119.29.29.29',
  dns_cache_size: '10M',
  br_name: 'br-lan',
  pool_name: 'dhcpPool1',
  lease_time: '7d',
  wan_port: 1,
  wan_eth_name: '',

  wan_mode: 'pppoe',
  pppoe_user: '',
  pppoe_password: '',
  pppoe_name: 'pppoe-out1',

  admin_user: 'userxx1',
  admin_user_password: '',
  disable_default_admin: true,

  enable_services: true,
  ssh_port: '20000',
  www_port: '8000',
  winbox_port: '8291',
  ssh_lan_only: true,
  www_lan_only: true,
  winbox_lan_only: false,
  disable_legacy_svcs: true,

  enable_firewall: true,
  lan_list_name: 'lan',
  enable_ddns: true,
  enable_upnp_drop: true,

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
  cf_ddns_fast_interval: '2m',
  cf_ddns_sync_interval: '1d',
};

export function normalizeSetupConfig(incoming?: Partial<ROSSetupConfig> | null): ROSSetupConfig {
  const merged: ROSSetupConfig = {
    ...defaultSetupConfig,
    ...(incoming || {}),
  };
  if (incoming && incoming.enable_email === undefined) {
    merged.enable_email = Boolean(
      merged.email_user?.trim() && merged.email_password && merged.email_host?.trim(),
    );
  }
  return merged;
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

function uint32ToIPv4(v: number): string {
  return [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255].join('.');
}

/** Client-side IPv4 CIDR preview matching backend CalculateNetwork. */
export function previewIPv4Network(subnet: string): { calc?: ROSNetworkCalc; error?: string } {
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
  const dhcpStartInt = (hostMinInt + 1) >>> 0;
  if (dhcpStartInt > hostMaxInt) {
    return { error: '可用主机地址不足，无法划分 DHCP 池' };
  }
  const hostMin = uint32ToIPv4(hostMinInt);
  const hostMax = uint32ToIPv4(hostMaxInt);
  const dhcpStart = uint32ToIPv4(dhcpStartInt);
  const netStr = uint32ToIPv4(netInt);
  return {
    calc: {
      subnet: raw,
      host_min: hostMin,
      host_max: hostMax,
      netmask_prefix: ones,
      admin_ip: `${hostMin}/${ones}`,
      gateway: hostMin,
      dhcp_network: `${netStr}/${ones}`,
      dhcp_range: `${dhcpStart}-${hostMax}`,
    },
  };
}

export function renderSetupConf(cfg: ROSSetupConfig, redactSecrets: boolean): string {
  const secretLine = (key: string, val: string) =>
    redactSecrets || !val ? `# ${key}=` : `${key}=${val}`;

  const lines: string[] = [
    '# ros-setup config file',
    '# Lines beginning with # are ignored.',
    '',
    '# --- 基础 · 内网与 DHCP ---',
    `subnet=${cfg.subnet}`,
    `dnsServer=${cfg.dns_server}`,
    `dnsCacheSize=${cfg.dns_cache_size || '10M'}`,
    `brName=${cfg.br_name}`,
    `poolName=${cfg.pool_name}`,
    `leaseTime=${cfg.lease_time || '7d'}`,
    `wanPort=${cfg.wan_port || 1}`,
  ];
  if (cfg.wan_eth_name?.trim()) {
    lines.push(`wanEthName=${cfg.wan_eth_name.trim()}`);
  }
  lines.push(
    '',
    '# --- 基础 · 外网接入 (pppoe | dhcp) ---',
    `wanMode=${cfg.wan_mode || 'pppoe'}`,
    `pppoeName=${cfg.pppoe_name}`,
    `pppoeUser=${cfg.pppoe_user}`,
    secretLine('pppoePassword', cfg.pppoe_password),
    '',
    '# --- 基础 · 管理员账号 ---',
    `adminUser=${cfg.admin_user}`,
    secretLine('adminUserPassword', cfg.admin_user_password),
    `disableDefaultAdmin=${cfg.disable_default_admin !== false}`,
    '',
    '# --- 高级 · 常见服务端口 ---',
    `enableServices=${cfg.enable_services !== false}`,
    `sshPort=${cfg.ssh_port}`,
    `wwwPort=${cfg.www_port}`,
    `winboxPort=${cfg.winbox_port}`,
    `sshLanOnly=${cfg.ssh_lan_only !== false}`,
    `wwwLanOnly=${cfg.www_lan_only !== false}`,
    `winboxLanOnly=${Boolean(cfg.winbox_lan_only)}`,
    `disableLegacySvcs=${cfg.disable_legacy_svcs !== false}`,
    '',
    '# --- 高级 · 基础防火墙与 DDNS ---',
    `enableFirewall=${cfg.enable_firewall !== false}`,
    `lanListName=${cfg.lan_list_name || 'lan'}`,
    `enableDDNS=${cfg.enable_ddns !== false}`,
    `enableUPnPDrop=${cfg.enable_upnp_drop !== false}`,
    '',
    '# --- 高级 · FastTrack ---',
    `enableFastTrack=${cfg.enable_fasttrack !== false}`,
    '',
    '# --- 高级 · IPv6 ---',
    `enableIPv6=${Boolean(cfg.enable_ipv6)}`,
    `ipv6PoolName=${cfg.ipv6_pool_name || 'v6Pool'}`,
    `ipv6PrefixLength=${cfg.ipv6_prefix_length || 64}`,
  );
  if (cfg.ipv6_interface?.trim()) {
    lines.push(`ipv6Interface=${cfg.ipv6_interface.trim()}`);
  }
  if (cfg.ipv6_nd_mtu && cfg.ipv6_nd_mtu !== 0) {
    lines.push(`ipv6NDMTU=${cfg.ipv6_nd_mtu}`);
  }
  lines.push(
    `ipv6NDAdvertiseDNS=${cfg.ipv6_nd_advertise_dns !== false}`,
    `ipv6EnableFirewall=${cfg.ipv6_enable_firewall !== false}`,
    `ipv6DropNonLAN=${cfg.ipv6_drop_non_lan !== false}`,
    '',
    '# --- 高级 · Email 通知 ---',
    `enableEmail=${Boolean(cfg.enable_email)}`,
    `emailHost=${cfg.email_host}`,
  );
  if (cfg.email_port?.trim()) {
    lines.push(`emailPort=${cfg.email_port.trim()}`);
  }
  if (cfg.email_tls?.trim()) {
    lines.push(`emailTLS=${cfg.email_tls.trim()}`);
  }
  lines.push(
    `emailUser=${cfg.email_user}`,
    secretLine('emailPassword', cfg.email_password),
    '',
    '# --- 高级 · 自动备份 ---',
    `enableBackup=${Boolean(cfg.enable_backup)}`,
    `backupEmailTo=${cfg.backup_email_to || ''}`,
    `backupPrefix=${cfg.backup_prefix || 'ROS-Backup-'}`,
    `backupInterval=${cfg.backup_interval || '3d'}`,
    `backupEncrypt=${Boolean(cfg.backup_encrypt)}`,
    secretLine('backupPassword', cfg.backup_password || ''),
    `backupIncludeRSC=${cfg.backup_include_rsc !== false}`,
    '',
    '# --- 高级 · Cloudflare DDNS ---',
    `enableCFDDNS=${Boolean(cfg.enable_cf_ddns)}`,
    `cfDdnsZoneId=${cfg.cf_ddns_zone_id || ''}`,
    secretLine('cfDdnsToken', cfg.cf_ddns_token || ''),
    `cfDdnsDomain=${cfg.cf_ddns_domain || ''}`,
    `cfDdnsRecordV4=${cfg.cf_ddns_record_v4 !== false}`,
    `cfDdnsRecordV6=${cfg.cf_ddns_record_v6 !== false}`,
    `cfDdnsEmailTo=${cfg.cf_ddns_email_to || ''}`,
    `cfDdnsTitle=${cfg.cf_ddns_title || '[RouterOS]'}`,
    `cfDdnsTTL=${cfg.cf_ddns_ttl || 300}`,
    `cfDdnsProxied=${Boolean(cfg.cf_ddns_proxied)}`,
    `cfDdnsV4Interface=${cfg.cf_ddns_v4_interface || ''}`,
    `cfDdnsV6Interface=${cfg.cf_ddns_v6_interface || ''}`,
    `cfDdnsV4CacheList=${cfg.cf_ddns_v4_cache_list || 'pub_ip_cf'}`,
    `cfDdnsV6CacheList=${cfg.cf_ddns_v6_cache_list || 'pub_ipv6_cf'}`,
    `cfDdnsFastInterval=${cfg.cf_ddns_fast_interval || '2m'}`,
    `cfDdnsSyncInterval=${cfg.cf_ddns_sync_interval || '1d'}`,
    '',
  );
  return lines.join('\n');
}

export interface SnippetModuleMeta {
  id: ROSSetupModule;
  group: 'basic' | 'advanced';
  title: string;
  subtitle: string;
}

export const SNIPPET_MODULES: SnippetModuleMeta[] = [
  { id: 'lan_dhcp', group: 'basic', title: '内网 LAN 与 DHCP', subtitle: '内网地址、地址池与 DHCP 服务器' },
  { id: 'wan', group: 'basic', title: '外网接入 (WAN)', subtitle: 'PPPoE 拨号或 DHCP 客户端 + NAT' },
  { id: 'admin', group: 'basic', title: '管理员账号', subtitle: '新建管理员与禁用默认 admin' },
  { id: 'services', group: 'advanced', title: '常见服务端口', subtitle: 'SSH / Web / Winbox 端口与防锁门放行' },
  { id: 'firewall', group: 'advanced', title: 'IPv4 基础防火墙', subtitle: 'input 链防护规则、LAN 列表与 DDNS' },
  { id: 'fasttrack', group: 'advanced', title: 'FastTrack 加速', subtitle: 'IPv4 / IPv6 转发加速（支持安全置顶）' },
  { id: 'ipv6', group: 'advanced', title: 'IPv6 (PD + 防火墙)', subtitle: 'DHCPv6 前缀委派、SLAAC 与防火墙' },
  { id: 'email', group: 'advanced', title: 'Email 邮件通知', subtitle: 'SMTP 服务器、端口、TLS 与发件账号' },
  { id: 'backup', group: 'advanced', title: '自动备份', subtitle: '定期生成 .backup / .rsc 并邮件发送' },
  { id: 'cf_ddns', group: 'advanced', title: 'Cloudflare DDNS', subtitle: 'A/AAAA 双栈快检与每日兜底校准' },
];
