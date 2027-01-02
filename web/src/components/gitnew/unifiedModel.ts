import type { GitOverview } from '../../types/api';
import type { FileDraft, GitDrafts, ListDraft } from '../git/draftTypes';
import { fieldValue, savedFields, withField } from '../git/fieldModel';
import { newRowId, nextListDraft, type ListModel } from '../git/listModels';
import { mergeSigning, parseSigning, withSigning, type SigningValues } from '../git/signingModel';
import { currentStack, type GitTarget } from '../git/targets';
import type { GitDraftsController } from '../git/useGitDrafts';
import type { FileChoice } from './FileSelectPill';

export type ListDraftKey = 'alias' | 'urls' | 'hostRules' | 'credentials' | 'safeDirs' | 'custom';

export interface FieldLayer {
  target: GitTarget;
  stackIndex: number;
  value: string;
  savedValue: string | undefined;
}

export interface UnifiedFieldState {
  fieldId: string;
  value: string;
  savedValue: string | undefined;
  activeLayer?: FieldLayer;
  overriddenLayers: FieldLayer[];
  /** 当前拥有此配置的文件（若尚未设置，则为默认写入目标）。 */
  ownerPath: string;
  dirty: boolean;
}

export interface AggregatedRow<T extends { id: string }> {
  target: GitTarget;
  row: T;
  savedRows: T[];
}

export interface UnifiedSigningState {
  activeTarget: GitTarget;
  overriddenTargets: GitTarget[];
  hasAnyValues: boolean;
  values: SigningValues;
  saved: SigningValues;
}

export function getTargetMeta(
  target: GitTarget,
  stackIndexMap: Map<string, number>,
): { badge?: string; title: string } {
  if (target.layerLabel) return { title: target.layerLabel };
  const idx = stackIndexMap.get(target.path);
  if (target.isGlobal) {
    return { badge: idx !== undefined ? `#${idx + 1}` : undefined, title: '主配置' };
  }
  if (target.rules.length > 0) {
    return { badge: '条件', title: target.title };
  }
  const baseName = target.displayPath.split('/').filter(Boolean).pop() || target.title;
  return { badge: idx !== undefined ? `#${idx + 1}` : undefined, title: baseName };
}

export function buildFileChoices(
  targets: GitTarget[],
  stackIndexMap: Map<string, number>,
  hintFor?: (target: GitTarget) => string | undefined,
): FileChoice[] {
  return targets.map((t) => {
    const { badge, title } = getTargetMeta(t, stackIndexMap);
    return {
      path: t.path,
      badge,
      title,
      displayPath: t.displayPath,
      hint: hintFor?.(t),
      isLayer: Boolean(t.layerLabel),
    };
  });
}

/** 从公共层换到某台机器时，只在这台另设一份，公共层的值留给其他机器。 */
export const keepsSource = (from: GitTarget, to: GitTarget) =>
  Boolean(from.layerLabel && to.layerLabel && from.isGlobal);

/** 列表里的一条和身份规则换层是移动，不像单个设置那样给公共层留一份。 */
export const movesRowHint = (to: GitTarget) =>
  to.layerLabel && !to.isGlobal ? '从公共层换过来后，其他机器不再有这一条' : undefined;

/** 根据当前是「全部文件」还是「筛选单文件」，得到参与聚合编辑的无条件/目标文件集合。 */
export function getScopeTargets(
  git: GitOverview,
  targets: GitTarget[],
  drafts: GitDrafts,
  filterPath: string | null,
): {
  stackTargets: GitTarget[];
  scopeTargets: GitTarget[];
  stackIndexMap: Map<string, number>;
  filteredTarget: GitTarget | null;
} {
  const stack = currentStack(git, drafts);
  const stackIndexMap = new Map(stack.map((s, i) => [s.path, i]));
  const targetMap = new Map(targets.map((t) => [t.path, t]));
  const stackTargets = stack
    .map((s) => targetMap.get(s.path))
    .filter((t): t is GitTarget => Boolean(t));
  const filteredTarget = filterPath ? targetMap.get(filterPath) ?? null : null;
  const scopeTargets = filteredTarget ? [filteredTarget] : stackTargets;
  return { stackTargets, scopeTargets, stackIndexMap, filteredTarget };
}

