import React from 'react';
import { AlertTriangle, Download, Play } from 'lucide-react';
import type { ROSNetworkCalc, ROSSetupConfig } from '../../types/api';
import { Select } from '../Select';
import {
  effectiveIPv6Interface,
  effectiveScriptFilename,
  effectiveWanEthName,
  renderSetupConf,
  trimConfigField,
  validateScriptFilenameInput,
} from './setupTypes';

interface SetupWizardSummaryStepProps {
  cfg: ROSSetupConfig;
  netCalc?: ROSNetworkCalc;
  generating: boolean;
  onChange: (patch: Partial<ROSSetupConfig>) => void;
  onDownload: (filename: string, content: string) => void;
  onGenerate: () => void;
}

const ROS_VERSION_DIFFS = [
  {
    version: '7.25',
    label: '7.25+（默认）',
    scriptBehavior: '输出全部参数，包含 /ip ssh set known-hosts-validation',
    notes: '对齐 shros (7.25.3) 现网实测；支持 SSH known-hosts-validation、IPv6 fasttrack6 与全套新特性。',
  },
  {
    version: '7.22',
    label: '7.22+',
    scriptBehavior: '自动跳过 known-hosts-validation，其余规则与 7.25+ 一致',
    notes: '7.22.1 CHR 真机全量实测通过（不含 7.25 新增的 SSH known-hosts-validation 参数）。',
  },
  {
    version: '7.18',
    label: '7.18+',
    scriptBehavior: '自动跳过 known-hosts-validation，保留 IPv6 fasttrack6',
    notes: 'IPv6 FastTrack 最低要求版本（< 7.18 不支持 fasttrack6）；适合较旧的 RouterOS 7 固件。',
  },
] as const;

