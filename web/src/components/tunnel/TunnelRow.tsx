import React, { useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronRight,
  Copy,
  ExternalLink,
  FileText,
  MoreHorizontal,
  Pencil,
  Trash2,
} from 'lucide-react';
import type { TunnelInfo } from '../../types/api';
import { formatTime } from '../formatTime';
import { LiveDot, PrimaryButton, SecondaryButton, SurfaceButton } from '../ui/primitives';
import { TunnelError } from './TunnelError';
import { splitEndpoint } from './tunnelForm';

const STATUS = {
  running: { dot: 'ok' as const, label: '运行中', text: 'text-[var(--gs-ok-text)]' },
  stopped: { dot: 'muted' as const, label: '已停止', text: 'text-[var(--gs-text-3)]' },
  stale: { dot: 'warn' as const, label: '已断开', text: 'text-[var(--gs-warn-text)]' },
  preview: { dot: 'muted' as const, label: '预览', text: 'text-[var(--gs-text-3)]' },
} as const;

interface TunnelRowProps {
  tunnel: TunnelInfo;
  busy: boolean;
  error?: string;
  reconnected?: boolean;
  onConnect: () => void;
  onStop: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onLog: () => void;
  onCopy: (text: string) => void;
}

export const TunnelRow: React.FC<TunnelRowProps> = ({
  tunnel: t,
  busy,
  error,
  reconnected,
  ...actions
}) => {
  const [open, setOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);

  const running = t.status === 'running';
  const stale = t.status === 'stale';
  const status = STATUS[t.status];
  const localUrl = `http://127.0.0.1:${splitEndpoint(t.listen).port}`;

  const leftAddr = t.mode === 'local' ? t.listen : t.target;
  const rightAddr = t.mode === 'local' ? t.target : t.listen;

  return (
    <li className={`rounded-[16px] transition ${open ? 'bg-[var(--gs-workspace)]' : ''}`}>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 px-3 py-2.5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto_minmax(0,0.8fr)_auto_minmax(0,0.9fr)_6rem_7.5rem]">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="flex min-w-0 items-center gap-2 text-left"
        >
          <ChevronRight
            className={`h-3.5 w-3.5 shrink-0 text-[var(--gs-text-3)] transition-transform ${
              open ? 'rotate-90' : ''
            }`}
          />
          <span className="truncate font-mono text-[14px] font-medium text-[var(--gs-text)]">
            {t.name}
          </span>
        </button>

        <span className="hidden truncate font-mono text-[13px] text-[var(--gs-text)] lg:block">
          {leftAddr}
        </span>
        <ArrowRight className="hidden h-3.5 w-3.5 text-[var(--gs-text-3)] lg:block" />
        <span className="hidden truncate font-mono text-[13px] text-[var(--gs-text)] lg:block">
          {t.ssh_dest}
        </span>
        <ArrowRight className="hidden h-3.5 w-3.5 text-[var(--gs-text-3)] lg:block" />
        <span className="hidden truncate font-mono text-[13px] text-[var(--gs-text)] lg:block">
          {rightAddr}
        </span>

        <span className="hidden items-center gap-1.5 text-[12px] lg:flex">
          <LiveDot tone={status.dot} pulse={running} />
          <span className={status.text}>{status.label}</span>
        </span>

        <div className="relative flex shrink-0 items-center justify-end gap-1.5">
          {stale ? (
            <PrimaryButton
              disabled={busy}
              onClick={actions.onConnect}
              className="h-7! px-3.5! text-[12px]!"
            >
              {busy ? '重连中…' : '重连'}
            </PrimaryButton>
          ) : (
            <SecondaryButton
              disabled={busy}
              onClick={running ? actions.onStop : actions.onConnect}
              className="h-7! px-3.5! text-[12px]!"
            >
              {busy ? '处理中…' : running ? '停止' : '连接'}
            </SecondaryButton>
          )}

          <button
            type="button"
            onClick={() => setMenuOpen((v) => !v)}
            aria-label={`更多操作 ${t.name}`}
            className="inline-flex h-7 w-7 items-center justify-center rounded-full text-[var(--gs-text-2)] hover:bg-[var(--gs-input)] hover:text-[var(--gs-text)]"
          >
            <MoreHorizontal className="h-4 w-4" />
          </button>

          {menuOpen && (
            <div
              className="popover-enter absolute right-0 top-8 z-30 w-40 rounded-[16px] border border-[var(--gs-border)] bg-[var(--gs-card)] p-1.5 shadow-[var(--gs-shadow-pop)]"
              onMouseLeave={() => {
                setMenuOpen(false);
                setConfirming(false);
              }}
            >
              {running && t.mode === 'local' && (
                <a
                  href={localUrl}
                  target="_blank"
                  rel="noreferrer"
                  onClick={() => setMenuOpen(false)}
                  className="flex h-8 w-full items-center gap-2 rounded-[10px] px-2.5 text-[13px] text-[var(--gs-text)] hover:bg-[var(--gs-input)]"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  在浏览器打开
                </a>
              )}
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setMenuOpen(false);
                  actions.onEdit();
                }}
                className="flex h-8 w-full items-center gap-2 rounded-[10px] px-2.5 text-left text-[13px] text-[var(--gs-text)] hover:bg-[var(--gs-input)]"
              >
                <Pencil className="h-3.5 w-3.5" />
                编辑隧道
              </button>
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  actions.onCopy(t.command_preview);
                }}
                className="flex h-8 w-full items-center gap-2 rounded-[10px] px-2.5 text-left text-[13px] text-[var(--gs-text)] hover:bg-[var(--gs-input)]"
              >
                <Copy className="h-3.5 w-3.5" />
                复制命令
              </button>
              <button
                type="button"
                disabled={!t.log_exists}
                onClick={() => {
                  setMenuOpen(false);
                  actions.onLog();
                }}
                className="flex h-8 w-full items-center gap-2 rounded-[10px] px-2.5 text-left text-[13px] text-[var(--gs-text)] hover:bg-[var(--gs-input)] disabled:opacity-40"
              >
                <FileText className="h-3.5 w-3.5" />
                查看日志
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  if (confirming) {
                    setMenuOpen(false);
                    actions.onDelete();
                  } else {
                    setConfirming(true);
                  }
                }}
                className="flex h-8 w-full items-center gap-2 rounded-[10px] px-2.5 text-left text-[13px] text-[var(--gs-danger-text)] hover:bg-[var(--gs-danger-bg)]"
              >
                <Trash2 className="h-3.5 w-3.5" />
                {confirming ? '确定删除？' : '删除隧道'}
              </button>
            </div>
          )}
        </div>
      </div>

      {error && (
        <div className="px-4 pb-3 pl-9">
          <TunnelError text={error} />
        </div>
      )}

      {open && (
        <div className="space-y-3 border-t border-[var(--gs-divider)] px-4 py-3.5 pl-9">
          {stale && (
            <div className="flex flex-wrap items-center gap-3 text-[13px]">
              <span className="inline-flex items-center gap-1.5 font-medium text-[var(--gs-warn-text)]">
                <AlertTriangle className="h-4 w-4" />
                与远端的连接已中断
              </span>
              <span className="text-[var(--gs-text-2)]">检查网络后重连，或查看日志排查原因。</span>
            </div>
          )}

          {running && reconnected && (
            <div className="flex flex-wrap items-center gap-3 text-[13px]">
              <span className="inline-flex items-center gap-1.5 font-medium text-[var(--gs-ok-text)]">
                <CheckCircle2 className="h-4 w-4" />
                隧道已重新连接
              </span>
              <span className="text-[var(--gs-text-2)]">
                {t.listen} 已恢复转发。
              </span>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <code className="min-w-0 truncate font-mono text-[13px] text-[var(--gs-text-2)]">
                {t.command_preview}
              </code>
              <button
                type="button"
                onClick={() => actions.onCopy(t.command_preview)}
                aria-label="复制命令"
                title="复制命令"
                className="shrink-0 rounded-md p-1 text-[var(--gs-text-3)] hover:text-[var(--gs-text)]"
              >
                <Copy className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {t.started_at && (
                <span className="text-[12px] text-[var(--gs-text-3)]">
                  连接于 {formatTime(t.started_at)}
                </span>
              )}
              <SurfaceButton disabled={busy} onClick={actions.onEdit}>
                <Pencil className="h-3.5 w-3.5" />
                编辑隧道
              </SurfaceButton>
              <SurfaceButton disabled={!t.log_exists} onClick={actions.onLog}>
                <FileText className="h-3.5 w-3.5" />
                查看日志
              </SurfaceButton>
            </div>
          </div>
        </div>
      )}
    </li>
  );
};
