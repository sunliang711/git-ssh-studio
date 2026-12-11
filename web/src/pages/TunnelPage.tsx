import React, { useState } from 'react';
import {
  FileText,
  Play,
  Plus,
  RotateCw,
  Square,
  Terminal,
  Trash2,
} from 'lucide-react';
import { api } from '../api/client';
import type { HostEntry, TunnelInfo } from '../types/api';
import { StatusBadge } from '../components/StatusBadge';

interface TunnelPageProps {
  tunnels: TunnelInfo[];
  sshHosts: HostEntry[];
  onRefresh: () => Promise<void>;
  onNotify: (tone: 'ok' | 'error', text: string) => void;
}

export const TunnelPage: React.FC<TunnelPageProps> = ({
  tunnels,
  sshHosts,
  onRefresh,
  onNotify,
}) => {
  const [name, setName] = useState('');
  const [mode, setMode] = useState<'local' | 'remote'>('local');
  const [sshHost, setSshHost] = useState('');
  const [listen, setListen] = useState('');
  const [target, setTarget] = useState('');
  const [jumpHost, setJumpHost] = useState('');
  const [busyName, setBusyName] = useState<string | null>(null);
  const [cmdPreview, setCmdPreview] = useState<string | null>(null);
  const [logModal, setLogModal] = useState<{ name: string; content: string } | null>(null);

  const selectableHosts = sshHosts
    .map((h) => h.primary_alias)
    .filter((a) => a && a !== '*');

  const handleStart = async (dryRun: boolean) => {
    try {
      const info = await api.startTunnel({
        name: name.trim(),
        mode,
        ssh_dest: sshHost.trim(),
        listen: listen.trim(),
        target: target.trim(),
        jump_host: jumpHost.trim(),
        dry_run: dryRun,
      });
      if (dryRun) {
        setCmdPreview(info.command_preview);
      } else {
        setCmdPreview(null);
        setName('');
        setListen('');
        setTarget('');
        onNotify('ok', `隧道 ${info.name} 已启动`);
        await onRefresh();
      }
    } catch (err) {
      onNotify('error', (err as Error).message);
    }
  };

  const handleAction = async (tName: string, action: 'reconnect' | 'stop') => {
    setBusyName(tName);
    try {
      if (action === 'reconnect') {
        await api.reconnectTunnel(tName);
        onNotify('ok', `隧道 ${tName} 已重连`);
      } else {
        await api.stopTunnel(tName);
        onNotify('ok', `隧道 ${tName} 已停止`);
      }
      await onRefresh();
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setBusyName(null);
    }
  };

  const handleClean = async () => {
    try {
      const res = await api.cleanTunnels();
      onNotify('ok', `已清理 ${res.removed} 个失效隧道记录`);
      await onRefresh();
    } catch (err) {
      onNotify('error', (err as Error).message);
    }
  };

  const handleViewLog = async (tName: string) => {
    try {
      const res = await api.getTunnelLog(tName);
      setLogModal({ name: tName, content: res.log || '(日志文件为空)' });
    } catch (err) {
      onNotify('error', (err as Error).message);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-100">SSH 隧道管理 (sshTunnel)</h1>
          <p className="mt-1 text-sm text-slate-400">
            与 <code className="text-slate-300">bin/sshTunnel</code> 共用{' '}
            <code className="text-slate-300">~/.ssh/tunnels/*.env</code> 和 ControlSocket，终端与页面双向同步
          </p>
        </div>
        <button
          type="button"
          onClick={handleClean}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-xs text-slate-200 hover:bg-slate-700"
        >
          <Trash2 className="h-3.5 w-3.5" />
          清理失效 (stale) 隧道
        </button>
      </div>

      {/* Create tunnel form */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-5 space-y-4">
        <div className="flex items-center gap-2">
          <Plus className="h-4 w-4 text-sky-400" />
          <h2 className="text-base font-semibold text-slate-100">新建后台隧道</h2>
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          <div>
            <label className="text-xs text-slate-400">隧道名称 (--name)</label>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="例如 nomad / vault"
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100"
            />
          </div>
          <div>
            <label className="text-xs text-slate-400">转发模式</label>
            <select
              value={mode}
              onChange={(e) => setMode(e.target.value as 'local' | 'remote')}
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100"
            >
              <option value="local">local (-L 本机端口映射到远端)</option>
              <option value="remote">remote (-R 远端端口映射回本机)</option>
            </select>
          </div>
          <div>
            <label className="text-xs text-slate-400">SSH 跳板/目标主机 (--ssh)</label>
            <input
              list="ssh-host-options"
              value={sshHost}
              onChange={(e) => setSshHost(e.target.value)}
              placeholder="选择或输入 user@host"
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100"
            />
            <datalist id="ssh-host-options">
              {selectableHosts.map((alias) => (
                <option key={alias} value={alias} />
              ))}
            </datalist>
          </div>
          <div>
            <label className="text-xs text-slate-400">监听端点 (--listen，可只填端口)</label>
            <input
              value={listen}
              onChange={(e) => setListen(e.target.value)}
              placeholder="默认 127.0.0.1:<targetPort>"
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100"
            />
          </div>
          <div>
            <label className="text-xs text-slate-400">目标服务 (--target host:port)</label>
            <input
              value={target}
              onChange={(e) => setTarget(e.target.value)}
              placeholder="例如 127.0.0.1:4646"
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100"
            />
          </div>
          <div>
            <label className="text-xs text-slate-400">可选跳板 (-J jumpHost)</label>
            <input
              value={jumpHost}
              onChange={(e) => setJumpHost(e.target.value)}
              placeholder="可选"
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => handleStart(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-3.5 py-2 text-xs text-slate-200 hover:bg-slate-800"
          >
            <Terminal className="h-3.5 w-3.5" />
            预览命令 (--dry-run)
          </button>
          <button
            type="button"
            onClick={() => handleStart(false)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-4 py-2 text-xs font-medium text-white hover:bg-sky-500"
          >
            <Play className="h-3.5 w-3.5" />
            启动后台隧道
          </button>
        </div>

        {cmdPreview && (
          <pre className="overflow-x-auto rounded-lg border border-slate-800 bg-slate-950 p-3 font-mono text-xs text-sky-300">
            {cmdPreview}
          </pre>
        )}
      </section>

      {/* Tunnel list */}
      <div className="space-y-3">
        {tunnels.length === 0 ? (
          <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 text-center text-sm text-slate-400">
            ~/.ssh/tunnels 下暂无隧道记录。
          </div>
        ) : (
          tunnels.map((t) => (
            <div
              key={t.name}
              className="rounded-xl border border-slate-800 bg-slate-900/60 p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-sm font-semibold text-slate-100">
                      {t.name}
                    </span>
                    <StatusBadge tone={t.status === 'running' ? 'ok' : 'warn'}>
                      {t.status === 'running' ? '运行中' : '已断开 (stale)'}
                    </StatusBadge>
                    <StatusBadge tone="info">{t.mode}</StatusBadge>
                  </div>
                  <div className="font-mono text-xs text-slate-300">{t.flow}</div>
                  {t.started_at && (
                    <div className="text-[11px] text-slate-500">启动时间：{t.started_at}</div>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleViewLog(t.name)}
                    className="inline-flex items-center gap-1 rounded border border-slate-700 px-2.5 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
                  >
                    <FileText className="h-3.5 w-3.5" />
                    日志
                  </button>
                  {t.status !== 'running' ? (
                    <button
                      type="button"
                      disabled={busyName === t.name}
                      onClick={() => handleAction(t.name, 'reconnect')}
                      className="inline-flex items-center gap-1 rounded border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-xs text-emerald-200 hover:bg-emerald-500/25"
                    >
                      <RotateCw className="h-3.5 w-3.5" />
                      重连
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={busyName === t.name}
                      onClick={() => handleAction(t.name, 'stop')}
                      className="inline-flex items-center gap-1 rounded border border-rose-500/40 bg-rose-500/15 px-3 py-1.5 text-xs text-rose-200 hover:bg-rose-500/25"
                    >
                      <Square className="h-3.5 w-3.5" />
                      停止
                    </button>
                  )}
                </div>
              </div>
            </div>
          ))
        )}
      </div>

      {/* Log viewer modal */}
      {logModal && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/75 p-4">
          <div className="flex max-h-[80vh] w-full max-w-2xl flex-col rounded-xl border border-slate-700 bg-slate-900 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
              <span className="font-mono text-sm font-semibold text-slate-100">
                {logModal.name}.log 末尾日志
              </span>
              <button
                type="button"
                onClick={() => setLogModal(null)}
                className="text-xs text-slate-400 hover:text-slate-100"
              >
                关闭
              </button>
            </div>
            <pre className="flex-1 overflow-auto p-4 font-mono text-xs leading-5 text-slate-300">
              {logModal.content}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
};
