import React, { useState } from 'react';
import { Search } from 'lucide-react';
import { api } from '../../api/client';
import type { GitSimulateResult } from '../../types/api';
import { inputClass } from '../controls';
import { collapseHome } from '../collapseHome';

interface EffectiveCheckProps {
  home: string;
  hasUnsaved: boolean;
}

/** 输入一个仓库，看 Git 实际会用哪个身份提交。 */
export const EffectiveCheck: React.FC<EffectiveCheckProps> = ({ home, hasUnsaved }) => {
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

  const rows = result && [
    { label: '名字', value: result.effective.name, source: result.sources['user.name'] },
    { label: '邮箱', value: result.effective.email, source: result.sources['user.email'] },
    {
      label: '签名',
      value: result.commit_sign ? `开启 · ${result.effective.signing_key || '没有指定密钥'}` : '不签名',
      source: result.commit_sign ? result.sources['user.signingkey'] : result.sources['commit.gpgsign'],
    },
  ];

  return (
    <section aria-label="检查身份" className="space-y-3 rounded-xl border border-slate-800 bg-slate-900/60 p-5">
      <div>
        <h2 className="text-base font-semibold text-slate-100">这个仓库会用谁的身份？</h2>
        <p className="mt-1 text-xs text-slate-400">
          填本机的仓库目录，或者远程仓库地址。
          {hasUnsaved && <span className="text-amber-300">检查的是已保存的配置，还没保存的改动不算在内。</span>}
        </p>
      </div>
      <form onSubmit={submit} className="flex gap-2">
        <input
          aria-label="仓库目录或远程地址"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="~/Work/my-repo 或 git@github.com:org/repo.git"
          className={inputClass}
        />
        <button
          type="submit"
          disabled={busy || !input.trim()}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-sky-600 px-4 py-2 text-xs font-medium text-white hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Search className="h-3.5 w-3.5" />
          {busy ? '检查中…' : '检查'}
        </button>
      </form>
      <div aria-live="polite" className="space-y-3">
        {error && <p className="text-xs text-rose-300">{error}</p>}
        {result && !result.in_repo && (
          <p className="text-xs text-amber-300">
            {result.input} 不是 Git 仓库，按条件区分的身份不会生效。请填具体的仓库目录。
          </p>
        )}
        {rows && (
          <dl className="grid gap-x-4 gap-y-2 rounded-lg border border-slate-800 bg-slate-950/50 p-4 text-xs @xl:grid-cols-[auto_minmax(0,1fr)_auto]">
            {rows.map((r) => (
              <React.Fragment key={r.label}>
                <dt className="text-slate-400">{r.label}</dt>
                <dd className="font-mono break-all text-slate-100">{r.value || '没有设置'}</dd>
                <dd className="break-all text-slate-500">{r.source ? `来自 ${collapseHome(r.source, home)}` : ''}</dd>
              </React.Fragment>
            ))}
          </dl>
        )}
      </div>
    </section>
  );
};
