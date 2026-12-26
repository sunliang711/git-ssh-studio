import type {
  ROSExtraServiceConfig,
  ROSLanRouteConfig,
  ROSPortMapping,
  ROSPortMappingConfig,
  ROSSetupConfig,
  ROSStaticRouteConfig,
} from '../../types/api';
import { normalizePortMappingConfig } from './portMappingModel';
import {
  DEFAULT_EXTRA_SERVICES,
  canonicalEqual,
  normalizeSetupConfig,
} from './setupTypes';

export interface ProfileChangeItem {
  id: string;
  group: string;
  label: string;
  before: string;
  after: string;
  isSecret?: boolean;
}

type SetupKey = keyof ROSSetupConfig;

interface FieldDiffMeta {
  key: SetupKey;
  group: string;
  label: string;
  kind?: 'bool' | 'secret' | 'text' | 'number';
  trueLabel?: string;
  falseLabel?: string;
  emptyLabel?: string;
  unit?: string;
  valueMap?: Record<string, string>;
}

const FIELD_META: readonly FieldDiffMeta[] = [
  // 部署策略
  { key: 'target_ros_version', group: '部署策略', label: '目标 RouterOS 版本', emptyLabel: '7.25' },
  { key: 'startup_delay_sec', group: '部署策略', label: '启动延时', kind: 'number', unit: '秒' },
  { key: 'self_delete_script', group: '部署策略', label: '执行完自动删除脚本', kind: 'bool' },
  { key: 'script_filename', group: '部署策略', label: '脚本文件名', emptyLabel: '默认 (setup.rsc)' },

  // 内网与 DHCP
  { key: 'subnet', group: '内网与 DHCP', label: '内网网段 (CIDR)' },
  { key: 'router_ip', group: '内网与 DHCP', label: '路由器管理 IP', emptyLabel: '自动（首地址）' },
  { key: 'dhcp_gateway', group: '内网与 DHCP', label: 'DHCP 默认网关', emptyLabel: '自动（跟随管理 IP）' },
  { key: 'dhcp_dns', group: '内网与 DHCP', label: 'DHCP 下发 DNS', emptyLabel: '自动（跟随路由器 IP）' },
  { key: 'dns_server', group: '内网与 DHCP', label: '路由器上游 DNS' },
  { key: 'dns_cache_size', group: '内网与 DHCP', label: 'DNS 缓存大小', emptyLabel: '10M' },
  { key: 'br_name', group: '内网与 DHCP', label: '内网网桥名' },
  { key: 'pool_name', group: '内网与 DHCP', label: 'DHCP 地址池名' },
  { key: 'dhcp_pool_start', group: '内网与 DHCP', label: 'DHCP 起始 IP', emptyLabel: '自动' },
  { key: 'dhcp_pool_end', group: '内网与 DHCP', label: 'DHCP 结束 IP', emptyLabel: '自动' },
  { key: 'lease_time', group: '内网与 DHCP', label: 'DHCP 租期', emptyLabel: '1d' },

  // 时区与 NTP
  { key: 'enable_time_ntp', group: '时区与 NTP', label: '配置时区与 NTP', kind: 'bool' },
  { key: 'time_zone', group: '时区与 NTP', label: '系统时区' },
  { key: 'enable_ntp', group: '时区与 NTP', label: '开启 NTP 校时', kind: 'bool' },
  { key: 'ntp_servers', group: '时区与 NTP', label: 'NTP 服务器' },

  // 外网接入
  {
    key: 'wan_mode',
    group: '外网接入',
    label: 'WAN 接入模式',
    valueMap: { pppoe: 'PPPoE 拨号', dhcp: 'DHCP 客户端' },
  },
  { key: 'wan_port', group: '外网接入', label: 'WAN 网口序号', kind: 'number' },
  { key: 'wan_eth_name', group: '外网接入', label: 'WAN 物理口名', emptyLabel: '自动（按网口序号）' },
  { key: 'pppoe_user', group: '外网接入', label: 'PPPoE 用户名' },
  { key: 'pppoe_password', group: '外网接入', label: 'PPPoE 密码', kind: 'secret' },
  { key: 'pppoe_name', group: '外网接入', label: 'PPPoE 接口名' },
  { key: 'enable_modem_access', group: '外网接入', label: '桥接光猫管理访问', kind: 'bool' },
  { key: 'modem_interface_ip', group: '外网接入', label: '光猫接口辅助 IP' },

  // 管理员账号
  { key: 'admin_user', group: '管理员账号', label: '管理员用户名' },
  { key: 'admin_user_password', group: '管理员账号', label: '管理员密码', kind: 'secret' },
  {
    key: 'disable_default_admin',
    group: '管理员账号',
    label: '禁用默认 admin',
    kind: 'bool',
    trueLabel: '开启（禁用 admin）',
    falseLabel: '关闭（保留 admin）',
  },

  // 服务与防护
  { key: 'enable_services', group: '服务与防护', label: '服务端口管理', kind: 'bool' },
  { key: 'ssh_port', group: '服务与防护', label: 'SSH 端口' },
  {
    key: 'ssh_lan_only',
    group: '服务与防护',
    label: 'SSH 仅限 LAN',
    kind: 'bool',
    trueLabel: '开启（仅限 LAN）',
    falseLabel: '关闭（允许公网）',
  },
  { key: 'www_port', group: '服务与防护', label: 'Web (WWW) 端口' },
  {
    key: 'www_lan_only',
    group: '服务与防护',
    label: 'Web 仅限 LAN',
    kind: 'bool',
    trueLabel: '开启（仅限 LAN）',
    falseLabel: '关闭（允许公网）',
  },
  { key: 'winbox_port', group: '服务与防护', label: 'Winbox 端口' },
  {
    key: 'winbox_lan_only',
    group: '服务与防护',
    label: 'Winbox 仅限 LAN',
    kind: 'bool',
    trueLabel: '开启（仅限 LAN）',
    falseLabel: '关闭（允许公网）',
  },
  {
    key: 'disable_legacy_svcs',
    group: '服务与防护',
    label: '一键禁用不常用服务',
    kind: 'bool',
    trueLabel: '开启（全部禁用）',
    falseLabel: '关闭（按明细配置）',
  },
  {
    key: 'mac_server_lan_only',
    group: '服务与防护',
    label: 'MAC 管理仅限 LAN',
    kind: 'bool',
    trueLabel: '开启（仅限 LAN）',
    falseLabel: '关闭（不限接口）',
  },
  {
    key: 'neighbor_discovery_lan_only',
    group: '服务与防护',
    label: '邻居发现仅限 LAN',
    kind: 'bool',
    trueLabel: '开启（仅限 LAN）',
    falseLabel: '关闭（不限接口）',
  },
  { key: 'enable_mgmt_brute_force_guard', group: '服务与防护', label: '公网防爆破阶梯限频', kind: 'bool' },
  { key: 'mgmt_guard_max_attempts', group: '服务与防护', label: '防爆破触发次数', kind: 'number', unit: '次' },
  { key: 'mgmt_guard_window', group: '服务与防护', label: '防爆破统计窗口' },
  { key: 'mgmt_guard_ban_duration', group: '服务与防护', label: '防爆破封禁时长' },
  { key: 'mgmt_whitelist', group: '服务与防护', label: '公网管理白名单' },
  { key: 'enable_mgmt_mode_switch', group: '服务与防护', label: 'RouterOS 双规则变量切换', kind: 'bool' },
  { key: 'mgmt_default_mode', group: '服务与防护', label: '双规则初始默认模式', emptyLabel: 'whitelist' },

  // SSH 公钥与参数
  { key: 'enable_ssh_config', group: 'SSH 配置', label: 'SSH 公钥与参数', kind: 'bool' },
  { key: 'ssh_strong_crypto', group: 'SSH 配置', label: 'SSH 强加密套件', kind: 'bool' },
  { key: 'ssh_host_key_type', group: 'SSH 配置', label: 'SSH 主机密钥算法', emptyLabel: '保持默认' },
  { key: 'ssh_public_key', group: 'SSH 配置', label: '管理员 SSH 公钥' },
  { key: 'ssh_key_comment', group: 'SSH 配置', label: 'SSH 公钥备注' },

  // 防火墙与加速
  { key: 'enable_firewall', group: '防火墙与加速', label: 'IPv4 基础防火墙', kind: 'bool' },
  { key: 'enable_ddns', group: '防火墙与加速', label: 'IP Cloud DDNS', kind: 'bool' },
  { key: 'enable_upnp_drop', group: '防火墙与加速', label: '限制非白名单 UPnP', kind: 'bool' },
  { key: 'enable_fasttrack', group: '防火墙与加速', label: 'FastTrack 转发加速', kind: 'bool' },
  { key: 'enable_upnp', group: '防火墙与加速', label: 'UPnP 开关', kind: 'bool' },
  { key: 'upnp_allow_disable_ext', group: '防火墙与加速', label: 'UPnP 允许关闭外网映射', kind: 'bool' },
  { key: 'upnp_whitelist', group: '防火墙与加速', label: 'UPnP 白名单' },

  // 系统调优
  { key: 'enable_log_filter', group: '系统调优', label: '日志降噪', kind: 'bool' },
  { key: 'log_filter_topics', group: '系统调优', label: '日志 topics 规则' },
  { key: 'enable_conntrack_tuning', group: '系统调优', label: '连接跟踪 UDP 超时开关', kind: 'bool' },
  { key: 'conntrack_udp_timeout', group: '系统调优', label: 'UDP 连接跟踪超时' },

  // IPv6
  { key: 'enable_ipv6', group: 'IPv6', label: '开启 IPv6', kind: 'bool' },
  { key: 'ipv6_pool_name', group: 'IPv6', label: 'IPv6 地址池名' },
  { key: 'ipv6_prefix_length', group: 'IPv6', label: 'IPv6 前缀长度', kind: 'number' },
  { key: 'ipv6_interface', group: 'IPv6', label: 'DHCPv6 绑定接口', emptyLabel: '自动（跟随 WAN）' },
  { key: 'ipv6_nd_mtu', group: 'IPv6', label: 'ND 通告 MTU', kind: 'number' },
  { key: 'ipv6_nd_advertise_dns', group: 'IPv6', label: 'ND 通告 DNS', kind: 'bool' },
  { key: 'ipv6_enable_firewall', group: 'IPv6', label: 'IPv6 基础防火墙', kind: 'bool' },
  { key: 'ipv6_drop_non_lan', group: 'IPv6', label: '拦截非 LAN 入站 IPv6', kind: 'bool' },

  // Email 通知
  { key: 'enable_email', group: 'Email 通知', label: '开启 Email 通知', kind: 'bool' },
  { key: 'email_host', group: 'Email 通知', label: 'SMTP 服务器' },
  { key: 'email_port', group: 'Email 通知', label: 'SMTP 端口', emptyLabel: '默认' },
  { key: 'email_tls', group: 'Email 通知', label: 'SMTP TLS 模式', emptyLabel: '默认' },
  { key: 'email_user', group: 'Email 通知', label: 'SMTP 登录账号' },
  { key: 'email_from', group: 'Email 通知', label: '发件人地址', emptyLabel: '跟随登录账号' },
  { key: 'email_password', group: 'Email 通知', label: '邮箱授权码/密码', kind: 'secret' },

  // 自动备份
  { key: 'enable_backup', group: '自动备份', label: '开启自动备份', kind: 'bool' },
  { key: 'backup_email_to', group: '自动备份', label: '备份收件邮箱', emptyLabel: '跟随发件人' },
  { key: 'backup_prefix', group: '自动备份', label: '备份文件名前缀' },
  { key: 'backup_interval', group: '自动备份', label: '备份执行周期' },
  { key: 'backup_include_rsc', group: '自动备份', label: '附带 .rsc 文本配置', kind: 'bool' },
  { key: 'backup_encrypt', group: '自动备份', label: '加密备份文件', kind: 'bool' },
  { key: 'backup_password', group: '自动备份', label: '备份加密密码', kind: 'secret' },

  // Cloudflare DDNS
  { key: 'enable_cf_ddns', group: 'Cloudflare DDNS', label: '开启 Cloudflare DDNS', kind: 'bool' },
  { key: 'cf_ddns_domain', group: 'Cloudflare DDNS', label: 'CF DDNS 域名' },
  { key: 'cf_ddns_email_to', group: 'Cloudflare DDNS', label: 'CF DDNS 通知收件人' },
  { key: 'cf_ddns_zone_id', group: 'Cloudflare DDNS', label: 'CF Zone ID' },
  { key: 'cf_ddns_token', group: 'Cloudflare DDNS', label: 'CF API Token', kind: 'secret' },
  { key: 'cf_ddns_record_v4', group: 'Cloudflare DDNS', label: '更新 IPv4 (A 记录)', kind: 'bool' },
  { key: 'cf_ddns_record_v6', group: 'Cloudflare DDNS', label: '更新 IPv6 (AAAA 记录)', kind: 'bool' },
  { key: 'cf_ddns_proxied', group: 'Cloudflare DDNS', label: 'Cloudflare 代理 (小黄云)', kind: 'bool' },
  { key: 'cf_ddns_sync_pub_ip', group: 'Cloudflare DDNS', label: '同步公网 IPv4 列表', kind: 'bool' },
  { key: 'cf_ddns_ppp_on_up', group: 'Cloudflare DDNS', label: 'PPPoE 重拨 on-up 触发', kind: 'bool' },
  { key: 'cf_ddns_v4_interface', group: 'Cloudflare DDNS', label: 'CF IPv4 取址接口', emptyLabel: '自动' },
  { key: 'cf_ddns_v6_interface', group: 'Cloudflare DDNS', label: 'CF IPv6 取址接口', emptyLabel: '自动' },
  { key: 'cf_ddns_ttl', group: 'Cloudflare DDNS', label: 'CF DDNS TTL', kind: 'number' },
  { key: 'cf_ddns_title', group: 'Cloudflare DDNS', label: 'CF DDNS 邮件标题前缀' },
  { key: 'cf_ddns_fast_interval', group: 'Cloudflare DDNS', label: 'CF 快检周期' },
  { key: 'cf_ddns_sync_interval', group: 'Cloudflare DDNS', label: 'CF 兜底校准周期' },
  { key: 'cf_ddns_v4_cache_list', group: 'Cloudflare DDNS', label: 'CF IPv4 缓存列表名' },
  { key: 'cf_ddns_v6_cache_list', group: 'Cloudflare DDNS', label: 'CF IPv6 缓存列表名' },
  { key: 'cf_ddns_v4_pub_list', group: 'Cloudflare DDNS', label: 'CF IPv4 公网列表名' },

  // 旁路与静态路由
  { key: 'enable_lan_routes', group: '旁路与静态路由', label: '开启旁路/静态路由', kind: 'bool' },
  { key: 'lan_route_option_name', group: '旁路与静态路由', label: 'Option 121 名称' },
];

