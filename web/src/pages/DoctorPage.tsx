import React from 'react';
import { api } from '../api/client';
import type { BackupRecord, DoctorResponse, EditPreviewResponse } from '../types/api';
import { collapseHome } from '../components/collapseHome';
import { copyText } from '../components/copyText';
import { BackupList } from '../components/doctor/BackupList';
import { CheckList } from '../components/doctor/CheckList';
import { formatTime } from '../components/formatTime';
import type { NavTab } from '../components/Layout';
import { PageSkeleton } from '../components/PageSkeleton';

interface DoctorPageProps {
  doctor: DoctorResponse | null;
  backups: BackupRecord[];
  onRequestDiff: (
    title: string,
    buildPreview: () => Promise<EditPreviewResponse>,
    applyCommit: () => Promise<EditPreviewResponse>,
  ) => Promise<void>;
  onNotify: (tone: 'ok' | 'error', text: string) => void;
  onNavigate: (tab: NavTab) => void;
}

export const DoctorPage: React.FC<DoctorPageProps> = ({ doctor, backups, onRequestDiff, onNotify, onNavigate }) => {
  if (!doctor) return <PageSkeleton label="正在检查..." rows={6} />;

  const { counts, checks } = doctor.report;
  const problems = counts.warn + counts.error;

  return (
    <div className="space-y-8">
      <div className="space-y-5">
        <div>
          <h1 className="text-xl font-semibold text-slate-100">
            {problems > 0 ? `有 ${problems} 个地方要看一下` : '一切正常'}
          </h1>
          <p className="mt-1 text-sm text-slate-400">检查了 Git 身份和签名、SSH 配置、SSH 隧道</p>
        </div>
        <CheckList
          checks={checks}
          onNavigate={onNavigate}
          onCopy={(command) => void copyText(command, onNotify)}
        />
      </div>
      <BackupList
        backups={backups}
        dir={collapseHome(doctor.paths.backup_dir, doctor.paths.home_dir)}
        onRestore={(b) =>
          void onRequestDiff(
            `恢复到${formatTime(b.created_at)} 这次修改之前`,
            () => api.restoreBackup(b.id, true),
            () => api.restoreBackup(b.id, false),
          )
        }
      />
    </div>
  );
};
