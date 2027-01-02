import React, { useState } from 'react';
import { Layers, Monitor, Pencil, Plus, Trash2 } from 'lucide-react';
import { gitProfileApi } from '../../api/client';
import type { GitProfileState } from '../../types/api';
import { inputClass, SmallButton } from '../controls';
import { Select } from '../Select';
import { StatusBadge } from '../StatusBadge';
import { Card } from '../ui/primitives';

interface LayerListProps {
  state: GitProfileState;
  selected: string;
  busy: boolean;
  onSelect: (machine: string) => void;
  /** 执行一次修改；成功返回 true。 */
  run: (action: () => Promise<GitProfileState>, done: string) => Promise<boolean>;
}

const iconButton =
  'rounded-full p-1.5 text-[var(--gs-text-3)] hover:bg-[var(--gs-status)] hover:text-[var(--gs-text)] disabled:opacity-40';

export const LayerList: React.FC<LayerListProps> = ({ state, selected, busy, onSelect, run }) => {
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [copyFrom, setCopyFrom] = useState('');
  const [renaming, setRenaming] = useState('');
  const [newName, setNewName] = useState('');

  const create = async () => {
    const target = name.trim();
    if (await run(() => gitProfileApi.createMachine({ name: target, copy_from: copyFrom }), `已新建 ${target}`)) {
      setAdding(false);
      setName('');
      setCopyFrom('');
      onSelect(target);
    }
  };

  const rename = async (old: string) => {
    const target = newName.trim();
    if (await run(() => gitProfileApi.renameMachine({ name: old, new_name: target }), `已改名为 ${target}`)) {
      setRenaming('');
      if (selected === old) onSelect(target);
    }
  };

  const remove = async (machine: string) => {
    if (!window.confirm(`删除 ${machine} 的档案？已经应用到机器上的配置不受影响，档案可以在「修改记录」里恢复。`)) return;
    if (await run(() => gitProfileApi.deleteMachine(machine), `已删除 ${machine}`)) {
      if (selected === machine) onSelect('');
    }
  };

  const rowClass = (active: boolean) =>
    `flex items-center gap-1 rounded-[12px] border px-2 py-1.5 ${
      active ? 'border-[var(--gs-blue)] bg-[var(--gs-input)]' : 'border-transparent hover:bg-[var(--gs-input)]'
    }`;

  const item = (machine: string, count: number, icon: React.ReactNode, title: string) => (
    <button
      type="button"
      aria-current={selected === machine}
      onClick={() => onSelect(machine)}
      className="flex min-w-0 flex-1 items-center gap-2 py-1 text-left"
    >
      {icon}
      <span className="min-w-0 truncate text-[13px] font-medium text-[var(--gs-text)]">{title}</span>
      <span className="shrink-0 text-[12px] text-[var(--gs-text-3)]">{count} 项</span>
      {state.local.installed && state.local.machine === machine && <StatusBadge tone="info">本机</StatusBadge>}
    </button>
  );

  return (
    <Card className="space-y-3">
      <div className={rowClass(selected === '')}>
        {item('', state.common.entries.length, <Layers className="h-4 w-4 shrink-0 text-[var(--gs-blue)]" />, '公共层')}
      </div>
      <p className="px-2 text-[12px] text-[var(--gs-text-3)]">所有机器都会用到；下面每台机器只写自己不一样的部分。</p>

      <ul aria-label="机器档案" className="space-y-1">
        {state.machines.map((m) => (
          <li key={m.machine} className={rowClass(selected === m.machine)}>
            {renaming === m.machine ? (
              <form
                className="flex min-w-0 flex-1 items-center gap-1.5"
                onSubmit={(e) => {
                  e.preventDefault();
                  void rename(m.machine);
                }}
              >
                <input
                  autoFocus
                  aria-label="新的机器名称"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  className={inputClass}
                />
                <SmallButton type="submit" disabled={busy || !newName.trim()}>
                  保存
                </SmallButton>
                <SmallButton onClick={() => setRenaming('')}>取消</SmallButton>
              </form>
            ) : (
              <>
                {item(m.machine, m.entries.length, <Monitor className="h-4 w-4 shrink-0 text-[var(--gs-text-2)]" />, m.machine)}
                <button
                  type="button"
                  disabled={busy}
                  title="改名"
                  aria-label={`给 ${m.machine} 改名`}
                  className={iconButton}
                  onClick={() => {
                    setRenaming(m.machine);
                    setNewName(m.machine);
                  }}
                >
                  <Pencil className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  disabled={busy}
                  title="删除"
                  aria-label={`删除 ${m.machine}`}
                  className={iconButton}
                  onClick={() => void remove(m.machine)}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </>
            )}
          </li>
        ))}
      </ul>

      {adding ? (
        <form
          className="space-y-2 rounded-[12px] bg-[var(--gs-workspace)] p-3"
          onSubmit={(e) => {
            e.preventDefault();
            void create();
          }}
        >
          <input
            autoFocus
            aria-label="机器名称"
            placeholder="机器名称，例如 macmini"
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
            <SmallButton type="submit" disabled={busy || !name.trim()}>
              新建
            </SmallButton>
            <SmallButton onClick={() => setAdding(false)}>取消</SmallButton>
          </div>
        </form>
      ) : (
        <SmallButton onClick={() => setAdding(true)}>
          <Plus className="h-3.5 w-3.5" />
          新建机器
        </SmallButton>
      )}
    </Card>
  );
};
