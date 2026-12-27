import React, { useMemo, useState } from 'react';
import { api } from '../api/client';
import { PortMappingPanel } from '../components/ros/PortMappingPanel';
import {
  isPortMappingFollowingSetup,
  toPortMappingConfig,
} from '../components/ros/portMappingModel';
import { collectPortMappingIssues } from '../components/ros/portMappingValidation';
import { RosSetupWorkspace } from '../components/ros/RosSetupWorkspace';
import { SetupProfilesCard } from '../components/ros/SetupProfilesCard';
import {
  defaultSetupConfig,
  derivePortMappingFromSetup,
  stableConfigSignature,
} from '../components/ros/setupTypes';
import { usePortMapping } from '../components/ros/usePortMapping';
import { PillTabs } from '../components/ui/primitives';
import { useSessionState } from '../components/useSessionState';
import type { ROSSetupConfig, ROSSetupResult } from '../types/api';

interface RosPageProps {
  onNotify: (tone: 'ok' | 'error', text: string) => void;
}

function downloadText(filename: string, content: string) {
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export const RosPage: React.FC<RosPageProps> = ({ onNotify }) => {
  const [subTab, setSubTab] = useSessionState<'port-mapping' | 'setup'>(
    'ros.subTab',
    'port-mapping',
    { persist: true },
  );
  const pm = usePortMapping();
  const [pmFollowSetup, setPmFollowSetup] = useSessionState('ros.pm.followSetup', true);
  const [includePortMapping, setIncludePortMapping] = useSessionState(
    'ros.setup.includePortMapping',
    false,
  );

  const [setupCfg, setSetupCfg] = useSessionState<ROSSetupConfig>('ros.setup.cfg', defaultSetupConfig);
  const [seededSignature, setSeededSignature] = useSessionState('ros.setup.seeded', '');
  const [setupResult, setSetupResult] = useSessionState<ROSSetupResult | null>('ros.setup.result', null);
  const [resultSignature, setResultSignature] = useSessionState('ros.setup.resultSignature', '');
  const [generatingSetup, setGeneratingSetup] = useState(false);

  const setupSignature = useMemo(() => stableConfigSignature(setupCfg), [setupCfg]);
  const setupEdited = Boolean(seededSignature) && setupSignature !== seededSignature;

  const derivedPmGlobals = useMemo(() => derivePortMappingFromSetup(setupCfg), [setupCfg]);
  const effectivePmGlobals = useMemo(
    () => (pmFollowSetup ? { ...pm.form.globals, ...derivedPmGlobals } : pm.form.globals),
    [pmFollowSetup, pm.form.globals, derivedPmGlobals],
  );
  const portMappingCfg = useMemo(
    () => toPortMappingConfig(effectivePmGlobals, pm.form.rows),
    [effectivePmGlobals, pm.form.rows],
  );
  const selectedPortMappingCfg = useMemo(
    () => toPortMappingConfig(effectivePmGlobals, pm.selectedRows),
    [effectivePmGlobals, pm.selectedRows],
  );
  const pmBlockersCount = useMemo(
    () =>
      collectPortMappingIssues({ globals: effectivePmGlobals, rows: pm.form.rows }).filter(
        (issue) => issue.level !== 'warn' && (!issue.row || issue.row.selected),
      ).length,
    [effectivePmGlobals, pm.form.rows],
  );

  const includeEffective = includePortMapping && pm.selectedRows.length > 0;
  const fullResultSignature = useMemo(
    () =>
      JSON.stringify({
        setup: setupSignature,
        include: includeEffective,
        pm: includeEffective ? selectedPortMappingCfg : null,
      }),
    [setupSignature, includeEffective, selectedPortMappingCfg],
  );

  const handleToggleFollowSetup = (follow: boolean) => {
    setPmFollowSetup(follow);
    pm.updateGlobals(derivedPmGlobals);
  };

  const handleRevertPortMapping = () => {
    pm.revert();
    if (pm.baseline) {
      setPmFollowSetup(
        isPortMappingFollowingSetup(
          setupCfg,
          toPortMappingConfig(pm.baseline.globals, pm.baseline.rows),
        ),
      );
    } else {
      setPmFollowSetup(true);
    }
  };

  const handleGenerateSetup = async (): Promise<boolean> => {
    setGeneratingSetup(true);
    try {
      const res = await api.generateROSSetup({
        setup: setupCfg,
        include_port_mapping: includeEffective,
        ...(includeEffective ? { port_mapping: selectedPortMappingCfg } : {}),
      });
      setSetupResult(res);
      setResultSignature(fullResultSignature);
      return true;
    } catch (err) {
      onNotify('error', (err as Error).message);
      return false;
    } finally {
      setGeneratingSetup(false);
    }
  };

  const handleCopy = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      onNotify('ok', `已复制 ${label} 到剪贴板`);
    } catch {
      onNotify('error', '复制失败，请手动选中复制');
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PillTabs
          ariaLabel="RouterOS 工具模块"
          value={subTab}
          onChange={setSubTab}
          options={[
            { id: 'port-mapping', label: '端口映射' },
            { id: 'setup', label: '初始化脚本' },
          ]}
        />
        <p className="text-[12px] text-[var(--gs-text-3)]">
          {subTab === 'port-mapping'
            ? 'DNAT 与 Hairpin NAT 端口映射规则'
            : 'RouterOS 初始化脚本与单模块片段'}
        </p>
      </div>

      <div className="gs-card p-4">
        <SetupProfilesCard
          cfg={setupCfg}
          portMapping={portMappingCfg}
          cfgEdited={setupEdited}
          pmEdited={pm.edited}
          onLoadProfile={(nextSetup, nextPM, name) => {
            setSetupCfg(nextSetup);
            setSeededSignature(stableConfigSignature(nextSetup));
            pm.seed(nextPM, true);
            setPmFollowSetup(isPortMappingFollowingSetup(nextSetup, nextPM));
            onNotify('ok', `已切换到配置档案「${name}」`);
          }}
          onProfileSaved={() => {
            setSeededSignature(setupSignature);
            pm.markSaved();
          }}
          onNotify={onNotify}
        />
      </div>

      {subTab === 'port-mapping' ? (
        <PortMappingPanel
          pm={pm}
          effectiveGlobals={effectivePmGlobals}
          followSetup={pmFollowSetup}
          onToggleFollowSetup={handleToggleFollowSetup}
          onRevert={handleRevertPortMapping}
          onGoToSetup={() => setSubTab('setup')}
          onCopy={(text, label) => void handleCopy(text, label)}
          onDownload={downloadText}
          onNotify={onNotify}
        />
      ) : (
        <RosSetupWorkspace
          cfg={setupCfg}
          onChange={(patch) => setSetupCfg((prev) => ({ ...prev, ...patch }))}
          includePortMapping={includePortMapping}
          onToggleIncludePortMapping={setIncludePortMapping}
          pmSelectedCount={pm.selectedRows.length}
          pmTotalCount={pm.filledRows.length}
          pmBlockersCount={pmBlockersCount}
          onGoToPortMapping={() => setSubTab('port-mapping')}
          setupResult={setupResult}
          resultStale={Boolean(setupResult) && resultSignature !== fullResultSignature}
          generatingSetup={generatingSetup}
          onGenerateSetup={handleGenerateSetup}
          onCopy={(text, label) => void handleCopy(text, label)}
          onDownload={downloadText}
          onNotify={onNotify}
        />
      )}
    </div>
  );
};
