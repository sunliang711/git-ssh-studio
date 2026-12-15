import React, { useEffect, useMemo, useState } from 'react';
import { KeyRound, Save, ShieldCheck, Trash2 } from 'lucide-react';
import type { GitConfigEntry, GitConfigOp, GitOverview } from '../../types/api';
import { StatusBadge } from '../StatusBadge';

type SigningMode = '1password' | 'local' | 'gpg' | 'disabled';

interface SigningModuleCardProps {
  git: GitOverview;
  entries: GitConfigEntry[];
  isGlobal: boolean;
  onSwitchSigning: (payload: {
    mode: SigningMode;
    signing_key: string;
    ssh_program?: string;
    gpg_program?: string;
    tag_gpg_sign: boolean;
    allowed_signers_file?: string;
    sync_allowed_signers: boolean;
  }) => void;
  onSaveOps: (summary: string, ops: GitConfigOp[]) => void;
  onOpenAllowedSigners?: () => void;
  onRemoveModule: () => void;
  onNotify: (tone: 'ok' | 'error', text: string) => void;
}

export const SigningModuleCard: React.FC<SigningModuleCardProps> = ({
  git,
  entries,
  isGlobal,
  onSwitchSigning,
  onSaveOps,
  onOpenAllowedSigners,
  onRemoveModule,
  onNotify,
}) => {
  const fileSigning = useMemo(() => {
    const get = (sec: string, sub: string, key: string) => {
      const found = entries.filter(
        (e) =>
          e.section.toLowerCase() === sec &&
          (e.subsection || '') === sub &&
          e.key.toLowerCase() === key,
      );
      return found.length > 0 ? found[found.length - 1].value : '';
    };
    const commitSign = get('commit', '', 'gpgsign').toLowerCase() === 'true';
    const tagSign = get('tag', '', 'gpgsign').toLowerCase() === 'true';
    const format = get('gpg', '', 'format');
    const sshProgram = get('gpg', 'ssh', 'program');
    const gpgProgram = get('gpg', '', 'program');
    const signingKey = get('user', '', 'signingkey');
    const allowedFile = get('gpg', 'ssh', 'allowedsignersfile');

    let mode: SigningMode = 'disabled';
    if (commitSign) {
      if (sshProgram.includes('op-ssh-sign') || (format.toLowerCase() === 'ssh' && signingKey.startsWith('ssh-'))) {
        mode = '1password';
      } else if (format.toLowerCase() === 'ssh') {
        mode = 'local';
      } else {
        mode = 'gpg';
      }
    }
    return {
      mode,
      commitSign,
      tagSign,
      format,
      sshProgram,
      gpgProgram,
      signingKey,
      allowedFile,
    };
  }, [entries]);

  const [mode, setMode] = useState<SigningMode>('disabled');
  const [signingKey, setSigningKey] = useState('');
  const [sshProgram, setSshProgram] = useState('');
  const [gpgProgram, setGpgProgram] = useState('');
  const [tagSign, setTagSign] = useState(false);
  const [allowedFile, setAllowedFile] = useState('');
  const [syncSigners, setSyncSigners] = useState(true);

  useEffect(() => {
    setMode(fileSigning.mode);
    setSigningKey(fileSigning.signingKey);
    setSshProgram(fileSigning.sshProgram);
    setGpgProgram(fileSigning.gpgProgram);
    setTagSign(fileSigning.tagSign);
    setAllowedFile(fileSigning.allowedFile);
  }, [fileSigning]);

  const handleSelectMode = (next: SigningMode) => {
    setMode(next);
    if (next === '1password' && (!signingKey || !signingKey.startsWith('ssh-'))) {
      const candidate = git.signing.commented_one_pass_key || git.one_password_keys[0]?.value || '';
      if (candidate) setSigningKey(candidate);
    } else if (next === 'local' && (!signingKey || signingKey.startsWith('ssh-'))) {
      const localCandidate = git.local_pub_keys[0]?.value.replace(/\.pub$/, '') || '~/.ssh/id_ed25519';
      setSigningKey(localCandidate);
    }
  };

  const handleApply = (e: React.FormEvent) => {
    e.preventDefault();
    if (mode === '1password' && !signingKey.trim()) {
      onNotify('error', '1Password 模式需要填入 SSH 公钥 (signingkey)');
      return;
    }
    onSwitchSigning({
      mode,
      signing_key: signingKey.trim(),
      ssh_program: mode === '1password' ? sshProgram.trim() || undefined : undefined,
      gpg_program: mode === 'gpg' ? gpgProgram.trim() || undefined : undefined,
      tag_gpg_sign: tagSign,
      allowed_signers_file: allowedFile.trim() || undefined,
      sync_allowed_signers: isGlobal && syncSigners && (mode === '1password' || mode === 'local'),
    });
  };

  const handleRemoveModule = () => {
    const deleteOps: GitConfigOp[] = [];
    const seen = new Set<string>();
    const addDelete = (section: string, subsection: string, key: string) => {
      const has = entries.some(
        (e) =>
          e.section.toLowerCase() === section.toLowerCase() &&
          (e.subsection || '') === subsection &&
          e.key.toLowerCase() === key.toLowerCase(),
      );
      const id = `${section}:${subsection}:${key}`;
      if (has && !seen.has(id)) {
        seen.add(id);
        deleteOps.push({ action: 'delete', section, subsection: subsection || undefined, key });
      }
    };
    addDelete('commit', '', 'gpgsign');
    addDelete('tag', '', 'gpgsign');
    addDelete('user', '', 'signingkey');
    addDelete('gpg', '', 'format');
    addDelete('gpg', '', 'program');
    addDelete('gpg', 'ssh', 'program');
    addDelete('gpg', 'ssh', 'allowedSignersFile');
    if (deleteOps.length > 0) {
      onSaveOps('移除「提交与标签签名」模块配置', deleteOps);
      return;
    }
    onRemoveModule();
  };

  const modeCards: { id: SigningMode; title: string; desc: string; accent: string }[] = [
    {
      id: 'local',
      title: 'SSH 本地密钥',
      desc: '使用 ~/.ssh 私钥离线签名',
      accent: 'border-emerald-500/60 bg-emerald-500/10',
    },
    {
      id: '1password',
      title: '1Password SSH',
      desc: '通过 op-ssh-sign 生物识别签名',
      accent: 'border-sky-500/60 bg-sky-500/10',
    },
    {
      id: 'gpg',
      title: '传统 GPG 密钥',
      desc: 'OpenPGP / GnuPG 密钥签名',
      accent: 'border-violet-500/60 bg-violet-500/10',
    },
    {
      id: 'disabled',
      title: '暂停自动签名',
      desc: '设 commit.gpgsign = false',
      accent: 'border-amber-500/60 bg-amber-500/10',
    },
  ];

  return (
    <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
      <form onSubmit={handleApply} className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <KeyRound className="h-4 w-4 text-sky-400" />
              <h2 className="text-base font-semibold text-slate-100">提交与标签签名</h2>
              <StatusBadge tone="warn">高级</StatusBadge>
              <StatusBadge tone={fileSigning.mode === 'disabled' ? 'warn' : 'ok'}>
                当前：{fileSigning.mode}
              </StatusBadge>
              {isGlobal && (mode === '1password' || fileSigning.mode === '1password') && (
                <StatusBadge tone={git.signing.one_password_sock_ready ? 'ok' : 'warn'}>
                  1Password Socket {git.signing.one_password_sock_ready ? '在线' : '离线'}
                </StatusBadge>
              )}
            </div>
            <p className="mt-1 text-xs text-slate-400">
              管理 commit.gpgsign、tag.gpgsign、user.signingkey 与 SSH/GPG 签名程序
            </p>
          </div>

          <div className="flex items-center gap-2">
            {isGlobal && onOpenAllowedSigners && (mode === '1password' || mode === 'local') && (
              <button
                type="button"
                onClick={onOpenAllowedSigners}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs text-slate-200 hover:bg-slate-700"
              >
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
                管理 allowed_signers
              </button>
            )}
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-500"
            >
              <Save className="h-3.5 w-3.5" />
              预览保存
            </button>
            <button
              type="button"
              onClick={handleRemoveModule}
              title="移除此模块"
              className="rounded-lg border border-rose-500/30 p-1.5 text-rose-300 hover:bg-rose-500/15"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Mode selector */}
        <div className="grid gap-2.5 sm:grid-cols-4">
          {modeCards.map((mc) => (
            <button
              key={mc.id}
              type="button"
              onClick={() => handleSelectMode(mc.id)}
              className={`rounded-lg border p-3 text-left transition ${
                mode === mc.id
                  ? mc.accent
                  : 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
              }`}
            >
              <div className="text-xs font-medium text-slate-100">{mc.title}</div>
              <div className="mt-1 text-[11px] text-slate-400">{mc.desc}</div>
            </button>
          ))}
        </div>

        {/* Dynamic detail inputs */}
        {mode !== 'disabled' && (
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-2">
              <label className="text-xs text-slate-400">
                {mode === 'gpg' ? 'GPG Key ID (user.signingkey)' : '签名密钥 (user.signingkey)'}
              </label>
              <input
                type="text"
                value={signingKey}
                onChange={(e) => setSigningKey(e.target.value)}
                placeholder={
                  mode === '1password'
                    ? 'ssh-ed25519 AAAA...'
                    : mode === 'local'
                      ? '~/.ssh/id_ed25519'
                      : '例如：3AA5C34371567BD2'
                }
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
              />
              {(mode === '1password' || mode === 'local') && (
                <div className="flex flex-wrap gap-1.5">
                  {git.one_password_keys.map((k) => (
                    <button
                      key={k.value}
                      type="button"
                      onClick={() => setSigningKey(k.value)}
                      className="rounded border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] text-sky-300 hover:bg-slate-700"
                    >
                      填入 1Password 公钥
                    </button>
                  ))}
                  {git.local_pub_keys.map((k) => (
                    <button
                      key={k.value}
                      type="button"
                      onClick={() => setSigningKey(k.value.replace(/\.pub$/, ''))}
                      className="rounded border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] text-emerald-300 hover:bg-slate-700"
                    >
                      填入 {k.value.replace(/\.pub$/, '')}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-3">
              {mode === '1password' && (
                <div>
                  <label className="text-xs text-slate-400">gpg.ssh.program（留空使用默认 op-ssh-sign）</label>
                  <input
                    type="text"
                    value={sshProgram}
                    onChange={(e) => setSshProgram(e.target.value)}
                    placeholder="/Applications/1Password.app/Contents/MacOS/op-ssh-sign"
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100"
                  />
                </div>
              )}
              {mode === 'gpg' && (
                <div>
                  <label className="text-xs text-slate-400">gpg.program（可选）</label>
                  <input
                    type="text"
                    value={gpgProgram}
                    onChange={(e) => setGpgProgram(e.target.value)}
                    placeholder="/opt/homebrew/bin/gpg"
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100"
                  />
                </div>
              )}
              {(mode === '1password' || mode === 'local') && isGlobal && (
                <div>
                  <label className="text-xs text-slate-400">gpg.ssh.allowedSignersFile（可选）</label>
                  <input
                    type="text"
                    value={allowedFile}
                    onChange={(e) => setAllowedFile(e.target.value)}
                    placeholder={git.signing.allowed_signers_file || '~/.config/git/allowed_signers'}
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100"
                  />
                </div>
              )}
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-5 pt-1 text-xs text-slate-300">
          <label className="inline-flex items-center gap-2">
            <input
              type="checkbox"
              checked={tagSign}
              onChange={(e) => setTagSign(e.target.checked)}
              className="rounded border-slate-700"
            />
            同时对新建 Tag 自动签名 (<code className="text-slate-400">tag.gpgsign</code>)
          </label>
          {isGlobal && (mode === '1password' || mode === 'local') && (
            <label className="inline-flex items-center gap-2">
              <input
                type="checkbox"
                checked={syncSigners}
                onChange={(e) => setSyncSigners(e.target.checked)}
                className="rounded border-slate-700"
              />
              保存时自动同步 <code className="text-slate-400">allowed_signers</code>
            </label>
          )}
        </div>
      </form>
    </section>
  );
};
