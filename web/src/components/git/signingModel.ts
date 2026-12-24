import type { GitConfigEntry, GitConfigOp, GitSigningRequest } from '../../types/api';

/** inherit：本文件没有设置是否签名，跟随上层配置（上层也没有时 Git 默认不签名）。 */
export type SigningMode = '1password' | 'local' | 'gpg' | 'disabled' | 'inherit';

export interface SigningValues {
  mode: SigningMode;
  signingKey: string;
  sshProgram: string;
  gpgProgram: string;
  tagSign: boolean;
  allowedFile: string;
}

export type SigningDraft = Partial<SigningValues> & {
  /** 保存时是否同步授权签名者；它只是选项，本身不算改动。 */
  sync?: boolean;
};

export function parseSigning(entries: GitConfigEntry[]): SigningValues {
  const get = (section: string, subsection: string, key: string) =>
    entries
      .filter(
        (e) =>
          e.section.toLowerCase() === section &&
          (e.subsection || '') === subsection &&
          e.key.toLowerCase() === key,
      )
      .at(-1)?.value;

  const commitSign = get('commit', '', 'gpgsign')?.toLowerCase();
  const isSSH = get('gpg', '', 'format')?.toLowerCase() === 'ssh';
  const sshProgram = get('gpg', 'ssh', 'program') ?? '';
  const signingKey = get('user', '', 'signingkey') ?? '';

  let mode: SigningMode = 'inherit';
  if (commitSign === 'true') {
    if (sshProgram.includes('op-ssh-sign') || (isSSH && signingKey.startsWith('ssh-'))) mode = '1password';
    else mode = isSSH ? 'local' : 'gpg';
  } else if (commitSign !== undefined) {
    mode = 'disabled';
  }

  return {
    mode,
    signingKey,
    sshProgram,
    gpgProgram: get('gpg', '', 'program') ?? '',
    tagSign: get('tag', '', 'gpgsign')?.toLowerCase() === 'true',
    allowedFile: get('gpg', 'ssh', 'allowedsignersfile') ?? '',
  };
}

export const mergeSigning = (saved: SigningValues, draft?: SigningDraft): SigningValues => ({ ...saved, ...draft });

export function withSigning(
  saved: SigningValues,
  draft: SigningDraft | undefined,
  patch: SigningDraft,
): SigningDraft | undefined {
  const next: SigningDraft = { ...draft, ...patch };
  for (const key of Object.keys(saved) as (keyof SigningValues)[]) {
    if (next[key] === saved[key]) delete next[key];
  }
  return Object.keys(next).length > 0 ? next : undefined;
}

/** 选密钥时顺带切换来源：公钥原文走 1Password，文件路径走本地密钥。其他方式不变。 */
export function withSigningKey(
  saved: SigningValues,
  draft: SigningDraft | undefined,
  signingKey: string,
): SigningDraft | undefined {
  const { mode } = mergeSigning(saved, draft);
  const patch: SigningDraft = { signingKey };
  if (mode === 'local' && signingKey.startsWith('ssh-')) patch.mode = '1password';
  if (mode === '1password' && /^[~/]/.test(signingKey)) patch.mode = 'local';
  return withSigning(saved, draft, patch);
}

export function signingIssue(values: SigningValues): string | null {
  return (values.mode === '1password' || values.mode === 'local') && !values.signingKey.trim()
    ? '开启签名前要先选一把签名密钥'
    : null;
}

export interface SigningChange {
  ops: GitConfigOp[];
  request?: Omit<GitSigningRequest, 'target_file'>;
}

/**
 * SSH 类签名交给后端切换（它会处理默认签名程序、保留旧注释、同步授权签名者），其余直接改配置项。
 */
export function signingChange(
  saved: SigningValues,
  draft: SigningDraft | undefined,
  isGlobal: boolean,
): SigningChange | null {
  const next = mergeSigning(saved, draft);
  const changed = (key: keyof SigningValues) => {
    const [a, b] = [saved[key], next[key]];
    return typeof b === 'string' && typeof a === 'string' ? a !== b.trim() : a !== b;
  };
  if (!(Object.keys(saved) as (keyof SigningValues)[]).some(changed)) return null;

  const ops: GitConfigOp[] = [];
  const write = (section: string, subsection: string | undefined, key: string, value: string) =>
    ops.push(
      value.trim()
        ? { action: 'set', section, subsection, key, value: value.trim() }
        : { action: 'delete', section, subsection, key },
    );

  if (next.mode === '1password' || next.mode === 'local') {
    if (changed('allowedFile') && !next.allowedFile.trim()) write('gpg', 'ssh', 'allowedSignersFile', '');
    return {
      ops,
      request: {
        mode: next.mode,
        signing_key: next.signingKey.trim(),
        ssh_program: next.mode === '1password' ? next.sshProgram.trim() || undefined : undefined,
        tag_gpg_sign: changed('tagSign') ? next.tagSign : undefined,
        allowed_signers_file: changed('allowedFile') ? next.allowedFile.trim() || undefined : undefined,
        sync_allowed_signers: isGlobal && (draft?.sync ?? true),
      },
    };
  }

  if (changed('mode')) {
    if (next.mode === 'disabled') write('commit', undefined, 'gpgsign', 'false');
    if (next.mode === 'gpg') write('commit', undefined, 'gpgsign', 'true');
    if (next.mode === 'inherit') write('commit', undefined, 'gpgsign', '');
    if (next.mode === 'gpg' || next.mode === 'inherit') write('gpg', undefined, 'format', '');
    if (next.mode === 'inherit') write('gpg', 'ssh', 'program', '');
  }
  if (changed('signingKey')) write('user', undefined, 'signingkey', next.signingKey);
  if (changed('gpgProgram')) write('gpg', undefined, 'program', next.gpgProgram);
  if (changed('tagSign')) write('tag', undefined, 'gpgsign', String(next.tagSign));
  if (changed('allowedFile')) write('gpg', 'ssh', 'allowedSignersFile', next.allowedFile);
  return { ops };
}
