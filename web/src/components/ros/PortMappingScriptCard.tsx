import React from 'react';
import { AlertTriangle, Copy, Download, FileCode2 } from 'lucide-react';
import type { PortMappingGlobals } from './portMappingModel';
import type { PortMappingIssue } from './portMappingValidation';
import type { PortMappingMode } from './usePortMapping';

interface PortMappingScriptCardProps {
  globals: PortMappingGlobals;
  selectedCount: number;
  totalCount: number;
  mode: PortMappingMode;
  onChangeMode: (mode: PortMappingMode) => void;
  script: string;
  ready: boolean;
  error: string;
  /** 阻止生成脚本的问题。 */
  blockers: PortMappingIssue[];
  onJumpToIssue: (issue: PortMappingIssue) => void;
  onCopy: () => void;
  onDownload: () => void;
}

const MODES: { id: PortMappingMode; label: string; desc: string }[] = [
  { id: 'replace', label: '整体替换', desc: '先清掉路由器上由本工具生成的旧映射，再写入勾选的条目' },
  { id: 'append', label: '只追加', desc: '只添加勾选的条目，不动现有规则；路由器上已有的同样条目会重复' },
];

const actionBtnCls =
  'inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-700 disabled:opacity-40';

/** 整体替换会删掉哪些意料之外的规则。 */
function replaceWarnings(globals: PortMappingGlobals, unselected: number): string[] {
  const warnings: string[] = [];
  if (unselected > 0) {
    warnings.push(`有 ${unselected} 条没有勾选：如果它们已经在路由器上，会被一起删除。`);
  }
  if (!globals.dyn_wan_tag.trim()) {
    warnings.push(
      `转发规则标签为空：会清掉公网列表 ${globals.address_list.trim()} 下的全部端口转发，包括你手工添加的。`,
    );
  }
  if (!globals.hairpin_tag.trim()) {
    warnings.push('回流规则标签为空：旧的回流规则不会被清理，重复执行会越积越多。');
  }
  return warnings;
}

export const PortMappingScriptCard: React.FC<PortMappingScriptCardProps> = ({
  globals,
  selectedCount,
  totalCount,
  mode,
  onChangeMode,
  script,
  ready,
  error,
  blockers,
  onJumpToIssue,
  onCopy,
  onDownload,
}) => {
  const warnings = mode === 'replace' ? replaceWarnings(globals, totalCount - selectedCount) : [];

  const renderBody = () => {
    if (selectedCount === 0) {
      return <p className="py-6 text-center text-xs text-slate-400">在上面勾选至少一条端口映射，脚本会显示在这里。</p>;
    }
    if (blockers.length > 0) {
      return (
        <div className="space-y-1.5 rounded-lg border border-slate-800 bg-slate-950/60 p-3 text-xs">
          <p className="text-slate-300">补全下面 {blockers.length} 处后，脚本会自动更新：</p>
          <ul className="space-y-1">
            {blockers.map((issue) => (
              <li key={`${issue.row?.id ?? 'global'}-${issue.field}`}>
                <button
                  type="button"
                  onClick={() => onJumpToIssue(issue)}
                  className="text-left text-sky-400 hover:text-sky-300 hover:underline"
                >
                  {issue.row ? `${issue.row.comment.trim() || '未命名条目'}：` : ''}
                  {issue.message}
                </button>
              </li>
            ))}
          </ul>
        </div>
      );
    }
    if (error) {
      return (
        <p role="alert" className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-200">
          {error}
        </p>
      );
    }
    return (
      <pre
        className={`max-h-[28rem] overflow-auto rounded-lg border border-slate-800 bg-slate-950 p-4 font-mono text-xs leading-5 text-slate-200 transition-opacity ${
          ready ? '' : 'opacity-50'
        }`}
      >
        {script}
      </pre>
    );
  };

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="flex items-center gap-2 text-base font-semibold text-slate-100">
            <FileCode2 className="h-4 w-4 text-sky-400" />
            NAT 脚本
          </h2>
          <p className="mt-1 text-xs text-slate-400">随上面的修改自动更新，复制后粘贴到路由器 Terminal 执行</p>
        </div>
        <div className="flex gap-2">
          <button type="button" disabled={!ready} onClick={onCopy} className={actionBtnCls}>
            <Copy className="h-3.5 w-3.5" />
            复制脚本
          </button>
          <button type="button" disabled={!ready} onClick={onDownload} className={actionBtnCls}>
            <Download className="h-3.5 w-3.5" />
            下载 .rsc
          </button>
        </div>
      </div>

      <div role="radiogroup" aria-label="写入方式" className="grid gap-2 sm:grid-cols-2">
        {MODES.map((item) => (
          <label
            key={item.id}
            className={`flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 text-xs ${
              mode === item.id ? 'border-sky-500/60 bg-sky-500/10' : 'border-slate-800 hover:border-slate-700'
            }`}
          >
            <input
              type="radio"
              name="pm-mode"
              checked={mode === item.id}
              onChange={() => onChangeMode(item.id)}
              className="mt-0.5 h-3.5 w-3.5 accent-sky-500"
            />
            <span>
              <span className="font-medium text-slate-100">{item.label}</span>
              <span className="mt-0.5 block text-[11px] text-slate-400">{item.desc}</span>
            </span>
          </label>
        ))}
      </div>

      {warnings.length > 0 && (
        <div role="status" className="space-y-1 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
          {warnings.map((warning) => (
            <p key={warning} className="flex items-start gap-1.5">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              {warning}
            </p>
          ))}
        </div>
      )}

      {renderBody()}
    </>
  );
};
