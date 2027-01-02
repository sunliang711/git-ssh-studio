import React, { useMemo, useState } from 'react';
import { ChevronDown, Trash2 } from 'lucide-react';
import type { GitFieldDef, GitModuleDef } from '../git/catalog';
import type { GitDrafts } from '../git/draftTypes';
import { fieldChanges, savedFields, withField } from '../git/fieldModel';
import { FieldRow } from '../git/FieldRow';
import type { PendingChange } from '../git/pending';
import { SettingsCard } from '../git/SettingsCard';
import type { GitTarget } from '../git/targets';
import type { GitDraftsController } from '../git/useGitDrafts';
import { FileSelectPill } from './FileSelectPill';
import { PathPickerButton } from './PathPickerButton';
import { ProfileFileButton } from './ProfileFileButton';
import {
  buildFileChoices,
  getTargetMeta,
  moveFieldBetweenTargets,
  resolveFieldAcrossScope,
  writeFieldToTarget,
} from './unifiedModel';

export interface UnifiedCardContext {
  allTargets: GitTarget[];
  scopeTargets: GitTarget[];
  stackIndexMap: Map<string, number>;
  defaultTarget: GitTarget;
  drafts: GitDrafts;
  controller: GitDraftsController;
  changes: PendingChange[];
  /** 只有 Git 档案页有：设置跟着档案走，要指向档案里的附属文件而不是本机路径。 */
  profile?: ProfileCardOptions;
}

export interface ProfileCardOptions {
  /** 附属文件在每台机器上的固定目录，以 / 结尾。 */
  fileDir: string;
  onOpenFiles: () => void;
}

interface UnifiedFieldListProps {
  module: GitModuleDef;
  ctx: UnifiedCardContext;
  onlyFields?: string[];
}

