import React, { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import type { ROSSetupConfig } from '../../types/api';
import { SecretWhitespaceHint } from './SecretWhitespaceHint';
import { effectiveIPv6Interface, trimConfigField } from './setupTypes';

interface FieldsProps {
  cfg: ROSSetupConfig;
  onChange: (patch: Partial<ROSSetupConfig>) => void;
}

const inputCls =
  'mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none';

export const BackupFields: React.FC<FieldsProps> = ({ cfg, onChange }) => {
  const [showPwd, setShowPwd] = useState(false);

  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-3">
        <div>
          <label className="block text-xs text-slate-300">备份收件邮箱 *</label>
          <input
            value={cfg.backup_email_to || ''}
            onChange={(e) => onChange({ backup_email_to: e.target.value })}
            onBlur={() => trimConfigField(cfg, 'backup_email_to', onChange)}
            placeholder={
              cfg.email_from?.trim()
                ? `留空跟随 ${cfg.email_from.trim()}`
                : cfg.email_user
                  ? `留空跟随 ${cfg.email_user}`
                  : 'ops@example.com'
            }
            className={inputCls}
          />
        </div>
        <div>
          <label className="block text-xs text-slate-300">文件名前缀</label>
          <input
            value={cfg.backup_prefix || 'ROS-Backup-'}
            onChange={(e) => onChange({ backup_prefix: e.target.value })}
            onBlur={() => trimConfigField(cfg, 'backup_prefix', onChange)}
            placeholder="ROS-Backup-"
            className={inputCls}
          />
        </div>
        <div>
          <label className="block text-xs text-slate-300">执行周期 (interval)</label>
          <input
            value={cfg.backup_interval || '3d'}
            onChange={(e) => onChange({ backup_interval: e.target.value })}
            onBlur={() => trimConfigField(cfg, 'backup_interval', onChange)}
            placeholder="3d"
            className={inputCls}
          />
        </div>
      </div>

      <div className="grid gap-2 sm:grid-cols-2">
        <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-slate-800 bg-slate-950/50 p-3 text-xs">
          <input
            type="checkbox"
            checked={cfg.backup_include_rsc !== false}
            onChange={(e) => onChange({ backup_include_rsc: e.target.checked })}
            className="mt-0.5 h-3.5 w-3.5 rounded border-slate-600 bg-slate-950 accent-sky-500"
          />
          <div>
            <div className="font-medium text-slate-200">同时导出 .rsc 文本配置</div>
            <div className="text-[11px] text-slate-400">
              附带 /export show-sensitive 文本文件，方便跨版本或跨型号对照恢复
            </div>
          </div>
        </label>

        <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-slate-800 bg-slate-950/50 p-3 text-xs">
          <input
            type="checkbox"
            checked={Boolean(cfg.backup_encrypt)}
            onChange={(e) => onChange({ backup_encrypt: e.target.checked })}
            className="mt-0.5 h-3.5 w-3.5 rounded border-slate-600 bg-slate-950 accent-sky-500"
          />
          <div>
            <div className="font-medium text-slate-200">加密 .backup 快照文件</div>
            <div className="text-[11px] text-slate-400">开启后需要填写备份加密密码</div>
          </div>
        </label>
      </div>

      {cfg.backup_encrypt && (
        <div className="max-w-sm">
          <label className="block text-xs text-slate-300">.backup 加密密码 *</label>
          <div className="relative mt-1">
            <input
              type={showPwd ? 'text' : 'password'}
              value={cfg.backup_password || ''}
              onChange={(e) => onChange({ backup_password: e.target.value })}
              placeholder="备份加密密码"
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
            value={cfg.backup_password || ''}
            onTrim={(v) => onChange({ backup_password: v })}
          />
        </div>
      )}
    </div>
  );
};

