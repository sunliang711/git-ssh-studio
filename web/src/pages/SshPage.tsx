import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  CheckCircle2,
  Eye,
  Plus,
  RefreshCw,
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
  KnownHostConflict,
  KnownHostScanResult,
  SSHOverview,
  SSHProbeResult,
  SSHResolveResult,
} from '../types/api';
import { ComboInput, type ComboOption } from '../components/ComboInput';
import { Select } from '../components/Select';
import { PageSkeleton } from '../components/PageSkeleton';
import { Modal } from '../components/Modal';
import { StatusBadge } from '../components/StatusBadge';

function isConcreteJumpAlias(alias: string): boolean {
  return Boolean(alias) && !/[*?!]/.test(alias);
}

function extractJumpHopHost(rawHop: string): string {
  const withoutUser = rawHop.includes('@') ? rawHop.slice(rawHop.indexOf('@') + 1) : rawHop;
  if (withoutUser.startsWith('[')) {
    const end = withoutUser.indexOf(']');
    return end > 1 ? withoutUser.slice(1, end) : withoutUser;
  }
  const colon = withoutUser.indexOf(':');
  if (colon > 0 && !withoutUser.slice(colon + 1).includes(':')) {
    return withoutUser.slice(0, colon);
  }
  return withoutUser;
}