const SPECIAL_ARRAY_KEYS = new Set<SetupKey>([
  'extra_services',
  'lan_routes',
  'static_routes',
  'ssh_known_hosts_validation',
]);

function truncatePreview(text: string, maxLen = 72): string {
  const singleLine = text.replace(/\r?\n+/g, ', ').trim();
  if (singleLine.length <= maxLen) return singleLine;
  return `${singleLine.slice(0, maxLen - 1)}…`;
}

function formatSecretPair(beforeRaw: unknown, afterRaw: unknown): { before: string; after: string } {
  const oldStr = typeof beforeRaw === 'string' ? beforeRaw : '';
  const newStr = typeof afterRaw === 'string' ? afterRaw : '';
  if (!oldStr && newStr) {
    return { before: '未设置', after: `已设置 (${newStr.length} 位)` };
  }
  if (oldStr && !newStr) {
    return { before: `已设置 (${oldStr.length} 位)`, after: '已清空' };
  }
  return {
    before: `已设置 (${oldStr.length} 位)`,
    after: `已修改 (${newStr.length} 位)`,
  };
}

function formatScalarValue(meta: FieldDiffMeta, value: unknown): string {
  if (meta.kind === 'bool') {
    const boolVal = Boolean(value);
    return boolVal ? (meta.trueLabel || '开启') : (meta.falseLabel || '关闭');
  }
  if (meta.key === 'ipv6_nd_mtu' && (value === 0 || value === undefined || value === null)) {
    return '自动';
  }
  if (meta.key === 'ipv6_prefix_length' && typeof value === 'number') {
    return `/${value}`;
  }
  if (meta.kind === 'number') {
    if (value === undefined || value === null || value === '') return '未设置';
    return meta.unit ? `${value} ${meta.unit}` : String(value);
  }
  if (value === undefined || value === null) {
    return meta.emptyLabel || '（空）';
  }
  const str = String(value);
  if (meta.valueMap && meta.valueMap[str]) {
    return meta.valueMap[str];
  }
  if (!str.trim()) {
    return meta.emptyLabel || '（空）';
  }
  return truncatePreview(str);
}

