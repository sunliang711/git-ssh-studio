import React, { useEffect, useState } from 'react';
import { ChevronDown, ChevronRight, Copy, Link2, ShieldCheck, Trash2 } from 'lucide-react';
import { api } from '../../api/client';
import type { ROSOneTimeDropStatus } from '../../types/api';
import { Select } from '../Select';
import { StatusBadge } from '../StatusBadge';

interface SetupOneTimeDropPanelProps {
  script: string;
  filename?: string;
  onCopy: (text: string, label: string) => void;
  onNotify: (tone: 'ok' | 'error', text: string) => void;
}

export const SetupOneTimeDropPanel: React.FC<SetupOneTimeDropPanelProps> = ({
  script,
  filename,
  onCopy,
  onNotify,
}) => {
  const targetFilename = (filename || '').trim() || 'setup.rsc';
  const [status, setStatus] = useState<ROSOneTimeDropStatus>({ active: false, status: 'idle' });
  const [selectedIP, setSelectedIP] = useState('');
  const [busy, setBusy] = useState(false);
  const [showEmptyTip, setShowEmptyTip] = useState(false);

  // Poll drop status lightly while active so the UI flips to "fetched" automatically.
  useEffect(() => {
    if (!status.active) return;
    const timer = window.setInterval(async () => {
      try {
        const next = await api.getROSDrop();
        setStatus(next);
        if (!next.active && next.status === 'fetched') {
          onNotify('ok', `${next.filename || targetFilename} 已被路由器拉取，一次性临时链接已自动销毁`);
        }
      } catch {
        // Ignore transient poll errors
      }
    }, 2000);
    return () => window.clearInterval(timer);
  }, [status.active, onNotify, targetFilename]);

  const handleStart = async () => {
    setBusy(true);
    try {
      const next = await api.startROSDrop({
        script,
        filename: targetFilename,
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

      <div className="border-t border-sky-500/15 pt-2.5">
        <button
          type="button"
          onClick={() => setShowEmptyTip((v) => !v)}
          className="inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-slate-200"
        >
          {showEmptyTip ? (
            <ChevronDown className="h-3.5 w-3.5" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5" />
          )}
          空机连不上？展开临时给路由器配 IP 命令（重置后自动清除）
        </button>

        {showEmptyTip && (
          <div className="mt-2 space-y-2 rounded-lg border border-slate-800 bg-slate-950/60 p-3 text-[11px] text-slate-300">
            <p className="text-slate-400">
              先用 <strong className="text-slate-200">Winbox → Neighbors → 点 MAC 地址</strong>{' '}
              登录空机（二层通信无需 IP），按接线方式在 Terminal 执行其中一条即可拉取：
            </p>

            <div className="space-y-1">
              <div className="flex items-center justify-between text-slate-400">
                <span>接在现有路由 / 交换机下（有 DHCP，推荐）</span>
                <button
                  type="button"
                  onClick={() =>
                    onCopy('/ip dhcp-client add interface=ether1 disabled=no', '临时 DHCP 命令')
                  }
                  className="inline-flex items-center gap-1 text-sky-300 hover:text-sky-200"
                >
                  <Copy className="h-3 w-3" />
                  复制
                </button>
              </div>
              <pre className="overflow-x-auto rounded border border-slate-800 bg-slate-900 px-2.5 py-1.5 font-mono text-[11px] text-slate-200">
                /ip dhcp-client add interface=ether1 disabled=no
              </pre>
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between text-slate-400">
                <span>网线直连电脑（电脑先临时设 192.168.88.2/24）</span>
                <button
                  type="button"
                  onClick={() =>
                    onCopy(
                      '/ip address add address=192.168.88.1/24 interface=ether1',
                      '临时静态 IP 命令',
                    )
                  }
                  className="inline-flex items-center gap-1 text-sky-300 hover:text-sky-200"
                >
                  <Copy className="h-3 w-3" />
                  复制
                </button>
              </div>
              <pre className="overflow-x-auto rounded border border-slate-800 bg-slate-900 px-2.5 py-1.5 font-mono text-[11px] text-slate-200">
                /ip address add address=192.168.88.1/24 interface=ether1
              </pre>
            </div>

            <p className="text-slate-500">
              拉取后执行 <code className="text-slate-400">reset-configuration</code> 会自动清空上述临时配置。若仍超时，请检查 macOS 防火墙 / AP 隔离，或直接通过 Winbox MAC 连接把 <code className="text-slate-400">{targetFilename}</code> 拖进 Files 上传。
            </p>
          </div>
        )}
      </div>
    </div>
  );
};
