import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, Eye, EyeOff, RefreshCw } from 'lucide-react';
import type { ROSSetupConfig } from '../../types/api';
import { ComboInput } from '../ComboInput';
import { SearchableSelect } from '../SearchableSelect';
import { DNSServerPicker } from './DNSServerPicker';
import { evaluatePasswordStrength, generateStrongPassword } from './passwordStrength';
import { SecretWhitespaceHint } from './SecretWhitespaceHint';
import { SetupField, setupInputCls } from './SetupField';
import {
  SUBNET_PRESETS,
  effectiveWanEthName,
  previewIPv4Network,
  trimConfigField,
} from './setupTypes';
import { DEFAULT_ADMIN_USER } from './setupValidation';
import { SubnetVisualizer } from './SubnetVisualizer';
import { getTimeZoneOptions } from './timezones';

interface FieldsProps {
  cfg: ROSSetupConfig;
  onChange: (patch: Partial<ROSSetupConfig>) => void;
  snippetMode?: boolean;
  /** 需要就地提示的错误，键为字段名。 */
  errors?: Record<string, string>;
}

const chipCls = (active: boolean) =>
  `rounded border px-2 py-0.5 text-[11px] transition ${
    active
      ? 'border-sky-500/60 bg-sky-500/15 text-sky-300'
      : 'border-slate-700 bg-slate-900 text-slate-300 hover:border-slate-600'
  }`;

