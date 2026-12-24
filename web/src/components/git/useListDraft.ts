import { useMemo } from 'react';
import type { ListDraft } from './draftTypes';
import { newRowId, nextListDraft } from './listModels';

/** 列表类卡片的增删改：没有草稿时显示已保存的内容，一改动就生成草稿。 */
export function useListDraft<T extends { id: string }>(
  draft: ListDraft<T> | undefined,
  parseSaved: () => T[],
  deps: unknown[],
  onChange: (next: ListDraft<T> | undefined) => void,
) {
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const saved = useMemo(parseSaved, deps);
  const rows = draft?.rows ?? saved;
  const setRows = (next: T[]) => onChange(nextListDraft(draft, saved, next));

  return {
    rows,
    add: (row: Omit<T, 'id'>) => setRows([...rows, { ...row, id: newRowId() } as T]),
    update: (id: string, patch: Partial<T>) => setRows(rows.map((r) => (r.id === id ? { ...r, ...patch } : r))),
    remove: (id: string) => setRows(rows.filter((r) => r.id !== id)),
    revert: () => onChange(undefined),
    /** 没有已保存内容时为 undefined，卡片就不显示“删除这些配置”。 */
    clear: saved.length > 0 && rows.length > 0 ? () => setRows([]) : undefined,
  };
}
