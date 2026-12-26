import React, { useEffect, useMemo, useState } from 'react';
import { KeyRound, Save } from 'lucide-react';
import { api } from '../api/client';
import type { EditPreviewResponse, GitOverview } from '../types/api';
import { CategoryNav } from '../components/git/CategoryNav';
import {
  getModuleCategory,
  getModuleDef,
  GIT_CATEGORIES,
  searchModule,
  type GitCategoryId,
  type GitModuleId,
} from '../components/git/catalog';
import { EffectiveCheck } from '../components/git/EffectiveCheck';
import { IdentityPanel } from '../components/git/IdentityPanel';
import { ModuleCard } from '../components/git/ModuleCard';
import { createMoveContext } from '../components/git/moveOps';
import { collectPending, type PendingChange } from '../components/git/pending';
import { PresetBar } from '../components/git/PresetBar';
import { SaveBar } from '../components/git/SaveBar';
import { SIGNING_MODE_LABELS } from '../components/git/signingOptions';
import { buildTargets, homeOf } from '../components/git/targets';
import type { GitDraftsController } from '../components/git/useGitDrafts';
import { ConfigFileStackBar } from '../components/gitnew/ConfigFileStackBar';
import { HeaderActions } from '../components/HeaderActions';
import { PageSkeleton } from '../components/PageSkeleton';
import { scrollToElement } from '../components/scrollTo';
import { Card, IconBox, PrimaryButton, SecondaryButton } from '../components/ui/primitives';
import { useSessionState } from '../components/useSessionState';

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
  const [selectedPath, setSelectedPath] = useSessionState('git_new.target', '', { persist: true });
  const [query, setQuery] = useState('');
  const [jumpTo, setJumpTo] = useState<GitModuleId | null>(null);

  const targets = useMemo(() => buildTargets(git, drafts, true), [git, drafts]);
  const { changes, count, payload } = useMemo(
    () =>
      collectPending(git, drafts, targets, {
        allowExternalPaths: true,
        allowGlobalIdentityMove: true,
      }),
    [git, drafts, targets],
  );
  const moveCtx = useMemo(
    () => createMoveContext(git, targets, drafts, controller),
    [git, targets, drafts, controller],
  );

  const target =
    targets.find((t) => t.path === selectedPath) ??
    targets.find((t) => t.isGlobal) ??
    targets[0];

  useEffect(() => {
    if (!jumpTo) return;
    scrollToElement(document.getElementById(`git-${jumpTo}`));
    setJumpTo(null);
  }, [jumpTo]);

  const jump = (module: GitModuleId, targetPath: string) => {
    setQuery('');
    if (module === 'includes') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    setCategory(getModuleCategory(module));
    if (targetPath) setSelectedPath(targetPath);
    setJumpTo(module);
  };

  const save = () => {
    const titles = changes.map((c: PendingChange) => c.title);
    const summary = `Git：${titles.slice(0, 3).join('、')}${titles.length > 3 ? ` 等 ${titles.length} 项` : ''}`;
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

  const searching = query.trim() !== '';
  const cards = GIT_CATEGORIES.filter((c) => searching || c.id === category)
    .flatMap((c) => c.modules)
    .filter((id) => id !== 'includes')
    .filter((id) => target.isGlobal || !getModuleDef(id).globalOnly)
    .map((id) => ({ id, match: searching ? searchModule(getModuleDef(id), query) : 'all' }))
    .filter((card) => card.match !== null);
  const isIdentityTab = !searching && category === 'identity';

  const signingActive = git.signing.commit_gpg_sign && git.signing.mode !== 'disabled';
  const signingModeLabel =
    git.signing.mode === 'custom'
      ? '自定义'
      : SIGNING_MODE_LABELS[git.signing.mode] ?? git.signing.mode;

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
          selectedPath={target.path}
          changes={changes}
          controller={controller}
          onSelect={setSelectedPath}
        />

        <CategoryNav
          active={category}
          query={query}
          changes={changes}
          onSelect={(id) => {
            setQuery('');
            setCategory(id);
          }}
          onQueryChange={setQuery}
        />

        {isIdentityTab ? (
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1.05fr)_minmax(0,0.95fr)]">
            <div className="@container min-w-0 space-y-4">
              <ModuleCard
                id="identity"
                git={git}
                target={target}
                changes={changes}
                controller={controller}
                moveCtx={moveCtx}
              />
              <IdentityPanel
                git={git}
                targets={targets}
                changes={changes}
                controller={controller}
                onOpenSigning={(path) => jump('signing', path)}
                rulesOnly
              />
            </div>

            <div className="min-w-0 space-y-4">
              <EffectiveCheck home={homeOf(git)} hasUnsaved={count > 0} />

              <Card>
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="text-[15px] font-medium text-[var(--gs-text)]">提交签名</h2>
                    <p className="mt-1 text-[13px] text-[var(--gs-text-2)]">
                      {signingActive ? `已开启：${signingModeLabel}` : '当前提交不会附带签名。'}
                    </p>
                  </div>
                  <IconBox size="sm" tone="key">
                    <KeyRound className="h-4 w-4" />
                  </IconBox>
                </div>
                <p className="mt-3 text-[13px] text-[var(--gs-text-2)]">
                  在当前选中的配置文件中设置 SSH、1Password 或 GnuPG 签名，也可一键移动到其他文件。
                </p>
                <div className="mt-4">
                  <SecondaryButton onClick={() => jump('signing', target.path)}>
                    <KeyRound className="h-3.5 w-3.5" />
                    设置签名
                  </SecondaryButton>
                </div>
              </Card>
            </div>
          </div>
        ) : (
          <div className="@container min-w-0 space-y-4">
            {category === 'habits' && !searching && (
              <PresetBar
                target={target}
                draft={drafts.files[target.path] || {}}
                onChange={(patch) => controller.updateFile(target.path, patch)}
              />
            )}
            <div
              className={
                category === 'signing' && !searching
                  ? 'grid grid-cols-1 gap-4 xl:grid-cols-2'
                  : 'space-y-4'
              }
            >
              {cards.map(({ id, match }) => (
                <ModuleCard
                  key={`${target.path}-${id}`}
                  id={id}
                  git={git}
                  target={target}
                  changes={changes}
                  controller={controller}
                  onlyFields={Array.isArray(match) ? match : undefined}
                  moveCtx={moveCtx}
                />
              ))}
            </div>
            {cards.length === 0 && (
              <div className="gs-card px-4 py-10 text-center text-[13px] text-[var(--gs-text-3)]">
                没有找到「{query.trim()}」。不在列表里的配置项，可以到「高级 › 其他设置」里自己新增。
              </div>
            )}
          </div>
        )}

        <SaveBar
          count={count}
          changes={changes}
          onJump={(c) => jump(c.module, c.targetPath)}
          onDiscard={controller.discard}
          onSave={save}
        />
      </div>
    </>
  );
};