export const CFDDNSFields: React.FC<FieldsProps> = ({ cfg, onChange }) => {
  const [showToken, setShowToken] = useState(false);
  const autoV4Iface = effectiveIPv6Interface({ ...cfg, ipv6_interface: '' });

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="block text-xs text-slate-300">完整域名 *</label>
          <input
            value={cfg.cf_ddns_domain || ''}
            onChange={(e) => onChange({ cf_ddns_domain: e.target.value })}
            onBlur={() => trimConfigField(cfg, 'cf_ddns_domain', onChange)}
            placeholder="home.example.com"
            className={inputCls}
          />
        </div>
        <div>
          <label className="block text-xs text-slate-300">邮件通知收件人（可选）</label>
          <input
            value={cfg.cf_ddns_email_to || ''}
            onChange={(e) => onChange({ cf_ddns_email_to: e.target.value })}
            onBlur={() => trimConfigField(cfg, 'cf_ddns_email_to', onChange)}
            placeholder="留空则不发通知邮件"
            className={inputCls}
          />
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="block text-xs text-slate-300">Cloudflare Zone ID（可留空后在路由器填）</label>
          <input
            value={cfg.cf_ddns_zone_id || ''}
            onChange={(e) => onChange({ cf_ddns_zone_id: e.target.value })}
            onBlur={() => trimConfigField(cfg, 'cf_ddns_zone_id', onChange)}
            placeholder="留空脚本内生成占位符"
            className={inputCls}
          />
        </div>
        <div>
          <label className="block text-xs text-slate-300">Cloudflare API Token（可留空后在路由器填）</label>
          <div className="relative mt-1">
            <input
              type={showToken ? 'text' : 'password'}
              value={cfg.cf_ddns_token || ''}
              onChange={(e) => onChange({ cf_ddns_token: e.target.value })}
              placeholder="留空脚本内生成占位符"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 pr-9 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
            />
            <button
              type="button"
              onClick={() => setShowToken((v) => !v)}
              className="absolute right-2.5 top-2 text-slate-500 hover:text-slate-300"
              title={showToken ? '隐藏 Token' : '显示 Token'}
            >
              {showToken ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
            </button>
          </div>
          <SecretWhitespaceHint
            value={cfg.cf_ddns_token || ''}
            onTrim={(v) => onChange({ cf_ddns_token: v })}
          />
        </div>
      </div>

      <div className="flex flex-wrap gap-4 rounded-lg border border-slate-800 bg-slate-950/50 p-3 text-xs">
        <label className="flex cursor-pointer items-center gap-2 text-slate-200">
          <input
            type="checkbox"
            checked={cfg.cf_ddns_record_v4 !== false}
            onChange={(e) => onChange({ cf_ddns_record_v4: e.target.checked })}
            className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-950 accent-sky-500"
          />
          更新 IPv4 (A 记录)
        </label>
        <label className="flex cursor-pointer items-center gap-2 text-slate-200">
          <input
            type="checkbox"
            checked={cfg.cf_ddns_record_v6 !== false}
            onChange={(e) => onChange({ cf_ddns_record_v6: e.target.checked })}
            className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-950 accent-sky-500"
          />
          更新 IPv6 (AAAA 记录)
        </label>
        <label className="flex cursor-pointer items-center gap-2 text-slate-200">
          <input
            type="checkbox"
            checked={Boolean(cfg.cf_ddns_proxied)}
            onChange={(e) => onChange({ cf_ddns_proxied: e.target.checked })}
            className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-950 accent-sky-500"
          />
          开启 Cloudflare 代理（小黄云）
        </label>
        <label className="flex cursor-pointer items-center gap-2 text-slate-200">
          <input
            type="checkbox"
            checked={cfg.cf_ddns_sync_pub_ip !== false}
            onChange={(e) => onChange({ cf_ddns_sync_pub_ip: e.target.checked })}
            className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-950 accent-sky-500"
          />
          同步公网 IPv4 列表（供端口映射使用）
        </label>
        {(cfg.wan_mode || 'pppoe') === 'pppoe' && (
          <label className="flex cursor-pointer items-center gap-2 text-slate-200">
            <input
              type="checkbox"
              checked={cfg.cf_ddns_ppp_on_up !== false}
              onChange={(e) => onChange({ cf_ddns_ppp_on_up: e.target.checked })}
              className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-950 accent-sky-500"
            />
            PPPoE 重拨 on-up 秒级更新（专用 profile，延时 5s 等 IPv6）
          </label>
        )}
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <label className="block text-xs text-slate-300">IPv4 取址接口</label>
          <input
            value={cfg.cf_ddns_v4_interface || ''}
            onChange={(e) => onChange({ cf_ddns_v4_interface: e.target.value })}
            onBlur={() => trimConfigField(cfg, 'cf_ddns_v4_interface', onChange)}
            placeholder={`自动 ${autoV4Iface}`}
            className={inputCls}
          />
        </div>
        <div>
          <label className="block text-xs text-slate-300">IPv6 取址接口</label>
          <input
            value={cfg.cf_ddns_v6_interface || ''}
            onChange={(e) => onChange({ cf_ddns_v6_interface: e.target.value })}
            onBlur={() => trimConfigField(cfg, 'cf_ddns_v6_interface', onChange)}
            placeholder={`自动 ${cfg.br_name || 'br-lan'}`}
            className={inputCls}
          />
        </div>
        <div>
          <label className="block text-xs text-slate-300">TTL（1=自动）</label>
          <input
            type="number"
            min={1}
            max={86400}
            value={cfg.cf_ddns_ttl || 300}
            onChange={(e) => onChange({ cf_ddns_ttl: Number(e.target.value) || 300 })}
            className={inputCls}
          />
        </div>
        <div>
          <label className="block text-xs text-slate-300">邮件标题前缀</label>
          <input
            value={cfg.cf_ddns_title || '[RouterOS]'}
            onChange={(e) => onChange({ cf_ddns_title: e.target.value })}
            placeholder="[RouterOS]"
            className={inputCls}
          />
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <label className="block text-xs text-slate-300">快检周期 (缓存比对)</label>
          <input
            value={cfg.cf_ddns_fast_interval || '2m'}
            onChange={(e) => onChange({ cf_ddns_fast_interval: e.target.value })}
            onBlur={() => trimConfigField(cfg, 'cf_ddns_fast_interval', onChange)}
            placeholder="2m"
            className={inputCls}
          />
        </div>
        <div>
          <label className="block text-xs text-slate-300">兜底校准周期 (直查 CF)</label>
          <input
            value={cfg.cf_ddns_sync_interval || '1d'}
            onChange={(e) => onChange({ cf_ddns_sync_interval: e.target.value })}
            onBlur={() => trimConfigField(cfg, 'cf_ddns_sync_interval', onChange)}
            placeholder="1d"
            className={inputCls}
          />
        </div>
        <div>
          <label className="block text-xs text-slate-300">IPv4 缓存列表名</label>
          <input
            value={cfg.cf_ddns_v4_cache_list || 'pub_ip_cf'}
            onChange={(e) => onChange({ cf_ddns_v4_cache_list: e.target.value })}
            onBlur={() => trimConfigField(cfg, 'cf_ddns_v4_cache_list', onChange)}
            placeholder="pub_ip_cf"
            className={inputCls}
          />
        </div>
        <div>
          <label className="block text-xs text-slate-300">IPv6 缓存列表名</label>
          <input
            value={cfg.cf_ddns_v6_cache_list || 'pub_ipv6_cf'}
            onChange={(e) => onChange({ cf_ddns_v6_cache_list: e.target.value })}
            onBlur={() => trimConfigField(cfg, 'cf_ddns_v6_cache_list', onChange)}
            placeholder="pub_ipv6_cf"
            className={inputCls}
          />
        </div>
      </div>

      {cfg.cf_ddns_sync_pub_ip !== false && cfg.cf_ddns_record_v4 !== false && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label className="block text-xs text-slate-300">IPv4 公网列表名 (端口映射)</label>
            <input
              value={cfg.cf_ddns_v4_pub_list || 'pub_ip'}
              onChange={(e) => onChange({ cf_ddns_v4_pub_list: e.target.value })}
              onBlur={() => trimConfigField(cfg, 'cf_ddns_v4_pub_list', onChange)}
              placeholder="pub_ip"
              className={inputCls}
            />
          </div>
          <div className="flex items-end pb-2 text-[11px] text-slate-400 sm:col-span-1 lg:col-span-3">
            每次 IPv4 脚本取到 WAN IP 后按需创建/刷新该 address-list，避免端口映射因列表缺失或 IP 过期失效。
          </div>
        </div>
      )}
    </div>
  );
};
