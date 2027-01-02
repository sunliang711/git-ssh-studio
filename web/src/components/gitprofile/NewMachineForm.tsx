import React, { useState } from 'react';
import { gitProfileApi } from '../../api/client';
import type { GitProfileState, HostEntry } from '../../types/api';
import { inputClass, SmallButton } from '../controls';
import { Select } from '../Select';
import { localMachine } from './profileModel';
import { chosenAlias, TargetPicker, type TargetChoice } from './TargetPicker';

interface NewMachineFormProps {
  state: GitProfileState;
  sshHosts: HostEntry[];
  busy: boolean;
  run: (action: () => Promise<GitProfileState>, done: string) => Promise<boolean>;
  onCreated: (machine: string) => void;
  onClose: () => void;
}

/** 新建一台机器：选好是哪台电脑，名字不填就用 SSH 别名。 */
export const NewMachineForm: React.FC<NewMachineFormProps> = ({ state, sshHosts, busy, run, onCreated, onClose }) => {
  const hasLocal = Boolean(localMachine(state));
  const [name, setName] = useState(hasLocal ? '' : state.suggested_name);
  const [copyFrom, setCopyFrom] = useState('');
  const [target, setTarget] = useState<TargetChoice>({ kind: hasLocal ? 'ssh' : 'local', host: '' });

  const alias = chosenAlias(target);
  const createName = name.trim() || alias || '';

  const create = async () => {
    const payload = { name: createName, copy_from: copyFrom, alias: alias ?? undefined };
    if (await run(() => gitProfileApi.createMachine(payload), `已新建 ${createName}`)) onCreated(createName);
  };

  return (
    <form
      className="max-w-md space-y-2 rounded-[12px] bg-[var(--gs-workspace)] p-3"
      onSubmit={(e) => {
        e.preventDefault();
        void create();
      }}
    >
      <TargetPicker value={target} sshHosts={sshHosts} onChange={setTarget} />
      <input
        aria-label="机器名称"
        placeholder={alias ? `名称，不填就叫 ${alias}` : '名称，例如 macbook'}
        value={name}
        onChange={(e) => setName(e.target.value)}
        className={inputClass}
      />
      {state.machines.length > 0 && (
        <Select
          ariaLabel="以哪台机器为起点"
          value={copyFrom}
          onChange={setCopyFrom}
          placeholder="从空白开始"
          options={[
            { value: '', label: '从空白开始' },
            ...state.machines.map((m) => ({ value: m.machine, label: `复制 ${m.machine}` })),
          ]}
        />
      )}
      <div className="flex gap-2">
        <SmallButton type="submit" disabled={busy || !createName}>
          新建
        </SmallButton>
        <SmallButton onClick={onClose}>取消</SmallButton>
      </div>
    </form>
  );
};
