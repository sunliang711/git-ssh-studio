import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from './api/client';
import { DiffModal } from './components/DiffModal';
import { ErrorBoundary } from './components/ErrorBoundary';
import { useGitDrafts } from './components/git/useGitDrafts';
import { useGitProfiles } from './components/gitprofile/useGitProfiles';
import { Layout, navItems, type Banner, type NavTab } from './components/Layout';
import { isConcrete } from './components/ssh/hostModel';
import { TunnelLogModal } from './components/tunnel/TunnelLogModal';
import { DoctorPage } from './pages/DoctorPage';
import { GitNewPage } from './pages/GitNewPage';
import { GitPage } from './pages/GitPage';
import { GitProfilePage } from './pages/GitProfilePage';
import { HistoryPage } from './pages/HistoryPage';
import { RosPage } from './pages/RosPage';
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

const tabFromHash = (): NavTab => {
  const id = window.location.hash.replace(/^#\/?/, '');
  return navItems.some((item) => item.id === id) ? (id as NavTab) : 'doctor';
};

export const App: React.FC = () => {
  const [tab, setTabState] = useState<NavTab>(tabFromHash);
  const [refreshing, setRefreshing] = useState(false);
  const [checkedAt, setCheckedAt] = useState<string>('');
  const [banner, setBanner] = useState<Banner | null>(null);
  const bannerSeq = useRef(0);

  const [selectedHostGroup, setSelectedHostGroup] = useState('');
  const [selectedBackupId, setSelectedBackupId] = useState<string | null>(null);
  const [quickLog, setQuickLog] = useState<{ name: string; content: string } | null>(null);

  // 当前页面记在地址栏 hash 里：刷新后停留在原页面，浏览器前进/后退也能切换。
  const setTab = useCallback((next: NavTab) => {
    setTabState(next);
    if (tabFromHash() !== next) window.history.pushState(null, '', `#${next}`);
    window.scrollTo({ top: 0 });
  }, []);

  useEffect(() => {
    const handlePop = () => {
      setTabState(tabFromHash());
      window.scrollTo({ top: 0 });
    };
    window.addEventListener('popstate', handlePop);
    return () => window.removeEventListener('popstate', handlePop);
  }, []);

  const [doctor, setDoctor] = useState<DoctorResponse | null>(null);
  const [backups, setBackups] = useState<BackupRecord[]>([]);
  const [git, setGit] = useState<GitOverview | null>(null);
  const gitDrafts = useGitDrafts(git);
  const gitNewDrafts = useGitDrafts(git);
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

  const refreshAll = useCallback(async () => {
    setRefreshing(true);
    try {
      const [docRes, bkRes, gitRes, sshRes, tunRes] = await Promise.all([
        api.getDoctor(),
        api.listBackups(),
        api.getGit(),
        api.getSSH(),
        api.listTunnels(),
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
  }, [notify]);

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
        res.backup_id
          ? `保存并通过校验（已备份：${res.backup_id}）`
          : '配置无变化或已保存',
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
      onSelectTab={setTab}
      onRefresh={() => void refreshAll()}
      refreshing={refreshing}
      banner={banner}
      onClearBanner={clearBanner}
      hostCount={hostCount}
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
            onNavigate={setTab}
          />
        )}
        {tab === 'git' && (
          <GitPage git={git} controller={gitDrafts} onRequestDiff={handleRequestDiff} />
        )}
        {tab === 'git_new' && (
          <GitNewPage git={git} controller={gitNewDrafts} onRequestDiff={handleRequestDiff} />
        )}
        {tab === 'git_profiles' && (
          <GitProfilePage
            git={git}
            profiles={gitProfiles}
            sshHosts={ssh?.hosts || []}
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
