import React from 'react';
import { EmptyHint, SmallButton } from '../components/controls';
import type { Remote } from '../components/hosts/useRemote';
import { PageSkeleton } from '../components/PageSkeleton';
import { Card } from '../components/ui/primitives';
import { WorkDirCard } from '../components/WorkDirCard';

export const SettingsPage: React.FC<{
  remote: Remote;
  onNotify: (tone: 'ok' | 'error', text: string) => void;
}> = ({ remote, onNotify }) => {
  const { settings } = remote;
  if (!settings) return <PageSkeleton label="正在加载设置..." rows={4} />;
  return (
    <>
      <WorkDirCard
        settings={settings}
        onSave={async (change) => {
          const saved = await remote.saveSettings(change);
          if (saved) onNotify('ok', '工作目录已切换');
          return saved;
        }}
      />

      <Card>
        <h2 className="text-[15px] font-medium text-[var(--gs-text)]">隐藏的主机</h2>
        <p className="mt-0.5 text-[12px] text-[var(--gs-text-3)]">不显示在主机状态里，也不会被「全部刷新」连接</p>
        <ul className="mt-3 space-y-1">
          {settings.hidden_hosts.map((alias) => (
            <li key={alias} className="flex items-center justify-between rounded-[12px] px-3 py-1.5 hover:bg-[var(--gs-workspace)]">
              <span className="text-[14px] text-[var(--gs-text)]">{alias}</span>
              <SmallButton onClick={() => void remote.setHidden(alias, false)}>恢复显示</SmallButton>
            </li>
          ))}
        </ul>
        {settings.hidden_hosts.length === 0 && <EmptyHint>没有隐藏的主机</EmptyHint>}
      </Card>
    </>
  );
};
