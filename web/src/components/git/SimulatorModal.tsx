import React, { useState } from 'react';
import { Search, X } from 'lucide-react';
import { api } from '../../api/client';
import type { GitSimulateResult } from '../../types/api';

interface SimulatorModalProps {
  open: boolean;
  onClose: () => void;
  onNotify: (tone: 'ok' | 'error', text: string) => void;
}

export const SimulatorModal: React.FC<SimulatorModalProps> = ({ open, onClose, onNotify }) => {
  const [input, setInput] = useState('https://github.com/org/repo.git');
  const [result, setResult] = useState<GitSimulateResult | null>(null);
  const [busy, setBusy] = useState(false);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!input.trim()) return;
    setBusy(true);
    try {
      const res = await api.simulateGit(input.trim());
      setResult(res);
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/70 p-4">
      <div className="w-full max-w-2xl rounded-xl border border-slate-700 bg-slate-900 p-5 shadow-2xl space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-slate-100">Git 生效配置检测器</h3>
            <p className="mt-1 text-xs text-slate-400">
              输入本机仓库路径或任意 Remote URL，实时查看最终命中的身份、签名与来源文件
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-wrap gap-2">
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="例如：git@gitlab.example.com:team/repo.git 或 ~/Sync/my-repo"
            className="min-w-64 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
          />
          <button
            type="submit"
            disabled={busy}
            className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-4 py-2 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-50"
          >
            <Search className="h-3.5 w-3.5" />
            {busy ? '检测中...' : '检测'}
          </button>
        </form>

        {result && (
          <div className="grid gap-3 rounded-lg border border-slate-800 bg-slate-950/70 p-4 text-xs sm:grid-cols-2">
            <div>
              <div className="text-slate-400">生效姓名 (user.name)</div>
              <div className="mt-0.5 font-mono text-slate-100">{result.effective.name || '-'}</div>
              <div className="mt-0.5 truncate text-[11px] text-slate-500">
                来源：{result.sources['user.name'] || '未设置'}
              </div>
            </div>
            <div>
              <div className="text-slate-400">生效邮箱 (user.email)</div>
              <div className="mt-0.5 font-mono text-slate-100">{result.effective.email || '-'}</div>
              <div className="mt-0.5 truncate text-[11px] text-slate-500">
                来源：{result.sources['user.email'] || '未设置'}
              </div>
            </div>
            <div>
              <div className="text-slate-400">提交签名 (commit.gpgsign / signingkey)</div>
              <div className="mt-0.5 truncate font-mono text-slate-100">
                {result.commit_sign ? '开启' : '关闭'} · {result.effective.signing_key || '-'}
              </div>
              <div className="mt-0.5 truncate text-[11px] text-slate-500">
                来源：{result.sources['user.signingkey'] || result.sources['commit.gpgsign'] || '未设置'}
              </div>
            </div>
            <div>
              <div className="text-slate-400">签名程序 (gpg.ssh.program)</div>
              <div className="mt-0.5 truncate font-mono text-slate-100">
                {result.ssh_program || '默认 ssh-agent'}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
