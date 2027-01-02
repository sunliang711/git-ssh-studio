import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Download, FolderOpen, RefreshCw, Send } from 'lucide-react';
import { gitProfileApi } from '../api/client';
import { SmallButton } from '../components/controls';
import { applyAll } from '../components/gitprofile/applyAll';
import { ApplyCard } from '../components/gitprofile/ApplyCard';
import { ExportPanel } from '../components/gitprofile/ExportPanel';
import { ImportModal } from '../components/gitprofile/ImportModal';
import { LayerFiles } from '../components/gitprofile/LayerFiles';
import { LayerList } from '../components/gitprofile/LayerList';
import { LayerSource } from '../components/gitprofile/LayerSource';
import { MachineTargetBar } from '../components/gitprofile/MachineTargetBar';
import { ProfileSettings } from '../components/gitprofile/ProfileSettings';
import {
  findLayer,
  layerLabel,
  localMachine,
  outdatedMachines,
  targetLabel,
} from '../components/gitprofile/profileModel';
import type { GitProfilesController } from '../components/gitprofile/useGitProfiles';
import { HeaderActions } from '../components/HeaderActions';
import { HostEditor } from '../components/ssh/HostEditor';
import { editHostForm, type HostForm } from '../components/ssh/hostForm';
import { PageSkeleton } from '../components/PageSkeleton';
import { StatusBadge } from '../components/StatusBadge';
import { Card, PillTabs, PrimaryButton } from '../components/ui/primitives';
import { WorkDirEditor } from '../components/WorkDirEditor';
import type { EditPreviewResponse, GitOverview, GitProfileState, SSHOverview } from '../types/api';

interface GitProfilePageProps {
  git: GitOverview | null;
  profiles: GitProfilesController;
  ssh: SSHOverview | null;
  onRequestDiff: (
    title: string,
    buildPreview: () => Promise<EditPreviewResponse>,
    applyCommit: () => Promise<EditPreviewResponse>,
  ) => Promise<void>;
  onNotify: (tone: 'ok' | 'error', text: string) => void;
}

type View = 'settings' | 'files' | 'source' | 'result' | 'apply';

const LocalStatusLine: React.FC<{ state: GitProfileState }> = ({ state }) => {
  const mine = localMachine(state);
  if (!mine?.target) {
    return (
      <StatusBadge tone={state.local.installed ? 'warn' : 'info'}>
        {state.local.installed
          ? `本机装的是「${layerLabel(state.local.machine)}」，请新建一台对应本机的机器`
          : '还没有对应本机的档案'}
      </StatusBadge>
    );
  }
  const name = mine.machine;
  switch (mine.target.status) {
    case 'never':
      return <StatusBadge tone="info">本机还没有应用「{name}」</StatusBadge>;
    case 'unlinked':
      return <StatusBadge tone="warn">本机装过「{name}」，但 ~/.gitconfig 没有引入它</StatusBadge>;
    case 'outdated':
      return <StatusBadge tone="warn">「{name}」有改动还没应用到本机</StatusBadge>;
    default:
      return <StatusBadge tone="ok">本机正在用「{name}」，已是最新</StatusBadge>;
  }
};

