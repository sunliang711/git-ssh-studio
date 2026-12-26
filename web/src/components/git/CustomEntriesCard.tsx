import React from 'react';
import type { FileCardProps } from './cardTypes';
import { AddButton, EmptyHint, inputClass, RemoveButton } from '../controls';
import { customModel } from './listModels';
import { MoveTargetMenu } from './MoveTargetMenu';
import { customEntriesOf } from './pending';
import { SettingsCard } from './SettingsCard';
import { useListDraft } from './useListDraft';

const COLUMNS = [
  { key: 'section', label: '配置段', placeholder: 'color' },
  { key: 'subsection', label: '子段（可空）', placeholder: '' },
  { key: 'key', label: '名称', placeholder: 'ui' },
  { key: 'value', label: '值', placeholder: 'auto' },
] as const;

const GRID =
  'grid grid-cols-2 gap-2 @xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.6fr)_auto]';

export const CustomEntriesCard: React.FC<FileCardProps> = ({ module, target, draft, pending, onChange, moveCtx }) => {
  const list = useListDraft(
    draft.custom,
    () => customModel.parse(customEntriesOf(target)),
    [target.entries],
    (custom) => onChange({ custom }),
  );

  return (
    <SettingsCard
      module={module}
      pending={pending}
      onRevert={list.revert}
      actions={
        <AddButton onClick={() => list.add({ section: '', subsection: '', key: '', value: '' })}>新增设置</AddButton>
      }
    >
      {list.rows.length === 0 ? (
        <EmptyHint>没有其他设置。例如配置段 advice、名称 detachedHead、值 false</EmptyHint>
      ) : (
        <div className="space-y-2">
          <div className={`${GRID} hidden text-[11px] text-slate-400 @xl:grid`} aria-hidden>
            {COLUMNS.map((c) => (
              <span key={c.key}>{c.label}</span>
            ))}
            <span className="w-8" />
          </div>
          {list.rows.map((r) => (
            <div key={r.id} className={`${GRID} items-center`}>
              {COLUMNS.map((c) => (
                <input
                  key={c.key}
                  aria-label={c.label}
                  value={r[c.key]}
                  onChange={(e) => list.update(r.id, { [c.key]: e.target.value })}
                  placeholder={c.placeholder}
                  className={inputClass}
                />
              ))}
              <div className="flex items-center gap-1.5">
                {moveCtx && r.section.trim() && r.key.trim() && (
                  <MoveTargetMenu
                    ariaLabel={`移动 ${[r.section, r.subsection, r.key].filter(Boolean).join('.')}`}
                    destinations={moveCtx.destinations(target.path)}
                    onMove={(destPath) =>
                      moveCtx.moveListRow(
                        'custom',
                        customModel,
                        target,
                        r,
                        destPath,
                        (a, b) =>
                          a.section.trim().toLowerCase() === b.section.trim().toLowerCase() &&
                          a.subsection.trim() === b.subsection.trim() &&
                          a.key.trim().toLowerCase() === b.key.trim().toLowerCase(),
                      )
                    }
                  />
                )}
                <RemoveButton
                  label={`删除 ${[r.section, r.subsection, r.key].filter(Boolean).join('.')}`}
                  onClick={() => list.remove(r.id)}
                />
              </div>
            </div>
          ))}
        </div>
      )}
    </SettingsCard>
  );
};
