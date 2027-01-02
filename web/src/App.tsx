import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from './api/client';
import { DiffModal } from './components/DiffModal';
import { ErrorBoundary } from './components/ErrorBoundary';
import { useGitProfiles } from './components/gitprofile/useGitProfiles';
import { Layout, navItems, type Banner, type NavTab } from './components/Layout';
import { useRemote } from './components/hosts/useRemote';
import { isConcrete } from './components/ssh/hostModel';
import { TunnelLogModal } from './components/tunnel/TunnelLogModal';
import { DoctorPage } from './pages/DoctorPage';
import { GitProfilePage } from './pages/GitProfilePage';
import { HistoryPage } from './pages/HistoryPage';
import { HostsPage } from './pages/HostsPage';
import { JobsPage } from './pages/JobsPage';
import { RosPage } from './pages/RosPage';
import { SettingsPage } from './pages/SettingsPage';
import { SshPage } from './pages/SshPage';
import { TunnelPage } from './pages/TunnelPage';
import type {
  BackupRecord,
  DoctorResponse,
  EditPreviewResponse,
  GitOverview,
  SSHOverview,
  TunnelInfo,
} from './types/api';

interface PendingDiff {
  title: string;
  preview: EditPreviewResponse;
  commitFn: () => Promise<EditPreviewResponse>;
}

/** 当前页面和页面里打开的对象，例如 #hosts/web 是主机 web 的详情。 */
interface Route {
  tab: NavTab;
  detail: string;
}

