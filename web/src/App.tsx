import React, { useCallback, useEffect, useState } from 'react';
import { api } from './api/client';
import { DiffModal } from './components/DiffModal';
import { Layout, type NavTab } from './components/Layout';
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

export const App: React.FC = () => {
  const [tab, setTab] = useState<NavTab>('doctor');
  const [refreshing, setRefreshing] = useState(false);
  const [banner, setBanner] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  const [doctor, setDoctor] = useState<DoctorResponse | null>(null);
  const [backups, setBackups] = useState<BackupRecord[]>([]);
  const [git, setGit] = useState<GitOverview | null>(null);
  const [ssh, setSsh] = useState<SSHOverview | null>(null);
  const [tunnels, setTunnels] = useState<TunnelInfo[]>([]);
  const [ros, setRos] = useState<ROSOverview | null>(null);

  const [pendingDiff, setPendingDiff] = useState<PendingDiff | null>(null);
  const [committing, setCommitting] = useState(false);

  const notify = useCallback((tone: 'ok' | 'error', text: string) => {
    setBanner({ tone, text });
  }, []);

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
      onClearBanner={() => setBanner(null)}
    >
      {tab === 'doctor' && (
        <DoctorPage
          doctor={doctor}
          backups={backups}
          onRefreshAll={refreshAll}
          onNotify={notify}
        />
      )}
      {tab === 'git' && (
        <GitPage git={git} onRequestDiff={handleRequestDiff} onNotify={notify} />
      )}
      {tab === 'ssh' && (
        <SshPage ssh={ssh} onRequestDiff={handleRequestDiff} onNotify={notify} />
      )}
      {tab === 'tunnels' && (
        <TunnelPage
          tunnels={tunnels}
          sshHosts={ssh?.hosts || []}
          onRefresh={refreshAll}
          onNotify={notify}
        />
      )}
      {tab === 'ros' && (
        <RosPage ros={ros} onRequestDiff={handleRequestDiff} onNotify={notify} />
      )}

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
