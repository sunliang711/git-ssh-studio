import React, { useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { api } from '../api/client';
import type { HostEntry, TunnelInfo } from '../types/api';
import { EmptyHint, SmallButton } from '../components/controls';
import { copyText } from '../components/copyText';
import { editTunnelForm, newTunnelForm, toTunnelPayload, type TunnelForm } from '../components/tunnel/tunnelForm';
import { TunnelFormModal } from '../components/tunnel/TunnelFormModal';
import { TunnelLogModal } from '../components/tunnel/TunnelLogModal';
import { TunnelRow } from '../components/tunnel/TunnelRow';

const RELOAD_MS = 10_000;

interface TunnelPageProps {
  tunnels: TunnelInfo[];
  sshHosts: HostEntry[];
  /** 只重新读取隧道状态。 */
  onReload: () => Promise<void>;
  onRefreshAll: () => Promise<void>;
  onNotify: (tone: 'ok' | 'error', text: string) => void;
}

export const TunnelPage: React.FC<TunnelPageProps> = ({ tunnels, sshHosts, onReload, onRefreshAll, onNotify }) => {
  const [form, setForm] = useState<TunnelForm | null>(null);
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [log, setLog] = useState<{ name: string; content: string } | null>(null);

  // 隧道会自己断开，停留在这个页面时定时更新状态。
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (!document.hidden) onReload().catch(() => undefined);
    }, RELOAD_MS);
    return () => window.clearInterval(timer);
  }, [onReload]);

  const setError = (name: string, message: string) => setErrors((prev) => ({ ...prev, [name]: message }));

  /** 对几条隧道同时执行操作，失败原因显示在各自那一行。 */
  const run = async (names: string[], action: (name: string) => Promise<unknown>) => {
    setBusy(new Set(names));
    await Promise.all(
      names.map(async (name) => {
        try {
          await action(name);
          setError(name, '');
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

  const dropped = tunnels.filter((t) => t.status === 'stale').map((t) => t.name);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-xl font-semibold text-slate-100">SSH 隧道</h1>
          <p className="mt-1 text-sm text-slate-400">
            在后台运行，关掉这个页面也不会断。和终端里的 <code className="text-slate-300">sshTunnel</code> 是同一份列表。
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {dropped.length > 1 && (
            <SmallButton
              className="py-2!"
              disabled={busy.size > 0}
              onClick={() => void run(dropped, api.reconnectTunnel)}
            >
              连接断开的 {dropped.length} 条
            </SmallButton>
          )}
          <button
            type="button"
            onClick={() => setForm(newTunnelForm())}
            className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-sky-500"
          >
            <Plus className="h-4 w-4" />
            新建隧道
          </button>
        </div>
      </div>

      {tunnels.length === 0 ? (
        <EmptyHint>还没有隧道。新建一条，就能在本机直接用服务器上的数据库、网页等服务。</EmptyHint>
      ) : (
        <ul className="divide-y divide-slate-800/70 rounded-xl border border-slate-800 bg-slate-900/60">
          {tunnels.map((t) => (
            <TunnelRow
              key={t.name}
              tunnel={t}
              busy={busy.has(t.name)}
              error={errors[t.name]}
              onConnect={() => void run([t.name], api.reconnectTunnel)}
              onStop={() => void run([t.name], api.stopTunnel)}
              onDelete={() => void run([t.name], api.deleteTunnel)}
              onEdit={() => setForm(editTunnelForm(t))}
              onLog={() => void showLog(t.name)}
              onCopy={(text) => void copyText(text, onNotify)}
            />
          ))}
        </ul>
      )}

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
    </div>
  );
};
