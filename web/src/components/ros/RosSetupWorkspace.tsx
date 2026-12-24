import React, { useState } from 'react';
import { ChevronDown, FileCog, ListChecks, Terminal } from 'lucide-react';
import type { ROSSetupConfig, ROSSetupResult } from '../../types/api';
import { useSessionState } from '../useSessionState';
import { SetupConfImportCard } from './SetupConfImportCard';
import { SetupProfilesCard } from './SetupProfilesCard';
import { SetupSnippetPanel } from './SetupSnippetPanel';
import { SetupWizardPanel } from './SetupWizardPanel';

interface RosSetupWorkspaceProps {
  cfg: ROSSetupConfig;
  /** 表单里有用户改动过的内容（相对服务端给出的初始值）。 */
  cfgEdited: boolean;
  onChange: (patch: Partial<ROSSetupConfig>) => void;
  onReplaceConfig: (next: ROSSetupConfig, label: string) => void;
  template?: string;
  importing: boolean;
  importedPath?: string;
  onImport: (confPath: string) => void;
  onSaveToConf: (redactSecrets: boolean) => void;
  onDownloadTemplate: () => void;
  setupResult: ROSSetupResult | null;
  /** 生成脚本之后又改过参数，当前脚本与表单不一致。 */
  resultStale: boolean;
  generatingSetup: boolean;
  onGenerateSetup: () => Promise<boolean>;
  onCopy: (text: string, label: string) => void;
  onDownload: (filename: string, content: string) => void;
  onNotify: (tone: 'ok' | 'error', text: string) => void;
}

const MODES = [
  {
    id: 'wizard',
    label: '初始化向导',
    desc: '新路由器或重置后使用：生成一份完整的初始化脚本',
    icon: ListChecks,
  },
  {
    id: 'snippet',
    label: '单模块片段',
    desc: '路由器已在运行时使用：只生成某一项的命令，粘贴即用',
    icon: Terminal,
  },
] as const;

export const RosSetupWorkspace: React.FC<RosSetupWorkspaceProps> = ({
  cfg,
  cfgEdited,
  onChange,
  onReplaceConfig,
  template,
  importing,
  importedPath,
  onImport,
  onSaveToConf,
  onDownloadTemplate,
  setupResult,
  resultStale,
  generatingSetup,
  onGenerateSetup,
  onCopy,
  onDownload,
  onNotify,
}) => {
  const [mode, setMode] = useSessionState<(typeof MODES)[number]['id']>('ros.setup.mode', 'wizard', {
    persist: true,
  });
  const [confOpen, setConfOpen] = useState(false);
  const activeMode = MODES.find((m) => m.id === mode) ?? MODES[0];

  return (
    <div className="space-y-4">
      <section className="divide-y divide-slate-800 rounded-xl border border-slate-800 bg-slate-900/60">
        <div className="flex flex-wrap items-center gap-3 px-4 py-3">
          <div
            role="group"
            aria-label="操作模式"
            className="flex rounded-lg border border-slate-800 bg-slate-950 p-1 text-xs"
          >
            {MODES.map((item) => {
              const Icon = item.icon;
              const active = item.id === activeMode.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setMode(item.id)}
                  className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 transition ${
                    active ? 'bg-sky-600 font-medium text-white' : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {item.label}
                </button>
              );
            })}
          </div>
          <p className="order-last basis-full text-xs text-slate-400 sm:order-none sm:min-w-0 sm:flex-1 sm:basis-0">{activeMode.desc}</p>
          <button
            type="button"
            aria-expanded={confOpen}
            onClick={() => setConfOpen((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs text-slate-200 hover:bg-slate-700"
            title={importedPath ? `已导入 ${importedPath}` : '从 .conf 文件导入参数，或把参数写回文件'}
          >
            <FileCog className="h-3.5 w-3.5 text-sky-400" />
            .conf 导入 / 写回
            <ChevronDown className={`h-3.5 w-3.5 transition-transform ${confOpen ? 'rotate-180' : ''}`} />
          </button>
        </div>

        {confOpen && (
          <div className="px-4 py-3">
            <SetupConfImportCard
              template={template}
              importing={importing}
              importedPath={importedPath}
              onImport={onImport}
              onSaveToConf={onSaveToConf}
              onDownloadTemplate={onDownloadTemplate}
            />
          </div>
        )}

        <div className="px-4 py-3">
          <SetupProfilesCard
            cfg={cfg}
            cfgEdited={cfgEdited}
            onLoadProfile={onReplaceConfig}
            onNotify={onNotify}
          />
        </div>
      </section>

      {activeMode.id === 'wizard' ? (
        <SetupWizardPanel
          cfg={cfg}
          onChange={onChange}
          result={setupResult}
          resultStale={resultStale}
          generating={generatingSetup}
          onGenerate={onGenerateSetup}
          onCopy={onCopy}
          onDownload={onDownload}
          onNotify={onNotify}
        />
      ) : (
        <SetupSnippetPanel
          cfg={cfg}
          onChange={onChange}
          onCopy={onCopy}
          onDownload={onDownload}
          onNotify={onNotify}
        />
      )}
    </div>
  );
};
