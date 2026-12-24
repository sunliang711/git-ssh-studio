import React, { useMemo, useState } from 'react';
import { Fingerprint, Plus, Search, Wifi } from 'lucide-react';
import { api } from '../api/client';
import type { EditPreviewResponse, HostEntry, SSHOverview } from '../types/api';
import { SmallButton } from '../components/controls';
import { PageSkeleton } from '../components/PageSkeleton';
import { FingerprintPanel } from '../components/ssh/FingerprintPanel';
import { copyHostForm, editHostForm, newHostForm, toHostPayload, type HostForm } from '../components/ssh/hostForm';
import { HostFormModal } from '../components/ssh/HostFormModal';
import { HostList } from '../components/ssh/HostList';
import {
  isConcrete,
  isTestable,
  layerPath,
  matchesQuery,
  moveTarget,
  writableTargets,
  type LayerFilter,
} from '../components/ssh/hostModel';
import { ManualFingerprintClean } from '../components/ssh/ManualFingerprintClean';
import { OrphanNotice } from '../components/ssh/OrphanNotice';
import { useHostChecks } from '../components/ssh/useHostChecks';
import { useSessionState } from '../components/useSessionState';

interface SshPageProps {
  ssh: SSHOverview | null;
  onRequestDiff: (
    title: string,
    buildPreview: () => Promise<EditPreviewResponse>,
    applyCommit: () => Promise<EditPreviewResponse>,
  ) => Promise<void>;
  onNotify: (tone: 'ok' | 'error', text: string) => void;
}

export const SshPage: React.FC<SshPageProps> = ({ ssh, ...props }) =>
  ssh ? <SshHosts ssh={ssh} {...props} /> : <PageSkeleton label="正在加载 SSH 主机..." />;

const FILTERS: { id: LayerFilter; label: string }[] = [
  { id: 'all', label: '全部' },
  { id: 'local', label: '只在这台电脑' },
  { id: 'shared', label: '同步到其他电脑' },
];

