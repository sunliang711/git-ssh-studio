import React from 'react';
import { Check, Sparkles } from 'lucide-react';
import { findField, GIT_PRESETS } from './catalog';
import { SmallButton } from '../controls';
import type { FileDraft } from './draftTypes';
import { fieldValue, savedFields, withField } from './fieldModel';
import type { GitTarget } from './targets';

interface PresetBarProps {
  target: GitTarget;
  draft: FileDraft;
  onChange: (patch: FileDraft) => void;
}

/** 一键填入一组推荐值；只是填进表单，仍要在底部保存。 */
export const PresetBar: React.FC<PresetBarProps> = ({ target, draft, onChange }) => {
  const saved = savedFields(target.entries);
  return (
    <div className="grid gap-3 @xl:grid-cols-2">
      {GIT_PRESETS.map((preset) => {
        const missing = Object.entries(preset.values).filter(([id, v]) => fieldValue(saved, draft.fields, id) !== v);
        return (
          <div
            key={preset.id}
            className="flex items-start justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900/40 p-4"
          >
            <div className="min-w-0">
              <div className="text-xs font-medium text-slate-100">{preset.title}</div>
              <p className="mt-0.5 text-[11px] leading-relaxed text-slate-400">{preset.description}</p>
            </div>
            {missing.length === 0 ? (
              <span className="inline-flex shrink-0 items-center gap-1 py-1.5 text-xs text-emerald-300">
                <Check className="h-3.5 w-3.5" />
                已是推荐值
              </span>
            ) : (
              <SmallButton
                className="shrink-0"
                title={missing.map(([id, v]) => `${findField(id)?.field.label}：${v}`).join('\n')}
                onClick={() =>
                  onChange({ fields: missing.reduce((acc, [id, v]) => withField(saved, acc, id, v), draft.fields) })
                }
              >
                <Sparkles className="h-3.5 w-3.5 text-amber-400" />
                填入 {missing.length} 项
              </SmallButton>
            )}
          </div>
        );
      })}
    </div>
  );
};
