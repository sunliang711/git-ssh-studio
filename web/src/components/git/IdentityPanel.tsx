import React, { useState } from 'react';
import type { GitOverview } from '../../types/api';
import { AddButton } from '../controls';
import { Card, CountBadge } from '../ui/primitives';
import { fieldValue, savedFields } from './fieldModel';
import { nextListDraft, newRowId } from './listModels';
import { IdentityRow } from './IdentityRow';
import { IdentityRuleModal, type RuleDialog, type RuleFormResult } from './IdentityRuleModal';
import type { PendingChange } from './pending';
import { parseRules, type RuleRow } from './rulesModel';
import { mergeSigning, parseSigning } from './signingModel';
import { currentRules, homeOf, resolvePath, type GitTarget } from './targets';
import type { GitDraftsController } from './useGitDrafts';

interface IdentityPanelProps {
  git: GitOverview;
  targets: GitTarget[];
  changes: PendingChange[];
  controller: GitDraftsController;
  onOpenSigning: (targetPath: string) => void;
  rulesOnly?: boolean;
}

const definesIdentity = (target: GitTarget, controller: GitDraftsController) =>
  ['user.name', 'user.email', 'user.signingkey'].some((id) => savedFields(target.entries)[id] !== undefined) ||
  Object.keys(controller.drafts.files[target.path]?.fields || {}).some((id) => id.startsWith('user.'));