const SshHosts: React.FC<SshPageProps & { ssh: SSHOverview }> = ({ ssh, onRequestDiff, onNotify }) => {
  const [query, setQuery] = useSessionState('ssh.query', '', { persist: true });
  const [layer, setLayer] = useSessionState<LayerFilter>('ssh.layer', 'all', { persist: true });
  const [form, setForm] = useState<HostForm | null>(null);
  const checks = useHostChecks(onNotify);

  const targets = useMemo(() => writableTargets(ssh), [ssh]);
  const visible = useMemo(
    () => ssh.hosts.filter((h) => (layer === 'all' || h.layer === layer) && matchesQuery(h, query)),
    [ssh, layer, query],
  );
  const testable = visible.filter(isTestable).map((h) => h.primary_alias);
  const count = (id: LayerFilter) =>
    ssh.hosts.filter((h) => isConcrete(h) && (id === 'all' || h.layer === id)).length;

  const previewForm = async (next: HostForm): Promise<string | null> => {
    const payload = toHostPayload(next);
    let failure: string | null = null;
    await onRequestDiff(
      next.original ? `保存 ${next.original.primary_alias} 的改动` : `新增主机 ${payload.aliases[0]}`,
      async () => {
        try {
          return await api.upsertSSHHost({ ...payload, dry_run: true });
        } catch (err) {
          failure = (err as Error).message;
          throw err;
        }
      },
      async () => {
        const res = await api.upsertSSHHost({ ...payload, dry_run: false });
        checks.forget([...payload.aliases, ...(next.original?.aliases ?? [])]);
        setForm(null);
        return res;
      },
    );
    return failure;
  };

  const requestDelete = (h: HostEntry) => {
    const send = (dry_run: boolean) =>
      api.deleteSSHHost({ file: h.file, alias: h.primary_alias, index: h.index, dry_run });
    void onRequestDiff(`删除 ${isConcrete(h) ? h.primary_alias : h.header}`, () => send(true), () => send(false));
  };

  const requestMove = (h: HostEntry) => {
    const to = moveTarget(h, targets);
    if (!to) return;
    const send = (dry_run: boolean) =>
      api.moveSSHHost({
        from_file: h.file,
        to_file: to.path,
        alias: h.primary_alias,
        index: h.index,
        group: h.group,
        dry_run,
      });
    void onRequestDiff(`把 ${h.primary_alias} 移到 ${to.displayPath}`, () => send(true), () => send(false));
  };

  const fixOrphan = (kind: SSHOverview['orphan_files'][number]['kind']) => {
    const run = kind === 'legacy_local' ? api.migrateLegacyLocal : api.enableOrbStack;
    void onRequestDiff(
      kind === 'legacy_local' ? '把 ~/.ssh/local 并入 ~/.ssh/config.local' : '接入 OrbStack 的主机',
      () => run(ssh.default_local_file, true),
      () => run(ssh.default_local_file, false),
    );
  };

  const copyCommand = async (h: HostEntry) => {
    const command = `ssh ${h.primary_alias}`;
    try {
      await navigator.clipboard.writeText(command);
      onNotify('ok', `已复制 ${command}`);
    } catch {
      onNotify('error', '浏览器不允许写入剪贴板');
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-xl font-semibold text-slate-100">SSH 主机</h1>
          <p className="mt-1 text-sm text-slate-400">
            同名的主机，以前面的文件为准：
            {ssh.includes.map((inc, i) => (
              <span key={inc.path} title={inc.exists ? inc.path : '还没有这个文件，第一次保存时会自动创建'}>
                {i > 0 && ' → '}
                <code className="text-slate-300">{layerPath(ssh, inc.path)}</code>
              </span>
            ))}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setForm(newHostForm(ssh.default_local_file))}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-sky-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-sky-500"
        >
          <Plus className="h-4 w-4" />
          新增主机
        </button>
      </div>

      {ssh.orphan_files.map((o) => (
        <OrphanNotice key={o.path} orphan={o} onFix={() => fixOrphan(o.kind)} />
      ))}

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-56 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-500" />
          <input
            type="search"
            aria-label="搜索主机"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索名字、地址、用户、分组或跳板"
            className="w-full rounded-lg border border-slate-700 bg-slate-950/90 py-2 pr-3 pl-9 text-xs text-slate-100 outline-none focus:border-sky-500/80 focus:ring-2 focus:ring-sky-500/20"
          />
        </div>
        <SmallButton
          className="py-2!"
          disabled={testable.length === 0 || checks.probing.size > 0}
          onClick={() => void checks.probe(testable)}
        >
          <Wifi className="h-3.5 w-3.5" />
          {checks.probing.size > 0
            ? `测试中，还剩 ${checks.probing.size} 台`
            : query || layer !== 'all'
              ? `测试这 ${testable.length} 台`
              : '全部测试'}
        </SmallButton>
        <SmallButton className="py-2!" disabled={checks.scanning} onClick={() => void checks.runScan()}>
          <Fingerprint className="h-3.5 w-3.5" />
          {checks.scanning ? '检查中…' : '检查指纹'}
        </SmallButton>
      </div>

      <div role="radiogroup" aria-label="显示哪些主机" className="flex flex-wrap gap-1.5">
        {FILTERS.map((f) => (
          <button
            key={f.id}
            type="button"
            role="radio"
            aria-checked={layer === f.id}
            onClick={() => setLayer(f.id)}
            className={`rounded-full border px-3 py-1 text-xs ${
              layer === f.id
                ? 'border-sky-500/60 bg-sky-500/15 text-sky-200'
                : 'border-slate-800 text-slate-300 hover:border-slate-700 hover:text-slate-100'
            }`}
          >
            {f.label} {count(f.id)}
          </button>
        ))}
      </div>

      <FingerprintPanel checks={checks} showPath={(path) => layerPath(ssh, path)} />

      {visible.length > 0 ? (
        <HostList
          hosts={visible}
          targets={targets}
          checks={checks}
          onProbe={(h) => void checks.probe([h.primary_alias])}
          onCopyCommand={(h) => void copyCommand(h)}
          onEdit={(h) => setForm(editHostForm(h))}
          onCopy={(h) => setForm(copyHostForm(h, ssh.default_local_file))}
          onMove={requestMove}
          onDelete={requestDelete}
        />
      ) : (
        <p className="rounded-xl border border-dashed border-slate-700 px-4 py-8 text-center text-xs text-slate-400">
          {ssh.hosts.length === 0 ? '还没有主机，点右上角「新增主机」加一台' : '没有符合条件的主机'}
        </p>
      )}

      <ManualFingerprintClean onClean={checks.cleanManually} />

      {form && (
        <HostFormModal
          ssh={ssh}
          targets={targets}
          initial={form}
          onCancel={() => setForm(null)}
          onPreview={previewForm}
        />
      )}
    </div>
  );
};
