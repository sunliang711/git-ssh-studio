import React from 'react';
import { AlertTriangle, Copy, Download, FileCode2 } from 'lucide-react';
import type { ROSSetupResult } from '../../types/api';
import { CommandBlock } from './CommandBlock';
import { SetupOneTimeDropPanel } from './SetupOneTimeDropPanel';
import { StaleScriptNotice } from './StaleScriptNotice';

interface SetupWizardOutputCardProps {
  result: ROSSetupResult;
  stale: boolean;
  generating: boolean;
  onRegenerate: () => void;
  onCopy: (text: string, label: string) => void;
  onDownload: (filename: string, content: string) => void;
  onNotify: (tone: 'ok' | 'error', text: string) => void;
}

const actionBtnCls =
  'inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-700';

export const SetupWizardOutputCard: React.FC<SetupWizardOutputCardProps> = ({
  result,
  stale,
  generating,
  onRegenerate,
  onCopy,
  onDownload,
  onNotify,
}) => {
  const scriptName = result.script_filename || 'setup.rsc';
  const lineCount = result.script.trimEnd().split('\n').length;
  const warnings = result.warnings || [];

  return (
    <section className="space-y-4 rounded-xl border border-slate-800 bg-slate-900/60 p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="flex items-center gap-2 text-base font-semibold text-slate-100">
            <FileCode2 className="h-4 w-4 text-sky-400" />
            {scriptName} 已生成
          </h2>
          <p className="mt-1 text-xs text-slate-400">
            重置后用 <code className="text-emerald-300">{result.network.admin_ip.split('/')[0]}</code>{' '}
            登录路由器，终端地址范围 {result.network.dhcp_range}
            {result.port_mapping_count ? ` · 已附带 ${result.port_mapping_count} 条端口映射` : ''}
          </p>
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={() => onCopy(result.script, scriptName)} className={actionBtnCls}>
            <Copy className="h-3.5 w-3.5" />
            复制脚本
          </button>
          <button type="button" onClick={() => onDownload(scriptName, result.script)} className={actionBtnCls}>
            <Download className="h-3.5 w-3.5" />
            下载
          </button>
        </div>
      </div>

      {stale && <StaleScriptNotice generating={generating} onRegenerate={onRegenerate} />}

      {warnings.length > 0 && (
        <div className="space-y-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
          <div className="font-semibold">使用前请留意（{warnings.length} 项）</div>
          {warnings.map((w) => (
            <div key={w} className="flex items-start gap-1.5">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{w}</span>
            </div>
          ))}
        </div>
      )}

      <SetupOneTimeDropPanel
        script={result.script}
        filename={scriptName}
        onCopy={onCopy}
        onNotify={onNotify}
      />

      <details className="rounded-lg border border-slate-800 bg-slate-950/60 p-3.5 text-xs">
        <summary className="cursor-pointer font-medium text-slate-200 hover:text-slate-100">
          方式二：手动上传并重置
        </summary>
        <div className="mt-3 space-y-2.5">
          <CommandBlock
            label="1. 在脚本所在目录临时开启下载服务（用完请关闭）"
            command="python3 -m http.server 18080"
            copyLabel="静态服务命令"
            onCopy={onCopy}
          />
          <CommandBlock
            label="2. 在路由器 Terminal 拉取（把 HOST_IP 换成本机 IP）"
            command={`/tool fetch url="http://HOST_IP:18080/${scriptName}" mode=http dst-path=${scriptName}`}
            copyLabel="fetch 命令"
            onCopy={onCopy}
          />
          <p className="text-[11px] text-slate-400">
            若报错 <code className="text-slate-300">not allowed by device-mode</code>，可展开上方方式一里的「RouterOS 7.17+ 解锁命令」，或先点右上角「下载」并通过 Winbox Files 手动上传。
          </p>
          <CommandBlock
            label="3. 重置并自动执行（会清空路由器现有配置）"
            command={`/system/reset-configuration no-defaults=yes skip-backup=yes run-after-reset=${scriptName}`}
            copyLabel="重置命令"
            onCopy={onCopy}
          />
        </div>
      </details>

      <div className="space-y-1.5">
        <div className="text-xs text-slate-400">脚本内容（{lineCount} 行）</div>
        <pre className="max-h-[28rem] overflow-auto rounded-lg border border-slate-800 bg-slate-950 p-4 font-mono text-xs leading-5 text-slate-200">
          {result.script}
        </pre>
      </div>
    </section>
  );
};