function formatExtraService(svc: ROSExtraServiceConfig): string {
  const state = svc.enabled ? '启用' : '禁用';
  const port = (svc.port || '').trim() || '默认端口';
  const scope = svc.lan_only !== false ? '仅限 LAN' : '允许公网';
  return `${state} · 端口 ${port} · ${scope}`;
}

function diffExtraServices(
  beforeRaw: ROSExtraServiceConfig[] | undefined,
  afterRaw: ROSExtraServiceConfig[] | undefined,
): ProfileChangeItem[] {
  if (canonicalEqual(beforeRaw, afterRaw)) return [];

  const normalizeList = (list?: ROSExtraServiceConfig[]) =>
    DEFAULT_EXTRA_SERVICES.map((def) => {
      const hit = list?.find((item) => item.name === def.name);
      return hit ? { ...def, ...hit } : def;
    });

  const beforeList = normalizeList(beforeRaw);
  const afterList = normalizeList(afterRaw);
  const items: ProfileChangeItem[] = [];

  for (let i = 0; i < DEFAULT_EXTRA_SERVICES.length; i++) {
    const b = beforeList[i];
    const a = afterList[i];
    if (!canonicalEqual(b, a)) {
      items.push({
        id: `extra_services:${a.name}`,
        group: '服务与防护',
        label: `扩展服务 · ${a.name}`,
        before: formatExtraService(b),
        after: formatExtraService(a),
      });
    }
  }

  if (items.length === 0) {
    items.push({
      id: 'extra_services:raw',
      group: '服务与防护',
      label: '扩展服务明细',
      before: beforeRaw ? `已配置 ${beforeRaw.length} 项` : '默认模板',
      after: afterRaw ? `已展开 ${afterRaw.length} 项（与默认一致）` : '默认模板',
    });
  }
  return items;
}

