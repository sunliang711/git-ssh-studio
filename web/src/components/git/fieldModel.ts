import type { GitConfigEntry, GitConfigOp } from '../../types/api';
import { findField } from './catalog';
import type { FileDraft } from './draftTypes';

export type FieldValues = Record<string, string>;
type FieldDraft = FileDraft['fields'];

/** 已保存的单值配置：字段 id（小写 section.key）→ 值，重复时以最后一个为准，与 Git 一致。 */
export function savedFields(entries: GitConfigEntry[]): FieldValues {
  const map: FieldValues = {};
  for (const e of entries) {
    if (!e.subsection) map[`${e.section.toLowerCase()}.${e.key.toLowerCase()}`] = e.value;
  }
  return map;
}

export function fieldValue(saved: FieldValues, draft: FieldDraft, id: string): string {
  const pending = draft?.[id];
  return (pending === undefined ? saved[id] : pending) ?? '';
}

/** 写入一个字段的新值；空值表示删除，改回原值则不再算作改动。 */
export function withField(saved: FieldValues, draft: FieldDraft, id: string, value: string): FieldDraft {
  const next = { ...draft };
  if (value === (saved[id] ?? '')) delete next[id];
  else next[id] = value === '' ? null : value;
  return Object.keys(next).length > 0 ? next : undefined;
}

export interface FieldChange {
  id: string;
  op: GitConfigOp;
}

export function fieldChanges(saved: FieldValues, draft: FieldDraft): FieldChange[] {
  const changes: FieldChange[] = [];
  for (const [id, raw] of Object.entries(draft || {})) {
    const def = findField(id)?.field;
    if (!def) continue;
    const value = (raw ?? '').trim();
    const before = saved[id];
    if (value === (before ?? '')) continue;
    if (!value && before === undefined) continue;
    const { section, key } = def;
    changes.push({ id, op: value ? { action: 'set', section, key, value } : { action: 'delete', section, key } });
  }
  return changes;
}

export function isEmail(value: string): boolean {
  return /^[^\s@<>]+@[^\s@<>]+$/.test(value.trim());
}
