import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, Eye, EyeOff, RefreshCw } from 'lucide-react';
import type { ROSSetupConfig } from '../../types/api';
import { ComboInput } from '../ComboInput';
import { SearchableSelect } from '../SearchableSelect';
import { DNSServerPicker } from './DNSServerPicker';
import { evaluatePasswordStrength, generateStrongPassword } from './passwordStrength';
import { SecretWhitespaceHint } from './SecretWhitespaceHint';
import {
  SUBNET_PRESETS,
  effectiveWanEthName,
  previewIPv4Network,
  trimConfigField,
} from './setupTypes';
import { SubnetVisualizer } from './SubnetVisualizer';
import { getTimeZoneOptions } from './timezones';

interface FieldsProps {
  cfg: ROSSetupConfig;
  onChange: (patch: Partial<ROSSetupConfig>) => void;
  snippetMode?: boolean;
}

const inputCls =
  'mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none';

export const LanDhcpFields: React.FC<FieldsProps> = ({ cfg, onChange, snippetMode }) => {
  const [showCustomNames, setShowCustomNames] = useState(Boolean(snippetMode));
  const isPreset = SUBNET_PRESETS.some((p) => p.value === cfg.subnet);
  const netPreview = previewIPv4Network(
    cfg.subnet,
    cfg.router_ip,
    cfg.dhcp_gateway,
    cfg.dhcp_pool_start,
    cfg.dhcp_pool_end,
  );
  const routerIP = netPreview.calc?.admin_ip.split('/')[0] || '10.1.0.1';

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <div className="flex items-center justify-between gap-2">
            <label className="text-xs text-slate-300">内网网段 (CIDR)</label>
            {!isPreset && cfg.subnet.trim() && (
              <span className="rounded border border-sky-500/30 bg-sky-500/10 px-1.5 py-0.5 text-[10px] text-sky-300">
                自定义
              </span>
            )}
          </div>
          <div className="mt-1">
            <ComboInput
              value={cfg.subnet}
              onChange={(val) =>
                onChange({
                  subnet: val,
                  router_ip: '',
                  dhcp_gateway: '',
                  dhcp_pool_start: '',
                  dhcp_pool_end: '',
                })
              }
              options={SUBNET_PRESETS.map((p) => ({ value: p.value, description: p.description }))}
              placeholder="选择预设或直接输入 CIDR，如 10.1.0.0/22"
              toggleTitle="展开常用网段预设"
              showAllOnExactMatch
            />
          </div>
          <p className="mt-1 text-[11px] text-slate-500">选预设后可直接修改，编辑即自动转为自定义网段</p>
        </div>
        <div>
          <label className="text-xs text-slate-300">DNS 缓存大小 (cache-size)</label>
          <input
            value={cfg.dns_cache_size || '10M'}
            onChange={(e) => onChange({ dns_cache_size: e.target.value })}
            onBlur={() => trimConfigField(cfg, 'dns_cache_size', onChange)}
            placeholder="10M"
            className={inputCls}
          />
          <p className="mt-1 text-[11px] text-slate-500">默认 10M（脚本自动换算为 10240KiB）</p>
        </div>
      </div>

      {!snippetMode && (
        <div className="space-y-1.5">
          <label className="text-xs text-slate-300">
            路由器上游 DNS（<code className="text-slate-200">/ip dns</code>，可多选常见服务商或添加自定义）
          </label>
          <DNSServerPicker
            value={cfg.dns_server}
            onChange={(val) => onChange({ dns_server: val })}
          />
          <p className="text-[11px] text-slate-500">
            RouterOS 本机 DNS 缓存（{cfg.dns_cache_size || '10M'}）向上游解析时使用；已自动关闭 WAN 与 DHCPv6 的{' '}
            <code className="text-slate-300">use-peer-dns</code>，避免混入运营商动态 DNS。
          </p>
        </div>
      )}

      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="text-xs text-slate-300">
            DHCPv4 下发给终端的 DNS（留空默认跟随路由器 IP）
          </label>
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => onChange({ dhcp_dns: '' })}
              className={`rounded border px-2 py-0.5 text-[10px] transition ${
                !(cfg.dhcp_dns || '').trim()
                  ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-200'
                  : 'border-slate-700 bg-slate-900 text-slate-300 hover:border-slate-600'
              }`}
            >
              跟随路由器 {routerIP}（推荐）
            </button>
            <button
              type="button"
              onClick={() => onChange({ dhcp_dns: cfg.dns_server })}
              className={`rounded border px-2 py-0.5 text-[10px] transition ${
                (cfg.dhcp_dns || '').trim() === cfg.dns_server.trim()
                  ? 'border-sky-500/60 bg-sky-500/15 text-sky-200'
                  : 'border-slate-700 bg-slate-900 text-slate-300 hover:border-slate-600'
              }`}
            >
              直连上游 DNS
            </button>
          </div>
        </div>
        <input
          value={cfg.dhcp_dns || ''}
          onChange={(e) => onChange({ dhcp_dns: e.target.value })}
          onBlur={() => trimConfigField(cfg, 'dhcp_dns', onChange)}
          placeholder={`留空默认下发路由器 IP (${routerIP})，多条用英文逗号分隔`}
          className={inputCls}
        />
        <p className="text-[11px] text-slate-500">
          留空时全网终端统一走路由器 {routerIP}（与 IPv6 ND 通告一致），可享 {cfg.dns_cache_size || '10M'} 缓存与内网静态域名；旁路由接管 DNS 时可填写旁路由 IP。
        </p>
      </div>

      <SubnetVisualizer cfg={cfg} onChange={onChange} />

      {!snippetMode && (
        <div className="max-w-xs">
          <label className="text-xs text-slate-300">WAN 物理网口序号 (etherN)</label>
          <input
            type="number"
            min={1}
            max={64}
            value={cfg.wan_port || 1}
            onChange={(e) => onChange({ wan_port: Math.max(1, Number(e.target.value) || 1) })}
            className={inputCls}
          />
          <p className="mt-1 text-[11px] text-slate-500">
            初始化时会把第 {cfg.wan_port || 1} 个网口命名为{' '}
            <code className="text-slate-300">ether{cfg.wan_port || 1}.wan</code>，其余加入 LAN 网桥
          </p>
        </div>
      )}

      <div className="rounded-lg border border-slate-800 bg-slate-950/50 p-3">
        <button
          type="button"
          onClick={() => setShowCustomNames((v) => !v)}
          className="flex w-full items-center justify-between text-xs font-medium text-slate-300"
        >
          <span>自定义接口与池名称（默认 br-lan / dhcpPool1）</span>
          {showCustomNames ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
        </button>
        {showCustomNames && (
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <div>
              <label className="text-xs text-slate-400">内网网桥名 (brName)</label>
              <input
                value={cfg.br_name}
                onChange={(e) => onChange({ br_name: e.target.value })}
                onBlur={() => trimConfigField(cfg, 'br_name', onChange)}
                placeholder="br-lan"
                className={inputCls}
              />
            </div>
            <div>
              <label className="text-xs text-slate-400">DHCP 地址池名 (poolName)</label>
              <input
                value={cfg.pool_name}
                onChange={(e) => onChange({ pool_name: e.target.value })}
                onBlur={() => trimConfigField(cfg, 'pool_name', onChange)}
                placeholder="dhcpPool1"
                className={inputCls}
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export const WanFields: React.FC<FieldsProps> = ({ cfg, onChange, snippetMode }) => {
  const [showPwd, setShowPwd] = useState(false);
  const wanMode = cfg.wan_mode || 'pppoe';
  const defaultWanEth = `ether${cfg.wan_port || 1}.wan`;

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <button
          type="button"
          onClick={() => onChange({ wan_mode: 'pppoe' })}
          className={`rounded-xl border p-3.5 text-left transition ${
            wanMode === 'pppoe'
              ? 'border-sky-500 bg-sky-500/10 text-slate-100'
              : 'border-slate-800 bg-slate-950/60 text-slate-400 hover:border-slate-700'
          }`}
        >
          <div className="text-xs font-semibold">PPPoE 拨号（光猫桥接）</div>
          <p className="mt-1 text-[11px] text-slate-400">
            由 RouterOS 主动拨号获取公网 IP，并自动配置 NAT 伪装与默认路由
          </p>
        </button>
        <button
          type="button"
          onClick={() => onChange({ wan_mode: 'dhcp' })}
          className={`rounded-xl border p-3.5 text-left transition ${
            wanMode === 'dhcp'
              ? 'border-sky-500 bg-sky-500/10 text-slate-100'
              : 'border-slate-800 bg-slate-950/60 text-slate-400 hover:border-slate-700'
          }`}
        >
          <div className="text-xs font-semibold">DHCP 客户端（光猫/上级路由拨号）</div>
          <p className="mt-1 text-[11px] text-slate-400">
            无需宽带账号密码，在 WAN 口启用 DHCP Client 自动拿地址并做 NAT 伪装
          </p>
        </button>
      </div>

      {wanMode === 'pppoe' ? (
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="text-xs text-slate-300">PPPoE 用户名 *</label>
              <input
                value={cfg.pppoe_user}
                onChange={(e) => onChange({ pppoe_user: e.target.value })}
                onBlur={() => trimConfigField(cfg, 'pppoe_user', onChange)}
                placeholder="宽带账号"
                className={inputCls}
              />
            </div>
            <div>
              <label className="text-xs text-slate-300">PPPoE 密码 *</label>
              <div className="relative mt-1">
                <input
                  type={showPwd ? 'text' : 'password'}
                  value={cfg.pppoe_password}
                  onChange={(e) => onChange({ pppoe_password: e.target.value })}
                  placeholder="宽带密码"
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
                value={cfg.pppoe_password}
                onTrim={(v) => onChange({ pppoe_password: v })}
              />
            </div>
            <div>
              <label className="text-xs text-slate-300">PPPoE 接口名</label>
              <input
                value={cfg.pppoe_name}
                onChange={(e) => onChange({ pppoe_name: e.target.value })}
                onBlur={() => trimConfigField(cfg, 'pppoe_name', onChange)}
                placeholder="pppoe-out1"
                className={inputCls}
              />
            </div>
          </div>

          <div className="rounded-lg border border-slate-800 bg-slate-950/50 p-3 space-y-2.5">
            <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-200">
              <input
                type="checkbox"
                checked={Boolean(cfg.enable_modem_access)}
                onChange={(e) => onChange({ enable_modem_access: e.target.checked })}
                className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-950 accent-sky-500"
              />
              顺带配置桥接光猫管理访问（在物理 WAN 口挂静态 IP + 精准 masquerade，不影响拨号）
            </label>
            {cfg.enable_modem_access && (
              <div className="grid gap-3 sm:grid-cols-[240px_1fr]">
                <div>
                  <label className="text-[11px] text-slate-400">WAN 物理口辅助 IP (CIDR)</label>
                  <input
                    value={cfg.modem_interface_ip || '192.168.1.2/24'}
                    onChange={(e) => onChange({ modem_interface_ip: e.target.value })}
                    onBlur={() => trimConfigField(cfg, 'modem_interface_ip', onChange)}
                    placeholder="192.168.1.2/24"
                    className={inputCls}
                  />
                </div>
                <div className="flex items-end pb-1.5 text-[11px] text-slate-400">
                  填与光猫同网段但非光猫本机的 IP（如光猫为 192.168.1.1 则填 192.168.1.2/24），请勿与内网网段冲突。
                </div>
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3 text-xs text-slate-300">
          DHCP 模式将在物理口{' '}
          <code className="rounded bg-slate-800 px-1.5 py-0.5 text-sky-300">
            {effectiveWanEthName(cfg)}
          </code>{' '}
          上创建 <code className="text-slate-200">/ip dhcp-client</code>，同时关闭{' '}
          <code className="text-slate-200">use-peer-dns</code>，统一使用你填写的 DNS 服务器。
        </div>
      )}

      {snippetMode && (
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="text-xs text-slate-300">目标路由器 WAN 物理口名</label>
              <input
                value={cfg.wan_eth_name || ''}
                onChange={(e) => onChange({ wan_eth_name: e.target.value })}
                onBlur={() => trimConfigField(cfg, 'wan_eth_name', onChange)}
                placeholder={`留空默认 ${defaultWanEth}（如 ether1）`}
                className={inputCls}
              />
            </div>
            <div>
              <label className="text-xs text-slate-300">DNS 缓存大小 (cache-size)</label>
              <input
                value={cfg.dns_cache_size || '10M'}
                onChange={(e) => onChange({ dns_cache_size: e.target.value })}
                placeholder="10M"
                className={inputCls}
              />
            </div>
          </div>
          <div className="space-y-1.5">
            <label className="text-xs text-slate-300">DNS 服务器</label>
            <DNSServerPicker
              compact
              value={cfg.dns_server}
              onChange={(val) => onChange({ dns_server: val })}
            />
          </div>
        </div>
      )}
    </div>
  );
};

export const TimeNTPFields: React.FC<FieldsProps> = ({ cfg, onChange, snippetMode }) => {
  const tzOptions = useMemo(() => getTimeZoneOptions(), []);
  const enabled = snippetMode ? true : cfg.enable_time_ntp !== false;

  return (
    <div className="space-y-3">
      {!snippetMode && (
        <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-200">
          <input
            type="checkbox"
            checked={enabled}
            onChange={(e) => onChange({ enable_time_ntp: e.target.checked })}
            className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-950 accent-sky-500"
          />
          配置系统时区与 NTP 自动对时（推荐）
        </label>
      )}

      {enabled && (
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="text-xs text-slate-300">系统时区 (time-zone-name)</label>
            <div className="mt-1">
              <SearchableSelect
                mono
                value={cfg.time_zone || 'Asia/Shanghai'}
                onChange={(val) => onChange({ time_zone: val })}
                options={tzOptions}
                placeholder="选择时区..."
                searchPlaceholder="搜索城市、地区或 UTC 偏移（如 Shanghai / +08:00）"
                emptyText="未找到匹配的时区"
              />
            </div>
            <p className="mt-1 text-[11px] text-slate-500">
              支持全部 {tzOptions.length} 个 IANA 时区，可按城市或偏移量搜索
            </p>
          </div>

          <div className="space-y-2">
            <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-300">
              <input
                type="checkbox"
                checked={cfg.enable_ntp !== false}
                onChange={(e) => onChange({ enable_ntp: e.target.checked })}
                className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-950 accent-sky-500"
              />
              开启 NTP 客户端自动校时
            </label>
            {cfg.enable_ntp !== false && (
              <div>
                <input
                  value={cfg.ntp_servers ?? 'time.apple.com,time.windows.com'}
                  onChange={(e) => onChange({ ntp_servers: e.target.value })}
                  onBlur={() => trimConfigField(cfg, 'ntp_servers', onChange)}
                  placeholder="time.apple.com,time.windows.com"
                  className={inputCls}
                />
                <p className="mt-1 text-[11px] text-slate-500">多个 NTP 服务器用逗号分隔</p>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export const AdminFields: React.FC<FieldsProps> = ({ cfg, onChange }) => {
  const [showPwd, setShowPwd] = useState(false);
  const strength = useMemo(
    () => evaluatePasswordStrength(cfg.admin_user, cfg.admin_user_password),
    [cfg.admin_user, cfg.admin_user_password],
  );

  const barColor =
    strength.level === 'strong'
      ? 'bg-emerald-400'
      : strength.level === 'medium'
        ? 'bg-amber-400'
        : 'bg-rose-400';
  const textColor =
    strength.level === 'strong'
      ? 'text-emerald-300'
      : strength.level === 'medium'
        ? 'text-amber-300'
        : 'text-rose-300';

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="text-xs text-slate-300">新建管理员用户名</label>
          <input
            value={cfg.admin_user}
            onChange={(e) => onChange({ admin_user: e.target.value })}
            onBlur={() => trimConfigField(cfg, 'admin_user', onChange)}
            placeholder="userxx1"
            className={inputCls}
          />
        </div>
        <div>
          <div className="flex items-center justify-between gap-2">
            <label className="text-xs text-slate-300">管理员密码 *</label>
            <button
              type="button"
              onClick={() => {
                onChange({ admin_user_password: generateStrongPassword(16) });
                setShowPwd(true);
              }}
              className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800/80 px-2 py-0.5 text-[11px] text-sky-300 hover:bg-slate-800"
              title="使用浏览器 Web Crypto API 本地生成 16 位强密码"
            >
              <RefreshCw className="h-3 w-3" />
              生成强密码
            </button>
          </div>
          <div className="relative mt-1">
            <input
              type={showPwd ? 'text' : 'password'}
              value={cfg.admin_user_password}
              onChange={(e) => onChange({ admin_user_password: e.target.value })}
              placeholder="建议至少 8 位，混合大小写、数字或符号"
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
            value={cfg.admin_user_password}
            onTrim={(v) => onChange({ admin_user_password: v })}
          />

          {strength.level !== 'empty' && (
            <div className="mt-2 space-y-1">
              <div className="flex items-center gap-2">
                <div className="flex flex-1 gap-1">
                  {[1, 2, 3].map((idx) => (
                    <span
                      key={idx}
                      className={`h-1 flex-1 rounded-full ${
                        idx <= strength.score ? barColor : 'bg-slate-800'
                      }`}
                    />
                  ))}
                </div>
                <span className={`text-[11px] font-medium ${textColor}`}>
                  强度：{strength.label}
                </span>
              </div>
              {strength.issues.length > 0 && (
                <p className="text-[11px] text-amber-300/90">
                  {strength.issues.join('；')}（仅提醒，不阻止生成）
                </p>
              )}
            </div>
          )}
        </div>
      </div>

      <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-slate-800 bg-slate-950/60 p-3 text-xs">
        <input
          type="checkbox"
          checked={cfg.disable_default_admin !== false}
          onChange={(e) => onChange({ disable_default_admin: e.target.checked })}
          className="mt-0.5 h-3.5 w-3.5 rounded border-slate-600 bg-slate-950 accent-sky-500"
        />
        <div>
          <div className="font-medium text-slate-200">禁用系统自带 admin 账号（推荐）</div>
          <div className="mt-0.5 text-[11px] text-slate-400">
            创建完新账号并授予 full 权限后执行 <code className="text-slate-300">/user disable admin</code>，降低暴力破解风险。
          </div>
        </div>
      </label>
    </div>
  );
};
