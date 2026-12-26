import type { GitOverview } from '../../types/api';
import type { GitModuleDef } from './catalog';
import type { FileDraft } from './draftTypes';
import type { FieldValues } from './fieldModel';
import type { PendingChange } from './pending';
import type { GitTarget } from './targets';

/** 每张“某个文件里的某类设置”卡片共同需要的东西。 */
export interface FileCardProps {
  module: GitModuleDef;
  git: GitOverview;
  target: GitTarget;
  draft: FileDraft;
  pending?: PendingChange;
  /** 默认配置里的值，用来提示子文件“不设置会沿用什么”。 */
  globalFields: FieldValues;
  onChange: (patch: FileDraft) => void;
}
