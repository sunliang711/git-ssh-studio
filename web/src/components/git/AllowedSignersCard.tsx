import React, { useEffect, useState } from 'react';
import { Plus, Save, ShieldCheck, Trash2 } from 'lucide-react';
import type { GitOverview } from '../../types/api';
import { StatusBadge } from '../StatusBadge';

interface SignerRow {
  id: string;
  principal: string;
  key_type: string;
  public_key: string;
  comment: string;
}

interface AllowedSignersCardProps {
  git: GitOverview;
  onSaveSigners: (
    entries: { principal: string; key_type: string; public_key: string; comment?: string }[],
  ) => void;
  onRemoveModule: () => void;
  onNotify: (tone: 'ok' | 'error', text: string) => void;
}

function parsePubLine(line: string): { key_type: string; public_key: string; comment: string } | null {
  const parts = line.trim().split(/\s+/);
  if (parts.length < 2) return null;
  return {
    key_type: parts[0],
    public_key: parts[1],
    comment: parts.slice(2).join(' '),
  };
}

export const AllowedSignersCard: React.FC<AllowedSignersCardProps> = ({
  git,
  onSaveSigners,
  onRemoveModule,
  onNotify,
}) => {
  const [rows, setRows] = useState<SignerRow[]>([]);

  useEffect(() => {
    setRows(
      (git.allowed_signers || []).map((a, idx) => ({
        id: `${a.principal}-${idx}`,
        principal: a.principal,
        key_type: a.key_type,
        public_key: a.public_key,
        comment: a.comment || '',
      })),
    );
  }, [git.allowed_signers]);

  const addEmptyRow = () => {
    setRows((prev) => [
      ...prev,
      {
        id: `new-${Date.now()}-${Math.random()}`,
        principal: git.global_user.email || '',
        key_type: 'ssh-ed25519',
        public_key: '',
        comment: '',
      },
    ]);
  };

  const addFromCandidate = (pubLine: string, defaultComment?: string) => {
    const parsed = parsePubLine(pubLine);
    if (!parsed) {
      onNotify('error', '无法解析该公钥格式');
      return;
    }
    setRows((prev) => [
      ...prev,
      {
        id: `cand-${Date.now()}-${Math.random()}`,
        principal: git.global_user.email || '',
        key_type: parsed.key_type,
        public_key: parsed.public_key,
        comment: parsed.comment || defaultComment || '',
      },
    ]);
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    for (const r of rows) {
      if (!r.principal.trim() || !r.key_type.trim() || !r.public_key.trim()) {
        onNotify('error', '每条 allowed_signers 记录都需要填写邮箱、密钥类型与公钥');
        return;
      }
    }
    onSaveSigners(
      rows.map((r) => ({
        principal: r.principal.trim(),
        key_type: r.key_type.trim(),
        public_key: r.public_key.trim(),
        comment: r.comment.trim() || undefined,
      })),
    );
  };

  return (
    <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
      <form onSubmit={handleSave} className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-emerald-400" />
              <h2 className="text-base font-semibold text-slate-100">授权签名者 (allowed_signers)</h2>
              <StatusBadge tone="warn">高级</StatusBadge>
              <StatusBadge tone="info">{rows.length} 条记录</StatusBadge>
            </div>
            <p className="mt-1 font-mono text-[11px] text-slate-400">
              目标文件：{git.signing.allowed_signers_file}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={addEmptyRow}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs text-slate-200 hover:bg-slate-700"
            >
              <Plus className="h-3.5 w-3.5 text-sky-400" />
              新增条目
            </button>
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-500"
            >
              <Save className="h-3.5 w-3.5" />
              预览保存
            </button>
            <button
              type="button"
              onClick={onRemoveModule}
              title="从视图隐藏此模块"
              className="rounded-lg border border-slate-700 p-1.5 text-slate-400 hover:bg-slate-800 hover:text-rose-300"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* One-click import from discovered keys */}
        {(git.one_password_keys.length > 0 || git.local_pub_keys.length > 0) && (
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className="text-slate-400">快速导入公钥：</span>
            {git.one_password_keys.map((k, idx) => (
              <button
                key={`op-${idx}`}
                type="button"
                onClick={() => addFromCandidate(k.public_key_line || k.value, k.comment)}
                className="rounded border border-slate-700 bg-slate-800 px-2 py-0.5 text-sky-300 hover:bg-slate-700"
              >
                + 1Password {k.comment ? `(${k.comment.slice(0, 18)})` : '公钥'}
              </button>
            ))}
            {git.local_pub_keys.map((k) => (
              <button
                key={k.value}
                type="button"
                onClick={() => addFromCandidate(k.public_key_line || '', k.value)}
                className="rounded border border-slate-700 bg-slate-800 px-2 py-0.5 text-emerald-300 hover:bg-slate-700"
              >
                + {k.value}
              </button>
            ))}
          </div>
        )}

        {rows.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-700 bg-slate-950/40 px-4 py-6 text-center text-xs text-slate-400">
            暂无授权签名者条目，点击上方「+ 新增条目」或直接导入本机/1Password 公钥
          </div>
        ) : (
          <div className="space-y-2.5">
            {rows.map((r, idx) => (
              <div
                key={r.id}
                className="grid gap-2.5 rounded-lg border border-slate-800 bg-slate-950/60 p-3 sm:grid-cols-12"
              >
                <div className="sm:col-span-3">
                  <label className="text-[11px] text-slate-400">邮箱 / Principal</label>
                  <input
                    value={r.principal}
                    onChange={(e) =>
                      setRows((prev) =>
                        prev.map((x, i) => (i === idx ? { ...x, principal: e.target.value } : x)),
                      )
                    }
                    placeholder="user@example.com"
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-100"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="text-[11px] text-slate-400">密钥类型</label>
                  <input
                    value={r.key_type}
                    onChange={(e) =>
                      setRows((prev) =>
                        prev.map((x, i) => (i === idx ? { ...x, key_type: e.target.value } : x)),
                      )
                    }
                    placeholder="ssh-ed25519"
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-100"
                  />
                </div>
                <div className="sm:col-span-4">
                  <label className="text-[11px] text-slate-400">公钥主体 (Base64)</label>
                  <input
                    value={r.public_key}
                    onChange={(e) =>
                      setRows((prev) =>
                        prev.map((x, i) => (i === idx ? { ...x, public_key: e.target.value } : x)),
                      )
                    }
                    placeholder="AAAAC3NzaC1lZDI1NTE5..."
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-100"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="text-[11px] text-slate-400">备注（可选）</label>
                  <input
                    value={r.comment}
                    onChange={(e) =>
                      setRows((prev) =>
                        prev.map((x, i) => (i === idx ? { ...x, comment: e.target.value } : x)),
                      )
                    }
                    placeholder="M3Air"
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100"
                  />
                </div>
                <div className="flex items-end justify-end sm:col-span-1">
                  <button
                    type="button"
                    onClick={() => setRows((prev) => prev.filter((_, i) => i !== idx))}
                    className="rounded-lg border border-rose-500/30 p-2 text-rose-300 hover:bg-rose-500/15"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </form>
    </section>
  );
};
