import React from 'react';
import { Plus, Trash2 } from 'lucide-react';
import type { ROSLanRouteConfig, ROSSetupConfig, ROSStaticRouteConfig } from '../../types/api';
import { trimConfigField } from './setupTypes';

const inputCls =
  'mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none';

interface LanRoutesFieldsProps {
  cfg: ROSSetupConfig;
  onChange: (patch: Partial<ROSSetupConfig>) => void;
}

export const LanRoutesFields: React.FC<LanRoutesFieldsProps> = ({ cfg, onChange }) => {
  const lanRoutes = cfg.lan_routes || [];
  const staticRoutes = cfg.static_routes || [];

  const updateLanRoute = (idx: number, patch: Partial<ROSLanRouteConfig>) => {
    const next = lanRoutes.map((item, i) => (i === idx ? { ...item, ...patch } : item));
    onChange({ lan_routes: next });
  };

  const addLanRoute = (preset?: ROSLanRouteConfig) => {
    onChange({
      lan_routes: [
        ...lanRoutes,
        preset || {
          dst_address: '',
          gateway: '',
          comment: '',
          option_121: true,
          raw_notrack: true,
          static_route: true,
        },
      ],
    });
  };

  const removeLanRoute = (idx: number) => {
    onChange({ lan_routes: lanRoutes.filter((_, i) => i !== idx) });
  };

  const updateStaticRoute = (idx: number, patch: Partial<ROSStaticRouteConfig>) => {
    const next = staticRoutes.map((item, i) => (i === idx ? { ...item, ...patch } : item));
    onChange({ static_routes: next });
  };

  const addStaticRoute = () => {
    onChange({
      static_routes: [
        ...staticRoutes,
        {
          dst_address: '',
          gateway: '',
          routing_table: 'main',
          distance: 0,
          check_gateway: '',
          comment: '',
        },
      ],
    });
  };

  const removeStaticRoute = (idx: number) => {
    onChange({ static_routes: staticRoutes.filter((_, i) => i !== idx) });
  };

  return (
    <div className="space-y-5">
      {/* 1. Cross-subnet LAN bypass routes */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-xs font-semibold text-slate-200">
              跨网段旁路路由（静态路由 + DHCP Option 121 + Raw Notrack）
            </div>
            <p className="mt-0.5 text-[11px] text-slate-400">
              适合 Tailscale 子网路由、跨局域网旁路网关场景：自动编码 Option 121（含默认路由兜底）、添加主路由静态路由，并豁免非对称转发 conntrack。
            </p>
          </div>
          <div className="flex items-center gap-2">
            {lanRoutes.length === 0 && (
              <button
                type="button"
                onClick={() =>
                  addLanRoute({
                    dst_address: '10.2.0.0/16',
                    gateway: '10.1.1.70',
                    comment: 'tailscale subnet',
                    option_121: true,
                    raw_notrack: true,
                    static_route: true,
                  })
                }
                className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-[11px] text-slate-200 hover:bg-slate-700"
              >
                填入示例 (10.2.0.0/16)
              </button>
            )}
            <button
              type="button"
              onClick={() => addLanRoute()}
              className="inline-flex items-center gap-1 rounded-lg border border-sky-500/40 bg-sky-500/10 px-2.5 py-1.5 text-[11px] font-medium text-sky-300 hover:bg-sky-500/20"
            >
              <Plus className="h-3.5 w-3.5" />
              添加旁路路由
            </button>
          </div>
        </div>

        <div className="max-w-xs">
          <label className="block text-xs text-slate-300">DHCP Option 121 名称</label>
          <input
            value={cfg.lan_route_option_name || 'opt121-lan-routes'}
            onChange={(e) => onChange({ lan_route_option_name: e.target.value })}
            onBlur={() => trimConfigField(cfg, 'lan_route_option_name', onChange)}
            placeholder="opt121-lan-routes"
            className={inputCls}
          />
        </div>

        {lanRoutes.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-800 bg-slate-950/40 p-3 text-center text-xs text-slate-500">
            暂未配置旁路路由条目，点击右上角「添加旁路路由」。
          </div>
        ) : (
          <div className="space-y-2.5">
            {lanRoutes.map((r, idx) => (
              <div
                key={idx}
                className="space-y-2.5 rounded-lg border border-slate-800 bg-slate-950/60 p-3"
              >
                <div className="grid gap-2.5 sm:grid-cols-[1fr_1fr_1.2fr_auto]">
                  <div>
                    <label className="block text-[11px] text-slate-400">目标网段 (CIDR) *</label>
                    <input
                      value={r.dst_address}
                      onChange={(e) => updateLanRoute(idx, { dst_address: e.target.value })}
                      onBlur={() => updateLanRoute(idx, { dst_address: r.dst_address.trim() })}
                      placeholder="10.2.0.0/16"
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-400">旁路下一跳网关 *</label>
                    <input
                      value={r.gateway}
                      onChange={(e) => updateLanRoute(idx, { gateway: e.target.value })}
                      onBlur={() => updateLanRoute(idx, { gateway: r.gateway.trim() })}
                      placeholder="10.1.1.70"
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-400">备注</label>
                    <input
                      value={r.comment || ''}
                      onChange={(e) => updateLanRoute(idx, { comment: e.target.value })}
                      placeholder="tailscale subnet"
                      className={inputCls}
                    />
                  </div>
                  <div className="flex items-end">
                    <button
                      type="button"
                      onClick={() => removeLanRoute(idx)}
                      className="rounded-lg border border-slate-700 bg-slate-800 p-1.5 text-slate-300 hover:bg-rose-500/20 hover:text-rose-300"
                      title="删除此条目"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap gap-4 text-[11px] text-slate-300">
                  <label className="flex cursor-pointer items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={r.static_route !== false}
                      onChange={(e) => updateLanRoute(idx, { static_route: e.target.checked })}
                      className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-950 accent-sky-500"
                    />
                    添加主路由静态路由 (/ip route)
                  </label>
                  <label className="flex cursor-pointer items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={r.option_121 !== false}
                      onChange={(e) => updateLanRoute(idx, { option_121: e.target.checked })}
                      className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-950 accent-sky-500"
                    />
                    下发 DHCP Option 121
                  </label>
                  <label className="flex cursor-pointer items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={r.raw_notrack !== false}
                      onChange={(e) => updateLanRoute(idx, { raw_notrack: e.target.checked })}
                      className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-950 accent-sky-500"
                    />
                    添加 Raw Notrack 防非对称丢包
                  </label>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 2. Generic custom static routes */}
      <div className="space-y-3 border-t border-slate-800 pt-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-xs font-semibold text-slate-200">
              通用自定义静态路由 (/ip route)
            </div>
            <p className="mt-0.5 text-[11px] text-slate-400">
              用于分流策略路由表（非 main 时自动创建 /routing table）、默认旁路由或其它固定下一跳路由。
            </p>
          </div>
          <button
            type="button"
            onClick={addStaticRoute}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-[11px] font-medium text-slate-200 hover:bg-slate-700"
          >
            <Plus className="h-3.5 w-3.5" />
            添加静态路由
          </button>
        </div>

        {staticRoutes.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-800 bg-slate-950/40 p-3 text-center text-xs text-slate-500">
            暂无额外自定义静态路由（可选）。
          </div>
        ) : (
          <div className="space-y-2.5">
            {staticRoutes.map((sr, idx) => (
              <div
                key={idx}
                className="grid gap-2.5 rounded-lg border border-slate-800 bg-slate-950/60 p-3 sm:grid-cols-6"
              >
                <div>
                  <label className="block text-[11px] text-slate-400">目标网段 *</label>
                  <input
                    value={sr.dst_address}
                    onChange={(e) => updateStaticRoute(idx, { dst_address: e.target.value })}
                    onBlur={() => updateStaticRoute(idx, { dst_address: sr.dst_address.trim() })}
                    placeholder="0.0.0.0/0"
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400">网关 *</label>
                  <input
                    value={sr.gateway}
                    onChange={(e) => updateStaticRoute(idx, { gateway: e.target.value })}
                    onBlur={() => updateStaticRoute(idx, { gateway: sr.gateway.trim() })}
                    placeholder="10.1.1.164"
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400">路由表</label>
                  <input
                    value={sr.routing_table || ''}
                    onChange={(e) => updateStaticRoute(idx, { routing_table: e.target.value })}
                    onBlur={() =>
                      updateStaticRoute(idx, { routing_table: (sr.routing_table || '').trim() })
                    }
                    placeholder="main"
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400">Distance</label>
                  <input
                    type="number"
                    min={0}
                    max={255}
                    value={sr.distance || 0}
                    onChange={(e) => updateStaticRoute(idx, { distance: Number(e.target.value) || 0 })}
                    placeholder="0=默认"
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400">Check GW</label>
                  <select
                    value={sr.check_gateway || ''}
                    onChange={(e) => updateStaticRoute(idx, { check_gateway: e.target.value })}
                    className={inputCls}
                  >
                    <option value="">不检测</option>
                    <option value="ping">ping</option>
                    <option value="arp">arp</option>
                  </select>
                </div>
                <div className="flex gap-1.5">
                  <div className="flex-1">
                    <label className="block text-[11px] text-slate-400">备注</label>
                    <input
                      value={sr.comment || ''}
                      onChange={(e) => updateStaticRoute(idx, { comment: e.target.value })}
                      placeholder="备注"
                      className={inputCls}
                    />
                  </div>
                  <div className="flex items-end">
                    <button
                      type="button"
                      onClick={() => removeStaticRoute(idx)}
                      className="rounded-lg border border-slate-700 bg-slate-800 p-1.5 text-slate-300 hover:bg-rose-500/20 hover:text-rose-300"
                      title="删除此条目"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
