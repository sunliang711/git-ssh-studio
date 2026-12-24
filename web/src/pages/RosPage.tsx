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
import { useSessionState } from '../components/useSessionState';
import type {
  EditPreviewResponse,
  ROSOverview,
  ROSPortMapping,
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

const emptyPortMappingConfig: ROSPortMappingConfig = {
  gateway: '',
  subnet: '',
  bridge: 'br-lan',
  wan: 'pppoe-out1',
  dyn_wan_tag: 'pm-dnat',
  hairpin_tag: 'pm-hairpin',
  address_list: 'pub_ip',
  mappings: [],
};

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
  const [loadedOverview, setLoadedOverview] = useState<ROSOverview | null>(ros);
  const [configPathInput, setConfigPathInput] = useState('');
  const [loadingCfg, setLoadingCfg] = useState(false);

  // Port mapping state
  const [pmCfg, setPmCfg] = useState<ROSPortMappingConfig>(emptyPortMappingConfig);
  const [selectedRows, setSelectedRows] = useState<number[]>([]);
  const [includeCleanupHeader, setIncludeCleanupHeader] = useState(true);
  const [pmScript, setPmScript] = useState('');
  const [pmRuleCount, setPmRuleCount] = useState(0);
  const [previewModal, setPreviewModal] = useState<{ title: string; script: string } | null>(null);
  const [showRawModal, setShowRawModal] = useState(false);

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

  const applyOverview = (ov: ROSOverview) => {
    const mappings = ov.port_mapping?.mappings || [];
    setLoadedOverview(ov);
    setConfigPathInput(ov.config_path);
    setPmCfg({ ...emptyPortMappingConfig, ...ov.port_mapping, mappings });
    setSelectedRows(mappings.map((_, idx) => idx));
    setIncludeCleanupHeader(true);
    setPmScript(ov.port_mapping_script || '');
    setPmRuleCount(mappings.length);
    // A background refresh must not wipe what the user has typed into the setup form.
    if (!setupEdited) {
      const incoming = normalizeSetupConfig(ov.setup);
      setSetupCfg(incoming);
      setSeededSignature(stableConfigSignature(incoming));
    }
  };

  useEffect(() => {
    if (ros) applyOverview(ros);
  }, [ros]);

  const handleLoadConfig = async (targetPath?: string) => {
    setLoadingCfg(true);
    try {
      const ov = await api.getROS(targetPath ?? configPathInput.trim());
      applyOverview(ov);
      if (ov.parse_error) onNotify('error', `配置解析失败: ${ov.parse_error}`);
      else if (!ov.config_exists) onNotify('error', `配置文件不存在: ${ov.display_path}`);
      else onNotify('ok', `已加载配置文件: ${ov.display_path}`);
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setLoadingCfg(false);
    }
  };

  const handleGeneratePortMapping = async (overrideHeader?: boolean) => {
    const chosen = pmCfg.mappings.filter((_, idx) => selectedRows.includes(idx));
    if (chosen.length === 0) {
      onNotify('error', '请至少勾选一条端口映射条目');
      return;
    }
    try {
      const res = await api.generateROSPortMapping({
        include_header: overrideHeader ?? includeCleanupHeader,
        port_mapping: { ...pmCfg, mappings: chosen },
      });
      setPmScript(res.script);
      setPmRuleCount(res.rule_count);
      onNotify('ok', `已生成 ${res.rule_count} 条选中映射的 NAT 脚本`);
    } catch (err) {
      onNotify('error', (err as Error).message);
    }
  };

  const handlePreviewSingleRow = async (row: ROSPortMapping, idx: number) => {
    try {
      const res = await api.generateROSPortMapping({
        include_header: false,
        port_mapping: { ...pmCfg, mappings: [row] },
      });
      const label = row.comment?.trim() || `${row.protocol}:${row.dst_port} -> ${row.to_addresses}`;
      setPreviewModal({ title: `#${idx + 1} ${label}`, script: res.script.trim() });
    } catch (err) {
      onNotify('error', (err as Error).message);
    }
  };

  const handleSavePortMappingConfig = () => {
    const target = configPathInput.trim() || loadedOverview?.default_config_path || '';
    onRequestDiff(
      `保存 RouterOS 配置到 ${target || 'config'}`,
      () => api.saveROSConfig({ config_path: target, port_mapping: pmCfg, dry_run: true }),
      () => api.saveROSConfig({ config_path: target, port_mapping: pmCfg, dry_run: false }),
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

  const activeOverview = loadedOverview || ros;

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
          activeOverview={activeOverview}
          configPathInput={configPathInput}
          onChangeConfigPath={setConfigPathInput}
          loadingCfg={loadingCfg}
          onLoadConfig={(p) => void handleLoadConfig(p)}
          pmCfg={pmCfg}
          onChangePmCfg={setPmCfg}
          selectedRows={selectedRows}
          onToggleRow={(index) =>
            setSelectedRows((prev) => {
              const next = prev.includes(index) ? prev.filter((i) => i !== index) : [...prev, index];
              setIncludeCleanupHeader(next.length === pmCfg.mappings.length);
              return next;
            })
          }
          onToggleAll={() => {
            if (selectedRows.length === pmCfg.mappings.length) {
              setSelectedRows([]);
              setIncludeCleanupHeader(false);
            } else {
              setSelectedRows(pmCfg.mappings.map((_, idx) => idx));
              setIncludeCleanupHeader(true);
            }
          }}
          onSelectAll={() => {
            setSelectedRows(pmCfg.mappings.map((_, idx) => idx));
            setIncludeCleanupHeader(true);
          }}
          onClearSelected={() => {
            setSelectedRows([]);
            setIncludeCleanupHeader(false);
          }}
          includeCleanupHeader={includeCleanupHeader}
          onToggleCleanupHeader={setIncludeCleanupHeader}
          pmScript={pmScript}
          pmRuleCount={pmRuleCount}
          onGenerate={(h) => void handleGeneratePortMapping(h)}
          onSaveConfig={handleSavePortMappingConfig}
          onAddRow={() =>
            setPmCfg((prev) => {
              setSelectedRows((sel) => [...sel, prev.mappings.length]);
              return {
                ...prev,
                mappings: [
                  ...prev.mappings,
                  { protocol: 'tcp', dst_port: '', to_addresses: '', to_ports: '', comment: '', src_address: '' },
                ],
              };
            })
          }
          onUpdateRow={(index, field, value) =>
            setPmCfg((prev) => ({
              ...prev,
              mappings: prev.mappings.map((row, idx) => (idx === index ? { ...row, [field]: value } : row)),
            }))
          }
          onRemoveRow={(index) => {
            setPmCfg((prev) => ({
              ...prev,
              mappings: prev.mappings.filter((_, idx) => idx !== index),
            }));
            setSelectedRows((prev) => prev.filter((i) => i !== index).map((i) => (i > index ? i - 1 : i)));
          }}
          onPreviewRow={(row, idx) => void handlePreviewSingleRow(row, idx)}
          previewModal={previewModal}
          onClosePreviewModal={() => setPreviewModal(null)}
          showRawModal={showRawModal}
          onOpenRawModal={() => setShowRawModal(true)}
          onCloseRawModal={() => setShowRawModal(false)}
          onCopy={(text, label) => void handleCopy(text, label)}
          onDownload={downloadText}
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
          template={activeOverview?.config_template}
          importing={importingSetupConf}
          importedPath={importedSetupPath}
          onImport={(p) => void handleImportSetupConf(p)}
          onSaveToConf={(redactSecrets) => {
            const target = importedSetupPath || configPathInput.trim() || loadedOverview?.default_config_path || '';
            onRequestDiff(
              `写回 ros-setup 配置到 ${target || 'config'}${redactSecrets ? '（已脱敏）' : '（含密码/Token）'}`,
              () => api.saveROSSetupConfig({ config_path: target, setup: setupCfg, redact_secrets: redactSecrets, dry_run: true }),
              () => api.saveROSSetupConfig({ config_path: target, setup: setupCfg, redact_secrets: redactSecrets, dry_run: false }),
            );
          }}
          onDownloadTemplate={() =>
            activeOverview?.config_template &&
            downloadText('ros-setup.conf', activeOverview.config_template)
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
