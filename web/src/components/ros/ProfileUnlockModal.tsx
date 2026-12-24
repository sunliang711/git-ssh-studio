import React, { useState } from 'react';
import { Eye, EyeOff, Lock, Unlock, X } from 'lucide-react';
import type { ROSSetupProfile } from '../../types/api';
import { Modal } from '../Modal';
import { SecretWhitespaceHint } from './SecretWhitespaceHint';

interface ProfileUnlockModalProps {
  profile: ROSSetupProfile;
  /** 解锁失败时抛出错误，由弹窗就地展示。 */
  onUnlock: (password: string) => Promise<void>;
  onClose: () => void;
}

export const ProfileUnlockModal: React.FC<ProfileUnlockModalProps> = ({
  profile,
  onUnlock,
  onClose,
}) => {
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password) {
      setError('请输入解密密码');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await onUnlock(password);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  return (
    <Modal dismissible={!busy} zIndex="z-50" onClose={onClose}>
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="w-full max-w-md space-y-4 rounded-xl border border-slate-700 bg-slate-900 p-5 shadow-2xl"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-sky-500/15 text-sky-400">
              <Lock className="h-4 w-4" />
            </span>
            <div>
              <h3 className="text-sm font-semibold text-slate-100">解锁加密档案「{profile.name}」</h3>
              <p className="text-xs text-slate-400">
                {profile.subnet_hint ? `网段 ${profile.subnet_hint} · ` : ''}
                请输入保存该档案时设置的密码
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-200 disabled:opacity-40"
            aria-label="关闭"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-2">
          <div className="relative flex items-center">
            <input
              type={showPassword ? 'text' : 'password'}
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                if (error) setError('');
              }}
              autoFocus
              autoComplete="current-password"
              aria-label="解密密码"
              aria-invalid={Boolean(error)}
              placeholder="输入解密密码"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 py-2 pl-3 pr-9 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
            />
            <button
              type="button"
              onClick={() => setShowPassword((v) => !v)}
              className="absolute right-2.5 text-slate-500 hover:text-slate-300"
              title={showPassword ? '隐藏密码' : '显示密码'}
            >
              {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
          {error && (
            <p role="alert" className="text-xs text-rose-400">
              {error}
            </p>
          )}
          <SecretWhitespaceHint value={password} onTrim={setPassword} />
        </div>

        <div className="flex justify-end gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-700 disabled:opacity-50"
          >
            取消
          </button>
          <button
            type="submit"
            disabled={busy}
            className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-50"
          >
            <Unlock className="h-3.5 w-3.5" />
            {busy ? '解密中...' : '解锁并加载'}
          </button>
        </div>
      </form>
    </Modal>
  );
};
