import React from 'react';
import type { FileCardProps } from './cardTypes';
import { POPULAR_ALIASES } from './catalog';
import { AddButton, EmptyHint, inputClass, RemoveButton, SmallButton } from '../controls';
import { aliasModel } from './listModels';
import { MoveTargetMenu } from './MoveTargetMenu';
import { SettingsCard } from './SettingsCard';
import { useListDraft } from './useListDraft';

export const AliasCard: React.FC<FileCardProps> = ({ module, target, draft, pending, onChange, moveCtx }) => {
  const list = useListDraft(
    draft.alias,
    () => aliasModel.parse(target.entries),
    [target.entries],
    (alias) => onChange({ alias }),
  );
  const names = new Set(list.rows.map((r) => r.name.trim().toLowerCase()));
  const suggestions = POPULAR_ALIASES.filter((p) => !names.has(p.name));

  return (
    <SettingsCard
      module={module}
      pending={pending}
      onRevert={list.revert}
      onClear={list.clear}
      actions={<AddButton onClick={() => list.add({ name: '', command: '' })}>新增别名</AddButton>}
    >
      {suggestions.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          <span className="text-slate-400">常用：</span>
          {suggestions.map((p) => (
            <SmallButton
              key={p.name}
              className="px-2! py-0.5! text-[11px]!"
              title={`git ${p.command}`}
              onClick={() => list.add({ name: p.name, command: p.command })}
            >
              + {p.name}（{p.desc}）
            </SmallButton>
          ))}
        </div>
      )}
      {list.rows.length === 0 ? (
        <EmptyHint>还没有别名，点上面的常用别名就能加一条</EmptyHint>
      ) : (
        <div className="space-y-2">
          {list.rows.map((r) => (
            <div key={r.id} className="flex items-center gap-2">
              <input
                aria-label="别名"
                value={r.name}
                onChange={(e) => list.update(r.id, { name: e.target.value })}
                placeholder="lg"
                className={`${inputClass} max-w-28 @xl:max-w-40`}
              />
              <input
                aria-label={`${r.name || '别名'}对应的命令`}
                value={r.command}
                onChange={(e) => list.update(r.id, { command: e.target.value })}
                placeholder="log --oneline --graph"
                className={inputClass}
              />
              {moveCtx && r.name.trim() && r.command.trim() && (
                <MoveTargetMenu
                  ariaLabel={`移动别名 ${r.name}`}
                  destinations={moveCtx.destinations(target.path)}
                  onMove={(destPath) =>
                    moveCtx.moveListRow(
                      'alias',
                      aliasModel,
                      target,
                      r,
                      destPath,
                      (a, b) => a.name.trim().toLowerCase() === b.name.trim().toLowerCase(),
                    )
                  }
                />
              )}
              <RemoveButton label={`删除别名 ${r.name}`} onClick={() => list.remove(r.id)} />
            </div>
          ))}
        </div>
      )}
    </SettingsCard>
  );
};
