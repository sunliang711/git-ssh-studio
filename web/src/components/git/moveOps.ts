import type { GitOverview } from '../../types/api';
import type { FileDraft, GitDrafts, ListDraft } from './draftTypes';
import { fieldValue, savedFields, withField } from './fieldModel';
import { newRowId, nextListDraft, type ListModel } from './listModels';
import type { MoveDestination } from './MoveTargetMenu';
import { mergeSigning, parseSigning, withSigning } from './signingModel';
import { currentStack, type GitTarget } from './targets';
import type { GitDraftsController } from './useGitDrafts';

export type ListDraftKey = 'alias' | 'urls' | 'hostRules' | 'credentials' | 'safeDirs' | 'custom';

export interface FieldResolution {
  overriddenBy?: string;
  inheritedLabel: string;
}

export interface MoveContext {
  destinations: (currentPath: string, hintFor?: (dest: GitTarget) => string | undefined) => MoveDestination[];
  fieldResolution: (currentPath: string, fieldId: string) => FieldResolution;
  fieldHintFor: (fieldId: string) => (dest: GitTarget) => string | undefined;
  moveField: (source: GitTarget, fieldId: string, destPath: string) => void;
  moveListRow: <T extends { id: string }>(
    key: ListDraftKey,
    model: ListModel<T>,
    source: GitTarget,
    row: T,
    destPath: string,
    matchSame?: (existing: T, incoming: T) => boolean,
  ) => void;
  moveSigning: (source: GitTarget, destPath: string) => void;
}

function targetLabel(target: GitTarget, stackIndexMap: Map<string, number>): { title: string; badge?: string } {
  const idx = stackIndexMap.get(target.path);
  if (target.isGlobal) {
    return {
      title: '主配置',
      badge: idx !== undefined ? `#${idx + 1}` : undefined,
    };
  }
  if (target.rules.length > 0) {
    return {
      title: target.title,
      badge: '条件',
    };
  }
  const baseName = target.displayPath.split('/').filter(Boolean).pop() || target.title;
  return {
    title: baseName,
    badge: idx !== undefined ? `#${idx + 1}` : undefined,
  };
}

