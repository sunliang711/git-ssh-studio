import React, { useState } from 'react';
import { ArrowDown, ArrowUp, Filter, Layers, Plus, RotateCcw, Star, Trash2 } from 'lucide-react';
import type { GitConfigFileSnapshot, GitOverview } from '../../types/api';
import type { StackItem } from '../git/draftTypes';
import { sameRows } from '../git/listModels';
import type { PendingChange } from '../git/pending';
import { currentStack, homeOf, parseStack, resolvePath, type GitTarget } from '../git/targets';
import type { GitDraftsController } from '../git/useGitDrafts';
import { StatusBadge } from '../StatusBadge';
import { Card, CountBadge, SecondaryButton } from '../ui/primitives';
import { AddConfigFileModal, type InsertPosition } from './AddConfigFileModal';
import { FileSelectPill } from './FileSelectPill';
import { buildFileChoices } from './unifiedModel';

interface ConfigFileStackBarProps {
  git: GitOverview;
  targets: GitTarget[];
  /** null 表示「全部文件（总览视图）」；非空表示仅查看/筛选这一个文件。 */
  filterPath: string | null;
  defaultTargetPath: string;
  changes: PendingChange[];
  controller: GitDraftsController;
  onFilterChange: (path: string | null) => void;
  onDefaultTargetChange: (path: string) => void;
  onPreloadSnapshot?: (snapshot: GitConfigFileSnapshot) => void;
}