export const SetupWizardSummaryStep: React.FC<SetupWizardSummaryStepProps> = ({
  cfg,
  netCalc,
  generating,
  onChange,
  onDownload,
  onGenerate,
}) => {
  const wanMode = cfg.wan_mode || 'pppoe';
  const targetVer = cfg.target_ros_version || '7.25';
  const scriptFilename = effectiveScriptFilename(cfg);
  const scriptFilenameErr = validateScriptFilenameInput(cfg.script_filename);
  const enabledAdvancedTags: string[] = [];
  const hasMgmtWhitelist = Boolean((cfg.mgmt_whitelist || '').trim());
  if (cfg.enable_services !== false) {
    enabledAdvancedTags.push(`服务端口 (SSH:${cfg.ssh_port} / WWW:${cfg.www_port} / Winbox:${cfg.winbox_port})`);
    if (hasMgmtWhitelist && (!cfg.ssh_lan_only || cfg.www_lan_only === false || !cfg.winbox_lan_only)) {
      enabledAdvancedTags.push('公网管理白名单 (mgmt_whitelist)');
    } else if (
      cfg.enable_mgmt_brute_force_guard !== false &&
      (!cfg.ssh_lan_only || !cfg.winbox_lan_only)
    ) {
      enabledAdvancedTags.push(
        `公网防爆破 (${cfg.mgmt_guard_window || '1m'}内${cfg.mgmt_guard_max_attempts || 4}次→封${cfg.mgmt_guard_ban_duration || '1h'})`,
      );
    }
  }
  if (cfg.mac_server_lan_only !== false || cfg.neighbor_discovery_lan_only !== false) {
    const items: string[] = [];
    if (cfg.mac_server_lan_only !== false) items.push('MAC管理');
    if (cfg.neighbor_discovery_lan_only !== false) items.push('邻居发现');
    enabledAdvancedTags.push(`${items.join('/')}仅限LAN`);
  }
  if (cfg.enable_ssh_config) {
    enabledAdvancedTags.push(`SSH 配置${cfg.ssh_public_key?.trim() ? ' + 公钥' : ''}`);
  }
  if (cfg.enable_firewall !== false) {
    enabledAdvancedTags.push('IPv4 基础防火墙');
  }
  if (cfg.enable_ddns !== false) {
    enabledAdvancedTags.push('IP Cloud DDNS');
  }
  if (cfg.enable_fasttrack !== false) {
    enabledAdvancedTags.push(`FastTrack${cfg.enable_ipv6 ? ' (IPv4+IPv6)' : ' (IPv4)'}`);
  }
  if (cfg.enable_ipv6) {
    enabledAdvancedTags.push(`IPv6 (${effectiveIPv6Interface(cfg)} → ${cfg.ipv6_pool_name || 'v6Pool'}/${cfg.ipv6_prefix_length || 64})`);
  }
  if (cfg.enable_upnp) enabledAdvancedTags.push('UPnP + 白名单');
  if (cfg.enable_log_filter !== false) {
    enabledAdvancedTags.push(`日志降噪 (${cfg.log_filter_topics || 'info,!fetch'})`);
  }
  if (cfg.enable_conntrack_tuning !== false) {
    enabledAdvancedTags.push(`UDP 超时 (${cfg.conntrack_udp_timeout || '10s'})`);
  }
  if (cfg.enable_email) enabledAdvancedTags.push(`Email (${cfg.email_host})`);
  if (cfg.enable_backup) {
    enabledAdvancedTags.push(`自动备份 (每 ${cfg.backup_interval || '3d'}${cfg.backup_include_rsc !== false ? ', .backup+.rsc' : ''})`);
  }
  if (cfg.enable_cf_ddns) {
    enabledAdvancedTags.push(`CF DDNS (${cfg.cf_ddns_domain || '未填域名'})`);
  }
  if (cfg.enable_lan_routes) {
    const cnt = (cfg.lan_routes?.length || 0) + (cfg.static_routes?.length || 0);
    enabledAdvancedTags.push(`旁路/静态路由 (${cnt} 条)`);
  }
  if (cfg.enable_modem_access && wanMode === 'pppoe') {
    enabledAdvancedTags.push(`光猫访问 (${cfg.modem_interface_ip || '192.168.1.2/24'})`);
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-slate-100">第 5 步 · 汇总核对与生成 {scriptFilename}</h2>
          <p className="mt-1 text-xs text-slate-400">
            核对基础参数与已勾选的高级模块，一键生成重置初始化脚本或导出 .conf 备用。
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => onDownload('ros-setup.conf', renderSetupConf(cfg, true))}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-xs text-slate-200 hover:bg-slate-700"
            title="密码自动注释脱敏，适合备份或下次再导入"
          >
            <Download className="h-3.5 w-3.5" />
            导出脱敏 .conf
          </button>
          <button
            type="button"
            disabled={generating}
            onClick={onGenerate}
            className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-4 py-2 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-50"
          >
            <Play className="h-3.5 w-3.5" />
            {generating ? '生成中...' : `生成 ${scriptFilename}`}
          </button>
        </div>
      </div>

      <div className="grid gap-3 md:grid-cols-2">
        <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3.5 space-y-2 text-xs">
          <div className="font-semibold text-slate-200">基础配置摘要</div>
          <div className="space-y-1 font-mono text-[11px] text-slate-300">
            <div>
              <span className="text-slate-500">内网网段: </span>
              {cfg.subnet}{' '}
              {netCalc && (
                <span className="text-emerald-300">(管理 IP {netCalc.admin_ip})</span>
              )}
            </div>
            <div>
              <span className="text-slate-500">网桥 / DHCP 池: </span>
              {cfg.br_name} / {cfg.pool_name} ({cfg.lease_time || '1d'})
              {netCalc ? ` · ${netCalc.dhcp_range}` : ''}
            </div>
            <div>
              <span className="text-slate-500">时区 / NTP: </span>
              {cfg.enable_time_ntp !== false
                ? `${cfg.time_zone || 'Asia/Shanghai'}${cfg.enable_ntp !== false ? ' · NTP 已开启' : ' · NTP 关闭'}`
                : '已跳过'}
            </div>
            <div>
              <span className="text-slate-500">WAN 接入: </span>
              {wanMode === 'dhcp'
                ? `DHCP 客户端 (${effectiveWanEthName(cfg)})`
                : `PPPoE (${cfg.pppoe_name} @ ${effectiveWanEthName(cfg)}, 账号 ${cfg.pppoe_user || '未填'})`}
            </div>
            <div>
              <span className="text-slate-500">DHCP 下发 DNS: </span>
              {cfg.dhcp_dns?.trim() || `${netCalc ? netCalc.admin_ip.split('/')[0] : '路由器 IP'} (路由器缓存)`}
            </div>
            <div>
              <span className="text-slate-500">路由器上游 DNS / 缓存: </span>
              {cfg.dns_server} ({cfg.dns_cache_size || '10M'})
            </div>
            <div>
              <span className="text-slate-500">管理员账号: </span>
              {cfg.admin_user} ({cfg.admin_user_password ? '已设密码' : '未设密码'})
              {cfg.disable_default_admin !== false ? ' · 禁用默认 admin' : ''}
            </div>
          </div>
        </div>

        <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3.5 space-y-2 text-xs">
          <div className="font-semibold text-slate-200">
            已开启的高级模块 ({enabledAdvancedTags.length})
          </div>
          {enabledAdvancedTags.length === 0 ? (
            <p className="text-[11px] text-slate-500">仅生成基础配置，未开启任何高级模块。</p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {enabledAdvancedTags.map((tag) => (
                <span
                  key={tag}
                  className="rounded-md border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 font-mono text-[11px] text-sky-200"
                >
                  {tag}
                </span>
              ))}
            </div>
          )}
          {cfg.enable_services !== false && !hasMgmtWhitelist && cfg.www_lan_only === false && (
            <div className="flex items-start gap-1.5 pt-1 text-[11px] text-amber-300">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              Web 管理端口 ({cfg.www_port}) 当前允许公网访问；如只需内网管理，可在第 4 步勾选「仅允许内网 LAN」。
            </div>
          )}
          {cfg.enable_services !== false && !hasMgmtWhitelist && !cfg.winbox_lan_only && (
            <div className="flex items-start gap-1.5 pt-1 text-[11px] text-amber-300">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              Winbox 管理端口 ({cfg.winbox_port}) 当前允许公网访问；如只需内网管理，可在第 4 步勾选「仅允许内网 LAN」。
            </div>
          )}
        </div>
      </div>

      <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3.5 space-y-3 text-xs">
        <div className="font-semibold text-slate-200">部署与版本策略</div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label className="text-[11px] text-slate-400">目标 RouterOS 版本</label>
            <div className="mt-1">
              <Select
                size="sm"
                mono
                value={targetVer}
                onChange={(val) => onChange({ target_ros_version: val })}
                options={[
                  { value: '7.25', label: '7.25+（默认推荐）' },
                  { value: '7.22', label: '7.22+' },
                  { value: '7.18', label: '7.18+' },
                ]}
              />
            </div>
          </div>
          <div>
            <label className="text-[11px] text-slate-400">启动延时（秒）</label>
            <input
              type="number"
              min={0}
              max={300}
              value={cfg.startup_delay_sec ?? 10}
              onChange={(e) => {
                const n = Math.max(0, Math.min(300, Number(e.target.value) || 0));
                onChange({ startup_delay_sec: n });
              }}
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
            />
          </div>
          <div>
            <label className="text-[11px] text-slate-400">脚本文件名（.rsc）</label>
            <input
              value={cfg.script_filename ?? 'setup.rsc'}
              onChange={(e) => onChange({ script_filename: e.target.value })}
              onBlur={() => trimConfigField(cfg, 'script_filename', onChange)}
              placeholder="setup.rsc"
              className={`mt-1 w-full rounded-lg border bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-100 focus:outline-none ${
                scriptFilenameErr ? 'border-rose-500 focus:border-rose-400' : 'border-slate-700 focus:border-sky-500'
              }`}
            />
            {scriptFilenameErr && (
              <p className="mt-1 text-[11px] text-rose-400">{scriptFilenameErr}</p>
            )}
          </div>
          <div className="flex items-end pb-1">
            <label className="flex cursor-pointer items-center gap-2 text-[11px] text-slate-300">
              <input
                type="checkbox"
                checked={cfg.self_delete_script !== false}
                onChange={(e) => onChange({ self_delete_script: e.target.checked })}
                className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-950 accent-sky-500"
              />
              执行完自动删除 {scriptFilename}
            </label>
          </div>
        </div>
        <div className="rounded-lg border border-amber-500/25 bg-amber-500/5 px-3 py-2 text-[11px] leading-relaxed text-amber-200/90">
          <strong className="font-medium text-amber-200">请勿在下载或上传后手动改名：</strong>
          下载名、一次性投放、引导命令 <code className="text-amber-100">run-after-reset={scriptFilename}</code> 和脚本结尾自删命令都绑定此文件名。若自己改成别的名字，会导致：① 脚本结尾删不掉它，含明文密码与 Token 的文件会残留在路由器闪存；② 照抄引导命令执行重置时会因找不到脚本而卡在空配置状态（无 IP/账号，只能本地接网线用 MAC Winbox 救砖）。
        </div>
        <div className="space-y-1.5 rounded-lg border border-slate-800/90 bg-slate-900/60 p-2.5">
          <div className="text-[11px] font-medium text-slate-300">各版本生成差异对比</div>
          <div className="grid gap-1.5">
            {ROS_VERSION_DIFFS.map((item) => {
              const active = targetVer === item.version;
              return (
                <button
                  key={item.version}
                  type="button"
                  onClick={() => onChange({ target_ros_version: item.version })}
                  className={`flex flex-col gap-0.5 rounded-md border px-2.5 py-2 text-left transition sm:flex-row sm:items-center sm:justify-between ${
                    active
                      ? 'border-sky-500/50 bg-sky-500/10 text-slate-100'
                      : 'border-slate-800/80 bg-slate-950/40 text-slate-400 hover:border-slate-700 hover:text-slate-300'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[11px] font-semibold text-sky-300">
                      {item.label}
                    </span>
                    <span className="text-[11px]">{item.scriptBehavior}</span>
                  </div>
                  <span className="text-[11px] text-slate-400">{item.notes}</span>
                </button>
              );
            })}
          </div>
        </div>
        <p className="text-[11px] text-slate-500">
          核心配置（网口/WAN/防火墙/管理员）优先直执行并记录日志；选装模块独立包裹{' '}
          <code className="text-slate-400">:do ... on-error</code> 容错。
        </p>
      </div>
    </div>
  );
};
