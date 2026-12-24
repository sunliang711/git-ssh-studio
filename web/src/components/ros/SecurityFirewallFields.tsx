import React from 'react';
import type { ROSSetupConfig } from '../../types/api';
import { FastTrackFields, FirewallFields, ServicesFields } from './SetupAdvancedFields';
import { UPnPFields } from './SetupExtraFields';
import { describeServicePorts } from './setupSummary';
import { SetupToggleCard } from './SetupToggleCard';

interface SecurityFirewallFieldsProps {
  cfg: ROSSetupConfig;
  onChange: (patch: Partial<ROSSetupConfig>) => void;
  snippetMode?: boolean;
}

export const SecurityFirewallFields: React.FC<SecurityFirewallFieldsProps> = ({
  cfg,
  onChange,
  snippetMode,
}) => {
  const enableServices = cfg.enable_services !== false;
  const enableFirewall = cfg.enable_firewall !== false;
  const enableFastTrack = cfg.enable_fasttrack !== false;

  return (
    <div className="space-y-3">
      <SetupToggleCard
        name="services"
        title="服务端口与访问策略"
        desc="SSH / Web / Winbox 端口、公网白名单与防爆破"
        enabled={enableServices}
        onToggle={(v) => onChange({ enable_services: v })}
        summary={describeServicePorts(cfg)}
        defaultOpen={snippetMode}
      >
        <ServicesFields cfg={cfg} onChange={onChange} snippetMode={snippetMode} />
      </SetupToggleCard>

      <SetupToggleCard
        name="firewall"
        title="IPv4 防火墙"
        desc="重建 input 与 forward 规则，保留你手工添加的其他规则"
        enabled={enableFirewall}
        onToggle={(v) => onChange({ enable_firewall: v })}
        summary={cfg.enable_upnp_drop !== false ? '拒绝非白名单 UPnP 请求' : '不限制 UPnP 请求'}
      >
        <FirewallFields cfg={cfg} onChange={onChange} />
      </SetupToggleCard>

      <SetupToggleCard
        name="fasttrack"
        title="FastTrack 转发加速"
        desc="降低大流量转发时的 CPU 占用；使用限速队列或策略路由时需留意"
        enabled={enableFastTrack}
        onToggle={(v) => onChange({ enable_fasttrack: v })}
        summary={cfg.enable_ipv6 ? 'IPv4 + IPv6' : 'IPv4'}
      >
        <FastTrackFields cfg={cfg} />
      </SetupToggleCard>

      <SetupToggleCard
        name="upnp"
        title="UPnP 与白名单"
        desc="允许内网设备自动开端口；可配合防火墙只放行白名单设备"
        enabled={Boolean(cfg.enable_upnp)}
        onToggle={(v) => onChange({ enable_upnp: v })}
      >
        <UPnPFields cfg={cfg} onChange={onChange} />
      </SetupToggleCard>

      {snippetMode && cfg.enable_ipv6 && cfg.ipv6_enable_firewall !== false && (
        <div className="rounded-lg border border-sky-500/30 bg-sky-500/10 px-3 py-2 text-[11px] text-sky-200">
          当前已启用 IPv6 防火墙：生成片段时会同步重建 IPv6 <code>filter</code> 规则（含服务放行、白名单与 fasttrack6）。
        </div>
      )}
    </div>
  );
};
