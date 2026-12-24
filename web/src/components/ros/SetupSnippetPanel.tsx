import React, { useState } from 'react';
import { AlertTriangle, Copy, Download, Play, Terminal } from 'lucide-react';
import { api } from '../../api/client';
import type {
  ROSSetupConfig,
  ROSSetupModule,
  ROSSetupSnippetOptions,
  ROSSetupSnippetResult,
} from '../../types/api';
import { AdminFields, LanDhcpFields, TimeNTPFields, WanFields } from './SetupBasicFields';
import {
  EmailFields,
  FastTrackFields,
  FirewallFields,
  IPv6Fields,
  ServicesFields,
} from './SetupAdvancedFields';
import {
  ConntrackFields,
  LoggingFields,
  SSHConfigFields,
  UPnPFields,
} from './SetupExtraFields';
import { BackupFields, CFDDNSFields } from './SetupOpsFields';
import { LanRoutesFields } from './SetupRoutesFields';
import { SetupSSHPushPanel } from './SetupSSHPushPanel';
import { SNIPPET_MODULES } from './setupTypes';

interface SetupSnippetPanelProps {
  cfg: ROSSetupConfig;
  onChange: (patch: Partial<ROSSetupConfig>) => void;
  onCopy: (text: string, label: string) => void;
  onDownload: (filename: string, content: string) => void;
  onNotify: (tone: 'ok' | 'error', text: string) => void;
}