export function createMoveContext(
  git: GitOverview,
  targets: GitTarget[],
  drafts: GitDrafts,
  controller: GitDraftsController,
): MoveContext {
  const stack = currentStack(git, drafts);
  const stackIndexMap = new Map(stack.map((s, i) => [s.path, i]));
  const targetMap = new Map(targets.map((t) => [t.path, t]));

  const currentFieldVal = (target: GitTarget, fieldId: string): string => {
    const saved = savedFields(target.entries);
    return fieldValue(saved, drafts.files[target.path]?.fields, fieldId).trim();
  };

  const destinations = (
    currentPath: string,
    hintFor?: (dest: GitTarget) => string | undefined,
  ): MoveDestination[] =>
    targets
      .filter((t) => t.path !== currentPath)
      .map((t) => {
        const { title, badge } = targetLabel(t, stackIndexMap);
        return {
          path: t.path,
          title,
          displayPath: t.displayPath,
          badge,
          hint: hintFor?.(t),
        };
      });

  const fieldResolution = (currentPath: string, fieldId: string): FieldResolution => {
    const entries = stack
      .map((item, idx) => {
        const t = targetMap.get(item.path);
        if (!t) return null;
        const val = currentFieldVal(t, fieldId);
        if (!val) return null;
        const { title } = targetLabel(t, stackIndexMap);
        return { idx, path: item.path, label: `#${idx + 1} ${title}`, val };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    const curIdx = stackIndexMap.get(currentPath);
    const winner = entries.at(-1);

    if (curIdx !== undefined) {
      const overriddenBy = winner && winner.idx > curIdx ? winner.label : undefined;
      const prev = entries.filter((e) => e.idx < curIdx).at(-1);
      return {
        overriddenBy,
        inheritedLabel: prev ? `沿用 ${prev.label}：${prev.val}` : '未设置，按 Git 默认',
      };
    }

    return {
      inheritedLabel: winner ? `沿用 ${winner.label}：${winner.val}` : '未设置，按 Git 默认',
    };
  };

  const fieldHintFor = (fieldId: string) => (dest: GitTarget) => {
    const existing = currentFieldVal(dest, fieldId);
    return existing ? `目标已有值「${existing}」，移过去将覆盖` : undefined;
  };

  const moveField = (source: GitTarget, fieldId: string, destPath: string) => {
    const dest = targetMap.get(destPath);
    if (!dest) return;
    const sourceSaved = savedFields(source.entries);
    const destSaved = savedFields(dest.entries);
    const sourceDraftFields = drafts.files[source.path]?.fields;
    const destDraftFields = drafts.files[dest.path]?.fields;
    const val = fieldValue(sourceSaved, sourceDraftFields, fieldId);
    if (!val.trim()) return;

    controller.updateFile(source.path, {
      fields: withField(sourceSaved, sourceDraftFields, fieldId, ''),
    });
    controller.updateFile(dest.path, {
      fields: withField(destSaved, destDraftFields, fieldId, val),
    });
  };

  const moveListRow = <T extends { id: string }>(
    key: ListDraftKey,
    model: ListModel<T>,
    source: GitTarget,
    row: T,
    destPath: string,
    matchSame?: (existing: T, incoming: T) => boolean,
  ) => {
    const dest = targetMap.get(destPath);
    if (!dest) return;

    const getDraft = (path: string) => drafts.files[path]?.[key] as ListDraft<T> | undefined;

    const srcSaved = model.parse(source.entries);
    const srcDraft = getDraft(source.path);
    const srcRows = srcDraft?.rows ?? srcSaved;
    const nextSrcRows = srcRows.filter((r) => r.id !== row.id);

    const dstSaved = model.parse(dest.entries);
    const dstDraft = getDraft(dest.path);
    const dstRows = dstDraft?.rows ?? dstSaved;
    const cloned: T = { ...row, id: newRowId() };
    const existingIdx = matchSame ? dstRows.findIndex((r) => matchSame(r, cloned)) : -1;
    const nextDstRows =
      existingIdx >= 0
        ? dstRows.map((r, i) => (i === existingIdx ? { ...cloned, id: r.id } : r))
        : [...dstRows, cloned];

    controller.updateFile(source.path, {
      [key]: nextListDraft(srcDraft, srcSaved, nextSrcRows),
    } as Partial<FileDraft>);
    controller.updateFile(dest.path, {
      [key]: nextListDraft(dstDraft, dstSaved, nextDstRows),
    } as Partial<FileDraft>);
  };

  const moveSigning = (source: GitTarget, destPath: string) => {
    const dest = targetMap.get(destPath);
    if (!dest) return;
    const srcSaved = parseSigning(source.entries);
    const srcDraft = drafts.files[source.path]?.signing;
    const srcValues = mergeSigning(srcSaved, srcDraft);

    const dstSaved = parseSigning(dest.entries);
    const dstDraft = drafts.files[dest.path]?.signing;

    controller.updateFile(source.path, {
      signing: withSigning(srcSaved, srcDraft, {
        mode: 'inherit',
        signingKey: '',
        sshProgram: '',
        gpgProgram: '',
        tagSign: false,
        allowedFile: '',
      }),
    });
    controller.updateFile(dest.path, {
      signing: withSigning(dstSaved, dstDraft, {
        mode: srcValues.mode,
        signingKey: srcValues.signingKey,
        sshProgram: srcValues.sshProgram,
        gpgProgram: srcValues.gpgProgram,
        tagSign: srcValues.tagSign,
        allowedFile: srcValues.allowedFile,
      }),
    });
  };

  return {
    destinations,
    fieldResolution,
    fieldHintFor,
    moveField,
    moveListRow,
    moveSigning,
  };
}
