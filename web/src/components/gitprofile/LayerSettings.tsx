import React, { useState } from 'react';
import { Plus } from 'lucide-react';
import { gitProfileApi } from '../../api/client';
import type { GitProfileLayer, GitProfileState } from '../../types/api';
import { ComboInput } from '../ComboInput';
import { EmptyHint, SmallButton } from '../controls';
import { findField } from '../git/catalog';
import { fieldOptions, findLayer, groupSettings, layerLabel, parseSettingName, saveOp, settingId } from './profileModel';
import { SettingRow } from './SettingRow';

interface LayerSettingsProps {
  state: GitProfileState;
  layer: GitProfileLayer;
  busy: boolean;
  run: (action: () => Promise<GitProfileState>, done: string) => Promise<boolean>;
  onOpenFiles: () => void;
}

export const LayerSettings: React.FC<LayerSettingsProps> = ({ state, layer, busy, run, onOpenFiles }) => {
  const [name, setName] = useState('');
  const [value, setValue] = useState('');
  const { machine, revision } = layer;
  const settings = groupSettings(layer.entries);
  const commonById = new Map(groupSettings(state.common.entries).map((s) => [s.id, s.values]));
  const moveTargets = machine
    ? [{ value: '', label: '公共层' }]
    : state.machines.map((m) => ({ value: m.machine, label: m.machine }));

  const parsed = parseSettingName(name);
  const exists = parsed !== null && settings.some((s) => s.id === settingId(parsed));
  const field = parsed ? findField(settingId(parsed))?.field : undefined;

  const add = async () => {
    if (!parsed) return;
    const ok = await run(
      () => gitProfileApi.saveLayer({ machine, revision, ops: [{ action: 'set', ...parsed, value: value.trim() }] }),
      `已添加 ${name.trim()}`,
    );
    if (ok) {
      setName('');
      setValue('');
    }
  };

  return (
    <div className="@container">
      {settings.length === 0 ? (
        <EmptyHint>
          {machine ? `${machine} 还没有自己的设置，应用时只用公共层。` : '公共层还是空的，可以从本机导入，或在下面逐项添加。'}
        </EmptyHint>
      ) : (
        <ul className="divide-y divide-[var(--gs-divider)]">
          {settings.map((s) => (
            <SettingRow
              key={`${machine}:${s.id}:${s.values.join('\n')}`}
              setting={s}
              commonValues={machine ? commonById.get(s.id) : undefined}
              moveTargets={moveTargets}
              busy={busy}
              onSave={(values) =>
                void run(() => gitProfileApi.saveLayer({ machine, revision, ops: [saveOp(s, values)] }), `已保存 ${s.id}`)
              }
              onRemove={() =>
                void run(
                  () =>
                    gitProfileApi.saveLayer({
                      machine,
                      revision,
                      ops: [{ action: 'delete', section: s.section, subsection: s.subsection, key: s.key }],
                    }),
                  `已从${layerLabel(machine)}删除 ${s.id}`,
                )
              }
              onMove={(to) =>
                void run(
                  () =>
                    gitProfileApi.move({
                      from: machine,
                      from_revision: revision,
                      to,
                      to_revision: findLayer(state, to).revision,
                      section: s.section,
                      subsection: s.subsection,
                      key: s.key,
                    }),
                  `已把 ${s.id} 移到${layerLabel(to)}`,
                )
              }
              onOpenFile={onOpenFiles}
            />
          ))}
        </ul>
      )}

      <form
        className="mt-3 grid items-start gap-2 border-t border-[var(--gs-divider)] pt-4 @xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]"
        onSubmit={(e) => {
          e.preventDefault();
          void add();
        }}
      >
        <ComboInput
          ariaLabel="要添加的设置"
          value={name}
          onChange={setName}
          options={fieldOptions}
          placeholder="设置名，例如 pull.rebase"
          invalid={name.trim() !== '' && (!parsed || exists)}
        />
        <ComboInput
          ariaLabel="设置的值"
          value={value}
          onChange={setValue}
          suggestions={field?.options?.map((o) => o.value) ?? field?.suggestions}
          showAllOnExactMatch
          placeholder={field?.placeholder || '值'}
        />
        <SmallButton type="submit" disabled={busy || !parsed || exists || !value.trim()}>
          <Plus className="h-3.5 w-3.5" />
          添加
        </SmallButton>
        {exists && <p className="text-[12px] text-[var(--gs-danger-text)]">这一层已经有这项设置，请直接在上面修改。</p>}
      </form>
    </div>
  );
};
