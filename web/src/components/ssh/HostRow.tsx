import React from 'react';
import { ChevronRight, Loader2, Pencil, Terminal, Wifi } from 'lucide-react';
import type { HostEntry, SSHProbeResult } from '../../types/api';
import { StatusBadge } from '../StatusBadge';
import { HostDetails } from './HostDetails';
import { hostAddress, isConcrete, isTestable, type WritableTarget } from './hostModel';
import { probeStatus } from './useHostChecks';

export interface HostActions {
  onProbe: (h: HostEntry) => void;
  onCopyCommand: (h: HostEntry) => void;
  onEdit: (h: HostEntry) => void;
  onCopy: (h: HostEntry) => void;
  onMove: (h: HostEntry) => void;
  onDelete: (h: HostEntry) => void;
}

interface HostRowProps extends HostActions {
  host: HostEntry;
  open: boolean;
  probe?: SSHProbeResult;
  probing: boolean;
  moveTo?: WritableTarget;
  onToggle: () => void;
}

const STATUS_COLOR = { ok: 'text-emerald-300', warn: 'text-amber-300', error: 'text-rose-300' };
const iconButton =
  'rounded-lg p-2 text-slate-400 hover:bg-slate-800 hover:text-slate-100 disabled:cursor-wait disabled:opacity-60';

export const HostRow: React.FC<HostRowProps> = ({ host, open, probe, probing, moveTo, onToggle, ...actions }) => {
  const concrete = isConcrete(host);
  const name = concrete ? host.primary_alias : host.header;
  const testable = isTestable(host);
  const status = testable && probe ? probeStatus(probe) : undefined;

  return (
    <li>
      <div className="flex items-center gap-2 py-1.5 pr-2 hover:bg-slate-800/30">
        <button
          type="button"
          aria-expanded={open}
          onClick={onToggle}
          className="grid min-w-0 flex-1 grid-cols-[auto_minmax(0,1fr)] items-center gap-x-2 gap-y-0.5 py-1 pl-3 text-left @2xl:grid-cols-[auto_minmax(0,1fr)_minmax(0,1.2fr)]"
        >
          <ChevronRight className={`h-3.5 w-3.5 text-slate-500 transition ${open ? 'rotate-90' : ''}`} />
          <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <span className="min-w-0 font-mono text-sm font-medium break-all text-slate-100">{name}</span>
            {concrete && host.aliases.length > 1 && (
              <span className="font-mono text-xs text-slate-500">{host.aliases.slice(1).join(' ')}</span>
            )}
            {host.layer === 'local' && <StatusBadge tone="local">仅本机</StatusBadge>}
            {host.overridden_by && (
              <StatusBadge tone="warn">同名，优先用 {host.overridden_by} 里的</StatusBadge>
            )}
          </span>
          <span className="col-start-2 min-w-0 truncate font-mono text-xs text-slate-400 @2xl:col-start-3">
            {hostAddress(host)}
            {host.proxy_jump && <span className="font-sans text-slate-500"> · 经 {host.proxy_jump}</span>}
            {status && !probing && (
              <span className={`font-sans @2xl:hidden ${STATUS_COLOR[status.tone]}`}> · {status.label}</span>
            )}
          </span>
        </button>
        {testable && (
          <span
            role="status"
            title={probe?.message}
            className={`hidden w-28 shrink-0 text-right text-xs @2xl:block ${status && !probing ? STATUS_COLOR[status.tone] : 'text-slate-500'}`}
          >
            {probing ? '测试中…' : status?.label}
          </span>
        )}
        <div className="flex shrink-0 items-center">
          {testable && (
            <>
              <button
                type="button"
                disabled={probing}
                onClick={() => actions.onProbe(host)}
                aria-label={`测试 ${name}`}
                title="测试能不能登录"
                className={iconButton}
              >
                {probing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Wifi className="h-4 w-4" />}
              </button>
              <button
                type="button"
                onClick={() => actions.onCopyCommand(host)}
                aria-label={`复制 ssh ${name}`}
                title={`复制命令 ssh ${name}`}
                className={`${iconButton} hidden @md:block`}
              >
                <Terminal className="h-4 w-4" />
              </button>
            </>
          )}
          {host.read_only ? (
            <span className="w-8" />
          ) : (
            <button
              type="button"
              onClick={() => actions.onEdit(host)}
              aria-label={`编辑 ${name}`}
              title="编辑"
              className={iconButton}
            >
              <Pencil className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>
      {open && (
        <HostDetails
          host={host}
          probe={testable ? probe : undefined}
          moveTo={moveTo}
          onCopy={() => actions.onCopy(host)}
          onMove={() => actions.onMove(host)}
          onDelete={() => actions.onDelete(host)}
        />
      )}
    </li>
  );
};
