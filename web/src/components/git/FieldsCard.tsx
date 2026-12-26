import React, { useMemo } from 'react';
import type { FileCardProps } from './cardTypes';
import { FieldRow } from './FieldRow';
import { fieldValue, savedFields, withField } from './fieldModel';
import { MoveTargetMenu } from './MoveTargetMenu';
import { SettingsCard } from './SettingsCard';

interface FieldListProps extends FileCardProps {
  /** 搜索时只显示命中的字段。 */
  onlyFields?: string[];
}

export const FieldList: React.FC<FieldListProps> = ({
  module,
  target,
  draft,
  globalFields,
  onChange,
  onlyFields,
  moveCtx,
}) => {
  const saved = useMemo(() => savedFields(target.entries), [target.entries]);
  const fields = (module.fields || []).filter((f) => !onlyFields || onlyFields.includes(f.id));

  return (
    <div className="divide-y divide-slate-800/70">
      {fields.map((f) => {
        const val = fieldValue(saved, draft.fields, f.id);
        const res = moveCtx?.fieldResolution(target.path, f.id);
        const unsetLabel =
          res?.inheritedLabel ??
          (!target.isGlobal && globalFields[f.id] ? `沿用默认：${globalFields[f.id]}` : '未设置，按 Git 默认');
        const moveAction =
          moveCtx && val.trim() !== '' ? (
            <MoveTargetMenu
              ariaLabel={`移动 ${f.label}`}
              destinations={moveCtx.destinations(target.path, moveCtx.fieldHintFor(f.id))}
              onMove={(destPath) => moveCtx.moveField(target, f.id, destPath)}
            />
          ) : undefined;
        return (
          <FieldRow
            key={f.id}
            field={f}
            value={val}
            savedValue={saved[f.id]}
            unsetLabel={unsetLabel}
            overriddenBy={res?.overriddenBy}
            moveAction={moveAction}
            onChange={(value) => onChange({ fields: withField(saved, draft.fields, f.id, value) })}
          />
        );
      })}
    </div>
  );
};

/** 把模块里的字段全部改成同一种状态：撤销草稿，或标记为删除。 */
export function resetFields(props: FileCardProps, mode: 'revert' | 'clear') {
  const saved = savedFields(props.target.entries);
  let fields = props.draft.fields;
  for (const f of props.module.fields || []) {
    fields = withField(saved, fields, f.id, mode === 'revert' ? (saved[f.id] ?? '') : '');
  }
  return fields;
}

export const hasSavedFields = ({ module, target }: FileCardProps) => {
  const saved = savedFields(target.entries);
  return (module.fields || []).some((f) => saved[f.id] !== undefined);
};

export const FieldsCard: React.FC<FieldListProps> = (props) => (
  <SettingsCard
    module={props.module}
    pending={props.pending}
    onRevert={() => props.onChange({ fields: resetFields(props, 'revert') })}
    onClear={hasSavedFields(props) ? () => props.onChange({ fields: resetFields(props, 'clear') }) : undefined}
  >
    <FieldList {...props} />
  </SettingsCard>
);
