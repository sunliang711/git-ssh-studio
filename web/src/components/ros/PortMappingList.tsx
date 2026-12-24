import React, { useMemo } from 'react';
import { Plus, Search } from 'lucide-react';
import type { PortMappingRow } from './portMappingModel';
import { PortMappingRowItem, ROW_GRID_CLS } from './PortMappingRowItem';
import type { PortMappingIssue } from './portMappingValidation';
import type { PortMappingState } from './usePortMapping';

interface PortMappingListProps {
  pm: PortMappingState;
  /** 需要就地显示的问题。 */
  issues: PortMappingIssue[];
  filter: string;
  onChangeFilter: (value: string) => void;
  onAdd: () => void;
  onDuplicate: (row: PortMappingRow) => void;
  onPreview: (row: PortMappingRow) => void;
}

/** 条目多到一屏放不下时才显示筛选框。 */
const FILTER_MIN_ROWS = 8;

function matchesFilter(row: PortMappingRow, keyword: string): boolean {
  const haystack = [row.comment, row.protocol, row.dst_port, row.to_addresses, row.to_ports, row.src_address];
  return haystack.join(' ').toLowerCase().includes(keyword);
}

export const PortMappingList: React.FC<PortMappingListProps> = ({
  pm,
  issues,
  filter,
  onChangeFilter,
  onAdd,
  onDuplicate,
  onPreview,
}) => {
  const { rows } = pm.form;
  const keyword = filter.trim().toLowerCase();
  // Match only when the keyword or row count changes, so a row does not vanish while being edited.
  const matchedIds = useMemo(
    () => new Set(rows.filter((row) => matchesFilter(row, keyword)).map((row) => row.id)),
    [keyword, rows.length],
  );
  const visible = keyword ? rows.filter((row) => matchedIds.has(row.id)) : rows;
  const visibleSelected = visible.filter((row) => row.selected).length;
  const allSelected = visible.length > 0 && visibleSelected === visible.length;

  return (
    <>
      <div className="flex flex-wrap items-center gap-3 px-4 py-3">
        <h2 className="text-base font-semibold text-slate-100">端口映射</h2>
        <span className="text-xs text-slate-400">
          {keyword ? `找到 ${visible.length} / ${rows.length} 条` : `${pm.filledRows.length} 条`}
        </span>
        <div className="flex w-full items-center gap-2 sm:ml-auto sm:w-auto">
          {(rows.length >= FILTER_MIN_ROWS || filter) && (
            <div className="relative min-w-0 flex-1 sm:w-56">
              <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-500" />
              <input
                type="search"
                value={filter}
                onChange={(e) => onChangeFilter(e.target.value)}
                aria-label="筛选端口映射"
                placeholder="按名称、端口或 IP 筛选"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 py-1.5 pl-8 pr-2 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
              />
            </div>
          )}
          <button
            type="button"
            onClick={onAdd}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
          >
            <Plus className="h-3.5 w-3.5" />
            新增映射
          </button>
        </div>
      </div>

      {rows.length === 0 ? (
        <div className="border-t border-slate-800 px-4 py-10 text-center text-xs text-slate-400">
          还没有端口映射。点「新增映射」，把外网的某个端口转到内网设备上。
        </div>
      ) : (
        <>
          <div className="border-t border-slate-800 px-4 py-2 text-[11px] text-slate-500">
            <div className={`flex items-center gap-2 xl:grid ${ROW_GRID_CLS}`}>
              <input
                type="checkbox"
                checked={allSelected}
                ref={(el) => {
                  if (el) el.indeterminate = visibleSelected > 0 && !allSelected;
                }}
                onChange={() => pm.setSelected(visible.map((row) => row.id), !allSelected)}
                aria-label={keyword ? '全选筛选出的条目' : '全选'}
                title="勾选的条目会写入脚本"
                className="h-4 w-4 cursor-pointer accent-sky-500"
              />
              <span className="xl:hidden">{keyword ? '全选筛选出的条目' : '全选'}（勾选的条目会写入脚本）</span>
              {['名称', '协议', '外网端口', '内网 IP', '内网端口', '来源限制'].map((name) => (
                <span key={name} className="hidden xl:block">
                  {name}
                </span>
              ))}
            </div>
          </div>
          <ul aria-label="端口映射条目" className="divide-y divide-slate-800/60 border-t border-slate-800">
            {visible.map((row) => (
              <PortMappingRowItem
                key={row.id}
                row={row}
                issues={issues.filter((issue) => issue.row?.id === row.id)}
                onSelect={(selected) => pm.setSelected([row.id], selected)}
                onChange={(patch) => pm.updateRow(row.id, patch)}
                onPreview={() => onPreview(row)}
                onDuplicate={() => onDuplicate(row)}
                onRemove={() => pm.removeRow(row)}
              />
            ))}
          </ul>
          {visible.length === 0 && (
            <p className="px-4 py-8 text-center text-xs text-slate-400">没有匹配「{filter.trim()}」的条目</p>
          )}
        </>
      )}
    </>
  );
};
