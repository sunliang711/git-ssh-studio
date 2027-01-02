import React, { useMemo } from 'react';
import type { GitOverview } from '../../types/api';
import { ComboInput, type ComboOption } from '../ComboInput';
import { collapseHome } from '../collapseHome';
import { AddButton, EmptyHint, inputClass, Labeled, RemoveButton, SmallButton } from '../controls';
import { POPULAR_ALIASES, type GitModuleDef } from '../git/catalog';
import {
  aliasModel,
  credentialModel,
  customModel,
  hostRuleModel,
  newRowId,
  safeDirModel,
  urlModel,
  type AliasRow,
  type CredentialRow,
  type CustomRow,
  type DirRow,
  type HostRuleRow,
  type ListModel,
  type UrlRow,
} from '../git/listModels';
import { customEntriesOf } from '../git/pending';
import { SettingsCard } from '../git/SettingsCard';
import { homeOf, type GitTarget } from '../git/targets';
import { Select } from '../Select';
import { FileSelectPill, type FileChoice } from './FileSelectPill';
import { PathPickerButton } from './PathPickerButton';
import {
  aggregateListRows,
  buildFileChoices,
  movesRowHint,
  moveListRowBetweenTargets,
  updateListInTarget,
  type ListDraftKey,
} from './unifiedModel';
import {
  clearTargets,
  hasSavedModuleFieldsInScope,
  modulePendingSummary,
  resetModuleFieldsInScope,
  UnifiedFieldList,
  type UnifiedCardContext,
} from './UnifiedFieldList';

interface UnifiedListCardProps {
  module: GitModuleDef;
  ctx: UnifiedCardContext;
}

function useUnifiedList<T extends { id: string }>(
  key: ListDraftKey,
  model: ListModel<T>,
  ctx: UnifiedCardContext,
  matchSame?: (a: T, b: T) => boolean,
  customParse?: (target: GitTarget) => T[],
) {
  const { allTargets, scopeTargets, stackIndexMap, defaultTarget, drafts, controller } = ctx;
  const targetMap = useMemo(() => new Map(allTargets.map((t) => [t.path, t])), [allTargets]);

  const items = useMemo(
    () => aggregateListRows(key, model, scopeTargets, drafts, customParse),
    [key, model, scopeTargets, drafts, customParse],
  );

  const hasSaved = useMemo(
    () =>
      clearTargets(ctx).some(
        (t) => (customParse ? customParse(t) : model.parse(t.entries)).length > 0,
      ),
    [ctx, model, customParse],
  );

  const choices: FileChoice[] = useMemo(
    () => buildFileChoices(allTargets, stackIndexMap, movesRowHint),
    [allTargets, stackIndexMap],
  );

  const add = (row: Omit<T, 'id'>) => {
    updateListInTarget(
      key,
      model,
      defaultTarget,
      drafts,
      controller,
      (rows) => [...rows, { ...(row as T), id: newRowId() }],
      customParse,
    );
  };

  const update = (target: GitTarget, id: string, patch: Partial<T>) => {
    updateListInTarget(
      key,
      model,
      target,
      drafts,
      controller,
      (rows) => rows.map((r) => (r.id === id ? { ...r, ...patch } : r)),
      customParse,
    );
  };

  const remove = (target: GitTarget, id: string) => {
    updateListInTarget(
      key,
      model,
      target,
      drafts,
      controller,
      (rows) => rows.filter((r) => r.id !== id),
      customParse,
    );
  };

  const moveTo = (fromTarget: GitTarget, row: T, destPath: string) => {
    const dest = targetMap.get(destPath);
    if (!dest) return;
    moveListRowBetweenTargets(
      key,
      model,
      fromTarget,
      dest,
      row,
      drafts,
      controller,
      matchSame,
      customParse,
    );
  };

  const revert = () => {
    for (const target of scopeTargets) {
      if (drafts.files[target.path]?.[key] !== undefined) {
        controller.updateFile(target.path, { [key]: undefined });
      }
    }
  };

  const clear = hasSaved
    ? () => {
        for (const target of clearTargets(ctx)) {
          const savedLen = (customParse ? customParse(target) : model.parse(target.entries)).length;
          if (savedLen > 0 || drafts.files[target.path]?.[key]) {
            updateListInTarget(key, model, target, drafts, controller, () => [], customParse);
          }
        }
      }
    : undefined;

  return { items, choices, add, update, remove, moveTo, revert, clear };
}

