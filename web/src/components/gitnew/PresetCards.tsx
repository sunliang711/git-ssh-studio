import React from 'react';
import { Check, Sparkles } from 'lucide-react';
import { SmallButton } from '../controls';
import { findField, GIT_PRESETS } from '../git/catalog';
import { savedFields, withField } from '../git/fieldModel';
import type { UnifiedCardContext } from './UnifiedFieldList';
import { getTargetMeta, resolveFieldAcrossScope } from './unifiedModel';

/** 推荐设置：一键填入还缺的项。 */
export const PresetCards: React.FC<{ ctx: UnifiedCardContext }> = ({ ctx }) => {
  const { scopeTargets, stackIndexMap, defaultTarget, drafts, controller } = ctx;

  const applyPreset = (missing: [string, string][]) => {
    const saved = savedFields(defaultTarget.entries);
    controller.updateFile(defaultTarget.path, {
      fields: missing.reduce(
        (acc, [id, v]) => withField(saved, acc, id, v),
        drafts.files[defaultTarget.path]?.fields,
      ),
    });
  };

  return (
    <div className="grid gap-3 @xl:grid-cols-2">
      {GIT_PRESETS.map((preset) => {
        const missing = Object.entries(preset.values).filter(
          ([id, v]) =>
            resolveFieldAcrossScope(id, scopeTargets, stackIndexMap, drafts, defaultTarget.path).value !== v,
        );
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
                title={`将填入「${getTargetMeta(defaultTarget, stackIndexMap).title}」：\n${missing
                  .map(([id, v]) => `${findField(id)?.field.label}：${v}`)
                  .join('\n')}`}
                onClick={() => applyPreset(missing)}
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
