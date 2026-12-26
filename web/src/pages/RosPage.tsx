import React, { useEffect, useMemo, useState } from 'react';
import { api } from '../api/client';
import { PortMappingPanel } from '../components/ros/PortMappingPanel';
import { toPortMappingConfig } from '../components/ros/portMappingModel';
import { RosSetupWorkspace } from '../components/ros/RosSetupWorkspace';
import { SetupProfilesCard } from '../components/ros/SetupProfilesCard';
import {
  defaultSetupConfig,
  effectiveWanEthName,
  normalizeSetupConfig,
  previewIPv4Network,
  stableConfigSignature,
} from '../components/ros/setupTypes';
import { usePortMapping } from '../components/ros/usePortMapping';
import { PillTabs } from '../components/ui/primitives';
import { useSessionState } from '../components/useSessionState';
import type {
  EditPreviewResponse,
  ROSOverview,
  ROSPortMappingConfig,
  ROSSetupConfig,
  ROSSetupResult,
} from '../types/api';

interface RosPageProps {
  ros: ROSOverview | null;
  onRequestDiff: (
    title: string,
    previewFn: () => Promise<EditPreviewResponse>,
    commitFn: () => Promise<EditPreviewResponse>,
  ) => void;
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

export const RosPage: React.FC<RosPageProps> = ({ ros, onRequestDiff, onNotify }) => {
  const [subTab, setSubTab] = useSessionState<'port-mapping' | 'setup'>(
    'ros.subTab',
    'port-mapping',
    { persist: true },
  );
  const [loadedOverview, setLoadedOverview] = useSessionState<ROSOverview | null>('ros.overview', ros);
  const [hasActiveProfile, setHasActiveProfile] = useSessionState('ros.profile.active', false);
  const pm = usePortMapping();

  const [setupCfg, setSetupCfg] = useSessionState<ROSSetupConfig>('ros.setup.cfg', defaultSetupConfig);
  const [seededSignature, setSeededSignature] = useSessionState('ros.setup.seeded', '');
  const [setupResult, setSetupResult] = useSessionState<ROSSetupResult | null>('ros.setup.result', null);
  const [resultSignature, setResultSignature] = useSessionState('ros.setup.resultSignature', '');
  const [generatingSetup, setGeneratingSetup] = useState(false);
  const [importingSetupConf, setImportingSetupConf] = useState(false);
  const [importedSetupPath, setImportedSetupPath] = useSessionState('ros.setup.importedPath', '');
  const [importingPmConf, setImportingPmConf] = useState(false);
  const [importedPmPath, setImportedPmPath] = useSessionState('ros.pm.importedPath', '');
  const [importedPmRaw, setImportedPmRaw] = useSessionState('ros.pm.importedRaw', '');

  const setupSignature = useMemo(() => stableConfigSignature(setupCfg), [setupCfg]);
  const setupEdited = Boolean(seededSignature) && setupSignature !== seededSignature;
  const portMappingCfg = useMemo(
    () => toPortMappingConfig(pm.form.globals, pm.form.rows),
    [pm.form],
  );

  const setupSyncTarget = useMemo(() => {
    const subnet = (setupCfg.subnet || '').trim();
    const bridge = (setupCfg.br_name || '').trim();
    const wan =
      setupCfg.wan_mode === 'dhcp'
        ? effectiveWanEthName(setupCfg)
        : (setupCfg.pppoe_name || '').trim();
    const addressList = (setupCfg.cf_ddns_v4_pub_list || '').trim();
    const netPreview = subnet ? previewIPv4Network(subnet).calc : undefined;
    const gateway = (setupCfg.router_ip || '').trim() || netPreview?.host_min || '';
    return {
      ...(subnet ? { subnet } : {}),
      ...(bridge ? { bridge } : {}),
      ...(wan ? { wan } : {}),
      ...(addressList ? { address_list: addressList } : {}),
      ...(gateway ? { gateway } : {}),
    };
  }, [setupCfg]);

  const canSyncFromSetup = useMemo(
    () =>
      Object.entries(setupSyncTarget).some(
        ([key, val]) => val && pm.form.globals[key as keyof typeof pm.form.globals].trim() !== val,
      ),
    [setupSyncTarget, pm.form.globals],
  );

  const applyOverview = (ov: ROSOverview) => {
    setLoadedOverview(ov);
    if (hasActiveProfile) return;
    pm.seed(ov.port_mapping, false);
    if (!setupEdited) {
      const incoming = normalizeSetupConfig(ov.setup);
      setSetupCfg(incoming);
      setSeededSignature(stableConfigSignature(incoming));
    }
  };

  useEffect(() => {
    if (!ros) return;
    applyOverview(ros);
  }, [ros]);

  const handleSavePortMappingToConf = (targetPath: string, portMapping: ROSPortMappingConfig) => {
    const target = targetPath.trim() || importedPmPath || loadedOverview?.config_path || '';
    const save = (dryRun: boolean) =>
      api.saveROSConfig({ config_path: target, port_mapping: portMapping, dry_run: dryRun });
    onRequestDiff(
      `写回端口映射到 ${target || '默认配置文件'}`,
      () => save(true),
      async () => {
        const res = await save(false);
        if (target) setImportedPmPath(target);
        api
          .getROS(target || undefined)
          .then((ov) => {
            setLoadedOverview(ov);
            setImportedPmRaw(ov.raw_config);
          })
          .catch(() => {
            // Non-blocking refresh of raw preview
          });
        return res;
      },
    );
  };

  const handleImportPortMappingConf = async (confPath: string) => {
    setImportingPmConf(true);
    try {
      const ov = await api.getROS(confPath);
      if (ov.parse_error) {
        onNotify('error', `配置解析失败: ${ov.parse_error}`);
        return;
      }
      if (!ov.config_exists) {
        onNotify('error', `配置文件不存在: ${ov.display_path}`);
        return;
      }
      pm.importConfig(ov.port_mapping);
      setImportedPmPath(ov.display_path);
      setImportedPmRaw(ov.raw_config);
      onNotify('ok', `已从 ${ov.display_path} 导入端口映射参数`);
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setImportingPmConf(false);
    }
  };

  const handleSyncFromSetup = () => {
    if (!canSyncFromSetup) return;
    pm.updateGlobals(setupSyncTarget);
    onNotify('ok', '已从初始化参数同步网段、网桥、网关与接口名');
  };

  const handleGenerateSetup = async (): Promise<boolean> => {
    setGeneratingSetup(true);
    try {
      const res = await api.generateROSSetup({ use_config: false, setup: setupCfg });
      setSetupResult(res);
      setResultSignature(setupSignature);
      return true;
    } catch (err) {
      onNotify('error', (err as Error).message);
      return false;
    } finally {
      setGeneratingSetup(false);
    }
  };

  const handleImportSetupConf = async (confPath: string) => {
    setImportingSetupConf(true);
    try {
      const ov = await api.getROS(confPath);
      if (ov.parse_error) {
        onNotify('error', `配置解析失败: ${ov.parse_error}`);
        return;
      }
      if (!ov.config_exists) {
        onNotify('error', `配置文件不存在: ${ov.display_path}`);
        return;
      }
      setSetupCfg(normalizeSetupConfig(ov.setup));
      setImportedSetupPath(ov.display_path);
      onNotify('ok', `已从 ${ov.display_path} 导入 ros-setup 参数`);
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setImportingSetupConf(false);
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
            ? 'portMapping.sh · DNAT 与 HairpinNAT 规则'
            : 'ros-setup.sh · 完整路由器初始化脚本'}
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
            setHasActiveProfile(true);
            onNotify('ok', `已切换到配置档案「${name}」`);
          }}
          onProfileSaved={() => {
            setSeededSignature(setupSignature);
            pm.markSaved();
            setHasActiveProfile(true);
          }}
          onProfileCleared={() => setHasActiveProfile(false)}
          onNotify={onNotify}
        />
      </div>

