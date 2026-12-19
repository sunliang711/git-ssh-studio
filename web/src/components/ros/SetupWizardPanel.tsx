import React, { useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  Copy,
  Download,
  FileCode2,
  FastForward,
  Play,
} from 'lucide-react';
import type { ROSSetupConfig, ROSSetupResult } from '../../types/api';
import { StatusBadge } from '../StatusBadge';
import { Select } from '../Select';
import { AdminFields, LanDhcpFields, TimeNTPFields, WanFields } from './SetupBasicFields';
import {
  EmailFields,
  FastTrackFields,
  FirewallFields,
  IPv6Fields,
  ServicesFields,
} from './SetupAdvancedFields';
import {
  ConntrackFields,
  LoggingFields,
  SSHConfigFields,
  UPnPFields,
} from './SetupExtraFields';
import { BackupFields, CFDDNSFields } from './SetupOpsFields';
import { SetupOneTimeDropPanel } from './SetupOneTimeDropPanel';
import {
  effectiveIPv6Interface,
  effectiveWanEthName,
  previewIPv4Network,
  renderSetupConf,
} from './setupTypes';

interface SetupWizardPanelProps {
  cfg: ROSSetupConfig;
  onChange: (patch: Partial<ROSSetupConfig>) => void;
  result: ROSSetupResult | null;
  generating: boolean;
  onGenerate: () => Promise<boolean>;
  onCopy: (text: string, label: string) => void;
  onDownload: (filename: string, content: string) => void;
  onNotify: (tone: 'ok' | 'error', text: string) => void;
}

const STEPS = [
  { id: 0, label: '内网、DHCP 与时间', tag: '基础' },
  { id: 1, label: '外网接入 (WAN)', tag: '基础' },
  { id: 2, label: '管理员账号', tag: '基础' },
  { id: 3, label: '高级选装包', tag: '高级' },
  { id: 4, label: '汇总与生成', tag: '交付' },
];

interface ToggleCardProps {
  title: string;
  desc: string;
  enabled: boolean;
  onToggle: (next: boolean) => void;
  badge?: string;
  children: React.ReactNode;
}

const AdvancedToggleCard: React.FC<ToggleCardProps> = ({
  title,
  desc,
  enabled,
  onToggle,
  badge,
  children,
}) => (
  <div
    className={`rounded-xl border transition ${
      enabled
        ? 'border-sky-500/40 bg-slate-900/80'
        : 'border-slate-800 bg-slate-950/40 opacity-80'
    }`}
  >
    <div className="flex flex-wrap items-center justify-between gap-3 p-4">
      <label className="flex cursor-pointer items-center gap-3">
        <input
          type="checkbox"
          checked={enabled}
          onChange={(e) => onToggle(e.target.checked)}
          className="h-4 w-4 rounded border-slate-600 bg-slate-950 accent-sky-500"
        />
        <div>
          <div className="flex items-center gap-2">
            <span className="text-sm font-semibold text-slate-100">{title}</span>
            {badge &&
              (enabled ? (
                <StatusBadge tone="info">{badge}</StatusBadge>
              ) : (
                <span className="inline-flex items-center rounded-full border border-slate-700 bg-slate-800/70 px-2 py-0.5 text-[11px] font-medium text-slate-400">
                  {badge}
                </span>
              ))}
          </div>
          <p className="mt-0.5 text-xs text-slate-400">{desc}</p>
        </div>
      </label>
      {enabled ? (
        <StatusBadge tone="ok">已开启</StatusBadge>
      ) : (
        <span className="inline-flex items-center rounded-full border border-slate-700 bg-slate-800/60 px-2 py-0.5 text-[11px] font-medium text-slate-400">
          已跳过
        </span>
      )}
    </div>
    {enabled && <div className="border-t border-slate-800/80 p-4">{children}</div>}
  </div>
);

