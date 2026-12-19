import React from 'react';
import {
  Copy,
  Download,
  Eye,
  FileCode2,
  FolderOpen,
  Play,
  Plus,
  Save,
  Trash2,
} from 'lucide-react';
import type { ROSOverview, ROSPortMapping, ROSPortMappingConfig } from '../../types/api';
import { Modal } from '../Modal';
import { Select } from '../Select';
import { StatusBadge } from '../StatusBadge';

interface PortMappingPanelProps {
  activeOverview: ROSOverview | null;
  configPathInput: string;
  onChangeConfigPath: (val: string) => void;
  loadingCfg: boolean;
  onLoadConfig: (targetPath?: string) => void;
  pmCfg: ROSPortMappingConfig;
  onChangePmCfg: (next: ROSPortMappingConfig) => void;
  selectedRows: number[];
  onToggleRow: (index: number) => void;
  onToggleAll: () => void;
  onSelectAll: () => void;
  onClearSelected: () => void;
  includeCleanupHeader: boolean;
  onToggleCleanupHeader: (next: boolean) => void;
  pmScript: string;
  pmRuleCount: number;
  onGenerate: (overrideHeader?: boolean) => void;
  onSaveConfig: () => void;
  onAddRow: () => void;
  onUpdateRow: (index: number, field: keyof ROSPortMapping, value: string) => void;
  onRemoveRow: (index: number) => void;
  onPreviewRow: (row: ROSPortMapping, idx: number) => void;
  previewModal: { title: string; script: string } | null;
  onClosePreviewModal: () => void;
  showRawModal: boolean;
  onOpenRawModal: () => void;
  onCloseRawModal: () => void;
  onCopy: (text: string, label: string) => void;
  onDownload: (filename: string, content: string) => void;
}

