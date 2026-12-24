import React from 'react';
import { AlertTriangle } from 'lucide-react';
import type { ROSSetupConfig } from '../../types/api';
import { SecurityFirewallFields } from './SecurityFirewallFields';
import { EmailFields, IPv6Fields } from './SetupAdvancedFields';
import { ConntrackFields, LoggingFields, SSHConfigFields } from './SetupExtraFields';
import { BackupFields, CFDDNSFields } from './SetupOpsFields';
import { LanRoutesFields } from './SetupRoutesFields';
import { countRoutes, describeIPv6 } from './setupSummary';
import { SetupToggleCard } from './SetupToggleCard';
import type { SetupIssue } from './setupValidation';

interface SetupWizardAdvancedStepProps {
  cfg: ROSSetupConfig;
  onChange: (patch: Partial<ROSSetupConfig>) => void;
  onNotify: (tone: 'ok' | 'error', text: string) => void;
  /** 需要就地提示的未补全项。 */
  issues: SetupIssue[];
}

const Group: React.FC<{ title: string; desc?: string; children: React.ReactNode }> = ({
  title,
  desc,
  children,
}) => (
  <section className="space-y-3">
    <div className="flex flex-wrap items-baseline gap-x-2">
      <h3 className="text-sm font-medium text-slate-200">{title}</h3>
      {desc && <p className="text-[11px] text-slate-500">{desc}</p>}
    </div>
    {children}
  </section>
);

export const SetupWizardAdvancedStep: React.FC<SetupWizardAdvancedStepProps> = ({
  cfg,
  onChange,
  onNotify,
  issues,
}) => {
  const issuesOf = (name: string) => issues.filter((i) => i.target === name).map((i) => i.message);

  return (
    <div className="space-y-6">
      <Group title="安全与访问" desc="只重建本工具管理的规则，不影响手工规则">
        <SecurityFirewallFields cfg={cfg} onChange={onChange} />
      </Group>

      <Group title="网络">
        <SetupToggleCard
          name="ipv6"
          title="IPv6"
          desc="向运营商申请前缀并下发给内网设备，附带基础防火墙"
          enabled={Boolean(cfg.enable_ipv6)}
          onToggle={(v) => onChange({ enable_ipv6: v })}
          summary={describeIPv6(cfg)}
        >
          <IPv6Fields cfg={cfg} onChange={onChange} />
        </SetupToggleCard>

        <SetupToggleCard
          name="ddns"
          title="MikroTik 自带 DDNS 与云校时"
          desc="免费获得一个跟随公网 IP 变化的域名（推荐开启）"
          enabled={cfg.enable_ddns !== false}
          onToggle={(v) => onChange({ enable_ddns: v })}
          summary="每 2 分钟刷新"
        >
          <p className="text-xs text-slate-300">
            无需填写参数，将执行{' '}
            <code className="text-sky-300">
              /ip cloud set ddns-enabled=yes ddns-update-interval=2m update-time=yes
            </code>
          </p>
        </SetupToggleCard>

        <SetupToggleCard
          name="cf_ddns"
          title="Cloudflare DDNS"
          desc="把公网 IPv4 / IPv6 地址更新到自己的域名，每日再直查一次校准"
          enabled={Boolean(cfg.enable_cf_ddns)}
          onToggle={(v) => onChange({ enable_cf_ddns: v })}
          summary={cfg.cf_ddns_domain}
          issues={issuesOf('cf_ddns')}
        >
          <CFDDNSFields cfg={cfg} onChange={onChange} />
        </SetupToggleCard>

        <SetupToggleCard
          name="lan_routes"
          title="旁路路由与静态路由"
          desc="让内网设备经另一台网关访问指定网段（DHCP Option 121 + 静态路由）"
          enabled={Boolean(cfg.enable_lan_routes)}
          onToggle={(v) => onChange({ enable_lan_routes: v })}
          summary={`${countRoutes(cfg)} 条路由`}
          issues={issuesOf('lan_routes')}
        >
          <LanRoutesFields cfg={cfg} onChange={onChange} />
        </SetupToggleCard>

        <SetupToggleCard
          name="conntrack"
          title="连接跟踪 UDP 超时"
          desc="更快回收空闲的单向 UDP 会话"
          enabled={cfg.enable_conntrack_tuning !== false}
          onToggle={(v) => onChange({ enable_conntrack_tuning: v })}
          summary={cfg.conntrack_udp_timeout || '10s'}
        >
          <ConntrackFields cfg={cfg} onChange={onChange} />
        </SetupToggleCard>
      </Group>

      <Group title="运维">
        <SetupToggleCard
          name="ssh"
          title="SSH 公钥与参数"
          desc="为管理员导入公钥实现免密登录，并设置主机密钥算法"
          enabled={Boolean(cfg.enable_ssh_config)}
          onToggle={(v) => onChange({ enable_ssh_config: v })}
          summary={cfg.ssh_public_key?.trim() ? '已填写公钥' : '未填写公钥'}
          issues={issuesOf('ssh')}
        >
          <SSHConfigFields cfg={cfg} onChange={onChange} />
        </SetupToggleCard>

        <SetupToggleCard
          name="logging"
          title="日志降噪"
          desc="过滤 DDNS 等定时请求产生的刷屏日志"
          enabled={cfg.enable_log_filter !== false}
          onToggle={(v) => onChange({ enable_log_filter: v })}
          summary={cfg.log_filter_topics || 'info,!fetch'}
        >
          <LoggingFields cfg={cfg} onChange={onChange} />
        </SetupToggleCard>

        <SetupToggleCard
          name="email"
          title="Email 邮件通知"
          desc="配置发信服务器与发件账号，自动备份依赖此项"
          enabled={Boolean(cfg.enable_email)}
          onToggle={(v) => {
            onChange({ enable_email: v });
            if (!v && cfg.enable_backup) {
              onNotify('error', '「自动备份」依赖 Email 发送备份文件，关闭后备份将无法发出');
            }
          }}
          summary={[cfg.email_host, cfg.email_user].filter(Boolean).join(' · ')}
          issues={issuesOf('email')}
        >
          <EmailFields cfg={cfg} onChange={onChange} />
        </SetupToggleCard>

        <SetupToggleCard
          name="backup"
          title="自动备份"
          desc="定期备份配置并通过邮件发送，发送后清理临时文件"
          enabled={Boolean(cfg.enable_backup)}
          onToggle={(v) => {
            if (v && !cfg.enable_email) {
              onChange({ enable_backup: true, enable_email: true });
              onNotify('ok', '自动备份依赖邮件发送，已同步开启「Email 邮件通知」');
            } else {
              onChange({ enable_backup: v });
            }
          }}
          summary={`每 ${cfg.backup_interval || '3d'}${cfg.backup_include_rsc !== false ? ' · .backup + .rsc' : ' · .backup'}`}
          issues={issuesOf('backup')}
        >
          {!cfg.enable_email && (
            <div className="flex items-start gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>未开启「Email 邮件通知」，备份发不出去，且本地临时文件会被清理。</span>
            </div>
          )}
          <BackupFields cfg={cfg} onChange={onChange} />
        </SetupToggleCard>
      </Group>
    </div>
  );
};
