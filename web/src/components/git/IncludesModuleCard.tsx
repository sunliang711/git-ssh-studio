import React, { useState } from 'react';
import { FolderGit2, Layers, Plus, SlidersHorizontal, Trash2, Wrench } from 'lucide-react';
import type { GitConfigOp, GitIncludeIfRule, GitOverview } from '../../types/api';
import { StatusBadge } from '../StatusBadge';

interface IncludesModuleCardProps {
  git: GitOverview;
  onUpsertIncludeIf: (payload: {
    original_condition?: string;
    condition: string;
    raw_path: string;
    name?: string;
    email?: string;
    signing_key?: string;
  }) => void;
  onDeleteIncludeIf: (condition: string) => void;
  onSaveOps: (summary: string, ops: GitConfigOp[]) => void;
  onOpenSubFile: (path: string) => void;
  onRemoveModule: () => void;
}

const CONDITION_TEMPLATES = [
  { label: '按本地目录', value: 'gitdir:~/work/' },
  { label: '按 SSH 远程地址', value: 'hasconfig:remote.*.url:git@example.com:*/**' },
  { label: '按 HTTPS 远程地址', value: 'hasconfig:remote.*.url:https://example.com/**' },
  { label: '按当前分支名', value: 'onbranch:release/*' },
];

