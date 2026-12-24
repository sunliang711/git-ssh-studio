import React from 'react';
import { AlertTriangle } from 'lucide-react';
import type { ROSSetupConfig } from '../../types/api';
import { StatusBadge } from '../StatusBadge';
import { SecurityFirewallFields } from './SecurityFirewallFields';
import {
  EmailFields,
  IPv6Fields,
} from './SetupAdvancedFields';
import {
  ConntrackFields,
  LoggingFields,
  SSHConfigFields,
} from './SetupExtraFields';
import { BackupFields, CFDDNSFields } from './SetupOpsFields';
import { LanRoutesFields } from './SetupRoutesFields';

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

interface SetupWizardAdvancedStepProps {
  cfg: ROSSetupConfig;
  onChange: (patch: Partial<ROSSetupConfig>) => void;
  onNotify: (tone: 'ok' | 'error', text: string) => void;
}

export const SetupWizardAdvancedStep: React.FC<SetupWizardAdvancedStepProps> = ({
  cfg,
  onChange,
  onNotify,
}) => {
  const activeSecurityParts: string[] = [];
  if (cfg.enable_services !== false) activeSecurityParts.push('服务端口');
  if (cfg.enable_firewall !== false) activeSecurityParts.push('IPv4 防火墙');
  if (cfg.enable_fasttrack !== false) activeSecurityParts.push('FastTrack');
  if (cfg.enable_upnp) activeSecurityParts.push('UPnP');

  return (
  <div className="space-y-4">
    <div>
      <h2 className="text-base font-semibold text-slate-100">第 4 步 · 高级选装包（按需开关）</h2>
      <p className="mt-1 text-xs text-slate-400">
        服务端口、防火墙、FastTrack 与 UPnP 统一按整块先清后建；其余每一项可按需开关。
      </p>
    </div>

    <div className="rounded-xl border border-sky-500/40 bg-slate-900/80">
      <div className="flex flex-wrap items-center justify-between gap-3 p-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-sm font-semibold text-slate-100">服务端口、防火墙、FastTrack 与 UPnP</span>
            <StatusBadge tone="info">统一整块构建</StatusBadge>
          </div>
          <p className="mt-0.5 text-xs text-slate-400">
            集中管理服务端口/白名单/防爆破、IPv4 防火墙、FastTrack 加速与 UPnP，全量脚本与单模块片段保持完全一致
          </p>
        </div>
        <StatusBadge tone={activeSecurityParts.length > 0 ? 'ok' : 'info'}>
          {activeSecurityParts.length > 0 ? `已启用: ${activeSecurityParts.join(' / ')}` : '全部跳过'}
        </StatusBadge>
      </div>
      <div className="border-t border-slate-800/80 p-4">
        <SecurityFirewallFields cfg={cfg} onChange={onChange} />
      </div>
    </div>

    <AdvancedToggleCard
      title="MikroTik IP Cloud DDNS 与云校时"
      desc="开启自带免费域名解析（ddns-enabled=yes, 2m 刷新）与自动校时（update-time=yes）"
      enabled={cfg.enable_ddns !== false}
      onToggle={(v) => onChange({ enable_ddns: v })}
      badge="推荐开启"
    >
      <div className="rounded-lg border border-slate-800 bg-slate-950/50 p-3 text-xs text-slate-300">
        执行 <code className="text-sky-300">/ip cloud set ddns-enabled=yes ddns-update-interval=2m update-time=yes</code>
      </div>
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

    <AdvancedToggleCard
      title="跨网段旁路路由与静态路由（Option 121 + Notrack + /ip route）"
      desc="自动编码 DHCP Option 121（含默认路由兜底）、下发主路由静态路由，并添加 raw notrack 防非对称丢包"
      enabled={Boolean(cfg.enable_lan_routes)}
      onToggle={(v) => onChange({ enable_lan_routes: v })}
      badge="旁路互通"
    >
      <LanRoutesFields cfg={cfg} onChange={onChange} />
    </AdvancedToggleCard>
  </div>
  );
};
