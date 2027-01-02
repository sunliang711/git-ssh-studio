import React from 'react';
import type { GitOverview } from '../../types/api';
import { AddButton, EmptyHint, inputClass, Labeled, RemoveButton, SmallButton } from '../controls';
import type { GitModuleDef } from '../git/catalog';
import { parseSigners, type SignerRow } from '../git/listModels';
import { SettingsCard } from '../git/SettingsCard';
import { useListDraft } from '../git/useListDraft';
import type { UnifiedCardContext } from './UnifiedFieldList';

interface UnifiedAllowedSignersCardProps {
  module: GitModuleDef;
  git: GitOverview;
  ctx: UnifiedCardContext;
}

export const UnifiedAllowedSignersCard: React.FC<UnifiedAllowedSignersCardProps> = ({
  module,
  git,
  ctx,
}) => {
  const { drafts, controller, changes } = ctx;
  const list = useListDraft(
    drafts.signers,
    () => parseSigners(git),
    [git.allowed_signers],
    (signers) => controller.updateShared({ signers }),
  );

  const principal = git.global_user.email;
  const candidates = [
    ...git.one_password_keys.map((k) => ({
      label: k.source === '1password-agent' ? `1Password ${k.comment || ''}` : '1Password 公钥',
      line: k.public_key_line || k.value,
    })),
    ...git.local_pub_keys.map((k) => ({ label: k.value, line: k.public_key_line || '' })),
  ]
    .map(({ label, line }) => {
      const [key_type, public_key, ...comment] = line.trim().split(/\s+/);
      return { label: label.trim(), key_type, public_key, comment: comment.join(' ') };
    })
    .filter((c) => c.public_key && !list.rows.some((r) => r.public_key.trim() === c.public_key));

  return (
    <SettingsCard
      module={module}
      pending={changes.find((c) => c.module === 'allowed_signers')}
      onRevert={list.revert}
      actions={
        <AddButton
          onClick={() =>
            list.add({ principal, key_type: 'ssh-ed25519', public_key: '', comment: '' })
          }
        >
          新增签名者
        </AddButton>
      }
    >
      {candidates.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          <span className="text-slate-400">本机的公钥：</span>
          {candidates.map((c) => (
            <SmallButton
              key={c.public_key}
              className="px-2! py-0.5! text-[11px]!"
              onClick={() =>
                list.add({
                  principal,
                  key_type: c.key_type,
                  public_key: c.public_key,
                  comment: c.comment,
                })
              }
            >
              + {c.label}
            </SmallButton>
          ))}
        </div>
      )}

      {list.rows.length === 0 ? (
        <EmptyHint>列表是空的，本机验证签名时不会认任何人</EmptyHint>
      ) : (
        <div className="space-y-2">
          {list.rows.map((r: SignerRow) => (
            <div
              key={r.id}
              className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-2 rounded-lg border border-slate-800 bg-slate-950/50 p-3 @xl:grid-cols-[minmax(0,1.3fr)_minmax(0,0.9fr)_minmax(0,1.5fr)_minmax(0,0.8fr)_auto]"
            >
              {(
                [
                  ['principal', '邮箱', 'you@example.com'],
                  ['key_type', '密钥类型', 'ssh-ed25519'],
                  ['public_key', '公钥', 'AAAAC3Nza...'],
                  ['comment', '备注（可空）', ''],
                ] as const
              ).map(([key, label, placeholder]) => (
                <Labeled
                  key={key}
                  label={label}
                  className={key === 'comment' ? '' : 'col-span-2 @xl:col-span-1'}
                >
                  <input
                    aria-label={label}
                    value={r[key]}
                    onChange={(e) => list.update(r.id, { [key]: e.target.value })}
                    placeholder={placeholder}
                    className={inputClass}
                  />
                </Labeled>
              ))}
              <RemoveButton label={`删除签名者 ${r.principal}`} onClick={() => list.remove(r.id)} />
            </div>
          ))}
        </div>
      )}
    </SettingsCard>
  );
};
