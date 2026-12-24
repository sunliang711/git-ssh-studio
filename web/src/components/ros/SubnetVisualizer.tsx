import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import type { ROSSetupConfig } from '../../types/api';
import { previewIPv4Network, trimConfigField, uint32ToIPv4 } from './setupTypes';
import { computeSubnetBounds } from './subnetMath';
import { SubnetRangeBar } from './SubnetRangeBar';

interface SubnetVisualizerProps {
  cfg: ROSSetupConfig;
  onChange: (patch: Partial<ROSSetupConfig>) => void;
}

const inputCls =
  'mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none';

export const SubnetVisualizer: React.FC<SubnetVisualizerProps> = ({ cfg, onChange }) => {
  const hasCustomDHCP = Boolean(
    cfg.dhcp_pool_start?.trim() ||
      cfg.dhcp_pool_end?.trim() ||
      cfg.router_ip?.trim() ||
      cfg.dhcp_gateway?.trim(),
  );
  const [expanded, setExpanded] = useState(hasCustomDHCP);
  const [showCustomGw, setShowCustomGw] = useState(Boolean(cfg.dhcp_gateway?.trim()));
  const [showCustomRouterIP, setShowCustomRouterIP] = useState(false);

  const preview = useMemo(
    () =>
      previewIPv4Network(
        cfg.subnet,
        cfg.router_ip,
        cfg.dhcp_gateway,
        cfg.dhcp_pool_start,
        cfg.dhcp_pool_end,
      ),
    [cfg.subnet, cfg.router_ip, cfg.dhcp_gateway, cfg.dhcp_pool_start, cfg.dhcp_pool_end],
  );

  const baseBounds = useMemo(
    () => computeSubnetBounds(cfg, preview.calc),
    [cfg, preview.calc],
  );

  const activeRouterMode =
    !cfg.router_ip?.trim() || cfg.router_ip.trim() === baseBounds?.hostMin
      ? 'first'
      : cfg.router_ip.trim() === baseBounds?.hostMax
        ? 'last'
        : 'custom';

  const dhcpCount = baseBounds ? Math.max(0, baseBounds.eInt - baseBounds.sInt + 1) : 0;
  const isPoolCustomized = Boolean(
    preview.calc && baseBounds && preview.calc.dhcp_range !== baseBounds.maxPoolRange,
  );

  return (
    <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-950/50 p-3.5">
      {preview.calc ? (
        <div className="grid gap-x-6 gap-y-2 rounded-lg border border-emerald-500/20 bg-emerald-500/5 p-3 font-mono text-xs sm:grid-cols-2">
          <div className="flex flex-wrap items-baseline gap-x-1.5">
            <span className="shrink-0 text-slate-400">管理 IP:</span>
            <span className="whitespace-nowrap text-emerald-300">{preview.calc.admin_ip}</span>
          </div>
          <div className="flex flex-wrap items-baseline gap-x-1.5">
            <span className="shrink-0 text-slate-400">默认网关:</span>
            <span className={`whitespace-nowrap ${cfg.dhcp_gateway?.trim() ? 'text-amber-300' : 'text-slate-200'}`}>
              {preview.calc.gateway}
            </span>
          </div>
          <div className="flex flex-wrap items-baseline gap-x-1.5">
            <span className="shrink-0 text-slate-400">最大可用池:</span>
            <span className="whitespace-nowrap text-slate-200">
              {baseBounds?.maxPoolRange || preview.calc.dhcp_range}
            </span>
            <span className="whitespace-nowrap text-[10px] text-slate-400">
              ({baseBounds?.maxPoolCount ?? dhcpCount} 个)
            </span>
          </div>
          <div className="flex flex-wrap items-baseline gap-x-1.5">
            <span className="shrink-0 text-slate-400">当前实际值:</span>
            <span className={`whitespace-nowrap ${isPoolCustomized ? 'text-sky-300' : 'text-emerald-300'}`}>
              {preview.calc.dhcp_range}
            </span>
            <span className="whitespace-nowrap text-[10px] text-slate-400">
              ({dhcpCount} 个{isPoolCustomized ? ' · 已自定义' : ' · 同最大'})
            </span>
          </div>
        </div>
      ) : (
        <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
          {preview.error}
        </div>
      )}

      {baseBounds?.nonCanonical && (
        <div className="rounded-lg border border-amber-500/25 bg-amber-500/10 px-3 py-1.5 text-[11px] text-amber-200">
          提示：你输入的 <code className="font-mono">{cfg.subnet.trim()}</code> 对应规范网段为{' '}
          <code className="font-mono">{baseBounds.dhcpNetwork}</code>（可用{' '}
          <code className="font-mono">{baseBounds.hostMin}–{baseBounds.hostMax}</code>，共{' '}
          {baseBounds.usableCount} 个地址）。
        </div>
      )}

      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="flex w-full items-center justify-between rounded-lg border border-slate-800 bg-slate-900/50 px-3 py-2 text-xs font-medium text-slate-300 hover:border-slate-700 hover:text-slate-100"
      >
        <span>
          自定义 DHCP 池范围与管理 IP / 网关（可视化拖动 · 租期 {cfg.lease_time || '1d'}）
          {hasCustomDHCP && (
            <span className="ml-2 rounded border border-sky-500/40 bg-sky-500/10 px-1.5 py-0.5 text-[10px] font-normal text-sky-300">
              已自定义
            </span>
          )}
        </span>
        {expanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
      </button>

      {expanded && (
        <div className="space-y-3 pt-1">
          {baseBounds && (
            <SubnetRangeBar
              bounds={baseBounds}
              hasCustomPool={Boolean(cfg.dhcp_pool_start?.trim() || cfg.dhcp_pool_end?.trim())}
              onSetPool={(start, end) =>
                onChange({ dhcp_pool_start: start, dhcp_pool_end: end })
              }
            />
          )}

          <div className="grid gap-3 pt-1 sm:grid-cols-3">
            <div>
              <label className="block text-xs text-slate-300">DHCP 起始 IP（可选）</label>
              <input
                value={cfg.dhcp_pool_start || ''}
                onChange={(e) => onChange({ dhcp_pool_start: e.target.value })}
                onBlur={() => trimConfigField(cfg, 'dhcp_pool_start', onChange)}
                placeholder={baseBounds ? `例：${baseBounds.safeStartStr}` : '留空自动'}
                className={inputCls}
              />
              {baseBounds && (
                <p className="mt-1 text-[11px] text-slate-500">
                  范围须在 {baseBounds.hostMin}–{baseBounds.hostMax} 内（留空自动）
                </p>
              )}
            </div>
            <div>
              <label className="block text-xs text-slate-300">DHCP 结束 IP（可选）</label>
              <input
                value={cfg.dhcp_pool_end || ''}
                onChange={(e) => onChange({ dhcp_pool_end: e.target.value })}
                onBlur={() => trimConfigField(cfg, 'dhcp_pool_end', onChange)}
                placeholder={baseBounds ? `例：${baseBounds.safeEndStr}` : '留空自动'}
                className={inputCls}
              />
              {baseBounds && (
                <p className="mt-1 text-[11px] text-slate-500">
                  不能包含管理 IP ({uint32ToIPv4(baseBounds.routerInt)})
                  {baseBounds.gwInt !== baseBounds.routerInt
                    ? ` 或网关 (${uint32ToIPv4(baseBounds.gwInt)})`
                    : ''}
                </p>
              )}
            </div>
            <div>
              <label className="block text-xs text-slate-300">DHCP 租期 (lease-time)</label>
              <input
                value={cfg.lease_time || '1d'}
                onChange={(e) => onChange({ lease_time: e.target.value })}
                onBlur={() => trimConfigField(cfg, 'lease_time', onChange)}
                placeholder="1d"
                className={inputCls}
              />
            </div>
          </div>

          <div className="space-y-2 border-t border-slate-800/80 pt-2.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-slate-400">路由器管理 IP：</span>
                <button
                  type="button"
                  onClick={() => {
                    setShowCustomRouterIP(false);
                    onChange({ router_ip: '' });
                  }}
                  className={`rounded border px-2 py-0.5 text-[11px] transition ${
                    activeRouterMode === 'first' && !showCustomRouterIP
                      ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-200'
                      : 'border-slate-700 bg-slate-900 text-slate-300 hover:border-slate-600'
                  }`}
                >
                  首地址 ({baseBounds?.hostMin || '.1'})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowCustomRouterIP(false);
                    onChange({ router_ip: baseBounds?.hostMax || '' });
                  }}
                  className={`rounded border px-2 py-0.5 text-[11px] transition ${
                    activeRouterMode === 'last' && !showCustomRouterIP
                      ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-200'
                      : 'border-slate-700 bg-slate-900 text-slate-300 hover:border-slate-600'
                  }`}
                >
                  末地址 ({baseBounds?.hostMax || '.254'})
                </button>
                <button
                  type="button"
                  onClick={() => setShowCustomRouterIP(true)}
                  className={`rounded border px-2 py-0.5 text-[11px] transition ${
                    activeRouterMode === 'custom' || showCustomRouterIP
                      ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-200'
                      : 'border-slate-700 bg-slate-900 text-slate-300 hover:border-slate-600'
                  }`}
                >
                  自定义
                </button>
              </div>

              <button
                type="button"
                onClick={() => setShowCustomGw((v) => !v)}
                className="inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-slate-200"
              >
                <span>独立指定默认网关（旁路由场景）</span>
                {showCustomGw ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
              </button>
            </div>

            {(showCustomRouterIP || showCustomGw) && (
              <div className="grid gap-3 pt-1 sm:grid-cols-2">
                {showCustomRouterIP && (
                  <div>
                    <label className="block text-[11px] text-slate-400">自定义路由器管理 IP</label>
                    <input
                      value={cfg.router_ip || ''}
                      onChange={(e) => onChange({ router_ip: e.target.value })}
                      onBlur={() => trimConfigField(cfg, 'router_ip', onChange)}
                      placeholder={`留空默认 ${baseBounds?.hostMin || '首个可用 IP'}`}
                      className={inputCls}
                    />
                  </div>
                )}
                {showCustomGw && (
                  <div>
                    <label className="block text-[11px] text-slate-400">DHCP 下发默认网关（留空跟随管理 IP）</label>
                    <input
                      value={cfg.dhcp_gateway || ''}
                      onChange={(e) => onChange({ dhcp_gateway: e.target.value })}
                      onBlur={() => trimConfigField(cfg, 'dhcp_gateway', onChange)}
                      placeholder={`留空跟随 ${preview.calc?.admin_ip.split('/')[0] || '管理 IP'}`}
                      className={inputCls}
                    />
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
