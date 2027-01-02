import React, { useState } from 'react';
import { ArrowRightLeft, FileText } from 'lucide-react';
import { RemoveButton, SmallButton, inputClass } from '../controls';
import { Select } from '../Select';
import { StatusBadge } from '../StatusBadge';
import { FILE_REF_PREFIX, settingLabel, type ProfileSetting } from './profileModel';

interface SettingRowProps {
  setting: ProfileSetting;
  /** 公共层里的同名值；传入时说明这一行覆盖了公共层。 */
  commonValues?: string[];
  /** 可以移动到的层：显示名 → 机器名（空为公共层）。 */
  moveTargets: { value: string; label: string }[];
  busy: boolean;
  onSave: (values: string[]) => void;
  onRemove: () => void;
  onMove: (to: string) => void;
  onOpenFile: () => void;
}

export const SettingRow: React.FC<SettingRowProps> = ({
  setting,
  commonValues,
  moveTargets,
  busy,
  onSave,
  onRemove,
  onMove,
  onOpenFile,
}) => {
  const saved = setting.values.join('\n');
  const [text, setText] = useState(saved);
  const label = settingLabel(setting.id);
  const name = [setting.section, setting.subsection, setting.key].filter(Boolean).join('.');
  const isFile = setting.values.length === 1 && setting.values[0].startsWith(FILE_REF_PREFIX);
  const multiline = setting.values.length > 1;
  const save = () => onSave(multiline ? text.replace(/\n+$/, '').split('\n') : [text]);

  return (
    <li className="grid gap-2 py-3 @xl:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] @xl:items-center @xl:gap-5">
      <div className="min-w-0">
        {label && <div className="text-[13px] font-medium text-[var(--gs-text)]">{label}</div>}
        <code className="font-mono text-[12px] break-all text-[var(--gs-text-3)]">{name}</code>
        {commonValues && (
          <div className="mt-1" title={`公共层的值：${commonValues.join('、')}`}>
            <StatusBadge tone="info">和公共层同名</StatusBadge>
          </div>
        )}
      </div>
      <div className="flex min-w-0 items-start gap-1.5">
        {isFile ? (
          <button
            type="button"
            onClick={onOpenFile}
            className="inline-flex min-w-0 flex-1 items-center gap-2 rounded-[12px] bg-[var(--gs-input)] px-3 py-2 text-left font-mono text-[13px] text-[var(--gs-text)]"
          >
            <FileText className="h-3.5 w-3.5 shrink-0 text-[var(--gs-text-2)]" />
            <span className="truncate">{setting.values[0].slice(FILE_REF_PREFIX.length)}</span>
          </button>
        ) : multiline ? (
          <textarea
            aria-label={name}
            rows={setting.values.length}
            value={text}
            onChange={(e) => setText(e.target.value)}
            title="每行一个值"
            className={inputClass}
          />
        ) : (
          <input
            aria-label={name}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing && text !== saved && text.trim()) save();
            }}
            className={inputClass}
          />
        )}
        {text !== saved && (
          <>
            <SmallButton className="shrink-0 whitespace-nowrap" disabled={busy || !text.trim()} onClick={save}>
              保存
            </SmallButton>
            <SmallButton className="shrink-0 whitespace-nowrap" onClick={() => setText(saved)}>
              还原
            </SmallButton>
          </>
        )}
        {moveTargets.length === 1 && (
          <SmallButton
            className="shrink-0 whitespace-nowrap"
            disabled={busy || text !== saved}
            title={`移到${moveTargets[0].label}`}
            aria-label={`把 ${name} 移到${moveTargets[0].label}`}
            onClick={() => onMove(moveTargets[0].value)}
          >
            <ArrowRightLeft className="h-3.5 w-3.5" />
            {moveTargets[0].label}
          </SmallButton>
        )}
        {moveTargets.length > 1 && (
          <div className="w-28 shrink-0">
            <Select
              size="sm"
              ariaLabel={`把 ${name} 移到某台机器`}
              value=""
              placeholder="移到…"
              disabled={busy || text !== saved}
              onChange={onMove}
              options={moveTargets}
            />
          </div>
        )}
        <RemoveButton label={`删除 ${name}`} onClick={onRemove} />
      </div>
    </li>
  );
};
