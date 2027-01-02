import React, { useMemo, useState } from 'react';
import { Trash2 } from 'lucide-react';
import type { GitOverview } from '../../types/api';
import { ComboInput } from '../ComboInput';
import { inputClass, Labeled } from '../controls';
import type { GitModuleDef } from '../git/catalog';
import { SettingsCard } from '../git/SettingsCard';
import {
  mergeSigning,
  parseSigning,
  withSigning,
  withSigningKey,
  type SigningDraft,
  type SigningMode,
} from '../git/signingModel';
import { SIGNING_MODE_LABELS, signingKeyOptions } from '../git/signingOptions';
import { FileSelectPill } from './FileSelectPill';
import { PathPickerButton } from './PathPickerButton';
import {
  buildFileChoices,
  clearSigningInTarget,
  getTargetMeta,
  moveSigningBetweenTargets,
  resolveSigningAcrossScope,
} from './unifiedModel';
import { modulePendingSummary, type UnifiedCardContext } from './UnifiedFieldList';

const MODE_HINTS: Record<SigningMode, string> = {
  inherit: '不在此文件单独指定',
  local: '用 ~/.ssh 里的密钥',
  '1password': '提交时用指纹确认',
  gpg: '传统的 GnuPG 密钥',
  disabled: '提交时不签名',
};

interface UnifiedSigningCardProps {
  module: GitModuleDef;
  git: GitOverview;
  ctx: UnifiedCardContext;
  signersEdited: boolean;
}