const PasswordToggle: React.FC<{ shown: boolean; onToggle: () => void }> = ({ shown, onToggle }) => (
  <button
    type="button"
    onClick={onToggle}
    aria-label={shown ? '隐藏密码' : '显示密码'}
    title={shown ? '隐藏密码' : '显示密码'}
    className="absolute inset-y-0 right-0 flex items-center px-2.5 text-slate-500 hover:text-slate-300"
  >
    {shown ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
  </button>
);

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
  const followRouterDNS = !(cfg.dhcp_dns || '').trim();
  const directUpstreamDNS = !followRouterDNS && (cfg.dhcp_dns || '').trim() === cfg.dns_server.trim();

  return (
    <div className="space-y-6">
      <section className="space-y-3">
        <h3 className="text-sm font-medium text-slate-200">网段与地址池</h3>
        <SetupField
          name="subnet"
          label="内网网段 (CIDR)"
          required
          className="sm:max-w-md"
          hint="可选常用预设，也可直接输入"
          aside={
            !isPreset && cfg.subnet.trim() ? (
              <span className="rounded border border-sky-500/30 bg-sky-500/10 px-1.5 py-0.5 text-[10px] text-sky-300">
                自定义
              </span>
            ) : undefined
          }
        >
          {(control) => (
            <ComboInput
              id={control.id}
              invalid={!netPreview.calc}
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
              placeholder="例如 10.1.0.0/22"
              toggleTitle="展开常用网段预设"
              showAllOnExactMatch
            />
          )}
        </SetupField>
        <SubnetVisualizer cfg={cfg} onChange={onChange} />
      </section>

      <section className="space-y-3">
        <h3 className="text-sm font-medium text-slate-200">DNS</h3>
        {!snippetMode && (
          <div className="space-y-1.5">
            <span className="block text-xs text-slate-300">路由器上游 DNS（可多选，按顺序使用）</span>
            <DNSServerPicker value={cfg.dns_server} onChange={(val) => onChange({ dns_server: val })} />
            <p className="text-[11px] text-slate-500">
              已自动关闭运营商下发的 DNS（<code className="text-slate-400">use-peer-dns</code>），只用这里填写的服务器。
            </p>
          </div>
        )}
        <div className="grid gap-3 sm:grid-cols-[1fr_200px]">
          <SetupField
            name="dhcp_dns"
            label="下发给终端的 DNS"
            hint={`留空则终端统一使用路由器 ${routerIP}，可享受缓存与内网域名；由旁路由接管 DNS 时填旁路由 IP`}
            aside={
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  aria-pressed={followRouterDNS}
                  onClick={() => onChange({ dhcp_dns: '' })}
                  className={chipCls(followRouterDNS)}
                >
                  跟随路由器（推荐）
                </button>
                <button
                  type="button"
                  aria-pressed={directUpstreamDNS}
                  onClick={() => onChange({ dhcp_dns: cfg.dns_server })}
                  className={chipCls(directUpstreamDNS)}
                >
                  直连上游
                </button>
              </div>
            }
          >
            {(control) => (
              <input
                {...control}
                value={cfg.dhcp_dns || ''}
                onChange={(e) => onChange({ dhcp_dns: e.target.value })}
                onBlur={() => trimConfigField(cfg, 'dhcp_dns', onChange)}
                placeholder={`${routerIP}（多个用英文逗号分隔）`}
                className={setupInputCls}
              />
            )}
          </SetupField>
          <SetupField name="dns_cache_size" label="DNS 缓存大小" hint="例如 10M">
            {(control) => (
              <input
                {...control}
                value={cfg.dns_cache_size || '10M'}
                onChange={(e) => onChange({ dns_cache_size: e.target.value })}
                onBlur={() => trimConfigField(cfg, 'dns_cache_size', onChange)}
                placeholder="10M"
                className={setupInputCls}
              />
            )}
          </SetupField>
        </div>
      </section>

      <div className="rounded-lg border border-slate-800 bg-slate-950/50 p-3">
        <button
          type="button"
          aria-expanded={showCustomNames}
          onClick={() => setShowCustomNames((v) => !v)}
          className="flex w-full items-center justify-between gap-2 text-left text-xs font-medium text-slate-300"
        >
          <span>
            网桥与地址池名称
            <span className="ml-2 font-mono text-[11px] font-normal text-slate-500">
              {cfg.br_name} / {cfg.pool_name}
            </span>
          </span>
          {showCustomNames ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
        </button>
        {showCustomNames && (
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <SetupField name="br_name" label="内网网桥名">
              {(control) => (
                <input
                  {...control}
                  value={cfg.br_name}
                  onChange={(e) => onChange({ br_name: e.target.value })}
                  onBlur={() => trimConfigField(cfg, 'br_name', onChange)}
                  placeholder="br-lan"
                  className={setupInputCls}
                />
              )}
            </SetupField>
            <SetupField name="pool_name" label="DHCP 地址池名">
              {(control) => (
                <input
                  {...control}
                  value={cfg.pool_name}
                  onChange={(e) => onChange({ pool_name: e.target.value })}
                  onBlur={() => trimConfigField(cfg, 'pool_name', onChange)}
                  placeholder="dhcpPool1"
                  className={setupInputCls}
                />
              )}
            </SetupField>
          </div>
        )}
      </div>
    </div>
  );
};

const WAN_MODES = [
  { id: 'pppoe', title: 'PPPoE 拨号', desc: '光猫已改桥接，由 RouterOS 拨号获取公网 IP' },
  { id: 'dhcp', title: 'DHCP 自动获取', desc: '光猫或上级路由负责拨号，不需要宽带账号' },
] as const;

export const WanFields: React.FC<FieldsProps> = ({ cfg, onChange, snippetMode, errors = {} }) => {
  const [showPwd, setShowPwd] = useState(false);
  const wanMode = cfg.wan_mode || 'pppoe';
  const wanPort = cfg.wan_port || 1;
  const defaultWanEth = `ether${wanPort}.wan`;

  return (
    <div className="space-y-4">
      <div role="radiogroup" aria-label="上网方式" className="grid gap-3 sm:grid-cols-2">
        {WAN_MODES.map((item) => {
          const active = wanMode === item.id;
          return (
            <button
              key={item.id}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => onChange({ wan_mode: item.id })}
              className={`flex items-start gap-3 rounded-xl border p-3.5 text-left transition ${
                active
                  ? 'border-sky-500 bg-sky-500/10'
                  : 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
              }`}
            >
              <span
                className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                  active ? 'border-sky-500' : 'border-slate-600'
                }`}
              >
                {active && <span className="h-2 w-2 rounded-full bg-sky-500" />}
              </span>
              <span>
                <span className="block text-xs font-semibold text-slate-100">{item.title}</span>
                <span className="mt-1 block text-[11px] text-slate-400">{item.desc}</span>
              </span>
            </button>
          );
        })}
      </div>

      {!snippetMode && (
        <SetupField
          name="wan_port"
          label="外网线插在第几个网口"
          className="sm:max-w-md"
          hint={
            <>
              该网口会命名为 <code className="text-slate-400">{defaultWanEth}</code>，其余网口都加入内网
            </>
          }
        >
          {(control) => (
            <input
              {...control}
              type="number"
              min={1}
              max={64}
              value={wanPort}
              onChange={(e) => onChange({ wan_port: Math.max(1, Number(e.target.value) || 1) })}
              className={setupInputCls}
            />
          )}
        </SetupField>
      )}

      {wanMode === 'pppoe' ? (
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-3">
            <SetupField name="pppoe_user" label="宽带用户名" required error={errors.pppoe_user}>
              {(control) => (
                <input
                  {...control}
                  value={cfg.pppoe_user}
                  onChange={(e) => onChange({ pppoe_user: e.target.value })}
                  onBlur={() => trimConfigField(cfg, 'pppoe_user', onChange)}
                  autoComplete="off"
                  placeholder="宽带账号"
                  className={setupInputCls}
                />
              )}
            </SetupField>
            <div>
              <SetupField name="pppoe_password" label="宽带密码" required error={errors.pppoe_password}>
                {(control) => (
                  <div className="relative">
                    <input
                      {...control}
                      type={showPwd ? 'text' : 'password'}
                      value={cfg.pppoe_password}
                      onChange={(e) => onChange({ pppoe_password: e.target.value })}
                      autoComplete="new-password"
                      placeholder="宽带密码"
                      className={`${setupInputCls} pr-9`}
                    />
                    <PasswordToggle shown={showPwd} onToggle={() => setShowPwd((v) => !v)} />
                  </div>
                )}
              </SetupField>
              <SecretWhitespaceHint
                value={cfg.pppoe_password}
                onTrim={(v) => onChange({ pppoe_password: v })}
              />
            </div>
            <SetupField name="pppoe_name" label="PPPoE 接口名">
              {(control) => (
                <input
                  {...control}
                  value={cfg.pppoe_name}
                  onChange={(e) => onChange({ pppoe_name: e.target.value })}
                  onBlur={() => trimConfigField(cfg, 'pppoe_name', onChange)}
                  placeholder="pppoe-out1"
                  className={setupInputCls}
                />
              )}
            </SetupField>
          </div>

          <div className="space-y-2.5 rounded-lg border border-slate-800 bg-slate-950/50 p-3">
            <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-200">
              <input
                type="checkbox"
                checked={Boolean(cfg.enable_modem_access)}
                onChange={(e) => onChange({ enable_modem_access: e.target.checked })}
                className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-950 accent-sky-500"
              />
              允许从内网访问桥接光猫的管理页（不影响拨号）
            </label>
            {cfg.enable_modem_access && (
              <SetupField
                name="modem_interface_ip"
                label="外网口辅助 IP (CIDR)"
                className="sm:max-w-md"
                hint="与光猫同网段但不能是光猫自己的 IP：光猫为 192.168.1.1 时填 192.168.1.2/24，且不能与内网网段冲突"
              >
                {(control) => (
                  <input
                    {...control}
                    value={cfg.modem_interface_ip || '192.168.1.2/24'}
                    onChange={(e) => onChange({ modem_interface_ip: e.target.value })}
                    onBlur={() => trimConfigField(cfg, 'modem_interface_ip', onChange)}
                    placeholder="192.168.1.2/24"
                    className={setupInputCls}
                  />
                )}
              </SetupField>
            )}
          </div>
        </div>
      ) : (
        <p className="rounded-lg border border-slate-800 bg-slate-950/60 p-3 text-xs text-slate-300">
          会在 <code className="text-sky-300">{effectiveWanEthName(cfg)}</code> 上自动获取地址，DNS
          仍统一使用你填写的服务器，不采用上级下发的。
        </p>
      )}

      {snippetMode && (
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <SetupField name="wan_eth_name" label="目标路由器的外网物理口名">
              {(control) => (
                <input
                  {...control}
                  value={cfg.wan_eth_name || ''}
                  onChange={(e) => onChange({ wan_eth_name: e.target.value })}
                  onBlur={() => trimConfigField(cfg, 'wan_eth_name', onChange)}
                  placeholder={`留空默认 ${defaultWanEth}（如 ether1）`}
                  className={setupInputCls}
                />
              )}
            </SetupField>
            <SetupField name="dns_cache_size" label="DNS 缓存大小">
              {(control) => (
                <input
                  {...control}
                  value={cfg.dns_cache_size || '10M'}
                  onChange={(e) => onChange({ dns_cache_size: e.target.value })}
                  placeholder="10M"
                  className={setupInputCls}
                />
              )}
            </SetupField>
          </div>
          <div className="space-y-1.5">
            <span className="block text-xs text-slate-300">DNS 服务器</span>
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
            <span className="flex min-h-6 items-center text-xs text-slate-300">系统时区</span>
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
          </div>

          <div>
            <label className="flex min-h-6 cursor-pointer items-center gap-2 text-xs text-slate-300">
              <input
                type="checkbox"
                checked={cfg.enable_ntp !== false}
                onChange={(e) => onChange({ enable_ntp: e.target.checked })}
                className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-950 accent-sky-500"
              />
              通过 NTP 自动校时
            </label>
            {cfg.enable_ntp !== false && (
              <>
                <input
                  aria-label="NTP 服务器"
                  value={cfg.ntp_servers ?? 'time.apple.com,time.windows.com'}
                  onChange={(e) => onChange({ ntp_servers: e.target.value })}
                  onBlur={() => trimConfigField(cfg, 'ntp_servers', onChange)}
                  placeholder="time.apple.com,time.windows.com"
                  className={`mt-1 ${setupInputCls}`}
                />
                <p className="mt-1 text-[11px] text-slate-500">多个服务器用逗号分隔</p>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export const AdminFields: React.FC<FieldsProps> = ({ cfg, onChange, snippetMode, errors = {} }) => {
  const [showPwd, setShowPwd] = useState(false);
  const updatesDefaultAdmin = Boolean(snippetMode) && cfg.admin_user.trim() === DEFAULT_ADMIN_USER;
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
        <SetupField
          name="admin_user"
          label={snippetMode ? '管理员用户名' : '新建管理员用户名'}
          error={errors.admin_user}
          hint={
            updatesDefaultAdmin ? (
              <span className="text-amber-300/90">
                将修改现有 admin 的密码，不会禁用它（已禁用的会重新启用）；建议改用其他用户名。
              </span>
            ) : snippetMode ? (
              '账号不存在时新建，已存在时更新密码。'
            ) : undefined
          }
        >
          {(control) => (
            <input
              {...control}
              value={cfg.admin_user}
              onChange={(e) => onChange({ admin_user: e.target.value })}
              onBlur={() => trimConfigField(cfg, 'admin_user', onChange)}
              autoComplete="off"
              placeholder="userxx1"
              className={setupInputCls}
            />
          )}
        </SetupField>
        <div>
          <SetupField
            name="admin_user_password"
            label="管理员密码"
            required
            error={errors.admin_user_password}
            aside={
              <button
                type="button"
                onClick={() => {
                  onChange({ admin_user_password: generateStrongPassword(16) });
                  setShowPwd(true);
                }}
                className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800/80 px-2 py-0.5 text-[11px] text-sky-300 hover:bg-slate-800"
                title="在浏览器本地生成 16 位强密码"
              >
                <RefreshCw className="h-3 w-3" />
                生成强密码
              </button>
            }
          >
            {(control) => (
              <div className="relative">
                <input
                  {...control}
                  type={showPwd ? 'text' : 'password'}
                  value={cfg.admin_user_password}
                  onChange={(e) => onChange({ admin_user_password: e.target.value })}
                  autoComplete="new-password"
                  placeholder="至少 8 位，混合大小写、数字或符号"
                  className={`${setupInputCls} pr-9`}
                />
                <PasswordToggle shown={showPwd} onToggle={() => setShowPwd((v) => !v)} />
              </div>
            )}
          </SetupField>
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

      <label
        className={`flex items-start gap-2.5 rounded-lg border border-slate-800 bg-slate-950/60 p-3 text-xs ${
          updatesDefaultAdmin ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'
        }`}
      >
        <input
          type="checkbox"
          disabled={updatesDefaultAdmin}
          checked={!updatesDefaultAdmin && cfg.disable_default_admin !== false}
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
