import React, { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, FileCode2, Plus, Search, Sparkles } from 'lucide-react';
import { api } from '../api/client';
import type {
  EditPreviewResponse,
  GitConfigFileSnapshot,
  GitConfigOp,
  GitOverview,
} from '../types/api';
import { PageSkeleton } from '../components/PageSkeleton';
import { StatusBadge } from '../components/StatusBadge';
import { AllowedSignersCard } from '../components/git/AllowedSignersCard';
import {
  AliasCard,
  SafeDirectoryCard,
  UrlRewriteCard,
} from '../components/git/CommonListCards';
import {
  CredentialCard,
  CustomEntriesCard,
} from '../components/git/CredentialAndCustomCards';
import { IncludesModuleCard } from '../components/git/IncludesModuleCard';
import { KeyValueModuleCard } from '../components/git/KeyValueModuleCard';
import { ModulePickerModal } from '../components/git/ModulePickerModal';
import { NetworkModuleCard } from '../components/git/NetworkModuleCard';
import { SigningModuleCard } from '../components/git/SigningModuleCard';
import { SimulatorModal } from '../components/git/SimulatorModal';
import {
  detectModulesFromEntries,
  getCustomEntries,
  getModuleDef,
  GIT_MODULES,
  type GitModuleId,
} from '../components/git/catalog';

interface GitPageProps {
  git: GitOverview | null;
  onRequestDiff: (
    title: string,
    buildPreview: () => Promise<EditPreviewResponse>,
    applyCommit: () => Promise<EditPreviewResponse>,
  ) => void;
  onNotify: (tone: 'ok' | 'error', text: string) => void;
}

interface TargetFileOption {
  path: string;
  label: string;
  displayPath: string;
  isGlobal: boolean;
  reasons: string[];
  snapshot: GitConfigFileSnapshot;
}