function formatLanRoute(r: ROSLanRouteConfig): string {
  const dst = r.dst_address.trim() || '未填网段';
  const gw = r.gateway.trim() || '未填网关';
  const flags: string[] = [];
  if (r.static_route !== false) flags.push('静态路由');
  if (r.option_121 !== false) flags.push('Opt121');
  if (r.raw_notrack !== false) flags.push('Notrack');
  const note = (r.comment || '').trim();
  const extra = [...flags, ...(note ? [`备注:${note}`] : [])].join(', ');
  return extra ? `${dst} → ${gw} (${extra})` : `${dst} → ${gw}`;
}

function formatStaticRoute(sr: ROSStaticRouteConfig): string {
  const dst = sr.dst_address.trim() || '未填网段';
  const gw = sr.gateway.trim() || '未填网关';
  const attrs: string[] = [];
  if (sr.routing_table?.trim() && sr.routing_table.trim() !== 'main') {
    attrs.push(`表:${sr.routing_table.trim()}`);
  }
  if (sr.distance && sr.distance > 0) {
    attrs.push(`distance:${sr.distance}`);
  }
  if (sr.check_gateway?.trim()) {
    attrs.push(`check:${sr.check_gateway.trim()}`);
  }
  if (sr.comment?.trim()) {
    attrs.push(`备注:${sr.comment.trim()}`);
  }
  return attrs.length > 0 ? `${dst} → ${gw} (${attrs.join(', ')})` : `${dst} → ${gw}`;
}

