import React from 'react';
import { ComboInput, type ComboOption } from '../ComboInput';
import type { FileCardProps } from './cardTypes';
import { AddButton, EmptyHint, inputClass, Labeled, RemoveButton } from '../controls';
import { collapseHome } from '../collapseHome';
import { credentialModel } from './listModels';
import { MoveTargetMenu } from './MoveTargetMenu';
import { SettingsCard } from './SettingsCard';
import { homeOf } from './targets';
import { useListDraft } from './useListDraft';

const HELPERS: ComboOption[] = [
  { value: 'osxkeychain', description: '存进 macOS 钥匙串（推荐）' },
  { value: '!gh auth git-credential', description: '使用 GitHub CLI 的登录状态' },
  { value: 'cache --timeout=3600', description: '只在内存里记一小时' },
  { value: 'store', description: '明文存在 ~/.git-credentials，不推荐' },
];

export const CredentialCard: React.FC<FileCardProps> = ({ module, git, target, draft, pending, onChange, moveCtx }) => {
  const list = useListDraft(
    draft.credentials,
    () => credentialModel.parse(target.entries),
    [target.entries],
    (credentials) => onChange({ credentials }),
  );
  const home = homeOf(git);

  return (
    <SettingsCard
      module={module}
      pending={pending}
      onRevert={list.revert}
      onClear={list.clear}
      actions={<AddButton onClick={() => list.add({ host: '', helper: 'osxkeychain' })}>新增方式</AddButton>}
    >
      {list.rows.length === 0 ? (
        <EmptyHint>这个文件没有设置凭证存放方式</EmptyHint>
      ) : (
        <div className="space-y-2">
          {list.rows.map((r) => (
            <div
              key={r.id}
              className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-2 rounded-lg border border-slate-800 bg-slate-950/50 p-3 @xl:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)_auto]"
            >
              <Labeled label="用于哪个网站" className="col-span-2 @xl:col-span-1">
                <input
                  aria-label="用于哪个网站"
                  value={r.host}
                  onChange={(e) => list.update(r.id, { host: e.target.value })}
                  placeholder="所有网站"
                  className={inputClass}
                />
              </Labeled>
              <Labeled label="存放方式 (helper)">
                <ComboInput
                  ariaLabel="存放方式"
                  value={r.helper}
                  onChange={(helper) => list.update(r.id, { helper })}
                  options={HELPERS}
                  showAllOnExactMatch
                  placeholder="留空 = 不使用上一层的设置"
                />
              </Labeled>
              <div className="flex items-center gap-1.5">
                {moveCtx && (
                  <MoveTargetMenu
                    ariaLabel="移动凭证设置"
                    destinations={moveCtx.destinations(target.path)}
                    onMove={(destPath) =>
                      moveCtx.moveListRow('credentials', credentialModel, target, r, destPath)
                    }
                  />
                )}
                <RemoveButton label="删除这条凭证设置" onClick={() => list.remove(r.id)} />
              </div>
            </div>
          ))}
        </div>
      )}
      {target.isGlobal && git.credential_helpers.length > 0 && (
        <details className="text-[11px] text-slate-400">
          <summary className="cursor-pointer hover:text-slate-200">
            本机目前依次使用 {git.credential_helpers.length} 种方式，看看分别来自哪里
          </summary>
          <ul className="mt-2 space-y-1">
            {git.credential_helpers.map((h, i) => (
              <li key={`${h.origin}-${i}`} className="flex flex-wrap justify-between gap-2">
                <code className="text-slate-200">{h.helper || '（空，不使用上一层的设置）'}</code>
                <span className="break-all text-slate-500">{collapseHome(h.origin, home)}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </SettingsCard>
  );
};
