import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Copy, Save, Undo2 } from 'lucide-react';
import { api } from '../../api/client';
import type { ROSOverview, ROSPortMappingConfig } from '../../types/api';
import { scrollToElement } from '../scrollTo';
import { PortMappingConfigBar } from './PortMappingConfigBar';
import { PortMappingList } from './PortMappingList';
import { rowLabel, toPortMappingConfig, type PortMappingRow } from './portMappingModel';
import { PortMappingNetworkFields } from './PortMappingNetworkFields';
import { PortMappingScriptCard } from './PortMappingScriptCard';
import {
  collectPortMappingIssues,
  issueElementId,
  rowFieldId,
  type PortMappingIssue,
} from './portMappingValidation';
import { ScriptPreviewModal } from './ScriptPreviewModal';
import type { PortMappingState } from './usePortMapping';
import { usePortMappingScript } from './usePortMappingScript';

interface PortMappingPanelProps {
  pm: PortMappingState;
  overview: ROSOverview | null;
  loadingConfig: boolean;
  /** 传空字符串读取默认 config。 */
  onLoadConfig: (path: string) => void;
  /** 预览差异并在确认后保存。 */
  onSaveConfig: (path: string, config: ROSPortMappingConfig) => void;
  onCopy: (text: string, label: string) => void;
  onDownload: (filename: string, content: string) => void;
  onNotify: (tone: 'ok' | 'error', text: string) => void;
}

const secondaryBtnCls =
  'inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-xs text-slate-200 hover:bg-slate-700 disabled:opacity-40';