export const SetupSnippetPanel: React.FC<SetupSnippetPanelProps> = ({
  cfg,
  onChange,
  onCopy,
  onDownload,
  onNotify,
}) => {
  const [activeMod, setActiveMod] = useState<ROSSetupModule>('ipv6');
  const [cleanupExisting, setCleanupExisting] = useState(false);
  const [placeBeforeZero, setPlaceBeforeZero] = useState(true);
  const [includeIPv6FT, setIncludeIPv6FT] = useState(true);
  const [includeBridge, setIncludeBridge] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [snippet, setSnippet] = useState<ROSSetupSnippetResult | null>(null);

  const activeMeta = SNIPPET_MODULES.find((m) => m.id === activeMod) || SNIPPET_MODULES[0];
  const basicModules = SNIPPET_MODULES.filter((m) => m.group === 'basic');
  const advancedModules = SNIPPET_MODULES.filter((m) => m.group === 'advanced');

  const handleGenerate = async () => {
    setGenerating(true);
    try {
      const options: ROSSetupSnippetOptions = {
        module: activeMod,
        cleanup_existing: cleanupExisting,
        place_before_zero: placeBeforeZero,
        include_ipv6_ft: includeIPv6FT,
        include_bridge: includeBridge,
      };
      const res = await api.generateROSSetupSnippet({ setup: cfg, options });
      setSnippet(res);
      onNotify('ok', `已生成「${res.title}」命令片段，可直接复制到 RouterOS 终端`);
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setGenerating(false);
    }
  };

  const renderModuleButton = (item: (typeof SNIPPET_MODULES)[number]) => {
    const selected = item.id === activeMod;
    return (
      <button
        key={item.id}
        type="button"
        onClick={() => {
          setActiveMod(item.id);
          setSnippet(null);
        }}
        className={`w-full rounded-lg border px-3 py-2.5 text-left transition ${
          selected
            ? 'border-sky-500 bg-sky-500/15 text-slate-100'
            : 'border-slate-800 bg-slate-950/40 text-slate-300 hover:border-slate-700 hover:bg-slate-900'
        }`}
      >
        <div className="text-xs font-semibold">{item.title}</div>
        <div className="mt-0.5 text-[11px] text-slate-400">{item.subtitle}</div>
      </button>
    );
  };

  return (
    <div className="grid gap-5 lg:grid-cols-[260px_1fr]">
      {/* Left module selector */}
      <aside className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 space-y-4">
        <div className="space-y-2">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            基础模块
          </div>
          <div className="space-y-1.5">{basicModules.map(renderModuleButton)}</div>
        </div>
        <div className="space-y-2">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            高级模块
          </div>
          <div className="space-y-1.5">{advancedModules.map(renderModuleButton)}</div>
        </div>
      </aside>

      {/* Right module editor + output */}
      <div className="space-y-5 min-w-0">
        <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-100">{activeMeta.title}</h2>
              <p className="mt-0.5 text-xs text-slate-400">
                {activeMeta.subtitle} · 生成可直接粘贴进运行中 RouterOS Terminal 的独立命令片段
              </p>
            </div>
            <button
              type="button"
              disabled={generating}
              onClick={() => void handleGenerate()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-4 py-2 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-50"
            >
              <Play className="h-3.5 w-3.5" />
              {generating ? '生成中...' : '生成命令片段'}
            </button>
          </div>

          {activeMod === 'lan_dhcp' && <LanDhcpFields cfg={cfg} onChange={onChange} snippetMode />}
          {activeMod === 'wan' && <WanFields cfg={cfg} onChange={onChange} snippetMode />}
          {activeMod === 'time_ntp' && <TimeNTPFields cfg={cfg} onChange={onChange} snippetMode />}
          {activeMod === 'admin' && <AdminFields cfg={cfg} onChange={onChange} snippetMode />}
          {activeMod === 'services' && <ServicesFields cfg={cfg} onChange={onChange} snippetMode />}
          {activeMod === 'ssh' && <SSHConfigFields cfg={cfg} onChange={onChange} />}
          {activeMod === 'firewall' && <FirewallFields cfg={cfg} onChange={onChange} snippetMode />}
          {activeMod === 'fasttrack' && <FastTrackFields cfg={cfg} />}
          {activeMod === 'ipv6' && <IPv6Fields cfg={cfg} onChange={onChange} snippetMode />}
          {activeMod === 'upnp' && <UPnPFields cfg={cfg} onChange={onChange} />}
          {activeMod === 'logging' && <LoggingFields cfg={cfg} onChange={onChange} />}
          {activeMod === 'conntrack' && <ConntrackFields cfg={cfg} onChange={onChange} />}
          {activeMod === 'email' && <EmailFields cfg={cfg} onChange={onChange} snippetMode />}
          {activeMod === 'backup' && <BackupFields cfg={cfg} onChange={onChange} />}
          {activeMod === 'cf_ddns' && <CFDDNSFields cfg={cfg} onChange={onChange} />}
          {activeMod === 'lan_routes' && <LanRoutesFields cfg={cfg} onChange={onChange} />}

          {/* Module-specific runtime safety toggles */}
          <div className="flex flex-wrap gap-4 rounded-lg border border-slate-800 bg-slate-950/60 p-3 text-xs">
            {activeMod === 'lan_dhcp' && (
              <label className="flex cursor-pointer items-center gap-2 text-slate-300">
                <input
                  type="checkbox"
                  checked={includeBridge}
                  onChange={(e) => setIncludeBridge(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-950 accent-sky-500"
                />
                包含创建网桥命令（若路由器已有 {cfg.br_name || 'br-lan'} 建议保持关闭）
              </label>
            )}

            {(activeMod === 'services' || activeMod === 'fasttrack') && (
              <label className="flex cursor-pointer items-center gap-2 text-slate-300">
                <input
                  type="checkbox"
                  checked={placeBeforeZero}
                  onChange={(e) => setPlaceBeforeZero(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-950 accent-sky-500"
                />
                将防火墙规则安全置顶插入（防止被末尾 drop 规则挡住）
              </label>
            )}

            {activeMod === 'fasttrack' && (
              <label className="flex cursor-pointer items-center gap-2 text-slate-300">
                <input
                  type="checkbox"
                  checked={includeIPv6FT}
                  onChange={(e) => setIncludeIPv6FT(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-950 accent-sky-500"
                />
                同时生成 IPv6 FastTrack（defconf: fasttrack6，需 ROS 7.18+）
              </label>
            )}

            {activeMod === 'ipv6' && (
              <label className="flex cursor-pointer items-center gap-2 text-slate-300">
                <input
                  type="checkbox"
                  checked={cfg.enable_fasttrack !== false}
                  onChange={(e) => onChange({ enable_fasttrack: e.target.checked })}
                  className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-950 accent-sky-500"
                />
                在 IPv6 防火墙中附带 fasttrack6 规则
              </label>
            )}

            {(activeMod === 'lan_dhcp' ||
              activeMod === 'wan' ||
              activeMod === 'time_ntp' ||
              activeMod === 'ssh' ||
              activeMod === 'firewall' ||
              activeMod === 'fasttrack' ||
              activeMod === 'ipv6' ||
              activeMod === 'upnp' ||
              activeMod === 'backup' ||
              activeMod === 'cf_ddns' ||
              activeMod === 'lan_routes') && (
              <label className="flex cursor-pointer items-center gap-2 text-slate-300">
                <input
                  type="checkbox"
                  checked={cleanupExisting}
                  onChange={(e) => setCleanupExisting(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-950 accent-sky-500"
                />
                先清理同名旧配置/旧规则（适合重复执行或调试）
              </label>
            )}

            {activeMod === 'services' && (
              <span className="text-[11px] text-slate-400">
                已默认内置首步清理旧的管理端口放行、防爆破规则与 <code className="text-slate-300">mgmt_whitelist</code>，随后生成与全量脚本一致的外网规则。
              </span>
            )}

            {(activeMod === 'admin' || activeMod === 'email' || activeMod === 'logging' || activeMod === 'conntrack') && (
              <span className="text-[11px] text-slate-400">
                点击右上角「生成命令片段」后可直接复制到 RouterOS Terminal 执行。
              </span>
            )}
          </div>
        </section>

        {/* Snippet output */}
        <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Terminal className="h-4 w-4 text-sky-400" />
              <h3 className="text-sm font-semibold text-slate-100">
                {snippet ? `${snippet.title} · RouterOS 命令片段` : 'RouterOS 命令片段输出'}
              </h3>
            </div>
            {snippet && (
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => onCopy(snippet.script, `${snippet.title}命令片段`)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600/90 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-500"
                >
                  <Copy className="h-3.5 w-3.5" />
                  一键复制粘贴到 ROS
                </button>
                <button
                  type="button"
                  onClick={() => onDownload(`ros-${snippet.module}.rsc`, snippet.script)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-700"
                >
                  <Download className="h-3.5 w-3.5" />
                  下载 .rsc
                </button>
              </div>
            )}
          </div>

          {snippet?.warnings && snippet.warnings.length > 0 && (
            <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200 space-y-1">
              {snippet.warnings.map((w, idx) => (
                <div key={idx} className="flex items-start gap-1.5">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{w}</span>
                </div>
              ))}
            </div>
          )}

          <pre className="max-h-[26rem] overflow-auto rounded-lg border border-slate-800 bg-slate-950 p-4 font-mono text-xs leading-5 text-slate-200">
            {snippet
              ? snippet.script
              : `配置好上方「${activeMeta.title}」参数后，点击「生成命令片段」，即可复制粘贴到 RouterOS Terminal 执行。`}
          </pre>

          {snippet && (
            <SetupSSHPushPanel
              moduleId={snippet.module}
              script={snippet.script}
              onNotify={onNotify}
            />
          )}
        </section>
      </div>
    </div>
  );
};
