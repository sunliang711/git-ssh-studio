import React, { useEffect, useMemo, useState } from 'react';
import { Network, Settings2 } from 'lucide-react';
import { api } from '../api/client';
import { PortMappingPanel } from '../components/ros/PortMappingPanel';
import { RosSetupWorkspace } from '../components/ros/RosSetupWorkspace';
import {
  defaultSetupConfig,
  normalizeSetupConfig,
  stableConfigSignature,
} from '../components/ros/setupTypes';
import { usePortMapping } from '../components/ros/usePortMapping';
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
  // Config file chosen by the user; empty means the default one.
  const [configPath, setConfigPath] = useSessionState('ros.configPath', '', { persist: true });
  const [loadingCfg, setLoadingCfg] = useState(false);
  const pm = usePortMapping();

  // Setup state. Kept in memory across page switches because the form is long and holds unsaved input.
  const [setupCfg, setSetupCfg] = useSessionState<ROSSetupConfig>('ros.setup.cfg', defaultSetupConfig);
  // Signature of the config last filled in from the server; empty until the first overview arrives.
  const [seededSignature, setSeededSignature] = useSessionState('ros.setup.seeded', '');
  const [setupResult, setSetupResult] = useSessionState<ROSSetupResult | null>('ros.setup.result', null);
  const [resultSignature, setResultSignature] = useSessionState('ros.setup.resultSignature', '');
  const [generatingSetup, setGeneratingSetup] = useState(false);
  const [importingSetupConf, setImportingSetupConf] = useState(false);
  const [importedSetupPath, setImportedSetupPath] = useSessionState('ros.setup.importedPath', '');

  const setupSignature = useMemo(() => stableConfigSignature(setupCfg), [setupCfg]);
  const setupEdited = Boolean(seededSignature) && setupSignature !== seededSignature;

  const applyOverview = (ov: ROSOverview, replaceMappings: boolean) => {
    setLoadedOverview(ov);
    pm.seed(ov.port_mapping, replaceMappings);
    // A background refresh must not wipe what the user has typed into the setup form.
    if (!setupEdited) {
      const incoming = normalizeSetupConfig(ov.setup);
      setSetupCfg(incoming);
      setSeededSignature(stableConfigSignature(incoming));
    }
  };

  useEffect(() => {
    if (!ros) return;
    if (!configPath) {
      applyOverview(ros, false);
      return;
    }
    // The app-wide refresh only reads the default config, so re-read the file the user picked.
    let cancelled = false;
    api
      .getROS(configPath)
      .then((ov) => {
        if (!cancelled) applyOverview(ov, false);
      })
      .catch((err: Error) => {
        if (!cancelled) onNotify('error', err.message);
      });
    return () => {
      cancelled = true;
    };
  }, [ros]);

  const handleLoadConfig = async (path: string) => {
    setLoadingCfg(true);
    try {
      const ov = await api.getROS(path);
      applyOverview(ov, true);
      setConfigPath(ov.config_path === ov.default_config_path ? '' : ov.config_path);
      if (ov.parse_error) onNotify('error', `配置解析失败: ${ov.parse_error}`);
      else if (!ov.config_exists) onNotify('ok', `${ov.display_path} 还不存在，保存时会新建`);
      else onNotify('ok', `已读取 ${ov.display_path}`);
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setLoadingCfg(false);
    }
  };

  const handleSavePortMapping = (path: string, portMapping: ROSPortMappingConfig) => {
    const save = (dryRun: boolean) =>
      api.saveROSConfig({ config_path: path, port_mapping: portMapping, dry_run: dryRun });
    onRequestDiff(
      `保存端口映射到 ${path || '默认配置文件'}`,
      () => save(true),
      async () => {
        const res = await save(false);
        pm.markSaved();
        setConfigPath(path === loadedOverview?.default_config_path ? '' : path);
        return res;
      },
    );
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
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-100">RouterOS 脚本工具</h1>
          <p className="mt-1 text-sm text-slate-400">
            集成 <code className="text-slate-300">portMapping.sh</code>（DNAT + HairpinNAT）与{' '}
            <code className="text-slate-300">ros-setup.sh</code>（初始化 setup.rsc）
          </p>
        </div>

        <div className="flex rounded-lg border border-slate-800 bg-slate-900 p-1 text-xs">
          <button
            type="button"
            onClick={() => setSubTab('port-mapping')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 transition ${
              subTab === 'port-mapping'
                ? 'bg-sky-600 text-white'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Network className="h-3.5 w-3.5" />
            端口映射 (portMapping)
          </button>
          <button
            type="button"
            onClick={() => setSubTab('setup')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 transition ${
              subTab === 'setup' ? 'bg-sky-600 text-white' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Settings2 className="h-3.5 w-3.5" />
            初始化脚本 (ros-setup)
          </button>
        </div>
      </div>

      {subTab === 'port-mapping' ? (
        <PortMappingPanel
          pm={pm}
          overview={loadedOverview}
          loadingConfig={loadingCfg}
          onLoadConfig={(path) => void handleLoadConfig(path)}
          onSaveConfig={handleSavePortMapping}
          onCopy={(text, label) => void handleCopy(text, label)}
          onDownload={downloadText}
          onNotify={onNotify}
        />
      ) : (
        <RosSetupWorkspace
          cfg={setupCfg}
          cfgEdited={setupEdited}
          onChange={(patch) => setSetupCfg((prev) => ({ ...prev, ...patch }))}
          onReplaceConfig={(next, name) => {
            setSetupCfg(next);
            onNotify('ok', `已切换到配置档案「${name}」`);
          }}
          template={loadedOverview?.config_template}
          importing={importingSetupConf}
          importedPath={importedSetupPath}
          onImport={(p) => void handleImportSetupConf(p)}
          onSaveToConf={(redactSecrets) => {
            const target = importedSetupPath || loadedOverview?.config_path || '';
            onRequestDiff(
              `写回 ros-setup 配置到 ${target || 'config'}${redactSecrets ? '（已脱敏）' : '（含密码/Token）'}`,
              () => api.saveROSSetupConfig({ config_path: target, setup: setupCfg, redact_secrets: redactSecrets, dry_run: true }),
              () => api.saveROSSetupConfig({ config_path: target, setup: setupCfg, redact_secrets: redactSecrets, dry_run: false }),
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