function diffRouteArray<T>(
  idPrefix: string,
  labelPrefix: string,
  beforeArr: T[] | undefined,
  afterArr: T[] | undefined,
  formatter: (item: T) => string,
): ProfileChangeItem[] {
  if (canonicalEqual(beforeArr, afterArr)) return [];
  const left = beforeArr || [];
  const right = afterArr || [];
  const maxLen = Math.max(left.length, right.length);
  const items: ProfileChangeItem[] = [];

  for (let i = 0; i < maxLen; i++) {
    const hasLeft = i < left.length;
    const hasRight = i < right.length;
    if (hasLeft && hasRight && canonicalEqual(left[i], right[i])) {
      continue;
    }
    items.push({
      id: `${idPrefix}:${i}`,
      group: '旁路与静态路由',
      label: `${labelPrefix} #${i + 1}`,
      before: hasLeft ? formatter(left[i]) : '（未配置）',
      after: hasRight ? formatter(right[i]) : '（已删除）',
    });
  }

  if (items.length === 0) {
    items.push({
      id: `${idPrefix}:init`,
      group: '旁路与静态路由',
      label: `${labelPrefix}列表`,
      before: beforeArr === undefined ? '未初始化' : '空列表',
      after: afterArr === undefined ? '未初始化' : '空列表',
    });
  }
  return items;
}

