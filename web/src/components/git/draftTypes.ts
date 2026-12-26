import type { AliasRow, CredentialRow, CustomRow, DirRow, HostRuleRow, SignerRow, UrlRow } from './listModels';
import type { RuleRow } from './rulesModel';
import type { SigningDraft } from './signingModel';

/** 列表类设置的草稿：base 是开始编辑时的内容，保存时只写入 base → rows 的差异。 */
export interface ListDraft<T> {
  base: T[];
  rows: T[];
}

/** 某一个配置文件里尚未保存的改动。 */
export interface FileDraft {
  /** 字段 id → 新值；null 表示删除该项。 */
  fields?: Record<string, string | null>;
  signing?: SigningDraft;
  alias?: ListDraft<AliasRow>;
  urls?: ListDraft<UrlRow>;
  hostRules?: ListDraft<HostRuleRow>;
  credentials?: ListDraft<CredentialRow>;
  safeDirs?: ListDraft<DirRow>;
  custom?: ListDraft<CustomRow>;
}

export interface StackItem {
  id: string;
  path: string;
  rawPath: string;
  isMain: boolean;
}

export interface GitDrafts {
  /** 配置文件绝对路径 → 草稿 */
  files: Record<string, FileDraft>;
  rules?: ListDraft<RuleRow>;
  includes?: ListDraft<DirRow>;
  stackOrder?: ListDraft<StackItem>;
  signers?: ListDraft<SignerRow>;
}

export type SharedDraft = Omit<GitDrafts, 'files'>;