export const GitProfilePage: React.FC<GitProfilePageProps> = ({
  git,
  profiles,
  ssh,
  onRequestDiff,
  onNotify,
}) => {
  const { state, setState, loadError, reload, machine, select, drafts, dirty } = profiles;
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState<View>('settings');
  const [importing, setImporting] = useState(false);
  const [editingDir, setEditingDir] = useState(false);
  const [hostForm, setHostForm] = useState<HostForm | null>(null);
  const sshHosts = ssh?.hosts ?? [];

  useEffect(() => {
    void reload();
  }, [reload]);

  const openFiles = useCallback(() => setView('files'), []);

  const run = useCallback(
    async (action: () => Promise<GitProfileState>, done: string) => {
      setBusy(true);
      try {
        setState(await action());
        onNotify('ok', done);
        return true;
      } catch (err) {
        onNotify('error', (err as Error).message);
        return false;
      } finally {
        setBusy(false);
      }
    },
    [onNotify, setState],
  );

  if (loadError && !state) {
    return (
      <Card className="space-y-3">
        <p role="alert" className="text-[13px] text-[var(--gs-danger-text)]">
          {loadError}
        </p>
        <SmallButton onClick={() => void reload()}>重试</SmallButton>
      </Card>
    );
  }
  if (!state) return <PageSkeleton label="正在读取 Git 档案..." />;

  const layer = findLayer(state, machine);
  const empty = state.common.entries.length === 0 && state.machines.length === 0;
  // 任意一层变了，检查结果和合并结果都要重来。
  const version = `${machine}:${layer.target?.alias}:${state.common.revision}:${layer.revision}`;
  // 公共层只负责编辑，没有应用和导出；没选电脑的机器也不能应用。
  const shown: View =
    (!machine && (view === 'result' || view === 'apply')) || (view === 'apply' && !layer.target) ? 'settings' : view;

  const pending = outdatedMachines(state);
  const updateAll = () => {
    const names = pending.map((m) => targetLabel(m.target!)).join('、');
    const { preview, commit } = applyAll(pending, (message) => onNotify('error', message));
    void onRequestDiff(
      `应用到 ${names}`,
      async () => {
        const res = await preview();
        // 检查发现已经一致的机器，状态会随之更新。
        if (!res.has_diff) void reload();
        return res;
      },
      () => commit().finally(() => void reload()),
    );
  };

  return (
    <>
      <HeaderActions>
        <PrimaryButton onClick={() => setImporting(true)}>
          <Download className="h-3.5 w-3.5" />
          从本机导入
        </PrimaryButton>
      </HeaderActions>

      <div className="space-y-4">
        <Card className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 space-y-1.5">
              <LocalStatusLine state={state} />
              <p className="text-[13px] text-[var(--gs-text-2)]">
                档案放在 <code className="font-mono text-[12px] break-all">{state.display_work_dir}/git-profiles</code>
                {!state.is_custom_work_dir && '。换成同步盘里的目录，其他电脑就能直接用'}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {pending.length > 0 && (
                <PrimaryButton
                  onClick={updateAll}
                  title={`${pending.map((m) => m.machine).join('、')}${dirty ? '；不包含还没保存的改动' : ''}`}
                >
                  <Send className="h-3.5 w-3.5" />
                  {pending.length > 1 ? `应用到全部 ${pending.length} 台待更新的机器` : `应用到 ${targetLabel(pending[0].target!)}`}
                </PrimaryButton>
              )}
              <SmallButton onClick={() => void reload()} title="重新读取，例如同步盘刚更新">
                <RefreshCw className="h-3.5 w-3.5" />
                重新读取
              </SmallButton>
              <SmallButton onClick={() => setEditingDir((v) => !v)}>
                <FolderOpen className="h-3.5 w-3.5" />
                更换目录
              </SmallButton>
            </div>
          </div>
          {loadError && (
            <p role="alert" className="text-[13px] text-[var(--gs-danger-text)]">
              {loadError}
            </p>
          )}
          {editingDir && (
            <WorkDirEditor
              info={state}
              pickPrompt="选择 Git 档案工作目录"
              placeholder="例如 ~/Dropbox/ops-studio"
              migrateLabel={
                <>
                  若新目录尚无 <code>git-profiles</code>，把现有档案复制过去（已有则拒绝覆盖）
                </>
              }
              onApply={async (work_dir, migrate_existing) => {
                const next = await gitProfileApi.setWorkDir({ work_dir, migrate_existing });
                setState(next);
                return `档案目录已切换到 ${next.display_work_dir}，共 ${next.machines.length} 台机器`;
              }}
              onClose={() => setEditingDir(false)}
              onNotify={onNotify}
            />
          )}
          {state.sync_conflicts.length > 0 && (
            <div className="rounded-[16px] bg-[var(--gs-warn-bg)] p-4 text-[13px] text-[var(--gs-warn-text)]">
              <div className="flex items-center gap-2 font-medium">
                <AlertTriangle className="h-3.5 w-3.5" />
                同步盘留下了冲突副本，请核对内容后删掉多余的文件
              </div>
              <ul className="mt-1 font-mono text-[12px]">
                {state.sync_conflicts.map((p) => (
                  <li key={p} className="break-all">
                    {p}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Card>

        {empty && (
          <Card className="space-y-3 text-center">
            <h2 className="text-[15px] font-medium text-[var(--gs-text)]">先把这台电脑的 Git 配置存成档案</h2>
            <p className="text-[13px] text-[var(--gs-text-2)]">
              通用的设置放进公共层，邮箱、签名这类只属于某台机器的单独放。之后到别的机器上，新建一台机器就能应用。
            </p>
            <PrimaryButton onClick={() => setImporting(true)}>从本机导入</PrimaryButton>
          </Card>
        )}

        <LayerList state={state} sshHosts={sshHosts} selected={machine} busy={busy} onSelect={select} run={run} />

        <Card className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-[15px] font-medium text-[var(--gs-text)]">{layerLabel(machine)}</h2>
            <PillTabs
              ariaLabel="查看方式"
              value={shown}
              onChange={setView}
              options={[
                { id: 'settings', label: '设置' },
                { id: 'files', label: '附属文件', count: layer.files.length },
                { id: 'source', label: '文件内容' },
                ...(machine ? [{ id: 'result' as const, label: '合并结果与导出' }] : []),
              ]}
            />
          </div>
          {machine ? (
            <MachineTargetBar
              key={`${machine}:${layer.target?.alias}`}
              state={state}
              layer={layer}
              sshHosts={sshHosts}
              busy={busy}
              applying={shown === 'apply'}
              sshLoaded={ssh !== null}
              onEditHost={(host) => setHostForm(editHostForm(host))}
              onApply={() => setView('apply')}
              run={run}
            />
          ) : (
            <p className="text-[13px] text-[var(--gs-text-2)]">
              {state.machines.length > 0
                ? `正在使用的机器：${state.machines.map((m) => m.machine).join('、')}。改完保存，再应用到上方标着「待应用」的机器。`
                : '还没有机器在用。新建一台机器，不加单独设置，就完全使用这里的设置。'}
            </p>
          )}
          {layer.problem && (
            <p role="alert" className="text-[13px] text-[var(--gs-danger-text)]">
              {layer.problem}。请在「文件内容」里修正。
            </p>
          )}
          {shown === 'files' && (
            <LayerFiles
              key={machine}
              layer={layer}
              common={machine ? state.common : undefined}
              busy={busy}
              run={run}
            />
          )}
          {shown === 'source' && <LayerSource key={version} layer={layer} busy={busy} run={run} />}
          {shown === 'result' && <ExportPanel key={version} machine={machine} onNotify={onNotify} />}
          {dirty && shown !== 'settings' && (
            <p className="text-[13px] text-[var(--gs-warn-text)]">
              「设置」里还有未保存的改动，这里用的是已保存的内容。
            </p>
          )}
        </Card>

        {shown === 'settings' && (
          <ProfileSettings
            key={machine}
            state={state}
            machine={machine}
            localGit={git}
            controller={drafts}
            onOpenFiles={openFiles}
            onSaved={reload}
            onRequestDiff={onRequestDiff}
          />
        )}
        {shown === 'apply' && layer.target && (
          <ApplyCard
            key={version}
            machine={machine}
            targetName={targetLabel(layer.target)}
            onRequestDiff={onRequestDiff}
            onApplied={() => {
              setView('settings');
              void reload();
            }}
            onUpToDate={() => void reload()}
            onClose={() => setView('settings')}
          />
        )}
      </div>

      {ssh && hostForm && (
        <HostEditor
          ssh={ssh}
          form={hostForm}
          onClose={() => setHostForm(null)}
          onRequestDiff={onRequestDiff}
          onSaved={() => void reload()}
        />
      )}
      {importing && (
        <ImportModal
          machines={state.machines.map((m) => m.machine)}
          initialMachine={localMachine(state)?.machine ?? (state.local.machine || state.suggested_name)}
          onClose={() => setImporting(false)}
          onImported={(next, name, count) => {
            setState(next);
            setImporting(false);
            if (name) select(name);
            onNotify('ok', `已导入 ${count} 项设置`);
          }}
        />
      )}
    </>
  );
};
