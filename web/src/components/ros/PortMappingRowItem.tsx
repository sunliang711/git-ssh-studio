import React from 'react';
import { CopyPlus, Eye, Trash2 } from 'lucide-react';
import type { ROSPortMapping } from '../../types/api';
import { rowLabel, type PortMappingRow } from './portMappingModel';
import { rowFieldId, type PortMappingIssue } from './portMappingValidation';

/** 宽屏时表头与每一行共用的列宽。 */
export const ROW_GRID_CLS =
  'xl:grid-cols-[1rem_minmax(0,1.5fr)_5.5rem_minmax(0,1.1fr)_minmax(0,1.1fr)_minmax(0,0.9fr)_minmax(0,1.2fr)_5.5rem]';

interface PortMappingRowItemProps {
  row: PortMappingRow;
  issues: PortMappingIssue[];
  onSelect: (selected: boolean) => void;
  onChange: (patch: Partial<ROSPortMapping>) => void;
  onPreview: () => void;
  onDuplicate: () => void;
  onRemove: () => void;
}

const inputCls =
  'w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 focus:border-sky-500 focus:outline-none aria-invalid:border-rose-500';
const iconBtnCls =
  'rounded-md p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100 disabled:opacity-30';

export const PortMappingRowItem: React.FC<PortMappingRowItemProps> = ({
  row,
  issues,
  onSelect,
  onChange,
  onPreview,
  onDuplicate,
  onRemove,
}) => {
  const label = rowLabel(row);
  const noteId = rowFieldId(row.id, 'note');
  const blocked = issues.some((issue) => issue.level !== 'warn');

  const renderInput = (field: keyof ROSPortMapping, name: string, placeholder: string, mono = true) => (
    <input
      id={rowFieldId(row.id, field)}
      value={row[field]}
      onChange={(e) => onChange({ [field]: e.target.value })}
      aria-label={`${label}：${name}`}
      aria-invalid={issues.some((issue) => issue.field === field && issue.level !== 'warn')}
      aria-describedby={issues.length > 0 ? noteId : undefined}
      placeholder={placeholder}
      autoComplete="off"
      data-1p-ignore
      className={`${inputCls} ${mono ? 'font-mono' : ''}`}
    />
  );

  const renderField = (field: keyof ROSPortMapping, name: string, placeholder: string, className = '') => (
    <div className={`min-w-0 ${className}`}>
      <span className="mb-1 block text-[11px] text-slate-500 xl:hidden">{name}</span>
      {renderInput(field, name, placeholder)}
    </div>
  );

  return (
    <li className={`px-4 py-3 xl:py-1.5 ${row.selected ? '' : 'bg-slate-950/40'}`}>
      <div className={`grid grid-cols-2 gap-2 md:grid-cols-5 xl:items-center ${ROW_GRID_CLS}`}>
        <div className="col-span-full flex items-center gap-2 xl:contents">
          <input
            type="checkbox"
            checked={row.selected}
            onChange={(e) => onSelect(e.target.checked)}
            aria-label={`把「${label}」写入脚本`}
            className="h-4 w-4 shrink-0 cursor-pointer accent-sky-500"
          />
          <div className="min-w-0 flex-1">{renderInput('comment', '名称', '名称，例如 nas ssh', false)}</div>
          <div className="flex shrink-0 justify-end xl:order-last">
            <button
              type="button"
              disabled={blocked}
              onClick={onPreview}
              className={iconBtnCls}
              title="只看这一条的命令"
              aria-label={`查看「${label}」的命令`}
            >
              <Eye className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={onDuplicate}
              className={iconBtnCls}
              title="复制一条，方便同时开 TCP 和 UDP"
              aria-label={`复制「${label}」这一条`}
            >
              <CopyPlus className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={onRemove}
              className={`${iconBtnCls} hover:bg-rose-500/20 hover:text-rose-300`}
              title="删除这一条"
              aria-label={`删除「${label}」`}
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        <div className="min-w-0">
          <span className="mb-1 block text-[11px] text-slate-500 xl:hidden">协议</span>
          <div
            id={rowFieldId(row.id, 'protocol')}
            role="group"
            aria-label={`${label}：协议`}
            tabIndex={-1}
            className="flex rounded-lg border border-slate-700 bg-slate-950 p-0.5"
          >
            {['tcp', 'udp'].map((protocol) => (
              <button
                key={protocol}
                type="button"
                aria-pressed={row.protocol === protocol}
                onClick={() => onChange({ protocol })}
                className={`flex-1 rounded-md py-1 text-[11px] uppercase ${
                  row.protocol === protocol
                    ? 'bg-slate-700 font-medium text-slate-100'
                    : 'text-slate-500 hover:text-slate-300'
                }`}
              >
                {protocol}
              </button>
            ))}
          </div>
        </div>
        {renderField('dst_port', '外网端口', '80 或 8000-8100')}
        {renderField('to_addresses', '内网 IP', '10.1.1.33')}
        {renderField('to_ports', '内网端口', '同外网')}
        {renderField('src_address', '来源限制', '不限', 'max-md:col-span-full')}
      </div>

      {issues.length > 0 && (
        <ul id={noteId} className="mt-1.5 space-y-0.5 text-[11px] xl:pl-6">
          {issues.map((issue) => (
            <li
              key={`${issue.field}-${issue.message}`}
              className={issue.level === 'warn' ? 'text-amber-400' : 'text-rose-400'}
            >
              {issue.message}
            </li>
          ))}
        </ul>
      )}
    </li>
  );
};
