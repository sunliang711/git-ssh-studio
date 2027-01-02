import React from 'react';
import { needsAttention } from '../components/hosts/format';
import type { Remote } from '../components/hosts/useRemote';
import { isConcrete } from '../components/ssh/hostModel';
import { PillTabs } from '../components/ui/primitives';
import type { EditPreviewResponse, SSHOverview } from '../types/api';
import { HostsPage } from './HostsPage';
import { SshPage } from './SshPage';

export type SshSubView = 'config' | 'status';

interface SshWorkspacePageProps {
  ssh: SSHOverview | null;
  remote: Remote;
  subView: SshSubView;
  statusAlias: string;
  editingAlias: string;
  selectedGroup: string;
  onSelectGroup: (group: string) => void;
  onSelectSubView: (view: SshSubView) => void;
  onSelectStatusHost: (alias: string) => void;
  onEditSshHost: (alias: string) => void;
  onEdited: () => void;
  onOpenSettings: () => void;
  onRequestDiff: (
    title: string,
    buildPreview: () => Promise<EditPreviewResponse>,
    applyCommit: () => Promise<EditPreviewResponse>,
  ) => Promise<void>;
  onNotify: (tone: 'ok' | 'error', text: string) => void;
}

/** 统一「SSH 主机」主页：包含「连接配置」和「主机状态」两个子视图。 */
export const SshWorkspacePage: React.FC<SshWorkspacePageProps> = ({
  ssh,
  remote,
  subView,
  statusAlias,
  editingAlias,
  selectedGroup,
  onSelectGroup,
  onSelectSubView,
  onSelectStatusHost,
  onEditSshHost,
  onEdited,
  onOpenSettings,
  onRequestDiff,
  onNotify,
}) => {
  const configCount = (ssh?.hosts || []).filter(isConcrete).length;
  const shownRemote = (remote.hosts || []).filter((h) => !h.hidden);
  const statusCount = shownRemote.length;
  const attentionCount = shownRemote.filter(needsAttention).length;

  const inHostDetail =
    subView === 'status' &&
    Boolean(statusAlias && remote.hosts?.some((h) => h.alias === statusAlias));

  return (
    <>
      {!inHostDetail && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <PillTabs
            ariaLabel="SSH 主机视图"
            value={subView}
            onChange={onSelectSubView}
            options={[
              { id: 'config', label: '连接配置', count: ssh ? configCount : undefined },
              {
                id: 'status',
                label: '主机状态',
                count: remote.hosts ? statusCount : undefined,
                badge: attentionCount > 0 ? attentionCount : undefined,
              },
            ]}
          />
        </div>
      )}

      {subView === 'config' ? (
        <SshPage
          ssh={ssh}
          selectedGroup={selectedGroup}
          onSelectGroup={onSelectGroup}
          onRequestDiff={onRequestDiff}
          onNotify={onNotify}
          editing={editingAlias}
          onEdited={onEdited}
          onShowStatus={onSelectStatusHost}
        />
      ) : (
        <HostsPage
          remote={remote}
          selected={statusAlias}
          onSelect={onSelectStatusHost}
          onEditSsh={onEditSshHost}
          onOpenSettings={onOpenSettings}
        />
      )}
    </>
  );
};
