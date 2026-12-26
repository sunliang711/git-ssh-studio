import React from 'react';
import type { GitModuleDef } from './catalog';
import { AddButton, EmptyHint, inputClass, RemoveButton } from '../controls';
import type { ListDraft } from './draftTypes';
import type { DirRow } from './listModels';
import type { PendingChange } from './pending';
import { SettingsCard } from './SettingsCard';
import { useListDraft } from './useListDraft';

interface PathListCardProps {
  module: GitModuleDef;
  pending?: PendingChange;
  draft: ListDraft<DirRow> | undefined;
  parseSaved: () => DirRow[];
  /** 变化时重新读取已保存内容 */
  source: unknown;
  addLabel: string;
  emptyHint: string;
  placeholder: string;
  extraActions?: (add: (path: string) => void, rows: DirRow[]) => React.ReactNode;
  renderRowAction?: (row: DirRow) => React.ReactNode;
  onChange: (next: ListDraft<DirRow> | undefined) => void;
}

/** 内容只是一组路径的设置：信任的目录、公共配置文件。 */
export const PathListCard: React.FC<PathListCardProps> = ({
  module,
  pending,
  draft,
  parseSaved,
  source,
  addLabel,
  emptyHint,
  placeholder,
  extraActions,
  renderRowAction,
  onChange,
}) => {
  const list = useListDraft(draft, parseSaved, [source], onChange);
  const add = (path: string) => list.add({ path });

  return (
    <SettingsCard
      module={module}
      pending={pending}
      onRevert={list.revert}
      onClear={list.clear}
      actions={
        <>
          {extraActions?.(add, list.rows)}
          <AddButton onClick={() => add('')}>{addLabel}</AddButton>
        </>
      }
    >
      {list.rows.length === 0 ? (
        <EmptyHint>{emptyHint}</EmptyHint>
      ) : (
        <div className="space-y-2">
          {list.rows.map((r) => (
            <div key={r.id} className="flex items-center gap-2">
              <input
                aria-label="路径"
                value={r.path}
                onChange={(e) => list.update(r.id, { path: e.target.value })}
                placeholder={placeholder}
                className={inputClass}
              />
              {renderRowAction?.(r)}
              <RemoveButton label={`删除 ${r.path}`} onClick={() => list.remove(r.id)} />
            </div>
          ))}
        </div>
      )}
    </SettingsCard>
  );
};
