import type { GitOverview } from '../../types/api';
import type { ComboOption } from '../ComboInput';
import type { SigningMode } from './signingModel';

export const SIGNING_MODE_LABELS: Record<SigningMode, string> = {
  local: '本地 SSH 密钥',
  '1password': '1Password',
  gpg: 'GPG 密钥',
  disabled: '不签名',
  inherit: '沿用默认',
};

/** 本机能找到的签名密钥：1Password 里的公钥和 ~/.ssh 下的公钥。 */
export function signingKeyOptions(git: GitOverview): ComboOption[] {
  const options: ComboOption[] = [
    ...git.one_password_keys.map((k) => ({
      value: k.value,
      description: k.source === '1password-agent' ? `1Password · ${k.comment || '未命名'}` : k.comment,
    })),
    ...git.local_pub_keys.map((k) => ({
      value: k.value.replace(/\.pub$/, ''),
      description: `本地密钥 · ${k.public_key_line?.split(/\s+/).slice(2).join(' ') || k.value}`,
    })),
  ];
  return options.filter((o, i) => options.findIndex((x) => x.value === o.value) === i);
}
