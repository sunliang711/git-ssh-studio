import React, { useEffect, useMemo, useState } from 'react';
import { Check, KeyRound, Save, Sparkles } from 'lucide-react';
import { api } from '../api/client';
import type { EditPreviewResponse, GitConfigFileSnapshot, GitOverview } from '../types/api';
import { SmallButton } from '../components/controls';
import { CategoryNav } from '../components/git/CategoryNav';
import {
  findField,
  getModuleCategory,
  getModuleDef,
  GIT_CATEGORIES,
  GIT_PRESETS,
  searchModule,
  type GitCategoryId,
  type GitModuleId,
} from '../components/git/catalog';
import { EffectiveCheck } from '../components/git/EffectiveCheck';
import { savedFields, withField } from '../components/git/fieldModel';
import { IdentityPanel } from '../components/git/IdentityPanel';
import { collectPending, type PendingChange } from '../components/git/pending';
import { SaveBar } from '../components/git/SaveBar';
import { SIGNING_MODE_LABELS } from '../components/git/signingOptions';
import { buildTargets, homeOf } from '../components/git/targets';
import type { GitDraftsController } from '../components/git/useGitDrafts';
import { ConfigFileStackBar } from '../components/gitnew/ConfigFileStackBar';
import { type UnifiedCardContext } from '../components/gitnew/UnifiedFieldList';
import { UnifiedModuleCard } from '../components/gitnew/UnifiedModuleCard';
import {
  buildFileChoices,
  getScopeTargets,
  resolveFieldAcrossScope,
  resolveSigningAcrossScope,
} from '../components/gitnew/unifiedModel';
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
  const [filterPath, setFilterPath] = useSessionState<string | null>('git_new.filter', null, {
    persist: true,
  });
  const [defaultTargetPath, setDefaultTargetPath] = useSessionState<string>(
    'git_new.defaultTarget',
    '',
    { persist: true },
  );
  const [query, setQuery] = useState('');
  const [jumpTo, setJumpTo] = useState<GitModuleId | null>(null);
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

  const { stackTargets, scopeTargets, stackIndexMap, filteredTarget } = useMemo(
    () => getScopeTargets(git, targets, drafts, filterPath),
    [git, targets, drafts, filterPath],
  );

  const activeFilterPath = filteredTarget ? filteredTarget.path : null;
  const defaultStackTarget =
    stackTargets.find((t) => t.path === defaultTargetPath) ??
    stackTargets.find((t) => t.isGlobal) ??
    stackTargets[0] ??
    targets[0];
  const effectiveDefaultTarget = filteredTarget ?? defaultStackTarget;

  const selectableTargets = useMemo(
    () =>
      filteredTarget && filteredTarget.rules.length > 0
        ? [filteredTarget, ...stackTargets]
        : stackTargets,
    [filteredTarget, stackTargets],
  );

  const ctx: UnifiedCardContext = useMemo(
    () => ({
      allTargets: selectableTargets,
      scopeTargets,
      stackIndexMap,
      defaultTarget: effectiveDefaultTarget,
      drafts,
      controller,
      changes,
    }),
    [selectableTargets, scopeTargets, stackIndexMap, effectiveDefaultTarget, drafts, controller, changes],
  );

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
    if (activeFilterPath && targetPath && activeFilterPath !== targetPath) {
      setFilterPath(null);
    }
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
  const allowGlobalOnly = !filteredTarget || filteredTarget.rules.length === 0;
  const cards = GIT_CATEGORIES.filter((c) => searching || c.id === category)
    .flatMap((c) => c.modules)
    .filter((id) => id !== 'includes')
    .filter((id) => allowGlobalOnly || !getModuleDef(id).globalOnly)
    .map((id) => ({ id, match: searching ? searchModule(getModuleDef(id), query) : 'all' }))
    .filter((card) => card.match !== null);
  const isIdentityTab = !searching && category === 'identity';

  const ruleFileChoices = useMemo(
    () => buildFileChoices(stackTargets, stackIndexMap),
    [stackTargets, stackIndexMap],
  );

  const signingState = useMemo(
    () => resolveSigningAcrossScope(scopeTargets, drafts, effectiveDefaultTarget),
    [scopeTargets, drafts, effectiveDefaultTarget],
  );
  const signingActive =
    signingState.values.mode !== 'inherit' && signingState.values.mode !== 'disabled';
  const signingModeLabel = SIGNING_MODE_LABELS[signingState.values.mode] ?? signingState.values.mode;

  const applyPreset = (missing: [string, string][]) => {
    const saved = savedFields(effectiveDefaultTarget.entries);
    const nextFields = missing.reduce(
      (acc, [id, v]) => withField(saved, acc, id, v),
      drafts.files[effectiveDefaultTarget.path]?.fields,
    );
    controller.updateFile(effectiveDefaultTarget.path, { fields: nextFields });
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
          filterPath={activeFilterPath}
          defaultTargetPath={defaultStackTarget.path}
          changes={changes}
          controller={controller}
          onFilterChange={setFilterPath}
          onDefaultTargetChange={setDefaultTargetPath}
          onPreloadSnapshot={(snap) =>
            setExtraSnapshots((prev) => ({ ...prev, [snap.path]: snap }))
          }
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
              <UnifiedModuleCard id="identity" git={git} ctx={ctx} />
              <IdentityPanel
                git={git}
                targets={targets}
                changes={changes}
                controller={controller}
                onOpenSigning={(path) => {
                  setFilterPath(path);
                  jump('signing', path);
                }}
                rulesOnly
                ruleFileChoices={ruleFileChoices}
                defaultSourceFile={effectiveDefaultTarget.path}
                stackTargets={stackTargets}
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
                  在签名页直接配置 SSH、1Password 或 GnuPG，并在右上角选择要保存到哪个配置文件。
                </p>
                <div className="mt-4">
                  <SecondaryButton onClick={() => jump('signing', signingState.activeTarget.path)}>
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
              <div className="grid gap-3 @xl:grid-cols-2">
                {GIT_PRESETS.map((preset) => {
                  const missing = Object.entries(preset.values).filter(
                    ([id, v]) =>
                      resolveFieldAcrossScope(
                        id,
                        scopeTargets,
                        stackIndexMap,
                        drafts,
                        effectiveDefaultTarget.path,
                      ).value !== v,
                  );
                  return (
                    <div
                      key={preset.id}
                      className="flex items-start justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900/40 p-4"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-slate-100">{preset.title}</div>
                        <p className="mt-0.5 text-[11px] leading-relaxed text-slate-400">
                          {preset.description}
                        </p>
                      </div>
                      {missing.length === 0 ? (
                        <span className="inline-flex shrink-0 items-center gap-1 py-1.5 text-xs text-emerald-300">
                          <Check className="h-3.5 w-3.5" />
                          已是推荐值
                        </span>
                      ) : (
                        <SmallButton
                          className="shrink-0"
                          title={`将填入「${effectiveDefaultTarget.isGlobal ? '主配置' : effectiveDefaultTarget.title}」：\n${missing
                            .map(([id, v]) => `${findField(id)?.field.label}：${v}`)
                            .join('\n')}`}
                          onClick={() => applyPreset(missing)}
                        >
                          <Sparkles className="h-3.5 w-3.5 text-amber-400" />
                          填入 {missing.length} 项
                        </SmallButton>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
            <div
              className={
                category === 'signing' && !searching
                  ? 'grid grid-cols-1 gap-4 xl:grid-cols-2'
                  : 'space-y-4'
              }
            >
              {cards.map(({ id, match }) => (
                <UnifiedModuleCard
                  key={id}
                  id={id}
                  git={git}
                  ctx={ctx}
                  onlyFields={Array.isArray(match) ? match : undefined}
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
