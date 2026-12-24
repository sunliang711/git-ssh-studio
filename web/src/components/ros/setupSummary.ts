import type { ROSSetupConfig } from '../../types/api';
import { effectiveIPv6Interface } from './setupTypes';

/** 管理端口一览，标明每个端口从哪里能访问。 */
export function describeServicePorts(cfg: ROSSetupConfig): string {
  const publicScope = cfg.enable_mgmt_mode_switch
    ? `公网双规则切换(${cfg.mgmt_default_mode || 'whitelist'})`
    : (cfg.mgmt_whitelist || '').trim()
      ? '公网白名单'
      : '公网';
  const scope = (lanOnly: boolean) => (lanOnly ? '内网' : publicScope);
  return [
    `SSH ${cfg.ssh_port}（${scope(Boolean(cfg.ssh_lan_only))}）`,
    `Web ${cfg.www_port}（${scope(cfg.www_lan_only !== false)}）`,
    `Winbox ${cfg.winbox_port}（${scope(Boolean(cfg.winbox_lan_only))}）`,
  ].join(' · ');
}

export function describeIPv6(cfg: ROSSetupConfig): string {
  return `${effectiveIPv6Interface(cfg)} → ${cfg.ipv6_pool_name || 'v6Pool'}/${cfg.ipv6_prefix_length || 64}`;
}

export function countRoutes(cfg: ROSSetupConfig): number {
  return (cfg.lan_routes?.length || 0) + (cfg.static_routes?.length || 0);
}

/** 会写进脚本的高级配置，逐条给出简短说明。 */
export function listAdvancedFeatures(cfg: ROSSetupConfig): string[] {
  const tags: string[] = [];
  const hasMgmtWhitelist = Boolean((cfg.mgmt_whitelist || '').trim());
  if (cfg.enable_services !== false) {
    tags.push(`服务端口 (SSH:${cfg.ssh_port} / WWW:${cfg.www_port} / Winbox:${cfg.winbox_port})`);
    if (cfg.enable_mgmt_mode_switch && (!cfg.ssh_lan_only || cfg.www_lan_only === false || !cfg.winbox_lan_only)) {
      tags.push(`公网双规则热切换 (mgmt-mode, 默认 ${cfg.mgmt_default_mode || 'whitelist'})`);
    } else if (hasMgmtWhitelist && (!cfg.ssh_lan_only || cfg.www_lan_only === false || !cfg.winbox_lan_only)) {
      tags.push('公网管理白名单 (mgmt_whitelist)');
    } else if (
      cfg.enable_mgmt_brute_force_guard !== false &&
      (!cfg.ssh_lan_only || !cfg.winbox_lan_only)
    ) {
      tags.push(
        `公网防爆破 (${cfg.mgmt_guard_window || '1m'}内${cfg.mgmt_guard_max_attempts || 4}次→封${cfg.mgmt_guard_ban_duration || '1h'})`,
      );
    }
  }
  const lanOnlyItems: string[] = [];
  if (cfg.mac_server_lan_only !== false) lanOnlyItems.push('MAC管理');
  if (cfg.neighbor_discovery_lan_only !== false) lanOnlyItems.push('邻居发现');
  if (lanOnlyItems.length > 0) tags.push(`${lanOnlyItems.join('/')}仅限LAN`);
  if (cfg.enable_ssh_config) tags.push(`SSH 配置${cfg.ssh_public_key?.trim() ? ' + 公钥' : ''}`);
  if (cfg.enable_firewall !== false) tags.push('IPv4 基础防火墙');
  if (cfg.enable_ddns !== false) tags.push('IP Cloud DDNS');
  if (cfg.enable_fasttrack !== false) {
    tags.push(`FastTrack${cfg.enable_ipv6 ? ' (IPv4+IPv6)' : ' (IPv4)'}`);
  }
  if (cfg.enable_ipv6) tags.push(`IPv6 (${describeIPv6(cfg)})`);
  if (cfg.enable_upnp) tags.push('UPnP + 白名单');
  if (cfg.enable_log_filter !== false) tags.push(`日志降噪 (${cfg.log_filter_topics || 'info,!fetch'})`);
  if (cfg.enable_conntrack_tuning !== false) tags.push(`UDP 超时 (${cfg.conntrack_udp_timeout || '10s'})`);
  if (cfg.enable_email) tags.push(`Email (${cfg.email_host})`);
  if (cfg.enable_backup) {
    tags.push(
      `自动备份 (每 ${cfg.backup_interval || '3d'}${cfg.backup_include_rsc !== false ? ', .backup+.rsc' : ''})`,
    );
  }
  if (cfg.enable_cf_ddns) tags.push(`CF DDNS (${cfg.cf_ddns_domain || '未填域名'})`);
  if (cfg.enable_lan_routes) tags.push(`旁路/静态路由 (${countRoutes(cfg)} 条)`);
  if (cfg.enable_modem_access && (cfg.wan_mode || 'pppoe') === 'pppoe') {
    tags.push(`光猫访问 (${cfg.modem_interface_ip || '192.168.1.2/24'})`);
  }
  return tags;
}
