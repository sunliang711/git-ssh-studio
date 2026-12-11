import React, { useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  Eye,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Wifi,
} from 'lucide-react';
import { api } from '../api/client';
import type {
  EditPreviewResponse,
  HostEntry,
  HostOption,
  SSHOverview,
  SSHProbeResult,
  SSHResolveResult,
} from '../types/api';
import { StatusBadge } from '../components/StatusBadge';

interface SshPageProps {
  ssh: SSHOverview | null;
  onRequestDiff: (
    title: string,
    buildPreview: () => Promise<EditPreviewResponse>,
    applyCommit: () => Promise<EditPreviewResponse>,
  ) => void;
  onNotify: (tone: 'ok' | 'error', text: string) => void;
}

export const SshPage: React.FC<SshPageProps> = ({ ssh, onRequestDiff, onNotify }) => {
  const [query, setQuery] = useState('');
  const [layerFilter, setLayerFilter] = useState<'all' | 'local' | 'shared'>('all');
  const [resolved, setResolved] = useState<SSHResolveResult | null>(null);
  const [probeMap, setProbeMap] = useState<Record<string, SSHProbeResult>>({});
  const [probingAlias, setProbingAlias] = useState<string | null>(null);

  const [editing, setEditing] = useState<{
    originalAlias?: string;
    originalFile?: string;
    targetFile: string;
    aliases: string;
    group: string;
    hostName: string;
    user: string;
    port: string;
    forwardAgent: string;
    identityFile: string;
    proxyJump: string;
    extraOptions: HostOption[];
  } | null>(null);

  const [khHost, setKhHost] = useState('');
  const [khPort, setKhPort] = useState('');

  const writableTargets = useMemo(() => {
    if (!ssh) return [];
    const seen = new Set<string>();
    const list: { path: string; label: string; layer: 'local' | 'shared' }[] = [];
    const push = (p: string, label: string, layer: 'local' | 'shared') => {
      if (!p || seen.has(p)) return;
      seen.add(p);
      list.push({ path: p, label, layer });
    };
    push(ssh.default_local_file, '~/.ssh/config.local (本机默认)', 'local');
    for (const inc of ssh.includes) {
      push(inc.path, `${inc.raw_path} (${inc.label})`, inc.layer);
    }
    return list;
  }, [ssh]);

  const sharedTarget = useMemo(
    () => writableTargets.find((t) => t.layer === 'shared')?.path || '',
    [writableTargets],
  );

  const filteredHosts = useMemo(() => {
    if (!ssh) return [];
    const q = query.trim().toLowerCase();
    return ssh.hosts.filter((h) => {
      if (layerFilter !== 'all' && h.layer !== layerFilter) return false;
      if (!q) return true;
      return (
        h.header.toLowerCase().includes(q) ||
        (h.host_name || '').toLowerCase().includes(q) ||
        (h.user || '').toLowerCase().includes(q) ||
        (h.group || '').toLowerCase().includes(q)
      );
    });
  }, [ssh, query, layerFilter]);

  if (!ssh) {
    return <div className="text-sm text-slate-400">正在加载 SSH 分层配置...</div>;
  }

  const openNewModal = () => {
    setEditing({
      targetFile: ssh.default_local_file,
      aliases: '',
      group: '',
      hostName: '',
      user: 'root',
      port: '22',
      forwardAgent: '',
      identityFile: '',
      proxyJump: '',
      extraOptions: [],
    });
  };

  const openEditModal = (h: HostEntry) => {
    const knownKeys = new Set([
      'hostname',
      'user',
      'port',
      'forwardagent',
      'identityfile',
      'proxyjump',
    ]);
    const extra = h.options.filter((o) => !knownKeys.has(o.key.toLowerCase()));
    setEditing({
      originalAlias: h.primary_alias,
      originalFile: h.file,
      targetFile: h.file,
      aliases: h.aliases.join(' '),
      group: h.group || '',
      hostName: h.host_name || '',
      user: h.user || '',
      port: h.port || '',
      forwardAgent: h.forward_agent || '',
      identityFile: h.identity_file || '',
      proxyJump: h.proxy_jump || '',
      extraOptions: extra,
    });
  };

  const handleSaveHost = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    const aliases = editing.aliases.trim().split(/\s+/).filter(Boolean);
    const options: HostOption[] = [];
    if (editing.hostName.trim()) options.push({ key: 'HostName', value: editing.hostName.trim() });
    if (editing.user.trim()) options.push({ key: 'User', value: editing.user.trim() });
    if (editing.port.trim()) options.push({ key: 'Port', value: editing.port.trim() });
    if (editing.forwardAgent.trim())
      options.push({ key: 'ForwardAgent', value: editing.forwardAgent.trim() });
    if (editing.identityFile.trim())
      options.push({ key: 'IdentityFile', value: editing.identityFile.trim() });
    if (editing.proxyJump.trim())
      options.push({ key: 'ProxyJump', value: editing.proxyJump.trim() });
    options.push(...editing.extraOptions);

    const payload = {
      original_alias: editing.originalAlias,
      original_file: editing.originalFile,
      target_file: editing.targetFile,
      aliases,
      group: editing.group.trim() || undefined,
      options,
    };
    setEditing(null);
    onRequestDiff(
      `保存 SSH 主机 ${aliases[0]}`,
      () => api.upsertSSHHost({ ...payload, dry_run: true }),
      () => api.upsertSSHHost({ ...payload, dry_run: false }),
    );
  };

  const handleResolve = async (alias: string) => {
    try {
      const res = await api.resolveSSH(alias);
      setResolved(res);
    } catch (err) {
      onNotify('error', (err as Error).message);
    }
  };

  const handleProbe = async (alias: string) => {
    setProbingAlias(alias);
    try {
      const res = await api.probeSSH(alias);
      setProbeMap((prev) => ({ ...prev, [alias]: res }));
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setProbingAlias(null);
    }
  };

  const handleCleanKnownHost = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!khHost.trim()) return;
    try {
      await api.cleanKnownHost(khHost.trim(), khPort.trim());
      onNotify('ok', `已清理 ${khHost.trim()} 的 known_hosts 记录`);
      setKhHost('');
      setKhPort('');
    } catch (err) {
      onNotify('error', (err as Error).message);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-100">SSH 分层主机管理</h1>
          <p className="mt-1 text-sm text-slate-400">
            遵循 <code className="text-slate-300">~/.ssh/config</code> 三层 Include 优先级，本机私有默认保存至{' '}
            <code className="text-cyan-300">~/.ssh/config.local</code>
          </p>
        </div>
        <button
          type="button"
          onClick={openNewModal}
          className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-sky-500"
        >
          <Plus className="h-4 w-4" />
          新增主机
        </button>
      </div>

      {/* Include chain visualization */}
      <div className="grid gap-2.5 sm:grid-cols-3">
        {ssh.includes.map((inc) => (
          <div
            key={inc.path}
            className="rounded-xl border border-slate-800 bg-slate-900/60 p-3.5 text-xs"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-slate-300">#{inc.order}</span>
              <StatusBadge tone={inc.layer === 'shared' ? 'shared' : 'local'}>
                {inc.label}
              </StatusBadge>
            </div>
            <div className="mt-2 truncate font-mono text-[11px] text-slate-200" title={inc.path}>
              {inc.raw_path}
            </div>
            <div className="mt-1 text-[11px] text-slate-500">
              {inc.exists ? '文件已存在' : '尚未创建（首次写入时自动生成）'}
            </div>
          </div>
        ))}
      </div>

      {/* Orphan file reminders */}
      {ssh.orphan_files.length > 0 && (
        <div className="space-y-2.5">
          {ssh.orphan_files.map((o) => (
            <div
              key={o.path}
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4"
            >
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-sm font-medium text-amber-200">
                  <Sparkles className="h-4 w-4" />
                  {o.summary}
                </div>
                <pre className="max-h-24 overflow-auto rounded bg-slate-950/70 p-2 font-mono text-[11px] text-slate-300">
                  {o.preview}
                </pre>
              </div>
              <button
                type="button"
                onClick={() => {
                  if (o.kind === 'legacy_local') {
                    onRequestDiff(
                      '迁移 ~/.ssh/local 到 ~/.ssh/config.local',
                      () => api.migrateLegacyLocal(ssh.default_local_file, true),
                      () => api.migrateLegacyLocal(ssh.default_local_file, false),
                    );
                  } else {
                    onRequestDiff(
                      '在 ~/.ssh/config.local 引入 OrbStack SSH 配置',
                      () => api.enableOrbStack(ssh.default_local_file, true),
                      () => api.enableOrbStack(ssh.default_local_file, false),
                    );
                  }
                }}
                className="rounded-lg bg-amber-500/20 px-3.5 py-2 text-xs font-medium text-amber-200 ring-1 ring-amber-400/40 hover:bg-amber-500/30"
              >
                {o.kind === 'legacy_local' ? '一键迁入 config.local' : '一键接入 config.local'}
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Filter bar */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative min-w-64 flex-1">
          <Search className="absolute top-2.5 left-3 h-4 w-4 text-slate-500" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索主机别名、IP、域名、用户名或分组..."
            className="w-full rounded-lg border border-slate-700 bg-slate-900 py-2 pr-3 pl-9 text-xs text-slate-100"
          />
        </div>
        <div className="flex rounded-lg border border-slate-800 bg-slate-900 p-1 text-xs">
          {(['all', 'local', 'shared'] as const).map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => setLayerFilter(f)}
              className={`rounded-md px-3 py-1 transition ${
                layerFilter === f ? 'bg-sky-600 text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {f === 'all' ? '全部' : f === 'local' ? '仅本机' : '仅共享'}
            </button>
          ))}
        </div>
      </div>

      {/* Host list */}
      <div className="divide-y divide-slate-800 overflow-hidden rounded-xl border border-slate-800 bg-slate-900/60">
        {filteredHosts.map((h, idx) => {
          const probe = probeMap[h.primary_alias];
          const canMoveToShared = h.layer === 'local' && sharedTarget && h.primary_alias !== '*';
          const canMoveToLocal = h.layer === 'shared' && h.primary_alias !== '*';
          return (
            <div key={`${h.file}-${h.header}-${idx}`} className="p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-sm font-semibold text-slate-100">
                      {h.primary_alias || h.header}
                    </span>
                    <StatusBadge tone={h.layer === 'shared' ? 'shared' : 'local'}>
                      {h.layer === 'shared' ? '共享 · shared.conf' : `本机 · ${h.display_file}`}
                    </StatusBadge>
                    {h.group && <StatusBadge tone="info">{h.group}</StatusBadge>}
                    {h.overridden_by && (
                      <StatusBadge tone="warn">已被 {h.overridden_by} 覆盖</StatusBadge>
                    )}
                  </div>
                  <div className="font-mono text-xs text-slate-400">
                    {h.user ? `${h.user}@` : ''}
                    {h.host_name || '(通配/继承)'}
                    {h.port ? `:${h.port}` : ''}
                    {h.forward_agent ? ` · ForwardAgent=${h.forward_agent}` : ''}
                    {h.proxy_jump ? ` · Jump=${h.proxy_jump}` : ''}
                  </div>
                  {probe && (
                    <div
                      className={`text-xs ${
                        probe.ssh_auth_ok
                          ? 'text-emerald-300'
                          : probe.tcp_reachable
                            ? 'text-amber-300'
                            : 'text-rose-300'
                      }`}
                    >
                      探测 ({probe.resolved_to}, {probe.tcp_millis}ms)：{probe.message}
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {h.primary_alias !== '*' && (
                    <>
                      <button
                        type="button"
                        onClick={() => handleResolve(h.primary_alias)}
                        className="inline-flex items-center gap-1 rounded border border-slate-700 px-2.5 py-1 text-xs text-slate-300 hover:bg-slate-800"
                      >
                        <Eye className="h-3 w-3" />
                        ssh -G
                      </button>
                      <button
                        type="button"
                        disabled={probingAlias === h.primary_alias}
                        onClick={() => handleProbe(h.primary_alias)}
                        className="inline-flex items-center gap-1 rounded border border-slate-700 px-2.5 py-1 text-xs text-slate-300 hover:bg-slate-800"
                      >
                        <Wifi className="h-3 w-3" />
                        {probingAlias === h.primary_alias ? '探测中...' : '测通'}
                      </button>
                    </>
                  )}
                  {(canMoveToShared || canMoveToLocal) && (
                    <button
                      type="button"
                      onClick={() => {
                        const dest = canMoveToShared ? sharedTarget : ssh.default_local_file;
                        onRequestDiff(
                          `迁移主机 ${h.primary_alias} 到 ${canMoveToShared ? '共享层' : '本机层'}`,
                          () =>
                            api.moveSSHHost({
                              from_file: h.file,
                              to_file: dest,
                              alias: h.primary_alias,
                              group: h.group,
                              dry_run: true,
                            }),
                          () =>
                            api.moveSSHHost({
                              from_file: h.file,
                              to_file: dest,
                              alias: h.primary_alias,
                              group: h.group,
                              dry_run: false,
                            }),
                        );
                      }}
                      className="inline-flex items-center gap-1 rounded border border-slate-700 px-2.5 py-1 text-xs text-slate-300 hover:bg-slate-800"
                    >
                      <ArrowLeftRight className="h-3 w-3" />
                      {canMoveToShared ? '移至共享' : '移至本机'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => openEditModal(h)}
                    className="rounded border border-slate-700 px-2.5 py-1 text-xs text-slate-300 hover:bg-slate-800"
                  >
                    编辑
                  </button>
                  {h.primary_alias !== '*' && (
                    <button
                      type="button"
                      onClick={() =>
                        onRequestDiff(
                          `删除 SSH 主机 ${h.primary_alias}`,
                          () => api.deleteSSHHost({ file: h.file, alias: h.primary_alias, dry_run: true }),
                          () => api.deleteSSHHost({ file: h.file, alias: h.primary_alias, dry_run: false }),
                        )
                      }
                      className="rounded border border-rose-500/30 p-1.5 text-rose-300 hover:bg-rose-500/15"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* known_hosts cleaner */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
        <h3 className="text-sm font-semibold text-slate-100">清理冲突的 known_hosts 记录</h3>
        <form onSubmit={handleCleanKnownHost} className="mt-2.5 flex flex-wrap gap-2">
          <input
            value={khHost}
            onChange={(e) => setKhHost(e.target.value)}
            placeholder="主机 IP 或域名（例如 10.1.1.164）"
            className="min-w-56 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 font-mono text-xs text-slate-100"
          />
          <input
            value={khPort}
            onChange={(e) => setKhPort(e.target.value)}
            placeholder="端口（默认 22 可留空）"
            className="w-40 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 font-mono text-xs text-slate-100"
          />
          <button
            type="submit"
            className="rounded-lg border border-slate-700 bg-slate-800 px-3.5 py-1.5 text-xs text-slate-200 hover:bg-slate-700"
          >
            执行 ssh-keygen -R
          </button>
        </form>
      </section>

      {/* Edit/Create Host Modal */}
      {editing && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/70 p-4">
          <form
            onSubmit={handleSaveHost}
            className="w-full max-w-xl space-y-4 rounded-xl border border-slate-700 bg-slate-900 p-5 shadow-2xl"
          >
            <h3 className="text-base font-semibold text-slate-100">
              {editing.originalAlias ? `编辑主机 ${editing.originalAlias}` : '新增 SSH 主机'}
            </h3>
            <div>
              <label className="text-xs text-slate-400">写入层级文件（决定是否同步）</label>
              <select
                value={editing.targetFile}
                onChange={(e) => setEditing({ ...editing, targetFile: e.target.value })}
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100"
              >
                {writableTargets.map((t) => (
                  <option key={t.path} value={t.path}>
                    {t.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs text-slate-400">Host 别名</label>
                <input
                  required
                  value={editing.aliases}
                  onChange={(e) => setEditing({ ...editing, aliases: e.target.value })}
                  placeholder="例如 mybox"
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100"
                />
              </div>
              <div>
                <label className="text-xs text-slate-400">分组注释（如 home hosts / chief hosts）</label>
                <input
                  value={editing.group}
                  onChange={(e) => setEditing({ ...editing, group: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100"
                />
              </div>
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div className="col-span-2">
                <label className="text-xs text-slate-400">HostName（IP 或域名）</label>
                <input
                  value={editing.hostName}
                  onChange={(e) => setEditing({ ...editing, hostName: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100"
                />
              </div>
              <div>
                <label className="text-xs text-slate-400">Port</label>
                <input
                  value={editing.port}
                  onChange={(e) => setEditing({ ...editing, port: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100"
                />
              </div>
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="text-xs text-slate-400">User</label>
                <input
                  value={editing.user}
                  onChange={(e) => setEditing({ ...editing, user: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100"
                />
              </div>
              <div>
                <label className="text-xs text-slate-400">ForwardAgent</label>
                <select
                  value={editing.forwardAgent}
                  onChange={(e) => setEditing({ ...editing, forwardAgent: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100"
                >
                  <option value="">继承默认</option>
                  <option value="yes">yes</option>
                  <option value="no">no</option>
                </select>
              </div>
              <div>
                <label className="text-xs text-slate-400">ProxyJump</label>
                <input
                  value={editing.proxyJump}
                  onChange={(e) => setEditing({ ...editing, proxyJump: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100"
                />
              </div>
            </div>
            <div>
              <label className="text-xs text-slate-400">IdentityFile（可选）</label>
              <input
                value={editing.identityFile}
                onChange={(e) => setEditing({ ...editing, identityFile: e.target.value })}
                placeholder="例如 ~/.ssh/id_ed25519"
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="rounded-lg border border-slate-700 px-4 py-2 text-xs text-slate-300"
              >
                取消
              </button>
              <button
                type="submit"
                className="rounded-lg bg-sky-600 px-4 py-2 text-xs font-medium text-white hover:bg-sky-500"
              >
                预览 Diff
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ssh -G detail modal */}
      {resolved && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-lg space-y-3 rounded-xl border border-slate-700 bg-slate-900 p-5 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="font-mono text-base font-semibold text-slate-100">
                ssh -G {resolved.alias} 最终生效参数
              </h3>
              <button
                type="button"
                onClick={() => setResolved(null)}
                className="text-xs text-slate-400 hover:text-slate-100"
              >
                关闭
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2.5 rounded-lg border border-slate-800 bg-slate-950 p-3.5 font-mono text-xs">
              <div>hostname: {resolved.hostname}</div>
              <div>user: {resolved.user}</div>
              <div>port: {resolved.port}</div>
              <div>forwardagent: {resolved.forward_agent || 'no'}</div>
              <div>serveraliveinterval: {resolved.server_alive_interval}</div>
              <div>proxyjump: {resolved.proxy_jump || '-'}</div>
              <div className="col-span-2 truncate">
                identityagent: {resolved.identity_agent || '(系统默认)'}
              </div>
              <div className="col-span-2">
                identityfile: {resolved.identity_file.join(', ')}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
