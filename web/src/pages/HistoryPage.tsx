import React, { useEffect, useMemo, useState } from 'react';
import { ChevronRight, FileCode2, FolderOpen, GitBranch, History, RefreshCw, Server } from 'lucide-react';
import { api } from '../api/client';
import type { BackupRecord, DoctorResponse, EditPreviewResponse } from '../types/api';
import { collapseHome } from '../components/collapseHome';
import { copyText } from '../components/copyText';
import { formatTime } from '../components/formatTime';
import { HeaderActions } from '../components/HeaderActions';
import { PageSkeleton } from '../components/PageSkeleton';
import {
  Card,
  CopyField,
  IconBox,
  PillTabs,
  PrimaryButton,
  SecondaryButton,
  SurfaceButton,
} from '../components/ui/primitives';

const PAGE_SIZE = 10;

interface HistoryPageProps {
  doctor: DoctorResponse | null;
  backups: BackupRecord[];
  selectedId: string | null;
  onSelectId: (id: string) => void;
  refreshing?: boolean;
  onRefresh: () => void;
  onRequestDiff: (
    title: string,
    buildPreview: () => Promise<EditPreviewResponse>,
    applyCommit: () => Promise<EditPreviewResponse>,
  ) => Promise<void>;
  onNotify: (tone: 'ok' | 'error', text: string) => void;
}

function backupKind(b: BackupRecord): 'git' | 'ssh' | 'other' {
  const paths = b.files.map((f) => f.display_path.toLowerCase()).join(' ');
  const sum = b.summary.toLowerCase();
  if (paths.includes('.ssh') || sum.includes('ssh') || sum.includes('主机')) return 'ssh';
  if (paths.includes('git') || paths.includes('allowed_signers') || sum.includes('git') || sum.includes('身份') || sum.includes('签名'))
    return 'git';
  return 'other';
}

