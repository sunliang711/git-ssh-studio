import React, { useState } from 'react';
import { Pencil, Send } from 'lucide-react';
import { gitProfileApi } from '../../api/client';
import type { GitProfileLayer, GitProfileState, HostEntry } from '../../types/api';
import { SmallButton } from '../controls';
import { findHost, hostAddress } from '../ssh/hostModel';
import { StatusBadge } from '../StatusBadge';
import { PrimaryButton, SecondaryButton } from '../ui/primitives';
import { TARGET_STATUS, targetLabel } from './profileModel';
import { chosenAlias, TargetPicker, type TargetChoice } from './TargetPicker';

interface MachineTargetBarProps {
  state: GitProfileState;
  layer: GitProfileLayer;
  sshHosts: HostEntry[];
  sshLoaded: boolean;
  busy: boolean;
  applying: boolean;
  onApply: () => void;
  onEditHost: (host: HostEntry) => void;
  run: (action: () => Promise<GitProfileState>, done: string) => Promise<boolean>;
}

/** 这份档案装到哪台电脑：第一次选好，以后只剩一个应用按钮。 */
export const MachineTargetBar: React.FC<MachineTargetBarProps> = ({
  state,
  layer,
  sshHosts,
  sshLoaded,
  busy,
  applying,
  onApply,
  onEditHost,
  run,
}) => {
  const { machine, target } = layer;
  const [editing, setEditing] = useState(false);
  const [choice, setChoice] = useState<TargetChoice>(() => ({
    kind: target && target.alias === '' ? 'local' : 'ssh',
    host: target?.alias ?? '',
  }));

  if (target && !editing) {
    const status = TARGET_STATUS[target.status];
    const host = target.alias ? findHost(sshHosts, target.alias) : undefined;
    const ApplyButton = target.status === 'current' ? SecondaryButton : PrimaryButton;
    return (
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 text-[13px] text-[var(--gs-text-2)]">
          <span>
            对应{target.alias ? ` SSH 主机 ${target.alias}` : '本机'}
          </span>
          {host && hostAddress(host) !== target.alias && (
            <code className="font-mono text-[12px] break-all text-[var(--gs-text-3)]">{hostAddress(host)}</code>
          )}
          <StatusBadge tone={status.tone}>{status.label}</StatusBadge>
          {target.alias && sshLoaded && !host && (
            <span title="可能改过名或已删除，也可能直接写在 ~/.ssh/config 里" className="text-[12px] text-[var(--gs-warn-text)]">
              「SSH 主机」页里找不到 {target.alias}
            </span>
          )}
          {host && !host.read_only && (
            <SmallButton onClick={() => onEditHost(host)} title="修改地址、端口、用户名和密钥">
              <Pencil className="h-3.5 w-3.5" />
              编辑 SSH 主机
            </SmallButton>
          )}
          <SmallButton onClick={() => setEditing(true)} title="这份档案改为对应另一台电脑">
            换一台
          </SmallButton>
        </div>
        {!applying && (
          <ApplyButton onClick={onApply}>
            <Send className="h-3.5 w-3.5" />
            应用到 {targetLabel(target)}
          </ApplyButton>
        )}
      </div>
    );
  }

  const alias = chosenAlias(choice);
  const owner = state.machines.find((m) => m.machine !== machine && m.target && m.target.alias === alias);
  return (
    <form
      className="space-y-2 rounded-[16px] bg-[var(--gs-workspace)] p-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (alias === null) return;
        void run(() => gitProfileApi.setTarget({ machine, alias }), `已把「${machine}」对应到 ${alias || '本机'}`).then(
          (ok) => ok && setEditing(false),
        );
      }}
    >
      <p className="text-[13px] text-[var(--gs-text)]">{machine} 是哪台电脑？</p>
      <div className="flex flex-wrap items-center gap-2">
        <TargetPicker value={choice} sshHosts={sshHosts} onChange={setChoice} />
        <SmallButton type="submit" disabled={busy || alias === null}>
          确定
        </SmallButton>
        {target && <SmallButton onClick={() => setEditing(false)}>取消</SmallButton>}
      </div>
      <p className="text-[12px] text-[var(--gs-text-3)]">
        {owner
          ? `${alias || '本机'}现在对应「${owner.machine}」，确定后改为对应「${machine}」。`
          : '只记在这台电脑上，不随档案同步。选好以后可以直接应用。'}
      </p>
    </form>
  );
};