/** 顶部配置文件列表：管理文件增删与优先级顺序，同时支持「总览全部分层」或「筛选单文件」。 */
export const ConfigFileStackBar: React.FC<ConfigFileStackBarProps> = ({
  git,
  targets,
  filterPath,
  defaultTargetPath,
  changes,
  controller,
  onFilterChange,
  onDefaultTargetChange,
  onPreloadSnapshot,
}) => {
  const { drafts, updateShared, updateFile } = controller;
  const [adding, setAdding] = useState(false);

  const home = homeOf(git);
  const baseStack = parseStack(git);
  const stack = currentStack(git, drafts);
  const targetMap = new Map(targets.map((t) => [t.path, t]));
  const stackIndexMap = new Map(stack.map((s, i) => [s.path, i]));
  const stackTargets = stack
    .map((s) => targetMap.get(s.path))
    .filter((t): t is GitTarget => Boolean(t));
  const stackDirty = Boolean(drafts.stackOrder && !sameRows(drafts.stackOrder.base, drafts.stackOrder.rows));

  const setStack = (nextRows: StackItem[]) => {
    const base = drafts.stackOrder?.base ?? baseStack;
    updateShared({
      stackOrder: sameRows(base, nextRows) ? undefined : { base, rows: nextRows },
    });
  };

  const moveIndex = (idx: number, delta: -1 | 1) => {
    const nextIdx = idx + delta;
    if (nextIdx < 0 || nextIdx >= stack.length) return;
    const copy = [...stack];
    const [picked] = copy.splice(idx, 1);
    copy.splice(nextIdx, 0, picked);
    setStack(copy);
  };

  const removeInclude = (item: StackItem) => {
    if (item.isMain) return;
    const next = stack.filter((s) => s.id !== item.id);
    setStack(next);
    if (targetMap.get(item.path)?.isNew) {
      updateFile(item.path, {
        fields: undefined,
        signing: undefined,
        alias: undefined,
        urls: undefined,
        hostRules: undefined,
        credentials: undefined,
        safeDirs: undefined,
        custom: undefined,
      });
    }
    if (filterPath === item.path) onFilterChange(null);
    if (defaultTargetPath === item.path) onDefaultTargetChange(git.global_config.path);
  };

  const addFile = (rawPath: string, position: InsertPosition, snapshot?: GitConfigFileSnapshot) => {
    const resolved = resolvePath(rawPath, home);
    if (snapshot) onPreloadSnapshot?.(snapshot);
    const newItem: StackItem = {
      id: `inc-new-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      path: resolved,
      rawPath: rawPath.trim(),
      isMain: false,
    };
    const next = [...stack];
    const mainIdx = next.findIndex((s) => s.isMain);
    if (position === 'before_main') {
      next.splice(mainIdx >= 0 ? mainIdx : 0, 0, newItem);
    } else if (position === 'after_main') {
      next.splice(mainIdx >= 0 ? mainIdx + 1 : next.length, 0, newItem);
    } else {
      next.push(newItem);
    }
    setStack(next);
    setAdding(false);
    onDefaultTargetChange(resolved);
  };

  const ruleTargets = targets.filter((t) => !t.isGlobal && t.rules.length > 0);
  const savedIncludes = new Set(git.include_rules.map((r) => r.path));
  const existsOnDisk = new Map(git.include_rules.map((r) => [r.path, r.exists]));
  const defaultChoices = buildFileChoices(stackTargets, stackIndexMap);

  return (
    <Card className="space-y-3 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-[14px] font-medium text-[var(--gs-text)]">配置文件与加载顺序</h2>
            <CountBadge count={stack.length} />
            {stackDirty && <StatusBadge tone="warn">顺序或列表未保存</StatusBadge>}
          </div>
          <p className="mt-0.5 text-[12px] text-[var(--gs-text-3)]">
            从上到下依次加载，越靠下优先级越高。下方直接编辑配置并在每行右侧指定保存文件；点此列表中的文件可筛选查看。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 text-[12px] text-[var(--gs-text-2)]">
            <span>新建默认写入</span>
            <FileSelectPill
              ariaLabel="新建配置默认写入哪个文件"
              choices={defaultChoices}
              selectedPath={defaultTargetPath}
              hasValue
              onSelect={onDefaultTargetChange}
            />
          </div>
          {stackDirty && (
            <SecondaryButton onClick={() => updateShared({ stackOrder: undefined })}>
              <RotateCcw className="h-3.5 w-3.5" />
              还原列表
            </SecondaryButton>
          )}
          <SecondaryButton onClick={() => setAdding(true)}>
            <Plus className="h-3.5 w-3.5" />
            添加 / 新建配置文件
          </SecondaryButton>
        </div>
      </div>

      {/* 总览视图 vs 单文件筛选切换 */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => onFilterChange(null)}
          className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[12px] font-medium transition ${
            filterPath === null
              ? 'border-sky-500/70 bg-sky-500/15 text-sky-200'
              : 'border-[var(--gs-border)] bg-[var(--gs-input)] text-[var(--gs-text-2)] hover:text-[var(--gs-text)]'
          }`}
        >
          <Layers className="h-3.5 w-3.5" />
          全部文件（生效总览）
        </button>
        {filterPath !== null && (
          <span className="inline-flex items-center gap-1 text-[12px] text-[var(--gs-text-2)]">
            <Filter className="h-3.5 w-3.5 text-sky-400" />
            当前仅显示：
            <strong className="font-medium text-[var(--gs-text)]">
              {targetMap.get(filterPath)?.isGlobal
                ? '主配置'
                : targetMap.get(filterPath)?.title || filterPath}
            </strong>
          </span>
        )}
      </div>

      <div className="space-y-1.5">
        {stack.map((item, idx) => {
          const target = targetMap.get(item.path);
          const filteringThis = filterPath === item.path;
          const isDefaultWrite = defaultTargetPath === item.path;
          const hasPending = changes.some((c) => c.targetPath === item.path);
          const outsideHome = item.path !== home && !item.path.startsWith(`${home}/`);
          const missingFile = !item.isMain && existsOnDisk.get(item.path) === false;
          const name = item.isMain
            ? '主配置'
            : item.rawPath.split('/').filter(Boolean).pop() || item.rawPath;
          const entryCount = target?.entries.length ?? 0;

          return (
            <div
              key={item.id}
              role="button"
              tabIndex={0}
              title={filteringThis ? '点击返回查看全部文件' : '点击仅查看此文件中的配置'}
              onClick={() => onFilterChange(filteringThis ? null : item.path)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onFilterChange(filteringThis ? null : item.path);
                }
              }}
              className={`flex cursor-pointer flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2 transition ${
                filteringThis
                  ? 'border-sky-500/70 bg-sky-500/10'
                  : 'border-[var(--gs-border)] bg-[var(--gs-workspace)] hover:border-slate-600'
              }`}
            >
              <div className="flex min-w-0 flex-1 items-center gap-2.5">
                <span
                  title={`加载顺序第 ${idx + 1} 位`}
                  className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold tabular-nums ${
                    filteringThis
                      ? 'bg-sky-500/25 text-sky-300'
                      : 'bg-[var(--gs-input)] text-[var(--gs-text-2)]'
                  }`}
                >
                  #{idx + 1}
                </span>

                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="truncate text-[13px] font-medium text-[var(--gs-text)]">{name}</span>
                    {item.isMain && <StatusBadge tone="info">入口 ~/.gitconfig</StatusBadge>}
                    {isDefaultWrite && <StatusBadge tone="ok">默认写入</StatusBadge>}
                    {filteringThis && <StatusBadge tone="shared">仅看此文件</StatusBadge>}
                    {!item.isMain && !savedIncludes.has(item.path) && (
                      target?.isNew ? (
                        <StatusBadge tone="warn">新文件 · 保存后创建</StatusBadge>
                      ) : (
                        <StatusBadge tone="ok">已有文件 · 待引入</StatusBadge>
                      )
                    )}
                    {missingFile && savedIncludes.has(item.path) && (
                      <StatusBadge tone="warn">磁盘上不存在</StatusBadge>
                    )}
                    {outsideHome && <StatusBadge tone="info">主目录外</StatusBadge>}
                    {hasPending && (
                      <span
                        title="有未保存改动"
                        className="h-2 w-2 shrink-0 rounded-full bg-amber-400"
                      />
                    )}
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-[var(--gs-text-3)]">
                    <span className="truncate font-mono">{target?.displayPath || item.rawPath}</span>
                    <span>{entryCount} 项已保存配置</span>
                  </div>
                </div>
              </div>

              <div
                className="flex shrink-0 items-center gap-1"
                onClick={(e) => e.stopPropagation()}
                onKeyDown={(e) => e.stopPropagation()}
              >
                {!isDefaultWrite && (
                  <button
                    type="button"
                    title="设为新建配置项的默认写入文件"
                    onClick={() => onDefaultTargetChange(item.path)}
                    className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] text-[var(--gs-text-3)] hover:bg-[var(--gs-input)] hover:text-[var(--gs-text)]"
                  >
                    <Star className="h-3 w-3" />
                    设为默认
                  </button>
                )}
                <button
                  type="button"
                  disabled={idx === 0}
                  aria-label={`将 ${name} 上移（降低优先级）`}
                  title="上移（先加载，优先级降低）"
                  onClick={() => moveIndex(idx, -1)}
                  className="rounded-lg p-1.5 text-[var(--gs-text-2)] hover:bg-[var(--gs-input)] hover:text-[var(--gs-text)] disabled:cursor-not-allowed disabled:opacity-30"
                >
                  <ArrowUp className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  disabled={idx === stack.length - 1}
                  aria-label={`将 ${name} 下移（提高优先级）`}
                  title="下移（后加载，优先级提高）"
                  onClick={() => moveIndex(idx, 1)}
                  className="rounded-lg p-1.5 text-[var(--gs-text-2)] hover:bg-[var(--gs-input)] hover:text-[var(--gs-text)] disabled:cursor-not-allowed disabled:opacity-30"
                >
                  <ArrowDown className="h-3.5 w-3.5" />
                </button>
                {!item.isMain && (
                  <button
                    type="button"
                    aria-label={`移除 ${name}`}
                    title="从加载列表移除（不会删除磁盘上的文件）"
                    onClick={() => removeInclude(item)}
                    className="rounded-lg p-1.5 text-[var(--gs-text-3)] hover:bg-[var(--gs-danger-bg)] hover:text-[var(--gs-danger-text)]"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {ruleTargets.length > 0 && (
        <div className="space-y-1.5 border-t border-[var(--gs-border)] pt-2.5">
          <div className="text-[11px] font-medium text-[var(--gs-text-3)]">
            按目录 / 远程条件加载的身份文件（includeIf，命中条件时覆盖生效；点击可单独筛选查看）
          </div>
          <div className="flex flex-wrap gap-1.5">
            {ruleTargets.map((t) => {
              const active = t.path === filterPath;
              const hasPending = changes.some((c) => c.targetPath === t.path);
              return (
                <button
                  key={t.path}
                  type="button"
                  onClick={() => onFilterChange(active ? null : t.path)}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-left text-[12px] transition ${
                    active
                      ? 'border-sky-500/70 bg-sky-500/10 text-[var(--gs-text)]'
                      : 'border-[var(--gs-border)] bg-[var(--gs-workspace)] text-[var(--gs-text-2)] hover:text-[var(--gs-text)]'
                  }`}
                >
                  <span className="font-medium">{t.title}</span>
                  <span className="font-mono text-[11px] text-[var(--gs-text-3)]">{t.displayPath}</span>
                  {hasPending && <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {adding && (
        <AddConfigFileModal
          home={home}
          mainPath={git.global_config.path}
          usedPaths={stack.map((s) => s.path)}
          onCancel={() => setAdding(false)}
          onAdd={addFile}
        />
      )}
    </Card>
  );
};