function formatKnownHostsValidation(val: boolean | undefined): string {
  if (val === undefined) return '保持默认';
  return val ? 'yes（开启校验）' : 'no（不校验）';
}

function formatUnknownValue(val: unknown): string {
  if (val === undefined) return '（未设置）';
  if (val === null) return '（空）';
  if (typeof val === 'boolean') return val ? '开启' : '关闭';
  if (typeof val === 'object') return truncatePreview(JSON.stringify(val));
  const str = String(val);
  return str.trim() ? truncatePreview(str) : '（空）';
}

function formatPortMappingRule(m: ROSPortMapping): string {
  const proto = (m.protocol || 'tcp').toUpperCase();
  const dst = m.dst_port.trim() || '未填端口';
  const target = m.to_addresses.trim() || '未填 IP';
  const toPort = m.to_ports.trim();
  const targetPart = toPort && toPort !== dst ? `${target}:${toPort}` : target;
  const attrs: string[] = [];
  if (m.comment?.trim()) attrs.push(m.comment.trim());
  if (m.src_address?.trim()) attrs.push(`来源:${m.src_address.trim()}`);
  return attrs.length > 0 ? `[${proto}] ${dst} → ${targetPart} (${attrs.join(', ')})` : `[${proto}] ${dst} → ${targetPart}`;
}

const PM_GLOBAL_META: {
  key: keyof Omit<ROSPortMappingConfig, 'mappings'>;
  label: string;
  emptyLabel?: string;
}[] = [
  { key: 'subnet', label: '映射内网网段', emptyLabel: '（空）' },
  { key: 'bridge', label: '映射内网网桥', emptyLabel: '（空）' },
  { key: 'address_list', label: '公网地址列表', emptyLabel: '（空）' },
  { key: 'dyn_wan_tag', label: '转发规则标签', emptyLabel: '（空）' },
  { key: 'hairpin_tag', label: '回流规则标签', emptyLabel: '（空）' },
  { key: 'gateway', label: '映射网关', emptyLabel: '（空）' },
  { key: 'wan', label: '映射 WAN 接口', emptyLabel: '（空）' },
];

function diffPortMappingChanges(
  beforeRaw: ROSPortMappingConfig | undefined,
  afterRaw: ROSPortMappingConfig | undefined,
): ProfileChangeItem[] {
  const before = normalizePortMappingConfig(beforeRaw);
  const after = normalizePortMappingConfig(afterRaw);
  const changes: ProfileChangeItem[] = [];

  for (const meta of PM_GLOBAL_META) {
    const bVal = (before[meta.key] || '').trim();
    const aVal = (after[meta.key] || '').trim();
    if (bVal === aVal) continue;
    changes.push({
      id: `pm.${meta.key}`,
      group: '端口映射',
      label: meta.label,
      before: bVal ? truncatePreview(bVal) : meta.emptyLabel || '（空）',
      after: aVal ? truncatePreview(aVal) : meta.emptyLabel || '（空）',
    });
  }

  const left = before.mappings || [];
  const right = after.mappings || [];
  const maxLen = Math.max(left.length, right.length);
  for (let i = 0; i < maxLen; i++) {
    const hasLeft = i < left.length;
    const hasRight = i < right.length;
    if (hasLeft && hasRight && canonicalEqual(left[i], right[i])) continue;
    changes.push({
      id: `pm.mappings:${i}`,
      group: '端口映射',
      label: `端口映射 #${i + 1}`,
      before: hasLeft ? formatPortMappingRule(left[i]) : '（未配置）',
      after: hasRight ? formatPortMappingRule(right[i]) : '（已删除）',
    });
  }

  return changes;
}