      {subTab === 'port-mapping' ? (
        <PortMappingPanel
          pm={pm}
          overview={loadedOverview}
          importingConf={importingPmConf}
          importedConfPath={importedPmPath}
          importedRawConfig={importedPmRaw || undefined}
          onImportConf={(path) => void handleImportPortMappingConf(path)}
          onSaveToConf={handleSavePortMappingToConf}
          canSyncFromSetup={canSyncFromSetup}
          onSyncFromSetup={handleSyncFromSetup}
          onCopy={(text, label) => void handleCopy(text, label)}
          onDownload={downloadText}
          onNotify={onNotify}
        />
      ) : (
        <RosSetupWorkspace
          cfg={setupCfg}
          onChange={(patch) => setSetupCfg((prev) => ({ ...prev, ...patch }))}
          template={loadedOverview?.config_template}
          importing={importingSetupConf}
          importedPath={importedSetupPath}
          defaultDisplayPath={loadedOverview?.display_path}
          onImport={(p) => void handleImportSetupConf(p)}
          onSaveToConf={(redactSecrets, targetPath) => {
            const target = targetPath?.trim() || importedSetupPath || loadedOverview?.config_path || '';
            onRequestDiff(
              `写回 ros-setup 配置到 ${target || 'config'}${redactSecrets ? '（已脱敏）' : '（含密码/Token）'}`,
              () =>
                api.saveROSSetupConfig({
                  config_path: target,
                  setup: setupCfg,
                  redact_secrets: redactSecrets,
                  dry_run: true,
                }),
              () =>
                api.saveROSSetupConfig({
                  config_path: target,
                  setup: setupCfg,
                  redact_secrets: redactSecrets,
                  dry_run: false,
                }),
            );
          }}
          onDownloadTemplate={() =>
            loadedOverview?.config_template &&
            downloadText('ros-setup.conf', loadedOverview.config_template)
          }
          setupResult={setupResult}
          resultStale={Boolean(setupResult) && resultSignature !== setupSignature}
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