export const HistoryPage: React.FC<HistoryPageProps> = ({
  doctor,
  backups,
  selectedId,
  onSelectId,
  refreshing,
  onRefresh,
  onRequestDiff,
  onNotify,
}) => {
  const [filter, setFilter] = useState<'all' | 'git' | 'ssh'>('all');
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [preview, setPreview] = useState<EditPreviewResponse | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);

  const gitBackups = useMemo(() => backups.filter((b) => backupKind(b) === 'git'), [backups]);
  const sshBackups = useMemo(() => backups.filter((b) => backupKind(b) === 'ssh'), [backups]);
  const filtered = useMemo(
    () => (filter === 'git' ? gitBackups : filter === 'ssh' ? sshBackups : backups),
    [backups, gitBackups, sshBackups, filter],
  );

  const activeBackup = useMemo(() => {
    if (selectedId) {
      const hit = backups.find((b) => b.id === selectedId);
      if (hit) return hit;
    }
    return filtered[0] ?? backups[0] ?? null;
  }, [backups, filtered, selectedId]);

  useEffect(() => {
    if (!activeBackup) {
      setPreview(null);
      return;
    }
    let cancelled = false;
    setLoadingPreview(true);
    api
      .restoreBackup(activeBackup.id, true)
      .then((res) => {
        if (!cancelled) setPreview(res);
      })
      .catch(() => {
        if (!cancelled) setPreview(null);
      })
      .finally(() => {
        if (!cancelled) setLoadingPreview(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeBackup?.id]);

  if (!doctor) return <PageSkeleton label="正在加载修改记录..." rows={5} />;

  const backupDir = collapseHome(doctor.paths.backup_dir, doctor.paths.home_dir);

  return (
    <>
      <HeaderActions>
        <SurfaceButton onClick={() => void copyText(backupDir, onNotify)}>
          <FolderOpen className="h-3.5 w-3.5" />
          备份目录
        </SurfaceButton>
        <PrimaryButton disabled={refreshing} onClick={onRefresh}>
          <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          刷新记录
        </PrimaryButton>
      </HeaderActions>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.08fr)]">
        {/* 左：记录列表 */}
        <Card>
          <div>
            <h2 className="text-[15px] font-medium text-[var(--gs-text)]">修改记录</h2>
            <p className="mt-0.5 text-[12px] text-[var(--gs-text-3)]">
              保存前自动备份 · 共 {backups.length} 条记录
            </p>
          </div>

          <div className="mt-3">
            <PillTabs
              ariaLabel="筛选修改记录"
              value={filter}
              onChange={(v) => {
                setFilter(v);
                setLimit(PAGE_SIZE);
              }}
              options={[
                { id: 'all', label: '全部', count: backups.length },
                { id: 'git', label: 'Git', count: gitBackups.length },
                { id: 'ssh', label: 'SSH', count: sshBackups.length },
              ]}
            />
          </div>

          {filtered.length === 0 ? (
            <div className="mt-4 rounded-[14px] bg-[var(--gs-workspace)] px-4 py-8 text-center text-[13px] text-[var(--gs-text-3)]">
              还没有记录，第一次保存修改后会出现在这里
            </div>
          ) : (
            <ul className="mt-3 space-y-1">
              {filtered.slice(0, limit).map((b) => {
                const kind = backupKind(b);
                const selected = activeBackup?.id === b.id;
                const tone = kind === 'git' ? 'git' : kind === 'ssh' ? 'blue' : 'neutral';
                const Icon = kind === 'git' ? GitBranch : kind === 'ssh' ? Server : FileCode2;
                const tagLabel = kind === 'git' ? 'Git' : kind === 'ssh' ? 'SSH' : '配置';
                return (
                  <li key={b.id}>
                    <button
                      type="button"
                      onClick={() => onSelectId(b.id)}
                      className={`flex w-full items-center gap-3 rounded-[12px] px-3 py-2.5 text-left transition ${
                        selected ? 'bg-[var(--gs-input)]' : 'hover:bg-[var(--gs-workspace)]'
                      }`}
                    >
                      <IconBox size="sm" tone={tone}>
                        <Icon className="h-4 w-4" />
                      </IconBox>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[14px] font-medium text-[var(--gs-text)]">{b.summary}</div>
                        <div className="truncate text-[12px] text-[var(--gs-text-3)]">
                          {tagLabel} · <span className="font-mono">{b.files.map((f) => f.display_path).join('、')}</span>
                        </div>
                      </div>
                      <span className="shrink-0 text-[12px] text-[var(--gs-text-3)]">
                        {formatTime(b.created_at)}
                      </span>
                      <ChevronRight className="h-4 w-4 shrink-0 text-[var(--gs-text-3)]" />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}

          {filtered.length > limit && (
            <div className="mt-3 flex justify-center">
              <SecondaryButton onClick={() => setLimit((n) => n + PAGE_SIZE * 2)}>
                显示更多（还有 {filtered.length - limit} 条）
              </SecondaryButton>
            </div>
          )}
        </Card>

        {/* 右：详情与恢复预览 + 备份目录 */}
        <div className="space-y-4">
          <Card>
            {!activeBackup ? (
              <div className="py-10 text-center text-[13px] text-[var(--gs-text-3)]">
                从左侧选择一条修改记录查看详情
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <h2 className="truncate text-[15px] font-medium text-[var(--gs-text)]">
                      {activeBackup.summary}
                    </h2>
                    <p className="mt-0.5 truncate text-[12px] text-[var(--gs-text-3)]">
                      {formatTime(activeBackup.created_at)} ·{' '}
                      <span className="font-mono">{activeBackup.files.map((f) => f.display_path).join('、')}</span>
                    </p>
                  </div>
                  <PrimaryButton
                    onClick={() =>
                      void onRequestDiff(
                        `恢复到 ${formatTime(activeBackup.created_at)} 修改之前`,
                        () => api.restoreBackup(activeBackup.id, true),
                        () => api.restoreBackup(activeBackup.id, false),
                      )
                    }
                  >
                    <History className="h-3.5 w-3.5" />
                    恢复到之前
                  </PrimaryButton>
                </div>

                <p className="mt-3 text-[13px] text-[var(--gs-text-2)]">
                  恢复前请核对差异。恢复操作也会生成备份。
                </p>

                <div className="mt-3 space-y-3">
                  {loadingPreview ? (
                    <div className="h-28 animate-pulse rounded-[14px] bg-[var(--gs-workspace)]" />
                  ) : preview && preview.has_diff ? (
                    preview.changes
                      .filter((c) => c.diff || c.remove)
                      .map((c) => (
                        <div
                          key={c.path}
                          className="overflow-hidden rounded-[14px] border border-[var(--gs-border)] bg-[var(--gs-workspace)]"
                        >
                          <div className="flex items-center justify-between border-b border-[var(--gs-divider)] px-3 py-1.5 text-[12px]">
                            <span className="font-mono text-[var(--gs-text)]">{c.display_path}</span>
                            <span className="text-[var(--gs-text-3)]">
                              {c.remove ? '删除新建文件' : '还原改动'}
                            </span>
                          </div>
                          <pre className="max-h-72 overflow-auto p-2.5 font-mono text-[12px] leading-5">
                            {c.diff.split('\n').map((line, idx) => {
                              let cls = 'text-[var(--gs-text-2)]';
                              if (line.startsWith('+') && !line.startsWith('+++')) {
                                cls = 'bg-[var(--gs-ok-bg)] text-[var(--gs-ok-text)]';
                              } else if (line.startsWith('-') && !line.startsWith('---')) {
                                cls = 'bg-[var(--gs-danger-bg)] text-[var(--gs-danger-text)]';
                              } else if (line.startsWith('@@')) {
                                cls = 'text-[var(--gs-blue)]';
                              } else if (line.startsWith('---') || line.startsWith('+++')) {
                                cls = 'text-[var(--gs-text-3)]';
                              }
                              return (
                                <div key={idx} className={`rounded px-1.5 ${cls}`}>
                                  {line || ' '}
                                </div>
                              );
                            })}
                          </pre>
                        </div>
                      ))
                  ) : (
                    <div className="rounded-[14px] bg-[var(--gs-workspace)] px-4 py-4 text-[13px] text-[var(--gs-text-3)]">
                      当前文件内容与该备份一致，无需恢复。
                    </div>
                  )}
                </div>
              </>
            )}
          </Card>

          <Card>
            <h2 className="text-[15px] font-medium text-[var(--gs-text)]">备份目录</h2>
            <p className="mt-0.5 text-[12px] text-[var(--gs-text-3)]">保存在本机</p>
            <div className="mt-3">
              <CopyField
                value={backupDir}
                onCopy={() => void copyText(backupDir, onNotify)}
                label="复制备份目录"
              />
            </div>
          </Card>
        </div>
      </div>
    </>
  );
};
