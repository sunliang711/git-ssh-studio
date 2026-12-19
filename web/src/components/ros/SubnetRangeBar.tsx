import React, { useMemo } from 'react';
import { uint32ToIPv4 } from './setupTypes';
import {
  buildSlash24Rows,
  computePresetRange,
  computeRowJumpRange,
  type PoolPresetMode,
  type SubnetBounds,
} from './subnetMath';

interface SubnetRangeBarProps {
  bounds: SubnetBounds;
  hasCustomPool: boolean;
  onSetPool: (start: string, end: string) => void;
}

export const SubnetRangeBar: React.FC<SubnetRangeBarProps> = ({
  bounds,
  hasCustomPool,
  onSetPool,
}) => {
  const rowsToRender = useMemo(() => buildSlash24Rows(bounds), [bounds]);

  const pct = (val: number) =>
    bounds.total <= 1 ? 0 : Math.max(0, Math.min(100, ((val - bounds.netInt) / (bounds.total - 1)) * 100));

  const rowPct = (val: number, rowStart: number) =>
    Math.max(0, Math.min(100, ((val - rowStart) / 255) * 100));

  const applyPreset = (mode: PoolPresetMode) => {
    const range = computePresetRange(bounds, mode);
    if (!range) return;
    onSetPool(uint32ToIPv4(range[0]), uint32ToIPv4(range[1]));
  };

  const handleSliderChange = (edge: 'start' | 'end', nextOffset: number) => {
    const target = (bounds.netInt + nextOffset) >>> 0;
    const { hostMinInt, hostMaxInt, sInt, eInt, routerInt, gwInt } = bounds;
    const clamped = Math.max(hostMinInt, Math.min(hostMaxInt, target));
    if (edge === 'start') {
      const nextStart = Math.min(clamped, eInt);
      if ((nextStart <= routerInt && routerInt <= eInt) || (nextStart <= gwInt && gwInt <= eInt)) return;
      onSetPool(uint32ToIPv4(nextStart), uint32ToIPv4(eInt));
    } else {
      const nextEnd = Math.max(clamped, sInt);
      if ((sInt <= routerInt && routerInt <= nextEnd) || (sInt <= gwInt && gwInt <= nextEnd)) return;
      onSetPool(uint32ToIPv4(sInt), uint32ToIPv4(nextEnd));
    }
  };

  return (
    <div className="space-y-2 pt-1">
      {bounds.isSingle ? (
        <div className="relative h-6 w-full overflow-hidden rounded-md border border-slate-700 bg-slate-900">
          <div
            className="absolute top-0 bottom-0 border-x border-sky-400/80 bg-sky-500/35 transition-all duration-100"
            style={{
              left: `${pct(bounds.sInt)}%`,
              width: `${Math.max(1.5, pct(bounds.eInt) - pct(bounds.sInt))}%`,
            }}
            title={`DHCP 动态池: ${uint32ToIPv4(bounds.sInt)} - ${uint32ToIPv4(bounds.eInt)}`}
          />
          <div
            className="absolute top-0 bottom-0 w-1.5 -translate-x-1/2 bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.7)]"
            style={{ left: `${pct(bounds.routerInt)}%` }}
            title={`路由器管理 IP: ${uint32ToIPv4(bounds.routerInt)}`}
          />
          {bounds.gwInt !== bounds.routerInt && (
            <div
              className="absolute top-0 bottom-0 w-1.5 -translate-x-1/2 bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.7)]"
              style={{ left: `${pct(bounds.gwInt)}%` }}
              title={`独立默认网关: ${uint32ToIPv4(bounds.gwInt)}`}
            />
          )}
        </div>
      ) : (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[11px] text-slate-400">
            <span>按 /24 分段视图（共 {bounds.block24Count} 段，点击行右侧按钮可快速把起止跳到该段）</span>
            {!bounds.isMultiFull && <span className="text-slate-500">已折叠中间未涉及段</span>}
          </div>
          <div className="max-h-56 space-y-1.5 overflow-y-auto pr-1">
            {rowsToRender.map((item, idx) => {
              if ('gapCount' in item) {
                return (
                  <div key={`gap-${idx}`} className="py-0.5 text-center font-mono text-[10px] text-slate-500">
                    … 省略 {item.gapCount} 个 /24 网段 …
                  </div>
                );
              }
              const hasDHCP = bounds.eInt >= item.rowStart && bounds.sInt <= item.rowEnd;
              const segS = Math.max(bounds.sInt, item.rowStart);
              const segE = Math.min(bounds.eInt, item.rowEnd);
              const hasRouter = bounds.routerInt >= item.rowStart && bounds.routerInt <= item.rowEnd;
              const hasGw =
                bounds.gwInt !== bounds.routerInt &&
                bounds.gwInt >= item.rowStart &&
                bounds.gwInt <= item.rowEnd;
              return (
                <div key={item.label} className="grid grid-cols-[92px_1fr_auto] items-center gap-2">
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
                        style={{ left: `${rowPct(bounds.routerInt, item.rowStart)}%` }}
                        title={`管理 IP: ${uint32ToIPv4(bounds.routerInt)}`}
                      />
                    )}
                    {hasGw && (
                      <div
                        className="absolute top-0 bottom-0 w-1.5 -translate-x-1/2 bg-amber-400"
                        style={{ left: `${rowPct(bounds.gwInt, item.rowStart)}%` }}
                        title={`独立网关: ${uint32ToIPv4(bounds.gwInt)}`}
                      />
                    )}
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        const r = computeRowJumpRange(bounds, 'start', item);
                        if (r) onSetPool(uint32ToIPv4(r[0]), uint32ToIPv4(r[1]));
                      }}
                      className="rounded border border-slate-700/80 bg-slate-900 px-1.5 py-0.5 text-[10px] text-slate-400 hover:border-sky-500/60 hover:text-sky-200"
                      title={`将 DHCP 起始 IP 设为 ${item.label} 的起始可用地址`}
                    >
                      起
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const r = computeRowJumpRange(bounds, 'end', item);
                        if (r) onSetPool(uint32ToIPv4(r[0]), uint32ToIPv4(r[1]));
                      }}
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

      {bounds.canSlide ? (
        <div className="relative h-5 pt-0.5">
          <div className="absolute top-2.5 left-0 right-0 h-1 rounded-full bg-slate-800" />
          <div
            className="absolute top-2.5 h-1 rounded-full bg-sky-500"
            style={{
              left: `${pct(bounds.sInt)}%`,
              width: `${Math.max(0, pct(bounds.eInt) - pct(bounds.sInt))}%`,
            }}
          />
          <input
            type="range"
            aria-label="DHCP 起始 IP"
            min={bounds.hostMinInt - bounds.netInt}
            max={bounds.hostMaxInt - bounds.netInt}
            value={Math.max(
              bounds.hostMinInt - bounds.netInt,
              Math.min(bounds.hostMaxInt - bounds.netInt, bounds.sInt - bounds.netInt),
            )}
            onChange={(e) => handleSliderChange('start', Number(e.target.value))}
            className="pointer-events-none absolute inset-0 h-5 w-full appearance-none bg-transparent [&::-webkit-slider-thumb]:pointer-events-auto [&::-webkit-slider-thumb]:h-3.5 [&::-webkit-slider-thumb]:w-3.5 [&::-webkit-slider-thumb]:cursor-grab [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-slate-950 [&::-webkit-slider-thumb]:bg-sky-400"
          />
          <input
            type="range"
            aria-label="DHCP 结束 IP"
            min={bounds.hostMinInt - bounds.netInt}
            max={bounds.hostMaxInt - bounds.netInt}
            value={Math.max(
              bounds.hostMinInt - bounds.netInt,
              Math.min(bounds.hostMaxInt - bounds.netInt, bounds.eInt - bounds.netInt),
            )}
            onChange={(e) => handleSliderChange('end', Number(e.target.value))}
            className="pointer-events-none absolute inset-0 h-5 w-full appearance-none bg-transparent [&::-webkit-slider-thumb]:pointer-events-auto [&::-webkit-slider-thumb]:h-3.5 [&::-webkit-slider-thumb]:w-3.5 [&::-webkit-slider-thumb]:cursor-grab [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-slate-950 [&::-webkit-slider-thumb]:bg-sky-300"
          />
        </div>
      ) : (
        <div className="text-[11px] text-slate-500">
          当前网段超过 16 个 /24（/{bounds.ones}），请直接用下方输入框或每行的「起 / 止」按钮调整。
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="flex flex-wrap items-center gap-3 text-slate-400">
          <span className="inline-flex items-center gap-1">
            <span className="h-2.5 w-2.5 rounded-sm bg-emerald-400" />
            管理 IP
          </span>
          {bounds.gwInt !== bounds.routerInt && (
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
            onClick={() => applyPreset('full')}
            className="rounded border border-slate-700 bg-slate-900 px-2 py-0.5 text-[11px] text-slate-300 hover:border-sky-500/60 hover:text-sky-200"
          >
            全段可用
          </button>
          <button
            type="button"
            onClick={() => applyPreset('100-max')}
            className="rounded border border-slate-700 bg-slate-900 px-2 py-0.5 text-[11px] text-slate-300 hover:border-sky-500/60 hover:text-sky-200"
          >
            .100–末尾
          </button>
          {bounds.isSingle && (
            <>
              <button
                type="button"
                onClick={() => applyPreset('100-199')}
                className="rounded border border-slate-700 bg-slate-900 px-2 py-0.5 text-[11px] text-slate-300 hover:border-sky-500/60 hover:text-sky-200"
              >
                .100–.199
              </button>
              <button
                type="button"
                onClick={() => applyPreset('10-199')}
                className="rounded border border-slate-700 bg-slate-900 px-2 py-0.5 text-[11px] text-slate-300 hover:border-sky-500/60 hover:text-sky-200"
              >
                .10–.199
              </button>
            </>
          )}
          {hasCustomPool && (
            <button
              type="button"
              onClick={() => onSetPool('', '')}
              className="rounded border border-slate-700 bg-slate-900 px-2 py-0.5 text-[11px] text-slate-400 hover:border-amber-500/60 hover:text-amber-300"
            >
              恢复自动
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