export const PortMappingPanel: React.FC<PortMappingPanelProps> = ({
  activeOverview,
  configPathInput,
  onChangeConfigPath,
  loadingCfg,
  onLoadConfig,
  pmCfg,
  onChangePmCfg,
  selectedRows,
  onToggleRow,
  onToggleAll,
  onSelectAll,
  onClearSelected,
  includeCleanupHeader,
  onToggleCleanupHeader,
  pmScript,
  pmRuleCount,
  onGenerate,
  onSaveConfig,
  onAddRow,
  onUpdateRow,
  onRemoveRow,
  onPreviewRow,
  previewModal,
  onClosePreviewModal,
  showRawModal,
  onOpenRawModal,
  onCloseRawModal,
  onCopy,
  onDownload,
}) => (
  <div className="space-y-6">
    {/* Default config path bar */}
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
          onChange={(e) => onChangeConfigPath(e.target.value)}
          placeholder="留空默认读取 ~/.local/apps/init/tools/rosScripts/config"
          className="min-w-72 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100"
        />
        <button
          type="button"
          disabled={loadingCfg}
          onClick={() => onLoadConfig()}
          className="rounded-lg border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-50"
        >
          {loadingCfg ? '读取中...' : '读取该路径'}
        </button>
        <button
          type="button"
          onClick={() => onLoadConfig('')}
          className="rounded-lg border border-slate-700 bg-slate-800/60 px-3.5 py-2 text-xs text-slate-300 hover:bg-slate-800"
        >
          恢复默认 config
        </button>
        {activeOverview?.raw_config && (
          <button
            type="button"
            onClick={onOpenRawModal}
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
            onClick={onSaveConfig}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-slate-700"
          >
            <Save className="h-3.5 w-3.5" />
            保存到 config（预览 Diff）
          </button>
          <button
            type="button"
            onClick={() => onGenerate()}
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
            onChange={(e) => onChangePmCfg({ ...pmCfg, subnet: e.target.value })}
            placeholder="10.1.1.0/24"
            className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100"
          />
        </div>
        <div>
          <label className="text-xs text-slate-400">内网网桥 (bridge)</label>
          <input
            value={pmCfg.bridge}
            onChange={(e) => onChangePmCfg({ ...pmCfg, bridge: e.target.value })}
            placeholder="br-lan"
            className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100"
          />
        </div>
        <div>
          <label className="text-xs text-slate-400">公网列表 (addressList)</label>
          <input
            value={pmCfg.address_list}
            onChange={(e) => onChangePmCfg({ ...pmCfg, address_list: e.target.value })}
            placeholder="pub_ip"
            className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100"
          />
        </div>
        <div>
          <label className="text-xs text-slate-400">回流标签 (hairpinTag)</label>
          <input
            value={pmCfg.hairpin_tag}
            onChange={(e) => onChangePmCfg({ ...pmCfg, hairpin_tag: e.target.value })}
            placeholder="HairpinNAT"
            className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100"
          />
        </div>
        <div>
          <label className="text-xs text-slate-400">网关 (gateway)</label>
          <input
            value={pmCfg.gateway}
            onChange={(e) => onChangePmCfg({ ...pmCfg, gateway: e.target.value })}
            placeholder="10.1.1.1"
            className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100"
          />
        </div>
        <div>
          <label className="text-xs text-slate-400">WAN 接口 (wan)</label>
          <input
            value={pmCfg.wan}
            onChange={(e) => onChangePmCfg({ ...pmCfg, wan: e.target.value })}
            placeholder="pppoe-out1"
            className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100"
          />
        </div>
        <div>
          <label className="text-xs text-slate-400">动态 WAN 标签 (dynWanTag)</label>
          <input
            value={pmCfg.dyn_wan_tag}
            onChange={(e) => onChangePmCfg({ ...pmCfg, dyn_wan_tag: e.target.value })}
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
                onClick={onSelectAll}
                className="rounded-lg border border-slate-700 bg-slate-800/70 px-2.5 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
              >
                全选
              </button>
              <button
                type="button"
                onClick={onClearSelected}
                className="rounded-lg border border-slate-700 bg-slate-800/70 px-2.5 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
              >
                清空选择
              </button>
              <button
                type="button"
                onClick={() => onGenerate()}
                className="inline-flex items-center gap-1 rounded-lg bg-sky-600/90 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-500"
              >
                <Play className="h-3.5 w-3.5" />
                生成已选 ({selectedRows.length})
              </button>
            </>
          )}
          <button
            type="button"
            onClick={onAddRow}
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
                    onChange={onToggleAll}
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
                        onChange={() => onToggleRow(idx)}
                        className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-950 accent-sky-500"
                      />
                    </td>
                    <td className="py-2 pr-2">
                      <Select
                        size="sm"
                        mono
                        className="w-20"
                        value={row.protocol}
                        onChange={(val) => onUpdateRow(idx, 'protocol', val)}
                        options={[
                          { value: 'tcp', label: 'tcp' },
                          { value: 'udp', label: 'udp' },
                        ]}
                      />
                    </td>
                    <td className="py-2 pr-2">
                      <input
                        value={row.dst_port}
                        onChange={(e) => onUpdateRow(idx, 'dst_port', e.target.value)}
                        placeholder="2200 或 50000-51000"
                        className="w-32 rounded border border-slate-700 bg-slate-950 px-2 py-1.5 font-mono text-xs text-slate-100"
                      />
                    </td>
                    <td className="py-2 pr-2">
                      <input
                        value={row.to_addresses}
                        onChange={(e) => onUpdateRow(idx, 'to_addresses', e.target.value)}
                        placeholder="10.1.1.33"
                        className="w-32 rounded border border-slate-700 bg-slate-950 px-2 py-1.5 font-mono text-xs text-slate-100"
                      />
                    </td>
                    <td className="py-2 pr-2">
                      <input
                        value={row.to_ports}
                        onChange={(e) => onUpdateRow(idx, 'to_ports', e.target.value)}
                        placeholder="同外网端口"
                        className="w-24 rounded border border-slate-700 bg-slate-950 px-2 py-1.5 font-mono text-xs text-slate-100"
                      />
                    </td>
                    <td className="py-2 pr-2">
                      <input
                        value={row.comment}
                        onChange={(e) => onUpdateRow(idx, 'comment', e.target.value)}
                        placeholder="例如 socks33 ssh"
                        className="w-40 rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-100"
                      />
                    </td>
                    <td className="py-2 pr-2">
                      <input
                        value={row.src_address}
                        onChange={(e) => onUpdateRow(idx, 'src_address', e.target.value)}
                        placeholder="可选限制来源 IP"
                        className="w-36 rounded border border-slate-700 bg-slate-950 px-2 py-1.5 font-mono text-xs text-slate-100"
                      />
                    </td>
                    <td className="py-2 text-right">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => onPreviewRow(row, idx)}
                          className="inline-flex items-center gap-1 rounded border border-slate-700 px-2 py-1 text-[11px] text-slate-200 hover:bg-slate-800"
                          title="弹窗预览单条 NAT 脚本"
                        >
                          <Eye className="h-3 w-3 text-sky-400" />
                          预览
                        </button>
                        <button
                          type="button"
                          onClick={() => onRemoveRow(idx)}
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

    {/* Script output */}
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
                onToggleCleanupHeader(next);
                if (selectedRows.length > 0) {
                  onGenerate(next);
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
                onClick={() => onCopy(pmScript, 'NAT 规则脚本')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-700"
              >
                <Copy className="h-3.5 w-3.5" />
                复制脚本
              </button>
              <button
                type="button"
                onClick={() => onDownload('port-mapping.rsc', pmScript)}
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

    {previewModal && (
      <Modal zIndex="z-50" dismissible onClose={onClosePreviewModal}>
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
                onClick={() => onCopy(previewModal.script, '单条 NAT 脚本')}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs text-slate-200 hover:bg-slate-700"
              >
                <Copy className="h-3 w-3" />
                复制
              </button>
              <button
                type="button"
                onClick={onClosePreviewModal}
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
      <Modal zIndex="z-50" dismissible onClose={onCloseRawModal}>
        <div className="flex max-h-[80vh] w-full max-w-2xl flex-col rounded-xl border border-slate-700 bg-slate-900 shadow-2xl">
          <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
            <span className="font-mono text-sm font-semibold text-slate-100">
              {activeOverview.display_path}
            </span>
            <button
              type="button"
              onClick={onCloseRawModal}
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
