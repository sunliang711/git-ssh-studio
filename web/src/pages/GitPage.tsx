import React, { useEffect, useState } from 'react';
import { KeyRound, Plus, Save, Trash2, Wrench } from 'lucide-react';
import { api } from '../api/client';
import type { EditPreviewResponse, GitOverview } from '../types/api';
import { StatusBadge } from '../components/StatusBadge';

interface GitPageProps {
  git: GitOverview | null;
  onRequestDiff: (
    title: string,
    buildPreview: () => Promise<EditPreviewResponse>,
    applyCommit: () => Promise<EditPreviewResponse>,
  ) => void;
  onNotify: (tone: 'ok' | 'error', text: string) => void;
}

export const GitPage: React.FC<GitPageProps> = ({ git, onRequestDiff, onNotify }) => {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [editor, setEditor] = useState('vim');
  const [pullRebase, setPullRebase] = useState('false');
  const [pushDefault, setPushDefault] = useState('simple');
  const [commitSign, setCommitSign] = useState(true);

  const [signKey, setSignKey] = useState('');
  const [syncSigners, setSyncSigners] = useState(true);

  const [showRuleForm, setShowRuleForm] = useState(false);
  const [origCond, setOrigCond] = useState('');
  const [cond, setCond] = useState('');
  const [rawPath, setRawPath] = useState('');
  const [ruleName, setRuleName] = useState('');
  const [ruleEmail, setRuleEmail] = useState('');
  const [ruleKey, setRuleKey] = useState('');

  useEffect(() => {
    if (!git) return;
    setName(git.global_user.name || '');
    setEmail(git.global_user.email || '');
    setEditor(git.core_settings.editor || 'vim');
    setPullRebase(git.core_settings.pull_rebase || 'false');
    setPushDefault(git.core_settings.push_default || 'simple');
    setCommitSign(git.signing.commit_gpg_sign);

    if (git.signing.mode === '1password') {
      setSignKey(git.signing.signing_key || git.one_password_keys[0]?.value || '');
    } else if (git.signing.mode === 'disabled') {
      setSignKey(git.signing.signing_key || '~/.ssh/id_ed25519');
    } else {
      setSignKey(git.signing.signing_key || '~/.ssh/id_ed25519');
    }
  }, [git]);

  if (!git) {
    return <div className="text-sm text-slate-400">正在加载 Git 配置...</div>;
  }

  const handleSaveGlobal = (e: React.FormEvent) => {
    e.preventDefault();
    const payload = {
      name,
      email,
      editor,
      pull_rebase: pullRebase,
      push_default: pushDefault,
      commit_sign: commitSign,
    };
    onRequestDiff(
      '更新 Git 全局配置 (~/.gitconfig)',
      () => api.updateGitGlobal({ ...payload, dry_run: true }),
      () => api.updateGitGlobal({ ...payload, dry_run: false }),
    );
  };

  const handleSwitchSigning = (targetMode: '1password' | 'local' | 'disabled') => {
    let keyToUse = signKey;
    if (targetMode === '1password' && (!keyToUse || !keyToUse.startsWith('ssh-'))) {
      keyToUse =
        git.signing.commented_one_pass_key ||
        git.one_password_keys[0]?.value ||
        '';
    }
    if (targetMode === 'local' && (!keyToUse || keyToUse.startsWith('ssh-'))) {
      keyToUse = '~/.ssh/id_ed25519';
    }
    if (targetMode === '1password' && !keyToUse) {
      onNotify('error', '未检测到 1Password SSH 公钥，请在下方输入框填入 ssh-ed25519 公钥');
      return;
    }
    setSignKey(keyToUse);
    const payload = {
      mode: targetMode,
      signing_key: keyToUse,
      sync_allowed_signers: syncSigners,
    };
    onRequestDiff(
      `切换提交签名为 ${targetMode} 模式`,
      () => api.switchGitSigning({ ...payload, dry_run: true }),
      () => api.switchGitSigning({ ...payload, dry_run: false }),
    );
  };

  const openRuleModal = (rule?: GitOverview['include_if_rules'][number]) => {
    if (rule) {
      setOrigCond(rule.condition);
      setCond(rule.condition);
      setRawPath(rule.raw_path);
      setRuleName(rule.identity.name);
      setRuleEmail(rule.identity.email);
      setRuleKey(rule.identity.signing_key);
    } else {
      setOrigCond('');
      setCond('hasconfig:remote.*.url:git@example.com:**/**');
      setRawPath('.gitconfig-custom');
      setRuleName('');
      setRuleEmail('');
      setRuleKey('');
    }
    setShowRuleForm(true);
  };

  const handleSaveRule = (e: React.FormEvent) => {
    e.preventDefault();
    const payload = {
      original_condition: origCond || undefined,
      condition: cond,
      raw_path: rawPath,
      name: ruleName,
      email: ruleEmail,
      signing_key: ruleKey,
    };
    setShowRuleForm(false);
    onRequestDiff(
      '保存 Git includeIf 条件分身规则',
      () => api.upsertIncludeIf({ ...payload, dry_run: true }),
      () => api.upsertIncludeIf({ ...payload, dry_run: false }),
    );
  };

  const handleFixWildmatchRule = (rule: GitOverview['include_if_rules'][number]) => {
    const fixedCond = rule.condition.replace(/:\*\*$/, ':**/**');
    const payload = {
      original_condition: rule.condition,
      condition: fixedCond,
      raw_path: rule.raw_path,
      name: rule.identity.name,
      email: rule.identity.email,
      signing_key: rule.identity.signing_key,
    };
    onRequestDiff(
      '修复 Git wildmatch 规则（补充 /**）',
      () => api.upsertIncludeIf({ ...payload, dry_run: true }),
      () => api.upsertIncludeIf({ ...payload, dry_run: false }),
    );
  };

  const handleKeepSingleCredentialHelper = (helper: string) => {
    onRequestDiff(
      `整理 ~/.gitconfig 的 credential.helper 为 ${helper}`,
      () => api.setCredentialHelpers([helper], true),
      () => api.setCredentialHelpers([helper], false),
    );
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-slate-100">Git 身份与提交签名</h1>
        <p className="mt-1 text-sm text-slate-400">
          原位管理 <code className="text-slate-300">~/.gitconfig</code>、条件分身规则（<code className="text-slate-300">includeIf</code>）与 SSH 签名模式
        </p>
      </div>

      {/* Signing mode switcher */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-sky-400" />
            <h2 className="text-base font-semibold text-slate-100">SSH 提交签名模式切换</h2>
          </div>
          <div className="flex items-center gap-2">
            <StatusBadge tone={git.signing.mode === '1password' ? 'info' : git.signing.mode === 'local' ? 'ok' : 'warn'}>
              当前：{git.signing.mode}
            </StatusBadge>
            <StatusBadge tone={git.signing.one_password_sock_ready ? 'ok' : 'warn'}>
              1Password Socket {git.signing.one_password_sock_ready ? '在线' : '离线'}
            </StatusBadge>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          <button
            type="button"
            onClick={() => handleSwitchSigning('1password')}
            className={`rounded-lg border p-3.5 text-left transition ${
              git.signing.mode === '1password'
                ? 'border-sky-500/60 bg-sky-500/10'
                : 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
            }`}
          >
            <div className="text-sm font-medium text-slate-100">1Password 生物识别签名</div>
            <div className="mt-1 text-xs text-slate-400">
              启用 op-ssh-sign 与 1Password SSH 公钥
            </div>
          </button>

          <button
            type="button"
            onClick={() => handleSwitchSigning('local')}
            className={`rounded-lg border p-3.5 text-left transition ${
              git.signing.mode === 'local'
                ? 'border-emerald-500/60 bg-emerald-500/10'
                : 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
            }`}
          >
            <div className="text-sm font-medium text-slate-100">本地密钥离线签名</div>
            <div className="mt-1 text-xs text-slate-400">
              注释 op-ssh-sign，使用 ~/.ssh/id_ed25519
            </div>
          </button>

          <button
            type="button"
            onClick={() => handleSwitchSigning('disabled')}
            className={`rounded-lg border p-3.5 text-left transition ${
              git.signing.mode === 'disabled'
                ? 'border-amber-500/60 bg-amber-500/10'
                : 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
            }`}
          >
            <div className="text-sm font-medium text-slate-100">暂关闭自动签名</div>
            <div className="mt-1 text-xs text-slate-400">设 commit.gpgsign = false</div>
          </button>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="text-xs text-slate-400">当前/待切换 signingkey（可从候选公钥选择）</label>
            <input
              type="text"
              value={signKey}
              onChange={(e) => setSignKey(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100"
            />
          </div>
          <div className="flex flex-col justify-end gap-2">
            <div className="flex flex-wrap gap-1.5">
              {git.one_password_keys.map((k) => (
                <button
                  key={k.value}
                  type="button"
                  onClick={() => setSignKey(k.value)}
                  className="rounded border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] text-sky-300 hover:bg-slate-700"
                >
                  填入 1Password 公钥
                </button>
              ))}
              {git.local_pub_keys.map((k) => (
                <button
                  key={k.value}
                  type="button"
                  onClick={() => setSignKey(k.value.replace(/\.pub$/, ''))}
                  className="rounded border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] text-emerald-300 hover:bg-slate-700"
                >
                  填入 {k.value.replace(/\.pub$/, '')}
                </button>
              ))}
            </div>
            <label className="inline-flex items-center gap-2 text-xs text-slate-300">
              <input
                type="checkbox"
                checked={syncSigners}
                onChange={(e) => setSyncSigners(e.target.checked)}
                className="rounded border-slate-700"
              />
              切换时自动同步更新 allowed_signers（个人+工作邮箱）
            </label>
          </div>
        </div>
      </section>

      {/* Global identity form */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
        <h2 className="text-base font-semibold text-slate-100">默认全局身份与行为</h2>
        <form onSubmit={handleSaveGlobal} className="mt-4 grid gap-4 sm:grid-cols-3">
          <div>
            <label className="text-xs text-slate-400">user.name</label>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
            />
          </div>
          <div>
            <label className="text-xs text-slate-400">user.email</label>
            <input
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
            />
          </div>
          <div>
            <label className="text-xs text-slate-400">core.editor</label>
            <input
              value={editor}
              onChange={(e) => setEditor(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
            />
          </div>
          <div>
            <label className="text-xs text-slate-400">pull.rebase</label>
            <select
              value={pullRebase}
              onChange={(e) => setPullRebase(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
            >
              <option value="false">false (merge)</option>
              <option value="true">true (rebase)</option>
            </select>
          </div>
          <div>
            <label className="text-xs text-slate-400">push.default</label>
            <input
              value={pushDefault}
              onChange={(e) => setPushDefault(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
            />
          </div>
          <div className="flex items-end justify-between">
            <label className="inline-flex items-center gap-2 pb-2 text-xs text-slate-300">
              <input
                type="checkbox"
                checked={commitSign}
                onChange={(e) => setCommitSign(e.target.checked)}
              />
              默认签名提交
            </label>
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-4 py-2 text-xs font-medium text-white hover:bg-sky-500"
            >
              <Save className="h-3.5 w-3.5" />
              预览保存
            </button>
          </div>
        </form>
      </section>

      {/* includeIf rules */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-100">条件身份分身 (includeIf)</h2>
            <p className="mt-1 text-xs text-slate-400">
              按仓库 Remote URL 或本地目录自动切换工作/个人账号
            </p>
          </div>
          <button
            type="button"
            onClick={() => openRuleModal()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-700"
          >
            <Plus className="h-3.5 w-3.5" />
            新增规则
          </button>
        </div>

        <div className="mt-4 space-y-2.5">
          {git.include_if_rules.map((r) => {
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
                    {hasScpBug && <StatusBadge tone="warn">SSH 冒号通配符可能不匹配 org/repo</StatusBadge>}
                  </div>
                  <div className="text-xs text-slate-300">
                    加载 <code className="text-slate-400">{r.raw_path}</code> →{' '}
                    <span className="font-medium text-slate-100">
                      {r.identity.name} &lt;{r.identity.email}&gt;
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {hasScpBug && (
                    <button
                      type="button"
                      onClick={() => handleFixWildmatchRule(r)}
                      className="inline-flex items-center gap-1 rounded border border-amber-500/40 bg-amber-500/10 px-2.5 py-1 text-xs text-amber-300 hover:bg-amber-500/20"
                    >
                      <Wrench className="h-3 w-3" />
                      修为 :**/**
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => openRuleModal(r)}
                    className="rounded border border-slate-700 px-2.5 py-1 text-xs text-slate-300 hover:bg-slate-800"
                  >
                    编辑
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onRequestDiff(
                        `删除 includeIf 规则 ${r.condition}`,
                        () => api.deleteIncludeIf(r.condition, true),
                        () => api.deleteIncludeIf(r.condition, false),
                      )
                    }
                    className="rounded border border-rose-500/30 p-1.5 text-rose-300 hover:bg-rose-500/15"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Credential helpers + Allowed Signers */}
      <div className="grid gap-6 lg:grid-cols-2">
        <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-100">Credential Helper 层级</h2>
            <button
              type="button"
              onClick={() => handleKeepSingleCredentialHelper('store')}
              className="rounded border border-slate-700 px-2.5 py-1 text-xs text-slate-300 hover:bg-slate-800"
            >
              收敛为仅 store
            </button>
          </div>
          <div className="mt-3 space-y-2 text-xs">
            {git.credential_helpers.map((h, i) => (
              <div
                key={`${h.origin}-${i}`}
                className="flex items-center justify-between rounded border border-slate-800 bg-slate-950/60 px-3 py-2"
              >
                <span className="font-mono text-slate-200">{h.helper}</span>
                <span className="text-slate-400">
                  {h.scope} · {h.origin}
                </span>
              </div>
            ))}
          </div>
        </section>

        <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
          <h2 className="text-base font-semibold text-slate-100">allowed_signers 授权公钥</h2>
          <p className="mt-1 truncate font-mono text-[11px] text-slate-400">
            {git.signing.allowed_signers_file}
          </p>
          <div className="mt-3 space-y-2 text-xs">
            {git.allowed_signers.length === 0 ? (
              <div className="text-slate-500">暂无条目</div>
            ) : (
              git.allowed_signers.map((a, i) => (
                <div
                  key={`${a.principal}-${i}`}
                  className="rounded border border-slate-800 bg-slate-950/60 px-3 py-2"
                >
                  <div className="font-medium text-slate-200">{a.principal}</div>
                  <div className="mt-0.5 truncate font-mono text-[11px] text-slate-400">
                    {a.key_type} {a.public_key}
                  </div>
                </div>
              ))
            )}
          </div>
        </section>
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
              <label className="text-xs text-slate-400">配置文件路径 (path)</label>
              <input
                required
                value={rawPath}
                onChange={(e) => setRawPath(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs text-slate-400">user.name</label>
                <input
                  required
                  value={ruleName}
                  onChange={(e) => setRuleName(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
                />
              </div>
              <div>
                <label className="text-xs text-slate-400">user.email</label>
                <input
                  required
                  value={ruleEmail}
                  onChange={(e) => setRuleEmail(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
                />
              </div>
            </div>
            <div>
              <label className="text-xs text-slate-400">可选独立 signingkey（留空则继承全局）</label>
              <input
                value={ruleKey}
                onChange={(e) => setRuleKey(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100"
              />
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
    </div>
  );
};
