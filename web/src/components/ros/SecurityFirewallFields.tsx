import React from 'react';
import type { ROSSetupConfig } from '../../types/api';
import { StatusBadge } from '../StatusBadge';
import { FastTrackFields, FirewallFields, ServicesFields } from './SetupAdvancedFields';
import { UPnPFields } from './SetupExtraFields';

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
  const enableUPnP = Boolean(cfg.enable_upnp);

  return (
    <div className="space-y-4">
      {/* 1. 管理服务端口、白名单与防爆破 */}
      <div className="rounded-xl border border-slate-800 bg-slate-950/40 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="flex cursor-pointer items-center gap-2.5 text-xs">
            <input
              type="checkbox"
              checked={enableServices}
              onChange={(e) => onChange({ enable_services: e.target.checked })}
              className="h-4 w-4 rounded border-slate-600 bg-slate-950 accent-sky-500"
            />
            <div>
              <span className="text-sm font-semibold text-slate-100">1. 常见服务端口与访问策略</span>
              <span className="ml-2 text-[11px] text-slate-400">
                调整 SSH / Web / Winbox 端口、公网白名单与阶梯防爆破
              </span>
            </div>
          </label>
          <StatusBadge tone={enableServices ? 'ok' : 'info'}>
            {enableServices ? '已开启' : '跳过'}
          </StatusBadge>
        </div>
        {enableServices && <ServicesFields cfg={cfg} onChange={onChange} snippetMode={snippetMode} />}
      </div>

      {/* 2. IPv4 基础防火墙与 FastTrack */}
      <div className="rounded-xl border border-slate-800 bg-slate-950/40 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="flex cursor-pointer items-center gap-2.5 text-xs">
            <input
              type="checkbox"
              checked={enableFirewall}
              onChange={(e) => onChange({ enable_firewall: e.target.checked })}
              className="h-4 w-4 rounded border-slate-600 bg-slate-950 accent-sky-500"
            />
            <div>
              <span className="text-sm font-semibold text-slate-100">2. IPv4 防火墙规则（input + forward）</span>
              <span className="ml-2 text-[11px] text-slate-400">
                先清本工具管理的旧规则再按标准顺序整块重建，保留其它手工规则
              </span>
            </div>
          </label>
          <StatusBadge tone={enableFirewall ? 'ok' : 'info'}>
            {enableFirewall ? '已开启' : '跳过'}
          </StatusBadge>
        </div>

        {enableFirewall && <FirewallFields cfg={cfg} onChange={onChange} snippetMode={snippetMode} />}

        <div className="rounded-lg border border-slate-800/80 bg-slate-900/50 p-3 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-200">
              <input
                type="checkbox"
                checked={enableFastTrack}
                onChange={(e) => onChange({ enable_fasttrack: e.target.checked })}
                className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-950 accent-sky-500"
              />
              <span className="font-medium">开启 FastTrack 硬件/转发加速（位于 forward drop 之前）</span>
            </label>
            <StatusBadge tone={enableFastTrack ? 'ok' : 'info'}>
              {enableFastTrack ? '已开启' : '跳过'}
            </StatusBadge>
          </div>
          {enableFastTrack && <FastTrackFields cfg={cfg} />}
        </div>

        {snippetMode && cfg.enable_ipv6 && cfg.ipv6_enable_firewall !== false && (
          <div className="rounded-lg border border-sky-500/30 bg-sky-500/10 px-3 py-2 text-[11px] text-sky-200">
            当前已启用 IPv6 防火墙：生成片段时将同步先清后建 IPv6 <code className="text-sky-100">filter</code> 规则（含服务放行、白名单与 fasttrack6）。
          </div>
        )}
      </div>

      {/* 3. UPnP 与 upnplist 白名单 */}
      <div className="rounded-xl border border-slate-800 bg-slate-950/40 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="flex cursor-pointer items-center gap-2.5 text-xs">
            <input
              type="checkbox"
              checked={enableUPnP}
              onChange={(e) => onChange({ enable_upnp: e.target.checked })}
              className="h-4 w-4 rounded border-slate-600 bg-slate-950 accent-sky-500"
            />
            <div>
              <span className="text-sm font-semibold text-slate-100">3. UPnP 开关与白名单（upnplist）</span>
              <span className="ml-2 text-[11px] text-slate-400">
                与上方「限制非白名单 UPnP 请求」防火墙规则联动
              </span>
            </div>
          </label>
          <StatusBadge tone={enableUPnP ? 'ok' : 'info'}>
            {enableUPnP ? '已开启' : '跳过'}
          </StatusBadge>
        </div>
        {enableUPnP && <UPnPFields cfg={cfg} onChange={onChange} />}
      </div>
    </div>
  );
};