/** 所有身份一览：默认身份，加上按目录、远程仓库区分的身份，都直接在这里改。 */
export const IdentityPanel: React.FC<IdentityPanelProps> = ({
  git,
  targets,
  changes,
  controller,
  onOpenSigning,
  rulesOnly = false,
}) => {
  const { drafts, updateFile, updateShared } = controller;
  const [dialog, setDialog] = useState<RuleDialog | null>(null);

  const globalTarget = targets.find((t) => t.isGlobal) ?? targets[0];
  const globalDraft = drafts.files[globalTarget.path] || {};
  const globalSaved = savedFields(globalTarget.entries);
  const defaults = {
    name: fieldValue(globalSaved, globalDraft.fields, 'user.name'),
    email: fieldValue(globalSaved, globalDraft.fields, 'user.email'),
    signingKey: mergeSigning(parseSigning(globalTarget.entries), globalDraft.signing).signingKey,
  };

  const rules = currentRules(git, drafts);
  const setRules = (rows: RuleRow[]) =>
    updateShared({ rules: nextListDraft(drafts.rules, parseRules(git.include_if_rules), rows) });

  const savedRules = parseRules(git.include_if_rules);
  const ruleChanged = (rule: RuleRow) =>
    !savedRules.some(
      (s) => s.original === rule.original && s.condition === rule.condition && s.path === rule.path,
    );

  const moveNewIdentity = (rule: RuleRow, nextPath?: string) => {
    const from = targets.find((t) => t.isNew && t.rules.length === 1 && t.rules[0].id === rule.id);
    const draft = from && drafts.files[from.path];
    const to = nextPath && resolvePath(nextPath, homeOf(git));
    if (!draft || to === from.path) return;
    updateFile(from.path, Object.fromEntries(Object.keys(draft).map((key) => [key, undefined])));
    if (to) updateFile(to, draft);
  };

  const removeRule = (rule: RuleRow) => {
    moveNewIdentity(rule);
    setRules(rules.filter((r) => r.id !== rule.id));
  };

  const submitRule = ({ condition, path, name, email }: RuleFormResult) => {
    if (dialog?.type === 'edit') {
      moveNewIdentity(dialog.rule, path);
      setRules(rules.map((r) => (r.id === dialog.rule.id ? { ...r, condition, path } : r)));
    } else {
      setRules([...rules, { id: newRowId(), original: null, condition, path }]);
    }
    if (name || email) {
      const file = resolvePath(path, homeOf(git));
      const fields = { ...drafts.files[file]?.fields };
      if (name) fields['user.name'] = name;
      if (email) fields['user.email'] = email;
      updateFile(file, { fields });
    }
    setDialog(null);
  };

  const ruleTargets = targets.filter(
    (t) => !t.isGlobal && (t.rules.length > 0 || definesIdentity(t, controller)),
  );
  const baseRules = drafts.rules?.base ?? [];
  const removed = baseRules.filter((r) => !rules.some((x) => x.id === r.id));
  const restoreRemoved = () =>
    setRules([
      ...baseRules.map((r) => rules.find((x) => x.id === r.id) ?? r),
      ...rules.filter((r) => r.original === null),
    ]);

  return (
    <div id="git-identity" className="scroll-mt-16 space-y-4">
      {!rulesOnly && (
        <Card>
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="text-[15px] font-medium text-[var(--gs-text)]">默认身份</h2>
              <p className="mt-0.5 text-[12px] text-[var(--gs-text-3)]">
                未匹配到规则的仓库将使用此身份。
              </p>
            </div>
            <span className="rounded-full bg-[var(--gs-input)] px-2.5 py-0.5 text-[12px] font-medium text-[var(--gs-text-2)]">
              全局
            </span>
          </div>

          <ul className="mt-4">
            <IdentityRow
              key={globalTarget.path}
              git={git}
              target={globalTarget}
              draft={drafts.files[globalTarget.path] || {}}
              pending={changes.find((c) => c.module === 'identity' && c.targetPath === globalTarget.path)}
              rulesChanged={false}
              defaults={defaults}
              onChange={(patch) => updateFile(globalTarget.path, patch)}
              onEditRule={(rule) => setDialog({ type: 'edit', rule })}
              onRemoveRule={removeRule}
              onAddRule={() => undefined}
              onOpenSigning={() => onOpenSigning(globalTarget.path)}
            />
          </ul>
        </Card>
      )}

      <Card>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-[15px] font-medium text-[var(--gs-text)]">身份切换规则</h2>
              <CountBadge count={ruleTargets.length} />
            </div>
            <p className="mt-0.5 text-[12px] text-[var(--gs-text-3)]">
              按目录或远程地址选择提交身份。留空的项沿用默认身份。
            </p>
          </div>
          <AddButton onClick={() => setDialog({ type: 'new' })}>新增身份</AddButton>
        </div>

        {ruleTargets.length === 0 ? (
          <div className="mt-4 rounded-[14px] bg-[var(--gs-workspace)] px-4 py-6 text-center text-[13px] text-[var(--gs-text-3)]">
            还没有按目录或远程地址区分的身份规则
          </div>
        ) : (
          <ul className="mt-4 space-y-3">
            {ruleTargets.map((target) => (
              <IdentityRow
                key={target.path}
                git={git}
                target={target}
                draft={drafts.files[target.path] || {}}
                pending={changes.find((c) => c.module === 'identity' && c.targetPath === target.path)}
                rulesChanged={target.rules.some(ruleChanged)}
                defaults={defaults}
                onChange={(patch) => updateFile(target.path, patch)}
                onEditRule={(rule) => setDialog({ type: 'edit', rule })}
                onRemoveRule={removeRule}
                onAddRule={() => setDialog({ type: 'extend', path: target.rules[0].path })}
                onOpenSigning={() => onOpenSigning(target.path)}
              />
            ))}
          </ul>
        )}

        {removed.length > 0 && (
          <p className="mt-3 text-[12px] text-[var(--gs-warn-text)]">
            已删除 {removed.length} 个条件，保存后生效。
            <button
              type="button"
              onClick={restoreRemoved}
              className="ml-1 underline hover:opacity-80"
            >
              恢复
            </button>
          </p>
        )}
      </Card>

      {dialog && (
        <IdentityRuleModal
          dialog={dialog}
          usedConditions={rules
            .filter((r) => dialog.type !== 'edit' || r.id !== dialog.rule.id)
            .map((r) => r.condition)}
          onCancel={() => setDialog(null)}
          onSubmit={submitRule}
        />
      )}
    </div>
  );
};
