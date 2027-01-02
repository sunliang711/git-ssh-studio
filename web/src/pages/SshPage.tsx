import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  Copy,
  FileCog,
  Fingerprint,
  MonitorCog,
  MoreHorizontal,
  Pencil,
  Play,
  Plus,
  Search,
  Server,
  Terminal,
  Trash2,
} from 'lucide-react';
import { api } from '../api/client';
import type { EditPreviewResponse, HostEntry, SSHOverview } from '../types/api';
import { copyText } from '../components/copyText';
import { HeaderActions } from '../components/HeaderActions';
import { PageSkeleton } from '../components/PageSkeleton';
import { FingerprintPanel } from '../components/ssh/FingerprintPanel';
import { FingerprintTrustModal } from '../components/ssh/FingerprintTrustModal';
import { HostDetails } from '../components/ssh/HostDetails';
import { HostEditor } from '../components/ssh/HostEditor';
import { copyHostForm, editHostForm, newHostForm, type HostForm } from '../components/ssh/hostForm';
import {
  findHost,
  hostAddress,
  hostKey,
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
import { probeKind, probeStatus, useHostChecks } from '../components/ssh/useHostChecks';
import {
  Card,
  CopyField,
  CountBadge,
  IconBox,
  LiveDot,
  PillTabs,
  PrimaryButton,
  SecondaryButton,
  SurfaceButton,
} from '../components/ui/primitives';
import { useSessionState } from '../components/useSessionState';

interface SshPageProps {
  ssh: SSHOverview | null;
  selectedGroup: string;
  onSelectGroup: (group: string) => void;
  initialQuery?: string;
  onRequestDiff: (
    title: string,
    buildPreview: () => Promise<EditPreviewResponse>,
    applyCommit: () => Promise<EditPreviewResponse>,
  ) => Promise<void>;
  onNotify: (tone: 'ok' | 'error', text: string) => void;
  /** 从主机状态页过来时要编辑的主机。 */
  editing: string;
  onEdited: () => void;
  onShowStatus: (alias: string) => void;
}

export const SshPage: React.FC<SshPageProps> = ({ ssh, ...props }) =>
  ssh ? <SshHosts ssh={ssh} {...props} /> : <PageSkeleton label="正在加载 SSH 主机..." rows={6} />;

const SshHosts: React.FC<SshPageProps & { ssh: SSHOverview }> = ({
  ssh,
  selectedGroup,
  onSelectGroup,
  onRequestDiff,
  onNotify,
  editing,
  onEdited,
  onShowStatus,
}) => {
  const [query, setQuery] = useSessionState('ssh.query', '', { persist: true });
  const [layer, setLayer] = useSessionState<LayerFilter>('ssh.layer', 'all', { persist: true });
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [menuKey, setMenuKey] = useState<string | null>(null);
  const [showCleanModal, setShowCleanModal] = useState(false);
  const [trustAlias, setTrustAlias] = useState<string | null>(null);
  const [form, setForm] = useState<HostForm | null>(null);
  const checks = useHostChecks(onNotify);

  useEffect(() => {
    if (!editing) return;
    const host = findHost(ssh.hosts, editing);
    if (host && !host.read_only) setForm(editHostForm(host));
    else onNotify('error', host ? `${editing} 由其他程序管理，不能在这里修改` : `没有找到主机 ${editing}`);
    // 地址栏恢复为本页，刷新时不再打开表单。
    onEdited();
  }, [editing]);

  const targets = useMemo(() => writableTargets(ssh), [ssh]);
  const groups = useMemo(
    () => Array.from(new Set(ssh.hosts.map((h) => h.group).filter((g): g is string => Boolean(g)))),
    [ssh.hosts],
  );

  const groupMatched = useMemo(
    () => ssh.hosts.filter((h) => !selectedGroup || h.group === selectedGroup),
    [ssh.hosts, selectedGroup],
  );

  const visible = useMemo(
    () =>
      groupMatched.filter(
        (h) => (layer === 'all' || h.layer === layer) && matchesQuery(h, query),
      ),
    [groupMatched, layer, query],
  );

  const testable = visible.filter(isTestable).map((h) => h.primary_alias);
  const count = (id: LayerFilter) =>
    groupMatched.filter((h) => isConcrete(h) && (id === 'all' || h.layer === id)).length;

  const selectedHost = useMemo(() => {
    if (!selectedKey) return null;
    return visible.find((h) => hostKey(h) === selectedKey) ?? null;
  }, [visible, selectedKey]);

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

  return (
    <>
      <HeaderActions>
        <SurfaceButton
          disabled={testable.length === 0 || checks.probing.size > 0}
          onClick={() => void checks.probe(testable)}
        >
          <Play className="h-3.5 w-3.5" />
          {checks.probing.size > 0
            ? `测试中 (${checks.probing.size})`
            : query || layer !== 'all' || selectedGroup
              ? `测试这 ${testable.length} 台`
              : '全部测试'}
        </SurfaceButton>
        <PrimaryButton onClick={() => setForm(newHostForm(ssh.default_local_file))}>
          <Plus className="h-3.5 w-3.5" />
          新增主机
        </PrimaryButton>
      </HeaderActions>

      <div className="space-y-4">
        {ssh.orphan_files.map((o) => (
          <OrphanNotice key={o.path} orphan={o} onFix={() => fixOrphan(o.kind)} />
        ))}

        <Card>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <h2 className="text-[15px] font-medium text-[var(--gs-text)]">SSH 主机</h2>
              <CountBadge count={visible.filter(isConcrete).length} />
            </div>
            <SecondaryButton disabled={checks.scanning} onClick={() => void checks.runScan()}>
              <Fingerprint className="h-3.5 w-3.5" />
              {checks.scanning ? '检查中…' : '检查指纹'}
            </SecondaryButton>
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-2.5">
            <div className="relative min-w-[210px] flex-1">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[var(--gs-text-3)]" />
              <input
                type="search"
                aria-label="搜索主机"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜索主机名、地址、用户或跳板"
                className="h-9 w-full rounded-full bg-[var(--gs-input)] pr-3 pl-9 text-[13px] text-[var(--gs-text)] outline-none placeholder:text-[var(--gs-text-3)]"
              />
            </div>

            {groups.length > 0 && (
              <select
                aria-label="按分组筛选"
                value={selectedGroup}
                onChange={(e) => onSelectGroup(e.target.value)}
                className="h-9 rounded-full bg-[var(--gs-input)] px-3.5 text-[13px] text-[var(--gs-text)] outline-none"
              >
                <option value="">全部分组</option>
                {groups.map((g) => (
                  <option key={g} value={g}>
                    {g}
                  </option>
                ))}
              </select>
            )}

            <PillTabs
              ariaLabel="显示哪些主机"
              value={layer}
              onChange={setLayer}
              options={[
                { id: 'all', label: '全部', count: count('all') },
                { id: 'local', label: '仅本机', count: count('local') },
                { id: 'shared', label: '同步', count: count('shared') },
              ]}
            />
          </div>

          <div className="mt-3">
            <FingerprintPanel
              checks={checks}
              showPath={(path) => layerPath(ssh, path)}
              onInspectConflict={(alias) => setTrustAlias(alias)}
            />
          </div>

          {visible.length === 0 ? (
            <div className="mt-4 flex flex-col items-center justify-center rounded-[16px] bg-[var(--gs-workspace)] px-4 py-12 text-center">
              <IconBox tone="blue">
                <Server className="h-[18px] w-[18px]" />
              </IconBox>
              <div className="mt-3 text-[15px] font-medium text-[var(--gs-text)]">
                {ssh.hosts.length === 0 ? '还没有 SSH 主机' : '没有符合条件的主机'}
              </div>
              <p className="mt-1 max-w-sm text-[13px] text-[var(--gs-text-2)]">
                {ssh.hosts.length === 0
                  ? '新增一台主机后，就可以在这里一键测试登录、管理密钥和跳板。'
                  : '试试清空搜索关键字或切换分组筛选。'}
              </p>
              {ssh.hosts.length === 0 && (
                <div className="mt-4">
                  <PrimaryButton onClick={() => setForm(newHostForm(ssh.default_local_file))}>
                    <Plus className="h-3.5 w-3.5" />
                    新增主机
                  </PrimaryButton>
                </div>
              )}
            </div>
          ) : (
            <div className="mt-4">
              <div className="hidden grid-cols-[minmax(0,1.2fr)_minmax(0,1.3fr)_minmax(0,0.8fr)_minmax(0,0.6fr)_minmax(0,0.8fr)_auto] items-center gap-3 px-3 pb-2 text-[12px] text-[var(--gs-text-3)] md:grid">
                <span>主机名</span>
                <span>登录地址</span>
                <span>分组</span>
                <span>配置范围</span>
                <span>登录测试</span>
                <span className="w-[116px] text-right">操作</span>
              </div>
              <ul className="space-y-0.5">
                {visible.map((h) => {
                  const key = hostKey(h);
                  const concrete = isConcrete(h);
                  const name = concrete ? h.primary_alias : h.header;
                  const testableHost = isTestable(h);
                  const probe = checks.probes[h.primary_alias];
                  const probing = checks.probing.has(h.primary_alias);
                  const status = testableHost && probe ? probeStatus(probe) : undefined;
                  const isSelected = selectedKey === key;
                  const moveTo = moveTarget(h, targets);

                  return (
                    <li key={key} className="relative">
                      <div
                        onClick={() => setSelectedKey(isSelected ? null : key)}
                        className={`grid cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-[12px] px-3 py-2.5 transition md:grid-cols-[minmax(0,1.2fr)_minmax(0,1.3fr)_minmax(0,0.8fr)_minmax(0,0.6fr)_minmax(0,0.8fr)_auto] ${
                          isSelected ? 'bg-[var(--gs-input)]' : 'hover:bg-[var(--gs-workspace)]'
                        }`}
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          <IconBox size="sm" tone={h.layer === 'local' ? 'tunnel' : 'blue'}>
                            <Server className="h-4 w-4" />
                          </IconBox>
                          <div className="min-w-0">
                            <div className="truncate font-mono text-[14px] font-medium text-[var(--gs-text)]">
                              {name}
                            </div>
                            <div className="truncate font-mono text-[12px] text-[var(--gs-text-3)] md:hidden">
                              {hostAddress(h)}
                            </div>
                          </div>
                        </div>

                        <div className="hidden min-w-0 truncate font-mono text-[13px] text-[var(--gs-text)] md:block">
                          {hostAddress(h)}
                        </div>

                        <div className="hidden truncate text-[13px] text-[var(--gs-text-2)] md:block">
                          {h.group || '—'}
                        </div>

                        <div className="hidden truncate text-[13px] text-[var(--gs-text-2)] md:block">
                          {h.layer === 'shared' ? '同步' : '仅本机'}
                        </div>

                        <div className="hidden min-w-0 items-center gap-2 text-[12px] md:flex">
                          <LiveDot
                            tone={
                              probing
                                ? 'warn'
                                : status?.tone === 'ok'
                                  ? 'ok'
                                  : status?.tone === 'error'
                                    ? 'danger'
                                    : status?.tone === 'warn'
                                      ? 'warn'
                                      : 'muted'
                            }
                            pulse={probing}
                          />
                          <div className="min-w-0">
                            <div
                              className={
                                status?.tone === 'ok'
                                  ? 'text-[var(--gs-ok-text)]'
                                  : status?.tone === 'error'
                                    ? 'text-[var(--gs-danger-text)]'
                                    : status?.tone === 'warn'
                                      ? 'text-[var(--gs-warn-text)]'
                                      : 'text-[var(--gs-text-3)]'
                              }
                            >
                              {probing ? '测试中…' : status?.label ?? '未测试'}
                            </div>
                            {!probing && probe?.remote_os && (
                              <div className="truncate text-[11px] text-[var(--gs-text-3)]" title={probe.remote_os}>
                                {probe.remote_os}
                              </div>
                            )}
                          </div>
                        </div>

                        <div
                          className="flex shrink-0 items-center justify-end gap-1"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {testableHost &&
                            (status?.kind === 'host_key_unknown' || status?.kind === 'host_key_changed') && (
                              <SecondaryButton
                                disabled={probing}
                                onClick={() => setTrustAlias(h.primary_alias)}
                                className="h-7! px-3! text-[12px]!"
                              >
                                {status.kind === 'host_key_changed' ? '核对指纹' : '确认指纹'}
                              </SecondaryButton>
                            )}
                          {testableHost && (
                            <SecondaryButton
                              disabled={probing}
                              onClick={() => void checks.probe([h.primary_alias])}
                              className="h-7! px-3! text-[12px]!"
                            >
                              {probing ? '测试中' : '测试'}
                            </SecondaryButton>
                          )}
                          {testableHost && (
                            <button
                              type="button"
                              onClick={() => void copyText(`ssh ${h.primary_alias}`, onNotify)}
                              aria-label={`复制 ssh ${name}`}
                              title={`复制命令 ssh ${name}`}
                              className="inline-flex h-7 w-7 items-center justify-center rounded-full text-[var(--gs-text-2)] hover:bg-[var(--gs-status)] hover:text-[var(--gs-text)]"
                            >
                              <Terminal className="h-3.5 w-3.5" />
                            </button>
                          )}
                          <div className="relative">
                            <button
                              type="button"
                              onClick={() => setMenuKey(menuKey === key ? null : key)}
                              aria-label={`更多操作 ${name}`}
                              className="inline-flex h-7 w-7 items-center justify-center rounded-full text-[var(--gs-text-2)] hover:bg-[var(--gs-status)] hover:text-[var(--gs-text)]"
                            >
                              <MoreHorizontal className="h-4 w-4" />
                            </button>
                            {menuKey === key && (
                              <div
                                className="popover-enter absolute right-0 top-8 z-30 w-44 rounded-[16px] border border-[var(--gs-border)] bg-[var(--gs-card)] p-1.5 shadow-[var(--gs-shadow-pop)]"
                                onMouseLeave={() => setMenuKey(null)}
                              >
                                {testableHost && (
                                  <button
                                    type="button"
                                    onClick={() => onShowStatus(h.primary_alias)}
                                    className="flex h-8 w-full items-center gap-2 rounded-[10px] px-2.5 text-left text-[13px] text-[var(--gs-text)] hover:bg-[var(--gs-input)]"
                                  >
                                    <MonitorCog className="h-3.5 w-3.5" />
                                    查看状态
                                  </button>
                                )}
                                {!h.read_only && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setMenuKey(null);
                                      setForm(editHostForm(h));
                                    }}
                                    className="flex h-8 w-full items-center gap-2 rounded-[10px] px-2.5 text-left text-[13px] text-[var(--gs-text)] hover:bg-[var(--gs-input)]"
                                  >
                                    <Pencil className="h-3.5 w-3.5" />
                                    编辑主机
                                  </button>
                                )}
                                {concrete && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setMenuKey(null);
                                      setForm(copyHostForm(h, ssh.default_local_file));
                                    }}
                                    className="flex h-8 w-full items-center gap-2 rounded-[10px] px-2.5 text-left text-[13px] text-[var(--gs-text)] hover:bg-[var(--gs-input)]"
                                  >
                                    <Copy className="h-3.5 w-3.5" />
                                    复制成新主机
                                  </button>
                                )}
                                {moveTo && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setMenuKey(null);
                                      requestMove(h);
                                    }}
                                    className="flex h-8 w-full items-center gap-2 rounded-[10px] px-2.5 text-left text-[13px] text-[var(--gs-text)] hover:bg-[var(--gs-input)]"
                                  >
                                    <ArrowLeftRight className="h-3.5 w-3.5" />
                                    {moveTo.layer === 'shared' ? '改为同步' : '改为仅本机'}
                                  </button>
                                )}
                                {!h.read_only && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setMenuKey(null);
                                      requestDelete(h);
                                    }}
                                    className="flex h-8 w-full items-center gap-2 rounded-[10px] px-2.5 text-left text-[13px] text-[var(--gs-danger-text)] hover:bg-[var(--gs-danger-bg)]"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                    删除主机
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </Card>

        {/* 选中主机的 2 栏详情卡片（Figma 17 主机分组 · 详情） */}
        {selectedHost && (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <Card>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="font-mono text-[15px] font-medium text-[var(--gs-text)]">
                    {isConcrete(selectedHost) ? selectedHost.primary_alias : selectedHost.header}
                  </h3>
                  <p className="mt-0.5 text-[12px] text-[var(--gs-text-3)]">
                    {selectedHost.group ? `${selectedHost.group} · ` : ''}
                    <span className="font-mono">{selectedHost.display_file}</span>
                  </p>
                </div>
                {!selectedHost.read_only && (
                  <SecondaryButton onClick={() => setForm(editHostForm(selectedHost))}>
                    <Pencil className="h-3.5 w-3.5" />
                    编辑主机
                  </SecondaryButton>
                )}
              </div>

              <div className="mt-4 space-y-3">
                <div className="grid grid-cols-[5.5rem_minmax(0,1fr)] items-center gap-3">
                  <span className="text-[13px] text-[var(--gs-text-2)]">主机地址</span>
                  <CopyField
                    value={selectedHost.host_name || '—'}
                    onCopy={() => selectedHost.host_name && void copyText(selectedHost.host_name, onNotify)}
                    label="复制主机地址"
                  />
                </div>
                <div className="grid grid-cols-[5.5rem_minmax(0,1fr)] items-center gap-3">
                  <span className="text-[13px] text-[var(--gs-text-2)]">用户</span>
                  <div className="flex h-9 items-center rounded-[12px] bg-[var(--gs-input)] px-3 font-mono text-[13px] text-[var(--gs-text)]">
                    {selectedHost.user || '默认'}
                  </div>
                </div>
                <div className="grid grid-cols-[5.5rem_minmax(0,1fr)] items-center gap-3">
                  <span className="text-[13px] text-[var(--gs-text-2)]">端口</span>
                  <div className="flex h-9 items-center rounded-[12px] bg-[var(--gs-input)] px-3 font-mono text-[13px] text-[var(--gs-text)]">
                    {selectedHost.port || '22'}
                  </div>
                </div>
                <div className="grid grid-cols-[5.5rem_minmax(0,1fr)] items-center gap-3">
                  <span className="text-[13px] text-[var(--gs-text-2)]">跳板</span>
                  <div className="flex h-9 items-center rounded-[12px] bg-[var(--gs-input)] px-3 font-mono text-[13px] text-[var(--gs-text)]">
                    {selectedHost.proxy_jump || '不使用'}
                  </div>
                </div>
              </div>
            </Card>

            <Card className="flex flex-col justify-between">
              <div>
                <h3 className="text-[15px] font-medium text-[var(--gs-text)]">登录方式</h3>
                <p className="mt-0.5 text-[12px] text-[var(--gs-text-3)]">通过本地密钥或 Agent 连接</p>

                <div className="mt-4 space-y-3">
                  <div className="grid grid-cols-[4.5rem_minmax(0,1fr)] items-center gap-3">
                    <span className="text-[13px] text-[var(--gs-text-2)]">密钥</span>
                    <div className="flex h-9 items-center rounded-[12px] bg-[var(--gs-input)] px-3 font-mono text-[13px] text-[var(--gs-text)]">
                      <span className="truncate">{selectedHost.identity_file || '系统默认密钥'}</span>
                    </div>
                  </div>
                  <div className="grid grid-cols-[4.5rem_minmax(0,1fr)] items-center gap-3">
                    <span className="text-[13px] text-[var(--gs-text-2)]">命令</span>
                    <CopyField
                      value={`ssh ${selectedHost.primary_alias}`}
                      onCopy={() => void copyText(`ssh ${selectedHost.primary_alias}`, onNotify)}
                      label="复制 SSH 命令"
                    />
                  </div>
                </div>
              </div>

              <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--gs-divider)] pt-4">
                <div className="flex min-w-0 items-center gap-2 text-[13px]">
                  {isTestable(selectedHost) && (
                    <>
                      {(() => {
                        const p = checks.probes[selectedHost.primary_alias];
                        const st = p ? probeStatus(p) : undefined;
                        return (
                          <>
                            <LiveDot
                              tone={
                                checks.probing.has(selectedHost.primary_alias)
                                  ? 'warn'
                                  : st?.tone === 'ok'
                                    ? 'ok'
                                    : st?.tone === 'error'
                                      ? 'danger'
                                      : st?.tone === 'warn'
                                        ? 'warn'
                                        : 'muted'
                              }
                              pulse={checks.probing.has(selectedHost.primary_alias)}
                            />
                            <span className="truncate text-[var(--gs-text-2)]">
                              {checks.probing.has(selectedHost.primary_alias)
                                ? '正在测试连接…'
                                : st
                                  ? p?.remote_os
                                    ? `${st.label} · ${p.remote_os}`
                                    : st.label
                                  : '尚未测试'}
                            </span>
                          </>
                        );
                      })()}
                    </>
                  )}
                </div>
                {isTestable(selectedHost) && (
                  <div className="flex flex-wrap items-center gap-2">
                    {(() => {
                      const p = checks.probes[selectedHost.primary_alias];
                      const kind = p ? probeKind(p) : undefined;
                      if (kind !== 'host_key_unknown' && kind !== 'host_key_changed') return null;
                      return (
                        <SecondaryButton
                          disabled={checks.probing.has(selectedHost.primary_alias)}
                          onClick={() => setTrustAlias(selectedHost.primary_alias)}
                        >
                          <Fingerprint className="h-3.5 w-3.5" />
                          {kind === 'host_key_changed' ? '核对指纹' : '确认指纹'}
                        </SecondaryButton>
                      );
                    })()}
                    <PrimaryButton
                      disabled={checks.probing.has(selectedHost.primary_alias)}
                      onClick={() => void checks.probe([selectedHost.primary_alias])}
                    >
                      <Play className="h-3.5 w-3.5" />
                      测试登录
                    </PrimaryButton>
                  </div>
                )}
              </div>
            </Card>

            <div className="lg:col-span-2">
              <Card>
                <HostDetails
                  host={selectedHost}
                  probe={isTestable(selectedHost) ? checks.probes[selectedHost.primary_alias] : undefined}
                  moveTo={moveTarget(selectedHost, targets)}
                  onCopy={() => setForm(copyHostForm(selectedHost, ssh.default_local_file))}
                  onMove={() => requestMove(selectedHost)}
                  onDelete={() => requestDelete(selectedHost)}
                  onTrustFingerprint={(alias) => setTrustAlias(alias)}
                />
              </Card>
            </div>
          </div>
        )}

        {/* 底部配置文件卡片 */}
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <IconBox size="sm" tone="neutral">
                <FileCog className="h-4 w-4" />
              </IconBox>
              <div>
                <div className="text-[14px] font-medium text-[var(--gs-text)]">配置文件</div>
                <div className="mt-0.5 flex flex-wrap items-center gap-1.5 font-mono text-[12px] text-[var(--gs-text-3)]">
                  {ssh.includes.map((inc, i) => (
                    <React.Fragment key={inc.path}>
                      {i > 0 && <span>·</span>}
                      <span title={inc.exists ? inc.path : '尚未创建，首次保存会自动创建'}>
                        {layerPath(ssh, inc.path)}
                      </span>
                    </React.Fragment>
                  ))}
                </div>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <SecondaryButton onClick={() => setShowCleanModal((v) => !v)}>
                手动清理指纹
              </SecondaryButton>
              {ssh.orphan_files.map((o) => (
                <SecondaryButton key={o.path} onClick={() => fixOrphan(o.kind)}>
                  <Plus className="h-3.5 w-3.5" />
                  {o.kind === 'orbstack' ? '接入 OrbStack' : '并入旧配置'}
                </SecondaryButton>
              ))}
            </div>
          </div>

          {showCleanModal && (
            <div className="mt-4 border-t border-[var(--gs-divider)] pt-4">
              <ManualFingerprintClean onClean={checks.cleanManually} />
            </div>
          )}
        </Card>
      </div>

      {form && (
        <HostEditor
          ssh={ssh}
          form={form}
          onClose={() => setForm(null)}
          onRequestDiff={onRequestDiff}
          onSaved={checks.forget}
        />
      )}

      {trustAlias && (
        <FingerprintTrustModal
          alias={trustAlias}
          onClose={() => setTrustAlias(null)}
          onTrusted={(res) => {
            setTrustAlias(null);
            checks.markTrusted(res);
          }}
        />
      )}
    </>
  );
};
