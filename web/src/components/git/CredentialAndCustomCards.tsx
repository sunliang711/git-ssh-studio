import React, { useEffect, useMemo, useState } from 'react';
import { Code2, Key, Plus, Save, Trash2 } from 'lucide-react';
import type { GitConfigEntry, GitConfigOp, GitOverview } from '../../types/api';
import { ComboInput } from '../ComboInput';
import { StatusBadge } from '../StatusBadge';

/* -------------------------------------------------------------------------- */
/*                               CredentialCard                               */
/* -------------------------------------------------------------------------- */

interface HostCredRow {
  id: string;
  host: string;
  helper: string;
}

interface CredentialCardProps {
  git: GitOverview;
  entries: GitConfigEntry[];
  isGlobal: boolean;
  onSaveOps: (summary: string, ops: GitConfigOp[]) => void;
  onRemoveModule: () => void;
}

const HELPER_SUGGESTIONS = [
  'osxkeychain',
  'store',
  'cache --timeout=3600',
  '!gh auth git-credential',
  '',
];

export const CredentialCard: React.FC<CredentialCardProps> = ({
  git,
  entries,
  isGlobal,
  onSaveOps,
  onRemoveModule,
}) => {
  const savedGlobalHelpers = useMemo(
    () =>
      entries
        .filter((e) => !e.subsection && e.section.toLowerCase() === 'credential' && e.key.toLowerCase() === 'helper')
        .map((e) => e.value),
    [entries],
  );

  const savedHostCreds = useMemo<HostCredRow[]>(
    () =>
      entries
        .filter((e) => e.subsection && e.section.toLowerCase() === 'credential' && e.key.toLowerCase() === 'helper')
        .map((e, i) => ({ id: `${e.subsection}-${i}`, host: e.subsection || '', helper: e.value })),
    [entries],
  );

  const [helpers, setHelpers] = useState<string[]>([]);
  const [hostCreds, setHostCreds] = useState<HostCredRow[]>([]);

  useEffect(() => {
    setHelpers(savedGlobalHelpers);
    setHostCreds(savedHostCreds);
  }, [savedGlobalHelpers, savedHostCreds]);

  const diffOps = useMemo<GitConfigOp[]>(() => {
    const ops: GitConfigOp[] = [];
    const nextHelpers = helpers.map((h) => h.trim());
    const sameGlobal =
      nextHelpers.length === savedGlobalHelpers.length &&
      nextHelpers.every((v, i) => v === savedGlobalHelpers[i]);
    if (!sameGlobal) {
      ops.push({
        action: 'replace_all',
        section: 'credential',
        key: 'helper',
        values: nextHelpers,
      });
    }

    const group = (list: HostCredRow[]) => {
      const m = new Map<string, string[]>();
      for (const r of list) {
        const host = r.host.trim();
        if (!host) continue;
        const arr = m.get(host) || [];
        arr.push(r.helper.trim());
        m.set(host, arr);
      }
      return m;
    };
    const prevMap = group(savedHostCreds);
    const nextMap = group(hostCreds);

    for (const [host] of prevMap.entries()) {
      if (!nextMap.has(host)) {
        ops.push({ action: 'replace_all', section: 'credential', subsection: host, key: 'helper', values: [] });
      }
    }
    for (const [host, vals] of nextMap.entries()) {
      const prev = prevMap.get(host);
      const same = prev && prev.length === vals.length && prev.every((v, i) => v === vals[i]);
      if (!same) {
        ops.push({ action: 'replace_all', section: 'credential', subsection: host, key: 'helper', values: vals });
      }
    }
    return ops;
  }, [helpers, savedGlobalHelpers, hostCreds, savedHostCreds]);

  const handleRemoveModule = () => {
    const ops: GitConfigOp[] = [];
    if (savedGlobalHelpers.length > 0) {
      ops.push({ action: 'replace_all', section: 'credential', key: 'helper', values: [] });
    }
    const seen = new Set<string>();
    for (const r of savedHostCreds) {
      if (!seen.has(r.host)) {
        seen.add(r.host);
        ops.push({ action: 'replace_all', section: 'credential', subsection: r.host, key: 'helper', values: [] });
      }
    }
    if (ops.length > 0) {
      onSaveOps('移除「凭证管理 (credential)」配置', ops);
      return;
    }
    onRemoveModule();
  };

  return (
    <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (diffOps.length > 0) onSaveOps('更新「凭证管理 (credential.helper)」配置', diffOps);
        }}
        className="space-y-4"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Key className="h-4 w-4 text-sky-400" />
              <h2 className="text-base font-semibold text-slate-100">凭证管理 (credential.helper)</h2>
              <StatusBadge tone="warn">高级</StatusBadge>
              {diffOps.length > 0 && <StatusBadge tone="warn">有未保存改动</StatusBadge>}
            </div>
            <p className="mt-1 text-xs text-slate-400">
              管理当前文件的 credential.helper，支持全局与按域名配置（留空值可用于重置上层系统默认 helper）
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setHelpers((prev) => [...prev, 'osxkeychain'])}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs text-slate-200 hover:bg-slate-700"
            >
              <Plus className="h-3.5 w-3.5 text-sky-400" />
              添加 Helper
            </button>
            <button
              type="button"
              onClick={() =>
                setHostCreds((prev) => [
                  ...prev,
                  { id: `ch-${Date.now()}`, host: 'https://github.com', helper: 'osxkeychain' },
                ])
              }
              className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs text-slate-200 hover:bg-slate-700"
            >
              <Plus className="h-3.5 w-3.5 text-emerald-400" />
              按域名
            </button>
            <button
              type="submit"
              disabled={diffOps.length === 0}
              className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-40"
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

        {/* Editable current-file helpers */}
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300">
            <span>当前文件全局 Helper 链</span>
            <div className="flex gap-1.5 text-[11px]">
              <button
                type="button"
                onClick={() => setHelpers(['osxkeychain'])}
                className="rounded border border-slate-700 bg-slate-800 px-2 py-0.5 text-slate-300 hover:bg-slate-700"
              >
                收敛为 osxkeychain
              </button>
              <button
                type="button"
                onClick={() => setHelpers(['store'])}
                className="rounded border border-slate-700 bg-slate-800 px-2 py-0.5 text-slate-300 hover:bg-slate-700"
              >
                收敛为 store
              </button>
            </div>
          </div>

          {helpers.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-700 bg-slate-950/40 px-4 py-4 text-center text-xs text-slate-400">
              当前文件未定义全局 credential.helper
            </div>
          ) : (
            helpers.map((h, idx) => (
              <div key={idx} className="flex items-center gap-2">
                <ComboInput
                  className="flex-1"
                  value={h}
                  onChange={(v) => setHelpers((prev) => prev.map((x, i) => (i === idx ? v : x)))}
                  suggestions={HELPER_SUGGESTIONS}
                  placeholder="留空表示清空上层 helper，或填 osxkeychain / store / cache"
                />
                <button
                  type="button"
                  onClick={() => setHelpers((prev) => prev.filter((_, i) => i !== idx))}
                  className="rounded-lg border border-rose-500/30 p-2 text-rose-300 hover:bg-rose-500/15"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))
          )}
        </div>

        {/* Per-host credential helpers */}
        {hostCreds.length > 0 && (
          <div className="space-y-2">
            <div className="text-xs text-slate-300">按域名定向 Helper</div>
            {hostCreds.map((row, idx) => (
              <div
                key={row.id}
                className="grid gap-2 rounded-lg border border-slate-800 bg-slate-950/60 p-2.5 sm:grid-cols-12"
              >
                <div className="sm:col-span-5">
                  <input
                    value={row.host}
                    onChange={(e) =>
                      setHostCreds((prev) =>
                        prev.map((x, i) => (i === idx ? { ...x, host: e.target.value } : x)),
                      )
                    }
                    placeholder="https://github.com"
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-100"
                  />
                </div>
                <div className="sm:col-span-6">
                  <ComboInput
                    value={row.helper}
                    onChange={(v) =>
                      setHostCreds((prev) =>
                        prev.map((x, i) => (i === idx ? { ...x, helper: v } : x)),
                      )
                    }
                    suggestions={HELPER_SUGGESTIONS}
                    placeholder="helper 命令"
                  />
                </div>
                <div className="flex justify-end sm:col-span-1">
                  <button
                    type="button"
                    onClick={() => setHostCreds((prev) => prev.filter((_, i) => i !== idx))}
                    className="rounded-lg border border-rose-500/30 p-1.5 text-rose-300 hover:bg-rose-500/15"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Effective layered view (global only) */}
        {isGlobal && git.credential_helpers.length > 0 && (
          <div className="space-y-1.5 border-t border-slate-800/80 pt-3">
            <div className="text-[11px] text-slate-400">本机全部生效层级（含 system / global / include）</div>
            <div className="space-y-1">
              {git.credential_helpers.map((h, i) => (
                <div
                  key={`${h.origin}-${i}`}
                  className="flex flex-wrap items-center justify-between gap-2 rounded border border-slate-800/80 bg-slate-950/50 px-2.5 py-1.5 text-[11px]"
                >
                  <span className="font-mono text-slate-200">{h.helper || '(空 - 重置上层)'}</span>
                  <span className="text-slate-500">
                    {h.scope} · {h.origin}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </form>
    </section>
  );
};

/* -------------------------------------------------------------------------- */
/*                             CustomEntriesCard                              */
/* -------------------------------------------------------------------------- */

interface CustomRow {
  id: string;
  section: string;
  subsection: string;
  key: string;
  value: string;
}

interface CustomEntriesCardProps {
  entries: GitConfigEntry[];
  onSaveOps: (summary: string, ops: GitConfigOp[]) => void;
  onRemoveModule: () => void;
}

export const CustomEntriesCard: React.FC<CustomEntriesCardProps> = ({
  entries,
  onSaveOps,
  onRemoveModule,
}) => {
  const saved = useMemo<CustomRow[]>(
    () =>
      entries.map((e, i) => ({
        id: `${e.section}.${e.subsection || ''}.${e.key}-${i}`,
        section: e.section,
        subsection: e.subsection || '',
        key: e.key,
        value: e.value,
      })),
    [entries],
  );

  const [rows, setRows] = useState<CustomRow[]>([]);

  useEffect(() => {
    setRows(saved);
  }, [saved]);

  const diffOps = useMemo<GitConfigOp[]>(() => {
    const group = (list: CustomRow[]) => {
      const m = new Map<string, { section: string; subsection: string; key: string; values: string[] }>();
      for (const r of list) {
        const sec = r.section.trim();
        const key = r.key.trim();
        if (!sec || !key) continue;
        const sub = r.subsection.trim();
        const k = `${sec.toLowerCase()}::${sub}::${key.toLowerCase()}`;
        const cur = m.get(k) || { section: sec, subsection: sub, key, values: [] };
        cur.values.push(r.value);
        m.set(k, cur);
      }
      return m;
    };

    const prevMap = group(saved);
    const nextMap = group(rows);
    const ops: GitConfigOp[] = [];

    for (const [k, prev] of prevMap.entries()) {
      if (!nextMap.has(k)) {
        ops.push({
          action: 'delete',
          section: prev.section,
          subsection: prev.subsection || undefined,
          key: prev.key,
        });
      }
    }
    for (const [k, next] of nextMap.entries()) {
      const prev = prevMap.get(k);
      const same =
        prev &&
        prev.values.length === next.values.length &&
        prev.values.every((v, i) => v === next.values[i]);
      if (!same) {
        if (next.values.length === 1 && (!prev || prev.values.length <= 1)) {
          ops.push({
            action: 'set',
            section: next.section,
            subsection: next.subsection || undefined,
            key: next.key,
            value: next.values[0],
          });
        } else {
          ops.push({
            action: 'replace_all',
            section: next.section,
            subsection: next.subsection || undefined,
            key: next.key,
            values: next.values,
          });
        }
      }
    }
    return ops;
  }, [saved, rows]);

  const addCustomRow = () => {
    setRows((prev) => [
      ...prev,
      { id: `custom-${Date.now()}-${Math.random()}`, section: '', subsection: '', key: '', value: '' },
    ]);
  };

  return (
    <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (diffOps.length > 0) onSaveOps('更新「自定义 / 其他配置段」', diffOps);
        }}
        className="space-y-4"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Code2 className="h-4 w-4 text-violet-400" />
              <h2 className="text-base font-semibold text-slate-100">自定义 / 其他配置段</h2>
              <StatusBadge tone="info">通用兜底</StatusBadge>
              {diffOps.length > 0 && <StatusBadge tone="warn">有未保存改动</StatusBadge>}
            </div>
            <p className="mt-1 text-xs text-slate-400">
              自动收纳文件中其他段（如 [delta]、[filter "lfs"]、[color] 等），也可自由新增任意 Git 配置键
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={addCustomRow}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs text-slate-200 hover:bg-slate-700"
            >
              <Plus className="h-3.5 w-3.5 text-violet-400" />
              新增键值
            </button>
            <button
              type="submit"
              disabled={diffOps.length === 0}
              className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-40"
            >
              <Save className="h-3.5 w-3.5" />
              预览保存
            </button>
            {saved.length === 0 && (
              <button
                type="button"
                onClick={onRemoveModule}
                title="隐藏此模块"
                className="rounded-lg border border-slate-700 p-1.5 text-slate-400 hover:bg-slate-800 hover:text-rose-300"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        {rows.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-700 bg-slate-950/40 px-4 py-5 text-center text-xs text-slate-400">
            点击「+ 新增键值」可写入任意 Git 配置，例如 section=advice, key=detachedHead, value=false
          </div>
        ) : (
          <div className="space-y-2">
            {rows.map((r, idx) => (
              <div
                key={r.id}
                className="grid gap-2 rounded-lg border border-slate-800 bg-slate-950/60 p-2.5 sm:grid-cols-12"
              >
                <div className="sm:col-span-2">
                  <input
                    value={r.section}
                    onChange={(e) =>
                      setRows((prev) =>
                        prev.map((x, i) => (i === idx ? { ...x, section: e.target.value } : x)),
                      )
                    }
                    placeholder="section"
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-sky-300"
                  />
                </div>
                <div className="sm:col-span-3">
                  <input
                    value={r.subsection}
                    onChange={(e) =>
                      setRows((prev) =>
                        prev.map((x, i) => (i === idx ? { ...x, subsection: e.target.value } : x)),
                      )
                    }
                    placeholder="subsection（可选）"
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-300"
                  />
                </div>
                <div className="sm:col-span-3">
                  <input
                    value={r.key}
                    onChange={(e) =>
                      setRows((prev) =>
                        prev.map((x, i) => (i === idx ? { ...x, key: e.target.value } : x)),
                      )
                    }
                    placeholder="key"
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-emerald-300"
                  />
                </div>
                <div className="sm:col-span-3">
                  <input
                    value={r.value}
                    onChange={(e) =>
                      setRows((prev) =>
                        prev.map((x, i) => (i === idx ? { ...x, value: e.target.value } : x)),
                      )
                    }
                    placeholder="value"
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-100"
                  />
                </div>
                <div className="flex justify-end sm:col-span-1">
                  <button
                    type="button"
                    onClick={() => setRows((prev) => prev.filter((_, i) => i !== idx))}
                    className="rounded-lg border border-rose-500/30 p-1.5 text-rose-300 hover:bg-rose-500/15"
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
