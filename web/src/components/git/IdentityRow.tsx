import React, { useMemo } from 'react';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import type { GitOverview } from '../../types/api';
import { ComboInput } from '../ComboInput';
import { StatusBadge } from '../StatusBadge';
import { inputClass, Labeled } from '../controls';
import type { FileDraft } from './draftTypes';
import { fieldValue, savedFields, withField } from './fieldModel';
import type { PendingChange } from './pending';
import { describeCondition, fixedCondition, type RuleRow } from './rulesModel';
import { mergeSigning, parseSigning, withSigningKey } from './signingModel';
import { SIGNING_MODE_LABELS, signingKeyOptions } from './signingOptions';
import type { GitTarget } from './targets';

interface IdentityRowProps {
  git: GitOverview;
  target: GitTarget;
  draft: FileDraft;
  pending?: PendingChange;
  rulesChanged: boolean;
  /** 默认身份当前的值（含未保存），用作“沿用默认”的提示。 */
  defaults: { name: string; email: string; signingKey: string };
  onChange: (patch: FileDraft) => void;
  onEditRule: (rule: RuleRow) => void;
  onRemoveRule: (rule: RuleRow) => void;
  onAddRule: () => void;
  onOpenSigning: () => void;
}

const iconButton = 'rounded p-1 text-slate-500 hover:bg-slate-800 hover:text-slate-100';

export const IdentityRow: React.FC<IdentityRowProps> = ({
  git,
  target,
  draft,
  pending,
  rulesChanged,
  defaults,
  onChange,
  onEditRule,
  onRemoveRule,
  onAddRule,
  onOpenSigning,
}) => {
  const saved = useMemo(() => savedFields(target.entries), [target.entries]);
  const savedSigning = useMemo(() => parseSigning(target.entries), [target.entries]);
  const keyOptions = useMemo(() => signingKeyOptions(git), [git]);
  const signing = mergeSigning(savedSigning, draft.signing);
  const inherit = (value: string) => (target.isGlobal ? '未设置' : `沿用默认${value ? `：${value}` : ''}`);
  const label = target.isGlobal ? '默认身份' : target.title;
  const signingMode =
    target.isGlobal && signing.mode === 'inherit' ? SIGNING_MODE_LABELS.disabled : SIGNING_MODE_LABELS[signing.mode];

  const field = (id: 'user.name' | 'user.email', title: string, fallback: string) => (
    <Labeled label={title}>
      <input
        aria-label={`${label}的${title}`}
        aria-invalid={id === 'user.email' && Boolean(pending?.issue?.includes('邮箱'))}
        value={fieldValue(saved, draft.fields, id)}
        onChange={(e) => onChange({ fields: withField(saved, draft.fields, id, e.target.value) })}
        placeholder={inherit(fallback)}
        className={inputClass}
      />
    </Labeled>
  );

  return (
    <li className="space-y-3 rounded-lg border border-slate-800 bg-slate-950/50 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 space-y-1">
          {target.rules.length === 0 && (
            <div className="text-sm font-medium text-slate-100">{label}</div>
          )}
          {target.rules.map((rule) => (
            <div key={rule.id} className="flex flex-wrap items-center gap-1">
              <span className="mr-1 text-sm font-medium break-all text-slate-100" title={rule.condition}>
                {describeCondition(rule.condition)}
              </span>
              <button
                type="button"
                aria-label={`修改条件 ${rule.condition}`}
                title="修改条件"
                onClick={() => onEditRule(rule)}
                className={iconButton}
              >
                <Pencil className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                aria-label={`删除条件 ${rule.condition}`}
                title={target.rules.length > 1 ? '删除这个条件' : '删除这个身份（配置文件本身会保留）'}
                onClick={() => onRemoveRule(rule)}
                className={`${iconButton} hover:text-rose-300`}
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
              {fixedCondition(rule.condition) && (
                <StatusBadge tone="warn">这个写法匹配不到「组织/仓库」，点铅笔修正</StatusBadge>
              )}
            </div>
          ))}
          <div className="text-[11px] text-slate-500">
            {target.isGlobal ? '没有特别指定的仓库都用它 · ' : ''}
            <code>{target.displayPath}</code>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {(pending || rulesChanged) && <StatusBadge tone="warn">未保存</StatusBadge>}
          {target.rules.length > 0 && (
            <button
              type="button"
              onClick={onAddRule}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-slate-400 hover:bg-slate-800 hover:text-slate-100"
            >
              <Plus className="h-3.5 w-3.5" />
              再加一个条件
            </button>
          )}
        </div>
      </div>

      <div className="grid gap-3 @xl:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_minmax(0,1.2fr)]">
        {field('user.name', '名字', defaults.name)}
        {field('user.email', '邮箱', defaults.email)}
        <Labeled label="签名密钥">
          <ComboInput
            ariaLabel={`${label}的签名密钥`}
            value={signing.signingKey}
            onChange={(key) => onChange({ signing: withSigningKey(savedSigning, draft.signing, key) })}
            options={signing.mode === 'gpg' ? [] : keyOptions}
            showAllOnExactMatch
            placeholder={inherit(defaults.signingKey)}
          />
        </Labeled>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <span role={pending?.issue ? 'alert' : undefined} className="text-rose-300">
          {pending?.issue}
        </span>
        <button type="button" onClick={onOpenSigning} className="text-slate-400 hover:text-sky-300">
          签名方式：{signingMode} ›
        </button>
      </div>
    </li>
  );
};
