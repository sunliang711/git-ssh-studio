import React, { useState } from 'react';
import { Lock, Pencil, Trash2 } from 'lucide-react';
import type { ROSSetupProfile } from '../../types/api';
import { ProfileRenameForm } from './ProfileRenameForm';

interface ProfileListProps {
  profiles: ROSSetupProfile[];
  /** 当前已加载的档案名，空字符串表示没有。 */
  currentName: string;
  /** 本次会话里已解锁档案的密码；改它们的名字时不必再问一遍。 */
  knownPasswords: Record<string, string>;
  busy: boolean;
  /** 失败时抛出错误，由改名表单就地展示。 */
  onRename: (name: string, newName: string, password: string) => Promise<void>;
  onDelete: (name: string) => void;
}

const rowBtnCls =
  'inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-slate-300 hover:bg-slate-800 disabled:opacity-40';

export function describeProfile(p: ROSSetupProfile): string {
  const subnet = p.subnet_hint || p.setup?.subnet || p.port_mapping?.subnet || '未填网段';
  const pmCount = p.port_mapping_count ?? p.port_mapping?.mappings?.length ?? 0;
  const parts = [subnet];
  if (pmCount > 0) parts.push(`${pmCount} 条映射`);
  if (p.encrypted) parts.push('已加密');
  else if (p.include_secrets) parts.push('含凭据（旧版未加密）');
  else parts.push('已脱敏');
  return parts.join(' · ');
}

export const ProfileList: React.FC<ProfileListProps> = ({
  profiles,
  currentName,
  knownPasswords,
  busy,
  onRename,
  onDelete,
}) => {
  const [renaming, setRenaming] = useState('');

  return (
    <ul
      aria-label="已存档案"
      className="max-h-72 divide-y divide-slate-800 overflow-y-auto rounded-lg border border-slate-800"
    >
      {profiles.map((p) => (
        <li key={p.name} className="px-3 py-2">
          {renaming === p.name ? (
            <ProfileRenameForm
              profile={p}
              takenNames={profiles.map((other) => other.name)}
              knownPassword={knownPasswords[p.name] ?? ''}
              onSubmit={async (newName, password) => {
                await onRename(p.name, newName, password);
                setRenaming('');
              }}
              onCancel={() => setRenaming('')}
            />
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <div className="min-w-0">
                <p className="flex items-center gap-1.5 text-xs text-slate-100">
                  {p.encrypted && <Lock className="h-3 w-3 shrink-0 text-sky-400" />}
                  <span className="min-w-0 break-all font-mono">{p.name}</span>
                  {p.name === currentName && (
                    <span className="shrink-0 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] text-emerald-400">
                      当前
                    </span>
                  )}
                </p>
                <p className="mt-0.5 text-[11px] text-slate-500">{describeProfile(p)}</p>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  disabled={busy}
                  aria-label={`重命名档案 ${p.name}`}
                  onClick={() => setRenaming(p.name)}
                  className={rowBtnCls}
                >
                  <Pencil className="h-3 w-3" />
                  重命名
                </button>
                <button
                  type="button"
                  disabled={busy}
                  aria-label={`删除档案 ${p.name}`}
                  onClick={() => onDelete(p.name)}
                  className={`${rowBtnCls} hover:bg-rose-500/20 hover:text-rose-300`}
                >
                  <Trash2 className="h-3 w-3" />
                  删除
                </button>
              </div>
            </div>
          )}
        </li>
      ))}
    </ul>
  );
};
