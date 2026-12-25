import React, { useEffect, useMemo, useState } from 'react';
import { Plus, RefreshCw, Search } from 'lucide-react';
import { api } from '../api/client';
import type { HostEntry, TunnelInfo } from '../types/api';
import { copyText } from '../components/copyText';
import { HeaderActions } from '../components/HeaderActions';
import { editTunnelForm, newTunnelForm, toTunnelPayload, type TunnelForm } from '../components/tunnel/tunnelForm';
import { TunnelFormModal } from '../components/tunnel/TunnelFormModal';
import { TunnelLogModal } from '../components/tunnel/TunnelLogModal';
import { TunnelRow } from '../components/tunnel/TunnelRow';
import { Card, CountBadge, LiveDot, PillTabs, PrimaryButton, SurfaceButton } from '../components/ui/primitives';

const RELOAD_MS = 10_000;

interface TunnelPageProps {
  tunnels: TunnelInfo[];
  sshHosts: HostEntry[];
  /** 只重新读取隧道状态。 */
  onReload: () => Promise<void>;
  onRefreshAll: () => Promise<void>;
  onNotify: (tone: 'ok' | 'error', text: string) => void;
}

export const TunnelPage: React.FC<TunnelPageProps> = ({
  tunnels,
  sshHosts,
  onReload,
  onRefreshAll,
  onNotify,
}) => {
  const [form, setForm] = useState<TunnelForm | null>(null);
  const [filter, setFilter] = useState<'all' | 'running' | 'stale' | 'stopped'>('all');
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [reconnected, setReconnected] = useState<Record<string, boolean>>({});
  const [log, setLog] = useState<{ name: string; content: string } | null>(null);

  // 隧道会自己断开，停留在这个页面时定时更新状态。
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (!document.hidden) onReload().catch(() => undefined);
    }, RELOAD_MS);
    return () => window.clearInterval(timer);
  }, [onReload]);

  const setError = (name: string, message: string) => setErrors((prev) => ({ ...prev, [name]: message }));

  const run = async (names: string[], action: (name: string) => Promise<unknown>, markReconnect = false) => {
    setBusy(new Set(names));
    await Promise.all(
      names.map(async (name) => {
        try {
          await action(name);
          setError(name, '');
          if (markReconnect) {
            setReconnected((prev) => ({ ...prev, [name]: true }));
            onNotify('ok', `隧道 ${name} 已连接`);
          }
        } catch (err) {
          setError(name, (err as Error).message);
        }
      }),
    );
    await onRefreshAll();
    setBusy(new Set());
  };

  const save = async (next: TunnelForm): Promise<string | null> => {
    try {
      const info = await api.startTunnel(toTunnelPayload(next));
      setForm(null);
      setError(info.name, '');
      setReconnected((prev) => ({ ...prev, [info.name]: true }));
      onNotify('ok', `隧道 ${info.name} 已连接`);
      return null;
    } catch (err) {
      return (err as Error).message;
    } finally {
      void onRefreshAll();
    }
  };

  const showLog = async (name: string) => {
    try {
      setLog({ name, content: (await api.getTunnelLog(name)).log });
    } catch (err) {
      onNotify('error', (err as Error).message);
    }
  };

  const running = tunnels.filter((t) => t.status === 'running');
  const stale = tunnels.filter((t) => t.status === 'stale');
  const stopped = tunnels.filter((t) => t.status === 'stopped');

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return tunnels.filter((t) => {
      if (filter !== 'all' && t.status !== filter) return false;
      if (!q) return true;
      return [t.name, t.listen, t.ssh_dest, t.target].join(' ').toLowerCase().includes(q);
    });
  }, [tunnels, filter, query]);

  const latestTunnel = stale[0] ?? running[0] ?? tunnels[0] ?? null;

  return (
    <>
      <HeaderActions>
        {stale.length > 1 && (
          <SurfaceButton disabled={busy.size > 0} onClick={() => void run(stale.map((t) => t.name), api.reconnectTunnel, true)}>
            重连断开的 {stale.length} 条
          </SurfaceButton>
        )}
        <SurfaceButton onClick={() => void onReload()}>
          <RefreshCw className="h-3.5 w-3.5" />
          刷新状态
        </SurfaceButton>
        <PrimaryButton onClick={() => setForm(newTunnelForm())}>
          <Plus className="h-3.5 w-3.5" />
          新建隧道
        </PrimaryButton>
      </HeaderActions>

      <div className="space-y-4">
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <h2 className="text-[15px] font-medium text-[var(--gs-text)]">端口转发</h2>
              <CountBadge count={tunnels.length} />
            </div>
            <span className="inline-flex items-center gap-2 text-[12px] text-[var(--gs-text-2)]">
              <LiveDot tone="ok" pulse />
              自动刷新
            </span>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
            <PillTabs
              ariaLabel="按状态筛选隧道"
              value={filter}
              onChange={setFilter}
              options={[
                { id: 'all', label: '全部', count: tunnels.length },
                { id: 'running', label: '运行中', count: running.length },
                { id: 'stale', label: '已断开', count: stale.length },
                { id: 'stopped', label: '已停止', count: stopped.length },
              ]}
            />
            <div className="relative min-w-[200px] sm:w-64">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[var(--gs-text-3)]" />
              <input
                type="search"
                aria-label="搜索隧道或端口"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜索隧道或端口"
                className="h-9 w-full rounded-full bg-[var(--gs-input)] pr-3 pl-9 text-[13px] text-[var(--gs-text)] outline-none placeholder:text-[var(--gs-text-3)]"
              />
            </div>
          </div>

          {visible.length === 0 ? (
            <div className="mt-4 rounded-[16px] bg-[var(--gs-workspace)] px-4 py-10 text-center text-[13px] text-[var(--gs-text-3)]">
              {tunnels.length === 0
                ? '还没有隧道。点击右上角「新建隧道」，在本机直接访问远端服务。'
                : '没有符合条件的隧道'}
            </div>
          ) : (
            <div className="mt-4">
              <div className="hidden grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto_minmax(0,0.8fr)_auto_minmax(0,0.9fr)_6rem_7.5rem] items-center gap-2 px-3 pb-2 text-[12px] text-[var(--gs-text-3)] lg:grid">
                <span>隧道</span>
                <span>本机地址</span>
                <span />
                <span>SSH 主机</span>
                <span />
                <span>目标地址</span>
                <span>状态</span>
                <span className="text-right">操作</span>
              </div>
              <ul className="space-y-1">
                {visible.map((t) => (
                  <TunnelRow
                    key={t.name}
                    tunnel={t}
                    busy={busy.has(t.name)}
                    error={errors[t.name]}
                    reconnected={Boolean(reconnected[t.name])}
                    onConnect={() => void run([t.name], api.reconnectTunnel, true)}
                    onStop={() => {
                      setReconnected((prev) => ({ ...prev, [t.name]: false }));
                      void run([t.name], api.stopTunnel);
                    }}
                    onDelete={() => void run([t.name], api.deleteTunnel)}
                    onEdit={() => setForm(editTunnelForm(t))}
                    onLog={() => void showLog(t.name)}
                    onCopy={(text) => void copyText(text, onNotify)}
                  />
                ))}
              </ul>
            </div>
          )}
        </Card>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <Card>
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-[15px] font-medium text-[var(--gs-text)]">最近日志</h3>
                <p className="mt-0.5 text-[12px] text-[var(--gs-text-3)]">
                  {latestTunnel
                    ? `${latestTunnel.name} · ${latestTunnel.mode === 'local' ? '本地转发' : '远程转发'}`
                    : '暂无隧道'}
                </p>
              </div>
              {latestTunnel?.log_exists && (
                <SurfaceButton onClick={() => void showLog(latestTunnel.name)}>查看日志</SurfaceButton>
              )}
            </div>
            <div className="mt-4 font-mono text-[13px] text-[var(--gs-text-2)]">
              {latestTunnel?.status === 'stale'
                ? '连接已断开，可点击「重连」或查看完整日志排查原因。'
                : latestTunnel?.status === 'running'
                  ? `监听中：${latestTunnel.listen} → ${latestTunnel.target}`
                  : '选中或展开任意隧道行，即可查看命令与运行日志。'}
            </div>
          </Card>

          <Card>
            <h3 className="text-[15px] font-medium text-[var(--gs-text)]">后台运行</h3>
            <p className="mt-0.5 text-[13px] text-[var(--gs-text-2)]">
              关闭页面不会停止 SSH 隧道。和终端里的 <code className="font-mono">sshTunnel</code> 共用同一份状态。
            </p>
            <div className="mt-5 flex flex-wrap items-center gap-6 text-[13px] text-[var(--gs-text-2)]">
              <span className="inline-flex items-center gap-2">
                <LiveDot tone="ok" />
                {running.length} 条运行中
              </span>
              <span className="inline-flex items-center gap-2">
                <LiveDot tone="warn" />
                {stale.length} 条断开
              </span>
              <span className="inline-flex items-center gap-2">
                <LiveDot tone="muted" />
                {stopped.length} 条已停止
              </span>
            </div>
          </Card>
        </div>
      </div>

      {form && (
        <TunnelFormModal
          initial={form}
          hosts={sshHosts}
          tunnels={tunnels}
          onCancel={() => setForm(null)}
          onSave={save}
        />
      )}
      {log && <TunnelLogModal {...log} onClose={() => setLog(null)} />}
    </>
  );
};