export const GitPage: React.FC<GitPageProps> = ({ git, onRequestDiff, onNotify }) => {
  const [selectedFile, setSelectedFile] = useState<string>('');
  const [manualModules, setManualModules] = useState<GitModuleId[]>([]);
  const [hiddenModules, setHiddenModules] = useState<GitModuleId[]>([]);
  const [initialFieldsMap, setInitialFieldsMap] = useState<Partial<Record<GitModuleId, string[]>>>({});

  const [pickerOpen, setPickerOpen] = useState(false);
  const [simOpen, setSimOpen] = useState(false);

  const fileOptions = useMemo<TargetFileOption[]>(() => {
    if (!git) return [];
    const globalSnap: GitConfigFileSnapshot = git.global_config || {
      path: '~/.gitconfig',
      display_path: '~/.gitconfig',
      exists: true,
      entries: [],
    };
    const map = new Map<string, TargetFileOption>();
    map.set(globalSnap.path, {
      path: globalSnap.path,
      label: '~/.gitconfig',
      displayPath: globalSnap.display_path,
      isGlobal: true,
      reasons: ['全局主配置'],
      snapshot: globalSnap,
    });

    for (const r of git.include_rules || []) {
      const existing = map.get(r.path);
      if (existing) {
        existing.reasons.push(`include: ${r.raw_path}`);
      } else {
        map.set(r.path, {
          path: r.path,
          label: r.raw_path,
          displayPath: r.config?.display_path || r.raw_path,
          isGlobal: false,
          reasons: ['[include] 公共引入'],
          snapshot: r.config || {
            path: r.path,
            display_path: r.raw_path,
            exists: r.exists,
            entries: [],
          },
        });
      }
    }

    for (const r of git.include_if_rules || []) {
      const existing = map.get(r.path);
      if (existing) {
        existing.reasons.push(r.condition);
      } else {
        map.set(r.path, {
          path: r.path,
          label: r.raw_path,
          displayPath: r.config?.display_path || r.raw_path,
          isGlobal: false,
          reasons: [r.condition],
          snapshot: r.config || {
            path: r.path,
            display_path: r.raw_path,
            exists: r.exists,
            entries: [],
          },
        });
      }
    }
    return Array.from(map.values());
  }, [git]);

  useEffect(() => {
    if (fileOptions.length === 0) return;
    if (!selectedFile || !fileOptions.some((f) => f.path === selectedFile)) {
      setSelectedFile(fileOptions[0].path);
    }
  }, [fileOptions, selectedFile]);

  const currentFile = useMemo(
    () => fileOptions.find((f) => f.path === selectedFile) || fileOptions[0] || null,
    [fileOptions, selectedFile],
  );

  const switchTargetFile = (path: string) => {
    setSelectedFile(path);
    setManualModules([]);
    setHiddenModules([]);
    setInitialFieldsMap({});
  };

  const detectedModules = useMemo<GitModuleId[]>(() => {
    if (!git || !currentFile) return [];
    const hasSigners = (git.allowed_signers || []).length > 0;
    return detectModulesFromEntries(
      currentFile.snapshot.entries || [],
      currentFile.isGlobal,
      hasSigners,
    );
  }, [git, currentFile]);

  const activeModules = useMemo<GitModuleId[]>(() => {
    const activeSet = new Set<GitModuleId>(detectedModules);
    for (const m of manualModules) activeSet.add(m);
    for (const h of hiddenModules) {
      if (currentFile?.isGlobal && h === 'identity') continue;
      activeSet.delete(h);
    }
    return GIT_MODULES.map((m) => m.id).filter((id) => activeSet.has(id));
  }, [detectedModules, manualModules, hiddenModules, currentFile]);

  if (!git || !currentFile) {
    return <PageSkeleton label="正在加载 Git 配置..." />;
  }

  const entries = currentFile.snapshot.entries || [];
  const customEntries = getCustomEntries(entries, currentFile.isGlobal);
  const targetFileParam = currentFile.isGlobal ? undefined : currentFile.path;

  const handleSaveOps = (summary: string, ops: GitConfigOp[], clearManualId?: GitModuleId) => {
    if (ops.length === 0) return;
    const title = currentFile.isGlobal ? summary : `${summary} (${currentFile.displayPath})`;
    onRequestDiff(
      title,
      () =>
        api.updateGitConfig({
          target_file: targetFileParam,
          summary: title,
          ops,
          dry_run: true,
        }),
      async () => {
        const res = await api.updateGitConfig({
          target_file: targetFileParam,
          summary: title,
          ops,
          dry_run: false,
        });
        if (clearManualId) {
          setManualModules((prev) => prev.filter((x) => x !== clearManualId));
        }
        setInitialFieldsMap({});
        return res;
      },
    );
  };

  const makeCardSaveOps = (modId: GitModuleId) => (summary: string, ops: GitConfigOp[]) => {
    const isRemoval = ops.every(
      (o) => o.action === 'delete' || (o.action === 'replace_all' && (!o.values || o.values.length === 0)),
    );
    handleSaveOps(summary, ops, isRemoval ? modId : undefined);
  };

  const handleAddModule = (id: GitModuleId, selectedFieldIds?: string[]) => {
    setHiddenModules((prev) => prev.filter((x) => x !== id));
    setManualModules((prev) => (prev.includes(id) ? prev : [...prev, id]));
    if (selectedFieldIds && selectedFieldIds.length > 0) {
      setInitialFieldsMap((prev) => ({
        ...prev,
        [id]: Array.from(new Set([...(prev[id] || []), ...selectedFieldIds])),
      }));
    }
  };

  const handleRemoveModuleFromView = (id: GitModuleId) => {
    setManualModules((prev) => prev.filter((x) => x !== id));
    setHiddenModules((prev) => (prev.includes(id) ? prev : [...prev, id]));
    setInitialFieldsMap((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
  };

  const unaddedQuickChips = GIT_MODULES.filter(
    (m) =>
      !activeModules.includes(m.id) &&
      (currentFile.isGlobal || !m.globalOnly) &&
      m.id !== 'identity',
  );

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-100">Git 通用模块化配置</h1>
          <p className="mt-1 text-sm text-slate-400">
            按需拼装 <code className="text-slate-300">~/.gitconfig</code> 与{' '}
            <code className="text-slate-300">includeIf</code> 子文件，原位无损编辑、Diff 预览与自动备份
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setSimOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-xs text-slate-200 hover:bg-slate-700"
          >
            <Search className="h-3.5 w-3.5 text-sky-400" />
            生效配置检测
          </button>
          <button
            type="button"
            onClick={() => setPickerOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-sky-500"
          >
            <Plus className="h-3.5 w-3.5" />
            添加配置模块
          </button>
        </div>
      </div>

      {/* Target config file switcher */}
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-800 bg-slate-900/60 p-3">
        <span className="inline-flex items-center gap-1.5 px-1 text-xs text-slate-400">
          <FileCode2 className="h-3.5 w-3.5 text-sky-400" />
          编辑目标：
        </span>
        {fileOptions.map((opt) => {
          const active = opt.path === currentFile.path;
          return (
            <button
              key={opt.path}
              type="button"
              onClick={() => switchTargetFile(opt.path)}
              title={opt.reasons.join(' | ')}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 font-mono text-xs transition ${
                active
                  ? 'border-sky-500/60 bg-sky-500/15 text-sky-200'
                  : 'border-slate-800 bg-slate-950/60 text-slate-300 hover:border-slate-700 hover:text-slate-100'
              }`}
            >
              <span>{opt.label}</span>
              <span className="rounded bg-slate-800/90 px-1.5 py-0.5 text-[10px] text-slate-400">
                {opt.snapshot.entries.length}
              </span>
            </button>
          );
        })}
      </div>

      {/* Sub-file context banner */}
      {!currentFile.isGlobal && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-sky-500/30 bg-sky-500/10 px-4 py-3 text-xs">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium text-sky-200">
                正在编辑子配置文件：<code className="text-slate-100">{currentFile.displayPath}</code>
              </span>
              {!currentFile.snapshot.exists && <StatusBadge tone="warn">保存时将自动创建</StatusBadge>}
            </div>
            <div className="text-[11px] text-sky-200/80">
              触发条件：{currentFile.reasons.join(' ； ')}
            </div>
          </div>
          <button
            type="button"
            onClick={() => switchTargetFile(fileOptions[0].path)}
            className="inline-flex items-center gap-1 rounded-lg border border-sky-400/40 bg-slate-900/70 px-3 py-1.5 text-xs text-sky-200 hover:bg-slate-900"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            返回 ~/.gitconfig
          </button>
        </div>
      )}

      {/* Modular cards stack */}
      <div className="space-y-4">
        {activeModules.length === 0 && (
          <div className="rounded-xl border border-dashed border-slate-700 bg-slate-900/40 px-6 py-10 text-center space-y-3">
            <div className="text-sm font-medium text-slate-200">该子配置文件目前为空</div>
            <p className="text-xs text-slate-400">
              点击「添加配置模块」按需加入基础身份、代理、自定义 SSH 命令或签名等任意模块
            </p>
            <button
              type="button"
              onClick={() => setPickerOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-4 py-2 text-xs font-medium text-white hover:bg-sky-500"
            >
              <Plus className="h-3.5 w-3.5" />
              添加配置模块
            </button>
          </div>
        )}

        {activeModules.map((modId) => {
          const mod = getModuleDef(modId);

          if (modId === 'identity' || modId === 'core' || modId === 'workflow' || modId === 'diffmerge') {
            return (
              <KeyValueModuleCard
                key={`${currentFile.path}-${modId}`}
                module={mod}
                entries={entries}
                initialFieldIds={initialFieldsMap[modId]}
                pinned={currentFile.isGlobal && modId === 'identity'}
                onSaveOps={makeCardSaveOps(modId)}
                onRemoveModule={() => handleRemoveModuleFromView(modId)}
              />
            );
          }

          if (modId === 'network') {
            return (
              <NetworkModuleCard
                key={`${currentFile.path}-network`}
                module={mod}
                entries={entries}
                initialFieldIds={initialFieldsMap.network}
                onSaveOps={makeCardSaveOps(modId)}
                onRemoveModule={() => handleRemoveModuleFromView('network')}
              />
            );
          }

          if (modId === 'alias') {
            return (
              <AliasCard
                key={`${currentFile.path}-alias`}
                entries={entries}
                onSaveOps={makeCardSaveOps(modId)}
                onRemoveModule={() => handleRemoveModuleFromView('alias')}
              />
            );
          }

          if (modId === 'signing') {
            return (
              <SigningModuleCard
                key={`${currentFile.path}-signing`}
                git={git}
                entries={entries}
                isGlobal={currentFile.isGlobal}
                onSwitchSigning={(payload) =>
                  onRequestDiff(
                    `更新提交签名配置 (${payload.mode})`,
                    () =>
                      api.switchGitSigning({
                        ...payload,
                        target_file: targetFileParam,
                        dry_run: true,
                      }),
                    () =>
                      api.switchGitSigning({
                        ...payload,
                        target_file: targetFileParam,
                        dry_run: false,
                      }),
                  )
                }
                onSaveOps={makeCardSaveOps(modId)}
                onOpenAllowedSigners={
                  currentFile.isGlobal ? () => handleAddModule('allowed_signers') : undefined
                }
                onRemoveModule={() => handleRemoveModuleFromView('signing')}
                onNotify={onNotify}
              />
            );
          }

          if (modId === 'allowed_signers' && currentFile.isGlobal) {
            return (
              <AllowedSignersCard
                key="global-allowed-signers"
                git={git}
                onSaveSigners={(signerEntries) =>
                  onRequestDiff(
                    '更新 Git allowed_signers 授权公钥',
                    () => api.updateAllowedSigners({ entries: signerEntries, dry_run: true }),
                    () => api.updateAllowedSigners({ entries: signerEntries, dry_run: false }),
                  )
                }
                onRemoveModule={() => handleRemoveModuleFromView('allowed_signers')}
                onNotify={onNotify}
              />
            );
          }

          if (modId === 'includes' && currentFile.isGlobal) {
            return (
              <IncludesModuleCard
                key="global-includes"
                git={git}
                onUpsertIncludeIf={(payload) =>
                  onRequestDiff(
                    `保存 includeIf 规则 (${payload.condition})`,
                    () => api.upsertIncludeIf({ ...payload, dry_run: true }),
                    () => api.upsertIncludeIf({ ...payload, dry_run: false }),
                  )
                }
                onDeleteIncludeIf={(condition) =>
                  onRequestDiff(
                    `删除 includeIf 规则 ${condition}`,
                    () => api.deleteIncludeIf(condition, true),
                    () => api.deleteIncludeIf(condition, false),
                  )
                }
                onSaveOps={makeCardSaveOps(modId)}
                onOpenSubFile={(path) => switchTargetFile(path)}
                onRemoveModule={() => handleRemoveModuleFromView('includes')}
              />
            );
          }

          if (modId === 'url_rewrite') {
            return (
              <UrlRewriteCard
                key={`${currentFile.path}-url-rewrite`}
                entries={entries}
                onSaveOps={makeCardSaveOps(modId)}
                onRemoveModule={() => handleRemoveModuleFromView('url_rewrite')}
              />
            );
          }

          if (modId === 'credential') {
            return (
              <CredentialCard
                key={`${currentFile.path}-credential`}
                git={git}
                entries={entries}
                isGlobal={currentFile.isGlobal}
                onSaveOps={makeCardSaveOps(modId)}
                onRemoveModule={() => handleRemoveModuleFromView('credential')}
              />
            );
          }

          if (modId === 'safe_dir') {
            return (
              <SafeDirectoryCard
                key={`${currentFile.path}-safe-dir`}
                entries={entries}
                onSaveOps={makeCardSaveOps(modId)}
                onRemoveModule={() => handleRemoveModuleFromView('safe_dir')}
              />
            );
          }

          if (modId === 'custom') {
            return (
              <CustomEntriesCard
                key={`${currentFile.path}-custom`}
                entries={customEntries}
                onSaveOps={makeCardSaveOps(modId)}
                onRemoveModule={() => handleRemoveModuleFromView('custom')}
              />
            );
          }

          return null;
        })}
      </div>

      {/* Bottom quick-add dock */}
      {unaddedQuickChips.length > 0 && (
        <section className="rounded-xl border border-dashed border-slate-800 bg-slate-900/35 p-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-300">还可以动态添加更多模块：</span>
            <button
              type="button"
              onClick={() => setPickerOpen(true)}
              className="inline-flex items-center gap-1 text-xs text-sky-400 hover:text-sky-300"
            >
              <Sparkles className="h-3.5 w-3.5" />
              浏览全部模块与一键预设
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            {unaddedQuickChips.map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => handleAddModule(m.id)}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-950/70 px-2.5 py-1.5 text-xs text-slate-300 hover:border-sky-500/50 hover:text-sky-200"
              >
                <Plus className="h-3 w-3 text-sky-400" />
                {m.title}
                {m.tier === 'advanced' && (
                  <span className="ml-0.5 text-[10px] text-amber-400/80">高级</span>
                )}
              </button>
            ))}
          </div>
        </section>
      )}

      <ModulePickerModal
        open={pickerOpen}
        isGlobal={currentFile.isGlobal}
        activeModules={activeModules}
        onClose={() => setPickerOpen(false)}
        onAddModule={handleAddModule}
        onApplyPreset={handleSaveOps}
      />

      <SimulatorModal open={simOpen} onClose={() => setSimOpen(false)} onNotify={onNotify} />
    </div>
  );
};
