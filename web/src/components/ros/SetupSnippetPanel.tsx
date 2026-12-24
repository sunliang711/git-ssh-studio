import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Copy, Download, Play, Terminal } from 'lucide-react';
import { api } from '../../api/client';
import { scrollToElement } from '../scrollTo';
import { useSessionState } from '../useSessionState';
import type {
  ROSSetupConfig,
  ROSSetupModule,
  ROSSetupSnippetOptions,
  ROSSetupSnippetResult,
} from '../../types/api';
import { SecurityFirewallFields } from './SecurityFirewallFields';
import { AdminFields, LanDhcpFields, TimeNTPFields, WanFields } from './SetupBasicFields';
import {
  EmailFields,
  IPv6Fields,
} from './SetupAdvancedFields';
import {
  ConntrackFields,
  LoggingFields,
  SSHConfigFields,
} from './SetupExtraFields';
import { BackupFields, CFDDNSFields } from './SetupOpsFields';
import { LanRoutesFields } from './SetupRoutesFields';
import { SetupSSHPushPanel } from './SetupSSHPushPanel';
import { SNIPPET_MODULES, stableConfigSignature } from './setupTypes';
import { StaleScriptNotice } from './StaleScriptNotice';

interface SetupSnippetPanelProps {
  cfg: ROSSetupConfig;
  onChange: (patch: Partial<ROSSetupConfig>) => void;
  onCopy: (text: string, label: string) => void;
  onDownload: (filename: string, content: string) => void;
  onNotify: (tone: 'ok' | 'error', text: string) => void;
}

/** 提供“先清理同名旧配置”选项的模块；防火墙片段始终内置清理，不在此列。 */
const CLEANUP_MODULES: ROSSetupModule[] = [
  'lan_dhcp',
  'wan',
  'time_ntp',
  'ssh',
  'ipv6',
  'backup',
  'cf_ddns',
  'lan_routes',
];

const OptionCheckbox: React.FC<{
  checked: boolean;
  onChange: (next: boolean) => void;
  children: React.ReactNode;
}> = ({ checked, onChange, children }) => (
  <label className="flex cursor-pointer items-center gap-2 text-slate-300">
    <input
      type="checkbox"
      checked={checked}
      onChange={(e) => onChange(e.target.checked)}
      className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-950 accent-sky-500"
    />
    <span>{children}</span>
  </label>
);

