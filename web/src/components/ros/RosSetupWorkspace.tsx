import React, { useState } from 'react';
import { ListChecks, Terminal } from 'lucide-react';
import type { ROSSetupConfig, ROSSetupResult } from '../../types/api';
import { SetupConfImportCard } from './SetupConfImportCard';
import { SetupProfilesCard } from './SetupProfilesCard';
import { SetupSnippetPanel } from './SetupSnippetPanel';
import { SetupWizardPanel } from './SetupWizardPanel';

interface RosSetupWorkspaceProps {
  cfg: ROSSetupConfig;
  onChange: (patch: Partial<ROSSetupConfig>) => void;
  onReplaceConfig: (next: ROSSetupConfig, label: string) => void;
  template?: string;
  importing: boolean;
  importedPath?: string;
  onImport: (confPath: string) => void;
  onSaveToConf: (redactSecrets: boolean) => void;
  onDownloadTemplate: () => void;
  setupResult: ROSSetupResult | null;
  generatingSetup: boolean;
  onGenerateSetup: () => Promise<boolean>;
  onCopy: (text: string, label: string) => void;
  onDownload: (filename: string, content: string) => void;
  onNotify: (tone: 'ok' | 'error', text: string) => void;
}

export const RosSetupWorkspace: React.FC<RosSetupWorkspaceProps> = ({
  cfg,
  onChange,
  onReplaceConfig,
  template,
  importing,
  importedPath,
  onImport,
  onSaveToConf,
  onDownloadTemplate,
  setupResult,
  generatingSetup,
  onGenerateSetup,
  onCopy,
  onDownload,
  onNotify,
}) => {
  const [mode, setMode] = useState<'wizard' | 'snippet'>('wizard');

  return (
    <div className="space-y-5">
      {/* Mode switcher */}
      <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900/60 p-4">
        <div>
          <h2 className="text-sm font-semibold text-slate-100">选择操作模式</h2>
          <p className="mt-0.5 text-xs text-slate-400">
            两个模式共享同一份表单参数：新路由器重置用「初始化向导」，运行中路由器单点补配用「单模块命令片段」
          </p>
        </div>

        <div className="flex rounded-lg border border-slate-800 bg-slate-950 p-1 text-xs">
          <button
            type="button"
            onClick={() => setMode('wizard')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 transition ${
              mode === 'wizard'
                ? 'bg-sky-600 font-medium text-white'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <ListChecks className="h-3.5 w-3.5" />
            初始化向导（全量 setup.rsc）
          </button>
          <button
            type="button"
            onClick={() => setMode('snippet')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 transition ${
              mode === 'snippet'
                ? 'bg-sky-600 font-medium text-white'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Terminal className="h-3.5 w-3.5" />
            单模块命令片段（粘贴即用）
          </button>
        </div>
      </section>

      <SetupProfilesCard
        cfg={cfg}
        onLoadProfile={onReplaceConfig}
        onSaveToConf={onSaveToConf}
        onNotify={onNotify}
      />

      <SetupConfImportCard
        template={template}
        importing={importing}
        importedPath={importedPath}
        onImport={onImport}
        onDownloadTemplate={onDownloadTemplate}
      />

      {mode === 'wizard' ? (
        <SetupWizardPanel
          cfg={cfg}
          onChange={onChange}
          result={setupResult}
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