export const UnifiedFieldList: React.FC<UnifiedFieldListProps> = ({ module, ctx, onlyFields }) => {
  const { allTargets, scopeTargets, stackIndexMap, defaultTarget, drafts, controller, profile } = ctx;
  const [unsetOwners, setUnsetOwners] = useState<Record<string, string>>({});
  const [expandedLayers, setExpandedLayers] = useState<Record<string, boolean>>({});

  const targetMap = useMemo(() => new Map(allTargets.map((t) => [t.path, t])), [allTargets]);
  const fields = (module.fields || []).filter((f) => !onlyFields || onlyFields.includes(f.id));

  const renderField = (f: GitFieldDef) => {
    const preferred = unsetOwners[f.id];
    const fallbackPath = preferred && targetMap.has(preferred) ? preferred : defaultTarget.path;
    const state = resolveFieldAcrossScope(f.id, scopeTargets, stackIndexMap, drafts, fallbackPath);
    const ownerTarget = targetMap.get(state.ownerPath) ?? defaultTarget;
    const hasVal = state.value.trim() !== '';

    const choices = buildFileChoices(allTargets, stackIndexMap, (dest) => {
      if (dest.path === ownerTarget.path || !hasVal) return undefined;
      const existing = resolveFieldAcrossScope(f.id, [dest], stackIndexMap, drafts, dest.path).value;
      return existing ? `目标已有「${existing}」，切换将覆盖` : undefined;
    });

    const toggleLayers = () =>
      setExpandedLayers((prev) => ({ ...prev, [f.id]: !prev[f.id] }));

    const fileSelector = (
      <FileSelectPill
        ariaLabel={`选择 ${f.label} 的配置文件`}
        choices={choices}
        selectedPath={ownerTarget.path}
        hasValue={hasVal}
        prefix={hasVal ? undefined : '写入'}
        onSelect={(destPath) => {
          const dest = targetMap.get(destPath);
          if (!dest) return;
          if (!hasVal) {
            setUnsetOwners((prev) => ({ ...prev, [f.id]: destPath }));
            return;
          }
          moveFieldBetweenTargets(f.id, ownerTarget, dest, drafts, controller);
        }}
      />
    );

    const pathPicker = profile ? (
      f.pathKind === 'file' ? (
        <ProfileFileButton
          value={state.value}
          fallbackName={f.defaultFilename || f.key}
          profile={profile}
          onSelect={(p) => writeFieldToTarget(f.id, ownerTarget, p, drafts, controller)}
        />
      ) : undefined
    ) : f.pathKind ? (
      <PathPickerButton
        mode={f.pathKind}
        value={state.value}
        fallbackPath={f.placeholder}
        defaultFilename={f.defaultFilename}
        prompt={`选择${f.label}`}
        ariaLabel={`选择${f.label}`}
        onSelect={(p) => writeFieldToTarget(f.id, ownerTarget, p, drafts, controller)}
      />
    ) : undefined;

    return (
      <div key={f.id}>
        <FieldRow
          field={f}
          value={state.value}
          savedValue={state.savedValue}
          unsetLabel="未设置，按 Git 默认"
          extraAction={pathPicker}
          moveAction={fileSelector}
          onChange={(val) => writeFieldToTarget(f.id, ownerTarget, val, drafts, controller)}
        />
        {profile && state.overriddenLayers.length > 0 && (
          <p className="pb-2.5 text-[11px] text-[var(--gs-text-3)]">
            公共层的值是 <code className="text-[var(--gs-text-2)]">{state.overriddenLayers[0].value}</code>
            ，这台用自己的值；清空后改回公共层的值。
          </p>
        )}
        {!profile && state.overriddenLayers.length > 0 && (
          <div className="pb-2.5">
            <button
              type="button"
              onClick={toggleLayers}
              className="inline-flex items-center gap-1 rounded-full bg-[var(--gs-warn-bg)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--gs-warn-text)] hover:opacity-90"
            >
              <span>另有 {state.overriddenLayers.length} 个低优先级文件也设置了此项（已被覆盖）</span>
              <ChevronDown
                className={`h-3 w-3 transition-transform ${expandedLayers[f.id] ? 'rotate-180' : ''}`}
              />
            </button>
            {expandedLayers[f.id] && (
              <ul className="mt-1.5 space-y-1 rounded-lg border border-[var(--gs-border)] bg-[var(--gs-workspace)] p-2 text-[11px]">
                {state.overriddenLayers.map((layer) => {
                  const meta = getTargetMeta(layer.target, stackIndexMap);
                  return (
                    <li key={layer.target.path} className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[var(--gs-text-2)]">
                        {meta.badge ? `${meta.badge} ` : ''}
                        {meta.title}：
                        <code className="ml-1 text-[var(--gs-text)]">{layer.value}</code>
                      </span>
                      <button
                        type="button"
                        onClick={() => writeFieldToTarget(f.id, layer.target, '', drafts, controller)}
                        className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-[var(--gs-text-3)] hover:bg-[var(--gs-danger-bg)] hover:text-[var(--gs-danger-text)]"
                      >
                        <Trash2 className="h-3 w-3" />
                        清理旧值
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}
      </div>
    );
  };

  return <div className="divide-y divide-slate-800/70">{fields.map(renderField)}</div>;
};

export function modulePendingSummary(module: GitModuleDef, ctx: UnifiedCardContext): PendingChange | undefined {
  const matched = ctx.changes.filter(
    (c) => c.module === module.id && ctx.scopeTargets.some((t) => t.path === c.targetPath),
  );
  if (matched.length === 0) return undefined;
  return {
    module: module.id,
    targetPath: matched[0].targetPath,
    title: module.title,
    count: matched.reduce((sum, c) => sum + c.count, 0),
    issue: matched.find((c) => c.issue)?.issue,
  };
}

/** 「删除这些配置」作用的范围。档案里只删当前这一层：看着一台机器时不能把公共层也删掉。 */
export const clearTargets = (ctx: UnifiedCardContext): GitTarget[] =>
  ctx.profile ? [ctx.defaultTarget] : ctx.scopeTargets;

export function resetModuleFieldsInScope(
  module: GitModuleDef,
  ctx: UnifiedCardContext,
  mode: 'revert' | 'clear',
) {
  for (const target of mode === 'clear' ? clearTargets(ctx) : ctx.scopeTargets) {
    const saved = savedFields(target.entries);
    let fields = ctx.drafts.files[target.path]?.fields;
    for (const f of module.fields || []) {
      fields = withField(saved, fields, f.id, mode === 'revert' ? (saved[f.id] ?? '') : '');
    }
    ctx.controller.updateFile(target.path, { fields });
  }
}

export function hasSavedModuleFieldsInScope(module: GitModuleDef, ctx: UnifiedCardContext): boolean {
  return clearTargets(ctx).some((t) => {
    const saved = savedFields(t.entries);
    return (module.fields || []).some((f) => saved[f.id] !== undefined);
  });
}

export function scopeFieldChangesCount(module: GitModuleDef, ctx: UnifiedCardContext): number {
  let n = 0;
  for (const t of ctx.scopeTargets) {
    const saved = savedFields(t.entries);
    const changes = fieldChanges(saved, ctx.drafts.files[t.path]?.fields).filter((c) =>
      (module.fields || []).some((f) => f.id === c.id),
    );
    n += changes.length;
  }
  return n;
}

export const UnifiedFieldsCard: React.FC<UnifiedFieldListProps> = ({ module, ctx, onlyFields }) => {
  const pending = modulePendingSummary(module, ctx);
  const hasSaved = hasSavedModuleFieldsInScope(module, ctx);

  return (
    <SettingsCard
      module={module}
      pending={pending}
      onRevert={() => resetModuleFieldsInScope(module, ctx, 'revert')}
      onClear={hasSaved ? () => resetModuleFieldsInScope(module, ctx, 'clear') : undefined}
    >
      <UnifiedFieldList module={module} ctx={ctx} onlyFields={onlyFields} />
    </SettingsCard>
  );
};
