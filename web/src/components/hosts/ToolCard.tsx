import React, { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import type { HostStatus, Offer, Tool, ToolAction, ToolTable } from '../../types/remote';
import { SmallButton } from '../controls';
import { Card } from '../ui/primitives';
import { formatValue } from './format';
import { Notice } from './parts';

const ROWS = 20;

type OnAction = (action: ToolAction, row: Record<string, string>) => void;

/** 一个工具在一台主机上的状态和可用动作。 */
export const ToolCard: React.FC<{
  host: HostStatus;
  tool: Tool;
  busy: boolean;
  onAction: OnAction;
}> = ({ host, tool, busy, onAction }) => {
  const status = host.tools[tool.id];
  if (!status) {
    return (
      <Card>
        <h3 className="text-[15px] font-medium text-[var(--gs-text)]">{tool.title}</h3>
        <p className="mt-2 text-[13px] text-[var(--gs-text-3)]">还没有读取，点「刷新」后显示。</p>
      </Card>
    );
  }
  const unread = (needsRoot: boolean) => needsRoot && !host.elevated;
  const known = status.missing.length === 0 && !status.error;
  const offers = status.actions;
  const reasons = Array.from(new Set(offers.map((o) => o.reason).filter((r): r is string => Boolean(r))));
  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h3 className="text-[15px] font-medium text-[var(--gs-text)]">{tool.title}</h3>
        <div className="flex flex-wrap gap-2">
          {offers.map((o) => (
            <ActionButton key={o.id} tool={tool} offer={o} busy={busy} onAction={(a) => onAction(a, {})} />
          ))}
        </div>
      </div>

      <div className="mt-3 space-y-2">
        {status.error && <Notice tone="error">{status.error}</Notice>}
        {status.missing.length > 0 && <Notice tone="info">这台机器缺少命令: {status.missing.join('、')}</Notice>}
        {status.alerts.map((a) => (
          <Notice key={a.message} tone={a.level === 'warn' ? 'warn' : 'error'}>
            {a.message}
          </Notice>
        ))}
      </div>

      {known && (
        <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3 lg:grid-cols-4">
          {tool.status.fields.map((f) => {
            const value = status.values[f.key];
            return (
              <div key={f.key} className="min-w-0">
                <dt className="text-[12px] text-[var(--gs-text-3)]">{f.label}</dt>
                <dd className="mt-0.5 text-[14px] break-words text-[var(--gs-text)]">
                  {value === undefined && unread(f.root) ? (
                    <span className="text-[var(--gs-text-3)]">需要管理员权限</span>
                  ) : (
                    formatValue(f.type, value ?? '')
                  )}
                </dd>
              </div>
            );
          })}
        </dl>
      )}

      {known &&
        tool.status.tables.map((t) => (
          <StatusTable
            key={t.key}
            tool={tool}
            table={t}
            rows={status.tables[t.key]?.rows}
            truncated={status.tables[t.key]?.truncated ?? false}
            offers={status.row_actions[t.key] ?? []}
            needsRoot={unread(t.root)}
            busy={busy}
            onAction={onAction}
          />
        ))}

      {reasons.length > 0 && (
        <p className="mt-3 text-[12px] text-[var(--gs-text-3)]">部分操作暂不可用: {reasons.join('；')}</p>
      )}
    </Card>
  );
};

const ActionButton: React.FC<{
  tool: Tool;
  offer: Offer;
  busy: boolean;
  onAction: (action: ToolAction) => void;
}> = ({ tool, offer, busy, onAction }) => {
  const action = tool.actions.find((a) => a.id === offer.id);
  if (!action) return null;
  const reason = offer.reason || (busy ? '这台机器正在执行任务' : '');
  return (
    <SmallButton
      disabled={Boolean(reason)}
      title={reason || undefined}
      onClick={() => onAction(action)}
      className={action.risk === 'danger' ? 'text-[var(--gs-danger-text)]' : ''}
    >
      {action.title}
    </SmallButton>
  );
};

const StatusTable: React.FC<{
  tool: Tool;
  table: ToolTable;
  rows: string[][] | undefined;
  truncated: boolean;
  offers: Offer[][];
  needsRoot: boolean;
  busy: boolean;
  onAction: OnAction;
}> = ({ tool, table, rows, truncated, offers, needsRoot, busy, onAction }) => {
  const [open, setOpen] = useState(true);
  const [limit, setLimit] = useState(ROWS);
  const count = rows?.length ?? 0;
  const hasActions = offers.some((o) => o.length > 0);
  const identify = (row: string[]) =>
    Object.fromEntries(table.id.map((key) => [key, row[table.columns.findIndex((c) => c.key === key)] ?? '']));
  return (
    <section className="mt-4">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex items-center gap-1.5 text-[13px] font-medium text-[var(--gs-text-2)] hover:text-[var(--gs-text)]"
      >
        <ChevronDown className={`h-3.5 w-3.5 transition-transform ${open ? '' : '-rotate-90'}`} />
        {table.label}
        {rows && <span className="text-[12px] text-[var(--gs-text-3)]">{truncated ? `前 ${count} 条` : count}</span>}
      </button>
      {open && count === 0 && (
        <p className="mt-2 text-[13px] text-[var(--gs-text-3)]">
          {!rows && needsRoot ? '需要管理员权限才能读到' : '没有内容'}
        </p>
      )}
      {open && rows && count > 0 && (
        <div className="mt-2 overflow-x-auto rounded-[12px] bg-[var(--gs-workspace)] px-3 py-1">
          <table className="w-full text-left text-[13px]">
            <thead className="text-[12px] text-[var(--gs-text-3)]">
              <tr>
                {table.columns.map((c) => (
                  <th key={c.key} className="py-1.5 pr-4 font-normal whitespace-nowrap">
                    {c.label}
                  </th>
                ))}
                {hasActions && <th className="py-1.5 font-normal" aria-label="操作" />}
              </tr>
            </thead>
            <tbody>
              {rows.slice(0, limit).map((row, i) => (
                <tr key={Object.values(identify(row)).join('\n')} className="border-t border-[var(--gs-divider)]">
                  {table.columns.map((c, j) => (
                    <td key={c.key} className="py-1.5 pr-4 break-all text-[var(--gs-text)]">
                      {formatValue(c.type, row[j] ?? '')}
                    </td>
                  ))}
                  {hasActions && (
                    <td className="py-1.5">
                      <div className="flex justify-end gap-1.5">
                        {(offers[i] ?? []).map((o) => (
                          <ActionButton
                            key={o.id}
                            tool={tool}
                            offer={o}
                            busy={busy}
                            onAction={(a) => onAction(a, identify(row))}
                          />
                        ))}
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
          {count > limit && (
            <button
              type="button"
              onClick={() => setLimit(count)}
              className="py-2 text-[13px] text-[var(--gs-blue)] hover:underline"
            >
              显示其余 {count - limit} 条
            </button>
          )}
        </div>
      )}
    </section>
  );
};
