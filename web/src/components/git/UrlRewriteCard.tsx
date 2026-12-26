import React from 'react';
import { Select } from '../Select';
import type { FileCardProps } from './cardTypes';
import { AddButton, EmptyHint, inputClass, Labeled, RemoveButton, SmallButton } from '../controls';
import { urlModel } from './listModels';
import { MoveTargetMenu } from './MoveTargetMenu';
import { SettingsCard } from './SettingsCard';
import { useListDraft } from './useListDraft';

const TEMPLATES = [
  { label: 'GitHub 改走 SSH', matchPrefix: 'https://github.com/', targetBase: 'git@github.com:' },
  { label: 'GitLab 改走 SSH', matchPrefix: 'https://gitlab.com/', targetBase: 'git@gitlab.com:' },
];

export const UrlRewriteCard: React.FC<FileCardProps> = ({ module, target, draft, pending, onChange, moveCtx }) => {
  const list = useListDraft(
    draft.urls,
    () => urlModel.parse(target.entries),
    [target.entries],
    (urls) => onChange({ urls }),
  );
  const templates = TEMPLATES.filter((t) => !list.rows.some((r) => r.matchPrefix.trim() === t.matchPrefix));

  return (
    <SettingsCard
      module={module}
      pending={pending}
      onRevert={list.revert}
      onClear={list.clear}
      actions={
        <>
          {templates.map((t) => (
            <SmallButton
              key={t.label}
              title={`${t.matchPrefix} → ${t.targetBase}`}
              onClick={() => list.add({ mode: 'insteadOf', matchPrefix: t.matchPrefix, targetBase: t.targetBase })}
            >
              {t.label}
            </SmallButton>
          ))}
          <AddButton onClick={() => list.add({ mode: 'insteadOf', matchPrefix: '', targetBase: '' })}>
            新增替换
          </AddButton>
        </>
      }
    >
      {list.rows.length === 0 ? (
        <EmptyHint>还没有替换规则</EmptyHint>
      ) : (
        <div className="space-y-2">
          {list.rows.map((r) => (
            <div
              key={r.id}
              className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-2 rounded-lg border border-slate-800 bg-slate-950/50 p-3 @xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1.2fr)_minmax(0,1fr)_auto]"
            >
              <Labeled label="地址开头是" className="col-span-2 @xl:col-span-1">
                <input
                  aria-label="原来的地址开头"
                  value={r.matchPrefix}
                  onChange={(e) => list.update(r.id, { matchPrefix: e.target.value })}
                  placeholder="https://github.com/"
                  className={inputClass}
                />
              </Labeled>
              <Labeled label="换成" className="col-span-2 @xl:col-span-1">
                <input
                  aria-label="换成的地址开头"
                  value={r.targetBase}
                  onChange={(e) => list.update(r.id, { targetBase: e.target.value })}
                  placeholder="git@github.com:"
                  className={inputClass}
                />
              </Labeled>
              <Labeled label="什么时候换">
                <Select
                  ariaLabel="什么时候换"
                  value={r.mode}
                  onChange={(mode) => list.update(r.id, { mode: mode as typeof r.mode })}
                  options={[
                    { value: 'insteadOf', label: '拉取和推送' },
                    { value: 'pushInsteadOf', label: '只在推送时' },
                  ]}
                />
              </Labeled>
              <div className="flex items-center gap-1.5">
                {moveCtx && r.matchPrefix.trim() && r.targetBase.trim() && (
                  <MoveTargetMenu
                    ariaLabel="移动地址替换规则"
                    destinations={moveCtx.destinations(target.path)}
                    onMove={(destPath) =>
                      moveCtx.moveListRow(
                        'urls',
                        urlModel,
                        target,
                        r,
                        destPath,
                        (a, b) =>
                          a.mode === b.mode &&
                          a.targetBase.trim() === b.targetBase.trim() &&
                          a.matchPrefix.trim() === b.matchPrefix.trim(),
                      )
                    }
                  />
                )}
                <RemoveButton label="删除这条替换" onClick={() => list.remove(r.id)} />
              </div>
            </div>
          ))}
        </div>
      )}
    </SettingsCard>
  );
};
