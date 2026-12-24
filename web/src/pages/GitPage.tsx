import React, { useEffect, useMemo, useState } from 'react';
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
import { collectPending, type PendingChange } from '../components/git/pending';
import { PresetBar } from '../components/git/PresetBar';
import { SaveBar } from '../components/git/SaveBar';
import { TargetPicker } from '../components/git/TargetPicker';
import { buildTargets, homeOf } from '../components/git/targets';
import type { GitDraftsController } from '../components/git/useGitDrafts';
import { PageSkeleton } from '../components/PageSkeleton';
import { scrollToElement } from '../components/scrollTo';
import { useSessionState } from '../components/useSessionState';

interface GitPageProps {
  git: GitOverview | null;
  controller: GitDraftsController;
  onRequestDiff: (
    title: string,
    buildPreview: () => Promise<EditPreviewResponse>,
    applyCommit: () => Promise<EditPreviewResponse>,
  ) => void;
}

export const GitPage: React.FC<GitPageProps> = ({ git, ...props }) =>
  git ? <GitSettings git={git} {...props} /> : <PageSkeleton label="正在加载 Git 配置..." />;

const GitSettings: React.FC<GitPageProps & { git: GitOverview }> = ({ git, controller, onRequestDiff }) => {
  const { drafts } = controller;
  const [category, setCategory] = useSessionState<GitCategoryId>('git.category', 'identity', { persist: true });
  const [selectedPath, setSelectedPath] = useSessionState('git.target', '', { persist: true });
  const [query, setQuery] = useState('');
  const [jumpTo, setJumpTo] = useState<GitModuleId | null>(null);

  const targets = useMemo(() => buildTargets(git, drafts), [git, drafts]);
  const { changes, count, payload } = useMemo(() => collectPending(git, drafts, targets), [git, drafts, targets]);
  const target = targets.find((t) => t.path === selectedPath) ?? targets[0];

  useEffect(() => {
    if (!jumpTo) return;
    scrollToElement(document.getElementById(`git-${jumpTo}`));
    setJumpTo(null);
  }, [jumpTo]);

  const jump = (module: GitModuleId, targetPath: string) => {
    setQuery('');
    setCategory(getModuleCategory(module));
    if (module !== 'identity') setSelectedPath(targetPath);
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
    .filter((id) => target.isGlobal || !getModuleDef(id).globalOnly)
    .map((id) => ({ id, match: searching ? searchModule(getModuleDef(id), query) : 'all' }))
    .filter((card) => card.match !== null);
  const showsIdentity = cards.some((c) => c.id === 'identity');
  const showsFileCards = cards.some((c) => c.id !== 'identity');

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold text-slate-100">Git 配置</h1>
        <p className="mt-1 text-sm text-slate-400">改完后在底部一起预览、一起保存，保存前会自动备份。</p>
      </div>

      <div className="grid gap-6 lg:grid-cols-[10rem_minmax(0,1fr)]">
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

        <div className="@container min-w-0 space-y-4">
          {showsIdentity && (
            <>
              <IdentityPanel
                git={git}
                targets={targets}
                changes={changes}
                controller={controller}
                onOpenSigning={(path) => jump('signing', path)}
              />
              <EffectiveCheck home={homeOf(git)} hasUnsaved={count > 0} />
            </>
          )}
          {showsFileCards && (
            <TargetPicker targets={targets} selected={target.path} changes={changes} onSelect={setSelectedPath} />
          )}
          {category === 'habits' && !searching && (
            <PresetBar
              target={target}
              draft={drafts.files[target.path] || {}}
              onChange={(patch) => controller.updateFile(target.path, patch)}
            />
          )}
          {cards.map(({ id, match }) =>
            id === 'identity' ? null : (
              <ModuleCard
                key={`${target.path}-${id}`}
                id={id}
                git={git}
                target={target}
                changes={changes}
                controller={controller}
                onlyFields={Array.isArray(match) ? match : undefined}
              />
            ),
          )}
          {cards.length === 0 && (
            <p className="rounded-xl border border-dashed border-slate-700 px-4 py-8 text-center text-xs text-slate-400">
              没有找到「{query.trim()}」。不在列表里的配置项，可以到「高级 › 其他设置」里自己新增。
            </p>
          )}
        </div>
      </div>

      <SaveBar
        count={count}
        changes={changes}
        onJump={(c) => jump(c.module, c.targetPath)}
        onDiscard={controller.discard}
        onSave={save}
      />
    </div>
  );
};
