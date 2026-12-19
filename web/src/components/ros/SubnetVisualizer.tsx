import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import type { ROSSetupConfig } from '../../types/api';
import { parseIPv4ToUint32, previewIPv4Network, uint32ToIPv4 } from './setupTypes';

interface SubnetVisualizerProps {
  cfg: ROSSetupConfig;
  onChange: (patch: Partial<ROSSetupConfig>) => void;
}

interface Slash24Row {
  rowStart: number;
  rowEnd: number;
  label: string;
}

const inputCls =
  'mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none';

function rowPrefixLabel(ipInt: number): string {
  const a = (ipInt >>> 24) & 255;
  const b = (ipInt >>> 16) & 255;
  const c = (ipInt >>> 8) & 255;
  return `${a}.${b}.${c}.x`;
}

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

  const baseBounds = useMemo(() => {
    const raw = previewIPv4Network(cfg.subnet);
    if (!raw.calc) return null;
    const hostMinInt = parseIPv4ToUint32(raw.calc.host_min);
    const hostMaxInt = parseIPv4ToUint32(raw.calc.host_max);
    if (hostMinInt === null || hostMaxInt === null) return null;
    const netInt = (hostMinInt - 1) >>> 0;
    const bcastInt = (hostMaxInt + 1) >>> 0;
    const total = bcastInt - netInt + 1;
    const rawRouter = parseIPv4ToUint32(cfg.router_ip || '');
    const routerInt =
      rawRouter !== null && rawRouter >= hostMinInt && rawRouter <= hostMaxInt
        ? rawRouter
        : hostMinInt;
    const rawGw = parseIPv4ToUint32(cfg.dhcp_gateway || '');
    const gwInt =
      rawGw !== null && rawGw >= hostMinInt && rawGw <= hostMaxInt
        ? rawGw
        : routerInt;
    const rawStart = parseIPv4ToUint32(cfg.dhcp_pool_start || '');
    const rawEnd = parseIPv4ToUint32(cfg.dhcp_pool_end || '');
    const poolStr = preview.calc?.dhcp_range || raw.calc.dhcp_range;
    const [sStr, eStr] = poolStr.split('-');
    const sInt =
      rawStart !== null && rawStart >= hostMinInt && rawStart <= hostMaxInt
        ? rawStart
        : parseIPv4ToUint32(sStr || '') ?? hostMinInt + 1;
    const eInt =
      rawEnd !== null && rawEnd >= hostMinInt && rawEnd <= hostMaxInt && rawEnd >= sInt
        ? rawEnd
        : parseIPv4ToUint32(eStr || '') ?? hostMaxInt;

    const netStr = uint32ToIPv4(netInt);
    const inputNetPrefix = cfg.subnet.trim().split('/')[0] || '';
    const nonCanonical = inputNetPrefix !== '' && inputNetPrefix !== netStr;
    let safeStart = hostMinInt;
    let safeEnd = hostMaxInt;
    if (routerInt === safeStart) safeStart++;
    else if (routerInt === safeEnd) safeEnd--;
    if (gwInt === safeStart) safeStart++;
    else if (gwInt === safeEnd) safeEnd--;
    const maxPoolCount = Math.max(0, safeEnd - safeStart + 1);
    const maxPoolRange = `${uint32ToIPv4(safeStart)}-${uint32ToIPv4(safeEnd)}`;

    const block24Count = Math.max(1, Math.ceil(total / 256));
    const isSingle = block24Count === 1;
    const isMultiFull = block24Count >= 2 && block24Count <= 16; // /23 ~ /20

    return {
      hostMin: raw.calc.host_min,
      hostMax: raw.calc.host_max,
      netStr,
      dhcpNetwork: raw.calc.dhcp_network,
      nonCanonical,
      usableCount: hostMaxInt - hostMinInt + 1,
      maxPoolRange,
      maxPoolCount,
      safeStartStr: uint32ToIPv4(safeStart),
      safeEndStr: uint32ToIPv4(safeEnd),
      hostMinInt,
      hostMaxInt,
      netInt,
      bcastInt,
      total,
      block24Count,
      isSingle,
      isMultiFull,
      canSlide: hostMaxInt - hostMinInt >= 2 && block24Count <= 16,
      routerInt,
      gwInt,
      sInt,
      eInt,
      ones: raw.calc.netmask_prefix,
    };
  }, [cfg.subnet, cfg.router_ip, cfg.dhcp_gateway, cfg.dhcp_pool_start, cfg.dhcp_pool_end, preview.calc]);

  const rowsToRender = useMemo((): Array<Slash24Row | { gapCount: number }> => {
    if (!baseBounds || baseBounds.isSingle) return [];
    const { netInt, block24Count, routerInt, gwInt, sInt, eInt } = baseBounds;
    if (baseBounds.isMultiFull) {
      return Array.from({ length: block24Count }, (_, idx) => {
        const rs = (netInt + idx * 256) >>> 0;
        return { rowStart: rs, rowEnd: (rs + 255) >>> 0, label: rowPrefixLabel(rs) };
      });
    }
    // Very large subnet (/19 or larger): render only key /24 rows with gap markers.
    const keyIndices = new Set<number>([0, block24Count - 1]);
    for (const ip of [routerInt, gwInt, sInt, eInt]) {
      const idx = Math.floor((ip - netInt) / 256);
      if (idx >= 0 && idx < block24Count) keyIndices.add(idx);
    }
    const sorted = Array.from(keyIndices).sort((a, b) => a - b);
    const result: Array<Slash24Row | { gapCount: number }> = [];
    for (let i = 0; i < sorted.length; i++) {
      const idx = sorted[i];
      if (i > 0 && idx - sorted[i - 1] > 1) {
        result.push({ gapCount: idx - sorted[i - 1] - 1 });
      }
      const rs = (netInt + idx * 256) >>> 0;
      result.push({ rowStart: rs, rowEnd: (rs + 255) >>> 0, label: rowPrefixLabel(rs) });
    }
    return result;
  }, [baseBounds]);

  const applyPoolPreset = (mode: 'full' | '100-199' | '100-max' | '10-199') => {
    if (!baseBounds) return;
    const { hostMinInt, hostMaxInt, routerInt, gwInt, netInt } = baseBounds;
    const avoid = new Set([routerInt, gwInt]);
    const pickSafe = (from: number, to: number): [number, number] | null => {
      let s = Math.max(hostMinInt, from);
      let e = Math.min(hostMaxInt, to);
      while (s <= e && avoid.has(s)) s++;
      while (e >= s && avoid.has(e)) e--;
      if (s > e) return null;
      if ((routerInt > s && routerInt < e) || (gwInt > s && gwInt < e)) {
        const blockers = [routerInt, gwInt].filter((b) => b > s && b < e).sort((a, b) => a - b);
        const firstBlock = blockers[0];
        if (e - firstBlock >= firstBlock - s) return [firstBlock + 1, e];
        return [s, firstBlock - 1];
      }
      return [s, e];
    };

    let range: [number, number] | null = null;
    if (mode === 'full') range = pickSafe(hostMinInt, hostMaxInt);
    else if (mode === '100-199') range = pickSafe(netInt + 100, netInt + 199);
    else if (mode === '100-max') range = pickSafe(netInt + 100, hostMaxInt);
    else if (mode === '10-199') range = pickSafe(netInt + 10, netInt + 199);
    if (!range) return;
    onChange({
      dhcp_pool_start: uint32ToIPv4(range[0]),
      dhcp_pool_end: uint32ToIPv4(range[1]),
    });
  };

  const jumpRowEdge = (edge: 'start' | 'end', row: Slash24Row) => {
    if (!baseBounds) return;
    const { hostMinInt, hostMaxInt, routerInt, gwInt, sInt, eInt } = baseBounds;
    const avoid = new Set([routerInt, gwInt]);
    if (edge === 'start') {
      let target = Math.max(hostMinInt, row.rowStart);
      while (target <= row.rowEnd && avoid.has(target)) target++;
      if (target > hostMaxInt) return;
      const nextEnd = Math.max(eInt, target);
      if (target <= routerInt && routerInt <= nextEnd) return;
      if (target <= gwInt && gwInt <= nextEnd) return;
      onChange({ dhcp_pool_start: uint32ToIPv4(target), dhcp_pool_end: uint32ToIPv4(nextEnd) });
    } else {
      let target = Math.min(hostMaxInt, row.rowEnd);
      while (target >= row.rowStart && avoid.has(target)) target--;
      if (target < hostMinInt) return;
      const nextStart = Math.min(sInt, target);
      if (nextStart <= routerInt && routerInt <= target) return;
      if (nextStart <= gwInt && gwInt <= target) return;
      onChange({ dhcp_pool_start: uint32ToIPv4(nextStart), dhcp_pool_end: uint32ToIPv4(target) });
    }
  };

  const handleSliderChange = (edge: 'start' | 'end', nextOffset: number) => {
    if (!baseBounds) return;
    const target = (baseBounds.netInt + nextOffset) >>> 0;
    const { hostMinInt, hostMaxInt, sInt, eInt, routerInt, gwInt } = baseBounds;
    const clamped = Math.max(hostMinInt, Math.min(hostMaxInt, target));
    if (edge === 'start') {
      const nextStart = Math.min(clamped, eInt);
      if (nextStart <= routerInt && routerInt <= eInt) return;
      if (nextStart <= gwInt && gwInt <= eInt) return;
      onChange({ dhcp_pool_start: uint32ToIPv4(nextStart), dhcp_pool_end: uint32ToIPv4(eInt) });
    } else {
      const nextEnd = Math.max(clamped, sInt);
      if (sInt <= routerInt && routerInt <= nextEnd) return;
      if (sInt <= gwInt && gwInt <= nextEnd) return;
      onChange({ dhcp_pool_start: uint32ToIPv4(sInt), dhcp_pool_end: uint32ToIPv4(nextEnd) });
    }
  };

  const pct = (val: number) => {
    if (!baseBounds || baseBounds.total <= 1) return 0;
    return Math.max(0, Math.min(100, ((val - baseBounds.netInt) / (baseBounds.total - 1)) * 100));
  };

  const rowPct = (val: number, rowStart: number) =>
    Math.max(0, Math.min(100, ((val - rowStart) / 255) * 100));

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
      {/* Top summary row: clearly distinguish max usable pool vs current actual DHCP pool */}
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

      {/* Collapsible custom DHCP & IP planning panel (default collapsed unless customized) */}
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
      {/* Visual bar(s) + global dual range slider */}
      {baseBounds && (
        <div className="space-y-2 pt-1">
          {baseBounds.isSingle ? (
            <div className="relative h-6 w-full overflow-hidden rounded-md border border-slate-700 bg-slate-900">
              <div
                className="absolute top-0 bottom-0 border-x border-sky-400/80 bg-sky-500/35 transition-all duration-100"
                style={{
                  left: `${pct(baseBounds.sInt)}%`,
                  width: `${Math.max(1.5, pct(baseBounds.eInt) - pct(baseBounds.sInt))}%`,
                }}
                title={`DHCP 动态池: ${uint32ToIPv4(baseBounds.sInt)} - ${uint32ToIPv4(baseBounds.eInt)}`}
              />
              <div
                className="absolute top-0 bottom-0 w-1.5 -translate-x-1/2 bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.7)]"
                style={{ left: `${pct(baseBounds.routerInt)}%` }}
                title={`路由器管理 IP: ${uint32ToIPv4(baseBounds.routerInt)}`}
              />
              {baseBounds.gwInt !== baseBounds.routerInt && (
                <div
                  className="absolute top-0 bottom-0 w-1.5 -translate-x-1/2 bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.7)]"
                  style={{ left: `${pct(baseBounds.gwInt)}%` }}
                  title={`独立默认网关: ${uint32ToIPv4(baseBounds.gwInt)}`}
                />
              )}
            </div>
          ) : (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-slate-400">
                <span>
                  按 /24 分段视图（共 {baseBounds.block24Count} 段，点击行右侧按钮可快速把起止跳到该段）
                </span>
                {!baseBounds.isMultiFull && (
                  <span className="text-slate-500">已折叠中间未涉及段</span>
                )}
              </div>
              <div className="max-h-56 space-y-1.5 overflow-y-auto pr-1">
                {rowsToRender.map((item, idx) => {
                  if ('gapCount' in item) {
                    return (
                      <div
                        key={`gap-${idx}`}
                        className="py-0.5 text-center font-mono text-[10px] text-slate-500"
                      >
                        … 省略 {item.gapCount} 个 /24 网段 …
                      </div>
                    );
                  }
                  const hasDHCP = baseBounds.eInt >= item.rowStart && baseBounds.sInt <= item.rowEnd;
                  const segS = Math.max(baseBounds.sInt, item.rowStart);
                  const segE = Math.min(baseBounds.eInt, item.rowEnd);
                  const hasRouter =
                    baseBounds.routerInt >= item.rowStart && baseBounds.routerInt <= item.rowEnd;
                  const hasGw =
                    baseBounds.gwInt !== baseBounds.routerInt &&
                    baseBounds.gwInt >= item.rowStart &&
                    baseBounds.gwInt <= item.rowEnd;
                  return (
                    <div
                      key={item.label}
                      className="grid grid-cols-[92px_1fr_auto] items-center gap-2"
                    >
                      <span className="font-mono text-[11px] text-slate-400">{item.label}</span>
                      <div className="relative h-5 overflow-hidden rounded border border-slate-700 bg-slate-900">
                        {hasDHCP && (
                          <div
                            className="absolute top-0 bottom-0 border-x border-sky-400/70 bg-sky-500/35"
                            style={{
                              left: `${rowPct(segS, item.rowStart)}%`,
                              width: `${Math.max(1.2, rowPct(segE, item.rowStart) - rowPct(segS, item.rowStart))}%`,
                            }}
                            title={`${uint32ToIPv4(segS)} - ${uint32ToIPv4(segE)}`}
                          />
                        )}
                        {hasRouter && (
                          <div
                            className="absolute top-0 bottom-0 w-1.5 -translate-x-1/2 bg-emerald-400"
                            style={{ left: `${rowPct(baseBounds.routerInt, item.rowStart)}%` }}
                            title={`管理 IP: ${uint32ToIPv4(baseBounds.routerInt)}`}
                          />
                        )}
                        {hasGw && (
                          <div
                            className="absolute top-0 bottom-0 w-1.5 -translate-x-1/2 bg-amber-400"
                            style={{ left: `${rowPct(baseBounds.gwInt, item.rowStart)}%` }}
                            title={`独立网关: ${uint32ToIPv4(baseBounds.gwInt)}`}
                          />
                        )}
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => jumpRowEdge('start', item)}
                          className="rounded border border-slate-700/80 bg-slate-900 px-1.5 py-0.5 text-[10px] text-slate-400 hover:border-sky-500/60 hover:text-sky-200"
                          title={`将 DHCP 起始 IP 设为 ${item.label} 的起始可用地址`}
                        >
                          起
                        </button>
                        <button
                          type="button"
                          onClick={() => jumpRowEdge('end', item)}
                          className="rounded border border-slate-700/80 bg-slate-900 px-1.5 py-0.5 text-[10px] text-slate-400 hover:border-sky-500/60 hover:text-sky-200"
                          title={`将 DHCP 结束 IP 设为 ${item.label} 的末尾可用地址`}
                        >
                          止
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Global dual range slider (enabled up to /20, i.e., 16 x /24) */}
          {baseBounds.canSlide ? (
            <div className="relative h-5 pt-0.5">
              <div className="absolute top-2.5 left-0 right-0 h-1 rounded-full bg-slate-800" />
              <div
                className="absolute top-2.5 h-1 rounded-full bg-sky-500"
                style={{
                  left: `${pct(baseBounds.sInt)}%`,
                  width: `${Math.max(0, pct(baseBounds.eInt) - pct(baseBounds.sInt))}%`,
                }}
              />
              <input
                type="range"
                aria-label="DHCP 起始 IP"
                min={baseBounds.hostMinInt - baseBounds.netInt}
                max={baseBounds.hostMaxInt - baseBounds.netInt}
                value={Math.max(
                  baseBounds.hostMinInt - baseBounds.netInt,
                  Math.min(baseBounds.hostMaxInt - baseBounds.netInt, baseBounds.sInt - baseBounds.netInt),
                )}
                onChange={(e) => handleSliderChange('start', Number(e.target.value))}
                className="pointer-events-none absolute inset-0 h-5 w-full appearance-none bg-transparent [&::-webkit-slider-thumb]:pointer-events-auto [&::-webkit-slider-thumb]:h-3.5 [&::-webkit-slider-thumb]:w-3.5 [&::-webkit-slider-thumb]:cursor-grab [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-slate-950 [&::-webkit-slider-thumb]:bg-sky-400"
              />
              <input
                type="range"
                aria-label="DHCP 结束 IP"
                min={baseBounds.hostMinInt - baseBounds.netInt}
                max={baseBounds.hostMaxInt - baseBounds.netInt}
                value={Math.max(
                  baseBounds.hostMinInt - baseBounds.netInt,
                  Math.min(baseBounds.hostMaxInt - baseBounds.netInt, baseBounds.eInt - baseBounds.netInt),
                )}
                onChange={(e) => handleSliderChange('end', Number(e.target.value))}
                className="pointer-events-none absolute inset-0 h-5 w-full appearance-none bg-transparent [&::-webkit-slider-thumb]:pointer-events-auto [&::-webkit-slider-thumb]:h-3.5 [&::-webkit-slider-thumb]:w-3.5 [&::-webkit-slider-thumb]:cursor-grab [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-slate-950 [&::-webkit-slider-thumb]:bg-sky-300"
              />
            </div>
          ) : (
            <div className="text-[11px] text-slate-500">
              当前网段超过 16 个 /24（/{baseBounds.ones}），请直接用下方输入框或每行的「起 / 止」按钮调整。
            </div>
          )}

          {/* Legend & quick presets */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div className="flex flex-wrap items-center gap-3 text-slate-400">
              <span className="inline-flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-sm bg-emerald-400" />
                管理 IP
              </span>
              {baseBounds.gwInt !== baseBounds.routerInt && (
                <span className="inline-flex items-center gap-1">
                  <span className="h-2.5 w-2.5 rounded-sm bg-amber-400" />
                  独立网关
                </span>
              )}
              <span className="inline-flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-sm bg-sky-500/70" />
                DHCP 池
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-sm border border-slate-700 bg-slate-900" />
                静态预留
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => applyPoolPreset('full')}
                className="rounded border border-slate-700 bg-slate-900 px-2 py-0.5 text-[11px] text-slate-300 hover:border-sky-500/60 hover:text-sky-200"
              >
                全段可用
              </button>
              <button
                type="button"
                onClick={() => applyPoolPreset('100-max')}
                className="rounded border border-slate-700 bg-slate-900 px-2 py-0.5 text-[11px] text-slate-300 hover:border-sky-500/60 hover:text-sky-200"
              >
                .100–末尾
              </button>
              {baseBounds.isSingle && (
                <>
                  <button
                    type="button"
                    onClick={() => applyPoolPreset('100-199')}
                    className="rounded border border-slate-700 bg-slate-900 px-2 py-0.5 text-[11px] text-slate-300 hover:border-sky-500/60 hover:text-sky-200"
                  >
                    .100–.199
                  </button>
                  <button
                    type="button"
                    onClick={() => applyPoolPreset('10-199')}
                    className="rounded border border-slate-700 bg-slate-900 px-2 py-0.5 text-[11px] text-slate-300 hover:border-sky-500/60 hover:text-sky-200"
                  >
                    .10–.199
                  </button>
                </>
              )}
              {(cfg.dhcp_pool_start?.trim() || cfg.dhcp_pool_end?.trim()) && (
                <button
                  type="button"
                  onClick={() => onChange({ dhcp_pool_start: '', dhcp_pool_end: '' })}
                  className="rounded border border-slate-700 bg-slate-900 px-2 py-0.5 text-[11px] text-slate-400 hover:border-amber-500/60 hover:text-amber-300"
                >
                  恢复自动
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* DHCP inputs */}
      <div className="grid gap-3 pt-1 sm:grid-cols-3">
        <div>
          <label className="text-xs text-slate-300">DHCP 起始 IP（可选）</label>
          <input
            value={cfg.dhcp_pool_start || ''}
            onChange={(e) => onChange({ dhcp_pool_start: e.target.value })}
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
          <label className="text-xs text-slate-300">DHCP 结束 IP（可选）</label>
          <input
            value={cfg.dhcp_pool_end || ''}
            onChange={(e) => onChange({ dhcp_pool_end: e.target.value })}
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
          <label className="text-xs text-slate-300">DHCP 租期 (lease-time)</label>
          <input
            value={cfg.lease_time || '1d'}
            onChange={(e) => onChange({ lease_time: e.target.value })}
            placeholder="1d"
            className={inputCls}
          />
        </div>
      </div>

      {/* Router management IP & optional separate default gateway */}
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
                <label className="text-[11px] text-slate-400">自定义路由器管理 IP</label>
                <input
                  value={cfg.router_ip || ''}
                  onChange={(e) => onChange({ router_ip: e.target.value })}
                  placeholder={`留空默认 ${baseBounds?.hostMin || '首个可用 IP'}`}
                  className={inputCls}
                />
              </div>
            )}
            {showCustomGw && (
              <div>
                <label className="text-[11px] text-slate-400">DHCP 下发默认网关（留空跟随管理 IP）</label>
                <input
                  value={cfg.dhcp_gateway || ''}
                  onChange={(e) => onChange({ dhcp_gateway: e.target.value })}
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
