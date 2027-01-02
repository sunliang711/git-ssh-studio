import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Fingerprint, Pencil, RefreshCw } from 'lucide-react';
import type { HostStatus, Tool, ToolCatalog } from '../../types/remote';
import { formatTime } from '../formatTime';
import { HeaderActions } from '../HeaderActions';
import { FingerprintTrustModal } from '../ssh/FingerprintTrustModal';
import { StatusBadge } from '../StatusBadge';
import { Card, PrimaryButton, SecondaryButton, SurfaceButton } from '../ui/primitives';
import { ActionPanel, type ActionTarget } from './ActionPanel';
import { formatBytes, formatSeconds, hostState, privilegeLabel } from './format';
import { Notice, PasswordForm } from './parts';
import { ToolCard } from './ToolCard';
import type { Remote } from './useRemote';

/** 打开详情时，比这更早的内容会自动重新读取。 */
const FRESH_MS = 5 * 60_000;

/** 刚读过的不再自动读取，除非有还没读过的工具。用密码读到的内容也保留，否则要再输入一次密码。 */
function isStale(h: HostStatus, tools: Tool[]): boolean {
  if (h.privilege === 'password' && h.elevated) return false;
  if (!h.failure && tools.some((t) => !h.tools[t.id])) return true;
  const at = Math.max(...[h.probed_at, h.failure?.at].map((t) => (t ? new Date(t).getTime() : 0)));
  return Date.now() - at > FRESH_MS;
}

function facts(h: HostStatus): [string, string][] {
  const i = h.host ?? {};
  const rows: [string, string | undefined][] = [
    ['地址', h.host_name],
    ['登录用户', i.user],
    ['管理员权限', privilegeLabel(h)],
    ['系统', i.os || i.system],
    ['内核', [i.kernel, i.arch].filter(Boolean).join(' ')],
    ['运行时间', i.uptime_seconds === undefined ? '' : formatSeconds(i.uptime_seconds)],
    ['CPU', i.cpus ? `${i.cpus} 核` : ''],
    [
      '内存',
      i.memory_total
        ? i.memory_available === undefined
          ? formatBytes(i.memory_total)
          : `可用 ${formatBytes(i.memory_available)}，共 ${formatBytes(i.memory_total)}`
        : '',
    ],
    ['根分区', i.disk_total ? `可用 ${formatBytes(i.disk_free ?? 0)}，共 ${formatBytes(i.disk_total)}` : ''],
    ['环境', i.container === undefined ? '' : i.container ? '容器' : '物理机或虚拟机'],
  ];
  return rows.filter((r): r is [string, string] => Boolean(r[1]));
}

function byCategory(tools: Tool[]): [string, Tool[]][] {
  const groups = new Map<string, Tool[]>();
  for (const t of tools) groups.set(t.category, [...(groups.get(t.category) ?? []), t]);
  return Array.from(groups.entries());
}

