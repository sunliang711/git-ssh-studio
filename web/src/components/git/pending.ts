import type { GitBatchPayload, GitConfigOp, GitOverview } from '../../types/api';
import { findField, getCustomEntries, getModuleDef, type GitModuleId } from './catalog';
import type { FileDraft, GitDrafts } from './draftTypes';
import { fieldChanges, isEmail, savedFields } from './fieldModel';
import {
  aliasModel,
  credentialModel,
  customModel,
  hostRuleModel,
  includeModel,
  safeDirModel,
  sameRows,
  signersIssue,
  toSignerEntries,
  urlModel,
  type ListModel,
} from './listModels';
import { ruleChanges, rulesIssue } from './rulesModel';
import { mergeSigning, parseSigning, signingChange, signingIssue } from './signingModel';
import type { GitTarget } from './targets';

/** 某个文件里某个模块的未保存改动。 */
export interface PendingChange {
  module: GitModuleId;
  /** 所在文件；身份的生效条件不属于某个身份，为空。 */
  targetPath: string;
  title: string;
  count: number;
  issue?: string;
}

export interface PendingChanges {
  changes: PendingChange[];
  count: number;
  payload: Omit<GitBatchPayload, 'dry_run'>;
}

/** 列表类设置：草稿字段 → 所属模块和读写方式。 */
const LIST_MODULES = [
  { key: 'alias', module: 'alias', model: aliasModel },
  { key: 'urls', module: 'url_rewrite', model: urlModel },
  { key: 'hostRules', module: 'network', model: hostRuleModel },
  { key: 'credentials', module: 'credential', model: credentialModel },
  { key: 'safeDirs', module: 'safe_dir', model: safeDirModel },
  { key: 'custom', module: 'custom', model: customModel },
] as const satisfies readonly { key: keyof FileDraft; module: GitModuleId; model: unknown }[];

function fieldIssue(
  target: GitTarget,
  id: string,
  op: GitConfigOp,
  allowGlobalIdentityMove = false,
): string | undefined {
  if (id === 'user.email' && op.value && !isEmail(op.value)) return '邮箱格式不对，应该像 you@example.com';
  if (!allowGlobalIdentityMove && target.isGlobal && op.action === 'delete') {
    if (id === 'user.name') return '默认身份的名字不能为空';
    if (id === 'user.email') return '默认身份的邮箱不能为空';
  }
  return undefined;
}

/** 写进修改记录的一句话：列出前三项，其余只计数。 */
export function changeSummary(changes: PendingChange[]): string {
  const titles = changes.map((c) => c.title);
  return `${titles.slice(0, 3).join('、')}${titles.length > 3 ? ` 等 ${titles.length} 项` : ''}`;
}

function titleSuffix(target: GitTarget | null): string {
  if (target?.layerLabel) return `（${target.layerLabel}）`;
  return target && !target.isGlobal ? `（${target.title}）` : '';
}

