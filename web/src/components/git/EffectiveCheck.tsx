import React, { useState } from 'react';
import { FolderOpen, Search } from 'lucide-react';
import { api } from '../../api/client';
import type { GitSimulateResult } from '../../types/api';
import { collapseHome } from '../collapseHome';
import { CopyField, PrimaryButton } from '../ui/primitives';

interface EffectiveCheckProps {
  home: string;
  /** 还有没保存或没应用到本机的改动。 */
  pending: boolean;
}

/** 输入一个仓库，看 Git 实际会用哪个身份提交。 */
export const EffectiveCheck: React.FC<EffectiveCheckProps> = ({ home, pending }) => {
  const [input, setInput] = useState('');
  const [result, setResult] = useState<GitSimulateResult | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!input.trim()) return;
    setBusy(true);
    setError('');
    try {
      setResult(await api.simulateGit(input.trim()));
    } catch (err) {
      setResult(null);
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const pickLocalDir = async () => {
    try {
      const res = await api.pickDir(input.trim() || home, '选择要检查的 Git 仓库目录');
      if (!res.canceled && res.path) {
        setInput(res.path);
      }
    } catch {
      // ignore if system picker is unavailable
    }
  };

  return (
    <section aria-label="检查身份" className="gs-card space-y-4 p-5">
      <div>
        <h2 className="text-[15px] font-medium text-[var(--gs-text)]">检查仓库身份</h2>
        <p className="mt-1 text-[13px] text-[var(--gs-text-2)]">
          输入本机的仓库目录或远程地址，查看实际提交身份。
          {pending && (
            <span className="ml-1 text-[var(--gs-warn-text)]">（还没应用到本机的改动不算在内）</span>
          )}
        </p>
      </div>

      <form onSubmit={submit} className="flex items-center gap-2">
        <div className="relative flex flex-1 items-center">
          <input
            aria-label="仓库目录或远程地址"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="~/Work/project 或 git@github.com:org/repo.git"
            className="h-9 w-full rounded-[12px] bg-[var(--gs-input)] pr-9 pl-3 font-mono text-[13px] text-[var(--gs-text)] outline-none placeholder:text-[var(--gs-text-3)]"
          />
          <button
            type="button"
            onClick={() => void pickLocalDir()}
            aria-label="选择目录"
            title="选择本机目录"
            className="absolute right-2 rounded-md p-1 text-[var(--gs-text-3)] hover:text-[var(--gs-text)]"
          >
            <FolderOpen className="h-4 w-4" />
          </button>
        </div>
        <PrimaryButton type="submit" disabled={busy || !input.trim()} className="h-9! px-4!">
          <Search className="h-3.5 w-3.5" />
          {busy ? '检查中…' : '检查'}
        </PrimaryButton>
      </form>

      <div aria-live="polite" className="space-y-3">
        {error && <p className="text-[13px] text-[var(--gs-danger-text)]">{error}</p>}
        {result && !result.in_repo && (
          <p className="text-[13px] text-[var(--gs-warn-text)]">
            {result.input} 不是 Git 仓库，按条件区分的身份不会生效。请填具体的仓库目录。
          </p>
        )}
        {result && (
          <div className="space-y-3 pt-1">
            {result.in_repo && (
              <div className="flex items-center gap-2 text-[13px] text-[var(--gs-text)]">
                <span className="h-2 w-2 rounded-full bg-[var(--gs-ok)]" />
                <span>
                  {result.sources['user.email']
                    ? `来源：${collapseHome(result.sources['user.email'], home)}`
                    : '使用全局默认身份'}
                </span>
              </div>
            )}
            <div className="grid grid-cols-[5rem_minmax(0,1fr)] items-center gap-3">
              <span className="text-[13px] text-[var(--gs-text-2)]">用户名</span>
              <CopyField
                value={result.effective.name || '未设置'}
                onCopy={() => result.effective.name && void navigator.clipboard?.writeText(result.effective.name)}
                mono={false}
              />
            </div>
            <div className="grid grid-cols-[5rem_minmax(0,1fr)] items-center gap-3">
              <span className="text-[13px] text-[var(--gs-text-2)]">邮箱</span>
              <CopyField
                value={result.effective.email || '未设置'}
                onCopy={() => result.effective.email && void navigator.clipboard?.writeText(result.effective.email)}
              />
            </div>
            <div className="grid grid-cols-[5rem_minmax(0,1fr)] items-center gap-3">
              <span className="text-[13px] text-[var(--gs-text-2)]">提交签名</span>
              <div className="flex h-9 items-center rounded-[12px] bg-[var(--gs-input)] px-3 text-[13px] text-[var(--gs-text)]">
                {result.commit_sign ? `开启 · ${result.effective.signing_key || '未指定密钥'}` : '不签名'}
              </div>
            </div>
          </div>
        )}
      </div>
    </section>
  );
};