/** 一台主机的基本信息和各个工具。 */
export const HostDetail: React.FC<{
  host: HostStatus;
  catalog: ToolCatalog;
  remote: Remote;
  onBack: () => void;
  onEditSsh: (alias: string) => void;
}> = ({ host, catalog, remote, onBack, onEditSsh }) => {
  const [target, setTarget] = useState<ActionTarget | null>(null);
  const [trustOpen, setTrustOpen] = useState(false);
  const probing = remote.probing.has(host.alias);
  const busy = remote.activeJobs.some((j) => j.host === host.alias);
  const state = hostState(host);
  const machine = host.host?.machine_id;
  const twins = machine ? (remote.hosts ?? []).filter((h) => h.alias !== host.alias && h.host?.machine_id === machine) : [];

  const opened = useRef(false);
  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    if (!probing && isStale(host, catalog.tools)) void remote.probe(host.alias);
  }, [catalog.tools, host, probing, remote]);

  const reloadAfterJob = () => {
    void remote.reloadJobs().catch(() => undefined);
    void remote.reloadHosts().catch(() => undefined);
  };
  return (
    <>
      <HeaderActions>
        <SurfaceButton onClick={() => onEditSsh(host.alias)}>
          <Pencil className="h-3.5 w-3.5" />
          编辑 SSH 主机
        </SurfaceButton>
        <PrimaryButton disabled={probing} onClick={() => void remote.probe(host.alias)}>
          <RefreshCw className={`h-3.5 w-3.5 ${probing ? 'animate-spin' : ''}`} />
          {probing ? '正在读取' : '刷新'}
        </PrimaryButton>
      </HeaderActions>

      <button
        type="button"
        onClick={onBack}
        className="inline-flex items-center gap-1.5 text-[13px] text-[var(--gs-text-2)] hover:text-[var(--gs-text)]"
      >
        <ArrowLeft className="h-3.5 w-3.5" />
        返回主机状态
      </button>

      <Card>
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-[17px] font-medium break-all text-[var(--gs-text)]">{host.alias}</h2>
          <StatusBadge tone={state.tone}>{state.label}</StatusBadge>
          {host.probed_at && (
            <span className="text-[12px] text-[var(--gs-text-3)]">{formatTime(host.probed_at)} 读取</span>
          )}
        </div>
        {host.failure && (
          <div className="mt-3 space-y-2">
            <Notice tone={host.failure.kind === 'unsupported' ? 'info' : 'error'}>
              {host.failure.message}
              {host.host && host.failure.kind !== 'unsupported' && '。下面是上次读到的内容'}
            </Notice>
            {(host.failure.kind === 'host_key_unknown' || host.failure.kind === 'host_key_changed') && (
              <div>
                <SecondaryButton onClick={() => setTrustOpen(true)}>
                  <Fingerprint className="h-3.5 w-3.5" />
                  {host.failure.kind === 'host_key_changed' ? '核对并替换指纹' : '核对并确认指纹'}
                </SecondaryButton>
              </div>
            )}
          </div>
        )}
        {!host.host && !host.failure && (
          <p className="mt-3 text-[13px] text-[var(--gs-text-3)]">
            {probing ? '正在读取…' : '还没有读取过这台主机。'}读取时只查看，不会修改任何内容。
          </p>
        )}
        {host.host && (
          <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3 lg:grid-cols-5">
            {facts(host).map(([label, value]) => (
              <div key={label} className="min-w-0">
                <dt className="text-[12px] text-[var(--gs-text-3)]">{label}</dt>
                <dd className="mt-0.5 text-[14px] break-words text-[var(--gs-text)]">{value}</dd>
              </div>
            ))}
          </dl>
        )}
        {twins.length > 0 && (
          <p className="mt-3 text-[12px] text-[var(--gs-text-3)]">
            和 {twins.map((h) => h.alias).join('、')} 的机器标识相同，可能是同一台机器或克隆，不能同时执行任务。
          </p>
        )}
        {host.privilege === 'password' && !host.elevated && !host.failure && (
          <div className="mt-4 space-y-2 border-t border-[var(--gs-divider)] pt-4">
            {host.sudo_error && <Notice tone="error">{host.sudo_error}</Notice>}
            <PasswordForm
              label="输入 sudo 密码，读取需要管理员权限的内容"
              submit={probing ? '正在读取' : '读取'}
              busy={probing}
              onSubmit={(password) => void remote.probe(host.alias, password)}
            />
          </div>
        )}
      </Card>

      {host.host &&
        byCategory(catalog.tools).map(([category, tools]) => (
          <section key={category} className="space-y-3">
            <h2 className="px-1 text-[13px] font-medium text-[var(--gs-text-3)]">{category}</h2>
            {tools.map((tool) => (
              <ToolCard
                key={tool.id}
                host={host}
                tool={tool}
                busy={busy}
                onAction={(action, row) => setTarget({ host, tool, action, row })}
              />
            ))}
          </section>
        ))}

      {target && (
        <ActionPanel
          target={target}
          onStarted={() => void remote.reloadJobs().catch(() => undefined)}
          onFinished={reloadAfterJob}
          onClose={() => setTarget(null)}
        />
      )}

      {trustOpen && (
        <FingerprintTrustModal
          alias={host.alias}
          onClose={() => setTrustOpen(false)}
          onTrusted={() => {
            setTrustOpen(false);
            void remote.probe(host.alias);
          }}
        />
      )}
    </>
  );
};