export const IncludesModuleCard: React.FC<IncludesModuleCardProps> = ({
  git,
  onUpsertIncludeIf,
  onDeleteIncludeIf,
  onSaveOps,
  onOpenSubFile,
  onRemoveModule,
}) => {
  const [showRuleForm, setShowRuleForm] = useState(false);
  const [origCond, setOrigCond] = useState('');
  const [cond, setCond] = useState('');
  const [rawPath, setRawPath] = useState('');
  const [ruleName, setRuleName] = useState('');
  const [ruleEmail, setRuleEmail] = useState('');
  const [ruleKey, setRuleKey] = useState('');

  const [newIncludePath, setNewIncludePath] = useState('');
  const [showIncludeInput, setShowIncludeInput] = useState(false);

  const includeRules = git.include_rules || [];
  const includeIfRules = git.include_if_rules || [];

  const openRuleModal = (rule?: GitIncludeIfRule) => {
    if (rule) {
      setOrigCond(rule.condition);
      setCond(rule.condition);
      setRawPath(rule.raw_path);
      setRuleName(rule.identity.name);
      setRuleEmail(rule.identity.email);
      setRuleKey(rule.identity.signing_key);
    } else {
      setOrigCond('');
      setCond('hasconfig:remote.*.url:git@example.com:*/**');
      setRawPath('.gitconfig-custom');
      setRuleName('');
      setRuleEmail('');
      setRuleKey('');
    }
    setShowRuleForm(true);
  };

  const handleSaveRule = (e: React.FormEvent) => {
    e.preventDefault();
    setShowRuleForm(false);
    onUpsertIncludeIf({
      original_condition: origCond || undefined,
      condition: cond.trim(),
      raw_path: rawPath.trim(),
      name: ruleName.trim() || undefined,
      email: ruleEmail.trim() || undefined,
      signing_key: ruleKey.trim() || undefined,
    });
  };

  const handleFixWildmatch = (rule: GitIncludeIfRule) => {
    onUpsertIncludeIf({
      original_condition: rule.condition,
      condition: rule.condition.replace(/:\*\*$/, ':*/**'),
      raw_path: rule.raw_path,
      name: rule.identity.name || undefined,
      email: rule.identity.email || undefined,
      signing_key: rule.identity.signing_key || undefined,
    });
  };

  const handleAddInclude = (e: React.FormEvent) => {
    e.preventDefault();
    const p = newIncludePath.trim();
    if (!p) return;
    const nextPaths = Array.from(new Set([...includeRules.map((r) => r.raw_path), p]));
    setNewIncludePath('');
    setShowIncludeInput(false);
    onSaveOps(`新增无条件 include: ${p}`, [
      { action: 'replace_all', section: 'include', key: 'path', values: nextPaths },
    ]);
  };

  const handleDeleteInclude = (targetRawPath: string) => {
    const nextPaths = includeRules.map((r) => r.raw_path).filter((p) => p !== targetRawPath);
    onSaveOps(`移除无条件 include: ${targetRawPath}`, [
      { action: 'replace_all', section: 'include', key: 'path', values: nextPaths },
    ]);
  };

  return (
    <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <Layers className="h-4 w-4 text-sky-400" />
            <h2 className="text-base font-semibold text-slate-100">条件配置与子文件 (includeIf / include)</h2>
            <StatusBadge tone="warn">高级</StatusBadge>
            <StatusBadge tone="info">
              {includeIfRules.length} 条条件 · {includeRules.length} 条公共引入
            </StatusBadge>
          </div>
          <p className="mt-1 text-xs text-slate-400">
            按目录、Remote URL 或分支加载独立子文件；点击「编辑子文件」即可用同样的模块化界面配置子文件里的任意项
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowIncludeInput((v) => !v)}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs text-slate-200 hover:bg-slate-700"
          >
            <Plus className="h-3.5 w-3.5 text-emerald-400" />
            新增 include
          </button>
          <button
            type="button"
            onClick={() => openRuleModal()}
            className="inline-flex items-center gap-1 rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-500"
          >
            <Plus className="h-3.5 w-3.5" />
            新增 includeIf
          </button>
          {includeIfRules.length === 0 && includeRules.length === 0 && (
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

      {/* Inline add unconditional [include] */}
      {showIncludeInput && (
        <form
          onSubmit={handleAddInclude}
          className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-700 bg-slate-950/70 p-3"
        >
          <input
            value={newIncludePath}
            onChange={(e) => setNewIncludePath(e.target.value)}
            placeholder="例如：.gitconfig-common 或 ~/.config/git/shared"
            className="min-w-60 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 font-mono text-xs text-slate-100"
          />
          <button
            type="submit"
            className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-500"
          >
            预览添加
          </button>
          <button
            type="button"
            onClick={() => setShowIncludeInput(false)}
            className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-300"
          >
            取消
          </button>
        </form>
      )}

      {/* Unconditional [include] list */}
      {includeRules.length > 0 && (
        <div className="space-y-2">
          <div className="text-xs font-medium text-slate-300">公共引入 ([include])</div>
          {includeRules.map((r) => (
            <div
              key={r.raw_path}
              className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-800 bg-slate-950/60 p-3.5"
            >
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <FolderGit2 className="h-3.5 w-3.5 text-emerald-400" />
                  <code className="text-xs text-emerald-300">{r.raw_path}</code>
                  <StatusBadge tone={r.exists ? 'ok' : 'warn'}>
                    {r.exists ? `${r.config.entries.length} 项配置` : '文件尚未创建'}
                  </StatusBadge>
                </div>
                <div className="font-mono text-[11px] text-slate-500">{r.config.display_path}</div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => onOpenSubFile(r.path)}
                  className="inline-flex items-center gap-1 rounded-lg border border-sky-500/40 bg-sky-500/10 px-2.5 py-1 text-xs text-sky-300 hover:bg-sky-500/20"
                >
                  <SlidersHorizontal className="h-3 w-3" />
                  编辑子文件
                </button>
                <button
                  type="button"
                  onClick={() => handleDeleteInclude(r.raw_path)}
                  className="rounded border border-rose-500/30 p-1.5 text-rose-300 hover:bg-rose-500/15"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Conditional [includeIf] list */}
      <div className="space-y-2.5">
        {includeIfRules.length === 0 && includeRules.length === 0 && (
          <div className="rounded-lg border border-dashed border-slate-700 bg-slate-950/40 px-4 py-6 text-center text-xs text-slate-400">
            暂无 include / includeIf 规则，点击右上角按钮添加多账号或按目录隔离配置
          </div>
        )}
        {includeIfRules.map((r) => {
          const hasScpBug =
            r.condition.startsWith('hasconfig:remote.*.url:git@') && r.condition.endsWith(':**');
          return (
            <div
              key={r.condition}
              className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-800 bg-slate-950/60 p-3.5"
            >
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs text-sky-300">{r.condition}</span>
                  {hasScpBug && (
                    <StatusBadge tone="warn">SSH 冒号通配符可能不匹配 org/repo</StatusBadge>
                  )}
                  <StatusBadge tone={r.exists ? 'ok' : 'warn'}>
                    {r.exists ? `${r.config?.entries?.length ?? 0} 项配置` : '文件尚未创建'}
                  </StatusBadge>
                </div>
                <div className="text-xs text-slate-300">
                  加载 <code className="text-slate-400">{r.raw_path}</code>
                  {(r.identity.name || r.identity.email) && (
                    <>
                      {' → '}
                      <span className="font-medium text-slate-100">
                        {r.identity.name} {r.identity.email ? `<${r.identity.email}>` : ''}
                      </span>
                    </>
                  )}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {hasScpBug && (
                  <button
                    type="button"
                    onClick={() => handleFixWildmatch(r)}
                    className="inline-flex items-center gap-1 rounded border border-amber-500/40 bg-amber-500/10 px-2.5 py-1 text-xs text-amber-300 hover:bg-amber-500/20"
                  >
                    <Wrench className="h-3 w-3" />
                    修为 :*/**
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onOpenSubFile(r.path)}
                  className="inline-flex items-center gap-1 rounded-lg border border-sky-500/40 bg-sky-500/10 px-2.5 py-1 text-xs text-sky-300 hover:bg-sky-500/20"
                >
                  <SlidersHorizontal className="h-3 w-3" />
                  编辑子文件
                </button>
                <button
                  type="button"
                  onClick={() => openRuleModal(r)}
                  className="rounded border border-slate-700 px-2.5 py-1 text-xs text-slate-300 hover:bg-slate-800"
                >
                  改条件
                </button>
                <button
                  type="button"
                  onClick={() => onDeleteIncludeIf(r.condition)}
                  className="rounded border border-rose-500/30 p-1.5 text-rose-300 hover:bg-rose-500/15"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* Modal for adding/editing includeIf rule */}
      {showRuleForm && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/70 p-4">
          <form
            onSubmit={handleSaveRule}
            className="w-full max-w-lg space-y-4 rounded-xl border border-slate-700 bg-slate-900 p-5 shadow-2xl"
          >
            <h3 className="text-base font-semibold text-slate-100">
              {origCond ? '编辑 includeIf 规则' : '新增 includeIf 规则'}
            </h3>

            <div className="flex flex-wrap gap-1.5">
              {CONDITION_TEMPLATES.map((tpl) => (
                <button
                  key={tpl.label}
                  type="button"
                  onClick={() => setCond(tpl.value)}
                  className="rounded border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] text-sky-300 hover:bg-slate-700"
                >
                  {tpl.label}
                </button>
              ))}
            </div>

            <div>
              <label className="text-xs text-slate-400">匹配条件 (condition)</label>
              <input
                required
                value={cond}
                onChange={(e) => setCond(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100"
              />
            </div>
            <div>
              <label className="text-xs text-slate-400">子配置文件路径 (path)</label>
              <input
                required
                value={rawPath}
                onChange={(e) => setRawPath(e.target.value)}
                placeholder=".gitconfig-work"
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100"
              />
            </div>

            <div className="rounded-lg border border-slate-800 bg-slate-950/50 p-3 space-y-3">
              <div className="text-[11px] text-slate-400">
                可选：快捷预设子文件身份（也可留空，创建后点「编辑子文件」自由配置任意模块）
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs text-slate-400">user.name</label>
                  <input
                    value={ruleName}
                    onChange={(e) => setRuleName(e.target.value)}
                    placeholder="可选"
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100"
                  />
                </div>
                <div>
                  <label className="text-xs text-slate-400">user.email</label>
                  <input
                    value={ruleEmail}
                    onChange={(e) => setRuleEmail(e.target.value)}
                    placeholder="可选"
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100"
                  />
                </div>
              </div>
              <div>
                <label className="text-xs text-slate-400">user.signingkey（可选）</label>
                <input
                  value={ruleKey}
                  onChange={(e) => setRuleKey(e.target.value)}
                  placeholder="留空则继承全局"
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowRuleForm(false)}
                className="rounded-lg border border-slate-700 px-4 py-2 text-xs text-slate-300"
              >
                取消
              </button>
              <button
                type="submit"
                className="rounded-lg bg-sky-600 px-4 py-2 text-xs font-medium text-white hover:bg-sky-500"
              >
                预览 Diff
              </button>
            </div>
          </form>
        </div>
      )}
    </section>
  );
};