function buildProxyJumpOptions(hosts: HostEntry[], selfAliases: Set<string>): ComboOption[] {
  const seen = new Set<string>();
  const options: ComboOption[] = [];

  for (const h of hosts) {
    if (h.kind !== 'host' || !isConcreteJumpAlias(h.primary_alias)) continue;
    if (seen.has(h.primary_alias)) continue;
    if (selfAliases.has(h.primary_alias) || h.aliases.some((a) => selfAliases.has(a))) continue;
    seen.add(h.primary_alias);

    const layerLabel = h.layer === 'shared' ? '共享' : '本机';
    const target = `${h.user ? `${h.user}@` : ''}${h.host_name || '(继承 HostName)'}${
      h.port && h.port !== '22' ? `:${h.port}` : ''
    }`;
    const extraAliases = h.aliases.length > 1 ? ` · 别名 ${h.aliases.slice(1).join(', ')}` : '';
    options.push({
      value: h.primary_alias,
      description: `${layerLabel} · ${target}${extraAliases}`,
    });
  }

  options.push({
    value: 'none',
    description: '禁用跳板（覆盖上层默认 ProxyJump）',
  });

  return options;
}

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
  const [conflicts, setConflicts] = useState<KnownHostConflict[]>([]);
  const [scanningConflicts, setScanningConflicts] = useState(false);
  const [scanSummary, setScanSummary] = useState<KnownHostScanResult | null>(null);
  const [cleaningKey, setCleaningKey] = useState<string | null>(null);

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

  const proxyJumpMeta = useMemo(() => {
    if (!ssh || !editing) {
      return { options: [] as ComboOption[], localOnlyHops: [] as string[], selfJumpHops: [] as string[] };
    }

    const selfAliases = new Set<string>(
      editing.aliases
        .trim()
        .split(/\s+/)
        .filter(Boolean),
    );
    if (editing.originalAlias) {
      selfAliases.add(editing.originalAlias);
    }

    const options = buildProxyJumpOptions(ssh.hosts, selfAliases);
    const targetLayer = writableTargets.find((t) => t.path === editing.targetFile)?.layer;

    const sharedAliases = new Set<string>();
    const localAliases = new Set<string>();
    for (const h of ssh.hosts) {
      if (h.kind !== 'host') continue;
      for (const alias of h.aliases) {
        if (!isConcreteJumpAlias(alias)) continue;
        if (h.layer === 'shared') {
          sharedAliases.add(alias);
        } else {
          localAliases.add(alias);
        }
      }
    }

    const localOnlyHops: string[] = [];
    const selfJumpHops: string[] = [];
    const hops = editing.proxyJump
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    for (const hop of hops) {
      if (hop.toLowerCase() === 'none') continue;
      const hopHost = extractJumpHopHost(hop);
      if (!hopHost) continue;
      if (selfAliases.has(hopHost) && !selfJumpHops.includes(hopHost)) {
        selfJumpHops.push(hopHost);
      }
      if (
        targetLayer === 'shared' &&
        localAliases.has(hopHost) &&
        !sharedAliases.has(hopHost) &&
        !localOnlyHops.includes(hopHost)
      ) {
        localOnlyHops.push(hopHost);
      }
    }

    return { options, localOnlyHops, selfJumpHops };
  }, [ssh, editing, writableTargets]);

  if (!ssh) {
    return <PageSkeleton label="正在加载 SSH 分层配置..." />;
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

  const conflictKey = (c: Pick<KnownHostConflict, 'target' | 'known_host_file'>) =>
    `${c.target}::${c.known_host_file || 'default'}`;

  const splitTargetHostPort = (target: string, fallbackAddr?: string): { host: string; port: string } => {
    const raw = (target || fallbackAddr || '').trim();
    if (raw.startsWith('[')) {
      const idx = raw.lastIndexOf(']:');
      if (idx > 1) {
        return { host: raw.slice(1, idx), port: raw.slice(idx + 2) || '22' };
      }
    }
    const lastColon = raw.lastIndexOf(':');
    if (lastColon > 0 && !raw.slice(0, lastColon).includes(':')) {
      return { host: raw.slice(0, lastColon), port: raw.slice(lastColon + 1) || '22' };
    }
    return { host: raw, port: '22' };
  };

  const probeToConflict = (alias: string, res: SSHProbeResult): KnownHostConflict => {
    const { host, port } = splitTargetHostPort(res.known_host_target || '', res.resolved_to);
    const target = port && port !== '22' ? `[${host}]:${port}` : host;
    const knownHostFile = res.known_host_file || '~/.ssh/known_hosts';
    const detailParts = [
      res.offending_key_type ? `${res.offending_key_type} 指纹与本地记录不一致` : '主机指纹与本地记录不一致',
    ];
    if (res.known_host_line) {
      detailParts.push(`位于 ${knownHostFile}:${res.known_host_line}`);
    } else if (res.known_host_file) {
      detailParts.push(`位于 ${knownHostFile}`);
    }
    if (res.remote_fingerprint) {
      detailParts.push(`远端指纹 ${res.remote_fingerprint}`);
    }
    return {
      target: res.known_host_target || target,
      host,
      port,
      aliases: [alias],
      known_host_file: knownHostFile,
      display_file: knownHostFile,
      line: res.known_host_line,
      key_type: res.offending_key_type,
      remote_fingerprint: res.remote_fingerprint,
      detail: detailParts.join(' · '),
    };
  };

  const handleProbe = async (alias: string) => {
    setProbingAlias(alias);
    try {
      const res = await api.probeSSH(alias);
      setProbeMap((prev) => ({ ...prev, [alias]: res }));
      if (res.known_host_conflict) {
        const item = probeToConflict(alias, res);
        setConflicts((prev) => {
          const key = conflictKey(item);
          const idx = prev.findIndex((c) => conflictKey(c) === key);
          if (idx >= 0) {
            const existing = prev[idx];
            const aliases = existing.aliases.includes(alias)
              ? existing.aliases
              : [...existing.aliases, alias];
            const next = [...prev];
            next[idx] = { ...item, aliases };
            return next;
          }
          return [...prev, item];
        });
      } else if (res.tcp_reachable && (res.ssh_auth_ok || res.known_host_ok)) {
        setConflicts((prev) => prev.filter((c) => !c.aliases.includes(alias)));
      }
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setProbingAlias(null);
    }
  };

  const handleScanConflicts = async () => {
    setScanningConflicts(true);
    try {
      const res = await api.scanKnownHostConflicts();
      setScanSummary(res);
      setConflicts(res.conflicts || []);
      if ((res.conflicts || []).length > 0) {
        onNotify('ok', `扫描完成，发现 ${res.conflicts.length} 条 known_hosts 冲突记录`);
      } else {
        onNotify('ok', `扫描完成（共检查 ${res.checked_targets} 个目标），未发现 known_hosts 冲突`);
      }
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setScanningConflicts(false);
    }
  };

  const clearProbeConflicts = (aliases: string[]) => {
    if (aliases.length === 0) return;
    setProbeMap((prev) => {
      const next = { ...prev };
      let changed = false;
      for (const alias of aliases) {
        if (next[alias]?.known_host_conflict) {
          delete next[alias];
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  };

  const handleCleanConflictItem = async (item: KnownHostConflict, reProbe = false) => {
    const key = conflictKey(item);
    setCleaningKey(key);
    try {
      await api.cleanKnownHost(item.host, item.port, item.known_host_file);
      setConflicts((prev) => prev.filter((c) => conflictKey(c) !== key));
      clearProbeConflicts(item.aliases);
      onNotify('ok', `已清理 ${item.target} 的 known_hosts 记录`);
      if (reProbe && item.aliases.length > 0) {
        await handleProbe(item.aliases[0]);
      }
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setCleaningKey(null);
    }
  };

  const handleCleanAllConflicts = async () => {
    if (conflicts.length === 0) return;
    setCleaningKey('__all__');
    try {
      const snapshot = [...conflicts];
      const succeededKeys = new Set<string>();
      const failedMsgs: string[] = [];
      for (const item of snapshot) {
        try {
          await api.cleanKnownHost(item.host, item.port, item.known_host_file);
          succeededKeys.add(conflictKey(item));
          clearProbeConflicts(item.aliases);
        } catch (err) {
          failedMsgs.push(`${item.target}: ${(err as Error)?.message || '清理失败'}`);
        }
      }
      if (succeededKeys.size > 0) {
        setConflicts((prev) => prev.filter((c) => !succeededKeys.has(conflictKey(c))));
      }
      if (failedMsgs.length > 0) {
        onNotify('error', `部分清理失败：${failedMsgs.join('；')}`);
      } else {
        onNotify('ok', `已清理全部 ${succeededKeys.size} 条冲突记录`);
      }
    } finally {
      setCleaningKey(null);
    }
  };

  const handleCleanKnownHost = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!khHost.trim()) return;
    const host = khHost.trim();
    const port = khPort.trim();
    try {
      await api.cleanKnownHost(host, port);
      const target = port && port !== '22' ? `[${host}]:${port}` : host;
      setConflicts((prev) => prev.filter((c) => c.target !== target && c.host !== host));
      onNotify('ok', `已清理 ${host} 的 known_hosts 记录`);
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
                      className={`flex flex-wrap items-center gap-2 text-xs ${
                        probe.ssh_auth_ok
                          ? 'text-emerald-300'
                          : probe.tcp_reachable
                            ? 'text-amber-300'
                            : 'text-rose-300'
                      }`}
                    >
                      <span>
                        探测 ({probe.resolved_to}, {probe.tcp_millis}ms)：{probe.message}
                      </span>
                      {probe.known_host_conflict && (
                        <button
                          type="button"
                          onClick={() =>
                            void handleCleanConflictItem(probeToConflict(h.primary_alias, probe), true)
                          }
                          className="rounded border border-amber-400/40 bg-amber-500/15 px-2 py-0.5 text-[11px] text-amber-200 hover:bg-amber-500/25"
                        >
                          清理冲突并重测
                        </button>
                      )}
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
      <section className="space-y-3 rounded-xl border border-slate-800 bg-slate-900/60 p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-100">清理冲突的 known_hosts 记录</h3>
            <p className="mt-0.5 text-xs text-slate-400">
              并发探测已配置主机的远端公钥，自动比对本地 <code className="text-slate-300">known_hosts</code> 指纹并汇总单机「测通」发现的冲突
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {conflicts.length > 1 && (
              <button
                type="button"
                disabled={cleaningKey !== null}
                onClick={() => void handleCleanAllConflicts()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/15 px-3 py-1.5 text-xs font-medium text-rose-200 hover:bg-rose-500/25 disabled:opacity-50"
              >
                <Trash2 className="h-3.5 w-3.5" />
                {cleaningKey === '__all__' ? '正在清理...' : `一键清理全部 (${conflicts.length})`}
              </button>
            )}
            <button
              type="button"
              disabled={scanningConflicts}
              onClick={() => void handleScanConflicts()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-60"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${scanningConflicts ? 'animate-spin' : ''}`} />
              {scanningConflicts ? '正在扫描...' : '扫描冲突记录'}
            </button>
          </div>
        </div>

        {scanSummary && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2 text-xs text-slate-400">
            <div>
              已扫描 <span className="font-mono text-slate-200">{scanSummary.scanned_hosts}</span> 个配置主机（检查{' '}
              <span className="font-mono text-slate-200">{scanSummary.checked_targets}</span> 个目标，耗时{' '}
              <span className="font-mono text-slate-200">{scanSummary.duration_ms}ms</span>）
              {scanSummary.unreachable > 0 && (
                <span
                  className="ml-2 text-slate-500"
                  title={(scanSummary.unreachable_aliases || []).join(', ')}
                >
                  · {scanSummary.unreachable} 个不可达
                  {scanSummary.unreachable_aliases && scanSummary.unreachable_aliases.length > 0
                    ? ` (${scanSummary.unreachable_aliases.slice(0, 4).join(', ')}${scanSummary.unreachable_aliases.length > 4 ? '…' : ''})`
                    : ''}
                </span>
              )}
            </div>
            <StatusBadge tone={conflicts.length > 0 ? 'warn' : 'ok'}>
              {conflicts.length > 0 ? `发现 ${conflicts.length} 条冲突` : '无冲突'}
            </StatusBadge>
          </div>
        )}

        {conflicts.length > 0 ? (
          <div className="divide-y divide-amber-500/20 overflow-hidden rounded-lg border border-amber-500/30 bg-amber-500/5">
            {conflicts.map((c) => {
              const key = conflictKey(c);
              const busy = cleaningKey === key || cleaningKey === '__all__';
              return (
                <div
                  key={key}
                  className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-300" />
                      <span className="font-mono text-xs font-semibold text-amber-100">{c.target}</span>
                      {c.key_type && <StatusBadge tone="warn">{c.key_type}</StatusBadge>}
                      {c.aliases.length > 0 && (
                        <span className="text-[11px] text-slate-300">
                          关联主机：<code className="font-mono text-cyan-300">{c.aliases.join(', ')}</code>
                        </span>
                      )}
                    </div>
                    <div className="truncate font-mono text-[11px] text-slate-400" title={c.detail}>
                      {c.detail}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {c.aliases.length > 0 && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleCleanConflictItem(c, true)}
                        className="rounded-lg border border-amber-400/40 bg-amber-500/15 px-2.5 py-1 text-xs text-amber-200 hover:bg-amber-500/25 disabled:opacity-50"
                      >
                        {busy ? '清理中...' : '清理并重测'}
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleCleanConflictItem(c, false)}
                      className="rounded-lg border border-rose-500/40 bg-rose-500/15 px-2.5 py-1 text-xs text-rose-200 hover:bg-rose-500/25 disabled:opacity-50"
                    >
                      {busy ? '清理中...' : '清理'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          scanSummary && (
            <div className="flex items-center gap-2 rounded-lg border border-emerald-500/20 bg-emerald-500/5 px-3.5 py-2 text-xs text-emerald-300">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              所有可连通的已配置主机均未发现 known_hosts 指纹冲突。
            </div>
          )
        )}

        <form onSubmit={handleCleanKnownHost} className="flex flex-wrap items-center gap-2 pt-1">
          <input
            value={khHost}
            onChange={(e) => setKhHost(e.target.value)}
            placeholder="手动清理：主机 IP 或域名（例如 10.1.1.164）"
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
        <Modal>
          <form
            onSubmit={handleSaveHost}
            className="w-full max-w-xl space-y-4 rounded-xl border border-slate-700 bg-slate-900 p-5 shadow-2xl"
          >
            <h3 className="text-base font-semibold text-slate-100">
              {editing.originalAlias ? `编辑主机 ${editing.originalAlias}` : '新增 SSH 主机'}
            </h3>
            <div>
              <label className="text-xs text-slate-400">写入层级文件（决定是否同步）</label>
              <Select
                className="mt-1"
                mono
                value={editing.targetFile}
                onChange={(val) => setEditing({ ...editing, targetFile: val })}
                options={writableTargets.map((t) => ({ value: t.path, label: t.label }))}
              />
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
                <Select
                  className="mt-1"
                  mono
                  value={editing.forwardAgent}
                  onChange={(val) => setEditing({ ...editing, forwardAgent: val })}
                  options={[
                    { value: '', label: '继承默认' },
                    { value: 'yes', label: 'yes' },
                    { value: 'no', label: 'no' },
                  ]}
                />
              </div>
              <div>
                <label className="text-xs text-slate-400">ProxyJump</label>
                <ComboInput
                  className="mt-1"
                  value={editing.proxyJump}
                  onChange={(val) => setEditing({ ...editing, proxyJump: val })}
                  options={proxyJumpMeta.options}
                  placeholder="选择节点或手动输入"
                  toggleTitle="展开可用跳板节点"
                  showAllOnExactMatch
                  minDropdownWidth={300}
                />
              </div>
            </div>
            {(proxyJumpMeta.selfJumpHops.length > 0 || proxyJumpMeta.localOnlyHops.length > 0) && (
              <div className="space-y-1 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200">
                {proxyJumpMeta.selfJumpHops.length > 0 && (
                  <p>
                    ProxyJump 引用了当前主机自身（{proxyJumpMeta.selfJumpHops.join(', ')}），可能导致连接死循环。
                  </p>
                )}
                {proxyJumpMeta.localOnlyHops.length > 0 && (
                  <p>
                    所选跳板 {proxyJumpMeta.localOnlyHops.join(', ')} 仅在本机配置中定义，当前主机写入共享层后，同步到其他机器可能不可用。
                  </p>
                )}
              </div>
            )}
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
        </Modal>
      )}

      {/* ssh -G detail modal */}
      {resolved && (
        <Modal dismissible onClose={() => setResolved(null)}>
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
        </Modal>
      )}
    </div>
  );
};
