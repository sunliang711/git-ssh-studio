import type { ROSSetupConfig } from '../../types/api';
import { previewIPv4Network, validateScriptFilenameInput } from './setupTypes';

export const SETUP_STEP = { lan: 0, wan: 1, admin: 2, advanced: 3, summary: 4 } as const;

/** RouterOS 自带账号；用户名区分大小写。 */
export const DEFAULT_ADMIN_USER = 'admin';

export interface SetupIssue {
  step: number;
  /** 出错的字段名或高级模块名，用于定位和就地提示。 */
  target: string;
  message: string;
}

/** 字段与模块卡片在页面上的元素 id，供“跳到出错位置”使用。 */
export function setupTargetId(target: string): string {
  return `ros-setup-${target}`;
}

/** 收集向导里全部未通过的检查项，按步骤顺序排列。 */
export function collectSetupIssues(cfg: ROSSetupConfig): SetupIssue[] {
  const issues: SetupIssue[] = [];
  const add = (step: number, target: string, message: string) => issues.push({ step, target, message });

  const net = previewIPv4Network(
    cfg.subnet,
    cfg.router_ip,
    cfg.dhcp_gateway,
    cfg.dhcp_pool_start,
    cfg.dhcp_pool_end,
  );
  if (!net.calc) add(SETUP_STEP.lan, 'subnet', net.error || '请填写有效的 IPv4 网段');

  if ((cfg.wan_mode || 'pppoe') === 'pppoe') {
    if (!cfg.pppoe_user.trim()) add(SETUP_STEP.wan, 'pppoe_user', '请填写宽带用户名');
    if (!cfg.pppoe_password) add(SETUP_STEP.wan, 'pppoe_password', '请填写宽带密码');
  }

  if (cfg.admin_user.trim() === DEFAULT_ADMIN_USER) {
    add(SETUP_STEP.admin, 'admin_user', 'admin 是系统自带账号，无法新建，请换一个用户名');
  }
  if (!cfg.admin_user_password) {
    add(SETUP_STEP.admin, 'admin_user_password', '请填写管理员密码');
  }

  const advanced = SETUP_STEP.advanced;
  const hasPublicMgmtPort =
    cfg.enable_services !== false &&
    (!cfg.ssh_lan_only ||
      cfg.www_lan_only === false ||
      !cfg.winbox_lan_only ||
      (cfg.disable_legacy_svcs === false &&
        (cfg.extra_services || []).some((s) => s.enabled && s.lan_only === false)));
  if (cfg.enable_services !== false && cfg.enable_mgmt_mode_switch && hasPublicMgmtPort && !(cfg.mgmt_whitelist || '').trim()) {
    add(advanced, 'services', '已开启双规则预埋与热切换，请填写至少一条公网来源白名单');
  }
  if (cfg.enable_ssh_config && (cfg.ssh_public_key || '').includes('\n')) {
    add(advanced, 'ssh', 'SSH 公钥必须为单行 OpenSSH 格式');
  }
  if (cfg.enable_email && (!cfg.email_host.trim() || !cfg.email_user.trim() || !cfg.email_password)) {
    add(advanced, 'email', '请补全 SMTP 服务器、登录账号和授权码');
  }
  if (cfg.enable_backup) {
    if (!(cfg.backup_email_to || '').trim() && !(cfg.email_from || '').trim() && !cfg.email_user.trim()) {
      add(advanced, 'backup', '请填写备份收件邮箱、发件人地址或发件邮箱');
    }
    if (cfg.backup_encrypt && !cfg.backup_password) {
      add(advanced, 'backup', '已开启 .backup 加密，请填写加密密码');
    }
  }
  if (cfg.enable_cf_ddns) {
    if (!(cfg.cf_ddns_domain || '').trim()) add(advanced, 'cf_ddns', '请填写完整域名');
    if (cfg.cf_ddns_record_v4 === false && cfg.cf_ddns_record_v6 === false) {
      add(advanced, 'cf_ddns', '至少需启用 IPv4 (A) 或 IPv6 (AAAA) 之一');
    }
  }
  if (cfg.enable_lan_routes) {
    const incomplete = (r: { dst_address: string; gateway: string }) =>
      !r.dst_address.trim() || !r.gateway.trim();
    if ((cfg.lan_routes || []).some(incomplete)) {
      add(advanced, 'lan_routes', '请补全每条旁路路由的目标网段与下一跳网关');
    }
    if ((cfg.static_routes || []).some(incomplete)) {
      add(advanced, 'lan_routes', '请补全每条静态路由的目标网段与网关');
    }
  }

  const filenameError = validateScriptFilenameInput(cfg.script_filename);
  if (filenameError) add(SETUP_STEP.summary, 'script_filename', filenameError);

  return issues;
}
