import React, { useState } from 'react';
import { ChevronDown, FileCog } from 'lucide-react';
import type { ROSSetupConfig, ROSSetupResult } from '../../types/api';
import { PillTabs, SurfaceButton } from '../ui/primitives';
import { useSessionState } from '../useSessionState';
import { SetupConfImportCard } from './SetupConfImportCard';
import { SetupSnippetPanel } from './SetupSnippetPanel';
import { SetupWizardPanel } from './SetupWizardPanel';

interface RosSetupWorkspaceProps {
  cfg: ROSSetupConfig;
  onChange: (patch: Partial<ROSSetupConfig>) => void;
  template?: string;
  importing: boolean;
  importedPath?: string;
  defaultDisplayPath?: string;
  onImport: (confPath: string) => void;
  onSaveToConf: (redactSecrets: boolean, targetPath?: string) => void;
  onDownloadTemplate: () => void;
  setupResult: ROSSetupResult | null;
  resultStale: boolean;
  generatingSetup: boolean;
  onGenerateSetup: () => Promise<boolean>;
  onCopy: (text: string, label: string) => void;
  onDownload: (filename: string, content: string) => void;
  onNotify: (tone: 'ok' | 'error', text: string) => void;
}

const MODES = [
  { id: 'wizard' as const, label: '初始化向导', desc: '生成完整的路由器初始化脚本' },
  { id: 'snippet' as const, label: '单模块片段', desc: '生成单项功能命令，粘贴即用' },
];

export const RosSetupWorkspace: React.FC<RosSetupWorkspaceProps> = ({
  cfg,
  onChange,
  template,
  importing,
  importedPath,
  defaultDisplayPath,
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
  const [mode, setMode] = useSessionState<'wizard' | 'snippet'>('ros.setup.mode', 'wizard', {
    persist: true,
  });
  const [confOpen, setConfOpen] = useState(false);

  const confAction = (
    <SurfaceButton
      aria-expanded={confOpen}
      onClick={() => setConfOpen((v) => !v)}
      title={importedPath ? `已导入 ${importedPath}` : '从 .conf 文件导入参数，或把参数写回文件'}
      className="h-7! px-3! text-[12px]!"
    >
      <FileCog className="h-3.5 w-3.5" />
      导入 / 导出 .conf
      <ChevronDown className={`h-3 w-3 transition-transform ${confOpen ? 'rotate-180' : ''}`} />
    </SurfaceButton>
  );

  const confDrawer = confOpen ? (
    <div className="gs-card p-4">
      <SetupConfImportCard
        template={template}
        importing={importing}
        importedPath={importedPath}
        defaultDisplayPath={defaultDisplayPath}
        onImport={onImport}
        onSaveToConf={onSaveToConf}
        onDownloadTemplate={onDownloadTemplate}
      />
    </div>
  ) : null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PillTabs
          ariaLabel="操作模式"
          value={mode}
          onChange={setMode}
          options={MODES.map((m) => ({ id: m.id, label: m.label }))}
        />
        {mode === 'snippet' && confAction}
      </div>

      {mode === 'snippet' && confDrawer}

      {mode === 'wizard' ? (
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
          headerAction={confAction}
          leftExtra={confDrawer}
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