export function resolveFieldAcrossScope(
  fieldId: string,
  scopeTargets: GitTarget[],
  stackIndexMap: Map<string, number>,
  drafts: GitDrafts,
  fallbackTargetPath: string,
): UnifiedFieldState {
  const layers: FieldLayer[] = [];
  let anyDirty = false;
  for (const target of scopeTargets) {
    const saved = savedFields(target.entries);
    const val = fieldValue(saved, drafts.files[target.path]?.fields, fieldId);
    const savedVal = saved[fieldId];
    if (val.trim() !== (savedVal ?? '').trim()) anyDirty = true;
    if (val.trim() !== '') {
      layers.push({
        target,
        stackIndex: stackIndexMap.get(target.path) ?? 0,
        value: val,
        savedValue: savedVal,
      });
    }
  }
  const activeLayer = layers.at(-1);
  const overriddenLayers = layers.slice(0, -1);
  const ownerPath = activeLayer?.target.path ?? fallbackTargetPath;

  return {
    fieldId,
    value: activeLayer?.value ?? '',
    savedValue: activeLayer?.savedValue,
    activeLayer,
    overriddenLayers,
    ownerPath,
    dirty: anyDirty,
  };
}

export function writeFieldToTarget(
  fieldId: string,
  target: GitTarget,
  value: string,
  drafts: GitDrafts,
  controller: GitDraftsController,
) {
  const saved = savedFields(target.entries);
  controller.updateFile(target.path, {
    fields: withField(saved, drafts.files[target.path]?.fields, fieldId, value),
  });
}

export function moveFieldBetweenTargets(
  fieldId: string,
  fromTarget: GitTarget,
  toTarget: GitTarget,
  drafts: GitDrafts,
  controller: GitDraftsController,
) {
  if (fromTarget.path === toTarget.path) return;
  const fromSaved = savedFields(fromTarget.entries);
  const fromDraftFields = drafts.files[fromTarget.path]?.fields;
  const currentValue = fieldValue(fromSaved, fromDraftFields, fieldId);
  if (!currentValue.trim()) return;

  if (!keepsSource(fromTarget, toTarget)) {
    controller.updateFile(fromTarget.path, {
      fields: withField(fromSaved, fromDraftFields, fieldId, ''),
    });
  }
  const toSaved = savedFields(toTarget.entries);
  controller.updateFile(toTarget.path, {
    fields: withField(toSaved, drafts.files[toTarget.path]?.fields, fieldId, currentValue),
  });
}

export function aggregateListRows<T extends { id: string }>(
  key: ListDraftKey,
  model: ListModel<T>,
  scopeTargets: GitTarget[],
  drafts: GitDrafts,
  parseTarget?: (target: GitTarget) => T[],
): AggregatedRow<T>[] {
  const out: AggregatedRow<T>[] = [];
  for (const target of scopeTargets) {
    const savedRows = parseTarget ? parseTarget(target) : model.parse(target.entries);
    const listDraft = drafts.files[target.path]?.[key] as ListDraft<T> | undefined;
    const rows = listDraft?.rows ?? savedRows;
    for (const row of rows) {
      out.push({ target, row, savedRows });
    }
  }
  return out;
}

export function updateListInTarget<T extends { id: string }>(
  key: ListDraftKey,
  model: ListModel<T>,
  target: GitTarget,
  drafts: GitDrafts,
  controller: GitDraftsController,
  mutate: (rows: T[]) => T[],
  parseTarget?: (target: GitTarget) => T[],
) {
  const saved = parseTarget ? parseTarget(target) : model.parse(target.entries);
  const listDraft = drafts.files[target.path]?.[key] as ListDraft<T> | undefined;
  const current = listDraft?.rows ?? saved;
  const next = mutate(current);
  controller.updateFile(target.path, {
    [key]: nextListDraft(listDraft, saved, next),
  } as Partial<FileDraft>);
}

