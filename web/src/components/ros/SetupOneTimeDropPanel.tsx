import React, { useEffect, useState } from 'react';
import { Copy, Link2, ShieldCheck, Trash2 } from 'lucide-react';
import { api } from '../../api/client';
import type { ROSOneTimeDropStatus } from '../../types/api';
import { Select } from '../Select';
import { StatusBadge } from '../StatusBadge';

interface SetupOneTimeDropPanelProps {
  script: string;
  onCopy: (text: string, label: string) => void;
  onNotify: (tone: 'ok' | 'error', text: string) => void;
}

export const SetupOneTimeDropPanel: React.FC<SetupOneTimeDropPanelProps> = ({
  script,
  onCopy,
  onNotify,
}) => {
  const [status, setStatus] = useState<ROSOneTimeDropStatus>({ active: false, status: 'idle' });
  const [selectedIP, setSelectedIP] = useState('');
  const [busy, setBusy] = useState(false);

  // Poll drop status lightly while active so the UI flips to "fetched" automatically.
  useEffect(() => {
    if (!status.active) return;
    const timer = window.setInterval(async () => {
      try {
        const next = await api.getROSDrop();
        setStatus(next);
        if (!next.active && next.status === 'fetched') {
          onNotify('ok', 'setup.rsc 已被路由器拉取，一次性临时链接已自动销毁');
        }
      } catch {
        // Ignore transient poll errors
      }
    }, 2000);
    return () => window.clearInterval(timer);
  }, [status.active, onNotify]);

  const handleStart = async () => {
    setBusy(true);
    try {
      const next = await api.startROSDrop({
        script,
        filename: 'setup.rsc',
        ttl_seconds: 600,
      });
      setStatus(next);
      setSelectedIP(next.urls?.[0]?.ip || '');
      onNotify('ok', '已开启一次性局域网临时下载口（10 分钟有效，拉取 1 次后自动销毁）');
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleRevoke = async () => {
    setBusy(true);
    try {
      const next = await api.revokeROSDrop();
      setStatus(next);
      onNotify('ok', '已立即销毁一次性临时下载口');
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const activeURL =
    status.urls?.find((u) => u.ip === selectedIP) || status.urls?.[0];

  const badge = () => {
    if (status.status === 'active') return <StatusBadge tone="info">等待拉取</StatusBadge>;
    if (status.status === 'fetched') return <StatusBadge tone="ok">已拉取并销毁</StatusBadge>;
    if (status.status === 'expired') return <StatusBadge tone="warn">已过期销毁</StatusBadge>;
    if (status.status === 'revoked') return <StatusBadge tone="warn">已手动销毁</StatusBadge>;
    return null;
  };

  return (
    <div className="rounded-lg border border-sky-500/25 bg-sky-500/5 p-3.5 text-xs space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <ShieldCheck className="h-4 w-4 text-sky-400" />
          <span className="font-semibold text-slate-100">方式一：一次性局域网临时下载口（推荐）</span>
          {badge()}
        </div>
        <div className="flex items-center gap-2">
          {status.active && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleRevoke()}
              className="inline-flex items-center gap-1 rounded-lg border border-rose-500/40 bg-rose-500/10 px-2.5 py-1.5 text-xs text-rose-200 hover:bg-rose-500/20 disabled:opacity-50"
            >
              <Trash2 className="h-3.5 w-3.5" />
              立即销毁
            </button>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleStart()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-50"
          >
            <Link2 className="h-3.5 w-3.5" />
            {status.active ? '重新生成链接' : '生成一次性下发命令'}
          </button>
        </div>
      </div>

      <p className="text-[11px] text-slate-400">
        仅驻留内存、不写盘；随机 Token + 10 分钟有效期，被路由器拉取一次后立即关闭临时端口并清零内存。
      </p>

      {status.active && activeURL && (
        <div className="space-y-2.5 rounded-lg border border-slate-800 bg-slate-950/70 p-3">
          {status.urls && status.urls.length > 1 && (
            <div className="max-w-xs">
              <label className="text-[11px] text-slate-400">选择本机局域网网卡</label>
              <div className="mt-1">
                <Select
                  size="sm"
                  mono
                  value={activeURL.ip}
                  onChange={setSelectedIP}
                  options={status.urls.map((u) => ({
                    value: u.ip,
                    label: `${u.ip} (${u.interface})`,
                  }))}
                />
              </div>
            </div>
          )}

          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span>1. 在路由器 Terminal 执行拉取（过期时间：{status.expires_at ? new Date(status.expires_at).toLocaleTimeString() : '10 分钟后'}）</span>
              <button
                type="button"
                onClick={() => onCopy(activeURL.fetch_cmd, 'fetch 命令')}
                className="inline-flex items-center gap-1 text-sky-300 hover:text-sky-200"
              >
                <Copy className="h-3 w-3" />
                复制
              </button>
            </div>
            <pre className="overflow-x-auto rounded border border-slate-800 bg-slate-900 px-2.5 py-1.5 font-mono text-[11px] text-emerald-300">
              {activeURL.fetch_cmd}
            </pre>
          </div>

          {status.reset_cmd && (
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px] text-slate-400">
                <span>2. 确认文件拉取成功后，重置并自动执行</span>
                <button
                  type="button"
                  onClick={() => onCopy(status.reset_cmd!, 'reset-configuration 命令')}
                  className="inline-flex items-center gap-1 text-sky-300 hover:text-sky-200"
                >
                  <Copy className="h-3 w-3" />
                  复制
                </button>
              </div>
              <pre className="overflow-x-auto rounded border border-slate-800 bg-slate-900 px-2.5 py-1.5 font-mono text-[11px] text-slate-200">
                {status.reset_cmd}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