/** 汇总所有文件的草稿：供保存条显示，并合成一次保存请求。 */
export function collectPending(
  git: GitOverview,
  drafts: GitDrafts,
  targets: GitTarget[],
  opts?: {
    allowExternalPaths?: boolean;
    allowGlobalIdentityMove?: boolean;
  },
): PendingChanges {
  const changes = new Map<string, PendingChange>();
  const payload: PendingChanges['payload'] = {
    configs: [],
    signing: [],
    ...(opts?.allowExternalPaths ? { allow_external_paths: true } : {}),
  };
  const globalPath = git.global_config.path;

  const record = (target: GitTarget | null, module: GitModuleId, count: number, issue?: string | null) => {
    if (count === 0 && !issue) return;
    const targetPath = target?.path ?? globalPath;
    const id = `${targetPath}::${module}`;
    const cur = changes.get(id) || {
      module,
      targetPath,
      title: getModuleDef(module).title + titleSuffix(target),
      count: 0,
    };
    cur.count += count;
    cur.issue = cur.issue || issue || undefined;
    changes.set(id, cur);
  };

  // 档案的公共层可以只开启签名、把密钥留给每台机器；机器层和身份则可以沿用其他层的密钥。
  const layers = targets.filter((t) => t.layerLabel);
  const layerKeyExists = layers.some(
    (t) => mergeSigning(parseSigning(t.entries), drafts.files[t.path]?.signing).signingKey.trim(),
  );
  const hasLayerKey = (target: GitTarget) => layerKeyExists || Boolean(target.layerLabel && target.isGlobal);

  const globalOps: GitConfigOp[] = [];

  if (drafts.rules) {
    const sourceAware = Boolean(opts?.allowExternalPaths);
    const { deletes, deleteRules, upserts } = ruleChanges(drafts.rules.base, drafts.rules.rows, sourceAware);
    if (sourceAware) {
      if (deleteRules.length > 0) payload.delete_include_if_rules = deleteRules;
    } else {
      payload.delete_include_ifs = deletes;
    }
    payload.include_ifs = upserts;
    // 条件不属于任何一个身份文件，单独列一项，免得默认身份被标成未保存。
    const count = (sourceAware ? deleteRules.length : deletes.length) + upserts.length;
    const issue = rulesIssue(drafts.rules.rows);
    if (count > 0 || issue) {
      changes.set('rules', {
        module: 'identity',
        targetPath: '',
        title: '身份的生效条件',
        count,
        issue: issue ?? undefined,
      });
    }
  }
  if (drafts.includes) {
    const ops = includeModel.ops(drafts.includes.base, drafts.includes.rows);
    globalOps.push(...ops);
    record(null, 'includes', ops.length);
  }
  if (drafts.stackOrder && !sameRows(drafts.stackOrder.base, drafts.stackOrder.rows)) {
    const rows = drafts.stackOrder.rows;
    const mainIdx = rows.findIndex((r) => r.isMain);
    const before_main = (mainIdx >= 0 ? rows.slice(0, mainIdx) : rows).map((r) => r.rawPath.trim()).filter(Boolean);
    const after_main = (mainIdx >= 0 ? rows.slice(mainIdx + 1) : []).map((r) => r.rawPath.trim()).filter(Boolean);
    payload.include_order = { before_main, after_main };
    changes.set('stackOrder', {
      module: 'includes',
      targetPath: globalPath,
      title: '配置文件列表与加载顺序',
      count: 1,
    });
  }

  for (const target of targets) {
    const draft = drafts.files[target.path];
    const ops: GitConfigOp[] = target.isGlobal ? globalOps : [];
    if (draft) {
      for (const { id, op } of fieldChanges(savedFields(target.entries), draft.fields)) {
        ops.push(op);
        record(target, findField(id)!.module, 1, fieldIssue(target, id, op, opts?.allowGlobalIdentityMove));
      }
      for (const { key, module, model } of LIST_MODULES) {
        const list = draft[key];
        if (!list) continue;
        // 每一项的 key 与 model 类型在上表中一一对应，这里只是抹平联合类型。
        const { ops: toOps, issue } = model as unknown as ListModel<{ id: string }>;
        const listOps = toOps(list.base, list.rows);
        ops.push(...listOps);
        record(target, module, listOps.length, issue(list.rows));
      }
      const saved = parseSigning(target.entries);
      const signing = signingChange(saved, draft.signing, target.isGlobal);
      if (signing) {
        ops.push(...signing.ops);
        if (signing.request) payload.signing.push({ target_file: target.path, ...signing.request });
        const issue = hasLayerKey(target) ? null : signingIssue(mergeSigning(saved, draft.signing));
        record(target, 'signing', 1, issue);
      }
    }
    if (ops.length > 0) payload.configs.push({ target_file: target.path, ops });
  }

  if (drafts.signers && !sameRows(drafts.signers.base, drafts.signers.rows)) {
    const resolvedAllowedFile = targets
      .filter((t) => t.rules.length === 0)
      .map((t) =>
        mergeSigning(parseSigning(t.entries), drafts.files[t.path]?.signing).allowedFile.trim(),
      )
      .filter(Boolean)
      .at(-1);
    payload.allowed_signers = {
      file_path: resolvedAllowedFile || undefined,
      entries: toSignerEntries(drafts.signers.rows),
    };
    record(null, 'allowed_signers', 1, signersIssue(drafts.signers.rows));
  }

  const list = Array.from(changes.values());
  return { changes: list, count: list.reduce((sum, c) => sum + c.count, 0), payload };
}

export const customEntriesOf = (target: GitTarget) =>
  target.layerLabel
    ? // 档案里的 includeIf 在「身份」里改，普通 include 没有别的入口，留在「其他设置」。
      getCustomEntries(target.entries, false).filter((e) => e.section.toLowerCase() !== 'includeif')
    : getCustomEntries(target.entries, target.isGlobal);
