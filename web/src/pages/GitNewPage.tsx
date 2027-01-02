import React, { useMemo, useState } from 'react';
import { Save } from 'lucide-react';
import { api } from '../api/client';
import type { GitCategoryId } from '../components/git/catalog';
import { EffectiveCheck } from '../components/git/EffectiveCheck';
import { changeSummary, collectPending } from '../components/git/pending';
import { buildTargets, homeOf } from '../components/git/targets';
import type { GitDraftsController } from '../components/git/useGitDrafts';
import { ConfigFileStackBar } from '../components/gitnew/ConfigFileStackBar';
import { UnifiedSettings } from '../components/gitnew/UnifiedSettings';
import { useUnifiedContext } from '../components/gitnew/useUnifiedContext';
import { HeaderActions } from '../components/HeaderActions';
import { PageSkeleton } from '../components/PageSkeleton';
import { PrimaryButton } from '../components/ui/primitives';
import { useSessionState } from '../components/useSessionState';
import type { EditPreviewResponse, GitConfigFileSnapshot, GitOverview } from '../types/api';

interface GitNewPageProps {
  git: GitOverview | null;
  controller: GitDraftsController;
  onRequestDiff: (
    title: string,
    buildPreview: () => Promise<EditPreviewResponse>,
    applyCommit: () => Promise<EditPreviewResponse>,
  ) => void;
}

export const GitNewPage: React.FC<GitNewPageProps> = ({ git, ...props }) =>
  git ? <GitNewSettings git={git} {...props} /> : <PageSkeleton label="正在加载 Git 配置..." />;

const GitNewSettings: React.FC<GitNewPageProps & { git: GitOverview }> = ({
  git,
  controller,
  onRequestDiff,
}) => {
  const { drafts } = controller;
  const [category, setCategory] = useSessionState<GitCategoryId>('git_new.category', 'habits', {
    persist: true,
  });
  const [filterPath, setFilterPath] = useSessionState<string | null>('git_new.filter', null, {
    persist: true,
  });
  const [defaultTargetPath, setDefaultTargetPath] = useSessionState<string>(
    'git_new.defaultTarget',
    '',
    { persist: true },
  );
  const [extraSnapshots, setExtraSnapshots] = useState<Record<string, GitConfigFileSnapshot>>({});

  const targets = useMemo(
    () => buildTargets(git, drafts, true, extraSnapshots),
    [git, drafts, extraSnapshots],
  );
  const { changes, count, payload } = useMemo(
    () =>
      collectPending(git, drafts, targets, {
        allowExternalPaths: true,
        allowGlobalIdentityMove: true,
      }),
    [git, drafts, targets],
  );
  const view = useUnifiedContext({ git, targets, controller, changes, filterPath, defaultTargetPath });

  const save = () => {
    const summary = `Git：${changeSummary(changes)}`;
    onRequestDiff(
      `保存 ${count} 处改动`,
      () => api.saveGitBatch({ ...payload, summary, dry_run: true }),
      async () => {
        const res = await api.saveGitBatch({ ...payload, summary, dry_run: false });
        controller.markSaved(drafts);
        return res;
      },
    );
  };

  return (
    <>
      {count > 0 && (
        <HeaderActions>
          <PrimaryButton onClick={save}>
            <Save className="h-3.5 w-3.5" />
            预览修改 ({count})
          </PrimaryButton>
        </HeaderActions>
      )}

      <div className="space-y-4">
        <ConfigFileStackBar
          git={git}
          targets={targets}
          filterPath={view.filteredTarget?.path ?? null}
          defaultTargetPath={view.defaultStackTarget.path}
          changes={changes}
          controller={controller}
          onFilterChange={setFilterPath}
          onDefaultTargetChange={setDefaultTargetPath}
          onPreloadSnapshot={(snap) =>
            setExtraSnapshots((prev) => ({ ...prev, [snap.path]: snap }))
          }
        />

        <UnifiedSettings
          git={git}
          targets={targets}
          view={view}
          count={count}
          category={category}
          onCategoryChange={setCategory}
          onFilterChange={setFilterPath}
          identityExtra={<EffectiveCheck home={homeOf(git)} hasUnsaved={count > 0} />}
          onSave={save}
        />
      </div>
    </>
  );
};