const routeFromHash = (): Route => {
  const [id, ...rest] = window.location.hash.replace(/^#\/?/, '').split('/');
  if (!navItems.some((item) => item.id === id)) return { tab: 'doctor', detail: '' };
  try {
    return { tab: id as NavTab, detail: decodeURIComponent(rest.join('/')) };
  } catch {
    return { tab: id as NavTab, detail: '' };
  }
};

const hashOf = ({ tab, detail }: Route) => `#${tab}${detail ? `/${encodeURIComponent(detail)}` : ''}`;

export const App: React.FC = () => {
  const [route, setRoute] = useState<Route>(routeFromHash);
  const { tab, detail } = route;
  const [refreshing, setRefreshing] = useState(false);
  const [checkedAt, setCheckedAt] = useState<string>('');
  const [banner, setBanner] = useState<Banner | null>(null);
  const bannerSeq = useRef(0);

  const [selectedHostGroup, setSelectedHostGroup] = useState('');
  const [selectedBackupId, setSelectedBackupId] = useState<string | null>(null);
  const [quickLog, setQuickLog] = useState<{ name: string; content: string } | null>(null);

  // 当前页面记在地址栏 hash 里：刷新后停留在原页面，浏览器前进/后退也能切换。
  const setTab = useCallback((next: NavTab, detail = '') => {
    const to = { tab: next, detail };
    setRoute(to);
    if (hashOf(routeFromHash()) !== hashOf(to)) window.history.pushState(null, '', hashOf(to));
    window.scrollTo({ top: 0 });
  }, []);

  useEffect(() => {
    const handlePop = () => {
      // 在当前标签页粘贴登录地址，由 SessionGate 处理，页面留在原处。
      if (window.location.hash.startsWith('#session=')) return;
      setRoute(routeFromHash());
      window.scrollTo({ top: 0 });
    };
    window.addEventListener('popstate', handlePop);
    return () => window.removeEventListener('popstate', handlePop);
  }, []);

  const [doctor, setDoctor] = useState<DoctorResponse | null>(null);
  const [backups, setBackups] = useState<BackupRecord[]>([]);
  const [git, setGit] = useState<GitOverview | null>(null);
  const gitProfiles = useGitProfiles();
  const [ssh, setSsh] = useState<SSHOverview | null>(null);
  const [tunnels, setTunnels] = useState<TunnelInfo[]>([]);

  const [pendingDiff, setPendingDiff] = useState<PendingDiff | null>(null);
  const [committing, setCommitting] = useState(false);

  const notify = useCallback((tone: 'ok' | 'error', text: string) => {
    bannerSeq.current += 1;
    setBanner({ id: bannerSeq.current, tone, text });
  }, []);

  const clearBanner = useCallback(() => setBanner(null), []);
  const remote = useRemote(notify);

  const reloadRemote = remote.reload;
  const refreshAll = useCallback(async () => {
    setRefreshing(true);
    try {
      const [docRes, bkRes, gitRes, sshRes, tunRes] = await Promise.all([
        api.getDoctor(),
        api.listBackups(),
        api.getGit(),
        api.getSSH(),
        api.listTunnels(),
        reloadRemote(),
      ]);
      setDoctor(docRes);
      setBackups(bkRes.backups || []);
      setGit(gitRes);
      setSsh(sshRes);
      setTunnels(tunRes.tunnels || []);
      const now = new Date();
      setCheckedAt(
        `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`,
      );
    } catch (err) {
      notify('error', (err as Error).message);
    } finally {
      setRefreshing(false);
    }
  }, [notify, reloadRemote]);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  const reloadTunnels = useCallback(async () => {
    const res = await api.listTunnels();
    setTunnels(res.tunnels || []);
  }, []);

  const quickReconnectTunnel = useCallback(
    async (name: string) => {
      try {
        await api.reconnectTunnel(name);
        notify('ok', `隧道 ${name} 已连接`);
        await refreshAll();
      } catch (err) {
        notify('error', (err as Error).message);
      }
    },
    [notify, refreshAll],
  );

  const quickViewTunnelLog = useCallback(
    async (name: string) => {
      try {
        const res = await api.getTunnelLog(name);
        setQuickLog({ name, content: res.log });
      } catch (err) {
        notify('error', (err as Error).message);
      }
    },
    [notify],
  );

  const handleRequestDiff = async (
    title: string,
    buildPreview: () => Promise<EditPreviewResponse>,
    applyCommit: () => Promise<EditPreviewResponse>,
  ) => {
    try {
      const preview = await buildPreview();
      setPendingDiff({ title, preview, commitFn: applyCommit });
    } catch (err) {
      notify('error', (err as Error).message);
    }
  };

  const handleConfirmDiff = async () => {
    if (!pendingDiff) return;
    setCommitting(true);
    try {
      const res = await pendingDiff.commitFn();
      setPendingDiff(null);
      notify(
        'ok',
        [res.backup_id ? `保存并通过校验（已备份：${res.backup_id}）` : '配置无变化或已保存', res.note]
          .filter(Boolean)
          .join('。'),
      );
      await refreshAll();
    } catch (err) {
      notify('error', (err as Error).message);
    } finally {
      setCommitting(false);
    }
  };

  const hostCount = useMemo(
    () => (ssh?.hosts || []).filter(isConcrete).length,
    [ssh],
  );

  const hostGroups = useMemo(() => {
    const map = new Map<string, number>();
    for (const h of ssh?.hosts || []) {
      if (!isConcrete(h) || !h.group) continue;
      map.set(h.group, (map.get(h.group) ?? 0) + 1);
    }
    return Array.from(map.entries()).map(([name, count]) => ({ name, count }));
  }, [ssh]);

  return (
    <Layout
      activeTab={tab}
      onSelectTab={(next) => setTab(next)}
      onRefresh={() => void refreshAll()}
      refreshing={refreshing}
      banner={banner}
      onClearBanner={clearBanner}
      hostCount={hostCount}
      runningJobs={remote.activeJobs.length}
      detail={tab === 'hosts' ? detail : ''}
      tunnelCount={tunnels.length}
      hostGroups={hostGroups}
      selectedHostGroup={selectedHostGroup}
      onSelectHostGroup={setSelectedHostGroup}
      onSelectHost={() => setSelectedHostGroup('')}
      user={{
        name: git?.global_user.name || '',
        email: git?.global_user.email || '',
      }}
      doctorChecks={doctor?.report.checks || []}
      backups={backups}
      hosts={ssh?.hosts || []}
      tunnels={tunnels}
      onQuickReconnectTunnel={(name) => void quickReconnectTunnel(name)}
      onQuickViewTunnelLog={(name) => void quickViewTunnelLog(name)}
    >
      <ErrorBoundary key={tab}>
        {tab === 'doctor' && (
          <DoctorPage
            doctor={doctor}
            backups={backups}
            tunnels={tunnels}
            checkedAt={checkedAt}
            refreshing={refreshing}
            onRefresh={() => void refreshAll()}
            onReconnectTunnel={(name) => void quickReconnectTunnel(name)}
            onViewTunnelLog={(name) => void quickViewTunnelLog(name)}
            onSelectBackup={setSelectedBackupId}
            onNotify={notify}
            onNavigate={(next) => setTab(next)}
          />
        )}
        {tab === 'git_profiles' && (
          <GitProfilePage
            git={git}
            profiles={gitProfiles}
            ssh={ssh}
            onRequestDiff={handleRequestDiff}
            onNotify={notify}
          />
        )}
        {tab === 'ssh' && (
          <SshPage
            ssh={ssh}
            selectedGroup={selectedHostGroup}
            onSelectGroup={setSelectedHostGroup}
            onRequestDiff={handleRequestDiff}
            onNotify={notify}
            editing={detail}
            onEdited={() => {
              // 换掉这条历史记录，后退时不再打开表单。
              window.history.replaceState(null, '', hashOf({ tab: 'ssh', detail: '' }));
              setRoute({ tab: 'ssh', detail: '' });
            }}
            onShowStatus={(alias) => setTab('hosts', alias)}
          />
        )}
        {tab === 'tunnels' && (
          <TunnelPage
            tunnels={tunnels}
            sshHosts={ssh?.hosts || []}
            onReload={reloadTunnels}
            onRefreshAll={refreshAll}
            onNotify={notify}
          />
        )}
        {tab === 'hosts' && (
          <HostsPage
            remote={remote}
            selected={detail}
            onSelect={(alias) => setTab('hosts', alias)}
            onEditSsh={(alias) => {
              setSelectedHostGroup('');
              setTab('ssh', alias);
            }}
            onOpenSettings={() => setTab('settings')}
          />
        )}
        {tab === 'ros' && <RosPage onNotify={notify} />}
        {tab === 'history' && (
          <HistoryPage
            doctor={doctor}
            backups={backups}
            selectedId={selectedBackupId}
            onSelectId={setSelectedBackupId}
            refreshing={refreshing}
            onRefresh={() => void refreshAll()}
            onRequestDiff={handleRequestDiff}
            onNotify={notify}
          />
        )}
        {tab === 'jobs' && (
          <JobsPage remote={remote} selected={detail} onSelect={(id) => setTab('jobs', id)} onNotify={notify} />
        )}
        {tab === 'settings' && <SettingsPage remote={remote} onNotify={notify} />}
      </ErrorBoundary>

      <DiffModal
        title={pendingDiff?.title || ''}
        preview={pendingDiff?.preview || null}
        busy={committing}
        onCancel={() => setPendingDiff(null)}
        onConfirm={() => void handleConfirmDiff()}
      />

      {quickLog && <TunnelLogModal {...quickLog} onClose={() => setQuickLog(null)} />}
    </Layout>
  );
};
