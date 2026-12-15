import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Plus, Save, Trash2, X } from 'lucide-react';
import type { GitConfigEntry, GitConfigOp } from '../../types/api';
import { ComboInput } from '../ComboInput';
import { Select } from '../Select';
import { StatusBadge } from '../StatusBadge';
import type { GitFieldDef, GitModuleDef } from './catalog';

interface KeyValueModuleCardProps {
  module: GitModuleDef;
  entries: GitConfigEntry[];
  /** Optional initial field IDs pre-selected when user adds this module fresh. */
  initialFieldIds?: string[];
  pinned?: boolean;
  onSaveOps: (summary: string, ops: GitConfigOp[]) => void;
  onRemoveModule: () => void;
}

export const KeyValueModuleCard: React.FC<KeyValueModuleCardProps> = ({
  module,
  entries,
  initialFieldIds,
  pinned = false,
  onSaveOps,
  onRemoveModule,
}) => {
  const fields = useMemo(() => module.fields || [], [module.fields]);

  const savedMap = useMemo(() => {
    const map: Record<string, string> = {};
    for (const e of entries) {
      if (e.subsection) continue;
      const id = `${e.section.toLowerCase()}.${e.key.toLowerCase()}`;
      map[id] = e.value;
    }
    return map;
  }, [entries]);

  const savedFieldIds = useMemo(
    () => fields.filter((f) => Object.prototype.hasOwnProperty.call(savedMap, f.id)).map((f) => f.id),
    [fields, savedMap],
  );

  const [activeIds, setActiveIds] = useState<string[]>([]);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [addOpen, setAddOpen] = useState(false);
  const addMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const base = new Set<string>(savedFieldIds);
    if (pinned && fields.length > 0 && base.size === 0) {
      fields.forEach((f) => base.add(f.id));
    }
    if (initialFieldIds && initialFieldIds.length > 0) {
      initialFieldIds.forEach((id) => base.add(id));
    }
    const ordered = fields.map((f) => f.id).filter((id) => base.has(id));
    const nextDraft: Record<string, string> = {};
    for (const id of ordered) {
      if (Object.prototype.hasOwnProperty.call(savedMap, id)) {
        nextDraft[id] = savedMap[id];
      } else {
        const def = fields.find((f) => f.id === id);
        nextDraft[id] = def?.defaultValue ?? '';
      }
    }
    setActiveIds(ordered);
    setDraft(nextDraft);
  }, [fields, savedFieldIds, savedMap, pinned, initialFieldIds]);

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
    for (const f of fields) {
      const wasSaved = Object.prototype.hasOwnProperty.call(savedMap, f.id);
      const isActive = activeIds.includes(f.id);
      if (isActive) {
        const val = (draft[f.id] ?? '').trim();
        if (!wasSaved || savedMap[f.id] !== val) {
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
        ops.push({
          action: 'delete',
          section: f.section,
          key: f.key,
        });
      }
    }
    return ops;
  }, [fields, savedMap, activeIds, draft]);

  const isDirty = diffOps.length > 0;

  const handleAddField = (field: GitFieldDef) => {
    setActiveIds((prev) => (prev.includes(field.id) ? prev : [...prev, field.id]));
    setDraft((prev) => ({
      ...prev,
      [field.id]: prev[field.id] ?? field.defaultValue,
    }));
    setAddOpen(false);
  };

  const handleRemoveField = (fieldId: string) => {
    setActiveIds((prev) => prev.filter((id) => id !== fieldId));
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (diffOps.length === 0) return;
    onSaveOps(`更新「${module.title}」配置`, diffOps);
  };

  const handleRemoveEntireModule = () => {
    const deleteOps: GitConfigOp[] = savedFieldIds.map((id) => {
      const f = fields.find((x) => x.id === id)!;
      return { action: 'delete', section: f.section, key: f.key };
    });
    if (deleteOps.length > 0) {
      onSaveOps(`移除「${module.title}」模块配置`, deleteOps);
      return;
    }
    onRemoveModule();
  };

  const tierTone = module.tier === 'basic' ? 'info' : module.tier === 'common' ? 'ok' : 'warn';
  const tierLabel = module.tier === 'basic' ? '基础' : module.tier === 'common' ? '常用' : '高级';

  return (
    <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
      <form onSubmit={handleSave} className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-semibold text-slate-100">{module.title}</h2>
              <StatusBadge tone={tierTone}>{tierLabel}</StatusBadge>
              {isDirty && <StatusBadge tone="warn">有未保存改动</StatusBadge>}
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
                  添加项
                  <ChevronDown className="h-3 w-3 text-slate-400" />
                </button>
                {addOpen && (
                  <div className="absolute right-0 z-30 mt-1.5 w-72 rounded-xl border border-slate-700 bg-slate-900 p-1.5 shadow-2xl shadow-black/60">
                    <div className="px-2 py-1 text-[11px] text-slate-400">选择要添加到本卡片的配置项</div>
                    <div className="max-h-64 space-y-0.5 overflow-y-auto">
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
                  </div>
                )}
              </div>
            )}

            <button
              type="submit"
              disabled={!isDirty}
              className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Save className="h-3.5 w-3.5" />
              预览保存
            </button>

            {!pinned && (
              <button
                type="button"
                onClick={handleRemoveEntireModule}
                title="移除此模块"
                className="rounded-lg border border-rose-500/30 p-1.5 text-rose-300 hover:bg-rose-500/15"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        {activeIds.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-700 bg-slate-950/40 p-4 space-y-2.5">
            <div className="text-xs text-slate-400">
              点击下方任意常用项添加到本卡片（只有保存后才会写入配置文件）：
            </div>
            <div className="flex flex-wrap gap-1.5">
              {fields.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => handleAddField(f)}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs text-slate-200 hover:border-sky-500/60 hover:text-sky-200"
                >
                  <Plus className="h-3 w-3 text-sky-400" />
                  {f.label}
                  <code className="text-[10px] text-slate-400">{f.section}.{f.key}</code>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            {activeIds.map((id) => {
              const f = fields.find((x) => x.id === id);
              if (!f) return null;
              const val = draft[id] ?? '';
              const isNew = !Object.prototype.hasOwnProperty.call(savedMap, id);

              return (
                <div
                  key={id}
                  className="rounded-lg border border-slate-800 bg-slate-950/60 p-3.5 space-y-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-medium text-slate-100">{f.label}</span>
                        <code className="rounded bg-slate-800/80 px-1.5 py-0.5 text-[10px] text-sky-300">
                          {f.section}.{f.key}
                        </code>
                        {isNew && (
                          <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-300">
                            待写入
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 text-[11px] text-slate-400">{f.description}</p>
                    </div>
                    {!(pinned && (id === 'user.name' || id === 'user.email')) && (
                      <button
                        type="button"
                        onClick={() => handleRemoveField(id)}
                        title="移除此配置项"
                        className="rounded p-1 text-slate-500 hover:bg-slate-800 hover:text-rose-300"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>

                  {f.kind === 'select' && f.options ? (
                    <Select
                      value={val}
                      onChange={(next) => setDraft((prev) => ({ ...prev, [id]: next }))}
                      options={
                        f.options.some((o) => o.value === val) || val === ''
                          ? f.options
                          : [...f.options, { value: val, label: `${val} (当前值)` }]
                      }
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
                      type="text"
                      value={val}
                      onChange={(e) => setDraft((prev) => ({ ...prev, [id]: e.target.value }))}
                      placeholder={f.placeholder}
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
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
      </form>
    </section>
  );
};
