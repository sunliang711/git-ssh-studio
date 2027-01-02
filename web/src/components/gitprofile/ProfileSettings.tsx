import React, { useMemo, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { gitProfileApi } from '../../api/client';
import type { EditPreviewResponse, GitOverview, GitProfileState } from '../../types/api';
import { SmallButton } from '../controls';
import type { GitCategoryId } from '../git/catalog';
import { EffectiveCheck } from '../git/EffectiveCheck';
import { changeSummary, collectPending } from '../git/pending';
import { homeOf } from '../git/targets';
import type { GitDraftsController } from '../git/useGitDrafts';
import { UnifiedSettings } from '../gitnew/UnifiedSettings';
import { useUnifiedContext } from '../gitnew/useUnifiedContext';
import { useSessionState } from '../useSessionState';
import { layerPath, profileOverview, profileTargets, toSettingsPayload } from './profileGit';
import { FILE_REF_PREFIX, localMachine } from './profileModel';

interface ProfileSettingsProps {
  state: GitProfileState;
  machine: string;
  /** 本机的 Git 总览，用来列出可选的公钥和检查仓库身份。 */
  localGit: GitOverview | null;
  controller: GitDraftsController;
  onOpenFiles: () => void;
  onSaved: () => Promise<void>;
  onRequestDiff: (
    title: string,
    buildPreview: () => Promise<EditPreviewResponse>,
    applyCommit: () => Promise<EditPreviewResponse>,
  ) => void;
}

/** 档案的设置：每一项写进公共层或机器层。 */
export const ProfileSettings: React.FC<ProfileSettingsProps> = ({
  state,
  machine,
  localGit,
  controller,
  onOpenFiles,
  onSaved,
  onRequestDiff,
}) => {
  const { drafts } = controller;
  const [category, setCategory] = useSessionState<GitCategoryId>('git_profiles.category', 'habits', {
    persist: true,
  });
  const [filterPath, setFilterPath] = useState<string | null>(null);

  const git = useMemo(() => profileOverview(state, machine, localGit), [state, machine, localGit]);
  const targets = useMemo(() => profileTargets(git, drafts, machine), [git, drafts, machine]);
  const { changes, count, payload } = useMemo(
    () => collectPending(git, drafts, targets),
    [git, drafts, targets],
  );
  const profile = useMemo(() => ({ fileDir: FILE_REF_PREFIX, onOpenFiles }), [onOpenFiles]);
  const view = useUnifiedContext({
    git,
    targets,
    controller,
    changes,
    filterPath,
    defaultTargetPath: layerPath(machine),
    profile,
  });

  // 检查的是本机已经装上的配置，所以只在对应本机的机器里显示。
  const mine = localMachine(state);
  const identityCheck = localGit && mine?.machine === machine && (
    <EffectiveCheck home={homeOf(localGit)} pending={count > 0 || mine.target?.status !== 'current'} />
  );

  const save = () =>
    onRequestDiff(
      `保存档案：${changeSummary(changes)}`,
      async () => gitProfileApi.saveSettings({ ...toSettingsPayload(state, machine, payload), dry_run: true }),
      async () => {
        const res = await gitProfileApi.saveSettings({
          ...toSettingsPayload(state, machine, payload),
          dry_run: false,
        });
        controller.markSaved(drafts);
        await onSaved();
        return res;
      },
    );

  return (
    <div className="space-y-4">
      {view.filteredTarget ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-[16px] bg-[var(--gs-input)] px-4 py-2.5 text-[13px] text-[var(--gs-text)]">
          <span>正在改「{view.filteredTarget.title}」这个身份的设置</span>
          <SmallButton onClick={() => setFilterPath(null)}>
            <ArrowLeft className="h-3.5 w-3.5" />
            返回{machine || '公共层'}
          </SmallButton>
        </div>
      ) : (
        machine && (
          <p className="text-[13px] text-[var(--gs-text-2)]">
            这里列出 {machine} 实际会用到的全部设置。标着「公共层」的改动会影响所有机器；只想改这一台，先把它换成「
            {machine}」。
          </p>
        )
      )}
      <UnifiedSettings
        git={git}
        targets={targets}
        view={view}
        count={count}
        category={category}
        onCategoryChange={setCategory}
        onFilterChange={setFilterPath}
        identityExtra={identityCheck}
        onSave={save}
      />
    </div>
  );
};
