import React from 'react';
import type { ROSSetupConfig, ROSSetupResult } from '../../types/api';
import { PillTabs } from '../ui/primitives';
import { useSessionState } from '../useSessionState';
import { SetupSnippetPanel } from './SetupSnippetPanel';
import { SetupWizardPanel } from './SetupWizardPanel';

interface RosSetupWorkspaceProps {
  cfg: ROSSetupConfig;
  onChange: (patch: Partial<ROSSetupConfig>) => void;
  includePortMapping: boolean;
  onToggleIncludePortMapping: (include: boolean) => void;
  pmSelectedCount: number;
  pmTotalCount: number;
  pmBlockersCount: number;
  onGoToPortMapping: () => void;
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
  includePortMapping,
  onToggleIncludePortMapping,
  pmSelectedCount,
  pmTotalCount,
  pmBlockersCount,
  onGoToPortMapping,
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

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PillTabs
          ariaLabel="操作模式"
          value={mode}
          onChange={setMode}
          options={MODES.map((m) => ({ id: m.id, label: m.label }))}
        />
      </div>

      {mode === 'wizard' ? (
        <SetupWizardPanel
          cfg={cfg}
          onChange={onChange}
          includePortMapping={includePortMapping}
          onToggleIncludePortMapping={onToggleIncludePortMapping}
          pmSelectedCount={pmSelectedCount}
          pmTotalCount={pmTotalCount}
          pmBlockersCount={pmBlockersCount}
          onGoToPortMapping={onGoToPortMapping}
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
