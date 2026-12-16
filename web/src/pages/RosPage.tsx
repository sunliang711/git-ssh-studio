import React, { useEffect, useState } from 'react';
import {
  Copy,
  Download,
  Eye,
  FileCode2,
  FolderOpen,
  Network,
  Play,
  Plus,
  Save,
  Settings2,
  Trash2,
} from 'lucide-react';
import { api } from '../api/client';
import { Modal } from '../components/Modal';
import { SetupConfImportCard } from '../components/ros/SetupConfImportCard';
import { Select } from '../components/Select';
import { StatusBadge } from '../components/StatusBadge';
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
  dyn_wan_tag: 'dynWanDNAT',
  hairpin_tag: 'HairpinNAT',
  address_list: 'pub_ip',
  mappings: [],
};

const emptySetupConfig: ROSSetupConfig = {
  subnet: '10.1.0.0/24',
  dns_server: '223.5.5.5,114.114.114.114',
  ssh_port: '20000',
  www_port: '8000',
  winbox_port: '8291',
  admin_user: 'userxx1',
  admin_user_password: '',
  pppoe_user: '',
  pppoe_password: '',
  email_host: 'smtp.163.com',
  email_user: '',
  email_password: '',
  br_name: 'br-lan',
  pool_name: 'dhcpPool1',
  pppoe_name: 'pppoe-out1',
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
  const [subTab, setSubTab] = useState<'port-mapping' | 'setup'>('port-mapping');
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

  // Setup state
  const [setupCfg, setSetupCfg] = useState<ROSSetupConfig>(emptySetupConfig);
  const [setupResult, setSetupResult] = useState<ROSSetupResult | null>(null);
  const [importingSetupConf, setImportingSetupConf] = useState(false);
  const [importedSetupPath, setImportedSetupPath] = useState('');
  const [showRawModal, setShowRawModal] = useState(false);

  const applyOverview = (ov: ROSOverview) => {
    const mappings = ov.port_mapping?.mappings || [];
    setLoadedOverview(ov);
    setConfigPathInput(ov.config_path);
    setPmCfg({
      ...emptyPortMappingConfig,
      ...ov.port_mapping,
      mappings,
    });
    setSelectedRows(mappings.map((_, idx) => idx));
    setIncludeCleanupHeader(true);
    setPmScript(ov.port_mapping_script || '');
    setPmRuleCount(mappings.length);
    setSetupCfg({
      ...emptySetupConfig,
      ...ov.setup,
    });
  };

  useEffect(() => {
    if (ros) {
      applyOverview(ros);
    }
  }, [ros]);

  const handleLoadConfig = async (targetPath?: string) => {
    setLoadingCfg(true);
    try {
      const ov = await api.getROS(targetPath ?? configPathInput.trim());
      applyOverview(ov);
      if (ov.parse_error) {
        onNotify('error', `配置解析失败: ${ov.parse_error}`);
      } else if (!ov.config_exists) {
        onNotify('error', `配置文件不存在: ${ov.display_path}`);
      } else {
        onNotify('ok', `已加载配置文件: ${ov.display_path}`);
      }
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
    const useHeader = overrideHeader ?? includeCleanupHeader;
    try {
      const res = await api.generateROSPortMapping({
        include_header: useHeader,
        port_mapping: {
          ...pmCfg,
          mappings: chosen,
        },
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
        port_mapping: {
          ...pmCfg,
          mappings: [row],
        },
      });
      const label = row.comment?.trim() || `${row.protocol}:${row.dst_port} -> ${row.to_addresses}`;
      setPreviewModal({
        title: `#${idx + 1} ${label}`,
        script: res.script.trim(),
      });
    } catch (err) {
      onNotify('error', (err as Error).message);
    }
  };

  const handleSavePortMappingConfig = () => {
    const target = configPathInput.trim() || loadedOverview?.default_config_path || '';
    onRequestDiff(
      `保存 RouterOS 配置到 ${target || 'config'}`,
      () =>
        api.saveROSConfig({
          config_path: target,
          port_mapping: pmCfg,
          dry_run: true,
        }),
      () =>
        api.saveROSConfig({
          config_path: target,
          port_mapping: pmCfg,
          dry_run: false,
        }),
    );
  };

  const handleGenerateSetup = async () => {
    try {
      const res = await api.generateROSSetup({
        use_config: false,
        setup: setupCfg,
      });
      setSetupResult(res);
      onNotify('ok', `已生成 RouterOS 初始化脚本 (${res.network.subnet})`);
    } catch (err) {
      onNotify('error', (err as Error).message);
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
      setSetupCfg({
        ...emptySetupConfig,
        ...ov.setup,
      });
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

  const addMappingRow = () => {
    setPmCfg((prev) => {
      const nextIdx = prev.mappings.length;
      setSelectedRows((sel) => [...sel, nextIdx]);
      return {
        ...prev,
        mappings: [
          ...prev.mappings,
          {
            protocol: 'tcp',
            dst_port: '',
            to_addresses: '',
            to_ports: '',
            comment: '',
            src_address: '',
          },
        ],
      };
    });
  };

  const updateMappingRow = (index: number, field: keyof ROSPortMapping, value: string) => {
    setPmCfg((prev) => ({
      ...prev,
      mappings: prev.mappings.map((row, idx) => (idx === index ? { ...row, [field]: value } : row)),
    }));
  };

  const removeMappingRow = (index: number) => {
    setPmCfg((prev) => ({
      ...prev,
      mappings: prev.mappings.filter((_, idx) => idx !== index),
    }));
    setSelectedRows((prev) =>
      prev.filter((i) => i !== index).map((i) => (i > index ? i - 1 : i)),
    );
  };

  const toggleRow = (index: number) => {
    setSelectedRows((prev) => {
      const next = prev.includes(index) ? prev.filter((i) => i !== index) : [...prev, index];
      setIncludeCleanupHeader(next.length === pmCfg.mappings.length);
      return next;
    });
  };

  const toggleAllRows = () => {
    if (selectedRows.length === pmCfg.mappings.length) {
      setSelectedRows([]);
      setIncludeCleanupHeader(false);
    } else {
      setSelectedRows(pmCfg.mappings.map((_, idx) => idx));
      setIncludeCleanupHeader(true);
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
        <div className="space-y-6">
          {/* Default config path bar (portMapping only) */}
          <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs">
                <FolderOpen className="h-4 w-4 text-sky-400" />
                <span className="font-medium text-slate-200">portMapping 配置文件路径</span>
                {activeOverview?.config_exists ? (
                  <StatusBadge tone="ok">已读取 config</StatusBadge>
                ) : (
                  <StatusBadge tone="warn">未找到默认 config</StatusBadge>
                )}
              </div>
              {activeOverview?.default_config_path && (
                <span className="font-mono text-[11px] text-slate-400">
                  默认路径: {activeOverview.default_config_path}
                </span>
              )}
            </div>

            <div className="flex flex-wrap gap-2">
              <input
                value={configPathInput}
                onChange={(e) => setConfigPathInput(e.target.value)}
                placeholder="留空默认读取 ~/.local/apps/init/tools/rosScripts/config"
                className="min-w-72 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100"
              />
              <button
                type="button"
                disabled={loadingCfg}
                onClick={() => void handleLoadConfig()}
                className="rounded-lg border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-50"
              >
                {loadingCfg ? '读取中...' : '读取该路径'}
              </button>
              <button
                type="button"
                onClick={() => void handleLoadConfig('')}
                className="rounded-lg border border-slate-700 bg-slate-800/60 px-3.5 py-2 text-xs text-slate-300 hover:bg-slate-800"
              >
                恢复默认 config
              </button>
              {activeOverview?.raw_config && (
                <button
                  type="button"
                  onClick={() => setShowRawModal(true)}
                  className="rounded-lg border border-slate-700 bg-slate-800/60 px-3.5 py-2 text-xs text-slate-300 hover:bg-slate-800"
                >
                  查看 config 原文
                </button>
              )}
            </div>

            {activeOverview?.parse_error && (
              <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                解析报错：{activeOverview.parse_error}
              </div>
            )}
          </section>

          {/* Network metadata */}
          <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-base font-semibold text-slate-100">全局网络参数</h2>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={handleSavePortMappingConfig}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-slate-700"
                >
                  <Save className="h-3.5 w-3.5" />
                  保存到 config（预览 Diff）
                </button>
                <button
                  type="button"
                  onClick={() => void handleGeneratePortMapping()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-sky-500"
                >
                  <Play className="h-3.5 w-3.5" />
                  生成 NAT 脚本 ({selectedRows.length}/{pmCfg.mappings.length})
                </button>
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-4">
              <div>
                <label className="text-xs text-slate-400">内网网段 (subnet)</label>
                <input
                  value={pmCfg.subnet}
                  onChange={(e) => setPmCfg({ ...pmCfg, subnet: e.target.value })}
                  placeholder="10.1.1.0/24"
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100"
                />
              </div>
              <div>
                <label className="text-xs text-slate-400">内网网桥 (bridge)</label>
                <input
                  value={pmCfg.bridge}
                  onChange={(e) => setPmCfg({ ...pmCfg, bridge: e.target.value })}
                  placeholder="br-lan"
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100"
                />
              </div>
              <div>
                <label className="text-xs text-slate-400">公网列表 (addressList)</label>
                <input
                  value={pmCfg.address_list}
                  onChange={(e) => setPmCfg({ ...pmCfg, address_list: e.target.value })}
                  placeholder="pub_ip"
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100"
                />
              </div>
              <div>
                <label className="text-xs text-slate-400">回流标签 (hairpinTag)</label>
                <input
                  value={pmCfg.hairpin_tag}
                  onChange={(e) => setPmCfg({ ...pmCfg, hairpin_tag: e.target.value })}
                  placeholder="HairpinNAT"
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100"
                />
              </div>
              <div>
                <label className="text-xs text-slate-400">网关 (gateway)</label>
                <input
                  value={pmCfg.gateway}
                  onChange={(e) => setPmCfg({ ...pmCfg, gateway: e.target.value })}
                  placeholder="10.1.1.1"
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100"
                />
              </div>
              <div>
                <label className="text-xs text-slate-400">WAN 接口 (wan)</label>
                <input
                  value={pmCfg.wan}
                  onChange={(e) => setPmCfg({ ...pmCfg, wan: e.target.value })}
                  placeholder="pppoe-out1"
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100"
                />
              </div>
              <div>
                <label className="text-xs text-slate-400">动态 WAN 标签 (dynWanTag)</label>
                <input
                  value={pmCfg.dyn_wan_tag}
                  onChange={(e) => setPmCfg({ ...pmCfg, dyn_wan_tag: e.target.value })}
                  placeholder="dynWanDNAT"
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100"
                />
              </div>
            </div>
          </section>

          {/* Mappings table */}
          <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-base font-semibold text-slate-100">
                    端口映射条目 ({pmCfg.mappings.length})
                  </h2>
                  {pmCfg.mappings.length > 0 && (
                    <StatusBadge tone={selectedRows.length > 0 ? 'info' : 'warn'}>
                      已选 {selectedRows.length} / {pmCfg.mappings.length}
                    </StatusBadge>
                  )}
                </div>
                <p className="text-xs text-slate-400">
                  勾选多条可批量生成下方脚本；点每行右侧「预览」可弹窗查看单条规则。多端口（含{' '}
                  <code className="text-slate-300">,</code> 或 <code className="text-slate-300">-</code>
                  ）自动省略 <code className="text-slate-300">to-ports</code>
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {pmCfg.mappings.length > 0 && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedRows(pmCfg.mappings.map((_, idx) => idx));
                        setIncludeCleanupHeader(true);
                      }}
                      className="rounded-lg border border-slate-700 bg-slate-800/70 px-2.5 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
                    >
                      全选
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedRows([]);
                        setIncludeCleanupHeader(false);
                      }}
                      className="rounded-lg border border-slate-700 bg-slate-800/70 px-2.5 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
                    >
                      清空选择
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleGeneratePortMapping()}
                      className="inline-flex items-center gap-1 rounded-lg bg-sky-600/90 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-500"
                    >
                      <Play className="h-3.5 w-3.5" />
                      生成已选 ({selectedRows.length})
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={addMappingRow}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
                >
                  <Plus className="h-3.5 w-3.5" />
                  新增映射
                </button>
              </div>
            </div>

            {pmCfg.mappings.length === 0 ? (
              <div className="rounded-lg border border-dashed border-slate-800 p-6 text-center text-xs text-slate-500">
                暂无端口映射条目，可先点击右上角「新增映射」或在默认 config 中添加规则。
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-800 text-slate-400">
                      <th className="w-8 pb-2 pr-2">
                        <input
                          type="checkbox"
                          checked={
                            pmCfg.mappings.length > 0 &&
                            selectedRows.length === pmCfg.mappings.length
                          }
                          onChange={toggleAllRows}
                          className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-950 accent-sky-500"
                          title="全选 / 取消全选"
                        />
                      </th>
                      <th className="pb-2 pr-2 font-medium">协议</th>
                      <th className="pb-2 pr-2 font-medium">外网端口</th>
                      <th className="pb-2 pr-2 font-medium">内网 IP</th>
                      <th className="pb-2 pr-2 font-medium">内网端口</th>
                      <th className="pb-2 pr-2 font-medium">备注 (comment)</th>
                      <th className="pb-2 pr-2 font-medium">来源限制 (srcAddress)</th>
                      <th className="pb-2 text-right font-medium">操作</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {pmCfg.mappings.map((row, idx) => {
                      const isChecked = selectedRows.includes(idx);
                      return (
                        <tr key={idx} className={isChecked ? '' : 'opacity-60'}>
                          <td className="py-2 pr-2">
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={() => toggleRow(idx)}
                              className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-950 accent-sky-500"
                            />
                          </td>
                          <td className="py-2 pr-2">
                            <Select
                              size="sm"
                              mono
                              className="w-20"
                              value={row.protocol}
                              onChange={(val) => updateMappingRow(idx, 'protocol', val)}
                              options={[
                                { value: 'tcp', label: 'tcp' },
                                { value: 'udp', label: 'udp' },
                              ]}
                            />
                          </td>
                          <td className="py-2 pr-2">
                            <input
                              value={row.dst_port}
                              onChange={(e) => updateMappingRow(idx, 'dst_port', e.target.value)}
                              placeholder="2200 或 50000-51000"
                              className="w-32 rounded border border-slate-700 bg-slate-950 px-2 py-1.5 font-mono text-xs text-slate-100"
                            />
                          </td>
                          <td className="py-2 pr-2">
                            <input
                              value={row.to_addresses}
                              onChange={(e) => updateMappingRow(idx, 'to_addresses', e.target.value)}
                              placeholder="10.1.1.33"
                              className="w-32 rounded border border-slate-700 bg-slate-950 px-2 py-1.5 font-mono text-xs text-slate-100"
                            />
                          </td>
                          <td className="py-2 pr-2">
                            <input
                              value={row.to_ports}
                              onChange={(e) => updateMappingRow(idx, 'to_ports', e.target.value)}
                              placeholder="同外网端口"
                              className="w-24 rounded border border-slate-700 bg-slate-950 px-2 py-1.5 font-mono text-xs text-slate-100"
                            />
                          </td>
                          <td className="py-2 pr-2">
                            <input
                              value={row.comment}
                              onChange={(e) => updateMappingRow(idx, 'comment', e.target.value)}
                              placeholder="例如 socks33 ssh"
                              className="w-40 rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-100"
                            />
                          </td>
                          <td className="py-2 pr-2">
                            <input
                              value={row.src_address}
                              onChange={(e) => updateMappingRow(idx, 'src_address', e.target.value)}
                              placeholder="可选限制来源 IP"
                              className="w-36 rounded border border-slate-700 bg-slate-950 px-2 py-1.5 font-mono text-xs text-slate-100"
                            />
                          </td>
                          <td className="py-2 text-right">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => void handlePreviewSingleRow(row, idx)}
                                className="inline-flex items-center gap-1 rounded border border-slate-700 px-2 py-1 text-[11px] text-slate-200 hover:bg-slate-800"
                                title="弹窗预览单条 NAT 脚本"
                              >
                                <Eye className="h-3 w-3 text-sky-400" />
                                预览
                              </button>
                              <button
                                type="button"
                                onClick={() => removeMappingRow(idx)}
                                className="rounded p-1.5 text-slate-400 hover:bg-rose-500/20 hover:text-rose-300"
                                title="删除此条映射"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Port mapping script output */}
          <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <FileCode2 className="h-4 w-4 text-sky-400" />
                <h2 className="text-base font-semibold text-slate-100">
                  生成的 NAT 脚本（{pmRuleCount} 组映射）
                </h2>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-slate-300">
                  <input
                    type="checkbox"
                    checked={includeCleanupHeader}
                    onChange={(e) => {
                      const next = e.target.checked;
                      setIncludeCleanupHeader(next);
                      if (selectedRows.length > 0) {
                        void handleGeneratePortMapping(next);
                      }
                    }}
                    className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-950 accent-sky-500"
                  />
                  包含清空旧规则头部
                </label>
                {pmScript && (
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => void handleCopy(pmScript, 'NAT 规则脚本')}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-700"
                    >
                      <Copy className="h-3.5 w-3.5" />
                      复制脚本
                    </button>
                    <button
                      type="button"
                      onClick={() => downloadText('port-mapping.rsc', pmScript)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-700"
                    >
                      <Download className="h-3.5 w-3.5" />
                      下载 .rsc
                    </button>
                  </div>
                )}
              </div>
            </div>

            {activeOverview?.script_error && !pmScript ? (
              <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
                {activeOverview.script_error}
              </div>
            ) : (
              <pre className="max-h-96 overflow-auto rounded-lg border border-slate-800 bg-slate-950 p-4 font-mono text-xs leading-5 text-slate-200">
                {pmScript || '点击上方「生成 NAT 规则脚本」查看输出结果'}
              </pre>
            )}
          </section>
        </div>
      ) : (
        <div className="space-y-6">
          <SetupConfImportCard
            template={activeOverview?.config_template}
            importing={importingSetupConf}
            importedPath={importedSetupPath}
            onImport={(p) => void handleImportSetupConf(p)}
            onDownloadTemplate={() =>
              activeOverview?.config_template &&
              downloadText('ros-setup.conf', activeOverview.config_template)
            }
          />

          {/* ros-setup form */}
          <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-slate-100">RouterOS 初始化参数</h2>
                <p className="text-xs text-slate-400">
                  纯 Go 计算网段网关与 DHCP 地址池（无需系统安装 <code className="text-slate-300">ipcalc</code>），自动生成{' '}
                  <code className="text-slate-300">setup.rsc</code>
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void handleGenerateSetup()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-sky-500"
                >
                  <Play className="h-3.5 w-3.5" />
                  生成 setup.rsc
                </button>
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label className="text-xs text-slate-400">内网网段 (subnet)</label>
                <input
                  value={setupCfg.subnet}
                  onChange={(e) => setSetupCfg({ ...setupCfg, subnet: e.target.value })}
                  placeholder="10.1.0.0/24"
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100"
                />
              </div>
              <div>
                <label className="text-xs text-slate-400">DNS 服务器 (dnsServer)</label>
                <input
                  value={setupCfg.dns_server}
                  onChange={(e) => setSetupCfg({ ...setupCfg, dns_server: e.target.value })}
                  placeholder="223.5.5.5,114.114.114.114"
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100"
                />
              </div>
              <div>
                <label className="text-xs text-slate-400">网桥名称 (brName)</label>
                <input
                  value={setupCfg.br_name}
                  onChange={(e) => setSetupCfg({ ...setupCfg, br_name: e.target.value })}
                  placeholder="br-lan"
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100"
                />
              </div>

              <div>
                <label className="text-xs text-slate-400">管理员用户名 (adminUser)</label>
                <input
                  value={setupCfg.admin_user}
                  onChange={(e) => setSetupCfg({ ...setupCfg, admin_user: e.target.value })}
                  placeholder="userxx1"
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100"
                />
              </div>
              <div>
                <label className="text-xs text-slate-400">管理员密码 (adminUserPassword *)</label>
                <input
                  type="password"
                  value={setupCfg.admin_user_password}
                  onChange={(e) =>
                    setSetupCfg({ ...setupCfg, admin_user_password: e.target.value })
                  }
                  placeholder="必填"
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100"
                />
              </div>
              <div>
                <label className="text-xs text-slate-400">DHCP 池名 (poolName)</label>
                <input
                  value={setupCfg.pool_name}
                  onChange={(e) => setSetupCfg({ ...setupCfg, pool_name: e.target.value })}
                  placeholder="dhcpPool1"
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100"
                />
              </div>

              <div>
                <label className="text-xs text-slate-400">PPPoE 用户名 (pppoeUser *)</label>
                <input
                  value={setupCfg.pppoe_user}
                  onChange={(e) => setSetupCfg({ ...setupCfg, pppoe_user: e.target.value })}
                  placeholder="必填"
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100"
                />
              </div>
              <div>
                <label className="text-xs text-slate-400">PPPoE 密码 (pppoePassword *)</label>
                <input
                  type="password"
                  value={setupCfg.pppoe_password}
                  onChange={(e) => setSetupCfg({ ...setupCfg, pppoe_password: e.target.value })}
                  placeholder="必填"
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100"
                />
              </div>
              <div>
                <label className="text-xs text-slate-400">PPPoE 接口名 (pppoeName)</label>
                <input
                  value={setupCfg.pppoe_name}
                  onChange={(e) => setSetupCfg({ ...setupCfg, pppoe_name: e.target.value })}
                  placeholder="pppoe-out1"
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100"
                />
              </div>

              <div>
                <label className="text-xs text-slate-400">SSH 端口 (sshPort)</label>
                <input
                  value={setupCfg.ssh_port}
                  onChange={(e) => setSetupCfg({ ...setupCfg, ssh_port: e.target.value })}
                  placeholder="20000"
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100"
                />
              </div>
              <div>
                <label className="text-xs text-slate-400">Web 端口 (wwwPort)</label>
                <input
                  value={setupCfg.www_port}
                  onChange={(e) => setSetupCfg({ ...setupCfg, www_port: e.target.value })}
                  placeholder="8000"
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100"
                />
              </div>
              <div>
                <label className="text-xs text-slate-400">Winbox 端口 (winboxPort)</label>
                <input
                  value={setupCfg.winbox_port}
                  onChange={(e) => setSetupCfg({ ...setupCfg, winbox_port: e.target.value })}
                  placeholder="8291"
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100"
                />
              </div>

              <div>
                <label className="text-xs text-slate-400">SMTP 服务器 (可选 emailHost)</label>
                <input
                  value={setupCfg.email_host}
                  onChange={(e) => setSetupCfg({ ...setupCfg, email_host: e.target.value })}
                  placeholder="smtp.163.com"
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100"
                />
              </div>
              <div>
                <label className="text-xs text-slate-400">发件邮箱 (可选 emailUser)</label>
                <input
                  value={setupCfg.email_user}
                  onChange={(e) => setSetupCfg({ ...setupCfg, email_user: e.target.value })}
                  placeholder="留空则跳过邮件配置"
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100"
                />
              </div>
              <div>
                <label className="text-xs text-slate-400">邮箱密码 (可选 emailPassword)</label>
                <input
                  type="password"
                  value={setupCfg.email_password}
                  onChange={(e) => setSetupCfg({ ...setupCfg, email_password: e.target.value })}
                  placeholder="留空则跳过邮件配置"
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100"
                />
              </div>
            </div>
          </section>

          {setupResult && (
            <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <FileCode2 className="h-4 w-4 text-sky-400" />
                  <h2 className="text-base font-semibold text-slate-100">生成的 setup.rsc</h2>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => void handleCopy(setupResult.script, 'setup.rsc')}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-700"
                  >
                    <Copy className="h-3.5 w-3.5" />
                    复制脚本
                  </button>
                  <button
                    type="button"
                    onClick={() => downloadText('setup.rsc', setupResult.script)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-700"
                  >
                    <Download className="h-3.5 w-3.5" />
                    下载 setup.rsc
                  </button>
                </div>
              </div>

              <div className="grid gap-2 rounded-lg border border-slate-800 bg-slate-950/70 p-3 font-mono text-xs sm:grid-cols-3">
                <div>
                  <span className="text-slate-500">adminIP: </span>
                  <span className="text-emerald-300">{setupResult.network.admin_ip}</span>
                </div>
                <div>
                  <span className="text-slate-500">gateway: </span>
                  <span className="text-slate-200">{setupResult.network.gateway}</span>
                </div>
                <div>
                  <span className="text-slate-500">dhcpRange: </span>
                  <span className="text-slate-200">{setupResult.network.dhcp_range}</span>
                </div>
              </div>

              <pre className="max-h-96 overflow-auto rounded-lg border border-slate-800 bg-slate-950 p-4 font-mono text-xs leading-5 text-slate-200">
                {setupResult.script}
              </pre>

              <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3.5 text-xs text-slate-300 space-y-1.5">
                <div className="font-medium text-slate-200">RouterOS 导入与重置步骤：</div>
                <div className="font-mono text-[11px] text-slate-400">
                  1. 临时开启静态服务：python3 -m http.server 18080
                </div>
                <div className="font-mono text-[11px] text-slate-400">
                  2. 在 RouterOS 拉取：/tool fetch url=&quot;http://HOST_IP:18080/setup.rsc&quot; mode=http dst-path=setup.rsc
                </div>
                <div className="font-mono text-[11px] text-slate-400">
                  3. 重置并自动执行：/system/reset-configuration no-defaults=yes skip-backup=yes run-after-reset=setup.rsc
                </div>
              </div>
            </section>
          )}
        </div>
      )}

      {previewModal && (
        <Modal zIndex="z-50" dismissible onClose={() => setPreviewModal(null)}>
          <div className="flex max-h-[80vh] w-full max-w-3xl flex-col rounded-xl border border-slate-700 bg-slate-900 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3.5">
              <div className="flex items-center gap-2">
                <FileCode2 className="h-4 w-4 text-sky-400" />
                <span className="text-sm font-semibold text-slate-100">
                  单条 NAT 脚本预览 · {previewModal.title}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleCopy(previewModal.script, '单条 NAT 脚本')}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs text-slate-200 hover:bg-slate-700"
                >
                  <Copy className="h-3 w-3" />
                  复制
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewModal(null)}
                  className="rounded px-2.5 py-1 text-xs text-slate-400 hover:bg-slate-800 hover:text-slate-100"
                >
                  关闭
                </button>
              </div>
            </div>
            <pre className="flex-1 overflow-auto p-4 font-mono text-xs leading-6 text-slate-200">
              {previewModal.script}
            </pre>
          </div>
        </Modal>
      )}

      {showRawModal && activeOverview && (
        <Modal zIndex="z-50" dismissible onClose={() => setShowRawModal(false)}>
          <div className="flex max-h-[80vh] w-full max-w-2xl flex-col rounded-xl border border-slate-700 bg-slate-900 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
              <span className="font-mono text-sm font-semibold text-slate-100">
                {activeOverview.display_path}
              </span>
              <button
                type="button"
                onClick={() => setShowRawModal(false)}
                className="rounded px-2 py-1 text-xs text-slate-400 hover:bg-slate-800 hover:text-slate-100"
              >
                关闭
              </button>
            </div>
            <pre className="flex-1 overflow-auto p-4 font-mono text-xs leading-5 text-slate-200">
              {activeOverview.raw_config}
            </pre>
          </div>
        </Modal>
      )}
    </div>
  );
};
