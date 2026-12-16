import React, { useMemo, useState } from 'react';
import { Check, Plus, Search, Sparkles, X } from 'lucide-react';
import type { GitConfigOp } from '../../types/api';
import { StatusBadge } from '../StatusBadge';
import { Modal } from '../Modal';
import {
  buildPresetOps,
  GIT_MODULES,
  GIT_PRESETS,
  type GitModuleDef,
  type GitModuleId,
  type GitPresetDef,
} from './catalog';

interface ModulePickerModalProps {
  open: boolean;
  isGlobal: boolean;
  activeModules: GitModuleId[];
  onClose: () => void;
  onAddModule: (id: GitModuleId, selectedFieldIds?: string[]) => void;
  onApplyPreset: (summary: string, ops: GitConfigOp[]) => void;
}

type PickerTab = 'all' | 'common' | 'advanced' | 'presets';

export const ModulePickerModal: React.FC<ModulePickerModalProps> = ({
  open,
  isGlobal,
  activeModules,
  onClose,
  onAddModule,
  onApplyPreset,
}) => {
  const [tab, setTab] = useState<PickerTab>('all');
  const [query, setQuery] = useState('');
  const [pickingModule, setPickingModule] = useState<GitModuleDef | null>(null);
  const [checkedFields, setCheckedFields] = useState<string[]>([]);

  const filteredModules = useMemo(() => {
    const q = query.trim().toLowerCase();
    return GIT_MODULES.filter((m) => {
      if (!isGlobal && m.globalOnly) return false;
      if (tab === 'common' && m.tier !== 'common' && m.tier !== 'basic') return false;
      if (tab === 'advanced' && m.tier !== 'advanced' && m.tier !== 'custom') return false;
      if (tab === 'presets') return false;
      if (!q) return true;
      return (
        m.title.toLowerCase().includes(q) ||
        m.subtitle.toLowerCase().includes(q) ||
        m.keywords.some((k) => k.includes(q)) ||
        (m.fields || []).some(
          (f) => f.label.toLowerCase().includes(q) || f.id.includes(q),
        )
      );
    });
  }, [isGlobal, tab, query]);

  const filteredPresets = useMemo(() => {
    const q = query.trim().toLowerCase();
    return GIT_PRESETS.filter((p) => {
      if (!q) return true;
      return (
        p.title.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q) ||
        p.items.some((i) => `${i.section}.${i.key}`.toLowerCase().includes(q) || i.label.toLowerCase().includes(q))
      );
    });
  }, [query]);

  if (!open) return null;

  const handleSelectModule = (mod: GitModuleDef) => {
    if (mod.fields && mod.fields.length > 0 && mod.id !== 'identity') {
      setPickingModule(mod);
      setCheckedFields(mod.fields.slice(0, 2).map((f) => f.id));
      return;
    }
    onAddModule(mod.id);
    onClose();
  };

  const handleConfirmFieldPick = () => {
    if (!pickingModule) return;
    onAddModule(pickingModule.id, checkedFields);
    setPickingModule(null);
    onClose();
  };

  const handleRunPreset = (preset: GitPresetDef) => {
    onApplyPreset(`应用预设：${preset.title}`, buildPresetOps(preset));
    onClose();
  };

  return (
    <Modal
      dismissible
      onClose={() => {
        setPickingModule(null);
        onClose();
      }}
    >
      <div className="flex max-h-[85vh] w-full max-w-3xl flex-col rounded-xl border border-slate-700 bg-slate-900 shadow-2xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-800 p-5">
          <div>
            <h3 className="text-base font-semibold text-slate-100">
              {pickingModule ? `选择「${pickingModule.title}」中要配置的常用项` : '添加配置模块或预设'}
            </h3>
            <p className="mt-1 text-xs text-slate-400">
              {pickingModule
                ? '只勾选你需要的条目，之后也可以随时在卡片内动态增删'
                : '按需添加常用配置、高级模块或一键推荐组合，未添加的项不会写入配置文件'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setPickingModule(null);
              onClose();
            }}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {pickingModule ? (
          /* Step 2: pick concrete items inside the selected topic module */
          <div className="flex-1 space-y-4 overflow-y-auto p-5">
            <div className="grid gap-2.5 sm:grid-cols-2">
              {(pickingModule.fields || []).map((f) => {
                const checked = checkedFields.includes(f.id);
                return (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() =>
                      setCheckedFields((prev) =>
                        prev.includes(f.id) ? prev.filter((x) => x !== f.id) : [...prev, f.id],
                      )
                    }
                    className={`flex items-start gap-2.5 rounded-lg border p-3 text-left transition ${
                      checked
                        ? 'border-sky-500/60 bg-sky-500/10'
                        : 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
                    }`}
                  >
                    <div
                      className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                        checked
                          ? 'border-sky-500 bg-sky-500 text-white'
                          : 'border-slate-600 bg-slate-900'
                      }`}
                    >
                      {checked && <Check className="h-3 w-3" />}
                    </div>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-xs font-medium text-slate-100">{f.label}</span>
                        <code className="text-[10px] text-sky-400">
                          {f.section}.{f.key}
                        </code>
                      </div>
                      <p className="mt-0.5 text-[11px] text-slate-400">{f.description}</p>
                    </div>
                  </button>
                );
              })}
            </div>
            <div className="flex items-center justify-between border-t border-slate-800 pt-4">
              <button
                type="button"
                onClick={() => setPickingModule(null)}
                className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
              >
                返回模块列表
              </button>
              <button
                type="button"
                onClick={handleConfirmFieldPick}
                className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-sky-500"
              >
                <Plus className="h-3.5 w-3.5" />
                添加模块（已选 {checkedFields.length} 项）
              </button>
            </div>
          </div>
        ) : (
          /* Step 1: search & browse modules / presets */
          <>
            <div className="flex flex-wrap items-center gap-3 border-b border-slate-800 px-5 py-3">
              <div className="relative min-w-52 flex-1">
                <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="搜索模块或配置项，如 rebase、proxy、alias、includeIf..."
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 py-1.5 pr-3 pl-8 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                />
              </div>
              <div className="flex flex-wrap gap-1">
                {(
                  [
                    ['all', '全部'],
                    ['common', '常用配置'],
                    ['advanced', '高级配置'],
                    ['presets', '一键预设'],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setTab(id)}
                    className={`rounded-lg px-2.5 py-1.5 text-xs transition ${
                      tab === id
                        ? 'bg-sky-600 text-white'
                        : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex-1 space-y-5 overflow-y-auto p-5">
              {tab !== 'presets' && (
                <div className="grid gap-3 sm:grid-cols-2">
                  {filteredModules.map((mod) => {
                    const alreadyActive = activeModules.includes(mod.id);
                    const tierTone =
                      mod.tier === 'basic'
                        ? 'info'
                        : mod.tier === 'common'
                          ? 'ok'
                          : mod.tier === 'advanced'
                            ? 'warn'
                            : 'info';
                    const tierText =
                      mod.tier === 'basic'
                        ? '基础'
                        : mod.tier === 'common'
                          ? '常用'
                          : mod.tier === 'advanced'
                            ? '高级'
                            : '自定义';

                    return (
                      <button
                        key={mod.id}
                        type="button"
                        onClick={() => handleSelectModule(mod)}
                        className={`flex flex-col justify-between rounded-xl border p-3.5 text-left transition ${
                          alreadyActive
                            ? 'border-slate-700/80 bg-slate-950/40 hover:border-sky-500/40'
                            : 'border-slate-800 bg-slate-950/70 hover:border-sky-500/60 hover:bg-slate-900'
                        }`}
                      >
                        <div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-sm font-medium text-slate-100">{mod.title}</span>
                            <div className="flex items-center gap-1.5">
                              <StatusBadge tone={tierTone}>{tierText}</StatusBadge>
                              {alreadyActive && <StatusBadge tone="ok">已在页面</StatusBadge>}
                            </div>
                          </div>
                          <p className="mt-1.5 text-xs leading-relaxed text-slate-400">{mod.subtitle}</p>
                        </div>
                        {mod.fields && mod.fields.length > 0 && (
                          <div className="mt-2.5 flex flex-wrap gap-1">
                            {mod.fields.slice(0, 4).map((f) => (
                              <code
                                key={f.id}
                                className="rounded bg-slate-800/90 px-1.5 py-0.5 text-[10px] text-slate-400"
                              >
                                {f.section}.{f.key}
                              </code>
                            ))}
                            {mod.fields.length > 4 && (
                              <span className="text-[10px] text-slate-500">+{mod.fields.length - 4} 项</span>
                            )}
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}

              {(tab === 'presets' || tab === 'all') && filteredPresets.length > 0 && (
                <div className="space-y-2.5">
                  <div className="flex items-center gap-1.5 text-xs font-medium text-slate-300">
                    <Sparkles className="h-3.5 w-3.5 text-amber-400" />
                    一键场景预设（直接进入 Diff 预览确认）
                  </div>
                  <div className="grid gap-3">
                    {filteredPresets.map((preset) => (
                      <div
                        key={preset.id}
                        className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-950/70 p-3.5"
                      >
                        <div className="space-y-1.5">
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-medium text-slate-100">{preset.title}</span>
                            <StatusBadge tone="info">{preset.badge}</StatusBadge>
                          </div>
                          <p className="text-xs text-slate-400">{preset.description}</p>
                          <div className="flex flex-wrap gap-1.5">
                            {preset.items.map((item) => (
                              <code
                                key={`${item.section}.${item.subsection || ''}.${item.key}`}
                                className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-sky-300"
                              >
                                {item.section}
                                {item.subsection ? `."${item.subsection}"` : ''}.{item.key}={item.value}
                              </code>
                            ))}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleRunPreset(preset)}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-500"
                        >
                          <Sparkles className="h-3.5 w-3.5" />
                          预览应用
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </Modal>
  );
};
