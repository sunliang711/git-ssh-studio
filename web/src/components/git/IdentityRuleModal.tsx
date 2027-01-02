import React, { useState } from 'react';
import { FolderOpen } from 'lucide-react';
import { api } from '../../api/client';
import { collapseHome } from '../collapseHome';
import { inputClass, Labeled, SmallButton } from '../controls';
import { DirBrowserModal, withGitconfigSuffix } from '../gitnew/AddConfigFileModal';
import { FileSelectPill, type FileChoice } from '../gitnew/FileSelectPill';
import { Modal } from '../Modal';
import { isEmail } from './fieldModel';
import {
  buildCondition,
  fixedCondition,
  splitCondition,
  suggestRulePath,
  type ConditionKind,
  type RuleRow,
} from './rulesModel';

/** new：新身份；extend：给已有身份再加一个条件；edit：修改一条已有条件。 */
export type RuleDialog =
  | { type: 'new' }
  | { type: 'extend'; path: string }
  | { type: 'edit'; rule: RuleRow };

export interface RuleFormResult {
  condition: string;
  path: string;
  name: string;
  email: string;
  sourceFile?: string;
}

const KINDS: { id: ConditionKind; label: string; field: string; placeholder: string; hint: string }[] = [
  {
    id: 'dir',
    label: '某个目录',
    field: '目录',
    placeholder: '~/Work/',
    hint: '这个目录下的所有仓库都用这个身份',
  },
  {
    id: 'remote',
    label: '某个远程仓库',
    field: '远程地址，** 表示任意内容',
    placeholder: 'git@github.com:公司名/**',
    hint: 'SSH 和 HTTPS 是两种地址，两种都用的话请再加一个条件',
  },
  {
    id: 'branch',
    label: '某个分支',
    field: '分支名',
    placeholder: 'release/*',
    hint: '切到这个分支时生效',
  },
  {
    id: 'raw',
    label: '自己写',
    field: 'includeIf 条件',
    placeholder: 'gitdir/i:~/work/',
    hint: '直接填写 Git 的 includeIf 条件',
  },
];

const TITLES: Record<RuleDialog['type'], string> = {
  new: '新增身份',
  extend: '再加一个条件',
  edit: '修改条件',
};

interface IdentityRuleModalProps {
  dialog: RuleDialog;
  /** 其他规则已经用掉的条件 */
  usedConditions: string[];
  /** 可选：规则本身可以保存在哪个配置文件中（Git 配置 New）。 */
  fileChoices?: FileChoice[];
  defaultSourceFile?: string;
  existingConditionFiles?: { title: string; path: string; displayPath: string }[];
  home?: string;
  /** 只有 Git 档案页有：只填文件名，文件固定放在这个目录。 */
  profileFileDir?: string;
  onCancel: () => void;
  onSubmit: (result: RuleFormResult) => void;
}

