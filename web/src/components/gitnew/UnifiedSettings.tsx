import React, { useEffect, useMemo, useState } from 'react';
import { KeyRound } from 'lucide-react';
import type { GitOverview } from '../../types/api';
import {
  getModuleCategory,
  getModuleDef,
  GIT_CATEGORIES,
  searchModule,
  type GitCategoryId,
  type GitModuleId,
} from '../git/catalog';
import { CategoryNav } from '../git/CategoryNav';
import { IdentityPanel } from '../git/IdentityPanel';
import { SaveBar } from '../git/SaveBar';
import { SIGNING_MODE_LABELS } from '../git/signingOptions';
import type { GitTarget } from '../git/targets';
import { scrollToElement } from '../scrollTo';
import { Card, IconBox, SecondaryButton } from '../ui/primitives';
import { PresetCards } from './PresetCards';
import { UnifiedModuleCard } from './UnifiedModuleCard';
import { buildFileChoices, movesRowHint, resolveSigningAcrossScope } from './unifiedModel';
import type { UnifiedView } from './useUnifiedContext';

interface UnifiedSettingsProps {
  git: GitOverview;
  targets: GitTarget[];
  view: UnifiedView;
  count: number;
  category: GitCategoryId;
  onCategoryChange: (id: GitCategoryId) => void;
  onFilterChange: (path: string | null) => void;
  /** 身份分类右侧的附加卡片。 */
  identityExtra?: React.ReactNode;
  onSave: () => void;
}

/** 按分类列出全部 Git 设置：「Git 配置 (New)」和「Git 档案」共用，区别只在于写进哪些文件。 */
export const UnifiedSettings: React.FC<UnifiedSettingsProps> = ({
  git,
  targets,
  view,
  count,
  category,
  onCategoryChange,
  onFilterChange,
  identityExtra,
  onSave,
}) => {
  const { ctx, stackTargets, filteredTarget } = view;
  const { controller, changes, drafts, scopeTargets, stackIndexMap, defaultTarget, profile } = ctx;
  const [query, setQuery] = useState('');
  const [jumpTo, setJumpTo] = useState<GitModuleId | null>(null);

  useEffect(() => {
    if (!jumpTo) return;
    scrollToElement(document.getElementById(`git-${jumpTo}`));
    setJumpTo(null);
  }, [jumpTo]);

  const jump = (module: GitModuleId) => {
    setQuery('');
    if (module === 'includes') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    onCategoryChange(getModuleCategory(module));
    setJumpTo(module);
  };

  const searching = query.trim() !== '';
  const allowGlobalOnly = !filteredTarget || filteredTarget.rules.length === 0;
  const cards = GIT_CATEGORIES.filter((c) => searching || c.id === category)
    .flatMap((c) => c.modules)
    .filter((id) => id !== 'includes')
    .filter((id) => allowGlobalOnly || !getModuleDef(id).globalOnly)
    .map((id) => ({ id, match: searching ? searchModule(getModuleDef(id), query) : 'all' }))
    .filter((card) => card.match !== null);

  const ruleFileChoices = useMemo(
    () => buildFileChoices(stackTargets, stackIndexMap, movesRowHint),
    [stackTargets, stackIndexMap],
  );
  const signing = useMemo(
    () => resolveSigningAcrossScope(scopeTargets, drafts, defaultTarget),
    [scopeTargets, drafts, defaultTarget],
  );
  const signingActive = signing.values.mode !== 'inherit' && signing.values.mode !== 'disabled';

  return (
    <div className="space-y-4">
      <CategoryNav
        active={category}
        query={query}
        changes={changes}
        onSelect={(id) => {
          setQuery('');
          onCategoryChange(id);
        }}
        onQueryChange={setQuery}
      />

      {!searching && category === 'identity' ? (
        <div
          className={`grid grid-cols-1 gap-4 ${
            profile ? '' : 'xl:grid-cols-[minmax(0,1.05fr)_minmax(0,0.95fr)]'
          }`}
        >
          <div className="@container min-w-0 space-y-4">
            <UnifiedModuleCard id="identity" git={git} ctx={ctx} />
            <IdentityPanel
              git={git}
              targets={targets}
              changes={changes}
              controller={controller}
              onOpenSigning={(path) => {
                onFilterChange(path);
                jump('signing');
              }}
              rulesOnly
              ruleFileChoices={ruleFileChoices}
              defaultSourceFile={defaultTarget.path}
              stackTargets={stackTargets}
              profileFileDir={profile?.fileDir}
            />
          </div>

          <div className="min-w-0 space-y-4">
            {identityExtra}
            <Card>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-[15px] font-medium text-[var(--gs-text)]">提交签名</h2>
                  <p className="mt-1 text-[13px] text-[var(--gs-text-2)]">
                    {signingActive
                      ? `已开启：${SIGNING_MODE_LABELS[signing.values.mode] ?? signing.values.mode}`
                      : '当前提交不会附带签名。'}
                  </p>
                </div>
                <IconBox size="sm" tone="key">
                  <KeyRound className="h-4 w-4" />
                </IconBox>
              </div>
              <p className="mt-3 text-[13px] text-[var(--gs-text-2)]">
                在签名页直接配置 SSH、1Password 或 GnuPG，并在右上角选择
                {profile ? '放在哪一层' : '要保存到哪个配置文件'}。
              </p>
              <div className="mt-4">
                <SecondaryButton onClick={() => jump('signing')}>
                  <KeyRound className="h-3.5 w-3.5" />
                  设置签名
                </SecondaryButton>
              </div>
            </Card>
          </div>
        </div>
      ) : (
        <div className="@container min-w-0 space-y-4">
          {category === 'habits' && !searching && <PresetCards ctx={ctx} />}
          <div
            className={
              category === 'signing' && !searching && !profile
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
        onJump={(c) => {
          // 某个身份的签名只在筛选到它时才看得到。
          const identity = c.module === 'signing' && !stackTargets.some((t) => t.path === c.targetPath);
          if (identity) onFilterChange(c.targetPath);
          else if (filteredTarget && c.targetPath && filteredTarget.path !== c.targetPath) onFilterChange(null);
          jump(c.module);
        }}
        onDiscard={controller.discard}
        onSave={onSave}
      />
    </div>
  );
};