export const UnifiedAliasCard: React.FC<UnifiedListCardProps> = ({ module, ctx }) => {
  const list = useUnifiedList<AliasRow>(
    'alias',
    aliasModel,
    ctx,
    (a, b) => a.name.trim().toLowerCase() === b.name.trim().toLowerCase(),
  );
  const names = new Set(list.items.map((i) => i.row.name.trim().toLowerCase()));
  const suggestions = POPULAR_ALIASES.filter((p) => !names.has(p.name));

  return (
    <SettingsCard
      module={module}
      pending={modulePendingSummary(module, ctx)}
      onRevert={list.revert}
      onClear={list.clear}
      actions={<AddButton onClick={() => list.add({ name: '', command: '' })}>新增别名</AddButton>}
    >
      {suggestions.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          <span className="text-slate-400">常用：</span>
          {suggestions.map((p) => (
            <SmallButton
              key={p.name}
              className="px-2! py-0.5! text-[11px]!"
              title={`git ${p.command}`}
              onClick={() => list.add({ name: p.name, command: p.command })}
            >
              + {p.name}（{p.desc}）
            </SmallButton>
          ))}
        </div>
      )}
      {list.items.length === 0 ? (
        <EmptyHint>还没有别名，点上面的常用别名就能加一条</EmptyHint>
      ) : (
        <div className="space-y-2">
          {list.items.map(({ target, row: r }) => (
            <div key={`${target.path}-${r.id}`} className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
              <input
                aria-label="别名"
                value={r.name}
                onChange={(e) => list.update(target, r.id, { name: e.target.value })}
                placeholder="lg"
                className={`${inputClass} max-w-28 @xl:max-w-36`}
              />
              <input
                aria-label={`${r.name || '别名'}对应的命令`}
                value={r.command}
                onChange={(e) => list.update(target, r.id, { command: e.target.value })}
                placeholder="log --oneline --graph"
                className={inputClass}
              />
              <FileSelectPill
                ariaLabel={`选择别名 ${r.name || ''} 的配置文件`}
                choices={list.choices}
                selectedPath={target.path}
                onSelect={(dest) => list.moveTo(target, r, dest)}
              />
              <RemoveButton label={`删除别名 ${r.name}`} onClick={() => list.remove(target, r.id)} />
            </div>
          ))}
        </div>
      )}
    </SettingsCard>
  );
};

const URL_TEMPLATES = [
  { label: 'GitHub 改走 SSH', matchPrefix: 'https://github.com/', targetBase: 'git@github.com:' },
  { label: 'GitLab 改走 SSH', matchPrefix: 'https://gitlab.com/', targetBase: 'git@gitlab.com:' },
];

export const UnifiedUrlRewriteCard: React.FC<UnifiedListCardProps> = ({ module, ctx }) => {
  const list = useUnifiedList<UrlRow>(
    'urls',
    urlModel,
    ctx,
    (a, b) =>
      a.mode === b.mode &&
      a.targetBase.trim() === b.targetBase.trim() &&
      a.matchPrefix.trim() === b.matchPrefix.trim(),
  );
  const templates = URL_TEMPLATES.filter(
    (t) => !list.items.some((i) => i.row.matchPrefix.trim() === t.matchPrefix),
  );

  return (
    <SettingsCard
      module={module}
      pending={modulePendingSummary(module, ctx)}
      onRevert={list.revert}
      onClear={list.clear}
      actions={
        <>
          {templates.map((t) => (
            <SmallButton
              key={t.label}
              title={`${t.matchPrefix} → ${t.targetBase}`}
              onClick={() => list.add({ mode: 'insteadOf', matchPrefix: t.matchPrefix, targetBase: t.targetBase })}
            >
              {t.label}
            </SmallButton>
          ))}
          <AddButton onClick={() => list.add({ mode: 'insteadOf', matchPrefix: '', targetBase: '' })}>
            新增替换
          </AddButton>
        </>
      }
    >
      {list.items.length === 0 ? (
        <EmptyHint>还没有替换规则</EmptyHint>
      ) : (
        <div className="space-y-2">
          {list.items.map(({ target, row: r }) => (
            <div
              key={`${target.path}-${r.id}`}
              className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-2 rounded-lg border border-slate-800 bg-slate-950/50 p-3 @xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1.2fr)_minmax(0,0.9fr)_auto_auto]"
            >
              <Labeled label="地址开头是" className="col-span-2 @xl:col-span-1">
                <input
                  aria-label="原来的地址开头"
                  value={r.matchPrefix}
                  onChange={(e) => list.update(target, r.id, { matchPrefix: e.target.value })}
                  placeholder="https://github.com/"
                  className={inputClass}
                />
              </Labeled>
              <Labeled label="换成" className="col-span-2 @xl:col-span-1">
                <input
                  aria-label="换成的地址开头"
                  value={r.targetBase}
                  onChange={(e) => list.update(target, r.id, { targetBase: e.target.value })}
                  placeholder="git@github.com:"
                  className={inputClass}
                />
              </Labeled>
              <Labeled label="什么时候换">
                <Select
                  ariaLabel="什么时候换"
                  value={r.mode}
                  onChange={(mode) => list.update(target, r.id, { mode: mode as UrlRow['mode'] })}
                  options={[
                    { value: 'insteadOf', label: '拉取和推送' },
                    { value: 'pushInsteadOf', label: '只在推送时' },
                  ]}
                />
              </Labeled>
              <FileSelectPill
                ariaLabel="选择地址替换所属文件"
                choices={list.choices}
                selectedPath={target.path}
                onSelect={(dest) => list.moveTo(target, r, dest)}
              />
              <RemoveButton label="删除这条替换" onClick={() => list.remove(target, r.id)} />
            </div>
          ))}
        </div>
      )}
    </SettingsCard>
  );
};