export const UnifiedSigningCard: React.FC<UnifiedSigningCardProps> = ({
  module,
  git,
  ctx,
  signersEdited,
}) => {
  const { allTargets, scopeTargets, stackIndexMap, defaultTarget, drafts, controller } = ctx;
  const [preferredPath, setPreferredPath] = useState<string | null>(null);

  const fallbackTarget = useMemo(
    () => (preferredPath && allTargets.find((t) => t.path === preferredPath)) || defaultTarget,
    [allTargets, defaultTarget, preferredPath],
  );
  const state = resolveSigningAcrossScope(scopeTargets, drafts, fallbackTarget);
  const target = state.activeTarget;
  const saved = state.saved;
  const values = state.values;
  const keyOptions = useMemo(() => signingKeyOptions(git), [git]);
  const pending = modulePendingSummary(module, ctx);

  const set = (patch: SigningDraft) =>
    controller.updateFile(target.path, {
      signing: withSigning(saved, drafts.files[target.path]?.signing, patch),
    });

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

  const choices = buildFileChoices(allTargets, stackIndexMap, (dest) => {
    if (dest.path === target.path || !state.hasAnyValues) return undefined;
    const destSaved = parseSigning(dest.entries);
    const destMerged = mergeSigning(destSaved, drafts.files[dest.path]?.signing);
    return destMerged.mode !== 'inherit' || destMerged.signingKey
      ? '目标已有签名设置，切换将覆盖'
      : undefined;
  });

  const revertAll = () => {
    for (const t of scopeTargets) {
      if (drafts.files[t.path]?.signing !== undefined) {
        controller.updateFile(t.path, { signing: undefined });
      }
    }
  };

  return (
    <SettingsCard
      module={module}
      pending={pending}
      actions={
        <FileSelectPill
          ariaLabel="选择签名配置保存的配置文件"
          choices={choices}
          selectedPath={target.path}
          hasValue={state.hasAnyValues}
          prefix={state.hasAnyValues ? '保存在' : '写入'}
          onSelect={(destPath) => {
            const dest = allTargets.find((t) => t.path === destPath);
            if (!dest) return;
            if (!state.hasAnyValues) {
              setPreferredPath(destPath);
              return;
            }
            moveSigningBetweenTargets(target, dest, drafts, controller);
          }}
        />
      }
      onRevert={revertAll}
      onClear={state.hasAnyValues && (!ctx.profile || target.path === ctx.defaultTarget.path) ? () => clearSigningInTarget(target, drafts, controller) : undefined}
    >
      {ctx.profile && state.overriddenTargets.length > 0 && (
        <p className="text-[12px] text-[var(--gs-text-3)]">公共层也有签名设置，这里没填的项沿用公共层。</p>
      )}
      {!ctx.profile && state.overriddenTargets.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--gs-border)] bg-[var(--gs-warn-bg)] px-3 py-2 text-[12px] text-[var(--gs-warn-text)]">
          <span>
            另有低优先级文件也配了签名（已被覆盖）：
            {state.overriddenTargets
              .map((t) => {
                const meta = getTargetMeta(t, stackIndexMap);
                return `${meta.badge ? `${meta.badge} ` : ''}${meta.title}`;
              })
              .join('、')}
          </span>
          <button
            type="button"
            onClick={() => {
              for (const t of state.overriddenTargets) clearSigningInTarget(t, drafts, controller);
            }}
            className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium hover:bg-black/15"
          >
            <Trash2 className="h-3 w-3" />
            清理旧签名
          </button>
        </div>
      )}

      <div
        role="radiogroup"
        aria-label="签名方式"
        className="grid grid-cols-2 gap-2 @xl:grid-cols-[repeat(auto-fit,minmax(8rem,1fr))]"
      >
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
            <div className="mt-0.5 text-[11px] text-slate-400">
              {m === 'inherit' && target.layerLabel ? '沿用公共层的设置' : MODE_HINTS[m]}
            </div>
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
              onChange={(key) =>
                controller.updateFile(target.path, {
                  signing: withSigningKey(saved, drafts.files[target.path]?.signing, key),
                })
              }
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
              <div className="flex items-center gap-1.5">
                <input
                  aria-label="1Password 签名程序"
                  value={values.sshProgram}
                  onChange={(e) => set({ sshProgram: e.target.value })}
                  placeholder="自动使用 1Password 自带的 op-ssh-sign"
                  className={inputClass}
                />
                <PathPickerButton
                  mode="file"
                  value={values.sshProgram}
                  fallbackPath="/Applications/1Password.app/Contents/MacOS/op-ssh-sign"
                  defaultFilename="op-ssh-sign"
                  ariaLabel="选择 SSH 签名程序"
                  onSelect={(p) => set({ sshProgram: p })}
                />
              </div>
            </Labeled>
          )}
          {mode === 'gpg' && (
            <Labeled label="GPG 程序（一般不用填）">
              <div className="flex items-center gap-1.5">
                <input
                  aria-label="GPG 程序"
                  value={values.gpgProgram}
                  onChange={(e) => set({ gpgProgram: e.target.value })}
                  placeholder="/opt/homebrew/bin/gpg"
                  className={inputClass}
                />
                <PathPickerButton
                  mode="file"
                  value={values.gpgProgram}
                  fallbackPath="/opt/homebrew/bin/gpg"
                  defaultFilename="gpg"
                  ariaLabel="选择 GPG 程序"
                  onSelect={(p) => set({ gpgProgram: p })}
                />
              </div>
            </Labeled>
          )}
          {usesSSH && !ctx.profile && (
            <Labeled label="授权签名者文件（一般不用填）">
              <div className="flex items-center gap-1.5">
                <input
                  aria-label="授权签名者文件"
                  value={values.allowedFile}
                  onChange={(e) => set({ allowedFile: e.target.value })}
                  placeholder={git.signing.allowed_signers_file}
                  className={inputClass}
                />
                <PathPickerButton
                  mode="file"
                  value={values.allowedFile}
                  fallbackPath={git.signing.allowed_signers_file}
                  defaultFilename="allowed_signers"
                  ariaLabel="选择授权签名者文件"
                  onSelect={(p) => set({ allowedFile: p })}
                />
              </div>
            </Labeled>
          )}
        </div>
      )}

      <div className="flex flex-col gap-2 text-xs text-slate-300">
        <label className="inline-flex items-center gap-2">
          <input
            type="checkbox"
            checked={values.tagSign}
            onChange={(e) => set({ tagSign: e.target.checked })}
          />
          新建标签时也签名
        </label>
        {usesSSH && target.isGlobal && !ctx.profile && (
          <label className="inline-flex items-start gap-2">
            <input
              type="checkbox"
              className="mt-0.5"
              disabled={signersEdited}
              checked={!signersEdited && (drafts.files[target.path]?.signing?.sync ?? true)}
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
