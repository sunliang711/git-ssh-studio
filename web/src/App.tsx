import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api/client';
import { DiffModal } from './components/DiffModal';
import { useGitDrafts } from './components/git/useGitDrafts';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Layout, navItems, type Banner, type NavTab } from './components/Layout';
import { DoctorPage } from './pages/DoctorPage';
import { GitPage } from './pages/GitPage';
import { RosPage } from './pages/RosPage';
import { SshPage } from './pages/SshPage';
import { TunnelPage } from './pages/TunnelPage';
import type {
  BackupRecord,
  DoctorResponse,
  EditPreviewResponse,
  GitOverview,
  ROSOverview,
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
  const [banner, setBanner] = useState<Banner | null>(null);
  const bannerSeq = useRef(0);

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
  const [ssh, setSsh] = useState<SSHOverview | null>(null);
  const [tunnels, setTunnels] = useState<TunnelInfo[]>([]);
  const [ros, setRos] = useState<ROSOverview | null>(null);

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
      const [docRes, bkRes, gitRes, sshRes, tunRes, rosRes] = await Promise.all([
        api.getDoctor(),
        api.listBackups(),
        api.getGit(),
        api.getSSH(),
        api.listTunnels(),
        api.getROS(),
      ]);
      setDoctor(docRes);
      setBackups(bkRes.backups || []);
      setGit(gitRes);
      setSsh(sshRes);
      setTunnels(tunRes.tunnels || []);
      setRos(rosRes);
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

  return (
    <Layout
      activeTab={tab}
      onSelectTab={setTab}
      onRefresh={() => void refreshAll()}
      refreshing={refreshing}
      banner={banner}
      onClearBanner={clearBanner}
      doctorIssues={doctor ? doctor.report.counts : null}
    >
      <ErrorBoundary key={tab}>
        {tab === 'doctor' && (
          <DoctorPage
            doctor={doctor}
            backups={backups}
            onRequestDiff={handleRequestDiff}
            onNotify={notify}
            onNavigate={setTab}
          />
        )}
        {tab === 'git' && (
          <GitPage git={git} controller={gitDrafts} onRequestDiff={handleRequestDiff} />
        )}
        {tab === 'ssh' && (
          <SshPage ssh={ssh} onRequestDiff={handleRequestDiff} onNotify={notify} />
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
        {tab === 'ros' && (
          <RosPage ros={ros} onRequestDiff={handleRequestDiff} onNotify={notify} />
        )}
      </ErrorBoundary>

      <DiffModal
        title={pendingDiff?.title || ''}
        preview={pendingDiff?.preview || null}
        busy={committing}
        onCancel={() => setPendingDiff(null)}
        onConfirm={() => void handleConfirmDiff()}
      />
    </Layout>
  );
};