const PROXIES = ['http://127.0.0.1:7890', 'socks5://127.0.0.1:7890', 'http://127.0.0.1:7897'];
const HOSTS = ['https://github.com', 'https://gitlab.com', 'https://bitbucket.org'];

export const UnifiedNetworkCard: React.FC<UnifiedListCardProps & { onlyFields?: string[] }> = ({
  module,
  ctx,
  onlyFields,
}) => {
  const list = useUnifiedList<HostRuleRow>(
    'hostRules',
    hostRuleModel,
    ctx,
    (a, b) => a.scheme === b.scheme && a.hostUrl.trim() === b.hostUrl.trim(),
  );
  const canClear = hasSavedModuleFieldsInScope(module, ctx) || Boolean(list.clear);

  return (
    <SettingsCard
      module={module}
      pending={modulePendingSummary(module, ctx)}
      onRevert={() => {
        resetModuleFieldsInScope(module, ctx, 'revert');
        list.revert();
      }}
      onClear={
        canClear
          ? () => {
              resetModuleFieldsInScope(module, ctx, 'clear');
              list.clear?.();
            }
          : undefined
      }
    >
      <UnifiedFieldList module={module} ctx={ctx} onlyFields={onlyFields} />
      <div className="space-y-2 border-t border-slate-800/70 pt-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-xs font-medium text-slate-100">只对某个网站生效</div>
            <p className="mt-0.5 text-[11px] text-slate-400">例如只让 GitHub 走代理，不影响公司内网</p>
          </div>
          <AddButton
            onClick={() =>
              list.add({ scheme: 'http', hostUrl: 'https://github.com', proxy: PROXIES[0], sslVerify: '' })
            }
          >
            新增网站
          </AddButton>
        </div>
        {list.items.map(({ target, row: r }) => (
          <div
            key={`${target.path}-${r.id}`}
            className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-2 rounded-lg border border-slate-800 bg-slate-950/50 p-3 @xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1.2fr)_minmax(0,0.9fr)_auto_auto]"
          >
            <Labeled label="网站" className="col-span-2 @xl:col-span-1">
              <ComboInput
                ariaLabel="网站"
                value={r.hostUrl}
                onChange={(hostUrl) => list.update(target, r.id, { hostUrl })}
                suggestions={HOSTS}
                showAllOnExactMatch
                placeholder="https://github.com"
              />
            </Labeled>
            <Labeled label="代理" className="col-span-2 @xl:col-span-1">
              <ComboInput
                ariaLabel="代理"
                value={r.proxy}
                onChange={(proxy) => list.update(target, r.id, { proxy })}
                suggestions={PROXIES}
                showAllOnExactMatch
                placeholder="留空就不单独设代理"
              />
            </Labeled>
            <Labeled label="证书校验">
              <Select
                ariaLabel="证书校验"
                value={r.sslVerify}
                onChange={(sslVerify) => list.update(target, r.id, { sslVerify })}
                options={[
                  { value: '', label: '跟随上面的设置' },
                  { value: 'true', label: '校验' },
                  { value: 'false', label: '跳过' },
                ]}
              />
            </Labeled>
            <FileSelectPill
              ariaLabel={`选择 ${r.hostUrl || '网站规则'} 的配置文件`}
              choices={list.choices}
              selectedPath={target.path}
              onSelect={(dest) => list.moveTo(target, r, dest)}
            />
            <RemoveButton label={`删除 ${r.hostUrl} 的设置`} onClick={() => list.remove(target, r.id)} />
          </div>
        ))}
      </div>
    </SettingsCard>
  );
};

