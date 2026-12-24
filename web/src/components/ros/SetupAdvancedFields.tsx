import React, { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import type { ROSExtraServiceConfig, ROSSetupConfig } from '../../types/api';
import { Select } from '../Select';
import { SecretWhitespaceHint } from './SecretWhitespaceHint';
import { DEFAULT_EXTRA_SERVICES, effectiveIPv6Interface, trimConfigField } from './setupTypes';

interface FieldsProps {
  cfg: ROSSetupConfig;
  onChange: (patch: Partial<ROSSetupConfig>) => void;
  snippetMode?: boolean;
}

const inputCls =
  'mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none';

export const ServicesFields: React.FC<FieldsProps> = ({ cfg, onChange }) => {
  const disableAll = cfg.disable_legacy_svcs !== false;
  const extraList: ROSExtraServiceConfig[] =
    cfg.extra_services && cfg.extra_services.length > 0
      ? DEFAULT_EXTRA_SERVICES.map((def) => {
          const hit = cfg.extra_services?.find((item) => item.name === def.name);
          return hit ? { ...def, ...hit } : def;
        })
      : DEFAULT_EXTRA_SERVICES;

  const updateExtra = (
    name: ROSExtraServiceConfig['name'],
    patch: Partial<ROSExtraServiceConfig>,
  ) => {
    const next = extraList.map((item) =>
      item.name === name ? { ...item, ...patch } : item,
    );
    onChange({ disable_legacy_svcs: false, extra_services: next });
  };

  const publicPorts: string[] = [];
  const guardedPorts: string[] = [];
  if (!cfg.ssh_lan_only && cfg.ssh_port.trim()) {
    const label = `SSH:${cfg.ssh_port.trim()}`;
    publicPorts.push(label);
    guardedPorts.push(label);
  }
  if (cfg.www_lan_only === false && cfg.www_port.trim()) {
    publicPorts.push(`WWW:${cfg.www_port.trim()}`);
  }
  if (!cfg.winbox_lan_only && cfg.winbox_port.trim()) {
    const label = `Winbox:${cfg.winbox_port.trim()}`;
    publicPorts.push(label);
    guardedPorts.push(label);
  }
  if (!disableAll) {
    for (const svc of extraList) {
      if (svc.enabled && svc.lan_only === false) {
        const p = (svc.port || '').trim();
        const label = p ? `${svc.name}:${p}` : svc.name;
        publicPorts.push(label);
        if (svc.name !== 'reverse-proxy') {
          guardedPorts.push(label);
        }
      }
    }
  }
  const hasWhitelist = Boolean((cfg.mgmt_whitelist || '').trim());

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-lg border border-slate-800 bg-slate-950/50 p-3 space-y-2">
          <label className="block text-xs font-medium text-slate-300">SSH 端口</label>
          <input
            value={cfg.ssh_port}
            onChange={(e) => onChange({ ssh_port: e.target.value })}
            onBlur={() => trimConfigField(cfg, 'ssh_port', onChange)}
            placeholder="20000"
            className={inputCls}
          />
          <label className="flex cursor-pointer items-center gap-2 text-[11px] text-slate-400">
            <input
              type="checkbox"
              checked={Boolean(cfg.ssh_lan_only)}
              onChange={(e) => onChange({ ssh_lan_only: e.target.checked })}
              className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-950 accent-sky-500"
            />
            仅允许内网 LAN 访问
          </label>
        </div>

        <div className="rounded-lg border border-slate-800 bg-slate-950/50 p-3 space-y-2">
          <label className="block text-xs font-medium text-slate-300">Web (WWW) 端口</label>
          <input
            value={cfg.www_port}
            onChange={(e) => onChange({ www_port: e.target.value })}
            onBlur={() => trimConfigField(cfg, 'www_port', onChange)}
            placeholder="8000"
            className={inputCls}
          />
          <label className="flex cursor-pointer items-center gap-2 text-[11px] text-slate-400">
            <input
              type="checkbox"
              checked={cfg.www_lan_only !== false}
              onChange={(e) => onChange({ www_lan_only: e.target.checked })}
              className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-950 accent-sky-500"
            />
            仅允许内网 LAN 访问
          </label>
        </div>

        <div className="rounded-lg border border-slate-800 bg-slate-950/50 p-3 space-y-2">
          <label className="block text-xs font-medium text-slate-300">Winbox 端口</label>
          <input
            value={cfg.winbox_port}
            onChange={(e) => onChange({ winbox_port: e.target.value })}
            onBlur={() => trimConfigField(cfg, 'winbox_port', onChange)}
            placeholder="8291"
            className={inputCls}
          />
          <label className="flex cursor-pointer items-center gap-2 text-[11px] text-slate-400">
            <input
              type="checkbox"
              checked={Boolean(cfg.winbox_lan_only)}
              onChange={(e) => onChange({ winbox_lan_only: e.target.checked })}
              className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-950 accent-sky-500"
            />
            仅允许内网 LAN 访问
          </label>
        </div>
      </div>

      <div className="space-y-3 rounded-lg border border-slate-800 bg-slate-950/50 p-3 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="flex cursor-pointer items-center gap-2 text-slate-300">
            <input
              type="checkbox"
              checked={disableAll}
              onChange={(e) => {
                if (e.target.checked) {
                  onChange({ disable_legacy_svcs: true });
                } else {
                  onChange({ disable_legacy_svcs: false, extra_services: extraList });
                }
              }}
              className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-950 accent-sky-500"
            />
            一键禁用全部不常用服务（telnet, ftp, api, api-ssl, reverse-proxy）
          </label>
          <span className="text-[11px] text-slate-500">
            取消勾选后可逐项配置启停、端口与是否仅内网访问
          </span>
        </div>

        {!disableAll && (
          <div className="overflow-x-auto rounded-lg border border-slate-800/90 bg-slate-900/60">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-800 text-[11px] text-slate-400">
                <tr>
                  <th className="px-3 py-2 font-medium">服务</th>
                  <th className="px-3 py-2 font-medium">状态</th>
                  <th className="px-3 py-2 font-medium">端口</th>
                  <th className="px-3 py-2 font-medium">访问范围</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {extraList.map((svc) => (
                  <tr key={svc.name}>
                    <td className="px-3 py-2 font-mono text-slate-200">{svc.name}</td>
                    <td className="px-3 py-2">
                      <label className="inline-flex cursor-pointer items-center gap-1.5 text-slate-300">
                        <input
                          type="checkbox"
                          checked={svc.enabled}
                          onChange={(e) => updateExtra(svc.name, { enabled: e.target.checked })}
                          className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-950 accent-sky-500"
                        />
                        {svc.enabled ? '启用' : '禁用'}
                      </label>
                    </td>
                    <td className="px-3 py-2">
                      <input
                        value={svc.port || ''}
                        disabled={!svc.enabled}
                        onChange={(e) => updateExtra(svc.name, { port: e.target.value })}
                        placeholder="默认端口"
                        className="w-24 rounded border border-slate-700 bg-slate-950 px-2 py-1 font-mono text-xs text-slate-100 disabled:opacity-40"
                      />
                    </td>
                    <td className="px-3 py-2">
                      <label
                        className={`inline-flex items-center gap-1.5 ${
                          svc.enabled ? 'cursor-pointer text-slate-300' : 'text-slate-500 opacity-50'
                        }`}
                      >
                        <input
                          type="checkbox"
                          disabled={!svc.enabled}
                          checked={svc.lan_only !== false}
                          onChange={(e) => updateExtra(svc.name, { lan_only: e.target.checked })}
                          className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-950 accent-sky-500"
                        />
                        仅内网 LAN
                      </label>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="grid gap-2 sm:grid-cols-2">
        <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-slate-800 bg-slate-950/50 p-3 text-xs">
          <input
            type="checkbox"
            checked={cfg.mac_server_lan_only !== false}
            onChange={(e) => onChange({ mac_server_lan_only: e.target.checked })}
            className="mt-0.5 h-3.5 w-3.5 rounded border-slate-600 bg-slate-950 accent-sky-500"
          />
          <div>
            <div className="font-medium text-slate-200">MAC Telnet / MAC Winbox 仅限 LAN（推荐）</div>
            <div className="text-[11px] text-slate-400">
              收紧 <code className="text-slate-300">/tool mac-server</code> 与 <code className="text-slate-300">mac-winbox</code>，避免 WAN 侧二层暴露
            </div>
          </div>
        </label>

        <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-slate-800 bg-slate-950/50 p-3 text-xs">
          <input
            type="checkbox"
            checked={cfg.neighbor_discovery_lan_only !== false}
            onChange={(e) => onChange({ neighbor_discovery_lan_only: e.target.checked })}
            className="mt-0.5 h-3.5 w-3.5 rounded border-slate-600 bg-slate-950 accent-sky-500"
          />
          <div>
            <div className="font-medium text-slate-200">邻居发现广播仅限 LAN（推荐）</div>
            <div className="text-[11px] text-slate-400">
              限制 CDP / LLDP / MNDP 仅在 <code className="text-slate-300">LAN</code> 广播，不向 WAN 暴露机型与系统版本
            </div>
          </div>
        </label>

        <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-slate-800 bg-slate-950/50 p-3 text-xs sm:col-span-2">
          <input
            type="checkbox"
            checked={cfg.ssh_strong_crypto !== false}
            onChange={(e) => onChange({ ssh_strong_crypto: e.target.checked })}
            className="mt-0.5 h-3.5 w-3.5 rounded border-slate-600 bg-slate-950 accent-sky-500"
          />
          <div>
            <div className="font-medium text-slate-200">SSH 强加密套件 (strong-crypto=yes，推荐)</div>
            <div className="text-[11px] text-slate-400">
              基础核心默认开启 <code className="text-slate-300">/ip ssh set strong-crypto=yes</code>，禁用弱密码/弱哈希算法；仅极老旧 SSH 客户端需要关闭
            </div>
          </div>
        </label>
      </div>

      {(publicPorts.length > 0 || hasWhitelist || cfg.enable_mgmt_mode_switch) && (
        <div className="space-y-2 rounded-lg border border-slate-800 bg-slate-950/50 p-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="font-medium text-slate-200">
                公网来源白名单（可选 · <code className="text-slate-300">mgmt_whitelist</code>）
              </div>
              <div className="mt-0.5 text-[11px] text-slate-400">
                仅对未勾选「仅允许内网 LAN」的端口在 WAN 侧生效；内网 LAN 由 <code className="text-slate-300">allow lan traffic</code> 始终放行。
              </div>
            </div>
            {publicPorts.length > 0 && (
              <span className="rounded border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 font-mono text-[11px] text-sky-300">
                非 LAN 端口: {publicPorts.join(', ')}
              </span>
            )}
          </div>
          <textarea
            rows={3}
            value={cfg.mgmt_whitelist || ''}
            onChange={(e) => onChange({ mgmt_whitelist: e.target.value })}
            placeholder={`留空则允许全公网访问上述非 LAN 端口（受下方防爆破保护）；填写示例：\n1.2.3.4/32|office\n240e:1234::/48|home-v6\nddns.example.com|jump`}
            className={inputCls}
          />
          <p className="text-[11px] text-slate-500">
            支持 IPv4 / IPv6 / CIDR / DDNS 域名（每行或逗号分隔，可选 <code className="text-slate-400">|备注</code>）。填写后将按地址族分流写入 <code className="text-slate-400">mgmt_whitelist</code>；若未填 IPv6 或域名，IPv6 公网管理端口保持关闭。
          </p>
          {hasWhitelist && !cfg.enable_mgmt_mode_switch && (
            <p className="text-[11px] text-amber-300">
              防锁门提醒：公网出口 IP 或 DDNS 变动会导致白名单拦截远程管理，建议保留至少一个固定跳板机或云服务器 IP。
            </p>
          )}

          <div className="mt-2 space-y-2 border-t border-slate-800/80 pt-2.5">
            <label className="flex cursor-pointer items-center gap-2 text-slate-200">
              <input
                type="checkbox"
                checked={Boolean(cfg.enable_mgmt_mode_switch)}
                onChange={(e) =>
                  onChange(
                    e.target.checked
                      ? {
                          enable_mgmt_mode_switch: true,
                          enable_mgmt_brute_force_guard: true,
                          mgmt_default_mode: cfg.mgmt_default_mode || 'whitelist',
                        }
                      : { enable_mgmt_mode_switch: false },
                  )
                }
                className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-950 accent-sky-500"
              />
              <span className="font-medium">
                在 RouterOS 中预埋双套规则并生成变量热切换脚本（<code className="text-slate-300">mgmt-mode</code>）
              </span>
            </label>
            {cfg.enable_mgmt_mode_switch && (
              <div className="space-y-2 pl-5">
                <div className="grid gap-2 sm:grid-cols-2">
                  <div>
                    <label className="block text-[11px] text-slate-400">初始默认启用模式 (:global mgmtMode)</label>
                    <div className="mt-1">
                      <Select
                        mono
                        value={cfg.mgmt_default_mode || 'whitelist'}
                        onChange={(val) => onChange({ mgmt_default_mode: val })}
                        options={[
                          { value: 'whitelist', label: 'whitelist（仅白名单放行）' },
                          { value: 'bruteforce', label: 'bruteforce（全公网 + 防爆破）' },
                          { value: 'hybrid', label: 'hybrid（白名单直通 + 其余防爆破）' },
                        ]}
                      />
                    </div>
                  </div>
                </div>
                <p className="text-[11px] text-slate-400">
                  同时写入「白名单」与「防爆破」两套防火墙规则（未启用组设为 <code className="text-slate-300">disabled=yes</code>），并创建{' '}
                  <code className="text-slate-300">/system script "mgmt-mode"</code>。后续在路由器修改{' '}
                  <code className="text-slate-300">:global mgmtMode "whitelist" | "bruteforce" | "hybrid"</code> 后执行{' '}
                  <code className="text-slate-300">/system script run mgmt-mode</code> 即可热切换，重启不丢状态。
                </p>
              </div>
            )}
          </div>
        </div>
      )}

      <div className="space-y-3 rounded-lg border border-slate-800 bg-slate-950/50 p-3 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="flex cursor-pointer items-center gap-2 text-slate-200">
            <input
              type="checkbox"
              checked={cfg.enable_mgmt_brute_force_guard !== false}
              onChange={(e) =>
                onChange(
                  e.target.checked
                    ? { enable_mgmt_brute_force_guard: true }
                    : { enable_mgmt_brute_force_guard: false, enable_mgmt_mode_switch: false },
                )
              }
              className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-950 accent-sky-500"
            />
            <span className="font-medium">公网管理端口防爆破阶梯限频（仅限 WAN · 自动加入 blacklist）</span>
          </label>
          {cfg.enable_mgmt_brute_force_guard !== false && (!hasWhitelist || cfg.enable_mgmt_mode_switch) && guardedPorts.length > 0 && (
            <span className="rounded border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 font-mono text-[11px] text-sky-300">
              保护: {guardedPorts.join(', ')}
            </span>
          )}
        </div>

        {cfg.enable_mgmt_brute_force_guard !== false && (
          <div className="space-y-2.5">
            {hasWhitelist && !cfg.enable_mgmt_mode_switch ? (
              <p className="text-[11px] text-emerald-300/90">
                已填写公网来源白名单，公网仅放行白名单地址，已自动跳过全网阶梯防爆破规则。
              </p>
            ) : guardedPorts.length === 0 ? (
              <p className="text-[11px] text-slate-500">
                当前所有非 Web 管理端口均勾了「仅允许内网 LAN」，暂无需生成外网限频规则；一旦放开 SSH 或 Winbox 到公网将自动保护。
              </p>
            ) : (
              <div className="grid gap-3 sm:grid-cols-3">
                <div>
                  <label className="block text-[11px] text-slate-400">触发拉黑次数 (2-10)</label>
                  <input
                    type="number"
                    min={2}
                    max={10}
                    value={cfg.mgmt_guard_max_attempts || 4}
                    onChange={(e) =>
                      onChange({
                        mgmt_guard_max_attempts: Math.max(
                          2,
                          Math.min(10, Number(e.target.value) || 4),
                        ),
                      })
                    }
                    className={inputCls}
                  />
                  <p className="mt-1 text-[10px] text-slate-500">第 N 次新建连接起拉黑</p>
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400">统计窗口 (timeout)</label>
                  <input
                    value={cfg.mgmt_guard_window || '1m'}
                    onChange={(e) => onChange({ mgmt_guard_window: e.target.value })}
                    onBlur={() => trimConfigField(cfg, 'mgmt_guard_window', onChange)}
                    placeholder="1m"
                    className={inputCls}
                  />
                  <p className="mt-1 text-[10px] text-slate-500">例如 1m / 30s / 5m</p>
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400">封禁时长 (blacklist)</label>
                  <input
                    value={cfg.mgmt_guard_ban_duration || '1h'}
                    onChange={(e) => onChange({ mgmt_guard_ban_duration: e.target.value })}
                    onBlur={() => trimConfigField(cfg, 'mgmt_guard_ban_duration', onChange)}
                    placeholder="1h"
                    className={inputCls}
                  />
                  <p className="mt-1 text-[10px] text-slate-500">例如 30m / 1h / 1d</p>
                </div>
              </div>
            )}

            {(!hasWhitelist || cfg.enable_mgmt_mode_switch) && cfg.www_lan_only === false && (
              <p className="text-[11px] text-amber-300">
                提示：www (HTTP) 因浏览器打开页面会并发建立多条 TCP 连接，已自动排除在阶梯限频外；公网建议使用 VPN 或 SSH 端口转发。
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

export const FirewallFields: React.FC<FieldsProps> = ({ cfg, onChange }) => {
  return (
    <div className="space-y-3">
      <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-slate-800 bg-slate-950/50 p-3 text-xs">
        <input
          type="checkbox"
          checked={cfg.enable_upnp_drop !== false}
          onChange={(e) => onChange({ enable_upnp_drop: e.target.checked })}
          className="mt-0.5 h-3.5 w-3.5 rounded border-slate-600 bg-slate-950 accent-sky-500"
        />
        <div>
          <div className="font-medium text-slate-200">限制非白名单 UPnP 请求</div>
          <div className="text-[11px] text-slate-400">拒绝非 upnplist 对 TCP 2828 / UDP 1900 的访问</div>
        </div>
      </label>
    </div>
  );
};

export const FastTrackFields: React.FC<{ cfg: ROSSetupConfig }> = ({ cfg }) => {
  return (
    <div className="rounded-lg border border-slate-800 bg-slate-950/50 p-3.5 text-xs text-slate-300 space-y-1.5">
      <div className="font-medium text-slate-200">转发加速规则说明（对齐 shros 7.25.3 实测）</div>
      <ul className="list-disc pl-4 space-y-1 text-[11px] text-slate-400">
        <li>
          在 <code className="text-sky-300">forward</code> 链添加{' '}
          <code className="text-slate-200">fasttrack-connection</code> +{' '}
          <code className="text-slate-200">accept established,related,untracked</code>，大幅降低千兆转发 CPU 占用。
        </li>
        <li>
          {cfg.enable_ipv6 ? (
            <span className="text-emerald-300">
              当前已开启 IPv6，向导将自动附带 RouterOS 7 的 IPv6 FastTrack（defconf: fasttrack6）。
            </span>
          ) : (
            <span>如同时开启 IPv6，也会自动附带 IPv6 FastTrack（defconf: fasttrack6）。</span>
          )}
        </li>
        <li>若使用 Simple Queue 限速或特定 mangle 策略路由，请在生效后按需放行或排除对应连接。</li>
      </ul>
    </div>
  );
};

export const IPv6Fields: React.FC<FieldsProps> = ({ cfg, onChange }) => {
  const autoIface = effectiveIPv6Interface({ ...cfg, ipv6_interface: '' });
  const autoMtuHint = cfg.wan_mode === 'dhcp' ? '留空自动（DHCP 不强制设 MTU）' : '留空自动（PPPoE 默认 1492）';

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <label className="block text-xs text-slate-300">IPv6 地址池名</label>
          <input
            value={cfg.ipv6_pool_name || 'v6Pool'}
            onChange={(e) => onChange({ ipv6_pool_name: e.target.value })}
            onBlur={() => trimConfigField(cfg, 'ipv6_pool_name', onChange)}
            placeholder="v6Pool"
            className={inputCls}
          />
        </div>
        <div>
          <label className="block text-xs text-slate-300">分配前缀长度 (PD)</label>
          <input
            type="number"
            min={48}
            max={64}
            value={cfg.ipv6_prefix_length || 64}
            onChange={(e) => onChange({ ipv6_prefix_length: Number(e.target.value) || 64 })}
            className={inputCls}
          />
        </div>
        <div>
          <label className="block text-xs text-slate-300">DHCPv6 绑定接口（可选）</label>
          <input
            value={cfg.ipv6_interface || ''}
            onChange={(e) => onChange({ ipv6_interface: e.target.value })}
            onBlur={() => trimConfigField(cfg, 'ipv6_interface', onChange)}
            placeholder={`自动跟随 ${autoIface}`}
            className={inputCls}
          />
        </div>
        <div>
          <label className="block text-xs text-slate-300">内网下发网桥</label>
          <input
            value={cfg.br_name}
            onChange={(e) => onChange({ br_name: e.target.value })}
            placeholder="br-lan"
            className={inputCls}
          />
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="block text-xs text-slate-300">ND (SLAAC) 通告 MTU</label>
          <input
            type="number"
            min={0}
            max={1500}
            value={cfg.ipv6_nd_mtu && cfg.ipv6_nd_mtu > 0 ? cfg.ipv6_nd_mtu : ''}
            onChange={(e) => {
              const raw = e.target.value.trim();
              onChange({ ipv6_nd_mtu: raw === '' ? 0 : Number(raw) || 0 });
            }}
            placeholder={autoMtuHint}
            className={inputCls}
          />
        </div>
        <div className="flex flex-col justify-end gap-2">
          <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-300">
            <input
              type="checkbox"
              checked={cfg.ipv6_nd_advertise_dns !== false}
              onChange={(e) => onChange({ ipv6_nd_advertise_dns: e.target.checked })}
              className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-950 accent-sky-500"
            />
            ND 自动通告 DNS（advertise-dns=yes）
          </label>
          <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-300">
            <input
              type="checkbox"
              checked={cfg.ipv6_enable_firewall !== false}
              onChange={(e) => onChange({ ipv6_enable_firewall: e.target.checked })}
              className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-950 accent-sky-500"
            />
            生成 IPv6 基础防火墙（bad_ipv6 + ICMPv6 + DHCPv6 546）
          </label>
        </div>
      </div>

      {cfg.ipv6_enable_firewall !== false && (
        <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-slate-800 bg-slate-950/50 p-3 text-xs">
          <input
            type="checkbox"
            checked={cfg.ipv6_drop_non_lan !== false}
            onChange={(e) => onChange({ ipv6_drop_non_lan: e.target.checked })}
            className="mt-0.5 h-3.5 w-3.5 rounded border-slate-600 bg-slate-950 accent-sky-500"
          />
          <div>
            <div className="font-medium text-slate-200">拦截来自非 LAN 口的主动入站 IPv6 流量（推荐）</div>
            <div className="mt-0.5 text-[11px] text-slate-400">
              在 input 与 forward 链末尾添加 <code className="text-slate-300">action=drop in-interface-list=!&quot;LAN&quot;</code>，防止内网设备直接裸露公网 IPv6；若管理端口未勾选「仅限 LAN」，将在 drop 前自动放行对应 TCP 端口（不挂防爆破规则）。
            </div>
          </div>
        </label>
      )}
    </div>
  );
};

export const EmailFields: React.FC<FieldsProps> = ({ cfg, onChange }) => {
  const [showPwd, setShowPwd] = useState(false);

  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-3">
        <div>
          <label className="block text-xs text-slate-300">SMTP 服务器 *</label>
          <input
            value={cfg.email_host}
            onChange={(e) => onChange({ email_host: e.target.value })}
            onBlur={() => trimConfigField(cfg, 'email_host', onChange)}
            placeholder="smtp.163.com"
            className={inputCls}
          />
        </div>
        <div>
          <label className="block text-xs text-slate-300">SMTP 端口（可选）</label>
          <input
            value={cfg.email_port || ''}
            onChange={(e) => onChange({ email_port: e.target.value })}
            onBlur={() => trimConfigField(cfg, 'email_port', onChange)}
            placeholder="留空走 ROS 默认（或填 465 / 587）"
            className={inputCls}
          />
        </div>
        <div>
          <label className="block text-xs text-slate-300">TLS 加密（可选）</label>
          <div className="mt-1">
            <Select
              mono
              value={cfg.email_tls || ''}
              onChange={(val) => onChange({ email_tls: val })}
              options={[
                { value: '', label: '默认（不显式指定）' },
                { value: 'starttls', label: 'starttls (如 587)' },
                { value: 'yes', label: 'yes (如 465)' },
                { value: 'no', label: 'no' },
              ]}
            />
          </div>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <div>
          <label className="block text-xs text-slate-300">SMTP 登录账号 (user) *</label>
          <input
            value={cfg.email_user}
            onChange={(e) => onChange({ email_user: e.target.value })}
            onBlur={() => trimConfigField(cfg, 'email_user', onChange)}
            placeholder="example@163.com"
            className={inputCls}
          />
        </div>
        <div>
          <label className="block text-xs text-slate-300">发件人地址 (from，可选)</label>
          <input
            value={cfg.email_from || ''}
            onChange={(e) => onChange({ email_from: e.target.value })}
            onBlur={() => trimConfigField(cfg, 'email_from', onChange)}
            placeholder={cfg.email_user?.trim() ? `留空跟随 ${cfg.email_user.trim()}` : '留空跟随 user'}
            className={inputCls}
          />
        </div>
        <div>
          <label className="block text-xs text-slate-300">邮箱授权码 / 密码 *</label>
          <div className="relative mt-1">
            <input
              type={showPwd ? 'text' : 'password'}
              value={cfg.email_password}
              onChange={(e) => onChange({ email_password: e.target.value })}
              placeholder="SMTP 授权码"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 pr-9 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
            />
            <button
              type="button"
              onClick={() => setShowPwd((v) => !v)}
              className="absolute right-2.5 top-2 text-slate-500 hover:text-slate-300"
              title={showPwd ? '隐藏密码' : '显示密码'}
            >
              {showPwd ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
            </button>
          </div>
          <SecretWhitespaceHint
            value={cfg.email_password}
            onTrim={(v) => onChange({ email_password: v })}
          />
        </div>
      </div>
    </div>
  );
};
