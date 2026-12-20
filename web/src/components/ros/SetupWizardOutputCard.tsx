import React from 'react';
import { AlertTriangle, Copy, Download, FileCode2 } from 'lucide-react';
import type { ROSSetupResult } from '../../types/api';
import { SetupOneTimeDropPanel } from './SetupOneTimeDropPanel';

interface SetupWizardOutputCardProps {
  result: ROSSetupResult;
  onCopy: (text: string, label: string) => void;
  onDownload: (filename: string, content: string) => void;
  onNotify: (tone: 'ok' | 'error', text: string) => void;
}

export const SetupWizardOutputCard: React.FC<SetupWizardOutputCardProps> = ({
  result,
  onCopy,
  onDownload,
  onNotify,
}) => {
  const scriptName = result.script_filename || 'setup.rsc';
  return (
    <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <FileCode2 className="h-4 w-4 text-sky-400" />
          <h2 className="text-base font-semibold text-slate-100">生成的完整初始化脚本 ({scriptName})</h2>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => onCopy(result.script, scriptName)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-700"
          >
            <Copy className="h-3.5 w-3.5" />
            复制脚本
          </button>
          <button
            type="button"
            onClick={() => onDownload(scriptName, result.script)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-700"
          >
            <Download className="h-3.5 w-3.5" />
            下载 {scriptName}
          </button>
        </div>
      </div>

      <div className="grid gap-2 rounded-lg border border-slate-800 bg-slate-950/70 p-3 font-mono text-xs sm:grid-cols-3">
        <div>
          <span className="text-slate-500">adminIP: </span>
          <span className="text-emerald-300">{result.network.admin_ip}</span>
        </div>
        <div>
          <span className="text-slate-500">gateway: </span>
          <span className="text-slate-200">{result.network.gateway}</span>
        </div>
        <div>
          <span className="text-slate-500">dhcpRange: </span>
          <span className="text-slate-200">{result.network.dhcp_range}</span>
        </div>
      </div>

      {result.warnings && result.warnings.length > 0 && (
        <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200 space-y-1.5">
          <div className="font-semibold">生成前联动与安全检查（{result.warnings.length} 项提醒）</div>
          {result.warnings.map((w, idx) => (
            <div key={idx} className="flex items-start gap-1.5">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{w}</span>
            </div>
          ))}
        </div>
      )}

      <pre className="max-h-[28rem] overflow-auto rounded-lg border border-slate-800 bg-slate-950 p-4 font-mono text-xs leading-5 text-slate-200">
        {result.script}
      </pre>

      <SetupOneTimeDropPanel
        script={result.script}
        filename={scriptName}
        onCopy={onCopy}
        onNotify={onNotify}
      />

      <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3.5 text-xs text-slate-300 space-y-1.5">
        <div className="font-medium text-slate-200">方式二：手动导入与重置步骤（保留）</div>
        <div className="font-mono text-[11px] text-slate-400">
          1. 临时开启静态服务：python3 -m http.server 18080
        </div>
        <div className="font-mono text-[11px] text-slate-400">
          2. 在 RouterOS 拉取：/tool fetch url=&quot;http://HOST_IP:18080/{scriptName}&quot; mode=http dst-path={scriptName}
        </div>
        <div className="font-mono text-[11px] text-slate-400">
          3. 重置并自动执行：/system/reset-configuration no-defaults=yes skip-backup=yes run-after-reset={scriptName}
        </div>
        <p className="pt-1 text-[11px] text-amber-300/90">
          上传到路由器后请保持文件名为 <code className="text-amber-200">{scriptName}</code>，不要自行改名（否则无法自删且 run-after-reset 会找不到文件）。
        </p>
      </div>
    </section>
  );
};
