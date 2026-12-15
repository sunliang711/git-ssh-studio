import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Globe, Plus, Save, Trash2, X } from 'lucide-react';
import type { GitConfigEntry, GitConfigOp } from '../../types/api';
import { ComboInput } from '../ComboInput';
import { Select } from '../Select';
import { StatusBadge } from '../StatusBadge';
import type { GitFieldDef, GitModuleDef } from './catalog';

interface HostRuleRow {
  id: string;
  scheme: 'http' | 'https';
  hostUrl: string;
  proxy: string;
  sslVerify: string; // '' | 'true' | 'false'
}

interface NetworkModuleCardProps {
  module: GitModuleDef;
  entries: GitConfigEntry[];
  initialFieldIds?: string[];
  onSaveOps: (summary: string, ops: GitConfigOp[]) => void;
  onRemoveModule: () => void;
}

export const NetworkModuleCard: React.FC<NetworkModuleCardProps> = ({
  module,
  entries,
  initialFieldIds,
  onSaveOps,
  onRemoveModule,
}) => {
  const fields = useMemo(() => module.fields || [], [module.fields]);

  const savedGlobal = useMemo(() => {
    const map: Record<string, string> = {};
    for (const e of entries) {
      if (e.subsection) continue;
      const id = `${e.section.toLowerCase()}.${e.key.toLowerCase()}`;
      if (fields.some((f) => f.id === id)) {
        map[id] = e.value;
      }
    }
    return map;
  }, [entries, fields]);

  const savedHostRules = useMemo<HostRuleRow[]>(() => {
    const grouped = new Map<string, HostRuleRow>();
    for (const e of entries) {
      const sec = e.section.toLowerCase();
      const key = e.key.toLowerCase();
      if (!e.subsection || (sec !== 'http' && sec !== 'https')) continue;
      if (key !== 'proxy' && key !== 'sslverify') continue;
      const mapKey = `${sec}::${e.subsection}`;
      const existing = grouped.get(mapKey) || {
        id: mapKey,
        scheme: sec as 'http' | 'https',
        hostUrl: e.subsection,
        proxy: '',
        sslVerify: '',
      };
      if (key === 'proxy') existing.proxy = e.value;
      if (key === 'sslverify') existing.sslVerify = e.value;
      grouped.set(mapKey, existing);
    }
    return Array.from(grouped.values());
  }, [entries]);

  const [activeIds, setActiveIds] = useState<string[]>([]);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [hostRules, setHostRules] = useState<HostRuleRow[]>([]);
  const [addOpen, setAddOpen] = useState(false);
  const addMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const ids = new Set<string>(Object.keys(savedGlobal));
    if (initialFieldIds) initialFieldIds.forEach((id) => ids.add(id));
    const ordered = fields.map((f) => f.id).filter((id) => ids.has(id));
    const nextDraft: Record<string, string> = {};
    for (const id of ordered) {
      nextDraft[id] = Object.prototype.hasOwnProperty.call(savedGlobal, id)
        ? savedGlobal[id]
        : fields.find((f) => f.id === id)?.defaultValue ?? '';
    }
    setActiveIds(ordered);
    setDraft(nextDraft);
    setHostRules(savedHostRules);
  }, [fields, savedGlobal, savedHostRules, initialFieldIds]);

  useEffect(() => {
    if (!addOpen) return;
    const onDocClick = (ev: MouseEvent) => {
      if (addMenuRef.current && !addMenuRef.current.contains(ev.target as Node)) {
        setAddOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [addOpen]);

  const availableToAdd = useMemo(
    () => fields.filter((f) => !activeIds.includes(f.id)),
    [fields, activeIds],
  );

  const diffOps = useMemo<GitConfigOp[]>(() => {
    const ops: GitConfigOp[] = [];
    // Global http/https keys
    for (const f of fields) {
      const wasSaved = Object.prototype.hasOwnProperty.call(savedGlobal, f.id);
      const isActive = activeIds.includes(f.id);
      if (isActive) {
        const val = (draft[f.id] ?? '').trim();
        if (!wasSaved || savedGlobal[f.id] !== val) {
          if (val !== '' || wasSaved) {
            ops.push({
              action: val === '' ? 'delete' : 'set',
              section: f.section,
              key: f.key,
              value: val,
            });
          }
        }
      } else if (wasSaved) {
        ops.push({ action: 'delete', section: f.section, key: f.key });
      }
    }

    // Per-host rules diff
    const nextMap = new Map<string, HostRuleRow>();
    for (const r of hostRules) {
      const host = r.hostUrl.trim();
      if (!host) continue;
      nextMap.set(`${r.scheme}::${host}`, { ...r, hostUrl: host });
    }
    const prevMap = new Map<string, HostRuleRow>();
    for (const r of savedHostRules) {
      prevMap.set(`${r.scheme}::${r.hostUrl}`, r);
    }

    for (const [key, prev] of prevMap.entries()) {
      const next = nextMap.get(key);
      if (!next) {
        if (prev.proxy) {
          ops.push({ action: 'delete', section: prev.scheme, subsection: prev.hostUrl, key: 'proxy' });
        }
        if (prev.sslVerify) {
          ops.push({ action: 'delete', section: prev.scheme, subsection: prev.hostUrl, key: 'sslVerify' });
        }
      }
    }
    for (const [key, next] of nextMap.entries()) {
      const prev = prevMap.get(key);
      const nextProxy = next.proxy.trim();
      const nextSsl = next.sslVerify.trim();
      if ((prev?.proxy || '') !== nextProxy) {
        ops.push({
          action: nextProxy ? 'set' : 'delete',
          section: next.scheme,
          subsection: next.hostUrl,
          key: 'proxy',
          value: nextProxy,
        });
      }
      if ((prev?.sslVerify || '') !== nextSsl) {
        ops.push({
          action: nextSsl ? 'set' : 'delete',
          section: next.scheme,
          subsection: next.hostUrl,
          key: 'sslVerify',
          value: nextSsl,
        });
      }
    }

    return ops;
  }, [fields, savedGlobal, activeIds, draft, hostRules, savedHostRules]);

  const addHostRule = (hostUrl = 'https://github.com', proxy = 'http://127.0.0.1:7890') => {
    setHostRules((prev) => [
      ...prev,
      {
        id: `new-${Date.now()}-${Math.random()}`,
        scheme: 'http',
        hostUrl,
        proxy,
        sslVerify: '',
      },
    ]);
  };

  const handleAddField = (f: GitFieldDef) => {
    setActiveIds((prev) => (prev.includes(f.id) ? prev : [...prev, f.id]));
    setDraft((prev) => ({ ...prev, [f.id]: prev[f.id] ?? f.defaultValue }));
    setAddOpen(false);
  };

  const handleRemoveModule = () => {
    const deleteOps: GitConfigOp[] = [];
    for (const f of fields) {
      if (Object.prototype.hasOwnProperty.call(savedGlobal, f.id)) {
        deleteOps.push({ action: 'delete', section: f.section, key: f.key });
      }
    }
    for (const r of savedHostRules) {
      if (r.proxy) deleteOps.push({ action: 'delete', section: r.scheme, subsection: r.hostUrl, key: 'proxy' });
      if (r.sslVerify) deleteOps.push({ action: 'delete', section: r.scheme, subsection: r.hostUrl, key: 'sslVerify' });
    }
    if (deleteOps.length > 0) {
      onSaveOps('移除「网络与代理」模块配置', deleteOps);
      return;
    }
    onRemoveModule();
  };

  return (
    <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (diffOps.length > 0) onSaveOps('更新「网络与代理」配置', diffOps);
        }}
        className="space-y-4"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Globe className="h-4 w-4 text-sky-400" />
              <h2 className="text-base font-semibold text-slate-100">{module.title}</h2>
              <StatusBadge tone="ok">常用</StatusBadge>
              {diffOps.length > 0 && <StatusBadge tone="warn">有未保存改动</StatusBadge>}
            </div>
            <p className="mt-1 text-xs text-slate-400">{module.subtitle}</p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {availableToAdd.length > 0 && (
              <div ref={addMenuRef} className="relative">
                <button
                  type="button"
                  onClick={() => setAddOpen((v) => !v)}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs text-slate-200 hover:bg-slate-700"
                >
                  <Plus className="h-3.5 w-3.5 text-sky-400" />
                  添加全局项
                  <ChevronDown className="h-3 w-3 text-slate-400" />
                </button>
                {addOpen && (
                  <div className="absolute right-0 z-30 mt-1.5 w-72 rounded-xl border border-slate-700 bg-slate-900 p-1.5 shadow-2xl shadow-black/60">
                    {availableToAdd.map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => handleAddField(f)}
                        className="w-full rounded-lg px-2.5 py-2 text-left hover:bg-slate-800"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-medium text-slate-100">{f.label}</span>
                          <code className="text-[10px] text-sky-400">
                            {f.section}.{f.key}
                          </code>
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-400">{f.description}</div>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={() => addHostRule()}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs text-slate-200 hover:bg-slate-700"
            >
              <Plus className="h-3.5 w-3.5 text-emerald-400" />
              按域名代理
            </button>

            <button
              type="submit"
              disabled={diffOps.length === 0}
              className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-40"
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

        {/* Global network fields */}
        {activeIds.length > 0 && (
          <div className="grid gap-3 sm:grid-cols-2">
            {activeIds.map((id) => {
              const f = fields.find((x) => x.id === id);
              if (!f) return null;
              const val = draft[id] ?? '';
              return (
                <div key={id} className="rounded-lg border border-slate-800 bg-slate-950/60 p-3.5 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-medium text-slate-100">{f.label}</span>
                        <code className="rounded bg-slate-800/80 px-1.5 py-0.5 text-[10px] text-sky-300">
                          {f.section}.{f.key}
                        </code>
                      </div>
                      <p className="mt-0.5 text-[11px] text-slate-400">{f.description}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setActiveIds((prev) => prev.filter((x) => x !== id))}
                      className="rounded p-1 text-slate-500 hover:bg-slate-800 hover:text-rose-300"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  {f.kind === 'select' && f.options ? (
                    <Select
                      value={val}
                      onChange={(next) => setDraft((prev) => ({ ...prev, [id]: next }))}
                      options={f.options}
                      className="py-2 text-xs"
                    />
                  ) : f.kind === 'combo' && f.suggestions ? (
                    <ComboInput
                      value={val}
                      onChange={(next) => setDraft((prev) => ({ ...prev, [id]: next }))}
                      suggestions={f.suggestions}
                      placeholder={f.placeholder}
                    />
                  ) : (
                    <input
                      value={val}
                      onChange={(e) => setDraft((prev) => ({ ...prev, [id]: e.target.value }))}
                      placeholder={f.placeholder}
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100"
                    />
                  )}
                  {f.dangerHint && val === 'false' && (
                    <p className="text-[11px] text-amber-300/90">{f.dangerHint}</p>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* Per-host rules */}
        {hostRules.length > 0 && (
          <div className="space-y-2">
            <div className="text-xs font-medium text-slate-300">
              按域名定向配置 <code className="text-slate-400">([http "https://..."])</code>
            </div>
            {hostRules.map((row, idx) => (
              <div
                key={row.id}
                className="grid gap-2.5 rounded-lg border border-slate-800 bg-slate-950/60 p-3 sm:grid-cols-12"
              >
                <div className="sm:col-span-4">
                  <label className="text-[11px] text-slate-400">目标站点前缀</label>
                  <ComboInput
                    className="mt-1"
                    value={row.hostUrl}
                    onChange={(v) =>
                      setHostRules((prev) => prev.map((r, i) => (i === idx ? { ...r, hostUrl: v } : r)))
                    }
                    suggestions={['https://github.com', 'https://gitlab.com', 'https://bitbucket.org']}
                    placeholder="https://github.com"
                  />
                </div>
                <div className="sm:col-span-4">
                  <label className="text-[11px] text-slate-400">定向代理 (proxy)</label>
                  <ComboInput
                    className="mt-1"
                    value={row.proxy}
                    onChange={(v) =>
                      setHostRules((prev) => prev.map((r, i) => (i === idx ? { ...r, proxy: v } : r)))
                    }
                    suggestions={['http://127.0.0.1:7890', 'socks5://127.0.0.1:7890', 'http://127.0.0.1:7897']}
                    placeholder="留空则不设代理"
                  />
                </div>
                <div className="sm:col-span-3">
                  <label className="text-[11px] text-slate-400">SSL 校验</label>
                  <Select
                    className="mt-1 py-2 text-xs"
                    value={row.sslVerify}
                    onChange={(v) =>
                      setHostRules((prev) => prev.map((r, i) => (i === idx ? { ...r, sslVerify: v } : r)))
                    }
                    options={[
                      { value: '', label: '继承默认' },
                      { value: 'true', label: 'true (校验)' },
                      { value: 'false', label: 'false (跳过)' },
                    ]}
                  />
                </div>
                <div className="flex items-end justify-end sm:col-span-1">
                  <button
                    type="button"
                    onClick={() => setHostRules((prev) => prev.filter((_, i) => i !== idx))}
                    className="rounded-lg border border-rose-500/30 p-2 text-rose-300 hover:bg-rose-500/15"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {activeIds.length === 0 && hostRules.length === 0 && (
          <div className="rounded-lg border border-dashed border-slate-700 bg-slate-950/40 px-4 py-6 text-center text-xs text-slate-400">
            推荐点击「+ 按域名代理」只对 GitHub 等外网域名启用代理，避免影响公司内网 GitLab
          </div>
        )}
      </form>
    </section>
  );
};