export const SetupSnippetPanel: React.FC<SetupSnippetPanelProps> = ({
  cfg,
  onChange,
  onCopy,
  onDownload,
  onNotify,
}) => {
  const [activeMod, setActiveMod] = useSessionState<ROSSetupModule>('ros.snippet.module', 'firewall');
  const [cleanupExisting, setCleanupExisting] = useState(false);
  const [includeBridge, setIncludeBridge] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [snippet, setSnippet] = useState<ROSSetupSnippetResult | null>(null);
  const [snippetSignature, setSnippetSignature] = useState('');
  const [outputSeq, setOutputSeq] = useState(0);
  const outputRef = useRef<HTMLElement>(null);

  const inputSignature = `${stableConfigSignature(cfg)}|${cleanupExisting}|${includeBridge}`;
  const stale = snippet !== null && snippetSignature !== inputSignature;

  useEffect(() => {
    if (outputSeq > 0) scrollToElement(outputRef.current);
  }, [outputSeq]);

  const activeMeta = SNIPPET_MODULES.find((m) => m.id === activeMod) || SNIPPET_MODULES[0];
  const basicModules = SNIPPET_MODULES.filter((m) => m.group === 'basic');
  const advancedModules = SNIPPET_MODULES.filter((m) => m.group === 'advanced');

  const handleGenerate = async () => {
    setGenerating(true);
    try {
      const options: ROSSetupSnippetOptions = {
        module: activeMod,
        cleanup_existing: cleanupExisting,
        include_bridge: includeBridge,
      };
      const res = await api.generateROSSetupSnippet({ setup: cfg, options });
      setSnippet(res);
      setSnippetSignature(inputSignature);
      setOutputSeq((n) => n + 1);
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
        aria-pressed={selected}
        title={item.subtitle}
        className={`w-full rounded-lg px-3 py-2 text-left text-xs transition ${
          selected
            ? 'bg-sky-500/15 font-medium text-slate-100 ring-1 ring-sky-500/60'
            : 'text-slate-300 hover:bg-slate-800/60 hover:text-slate-100'
        }`}
      >
        {item.title}
      </button>
    );
  };

  return (
    <div className="grid gap-4 lg:grid-cols-[200px_1fr]">
      {/* Left module selector */}
      <aside className="space-y-4 rounded-xl border border-slate-800 bg-slate-900/60 p-3 lg:sticky lg:top-16 lg:max-h-[calc(100vh-5rem)] lg:self-start lg:overflow-y-auto">
        <div className="space-y-2">
          <div className="px-3 text-[11px] font-medium text-slate-500">
            基础模块
          </div>
          <div className="grid grid-cols-2 gap-1 sm:grid-cols-3 lg:grid-cols-1">{basicModules.map(renderModuleButton)}</div>
        </div>
        <div className="space-y-2">
          <div className="px-3 text-[11px] font-medium text-slate-500">
            高级模块
          </div>
          <div className="grid grid-cols-2 gap-1 sm:grid-cols-3 lg:grid-cols-1">{advancedModules.map(renderModuleButton)}</div>
        </div>
      </aside>

      {/* Right module editor + output */}
      <div className="min-w-0 space-y-4">
        <section className="rounded-xl border border-slate-800 bg-slate-900/60">
          <div className="space-y-4 p-5">
            <div>
              <h2 className="text-base font-semibold text-slate-100">{activeMeta.title}</h2>
              <p className="mt-1 text-xs text-slate-400">{activeMeta.subtitle}</p>
            </div>

            {activeMod === 'lan_dhcp' && <LanDhcpFields cfg={cfg} onChange={onChange} snippetMode />}
            {activeMod === 'wan' && <WanFields cfg={cfg} onChange={onChange} snippetMode />}
            {activeMod === 'time_ntp' && <TimeNTPFields cfg={cfg} onChange={onChange} snippetMode />}
            {activeMod === 'admin' && <AdminFields cfg={cfg} onChange={onChange} snippetMode />}
            {activeMod === 'ssh' && <SSHConfigFields cfg={cfg} onChange={onChange} />}
            {activeMod === 'firewall' && <SecurityFirewallFields cfg={cfg} onChange={onChange} snippetMode />}
            {activeMod === 'ipv6' && <IPv6Fields cfg={cfg} onChange={onChange} snippetMode />}
            {activeMod === 'logging' && <LoggingFields cfg={cfg} onChange={onChange} />}
            {activeMod === 'conntrack' && <ConntrackFields cfg={cfg} onChange={onChange} />}
            {activeMod === 'email' && <EmailFields cfg={cfg} onChange={onChange} snippetMode />}
            {activeMod === 'backup' && <BackupFields cfg={cfg} onChange={onChange} />}
            {activeMod === 'cf_ddns' && <CFDDNSFields cfg={cfg} onChange={onChange} />}
            {activeMod === 'lan_routes' && <LanRoutesFields cfg={cfg} onChange={onChange} />}

            {activeMod === 'firewall' && (
              <p className="text-[11px] text-slate-400">
                会先清理本工具生成的旧规则再整块重建，你手工添加的其他规则不受影响。
              </p>
            )}

            {CLEANUP_MODULES.includes(activeMod) && (
              <div className="flex flex-wrap gap-x-6 gap-y-2 rounded-lg border border-slate-800 bg-slate-950/60 p-3 text-xs">
                {activeMod === 'lan_dhcp' && (
                  <OptionCheckbox checked={includeBridge} onChange={setIncludeBridge}>
                    包含创建网桥命令（路由器已有 {cfg.br_name || 'br-lan'} 时请保持关闭）
                  </OptionCheckbox>
                )}
                {activeMod === 'ipv6' && (
                  <OptionCheckbox
                    checked={cfg.enable_fasttrack !== false}
                    onChange={(v) => onChange({ enable_fasttrack: v })}
                  >
                    在 IPv6 防火墙中附带 fasttrack6 规则
                  </OptionCheckbox>
                )}
                <OptionCheckbox checked={cleanupExisting} onChange={setCleanupExisting}>
                  先清理同名旧配置（重复执行时建议勾选）
                </OptionCheckbox>
              </div>
            )}
          </div>

          <div className="sticky bottom-0 z-10 flex flex-wrap items-center justify-between gap-3 rounded-b-xl border-t border-slate-800 bg-slate-900/95 px-5 py-3 backdrop-blur-md">
            <span className="text-xs text-slate-500">生成后可复制到路由器 Terminal，或通过 SSH 推送</span>
            <button
              type="button"
              disabled={generating}
              onClick={() => void handleGenerate()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-4 py-2 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-50"
            >
              <Play className="h-3.5 w-3.5" />
              {generating ? '生成中...' : snippet ? '重新生成片段' : '生成命令片段'}
            </button>
          </div>
        </section>

        {snippet && (
          <section
            ref={outputRef}
            className="scroll-mt-16 space-y-3 rounded-xl border border-slate-800 bg-slate-900/60 p-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-100">
                <Terminal className="h-4 w-4 text-sky-400" />
                {snippet.title}
              </h3>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => onCopy(snippet.script, `${snippet.title}命令片段`)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-500"
                >
                  <Copy className="h-3.5 w-3.5" />
                  复制命令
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
            </div>

            {stale && (
              <StaleScriptNotice generating={generating} onRegenerate={() => void handleGenerate()} />
            )}

            {snippet.warnings && snippet.warnings.length > 0 && (
              <div className="space-y-1 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
                {snippet.warnings.map((w) => (
                  <div key={w} className="flex items-start gap-1.5">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>{w}</span>
                  </div>
                ))}
              </div>
            )}

            <pre className="max-h-[26rem] overflow-auto rounded-lg border border-slate-800 bg-slate-950 p-4 font-mono text-xs leading-5 text-slate-200">
              {snippet.script}
            </pre>

            <SetupSSHPushPanel moduleId={snippet.module} script={snippet.script} onNotify={onNotify} />
          </section>
        )}
      </div>
    </div>
  );
};
