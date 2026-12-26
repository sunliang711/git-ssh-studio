import React, { useMemo } from 'react';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import type { GitOverview } from '../../types/api';
import { ComboInput } from '../ComboInput';
import { FileSelectPill, type FileChoice } from '../gitnew/FileSelectPill';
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
  ruleFileChoices?: FileChoice[];
  defaultSourceFile?: string;
  onMoveRuleSource?: (rule: RuleRow, destSourceFile: string) => void;
  ruleOverrideWarning?: (rule: RuleRow) => string | undefined;
}

const iconButton =
  'rounded-full p-1.5 text-[var(--gs-text-3)] hover:bg-[var(--gs-status)] hover:text-[var(--gs-text)]';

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
  ruleFileChoices,
  defaultSourceFile,
  onMoveRuleSource,
  ruleOverrideWarning,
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
    <li
      className={
        target.isGlobal
          ? 'space-y-3'
          : 'space-y-3 rounded-[16px] bg-[var(--gs-workspace)] p-4'
      }
    >
      {(!target.isGlobal || pending) && (
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0 space-y-1">
            {target.rules.map((rule) => {
              const overrideWarn = ruleOverrideWarning?.(rule);
              return (
                <div key={rule.id} className="space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="mr-0.5 text-[14px] font-medium break-all text-[var(--gs-text)]" title={rule.condition}>
                      {describeCondition(rule.condition)}
                    </span>
                    {ruleFileChoices && onMoveRuleSource && (
                      <FileSelectPill
                        ariaLabel={`选择规则 ${rule.condition} 保存在哪个文件`}
                        choices={ruleFileChoices}
                        selectedPath={rule.sourceFile || defaultSourceFile || ''}
                        prefix="规则在"
                        onSelect={(dest) => onMoveRuleSource(rule, dest)}
                      />
                    )}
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
                      className={`${iconButton} hover:text-[var(--gs-danger-text)]`}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                    {fixedCondition(rule.condition) && (
                      <StatusBadge tone="warn">这个写法匹配不到「组织/仓库」，点铅笔修正</StatusBadge>
                    )}
                  </div>
                  {overrideWarn && (
                    <p className="text-[11px] text-[var(--gs-warn-text)]">{overrideWarn}</p>
                  )}
                </div>
              );
            })}
            {!target.isGlobal && (
              <div className="font-mono text-[12px] text-[var(--gs-text-3)]">{target.displayPath}</div>
            )}
          </div>
          <div className="flex items-center gap-2">
            {(pending || rulesChanged) && <StatusBadge tone="warn">未保存</StatusBadge>}
            {target.rules.length > 0 && (
              <button
                type="button"
                onClick={onAddRule}
                className="inline-flex h-7 items-center gap-1 rounded-full bg-[var(--gs-input)] px-2.5 text-[12px] text-[var(--gs-text-2)] hover:text-[var(--gs-text)]"
              >
                <Plus className="h-3.5 w-3.5" />
                再加一个条件
              </button>
            )}
          </div>
        </div>
      )}

      <div
        className={
          target.isGlobal
            ? 'grid gap-3 sm:grid-cols-2'
            : 'grid gap-3 sm:grid-cols-3'
        }
      >
        {field('user.name', '用户名', defaults.name)}
        {field('user.email', '邮箱', defaults.email)}
        {!target.isGlobal && (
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
        )}
      </div>

      {target.isGlobal && (
        <div className="flex items-center justify-between gap-3 rounded-[12px] bg-[var(--gs-input)] px-3 py-2 text-[13px]">
          <span className="text-[var(--gs-text-2)]">配置文件</span>
          <span className="font-mono text-[var(--gs-text)]">{target.displayPath}</span>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
        <span role={pending?.issue ? 'alert' : undefined} className="text-[var(--gs-danger-text)]">
          {pending?.issue}
        </span>
        <button
          type="button"
          onClick={onOpenSigning}
          className="text-[var(--gs-text-2)] hover:text-[var(--gs-blue)]"
        >
          签名方式：{signingMode} ›
        </button>
      </div>
    </li>
  );
};