export const SetupWizardPanel: React.FC<SetupWizardPanelProps> = ({
  cfg,
  onChange,
  result,
  generating,
  onGenerate,
  onCopy,
  onDownload,
  onNotify,
}) => {
  const [step, setStep] = useState(0);
  const netPreview = previewIPv4Network(
    cfg.subnet,
    cfg.router_ip,
    cfg.dhcp_gateway,
    cfg.dhcp_pool_start,
    cfg.dhcp_pool_end,
  );
  const wanMode = cfg.wan_mode || 'pppoe';

  const validateStep = (targetStep: number): string | null => {
    if (targetStep === 0 && !netPreview.calc) {
      return netPreview.error || '请填写有效的 IPv4 网段';
    }
    if (targetStep === 1 && wanMode === 'pppoe') {
      if (!cfg.pppoe_user.trim()) return 'PPPoE 模式下请填写宽带用户名';
      if (!cfg.pppoe_password) return 'PPPoE 模式下请填写宽带密码';
    }
    if (targetStep === 2) {
      if (!cfg.admin_user_password) return '请先填写管理员密码';
    }
    if (targetStep === 3) {
      if (cfg.enable_email && (!cfg.email_host.trim() || !cfg.email_user.trim() || !cfg.email_password)) {
        return '已开启 Email 通知，请补全 SMTP 服务器、发件邮箱和授权码';
      }
      if (cfg.enable_backup) {
        if (!(cfg.backup_email_to || '').trim() && !cfg.email_user.trim()) {
          return '已开启自动备份，请填写备份收件邮箱或发件邮箱';
        }
        if (cfg.backup_encrypt && !cfg.backup_password) {
          return '已开启 .backup 加密，请填写备份加密密码';
        }
      }
      if (cfg.enable_cf_ddns) {
        if (!(cfg.cf_ddns_domain || '').trim()) {
          return '已开启 Cloudflare DDNS，请填写完整域名';
        }
        if (cfg.cf_ddns_record_v4 === false && cfg.cf_ddns_record_v6 === false) {
          return 'Cloudflare DDNS 至少需启用 IPv4 (A) 或 IPv6 (AAAA) 之一';
        }
      }
      if (cfg.enable_ssh_config && (cfg.ssh_public_key || '').includes('\n')) {
        return 'SSH 公钥必须为单行 OpenSSH 格式';
      }
    }
    return null;
  };

  const handleNext = () => {
    const err = validateStep(step);
    if (err) {
      onNotify('error', err);
      return;
    }
    setStep((s) => Math.min(STEPS.length - 1, s + 1));
  };

  const handleSkipAdvancedAndGenerate = async () => {
    for (const s of [0, 1, 2]) {
      const err = validateStep(s);
      if (err) {
        setStep(s);
        onNotify('error', err);
        return;
      }
    }
    setStep(4);
    await onGenerate();
  };

  const handleRunGenerate = async () => {
    for (const s of [0, 1, 2, 3]) {
      const err = validateStep(s);
      if (err) {
        setStep(s);
        onNotify('error', err);
        return;
      }
    }
    await onGenerate();
  };

  const enabledAdvancedTags: string[] = [];
  if (cfg.enable_services !== false) enabledAdvancedTags.push(`服务端口 (SSH:${cfg.ssh_port} / WWW:${cfg.www_port} / Winbox:${cfg.winbox_port})`);
  if (cfg.enable_ssh_config) enabledAdvancedTags.push(`SSH 配置${cfg.ssh_public_key?.trim() ? ' + 公钥' : ''}`);
  if (cfg.enable_firewall !== false) enabledAdvancedTags.push(`IPv4 基础防火墙${cfg.enable_ddns !== false ? ' + DDNS' : ''}`);
  if (cfg.enable_fasttrack !== false) enabledAdvancedTags.push(`FastTrack${cfg.enable_ipv6 ? ' (IPv4+IPv6)' : ' (IPv4)'}`);
  if (cfg.enable_ipv6) enabledAdvancedTags.push(`IPv6 (${effectiveIPv6Interface(cfg)} → ${cfg.ipv6_pool_name || 'v6Pool'}/${cfg.ipv6_prefix_length || 64})`);
  if (cfg.enable_upnp) enabledAdvancedTags.push('UPnP + 白名单');
  if (cfg.enable_log_filter !== false) enabledAdvancedTags.push(`日志降噪 (${cfg.log_filter_topics || 'info,!fetch'})`);
  if (cfg.enable_conntrack_tuning !== false) enabledAdvancedTags.push(`UDP 超时 (${cfg.conntrack_udp_timeout || '10s'})`);
  if (cfg.enable_email) enabledAdvancedTags.push(`Email (${cfg.email_host})`);
  if (cfg.enable_backup) enabledAdvancedTags.push(`自动备份 (每 ${cfg.backup_interval || '3d'}${cfg.backup_include_rsc !== false ? ', .backup+.rsc' : ''})`);
  if (cfg.enable_cf_ddns) enabledAdvancedTags.push(`CF DDNS (${cfg.cf_ddns_domain || '未填域名'})`);

  return (
    <div className="space-y-5">
      {/* Stepper bar */}
      <nav className="grid gap-2 rounded-xl border border-slate-800 bg-slate-900/60 p-3 sm:grid-cols-5">
        {STEPS.map((item) => {
          const active = item.id === step;
          const passed = item.id < step;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setStep(item.id)}
              className={`flex items-center gap-2.5 rounded-lg border px-3 py-2 text-left transition ${
                active
                  ? 'border-sky-500 bg-sky-500/15 text-slate-100'
                  : passed
                    ? 'border-slate-800 bg-slate-950/60 text-slate-200 hover:border-slate-700'
                    : 'border-slate-800/60 bg-slate-950/30 text-slate-400 hover:border-slate-700 hover:text-slate-200'
              }`}
            >
              <span
                className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${
                  active
                    ? 'bg-sky-500 text-white'
                    : passed
                      ? 'bg-emerald-500/20 text-emerald-300'
                      : 'bg-slate-800 text-slate-400'
                }`}
              >
                {passed ? <Check className="h-3.5 w-3.5" /> : item.id + 1}
              </span>
              <div className="min-w-0">
                <div className="truncate text-xs font-medium">{item.label}</div>
                <div className="text-[10px] text-slate-500">{item.tag}</div>
              </div>
            </button>
          );
        })}
      </nav>

      {/* Step body */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-5 space-y-5">
        {step === 0 && (
          <>
            <div>
              <h2 className="text-base font-semibold text-slate-100">第 1 步 · 内网、DHCP 与时间（基础）</h2>
              <p className="mt-1 text-xs text-slate-400">
                配置局域网网段、DNS、DHCP 地址池范围与租期、WAN 物理口号，以及系统时区和 NTP 自动对时。
              </p>
            </div>
            <LanDhcpFields cfg={cfg} onChange={onChange} />
            <div className="rounded-xl border border-slate-800 bg-slate-950/40 p-4 space-y-2">
              <div className="text-xs font-semibold text-slate-200">时区与 NTP 对时</div>
              <TimeNTPFields cfg={cfg} onChange={onChange} />
            </div>
          </>
        )}

        {step === 1 && (
          <>
            <div>
              <h2 className="text-base font-semibold text-slate-100">第 2 步 · 外网接入 WAN（基础）</h2>
              <p className="mt-1 text-xs text-slate-400">
                选择 RouterOS 的上网方式：光猫桥接选 PPPoE 拨号，光猫/上级路由已拨号选 DHCP 客户端。
              </p>
            </div>
            <WanFields cfg={cfg} onChange={onChange} />
          </>
        )}

        {step === 2 && (
          <>
            <div>
              <h2 className="text-base font-semibold text-slate-100">第 3 步 · 管理员账号（基础）</h2>
              <p className="mt-1 text-xs text-slate-400">
                创建拥有完整权限的管理账号并禁用默认 admin；至此基础配置已全部完成。
              </p>
            </div>
            <AdminFields cfg={cfg} onChange={onChange} />
          </>
        )}

        {step === 3 && (
          <div className="space-y-4">
            <div>
              <h2 className="text-base font-semibold text-slate-100">第 4 步 · 高级选装包（按需开关）</h2>
              <p className="mt-1 text-xs text-slate-400">
                每一项都是独立模块：开启才生成对应 RouterOS 命令，关闭则保持干净跳过。
              </p>
            </div>

            <AdvancedToggleCard
              title="常见服务端口与访问策略"
              desc="统一调整 SSH / Web / Winbox 端口、设置仅内网或公网放行，并禁用 telnet/ftp/api"
              enabled={cfg.enable_services !== false}
              onToggle={(v) => onChange({ enable_services: v })}
              badge="推荐开启"
            >
              <ServicesFields cfg={cfg} onChange={onChange} />
            </AdvancedToggleCard>

            <AdvancedToggleCard
              title="IPv4 基础防火墙与 IP Cloud DDNS"
              desc="创建 LAN 地址列表、拦截非授权 input 流量，可选开启 MikroTik DDNS 与校时"
              enabled={cfg.enable_firewall !== false}
              onToggle={(v) => onChange({ enable_firewall: v })}
              badge="推荐开启"
            >
              <FirewallFields cfg={cfg} onChange={onChange} />
            </AdvancedToggleCard>

            <AdvancedToggleCard
              title="FastTrack 硬件/转发加速"
              desc="开启 forward 链 fasttrack-connection（同时开启 IPv6 时自动附带 fasttrack6）"
              enabled={cfg.enable_fasttrack !== false}
              onToggle={(v) => onChange({ enable_fasttrack: v })}
              badge="推荐开启"
            >
              <FastTrackFields cfg={cfg} />
            </AdvancedToggleCard>

            <AdvancedToggleCard
              title="IPv6（DHCPv6 前缀委派 PD + SLAAC + 基础防火墙）"
              desc="基于 shros (RouterOS 7.25.3) 实测配置：申请前缀 → 下发 LAN → 自动建立 bad_ipv6 与防护规则"
              enabled={Boolean(cfg.enable_ipv6)}
              onToggle={(v) => onChange({ enable_ipv6: v })}
              badge="RouterOS 7"
            >
              <IPv6Fields cfg={cfg} onChange={onChange} />
            </AdvancedToggleCard>

            <AdvancedToggleCard
              title="SSH 公钥与 SSH 参数"
              desc="为管理员导入 OpenSSH 公钥免密登录，并设置 host-key-type 与 known-hosts-validation"
              enabled={Boolean(cfg.enable_ssh_config)}
              onToggle={(v) => onChange({ enable_ssh_config: v })}
            >
              <SSHConfigFields cfg={cfg} onChange={onChange} />
            </AdvancedToggleCard>

            <AdvancedToggleCard
              title="UPnP 开关与白名单"
              desc="开启 /ip upnp、绑定内外网接口，并把允许使用 UPnP 的内网设备写入 upnplist"
              enabled={Boolean(cfg.enable_upnp)}
              onToggle={(v) => onChange({ enable_upnp: v })}
            >
              <UPnPFields cfg={cfg} onChange={onChange} />
            </AdvancedToggleCard>

            <AdvancedToggleCard
              title="日志降噪"
              desc="把内存 info 日志改为 info,!fetch，避免 DDNS 等高频 fetch 请求刷屏日志"
              enabled={cfg.enable_log_filter !== false}
              onToggle={(v) => onChange({ enable_log_filter: v })}
              badge="默认开启"
            >
              <LoggingFields cfg={cfg} onChange={onChange} />
            </AdvancedToggleCard>

            <AdvancedToggleCard
              title="连接跟踪 UDP 超时"
              desc="调整 /ip firewall connection tracking 的 udp-timeout（默认 10s，仅影响半开单向会话）"
              enabled={cfg.enable_conntrack_tuning !== false}
              onToggle={(v) => onChange({ enable_conntrack_tuning: v })}
              badge="默认开启"
            >
              <ConntrackFields cfg={cfg} onChange={onChange} />
            </AdvancedToggleCard>

            <AdvancedToggleCard
              title="Email 邮件通知"
              desc="配置 /tool e-mail 的 SMTP 服务器、端口/TLS 与发件账号"
              enabled={Boolean(cfg.enable_email)}
              onToggle={(v) => {
                onChange({ enable_email: v });
                if (!v && cfg.enable_backup) {
                  onNotify('error', '「自动备份」依赖 Email 发送备份文件，关闭后备份将无法发出');
                }
              }}
            >
              <EmailFields cfg={cfg} onChange={onChange} />
            </AdvancedToggleCard>

            <AdvancedToggleCard
              title="自动备份（Backup + Scheduler）"
              desc="定期保存 .backup（可选加密与附带 .rsc 文本配置），邮件发送后自动清理临时文件"
              enabled={Boolean(cfg.enable_backup)}
              badge="依赖 Email"
              onToggle={(v) => {
                if (v && !cfg.enable_email) {
                  onChange({ enable_backup: true, enable_email: true });
                  onNotify('ok', '自动备份依赖邮件发送，已同步开启「Email 邮件通知」');
                } else {
                  onChange({ enable_backup: v });
                }
              }}
            >
              {!cfg.enable_email && (
                <div className="mb-3 flex items-start gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>当前未开启「Email 邮件通知」，备份脚本发不出邮件且会清理本地临时文件。</span>
                </div>
              )}
              <BackupFields cfg={cfg} onChange={onChange} />
            </AdvancedToggleCard>

            <AdvancedToggleCard
              title="Cloudflare DDNS（A/AAAA 双栈 + 兜底校准）"
              desc="凭据通过 cf-ddns-env 与全局变量分离；快检走本地 address-list 缓存，每日直查 CF API 校准"
              enabled={Boolean(cfg.enable_cf_ddns)}
              onToggle={(v) => onChange({ enable_cf_ddns: v })}
            >
              <CFDDNSFields cfg={cfg} onChange={onChange} />
            </AdvancedToggleCard>
          </div>
        )}

        {step === 4 && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-slate-100">第 5 步 · 汇总核对与生成 setup.rsc</h2>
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
                  onClick={() => void handleRunGenerate()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-4 py-2 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-50"
                >
                  <Play className="h-3.5 w-3.5" />
                  {generating ? '生成中...' : '生成 setup.rsc'}
                </button>
              </div>
            </div>

            {/* Summary cards */}
            <div className="grid gap-3 md:grid-cols-2">
              <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3.5 space-y-2 text-xs">
                <div className="font-semibold text-slate-200">基础配置摘要</div>
                <div className="space-y-1 font-mono text-[11px] text-slate-300">
                  <div>
                    <span className="text-slate-500">内网网段: </span>
                    {cfg.subnet}{' '}
                    {netPreview.calc && (
                      <span className="text-emerald-300">(管理 IP {netPreview.calc.admin_ip})</span>
                    )}
                  </div>
                  <div>
                    <span className="text-slate-500">网桥 / DHCP 池: </span>
                    {cfg.br_name} / {cfg.pool_name} ({cfg.lease_time || '1d'})
                    {netPreview.calc ? ` · ${netPreview.calc.dhcp_range}` : ''}
                  </div>
                  <div>
                    <span className="text-slate-500">时区 / NTP: </span>
                    {cfg.enable_time_ntp !== false
                      ? `${cfg.time_zone || 'Asia/Shanghai'}${cfg.enable_ntp !== false ? ` · NTP 已开启` : ' · NTP 关闭'}`
                      : '已跳过'}
                  </div>
                  <div>
                    <span className="text-slate-500">WAN 接入: </span>
                    {wanMode === 'dhcp'
                      ? `DHCP 客户端 (${effectiveWanEthName(cfg)})`
                      : `PPPoE (${cfg.pppoe_name} @ ${effectiveWanEthName(cfg)}, 账号 ${cfg.pppoe_user || '未填'})`}
                  </div>
                  <div>
                    <span className="text-slate-500">DNS / 缓存: </span>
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
                {cfg.enable_services !== false && cfg.www_lan_only === false && (
                  <div className="flex items-start gap-1.5 pt-1 text-[11px] text-amber-300">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    Web 管理端口 ({cfg.www_port}) 当前允许公网访问；如只需内网管理，可在第 4 步勾选「仅允许内网 LAN」。
                  </div>
                )}
                {cfg.enable_services !== false && !cfg.winbox_lan_only && (
                  <div className="flex items-start gap-1.5 pt-1 text-[11px] text-amber-300">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    Winbox 管理端口 ({cfg.winbox_port}) 当前允许公网访问；如只需内网管理，可在第 4 步勾选「仅允许内网 LAN」。
                  </div>
                )}
              </div>
            </div>

            <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3.5 space-y-3 text-xs">
              <div className="font-semibold text-slate-200">部署与版本策略</div>
                <div className="grid gap-3 sm:grid-cols-3">
                  <div>
                    <label className="text-[11px] text-slate-400">目标 RouterOS 版本</label>
                    <div className="mt-1">
                      <Select
                        size="sm"
                        mono
                        value={cfg.target_ros_version || '7.22'}
                        onChange={(val) => onChange({ target_ros_version: val })}
                        options={[
                          { value: '7.18', label: '7.18+' },
                          { value: '7.22', label: '7.22+（推荐）' },
                          { value: '7.25', label: '7.25+' },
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
                  <div className="flex items-end pb-1">
                    <label className="flex cursor-pointer items-center gap-2 text-[11px] text-slate-300">
                      <input
                        type="checkbox"
                        checked={cfg.self_delete_script !== false}
                        onChange={(e) => onChange({ self_delete_script: e.target.checked })}
                        className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-950 accent-sky-500"
                      />
                      执行完自动删除 setup.rsc
                    </label>
                  </div>
                </div>
                <p className="text-[11px] text-slate-500">
                  核心配置（网口/WAN/防火墙/管理员）优先直执行并记录日志；选装模块独立包裹 <code className="text-slate-400">:do ... on-error</code> 容错。
                </p>
            </div>
          </div>
        )}

        {/* Wizard footer navigation */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-800 pt-4">
          <button
            type="button"
            disabled={step === 0}
            onClick={() => setStep((s) => Math.max(0, s - 1))}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs text-slate-200 hover:bg-slate-700 disabled:opacity-40"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            上一步
          </button>

          <div className="flex flex-wrap items-center gap-2">
            {step === 2 && (
              <button
                type="button"
                disabled={generating}
                onClick={() => void handleSkipAdvancedAndGenerate()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3.5 py-2 text-xs font-medium text-emerald-200 hover:bg-emerald-500/20 disabled:opacity-50"
              >
                <FastForward className="h-3.5 w-3.5" />
                跳过高级，直接生成
              </button>
            )}
            {step < STEPS.length - 1 ? (
              <button
                type="button"
                onClick={handleNext}
                className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-4 py-2 text-xs font-medium text-white hover:bg-sky-500"
              >
                下一步
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            ) : (
              <button
                type="button"
                disabled={generating}
                onClick={() => void handleRunGenerate()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-4 py-2 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-50"
              >
                <Play className="h-3.5 w-3.5" />
                {generating ? '生成中...' : '重新生成 setup.rsc'}
              </button>
            )}
          </div>
        </div>
      </section>

      {/* Output script */}
      {result && (
        <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <FileCode2 className="h-4 w-4 text-sky-400" />
              <h2 className="text-base font-semibold text-slate-100">生成的完整初始化脚本 (setup.rsc)</h2>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => onCopy(result.script, 'setup.rsc')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-700"
              >
                <Copy className="h-3.5 w-3.5" />
                复制脚本
              </button>
              <button
                type="button"
                onClick={() => onDownload('setup.rsc', result.script)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-700"
              >
                <Download className="h-3.5 w-3.5" />
                下载 setup.rsc
              </button>
            </div>
          </div>

          <div className="grid gap-2 rounded-lg border border-slate-800 bg-slate-950/70 p-3 font-mono text-xs sm:grid-cols-3">
            <div>
              <span className="text-slate-500">adminIP: </span>
              <span className="text-emerald-300">{result.network.admin_ip}</span>
            </div>
            <div>
              <span className="text-slate-500">gateway: </span>
              <span className="text-slate-200">{result.network.gateway}</span>
            </div>
            <div>
              <span className="text-slate-500">dhcpRange: </span>
              <span className="text-slate-200">{result.network.dhcp_range}</span>
            </div>
          </div>

          {result.warnings && result.warnings.length > 0 && (
            <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200 space-y-1.5">
              <div className="font-semibold">生成前联动与安全检查（{result.warnings.length} 项提醒）</div>
              {result.warnings.map((w, idx) => (
                <div key={idx} className="flex items-start gap-1.5">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{w}</span>
                </div>
              ))}
            </div>
          )}

          <pre className="max-h-[28rem] overflow-auto rounded-lg border border-slate-800 bg-slate-950 p-4 font-mono text-xs leading-5 text-slate-200">
            {result.script}
          </pre>

          <SetupOneTimeDropPanel
            script={result.script}
            onCopy={onCopy}
            onNotify={onNotify}
          />

          <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3.5 text-xs text-slate-300 space-y-1.5">
            <div className="font-medium text-slate-200">方式二：手动导入与重置步骤（保留）</div>
            <div className="font-mono text-[11px] text-slate-400">
              1. 临时开启静态服务：python3 -m http.server 18080
            </div>
            <div className="font-mono text-[11px] text-slate-400">
              2. 在 RouterOS 拉取：/tool fetch url=&quot;http://HOST_IP:18080/setup.rsc&quot; mode=http dst-path=setup.rsc
            </div>
            <div className="font-mono text-[11px] text-slate-400">
              3. 重置并自动执行：/system/reset-configuration no-defaults=yes skip-backup=yes run-after-reset=setup.rsc
            </div>
          </div>
        </section>
      )}
    </div>
  );
};