/**
 * Computes human-readable change items between a loaded profile baseline and the current form state.
 * Keeps 100% parity with stableConfigSignature + savePassword comparison.
 */
export function diffProfileChanges(
  baselineCfg: ROSSetupConfig,
  currentCfg: ROSSetupConfig,
  baselinePortMapping: ROSPortMappingConfig | undefined,
  currentPortMapping: ROSPortMappingConfig,
  baselinePassword: string,
  currentPassword: string,
): ProfileChangeItem[] {
  const normBefore = normalizeSetupConfig(baselineCfg);
  const normAfter = normalizeSetupConfig(currentCfg);
  const changes: ProfileChangeItem[] = [];
  const handledKeys = new Set<string>(SPECIAL_ARRAY_KEYS);

  for (const meta of FIELD_META) {
    handledKeys.add(meta.key);
    const beforeVal = normBefore[meta.key];
    const afterVal = normAfter[meta.key];
    if (canonicalEqual(beforeVal, afterVal)) continue;

    if (meta.kind === 'secret') {
      const pair = formatSecretPair(beforeVal, afterVal);
      changes.push({
        id: meta.key,
        group: meta.group,
        label: meta.label,
        before: pair.before,
        after: pair.after,
        isSecret: true,
      });
      continue;
    }

    changes.push({
      id: meta.key,
      group: meta.group,
      label: meta.label,
      before: formatScalarValue(meta, beforeVal),
      after: formatScalarValue(meta, afterVal),
    });
  }

  if (!canonicalEqual(normBefore.ssh_known_hosts_validation, normAfter.ssh_known_hosts_validation)) {
    changes.push({
      id: 'ssh_known_hosts_validation',
      group: 'SSH 配置',
      label: 'known-hosts 校验',
      before: formatKnownHostsValidation(normBefore.ssh_known_hosts_validation),
      after: formatKnownHostsValidation(normAfter.ssh_known_hosts_validation),
    });
  }

  changes.push(...diffExtraServices(normBefore.extra_services, normAfter.extra_services));
  changes.push(
    ...diffRouteArray('lan_routes', '旁路路由', normBefore.lan_routes, normAfter.lan_routes, formatLanRoute),
  );
  changes.push(
    ...diffRouteArray(
      'static_routes',
      '自定义静态路由',
      normBefore.static_routes,
      normAfter.static_routes,
      formatStaticRoute,
    ),
  );

  // Fallback for any newly added config keys not yet listed in FIELD_META.
  const allKeys = new Set([...Object.keys(normBefore), ...Object.keys(normAfter)]);
  for (const key of Array.from(allKeys).sort()) {
    if (handledKeys.has(key)) continue;
    const beforeVal = (normBefore as unknown as Record<string, unknown>)[key];
    const afterVal = (normAfter as unknown as Record<string, unknown>)[key];
    if (!canonicalEqual(beforeVal, afterVal)) {
      changes.push({
        id: key,
        group: '其它参数',
        label: key,
        before: formatUnknownValue(beforeVal),
        after: formatUnknownValue(afterVal),
      });
    }
  }

  changes.push(...diffPortMappingChanges(baselinePortMapping, currentPortMapping));

  if (baselinePassword !== currentPassword) {
    const pair = formatSecretPair(baselinePassword, currentPassword);
    changes.push({
      id: 'profile_password',
      group: '档案安全',
      label: '档案加密密码',
      before: pair.before,
      after: pair.after,
      isSecret: true,
    });
  }

  return changes;
}
