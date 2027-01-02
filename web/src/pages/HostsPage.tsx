import React, { useMemo } from 'react';
import { ChevronRight, EyeOff, RefreshCw, Settings } from 'lucide-react';
import { EmptyHint, inputClass, SmallButton } from '../components/controls';
import { formatTime } from '../components/formatTime';
import { HeaderActions } from '../components/HeaderActions';
import { alertCount, formatValue, hostState, needsAttention } from '../components/hosts/format';
import { HostDetail } from '../components/hosts/HostDetail';
import { Notice } from '../components/hosts/parts';
import type { Remote } from '../components/hosts/useRemote';
import { PageSkeleton } from '../components/PageSkeleton';
import { StatusBadge } from '../components/StatusBadge';
import { Card, PillTabs, PrimaryButton } from '../components/ui/primitives';
import { useSessionState } from '../components/useSessionState';
import type { HostStatus, Tool, ToolCatalog, ToolField } from '../types/remote';

interface HostsPageProps {
  remote: Remote;
  /** 正在查看的主机，空字符串表示多机对比。 */
  selected: string;
  onSelect: (alias: string) => void;
  onEditSsh: (alias: string) => void;
  onOpenSettings: () => void;
}

export const HostsPage: React.FC<HostsPageProps> = ({ remote, selected, onSelect, onEditSsh, onOpenSettings }) => {
  const { hosts, catalog } = remote;
  if (!hosts || !catalog) return <PageSkeleton label="正在加载主机状态..." rows={6} />;
  const host = hosts.find((h) => h.alias === selected);
  return (
    <>
      {catalog.errors.length > 0 && (
        <Notice tone="warn">
          {catalog.tools.length === 0 ? '没有可用的工具' : '有工具没能加载'}: {catalog.errors[0].message}
          <button type="button" onClick={onOpenSettings} className="ml-2 underline">
            查看设置
          </button>
        </Notice>
      )}
      {selected && !host && <Notice tone="warn">没有找到主机 {selected}，它可能已经改名、删除，或只用于 Git。</Notice>}
      {host ? (
        <HostDetail
          key={host.alias}
          host={host}
          catalog={catalog}
          remote={remote}
          onBack={() => onSelect('')}
          onEditSsh={onEditSsh}
        />
      ) : (
        <Comparison hosts={hosts} catalog={catalog} remote={remote} onSelect={onSelect} onOpenSettings={onOpenSettings} />
      )}
    </>
  );
};

const compared = (catalog: ToolCatalog): { tool: Tool; fields: ToolField[] }[] =>
  catalog.tools
    .map((tool) => ({ tool, fields: tool.status.fields.filter((f) => f.compare) }))
    .filter((c) => c.fields.length > 0);

/** 每行一台主机，每列一个要对比的状态。 */
const Comparison: React.FC<{
  hosts: HostStatus[];
  catalog: ToolCatalog;
  remote: Remote;
  onSelect: (alias: string) => void;
  onOpenSettings: () => void;
}> = ({ hosts, catalog, remote, onSelect, onOpenSettings }) => {
  const [filter, setFilter] = useSessionState<'all' | 'attention'>('hosts.filter', 'all', { persist: true });
  const [query, setQuery] = useSessionState('hosts.query', '', { persist: true });
  const shown = useMemo(() => hosts.filter((h) => !h.hidden), [hosts]);
  const attention = shown.filter(needsAttention);
  const q = query.trim().toLowerCase();
  const visible = (filter === 'attention' ? attention : shown).filter((h) =>
    [h.alias, h.host_name, h.group, h.host?.os].some((v) => v?.toLowerCase().includes(q)),
  );
  const columns = compared(catalog);
  const hidden = hosts.length - shown.length;
  const probing = remote.probing.size > 0;

  return (
    <>
      <HeaderActions>
        <PrimaryButton disabled={probing || visible.length === 0} onClick={() => void remote.probeAll(visible.map((h) => h.alias))}>
          <RefreshCw className={`h-3.5 w-3.5 ${probing ? 'animate-spin' : ''}`} />
          {probing ? '正在读取' : visible.length === shown.length ? '全部刷新' : `刷新这 ${visible.length} 台`}
        </PrimaryButton>
      </HeaderActions>

      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-[15px] font-medium text-[var(--gs-text)]">主机状态</h2>
            <p className="mt-0.5 text-[12px] text-[var(--gs-text-3)]">
              显示上次读到的内容，刷新时才会连接主机，只查看不修改
            </p>
          </div>
          {hidden > 0 && (
            <SmallButton onClick={onOpenSettings}>
              <EyeOff className="h-3.5 w-3.5" />
              已隐藏 {hidden} 台
            </SmallButton>
          )}
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <PillTabs
            ariaLabel="筛选主机"
            value={filter}
            onChange={setFilter}
            options={[
              { id: 'all', label: '全部', count: shown.length },
              { id: 'attention', label: '有提醒', count: attention.length },
            ]}
          />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="按名称、地址、分组或系统筛选"
            aria-label="筛选主机"
            className={`${inputClass} max-w-xs`}
          />
        </div>

        {visible.length === 0 ? (
          <div className="mt-4">
            <EmptyHint>
              {hosts.length === 0
                ? 'SSH 配置里还没有可以查看的主机'
                : filter === 'attention' && !q
                  ? '没有需要注意的主机'
                  : '没有符合条件的主机'}
            </EmptyHint>
          </div>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-[13px]">
              <thead className="text-[12px] text-[var(--gs-text-3)]">
                {columns.length > 0 && (
                  <tr>
                    <th colSpan={3} />
                    {columns.map(({ tool, fields }) => (
                      <th key={tool.id} colSpan={fields.length} className="border-b border-[var(--gs-divider)] px-2 pb-1 font-medium">
                        {tool.title}
                      </th>
                    ))}
                    <th />
                  </tr>
                )}
                <tr>
                  <th className="py-2 pr-3 font-normal">主机</th>
                  <th className="px-2 py-2 font-normal">状态</th>
                  <th className="px-2 py-2 font-normal">系统</th>
                  {columns.flatMap(({ tool, fields }) =>
                    fields.map((f) => (
                      <th key={`${tool.id}.${f.key}`} className="px-2 py-2 font-normal whitespace-nowrap">
                        {f.label}
                      </th>
                    )),
                  )}
                  <th aria-label="操作" />
                </tr>
              </thead>
              <tbody>
                {visible.map((h) => (
                  <HostRow
                    key={h.alias}
                    host={h}
                    columns={columns}
                    probing={remote.probing.has(h.alias)}
                    onSelect={() => onSelect(h.alias)}
                    onProbe={() => void remote.probe(h.alias)}
                    onHide={() => void remote.setHidden(h.alias, true)}
                  />
                ))}
              </tbody>
            </table>
          </div>
        )}
        {catalog.tools.length === 0 && (
          <div className="mt-3">
            <SmallButton onClick={onOpenSettings}>
              <Settings className="h-3.5 w-3.5" />
              设置工具目录
            </SmallButton>
          </div>
        )}
      </Card>
    </>
  );
};