const HELPERS: ComboOption[] = [
  { value: 'osxkeychain', description: '存进 macOS 钥匙串（推荐）' },
  { value: '!gh auth git-credential', description: '使用 GitHub CLI 的登录状态' },
  { value: 'cache --timeout=3600', description: '只在内存里记一小时' },
  { value: 'store', description: '明文存在 ~/.git-credentials，不推荐' },
];

export const UnifiedCredentialCard: React.FC<UnifiedListCardProps & { git: GitOverview }> = ({
  module,
  git,
  ctx,
}) => {
  const list = useUnifiedList<CredentialRow>('credentials', credentialModel, ctx);
  const home = homeOf(git);

  return (
    <SettingsCard
      module={module}
      pending={modulePendingSummary(module, ctx)}
      onRevert={list.revert}
      onClear={list.clear}
      actions={<AddButton onClick={() => list.add({ host: '', helper: 'osxkeychain' })}>新增方式</AddButton>}
    >
      {list.items.length === 0 ? (
        <EmptyHint>还没有设置凭证存放方式</EmptyHint>
      ) : (
        <div className="space-y-2">
          {list.items.map(({ target, row: r }) => (
            <div
              key={`${target.path}-${r.id}`}
              className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-2 rounded-lg border border-slate-800 bg-slate-950/50 p-3 @xl:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_auto_auto]"
            >
              <Labeled label="用于哪个网站" className="col-span-2 @xl:col-span-1">
                <input
                  aria-label="用于哪个网站"
                  value={r.host}
                  onChange={(e) => list.update(target, r.id, { host: e.target.value })}
                  placeholder="所有网站"
                  className={inputClass}
                />
              </Labeled>
              <Labeled label="存放方式 (helper)">
                <ComboInput
                  ariaLabel="存放方式"
                  value={r.helper}
                  onChange={(helper) => list.update(target, r.id, { helper })}
                  options={HELPERS}
                  showAllOnExactMatch
                  placeholder="留空 = 不使用上一层的设置"
                />
              </Labeled>
              <FileSelectPill
                ariaLabel="选择凭证设置的配置文件"
                choices={list.choices}
                selectedPath={target.path}
                onSelect={(dest) => list.moveTo(target, r, dest)}
              />
              <RemoveButton label="删除这条凭证设置" onClick={() => list.remove(target, r.id)} />
            </div>
          ))}
        </div>
      )}
      {git.credential_helpers.length > 0 && (
        <details className="text-[11px] text-slate-400">
          <summary className="cursor-pointer hover:text-slate-200">
            本机目前依次使用 {git.credential_helpers.length} 种方式，看看分别来自哪里
          </summary>
          <ul className="mt-2 space-y-1">
            {git.credential_helpers.map((h, i) => (
              <li key={`${h.origin}-${i}`} className="flex flex-wrap justify-between gap-2">
                <code className="text-slate-200">{h.helper || '（空，不使用上一层的设置）'}</code>
                <span className="break-all text-slate-500">{collapseHome(h.origin, home)}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </SettingsCard>
  );
};

export const UnifiedSafeDirCard: React.FC<UnifiedListCardProps> = ({ module, ctx }) => {
  const list = useUnifiedList<DirRow>(
    'safeDirs',
    safeDirModel,
    ctx,
    (a, b) => a.path.trim() === b.path.trim(),
  );

  return (
    <SettingsCard
      module={module}
      pending={modulePendingSummary(module, ctx)}
      onRevert={list.revert}
      onClear={list.clear}
      actions={
        <>
          {!list.items.some((i) => i.row.path === '*') && (
            <SmallButton title="只建议在自己一个人用的电脑上这样做" onClick={() => list.add({ path: '*' })}>
              信任所有目录
            </SmallButton>
          )}
          <AddButton onClick={() => list.add({ path: '' })}>新增目录</AddButton>
        </>
      }
    >
      {list.items.length === 0 ? (
        <EmptyHint>没有额外信任的目录</EmptyHint>
      ) : (
        <div className="space-y-2">
          {list.items.map(({ target, row: r }) => (
            <div key={`${target.path}-${r.id}`} className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
              <input
                aria-label="路径"
                value={r.path}
                onChange={(e) => list.update(target, r.id, { path: e.target.value })}
                placeholder="/path/to/repo"
                className={inputClass}
              />
              <PathPickerButton
                mode="dir"
                value={r.path}
                prompt="选择要信任的仓库目录"
                ariaLabel={`选择信任目录 ${r.path || ''}`}
                onSelect={(p) => list.update(target, r.id, { path: p })}
              />
              <FileSelectPill
                ariaLabel={`选择信任目录 ${r.path || ''} 的配置文件`}
                choices={list.choices}
                selectedPath={target.path}
                onSelect={(dest) => list.moveTo(target, r, dest)}
              />
              <RemoveButton label={`删除 ${r.path}`} onClick={() => list.remove(target, r.id)} />
            </div>
          ))}
        </div>
      )}
    </SettingsCard>
  );
};

const CUSTOM_COLUMNS = [
  { key: 'section', label: '配置段', placeholder: 'color' },
  { key: 'subsection', label: '子段（可空）', placeholder: '' },
  { key: 'key', label: '名称', placeholder: 'ui' },
  { key: 'value', label: '值', placeholder: 'auto' },
] as const;

const CUSTOM_GRID =
  'grid grid-cols-2 gap-2 @xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.5fr)_auto_auto]';

const parseCustomForTarget = (target: GitTarget) => customModel.parse(customEntriesOf(target));

export const UnifiedCustomEntriesCard: React.FC<UnifiedListCardProps> = ({ module, ctx }) => {
  const list = useUnifiedList<CustomRow>(
    'custom',
    customModel,
    ctx,
    (a, b) =>
      a.section.trim().toLowerCase() === b.section.trim().toLowerCase() &&
      a.subsection.trim() === b.subsection.trim() &&
      a.key.trim().toLowerCase() === b.key.trim().toLowerCase(),
    parseCustomForTarget,
  );

  return (
    <SettingsCard
      module={module}
      pending={modulePendingSummary(module, ctx)}
      onRevert={list.revert}
      actions={
        <AddButton onClick={() => list.add({ section: '', subsection: '', key: '', value: '' })}>
          新增设置
        </AddButton>
      }
    >
      {list.items.length === 0 ? (
        <EmptyHint>没有其他设置。例如配置段 advice、名称 detachedHead、值 false</EmptyHint>
      ) : (
        <div className="space-y-2">
          <div className={`${CUSTOM_GRID} hidden text-[11px] text-slate-400 @xl:grid`} aria-hidden>
            {CUSTOM_COLUMNS.map((c) => (
              <span key={c.key}>{c.label}</span>
            ))}
            <span>所属文件</span>
            <span className="w-8" />
          </div>
          {list.items.map(({ target, row: r }) => (
            <div key={`${target.path}-${r.id}`} className={`${CUSTOM_GRID} items-center`}>
              {CUSTOM_COLUMNS.map((c) => (
                <input
                  key={c.key}
                  aria-label={c.label}
                  value={r[c.key]}
                  onChange={(e) => list.update(target, r.id, { [c.key]: e.target.value })}
                  placeholder={c.placeholder}
                  className={inputClass}
                />
              ))}
              <FileSelectPill
                ariaLabel={`选择 ${[r.section, r.subsection, r.key].filter(Boolean).join('.') || '自定义设置'} 的配置文件`}
                choices={list.choices}
                selectedPath={target.path}
                onSelect={(dest) => list.moveTo(target, r, dest)}
              />
              <RemoveButton
                label={`删除 ${[r.section, r.subsection, r.key].filter(Boolean).join('.')}`}
                onClick={() => list.remove(target, r.id)}
              />
            </div>
          ))}
        </div>
      )}
    </SettingsCard>
  );
};
