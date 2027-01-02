import React, { useState } from 'react';
import { Layers, Monitor, Pencil, Plus, Trash2 } from 'lucide-react';
import { gitProfileApi } from '../../api/client';
import type { GitProfileLayer, GitProfileState, HostEntry } from '../../types/api';
import { inputClass, SmallButton } from '../controls';
import { StatusBadge } from '../StatusBadge';
import { Card } from '../ui/primitives';
import { NewMachineForm } from './NewMachineForm';
import { TARGET_STATUS } from './profileModel';

interface LayerListProps {
  state: GitProfileState;
  sshHosts: HostEntry[];
  selected: string;
  busy: boolean;
  onSelect: (machine: string) => void;
  /** 执行一次修改；成功返回 true。 */
  run: (action: () => Promise<GitProfileState>, done: string) => Promise<boolean>;
}

const iconButton =
  'rounded-full p-1.5 text-[var(--gs-text-3)] hover:bg-[var(--gs-status)] hover:text-[var(--gs-text)] disabled:opacity-40';

interface TileProps {
  active: boolean;
  icon: React.ReactNode;
  title: string;
  /** 对应哪台电脑；这一行右侧留给操作按钮。 */
  where?: string;
  detail: string;
  badge?: React.ReactNode;
  onClick: () => void;
}

/** 可以选中的一块。键盘焦点框贴着边框画，不和选中的边框叠成两圈。 */
const Tile: React.FC<TileProps> = ({ active, icon, title, where, detail, badge, onClick }) => (
  <button
    type="button"
    aria-current={active}
    onClick={onClick}
    className={`flex h-full w-full flex-col gap-1 rounded-[14px] border p-3 text-left focus-visible:-outline-offset-1 ${
      active
        ? 'border-[var(--gs-blue)] bg-[var(--gs-input)]'
        : 'border-[var(--gs-border)] hover:border-[var(--gs-text-3)] hover:bg-[var(--gs-input)]'
    }`}
  >
    <span className="flex w-full min-w-0 items-center gap-2">
      {icon}
      <span title={title} className="truncate text-[13px] leading-6 font-medium text-[var(--gs-text)]">
        {title}
      </span>
    </span>
    {where && (
      <span title={where} className="block w-full truncate pr-14 text-[12px] leading-6 text-[var(--gs-text-2)]">
        {where}
      </span>
    )}
    <span className="flex min-h-6 w-full flex-wrap items-center justify-between gap-2 text-[12px] text-[var(--gs-text-3)]">
      {detail}
      {badge}
    </span>
  </button>
);

const SectionTitle: React.FC<{ title: string; hint: string }> = ({ title, hint }) => (
  <div className="min-w-0">
    <h2 className="text-[14px] font-medium text-[var(--gs-text)]">{title}</h2>
    <p className="mt-0.5 text-[12px] text-[var(--gs-text-3)]">{hint}</p>
  </div>
);

/** 选择要看的档案：一边是所有机器共用的公共层，一边是每台机器自己的档案。 */
export const LayerList: React.FC<LayerListProps> = ({ state, sshHosts, selected, busy, onSelect, run }) => {
  const [adding, setAdding] = useState(false);
  const [renaming, setRenaming] = useState('');
  const [newName, setNewName] = useState('');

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

  const machineTile = (m: GitProfileLayer) => {
    const where = !m.target ? '还没选是哪台电脑' : m.target.alias ? `SSH 主机 ${m.target.alias}` : '本机';
    const own = m.entries.length > 0 ? `单独设置 ${m.entries.length} 项` : '无单独设置';
    const status = m.target && TARGET_STATUS[m.target.status];
    return (
      <Tile
        active={selected === m.machine}
        icon={<Monitor className="h-4 w-4 shrink-0 text-[var(--gs-text-2)]" />}
        title={m.machine}
        where={where}
        detail={own}
        badge={status && <StatusBadge tone={status.tone}>{status.label}</StatusBadge>}
        onClick={() => onSelect(m.machine)}
      />
    );
  };

  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-[minmax(0,15rem)_minmax(0,1fr)]">
      <Card className="space-y-3">
        <SectionTitle title="共用设置" hint="改这里会影响所有机器" />
        <div>
          <Tile
            active={selected === ''}
            icon={<Layers className="h-4 w-4 shrink-0 text-[var(--gs-blue)]" />}
            title="公共层"
            detail={`${state.common.entries.length} 项设置`}
            onClick={() => onSelect('')}
          />
        </div>
      </Card>

      <Card className="space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <SectionTitle title="机器" hint="一台电脑一份，只写和公共层不一样的部分" />
          {!adding && (
            <SmallButton onClick={() => setAdding(true)}>
              <Plus className="h-3.5 w-3.5" />
              新建机器
            </SmallButton>
          )}
        </div>

        {adding && (
          <NewMachineForm
            state={state}
            sshHosts={sshHosts}
            busy={busy}
            run={run}
            onCreated={(machine) => {
              setAdding(false);
              onSelect(machine);
            }}
            onClose={() => setAdding(false)}
          />
        )}

        {state.machines.length === 0 && !adding && (
          <p className="text-[13px] text-[var(--gs-text-3)]">还没有机器。新建一台，就能把公共层应用过去。</p>
        )}
        <ul aria-label="机器档案" className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,14rem),1fr))] gap-3">
          {state.machines.map((m) => (
            <li key={m.machine} className="relative min-w-0">
              {renaming === m.machine ? (
                <form
                  className="flex h-full flex-wrap items-center gap-2 rounded-[14px] border border-[var(--gs-border)] p-3"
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
                  {machineTile(m)}
                  <div className="absolute top-10 right-2 flex">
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
                  </div>
                </>
              )}
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
};