export function moveListRowBetweenTargets<T extends { id: string }>(
  key: ListDraftKey,
  model: ListModel<T>,
  fromTarget: GitTarget,
  toTarget: GitTarget,
  row: T,
  drafts: GitDrafts,
  controller: GitDraftsController,
  matchSame?: (existing: T, incoming: T) => boolean,
  parseTarget?: (target: GitTarget) => T[],
) {
  if (fromTarget.path === toTarget.path) return;
  updateListInTarget(
    key,
    model,
    fromTarget,
    drafts,
    controller,
    (rows) => rows.filter((r) => r.id !== row.id),
    parseTarget,
  );
  updateListInTarget(
    key,
    model,
    toTarget,
    drafts,
    controller,
    (rows) => {
      const cloned: T = { ...row, id: newRowId() };
      const idx = matchSame ? rows.findIndex((r) => matchSame(r, cloned)) : -1;
      if (idx >= 0) {
        return rows.map((r, i) => (i === idx ? { ...cloned, id: r.id } : r));
      }
      return [...rows, cloned];
    },
    parseTarget,
  );
}

export function hasSigningConfig(values: SigningValues): boolean {
  return (
    values.mode !== 'inherit' ||
    Boolean(values.signingKey) ||
    values.tagSign ||
    Boolean(values.allowedFile) ||
    Boolean(values.gpgProgram)
  );
}

export function resolveSigningAcrossScope(
  scopeTargets: GitTarget[],
  drafts: GitDrafts,
  fallbackTarget: GitTarget,
): UnifiedSigningState {
  const configured: { target: GitTarget; values: SigningValues; saved: SigningValues }[] = [];
  for (const target of scopeTargets) {
    const saved = parseSigning(target.entries);
    const values = mergeSigning(saved, drafts.files[target.path]?.signing);
    if (hasSigningConfig(values)) {
      configured.push({ target, values, saved });
    }
  }
  const winner = configured.at(-1);
  if (winner) {
    return {
      activeTarget: winner.target,
      overriddenTargets: configured.slice(0, -1).map((c) => c.target),
      hasAnyValues: true,
      values: winner.values,
      saved: winner.saved,
    };
  }
  const saved = parseSigning(fallbackTarget.entries);
  const values = mergeSigning(saved, drafts.files[fallbackTarget.path]?.signing);
  return {
    activeTarget: fallbackTarget,
    overriddenTargets: [],
    hasAnyValues: false,
    values,
    saved,
  };
}

export function clearSigningInTarget(
  target: GitTarget,
  drafts: GitDrafts,
  controller: GitDraftsController,
) {
  const saved = parseSigning(target.entries);
  controller.updateFile(target.path, {
    signing: withSigning(saved, drafts.files[target.path]?.signing, {
      mode: 'inherit',
      signingKey: '',
      sshProgram: '',
      gpgProgram: '',
      tagSign: false,
      allowedFile: '',
    }),
  });
}

export function moveSigningBetweenTargets(
  fromTarget: GitTarget,
  toTarget: GitTarget,
  drafts: GitDrafts,
  controller: GitDraftsController,
) {
  if (fromTarget.path === toTarget.path) return;
  const fromSaved = parseSigning(fromTarget.entries);
  const fromValues = mergeSigning(fromSaved, drafts.files[fromTarget.path]?.signing);
  if (!keepsSource(fromTarget, toTarget)) clearSigningInTarget(fromTarget, drafts, controller);

  const toSaved = parseSigning(toTarget.entries);
  controller.updateFile(toTarget.path, {
    signing: withSigning(toSaved, drafts.files[toTarget.path]?.signing, {
      mode: fromValues.mode,
      signingKey: fromValues.signingKey,
      sshProgram: fromValues.sshProgram,
      gpgProgram: fromValues.gpgProgram,
      tagSign: fromValues.tagSign,
      allowedFile: fromValues.allowedFile,
    }),
  });
}
