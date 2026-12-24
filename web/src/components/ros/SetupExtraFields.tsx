import React from 'react';
import type { ROSSetupConfig } from '../../types/api';
import { Select } from '../Select';
import { effectiveIPv6Interface, trimConfigField } from './setupTypes';

interface FieldsProps {
  cfg: ROSSetupConfig;
  onChange: (patch: Partial<ROSSetupConfig>) => void;
}

const inputCls =
  'mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none';

export const SSHConfigFields: React.FC<FieldsProps> = ({ cfg, onChange }) => {
  const knownHostsMode =
    cfg.ssh_known_hosts_validation === undefined
      ? 'default'
      : cfg.ssh_known_hosts_validation
        ? 'yes'
        : 'no';

  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="block text-xs text-slate-300">主机密钥算法 (host-key-type)</label>
          <div className="mt-1">
            <Select
              mono
              value={cfg.ssh_host_key_type || ''}
              onChange={(val) => onChange({ ssh_host_key_type: val })}
              options={[
                { value: '', label: '保持默认' },
                { value: 'rsa', label: 'rsa（兼容旧客户端）' },
                { value: 'ed25519', label: 'ed25519（推荐）' },
              ]}
            />
          </div>
        </div>
        <div>
          <label className="block text-xs text-slate-300">known-hosts 校验 (known-hosts-validation)</label>
          <div className="mt-1">
            <Select
              mono
              value={knownHostsMode}
              onChange={(val) =>
                onChange({
                  ssh_known_hosts_validation:
                    val === 'default' ? undefined : val === 'yes',
                })
              }
              options={[
                { value: 'default', label: '保持默认（兼容 ROS 7.22 及更早版本）' },
                { value: 'no', label: 'no（不校验，需 ROS 7.25+）' },
                { value: 'yes', label: 'yes（开启校验，需 ROS 7.25+）' },
              ]}
            />
          </div>
        </div>
      </div>

      <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-300">
        <input
          type="checkbox"
          checked={cfg.ssh_strong_crypto !== false}
          onChange={(e) => onChange({ ssh_strong_crypto: e.target.checked })}
          className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-950 accent-sky-500"
        />
        开启 SSH 强加密套件 (strong-crypto=yes)
      </label>

      <div className="grid gap-3 sm:grid-cols-3">
        <div className="sm:col-span-2">
          <label className="block text-xs text-slate-300">管理员 SSH 公钥（可选，单行 OpenSSH 格式）</label>
          <input
            value={cfg.ssh_public_key || ''}
            onChange={(e) => onChange({ ssh_public_key: e.target.value })}
            onBlur={() => trimConfigField(cfg, 'ssh_public_key', onChange)}
            placeholder="ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAA... user@host"
            className={inputCls}
          />
          <p className="mt-1 text-[11px] text-slate-500">
            将绑定给账号 <code className="text-slate-300">{cfg.admin_user || 'userxx1'}</code>，支持免密 SSH 登录。
          </p>
        </div>
        <div>
          <label className="block text-xs text-slate-300">公钥备注 (info)</label>
          <input
            value={cfg.ssh_key_comment || ''}
            onChange={(e) => onChange({ ssh_key_comment: e.target.value })}
            onBlur={() => trimConfigField(cfg, 'ssh_key_comment', onChange)}
            placeholder="例如 M3Air"
            className={inputCls}
          />
        </div>
      </div>
    </div>
  );
};

export const UPnPFields: React.FC<FieldsProps> = ({ cfg, onChange }) => {
  const wanOut = effectiveIPv6Interface({ ...cfg, ipv6_interface: '' });
  return (
    <div className="space-y-3">
      <div className="rounded-lg border border-slate-800 bg-slate-950/50 p-3 text-xs text-slate-300">
        开启 <code className="text-sky-300">/ip upnp</code> 并自动绑定内部接口{' '}
        <code className="text-slate-200">{cfg.br_name || 'br-lan'}</code> 与外部接口{' '}
        <code className="text-slate-200">{wanOut}</code>，与防火墙的{' '}
        <code className="text-slate-200">upnplist</code> 规则联动。
      </div>

      <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-300">
        <input
          type="checkbox"
          checked={cfg.upnp_allow_disable_ext !== false}
          onChange={(e) => onChange({ upnp_allow_disable_ext: e.target.checked })}
          className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-950 accent-sky-500"
        />
        允许关闭外部接口映射 (allow-disable-external-interface=yes)
      </label>

      <div>
        <label className="block text-xs text-slate-300">UPnP 白名单 (upnplist，可选)</label>
        <textarea
          rows={3}
          value={cfg.upnp_whitelist || ''}
          onChange={(e) => onChange({ upnp_whitelist: e.target.value })}
          placeholder={'10.1.1.29|qbittorrent\n10.1.1.164|plex server'}
          className={inputCls}
        />
        <p className="mt-1 text-[11px] text-slate-500">
          支持每行一条或逗号分隔；格式为 <code className="text-slate-300">IP</code> 或{' '}
          <code className="text-slate-300">IP|备注</code>（也支持空格分隔备注）。
        </p>
      </div>
    </div>
  );
};

export const LoggingFields: React.FC<FieldsProps> = ({ cfg, onChange }) => (
  <div className="space-y-2">
    <label className="block text-xs text-slate-300">内存 info 日志 topics 规则</label>
    <input
      value={cfg.log_filter_topics || 'info,!fetch'}
      onChange={(e) => onChange({ log_filter_topics: e.target.value })}
      onBlur={() => trimConfigField(cfg, 'log_filter_topics', onChange)}
      placeholder="info,!fetch"
      className={inputCls}
    />
    <p className="text-[11px] text-slate-500">
      默认 <code className="text-slate-300">info,!fetch</code>：开启 DDNS 定时请求后不再被 fetch 日志刷屏。
    </p>
  </div>
);

export const ConntrackFields: React.FC<FieldsProps> = ({ cfg, onChange }) => (
  <div className="space-y-2">
    <label className="block text-xs text-slate-300">UDP 连接跟踪超时 (udp-timeout)</label>
    <input
      value={cfg.conntrack_udp_timeout || '10s'}
      onChange={(e) => onChange({ conntrack_udp_timeout: e.target.value })}
      onBlur={() => trimConfigField(cfg, 'conntrack_udp_timeout', onChange)}
      placeholder="10s"
      className={inputCls}
    />
    <p className="text-[11px] text-slate-500">
      与 shros 一致默认设为 <code className="text-slate-300">10s</code>，可加快回收空闲 UDP 会话。
    </p>
  </div>
);
