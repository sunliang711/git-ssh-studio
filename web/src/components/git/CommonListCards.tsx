import React, { useEffect, useMemo, useState } from 'react';
import { FolderLock, Link2, Plus, Save, Terminal, Trash2 } from 'lucide-react';
import type { GitConfigEntry, GitConfigOp } from '../../types/api';
import { Select } from '../Select';
import { StatusBadge } from '../StatusBadge';
import { POPULAR_ALIASES } from './catalog';

/* -------------------------------------------------------------------------- */
/*                                 AliasCard                                  */
/* -------------------------------------------------------------------------- */

interface AliasRow {
  id: string;
  name: string;
  command: string;
}

interface AliasCardProps {
  entries: GitConfigEntry[];
  onSaveOps: (summary: string, ops: GitConfigOp[]) => void;
  onRemoveModule: () => void;
}

export const AliasCard: React.FC<AliasCardProps> = ({ entries, onSaveOps, onRemoveModule }) => {
  const saved = useMemo<AliasRow[]>(
    () =>
      entries
        .filter((e) => !e.subsection && e.section.toLowerCase() === 'alias')
        .map((e, i) => ({ id: `${e.key}-${i}`, name: e.key, command: e.value })),
    [entries],
  );

  const [rows, setRows] = useState<AliasRow[]>([]);

  useEffect(() => {
    setRows(saved);
  }, [saved]);

  const diffOps = useMemo<GitConfigOp[]>(() => {
    const ops: GitConfigOp[] = [];
    const prevMap = new Map<string, string>();
    for (const r of saved) prevMap.set(r.name.toLowerCase(), r.command);

    const nextMap = new Map<string, { name: string; command: string }>();
    for (const r of rows) {
      const name = r.name.trim();
      const cmd = r.command.trim();
      if (!name || !cmd) continue;
      nextMap.set(name.toLowerCase(), { name, command: cmd });
    }

    for (const [k] of prevMap.entries()) {
      if (!nextMap.has(k)) {
        const orig = saved.find((s) => s.name.toLowerCase() === k);
        ops.push({ action: 'delete', section: 'alias', key: orig?.name || k });
      }
    }
    for (const [k, v] of nextMap.entries()) {
      if (prevMap.get(k) !== v.command) {
        ops.push({ action: 'set', section: 'alias', key: v.name, value: v.command });
      }
    }
    return ops;
  }, [saved, rows]);

  const addAlias = (name = '', command = '') => {
    if (name && rows.some((r) => r.name.trim().toLowerCase() === name.toLowerCase())) return;
    setRows((prev) => [...prev, { id: `new-${Date.now()}-${Math.random()}`, name, command }]);
  };

  const handleRemoveModule = () => {
    if (saved.length > 0) {
      onSaveOps(
        '移除「命令别名」模块配置',
        saved.map((s) => ({ action: 'delete', section: 'alias', key: s.name })),
      );
      return;
    }
    onRemoveModule();
  };

  return (
    <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (diffOps.length > 0) onSaveOps('更新「命令别名 (alias)」配置', diffOps);
        }}
        className="space-y-4"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Terminal className="h-4 w-4 text-sky-400" />
              <h2 className="text-base font-semibold text-slate-100">命令别名 (alias)</h2>
              <StatusBadge tone="ok">常用</StatusBadge>
              {diffOps.length > 0 && <StatusBadge tone="warn">有未保存改动</StatusBadge>}
            </div>
            <p className="mt-1 text-xs text-slate-400">
              为常用 Git 命令设置简短别名，例如 <code className="text-slate-300">git st</code>、
              <code className="text-slate-300">git lg</code>
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => addAlias()}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs text-slate-200 hover:bg-slate-700"
            >
              <Plus className="h-3.5 w-3.5 text-sky-400" />
              新增别名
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

        {/* Quick add chips */}
        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          <span className="text-slate-400">一键填入常用：</span>
          {POPULAR_ALIASES.map((p) => {
            const exists = rows.some((r) => r.name.trim().toLowerCase() === p.name);
            return (
              <button
                key={p.name}
                type="button"
                disabled={exists}
                onClick={() => addAlias(p.name, p.command)}
                className="rounded border border-slate-700 bg-slate-800 px-2 py-0.5 text-slate-200 hover:bg-slate-700 disabled:opacity-35"
                title={p.command}
              >
                + {p.name} ({p.desc})
              </button>
            );
          })}
        </div>

        {rows.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-700 bg-slate-950/40 px-4 py-5 text-center text-xs text-slate-400">
            点击上方推荐别名或「+ 新增别名」开始配置
          </div>
        ) : (
          <div className="space-y-2">
            {rows.map((r, idx) => (
              <div
                key={r.id}
                className="grid gap-2 rounded-lg border border-slate-800 bg-slate-950/60 p-2.5 sm:grid-cols-12"
              >
                <div className="sm:col-span-3">
                  <input
                    value={r.name}
                    onChange={(e) =>
                      setRows((prev) => prev.map((x, i) => (i === idx ? { ...x, name: e.target.value } : x)))
                    }
                    placeholder="别名，如 lg"
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-sky-300"
                  />
                </div>
                <div className="sm:col-span-8">
                  <input
                    value={r.command}
                    onChange={(e) =>
                      setRows((prev) =>
                        prev.map((x, i) => (i === idx ? { ...x, command: e.target.value } : x)),
                      )
                    }
                    placeholder="对应命令，如 log --oneline --graph --decorate"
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

/* -------------------------------------------------------------------------- */
/*                              UrlRewriteCard                                */
/* -------------------------------------------------------------------------- */

interface UrlRewriteRow {
  id: string;
  mode: 'insteadOf' | 'pushInsteadOf';
  targetBase: string;
  matchPrefix: string;
}

interface UrlRewriteCardProps {
  entries: GitConfigEntry[];
  onSaveOps: (summary: string, ops: GitConfigOp[]) => void;
  onRemoveModule: () => void;
}

export const UrlRewriteCard: React.FC<UrlRewriteCardProps> = ({
  entries,
  onSaveOps,
  onRemoveModule,
}) => {
  const saved = useMemo<UrlRewriteRow[]>(() => {
    const out: UrlRewriteRow[] = [];
    for (const e of entries) {
      if (e.section.toLowerCase() !== 'url' || !e.subsection) continue;
      const k = e.key.toLowerCase();
      if (k === 'insteadof' || k === 'pushinsteadof') {
        out.push({
          id: `${e.subsection}-${k}-${out.length}`,
          mode: k === 'pushinsteadof' ? 'pushInsteadOf' : 'insteadOf',
          targetBase: e.subsection,
          matchPrefix: e.value,
        });
      }
    }
    return out;
  }, [entries]);

  const [rows, setRows] = useState<UrlRewriteRow[]>([]);

  useEffect(() => {
    setRows(saved);
  }, [saved]);

  const diffOps = useMemo<GitConfigOp[]>(() => {
    const groupByKey = (list: UrlRewriteRow[]) => {
      const map = new Map<string, { targetBase: string; mode: 'insteadOf' | 'pushInsteadOf'; values: string[] }>();
      for (const r of list) {
        const base = r.targetBase.trim();
        const pref = r.matchPrefix.trim();
        if (!base || !pref) continue;
        const k = `${base}::${r.mode}`;
        const cur = map.get(k) || { targetBase: base, mode: r.mode, values: [] };
        if (!cur.values.includes(pref)) cur.values.push(pref);
        map.set(k, cur);
      }
      return map;
    };

    const prevMap = groupByKey(saved);
    const nextMap = groupByKey(rows);
    const ops: GitConfigOp[] = [];

    for (const [k, prev] of prevMap.entries()) {
      if (!nextMap.has(k)) {
        ops.push({
          action: 'replace_all',
          section: 'url',
          subsection: prev.targetBase,
          key: prev.mode,
          values: [],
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
        ops.push({
          action: 'replace_all',
          section: 'url',
          subsection: next.targetBase,
          key: next.mode,
          values: next.values,
        });
      }
    }
    return ops;
  }, [saved, rows]);

  const addRow = (matchPrefix = '', targetBase = '') => {
    setRows((prev) => [
      ...prev,
      {
        id: `url-${Date.now()}-${Math.random()}`,
        mode: 'insteadOf',
        targetBase,
        matchPrefix,
      },
    ]);
  };

  const handleRemoveModule = () => {
    if (saved.length > 0) {
      const seen = new Set<string>();
      const ops: GitConfigOp[] = [];
      for (const s of saved) {
        const k = `${s.targetBase}::${s.mode}`;
        if (!seen.has(k)) {
          seen.add(k);
          ops.push({
            action: 'replace_all',
            section: 'url',
            subsection: s.targetBase,
            key: s.mode,
            values: [],
          });
        }
      }
      onSaveOps('移除「URL 自动重写」模块配置', ops);
      return;
    }
    onRemoveModule();
  };

  return (
    <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (diffOps.length > 0) onSaveOps('更新「URL 自动重写」配置', diffOps);
        }}
        className="space-y-4"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Link2 className="h-4 w-4 text-sky-400" />
              <h2 className="text-base font-semibold text-slate-100">URL 自动重写 (url.*.insteadOf)</h2>
              <StatusBadge tone="warn">高级</StatusBadge>
              {diffOps.length > 0 && <StatusBadge tone="warn">有未保存改动</StatusBadge>}
            </div>
            <p className="mt-1 text-xs text-slate-400">
              把 HTTPS 仓库地址自动改写为 SSH 或 SSH Config 多账号别名，与 SSH 页天然联动
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => addRow()}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs text-slate-200 hover:bg-slate-700"
            >
              <Plus className="h-3.5 w-3.5 text-sky-400" />
              新增规则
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

        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          <span className="text-slate-400">快捷模板：</span>
          <button
            type="button"
            onClick={() => addRow('https://github.com/', 'git@github.com:')}
            className="rounded border border-slate-700 bg-slate-800 px-2 py-0.5 text-sky-300 hover:bg-slate-700"
          >
            + GitHub HTTPS → SSH
          </button>
          <button
            type="button"
            onClick={() => addRow('https://gitlab.com/', 'git@gitlab.com:')}
            className="rounded border border-slate-700 bg-slate-800 px-2 py-0.5 text-sky-300 hover:bg-slate-700"
          >
            + GitLab HTTPS → SSH
          </button>
        </div>

        {rows.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-700 bg-slate-950/40 px-4 py-5 text-center text-xs text-slate-400">
            暂无 URL 重写规则，点击上方模板或「+ 新增规则」
          </div>
        ) : (
          <div className="space-y-2.5">
            {rows.map((r, idx) => (
              <div
                key={r.id}
                className="grid gap-2.5 rounded-lg border border-slate-800 bg-slate-950/60 p-3 sm:grid-cols-12"
              >
                <div className="sm:col-span-4">
                  <label className="text-[11px] text-slate-400">原始前缀 (insteadOf)</label>
                  <input
                    value={r.matchPrefix}
                    onChange={(e) =>
                      setRows((prev) =>
                        prev.map((x, i) => (i === idx ? { ...x, matchPrefix: e.target.value } : x)),
                      )
                    }
                    placeholder="https://github.com/"
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-100"
                  />
                </div>
                <div className="sm:col-span-4">
                  <label className="text-[11px] text-slate-400">重写为目标前缀 (url.&lt;base&gt;)</label>
                  <input
                    value={r.targetBase}
                    onChange={(e) =>
                      setRows((prev) =>
                        prev.map((x, i) => (i === idx ? { ...x, targetBase: e.target.value } : x)),
                      )
                    }
                    placeholder="git@github.com:"
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-emerald-300"
                  />
                </div>
                <div className="sm:col-span-3">
                  <label className="text-[11px] text-slate-400">生效范围</label>
                  <Select
                    className="mt-1 py-1.5 text-xs"
                    value={r.mode}
                    onChange={(v) =>
                      setRows((prev) =>
                        prev.map((x, i) =>
                          i === idx ? { ...x, mode: v as 'insteadOf' | 'pushInsteadOf' } : x,
                        ),
                      )
                    }
                    options={[
                      { value: 'insteadOf', label: 'insteadOf (读写均重写)' },
                      { value: 'pushInsteadOf', label: 'pushInsteadOf (仅 push)' },
                    ]}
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

/* -------------------------------------------------------------------------- */
/*                             SafeDirectoryCard                              */
/* -------------------------------------------------------------------------- */

interface SafeDirectoryCardProps {
  entries: GitConfigEntry[];
  onSaveOps: (summary: string, ops: GitConfigOp[]) => void;
  onRemoveModule: () => void;
}

export const SafeDirectoryCard: React.FC<SafeDirectoryCardProps> = ({
  entries,
  onSaveOps,
  onRemoveModule,
}) => {
  const savedDirs = useMemo(
    () =>
      entries
        .filter((e) => !e.subsection && e.section.toLowerCase() === 'safe' && e.key.toLowerCase() === 'directory')
        .map((e) => e.value),
    [entries],
  );

  const [dirs, setDirs] = useState<string[]>([]);

  useEffect(() => {
    setDirs(savedDirs);
  }, [savedDirs]);

  const cleanedNext = useMemo(() => dirs.map((d) => d.trim()).filter(Boolean), [dirs]);
  const isDirty =
    cleanedNext.length !== savedDirs.length || cleanedNext.some((v, i) => v !== savedDirs[i]);

  const handleRemoveModule = () => {
    if (savedDirs.length > 0) {
      onSaveOps('移除「安全目录 (safe.directory)」配置', [
        { action: 'replace_all', section: 'safe', key: 'directory', values: [] },
      ]);
      return;
    }
    onRemoveModule();
  };

  return (
    <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!isDirty) return;
          onSaveOps('更新「安全目录 (safe.directory)」配置', [
            { action: 'replace_all', section: 'safe', key: 'directory', values: cleanedNext },
          ]);
        }}
        className="space-y-4"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <FolderLock className="h-4 w-4 text-sky-400" />
              <h2 className="text-base font-semibold text-slate-100">安全目录 (safe.directory)</h2>
              <StatusBadge tone="warn">高级</StatusBadge>
              {isDirty && <StatusBadge tone="warn">有未保存改动</StatusBadge>}
            </div>
            <p className="mt-1 text-xs text-slate-400">
              将共享目录、挂载盘或容器目录加入信任列表，解决 dubious ownership 报错
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setDirs((prev) => [...prev, ''])}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs text-slate-200 hover:bg-slate-700"
            >
              <Plus className="h-3.5 w-3.5 text-sky-400" />
              添加目录
            </button>
            <button
              type="submit"
              disabled={!isDirty}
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

        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          <button
            type="button"
            disabled={dirs.includes('*')}
            onClick={() => setDirs((prev) => [...prev, '*'])}
            className="rounded border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-amber-300 hover:bg-amber-500/20 disabled:opacity-40"
          >
            + 信任全部目录 (*)（仅建议个人单用户机器）
          </button>
        </div>

        {dirs.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-700 bg-slate-950/40 px-4 py-5 text-center text-xs text-slate-400">
            点击「+ 添加目录」填入受信任仓库路径，例如 /opt/shared-repo
          </div>
        ) : (
          <div className="space-y-2">
            {dirs.map((d, idx) => (
              <div key={idx} className="flex items-center gap-2">
                <input
                  value={d}
                  onChange={(e) =>
                    setDirs((prev) => prev.map((x, i) => (i === idx ? e.target.value : x)))
                  }
                  placeholder="/path/to/repo 或 *"
                  className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 font-mono text-xs text-slate-100"
                />
                <button
                  type="button"
                  onClick={() => setDirs((prev) => prev.filter((_, i) => i !== idx))}
                  className="rounded-lg border border-rose-500/30 p-1.5 text-rose-300 hover:bg-rose-500/15"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </form>
    </section>
  );
};