export const IdentityRuleModal: React.FC<IdentityRuleModalProps> = ({
  dialog,
  usedConditions,
  fileChoices,
  defaultSourceFile,
  existingConditionFiles,
  home,
  profileFileDir,
  onCancel,
  onSubmit,
}) => {
  const initial =
    dialog.type === 'edit'
      ? splitCondition(dialog.rule.condition)
      : { kind: 'dir' as const, value: '' };
  const [kind, setKind] = useState<ConditionKind>(initial.kind);
  const [value, setValue] = useState(initial.value);
  const [sourceFile, setSourceFile] = useState<string>(
    (dialog.type === 'edit' ? dialog.rule.sourceFile : undefined) ||
      defaultSourceFile ||
      fileChoices?.[0]?.path ||
      '',
  );
  const [customPath, setCustomPath] = useState<string | null>(
    dialog.type === 'edit' ? dialog.rule.path : dialog.type === 'extend' ? dialog.path : null,
  );
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [browsing, setBrowsing] = useState(false);

  const active = KINDS.find((k) => k.id === kind)!;
  const condition = buildCondition(kind, value);

  const suggestedDir = (() => {
    if (profileFileDir) return profileFileDir;
    if (!home || !sourceFile) return '~';
    const collapsed = collapseHome(sourceFile, home);
    const idx = collapsed.lastIndexOf('/');
    const dir = idx > 0 ? collapsed.slice(0, idx) : '~';
    return dir;
  })();

  const path = customPath ?? suggestRulePath(kind, value, suggestedDir);
  // 档案里只显示文件名；已有规则指向别处时仍显示完整路径。
  const shownPath = profileFileDir && path.startsWith(profileFileDir) ? path.slice(profileFileDir.length) : path;
  const setShownPath = (text: string) =>
    setCustomPath(profileFileDir && !text.includes('/') ? `${profileFileDir}${text}` : text);
  const fix = fixedCondition(condition);
  const error = !value.trim()
    ? null
    : usedConditions.includes(condition)
      ? '已经有身份用了这个条件'
      : email.trim() && !isEmail(email)
        ? '邮箱格式不对，应该像 you@example.com'
        : null;
  const ready =
    Boolean(value.trim() && shownPath.trim()) &&
    !error &&
    (dialog.type !== 'new' || Boolean(name.trim() || email.trim()));

  const pickDirectory = async () => {
    if (!home) return;
    const startDir = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) || home : home;
    try {
      const res = await api.pickDir(startDir, '选择存放身份配置文件的目录');
      if (res.supported) {
        if (!res.canceled && res.path) {
          const baseName = path.split('/').filter(Boolean).pop() || 'custom.identity.gitconfig';
          const dir = res.display_path || res.path;
          setCustomPath(`${dir.replace(/\/$/, '')}/${baseName}`);
        }
        return;
      }
    } catch {
      // fallback to built-in browser
    }
    setBrowsing(true);
  };

  return (
    <>
      <Modal onClose={onCancel}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (ready) {
              const trimmedPath = path.trim();
              const finalPath =
                (home || profileFileDir) && customPath !== null && !trimmedPath.toLowerCase().includes('.gitconfig')
                  ? withGitconfigSuffix(trimmedPath)
                  : trimmedPath;
              onSubmit({
                condition,
                path: finalPath,
                name: name.trim(),
                email: email.trim(),
                sourceFile: fileChoices ? sourceFile : undefined,
              });
            }
          }}
          className="max-h-[90vh] w-full max-w-lg space-y-4 overflow-y-auto rounded-xl border border-slate-700 bg-slate-900 p-5 shadow-2xl"
        >
          <h3 className="text-base font-semibold text-slate-100">{TITLES[dialog.type]}</h3>

          <div className="space-y-2">
            <div className="text-xs text-slate-300">用在哪里？</div>
            <div role="radiogroup" aria-label="用在哪里" className="flex flex-wrap gap-1.5">
              {KINDS.map((k) => (
                <button
                  key={k.id}
                  type="button"
                  role="radio"
                  aria-checked={kind === k.id}
                  onClick={() => setKind(k.id)}
                  className={`rounded-lg border px-2.5 py-1.5 text-xs ${
                    kind === k.id
                      ? 'border-sky-500/60 bg-sky-500/15 text-sky-200'
                      : 'border-slate-700 text-slate-300 hover:bg-slate-800'
                  }`}
                >
                  {k.label}
                </button>
              ))}
            </div>
            <Labeled label={active.field}>
              <input
                autoFocus
                aria-label={active.field}
                value={value}
                onChange={(e) => setValue(e.target.value)}
                placeholder={active.placeholder}
                className={inputClass}
              />
            </Labeled>
            <p className="text-[11px] text-slate-400">{active.hint}</p>
            {fix && (
              <p className="text-[11px] text-amber-300">
                这样写匹配不到「组织/仓库」两级的地址。
                <button
                  type="button"
                  onClick={() => setValue(splitCondition(fix).value)}
                  className="ml-1 underline hover:text-amber-200"
                >
                  改成 :*/**
                </button>
              </p>
            )}
          </div>

          {dialog.type === 'new' && (
            <div className="grid gap-3 sm:grid-cols-2">
              <Labeled label="名字（可留空，沿用默认）">
                <input
                  aria-label="名字"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className={inputClass}
                />
              </Labeled>
              <Labeled label="邮箱">
                <input
                  aria-label="邮箱"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@company.com"
                  className={inputClass}
                />
              </Labeled>
            </div>
          )}

          {fileChoices && fileChoices.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2">
              <div className="min-w-0">
                <div className="text-xs font-medium text-slate-200">
                  {profileFileDir ? '这条规则放在哪一层' : '这条规则保存在哪个文件'}
                </div>
                <div className="text-[11px] text-slate-400">
                  {profileFileDir
                    ? '公共层对所有机器生效，也可以只给这台机器'
                    : '放进共享文件可随多端同步，放在主配置则仅本机生效'}
                </div>
              </div>
              <FileSelectPill
                ariaLabel="规则保存在哪个文件"
                choices={fileChoices}
                selectedPath={sourceFile}
                onSelect={setSourceFile}
              />
            </div>
          )}

          {dialog.type !== 'extend' && (
            <div className="space-y-2">
              <Labeled
                label={
                  profileFileDir
                    ? '身份文件名（跟着档案走，保存该身份的名字/邮箱/签名）'
                    : '命中条件后加载的身份文件（保存该身份的名字/邮箱/签名）'
                }
              >
                <div className="flex items-center gap-2">
                  <input
                    aria-label="保存到哪个文件"
                    value={shownPath}
                    onChange={(e) => setShownPath(e.target.value)}
                    className={`${inputClass} font-mono`}
                  />
                  {home && (
                    <>
                      <SmallButton type="button" onClick={() => void pickDirectory()} className="shrink-0">
                        <FolderOpen className="h-3.5 w-3.5" />
                        选目录
                      </SmallButton>
                      <SmallButton type="button" onClick={() => setBrowsing(true)} className="shrink-0">
                        浏览
                      </SmallButton>
                    </>
                  )}
                </div>
              </Labeled>
              {existingConditionFiles && existingConditionFiles.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  <span className="text-slate-400">复用已有身份文件：</span>
                  {existingConditionFiles.map((f) => (
                    <SmallButton
                      key={f.path}
                      type="button"
                      className="px-2! py-0.5! text-[11px]!"
                      onClick={() => setCustomPath(f.displayPath)}
                    >
                      {f.displayPath}
                    </SmallButton>
                  ))}
                </div>
              )}
            </div>
          )}

          {error && (
            <p role="alert" className="text-xs text-rose-300">
              {error}
            </p>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onCancel}
              className="rounded-lg border border-slate-700 px-4 py-2 text-xs text-slate-300 hover:bg-slate-800"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={!ready}
              className="rounded-lg bg-sky-600 px-4 py-2 text-xs font-medium text-white hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-40"
            >
              确定
            </button>
          </div>
        </form>
      </Modal>

      {browsing && home && (
        <DirBrowserModal
          initialDir={path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : home}
          includeFiles
          fileRole="identity"
          onClose={() => setBrowsing(false)}
          onSelectFile={(fileDisplayPath) => {
            setCustomPath(fileDisplayPath);
            setBrowsing(false);
          }}
          onSelect={(dirDisplayPath) => {
            const baseName = path.split('/').filter(Boolean).pop() || 'custom.identity.gitconfig';
            setCustomPath(`${dirDisplayPath.replace(/\/$/, '')}/${baseName}`);
            setBrowsing(false);
          }}
        />
      )}
    </>
  );
};
