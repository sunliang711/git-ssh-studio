import React, { useState } from 'react';
import { ArrowRight, ChevronRight, Copy, ExternalLink, FileText, Pencil, Trash2 } from 'lucide-react';
import type { TunnelInfo } from '../../types/api';
import { SmallButton } from '../controls';
import { formatTime } from '../formatTime';
import { StatusBadge } from '../StatusBadge';
import { TunnelError } from './TunnelError';
import { splitEndpoint } from './tunnelForm';

const STATUS = {
  running: { tone: 'ok', label: '运行中' },
  stopped: { tone: 'info', label: '已停止' },
  stale: { tone: 'warn', label: '断开了' },
  preview: { tone: 'info', label: '预览' },
} as const;

interface TunnelRowProps {
  tunnel: TunnelInfo;
  busy: boolean;
  error?: string;
  onConnect: () => void;
  onStop: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onLog: () => void;
  onCopy: (text: string) => void;
}

const Hop: React.FC<{ where?: string; address?: string }> = ({ where, address }) => (
  <span className="inline-flex flex-wrap items-baseline gap-x-1 break-all">
    {where && <span className="text-slate-400">{where}</span>}
    {address && <span className="font-mono text-slate-200">{address}</span>}
  </span>
);

export const TunnelRow: React.FC<TunnelRowProps> = ({ tunnel: t, busy, error, ...actions }) => {
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const running = t.status === 'running';
  const status = STATUS[t.status];
  const localUrl = `http://127.0.0.1:${splitEndpoint(t.listen).port}`;
  const hops =
    t.mode === 'local'
      ? [<Hop where="本机" address={t.listen} />, <Hop where={t.ssh_dest} />, <Hop address={t.target} />]
      : [<Hop where={t.ssh_dest} address={t.listen} />, <Hop where="本机" address={t.target} />];

  return (
    <li className="px-4 py-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="flex min-w-0 flex-1 basis-60 items-start gap-2 text-left"
        >
          <ChevronRight className={`mt-1 h-3.5 w-3.5 shrink-0 text-slate-500 transition ${open ? 'rotate-90' : ''}`} />
          <span className="min-w-0 space-y-1">
            <span className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-sm font-medium break-all text-slate-100">{t.name}</span>
              <StatusBadge tone={status.tone}>{status.label}</StatusBadge>
            </span>
            <span className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs">
              {hops.map((hop, i) => (
                <React.Fragment key={i}>
                  {i > 0 && <ArrowRight className="h-3 w-3 shrink-0 text-slate-600" />}
                  {hop}
                </React.Fragment>
              ))}
            </span>
          </span>
        </button>
        <div className="flex shrink-0 items-center gap-2">
          {running && t.mode === 'local' && (
            <a
              href={localUrl}
              target="_blank"
              rel="noreferrer"
              title={`在浏览器打开 ${localUrl}`}
              aria-label={`在浏览器打开 ${t.name}`}
              className="rounded-lg p-2 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
            >
              <ExternalLink className="h-4 w-4" />
            </a>
          )}
          <SmallButton disabled={busy} onClick={running ? actions.onStop : actions.onConnect}>
            {busy ? '处理中…' : running ? '停止' : '连接'}
          </SmallButton>
        </div>
      </div>
      {error && (
        <div className="mt-3 pl-5">
          <TunnelError text={error} />
        </div>
      )}
      {open && (
        <div className="mt-3 space-y-3 pl-5">
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs">
            {[
              ['跳板', t.jump_host],
              ['密钥', t.identity_file],
              ['SSH 端口', t.ssh_port],
              ['上次连接', t.started_at && formatTime(t.started_at)],
              ['命令', t.command_preview],
            ]
              .filter(([, value]) => value)
              .map(([label, value]) => (
                <React.Fragment key={label}>
                  <dt className="text-slate-500">{label}</dt>
                  <dd className="font-mono break-all text-slate-300">{value}</dd>
                </React.Fragment>
              ))}
          </dl>
          <div className="flex flex-wrap gap-2">
            <SmallButton disabled={busy} onClick={actions.onEdit}>
              <Pencil className="h-3.5 w-3.5" />
              编辑
            </SmallButton>
            <SmallButton onClick={() => actions.onCopy(t.command_preview)}>
              <Copy className="h-3.5 w-3.5" />
              复制命令
            </SmallButton>
            <SmallButton disabled={!t.log_exists} onClick={actions.onLog}>
              <FileText className="h-3.5 w-3.5" />
              日志
            </SmallButton>
            <SmallButton
              disabled={busy}
              className="text-rose-300! hover:bg-rose-500/15!"
              onBlur={() => setConfirming(false)}
              onClick={() => (confirming ? actions.onDelete() : setConfirming(true))}
            >
              <Trash2 className="h-3.5 w-3.5" />
              {confirming ? (running ? '停止并删除？' : '确定删除？') : '删除'}
            </SmallButton>
          </div>
        </div>
      )}
    </li>
  );
};
