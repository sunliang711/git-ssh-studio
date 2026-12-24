import React, { useState } from 'react';
import type { ROSSetupProfile } from '../../types/api';

interface ProfileRenameFormProps {
  profile: ROSSetupProfile;
  takenNames: string[];
  /** 已知的解密密码；为空且档案已加密时会要求输入。 */
  knownPassword: string;
  /** 失败时抛出错误，由表单就地展示。 */
  onSubmit: (newName: string, password: string) => Promise<void>;
  onCancel: () => void;
}

const inputCls =
  'min-w-0 flex-1 basis-40 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none';

export const ProfileRenameForm: React.FC<ProfileRenameFormProps> = ({
  profile,
  takenNames,
  knownPassword,
  onSubmit,
  onCancel,
}) => {
  const [name, setName] = useState(profile.name);
  const [password, setPassword] = useState(knownPassword);
  const [askPassword, setAskPassword] = useState(Boolean(profile.encrypted && !knownPassword));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const newName = name.trim();
  const unchanged = newName === profile.name;
  const taken = !unchanged && takenNames.includes(newName);
  const message = taken ? `已有名为「${newName}」的档案，请换一个名字` : error;
  const canSubmit = Boolean(!busy && newName && !unchanged && !taken && (!askPassword || password));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    setBusy(true);
    setError('');
    try {
      await onSubmit(newName, password);
    } catch (err) {
      setError((err as Error).message);
      // The remembered password may be outdated if the file changed elsewhere.
      if (profile.encrypted) setAskPassword(true);
      setBusy(false);
    }
  };

  return (
    <form
      onSubmit={(e) => void handleSubmit(e)}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !busy && !e.nativeEvent.isComposing) onCancel();
      }}
      className="space-y-1.5"
    >
      <div className="flex flex-wrap items-center gap-2">
        <input
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setError('');
          }}
          onFocus={(e) => e.target.select()}
          autoFocus
          aria-label={`档案 ${profile.name} 的新名称`}
          aria-invalid={taken}
          className={inputCls}
        />
        {askPassword && (
          <input
            type="password"
            value={password}
            onChange={(e) => {
              setPassword(e.target.value);
              setError('');
            }}
            autoComplete="current-password"
            aria-label="该档案的加密密码"
            placeholder="该档案的加密密码"
            className={inputCls}
          />
        )}
        <button
          type="submit"
          disabled={!canSubmit}
          className="rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-50"
        >
          {busy ? '改名中...' : '确定'}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={onCancel}
          className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-700 disabled:opacity-50"
        >
          取消
        </button>
      </div>
      {message ? (
        <p role="alert" className="text-[11px] text-rose-400">
          {message}
        </p>
      ) : (
        askPassword && (
          <p className="text-[11px] text-slate-500">加密档案改名需要重新加密，请输入它的密码（密码不会改变）</p>
        )
      )}
    </form>
  );
};