export const PortMappingPanel: React.FC<PortMappingPanelProps> = ({
  pm,
  overview,
  loadingConfig,
  onLoadConfig,
  onSaveConfig,
  onCopy,
  onDownload,
  onNotify,
}) => {
  const { globals } = pm.form;
  const [filter, setFilter] = useState('');
  const [networkOpen, setNetworkOpen] = useState(false);
  // Required-field errors only turn red once the user tries to copy or save.
  const [showMissing, setShowMissing] = useState(false);
  const [preview, setPreview] = useState<{ title: string; script: string } | null>(null);
  const [focusRequest, setFocusRequest] = useState<{ elementId: string } | null>(null);
  const scriptRef = useRef<HTMLElement>(null);

  const issues = useMemo(() => collectPortMappingIssues(pm.form), [pm.form]);
  const saveBlockers = issues.filter((issue) => issue.level !== 'warn');
  const scriptBlockers = saveBlockers.filter((issue) => !issue.row || issue.row.selected);
  const visibleIssues = showMissing ? issues : issues.filter((issue) => issue.level !== 'missing');

  const unselectedCount = pm.filledRows.length - pm.selectedRows.length;
  const canGenerate = pm.selectedRows.length > 0 && scriptBlockers.length === 0;
  const { script, ready, error } = usePortMappingScript(
    canGenerate ? toPortMappingConfig(globals, pm.selectedRows) : null,
    pm.mode === 'replace',
  );

  useEffect(() => {
    if (!focusRequest) return;
    const el = document.getElementById(focusRequest.elementId);
    el?.focus({ preventScroll: true });
    scrollToElement(el, 'center');
  }, [focusRequest]);

  const focusRow = (rowId: number) => {
    setFilter('');
    setFocusRequest({ elementId: rowFieldId(rowId, 'comment') });
  };

  const jumpToIssue = (issue: PortMappingIssue) => {
    setShowMissing(true);
    if (issue.row) setFilter('');
    else setNetworkOpen(true);
    setFocusRequest({ elementId: issueElementId(issue) });
  };

  const handleCopy = () => {
    if (scriptBlockers.length > 0) {
      jumpToIssue(scriptBlockers[0]);
      return;
    }
    onCopy(script, `NAT 脚本（${pm.selectedRows.length} 条，${pm.mode === 'replace' ? '整体替换' : '只追加'}）`);
  };

  const handleSave = (path: string) => {
    if (saveBlockers.length > 0) {
      jumpToIssue(saveBlockers[0]);
      return;
    }
    onSaveConfig(path, toPortMappingConfig(globals, pm.form.rows));
  };

  const handleLoad = (path: string) => {
    if (pm.edited && !window.confirm('当前有未保存的修改，读取文件会覆盖它们。确定继续吗？')) return;
    setShowMissing(false);
    onLoadConfig(path);
  };

  const handleRevert = () => {
    if (!window.confirm('确定放弃所有未保存的修改，恢复到配置文件里的内容吗？')) return;
    setShowMissing(false);
    pm.revert();
  };

  const handlePreview = async (row: PortMappingRow) => {
    try {
      const res = await api.generateROSPortMapping({
        include_header: false,
        port_mapping: toPortMappingConfig(globals, [row]),
      });
      setPreview({ title: rowLabel(row), script: res.script.trim() });
    } catch (err) {
      onNotify('error', (err as Error).message);
    }
  };

  return (
    <div className="space-y-4">
      <section className="divide-y divide-slate-800 rounded-xl border border-slate-800 bg-slate-900/60">
        <PortMappingConfigBar
          overview={overview}
          loading={loadingConfig}
          onLoad={handleLoad}
          onSaveTo={handleSave}
        />
        <PortMappingNetworkFields
          globals={globals}
          issues={issues.filter((issue) => !issue.row)}
          open={networkOpen}
          onToggle={() => setNetworkOpen((v) => !v)}
          onChange={pm.updateGlobals}
        />
      </section>

      <section className="rounded-xl border border-slate-800 bg-slate-900/60">
        <PortMappingList
          pm={pm}
          issues={visibleIssues}
          filter={filter}
          onChangeFilter={setFilter}
          onAdd={() => focusRow(pm.addRow())}
          onDuplicate={(row) => focusRow(pm.duplicateRow(row))}
          onPreview={(row) => void handlePreview(row)}
        />

        <div className="sticky bottom-0 z-10 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-b-xl border-t border-slate-800 bg-slate-900/95 px-4 py-3 text-xs backdrop-blur-md">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-slate-400">
            <button
              type="button"
              onClick={() => scrollToElement(scriptRef.current)}
              className="hover:text-slate-200 hover:underline"
              title="查看脚本和写入方式"
            >
              已勾选 {pm.selectedRows.length} / {pm.filledRows.length} 条 ·{' '}
              {pm.mode === 'replace' ? '整体替换' : '只追加'}
            </button>
            {pm.mode === 'replace' && unselectedCount > 0 && (
              <span className="text-amber-300">未勾选的 {unselectedCount} 条会从路由器清掉</span>
            )}
            {pm.removed && (
              <span role="status">
                已删除「{rowLabel(pm.removed)}」
                <button type="button" onClick={pm.undoRemove} className="ml-1 font-medium text-sky-400 hover:text-sky-300">
                  撤销
                </button>
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {pm.edited && (
              <>
                <span className="flex items-center gap-1.5 text-amber-300">
                  <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
                  有修改未保存
                </span>
                <button type="button" onClick={handleRevert} className={secondaryBtnCls}>
                  <Undo2 className="h-3.5 w-3.5" />
                  还原
                </button>
              </>
            )}
            <button
              type="button"
              disabled={!pm.edited || Boolean(overview?.parse_error)}
              onClick={() => handleSave(overview?.config_path ?? '')}
              className={secondaryBtnCls}
              title="先预览差异，确认后才写入配置文件"
            >
              <Save className="h-3.5 w-3.5" />
              保存到文件
            </button>
            <button
              type="button"
              disabled={pm.selectedRows.length === 0 || (scriptBlockers.length === 0 && !ready)}
              onClick={handleCopy}
              className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-4 py-2 font-medium text-white hover:bg-sky-500 disabled:opacity-50"
            >
              <Copy className="h-3.5 w-3.5" />
              复制脚本
            </button>
          </div>
        </div>
      </section>

      <section
        ref={scriptRef}
        className="scroll-mt-16 space-y-4 rounded-xl border border-slate-800 bg-slate-900/60 p-5"
      >
        <PortMappingScriptCard
          globals={globals}
          selectedCount={pm.selectedRows.length}
          totalCount={pm.filledRows.length}
          mode={pm.mode}
          onChangeMode={pm.setMode}
          script={script}
          ready={ready}
          error={error}
          blockers={scriptBlockers}
          onJumpToIssue={jumpToIssue}
          onCopy={handleCopy}
          onDownload={() => onDownload('port-mapping.rsc', script)}
        />
      </section>

      {preview && (
        <ScriptPreviewModal
          title={preview.title}
          content={preview.script}
          onCopy={() => onCopy(preview.script, `「${preview.title}」的命令`)}
          onClose={() => setPreview(null)}
        />
      )}
    </div>
  );
};