const HostRow: React.FC<{
  host: HostStatus;
  columns: { tool: Tool; fields: ToolField[] }[];
  probing: boolean;
  onSelect: () => void;
  onProbe: () => void;
  onHide: () => void;
}> = ({ host, columns, probing, onSelect, onProbe, onHide }) => {
  const state = hostState(host);
  const alerts = Object.values(host.tools).flatMap((t) => t.alerts.map((a) => a.message));
  const system = host.host?.os || host.host?.system || '—';
  const hint = host.failure?.message ?? alerts.join('\n');
  return (
    <tr onClick={onSelect} className="cursor-pointer border-t border-[var(--gs-divider)] hover:bg-[var(--gs-workspace)]">
      <td className="py-2.5 pr-3">
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onSelect();
          }}
          className="text-left font-medium whitespace-nowrap text-[var(--gs-text)] hover:underline"
        >
          {host.alias}
        </button>
        <div className="text-[12px] whitespace-nowrap text-[var(--gs-text-3)]">
          {[host.group, host.probed_at && formatTime(host.probed_at)].filter(Boolean).join(' · ')}
        </div>
      </td>
      <td className="px-2 py-2.5 whitespace-nowrap" title={hint || undefined}>
        <StatusBadge tone={state.tone}>{state.label}</StatusBadge>
        {host.failure && alertCount(host) > 0 && (
          <div className="mt-1 text-[12px] text-[var(--gs-text-3)]">上次有 {alertCount(host)} 条提醒</div>
        )}
      </td>
      <td className="max-w-[150px] truncate px-2 py-2.5 text-[var(--gs-text-2)]" title={system}>
        {system}
      </td>
      {columns.flatMap(({ tool, fields }) =>
        fields.map((f) => {
          const status = host.tools[tool.id];
          const value = status?.values[f.key];
          const text =
            !status || status.missing.length > 0 || status.error || (value === undefined && f.root && !host.elevated)
              ? '—'
              : formatValue(f.type, value ?? '');
          return (
            <td key={`${tool.id}.${f.key}`} className="px-2 py-2.5 whitespace-nowrap text-[var(--gs-text)]">
              {text}
            </td>
          );
        }),
      )}
      <td className="py-2.5">
        <div className="flex items-center justify-end gap-1" onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            disabled={probing}
            onClick={onProbe}
            aria-label={`刷新 ${host.alias}`}
            title="刷新"
            className="rounded-full p-1.5 text-[var(--gs-text-2)] hover:bg-[var(--gs-status)]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${probing ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            onClick={onHide}
            aria-label={`隐藏 ${host.alias}`}
            title="隐藏，可在设置中恢复"
            className="rounded-full p-1.5 text-[var(--gs-text-3)] hover:bg-[var(--gs-status)]"
          >
            <EyeOff className="h-3.5 w-3.5" />
          </button>
          <ChevronRight className="h-4 w-4 text-[var(--gs-text-3)]" />
        </div>
      </td>
    </tr>
  );
};
