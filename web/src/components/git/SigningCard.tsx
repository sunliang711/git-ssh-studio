import React, { useMemo } from 'react';
import { ComboInput } from '../ComboInput';
import type { FileCardProps } from './cardTypes';
import { inputClass, Labeled } from '../controls';
import { MoveTargetMenu } from './MoveTargetMenu';
import { SettingsCard } from './SettingsCard';
import {
  mergeSigning,
  parseSigning,
  withSigning,
  withSigningKey,
  type SigningDraft,
  type SigningMode,
} from './signingModel';
import { SIGNING_MODE_LABELS, signingKeyOptions } from './signingOptions';

const MODE_HINTS: Record<SigningMode, string> = {
  inherit: '跟默认身份保持一致',
  local: '用 ~/.ssh 里的密钥',
  '1password': '提交时用指纹确认',
  gpg: '传统的 GnuPG 密钥',
  disabled: '提交时不签名',
};

interface SigningCardProps extends FileCardProps {
  /** 授权签名者有手动改动时，保存以手动列表为准，不再自动同步。 */
  signersEdited: boolean;
}

export const SigningCard: React.FC<SigningCardProps> = ({
  module,
  git,
  target,
  draft,
  pending,
  signersEdited,
  onChange,
  moveCtx,
}) => {
  const saved = useMemo(() => parseSigning(target.entries), [target.entries]);
  const values = mergeSigning(saved, draft.signing);
  const keyOptions = useMemo(() => signingKeyOptions(git), [git]);
  const set = (patch: SigningDraft) => onChange({ signing: withSigning(saved, draft.signing, patch) });

  // 默认配置没写是否签名时，效果就是不签名。
  const mode: SigningMode = target.isGlobal && values.mode === 'inherit' ? 'disabled' : values.mode;
  const modes: SigningMode[] = [
    ...(target.isGlobal ? [] : (['inherit'] as const)),
    'local',
    '1password',
    'gpg',
    'disabled',
  ];
  const usesSSH = mode === 'local' || mode === '1password';

  const chooseMode = (next: SigningMode) => {
    if (next === mode) return;
    const patch: SigningDraft = { mode: next };
    const fits = (key: string) => (next === '1password' ? key.startsWith('ssh-') : /^[~/]/.test(key));
    if ((next === 'local' || next === '1password') && !fits(values.signingKey)) {
      patch.signingKey = keyOptions.find((o) => fits(o.value))?.value ?? '';
    }
    set(patch);
  };

  const hasSaved =
    saved.mode !== 'inherit' || saved.signingKey || saved.tagSign || saved.allowedFile || saved.gpgProgram;
  const hasAnyValues =
    values.mode !== 'inherit' || values.signingKey || values.tagSign || values.allowedFile || values.gpgProgram;

  return (
    <SettingsCard
      module={module}
      pending={pending}
      actions={
        moveCtx && hasAnyValues ? (
          <MoveTargetMenu
            label="签名配置移到"
            ariaLabel="将签名配置移动到其他文件"
            destinations={moveCtx.destinations(target.path)}
            onMove={(destPath) => moveCtx.moveSigning(target, destPath)}
          />
        ) : undefined
      }
      onRevert={() => onChange({ signing: undefined })}
      onClear={
        hasSaved
          ? () => set({ mode: 'inherit', signingKey: '', sshProgram: '', gpgProgram: '', tagSign: false, allowedFile: '' })
          : undefined
      }
    >
      <div role="radiogroup" aria-label="签名方式" className="grid grid-cols-2 gap-2 @xl:grid-cols-[repeat(auto-fit,minmax(8rem,1fr))]">
        {modes.map((m) => (
          <button
            key={m}
            type="button"
            role="radio"
            aria-checked={mode === m}
            onClick={() => chooseMode(m)}
            className={`rounded-lg border p-3 text-left transition ${
              mode === m
                ? 'border-sky-500/60 bg-sky-500/10'
                : 'border-slate-800 bg-slate-950/50 hover:border-slate-700'
            }`}
          >
            <div className="text-xs font-medium text-slate-100">{SIGNING_MODE_LABELS[m]}</div>
            <div className="mt-0.5 text-[11px] text-slate-400">{MODE_HINTS[m]}</div>
          </button>
        ))}
      </div>

      {mode === '1password' && !git.signing.one_password_sock_ready && (
        <p className="text-xs text-amber-300">
          没有连上 1Password 的 SSH Agent，签名会失败。请在 1Password 设置的「开发者」里打开它。
        </p>
      )}

      {mode !== 'disabled' && (
        <div className="grid gap-3 @xl:grid-cols-2">
          <Labeled label={mode === 'gpg' ? 'GPG 密钥 ID' : '签名密钥'}>
            <ComboInput
              ariaLabel="签名密钥"
              value={values.signingKey}
              onChange={(key) => onChange({ signing: withSigningKey(saved, draft.signing, key) })}
              options={mode === 'gpg' ? [] : keyOptions}
              showAllOnExactMatch
              placeholder={
                mode === 'inherit'
                  ? `沿用默认：${git.signing.signing_key || '未设置'}`
                  : mode === 'gpg'
                    ? '例如 3AA5C34371567BD2'
                    : '选一把密钥'
              }
            />
          </Labeled>
          {mode === '1password' && (
            <Labeled label="签名程序（一般不用填）">
              <input
                aria-label="1Password 签名程序"
                value={values.sshProgram}
                onChange={(e) => set({ sshProgram: e.target.value })}
                placeholder="自动使用 1Password 自带的 op-ssh-sign"
                className={inputClass}
              />
            </Labeled>
          )}
          {mode === 'gpg' && (
            <Labeled label="GPG 程序（一般不用填）">
              <input
                aria-label="GPG 程序"
                value={values.gpgProgram}
                onChange={(e) => set({ gpgProgram: e.target.value })}
                placeholder="/opt/homebrew/bin/gpg"
                className={inputClass}
              />
            </Labeled>
          )}
          {usesSSH && target.isGlobal && (
            <Labeled label="授权签名者文件（一般不用填）">
              <input
                aria-label="授权签名者文件"
                value={values.allowedFile}
                onChange={(e) => set({ allowedFile: e.target.value })}
                placeholder={git.signing.allowed_signers_file}
                className={inputClass}
              />
            </Labeled>
          )}
        </div>
      )}

      <div className="flex flex-col gap-2 text-xs text-slate-300">
        <label className="inline-flex items-center gap-2">
          <input type="checkbox" checked={values.tagSign} onChange={(e) => set({ tagSign: e.target.checked })} />
          新建标签时也签名
        </label>
        {usesSSH && target.isGlobal && (
          <label className="inline-flex items-start gap-2">
            <input
              type="checkbox"
              className="mt-0.5"
              disabled={signersEdited}
              checked={!signersEdited && (draft.signing?.sync ?? true)}
              onChange={(e) => set({ sync: e.target.checked ? undefined : false })}
            />
            <span>
              改签名密钥时，同步更新授权签名者
              <span className="block text-[11px] text-slate-400">
                {signersEdited
                  ? '你手动改过下面的列表，保存时以它为准'
                  : '会用这把公钥重写整个列表，列表里的其他公钥会被替换'}
              </span>
            </span>
          </label>
        )}
      </div>
    </SettingsCard>
  );
};
