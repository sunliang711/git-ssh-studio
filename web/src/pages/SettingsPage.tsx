import React, { useState } from 'react';
import { CheckCircle2, RefreshCw } from 'lucide-react';
import { EmptyHint, inputClass, SmallButton } from '../components/controls';
import { HeaderActions } from '../components/HeaderActions';
import { formatRevision } from '../components/hosts/format';
import { Notice } from '../components/hosts/parts';
import type { Remote } from '../components/hosts/useRemote';
import { PageSkeleton } from '../components/PageSkeleton';
import { Card, PrimaryButton } from '../components/ui/primitives';

export const SettingsPage: React.FC<{
  remote: Remote;
  onNotify: (tone: 'ok' | 'error', text: string) => void;
}> = ({ remote, onNotify }) => {
  const { settings, catalog } = remote;
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  if (!settings || !catalog) return <PageSkeleton label="正在加载设置..." rows={4} />;
  const dir = draft ?? settings.tools_dir;

  const saveDir = async (value: string) => {
    setSaving(true);
    if (await remote.saveSettings({ tools_dir: value })) {
      setDraft(null);
      onNotify('ok', '工具目录已保存');
    }
    setSaving(false);
  };

  return (
    <>
      <HeaderActions>
        <PrimaryButton onClick={() => void remote.reload()}>
          <RefreshCw className="h-3.5 w-3.5" />
          重新检查
        </PrimaryButton>
      </HeaderActions>

      <Card>
        <h2 className="text-[15px] font-medium text-[var(--gs-text)]">工具目录</h2>
        <p className="mt-0.5 text-[12px] text-[var(--gs-text-3)]">
          存放脚本和说明书的目录。里面的脚本会以管理员身份在远程主机上运行，请只使用可信的目录。
        </p>
        <form
          className="mt-3 flex flex-wrap gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void saveDir(dir);
          }}
        >
          <input
            value={dir}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={settings.default_tools_dir || '例如 ~/init/tools'}
            aria-label="工具目录"
            spellCheck={false}
            className={`${inputClass} min-w-[240px] flex-1`}
          />
          <PrimaryButton type="submit" className="h-[38px]" disabled={saving || dir === settings.tools_dir}>
            保存
          </PrimaryButton>
          {settings.tools_dir && (
            <SmallButton className="h-[38px]" disabled={saving} onClick={() => void saveDir('')}>
              恢复默认
            </SmallButton>
          )}
        </form>
        {catalog.dir && (
          <p className="mt-2 text-[12px] break-all text-[var(--gs-text-3)]">
            正在使用 <span className="font-mono">{catalog.dir}</span> · 版本 {formatRevision(catalog.revision)}
          </p>
        )}
      </Card>

      <Card>
        <h2 className="text-[15px] font-medium text-[var(--gs-text)]">说明书检查结果</h2>
        <p className="mt-0.5 text-[12px] text-[var(--gs-text-3)]">有说明书并且检查通过的工具才会出现在主机页面</p>
        <div className="mt-3 space-y-2">
          {catalog.errors.map((e) => (
            <Notice key={`${e.file}${e.message}`} tone="error">
              {e.file && <span className="font-mono">{e.file}: </span>}
              {e.message}
            </Notice>
          ))}
          {catalog.tools.map((t) => (
            <div key={t.id} className="flex items-center gap-2 px-1 text-[13px] text-[var(--gs-text)]">
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[var(--gs-ok-text)]" />
              {t.title}
              <span className="font-mono text-[12px] text-[var(--gs-text-3)]">{t.id}</span>
            </div>
          ))}
          {catalog.tools.length === 0 && catalog.errors.length === 0 && <EmptyHint>这个目录里没有说明书</EmptyHint>}
        </div>
      </Card>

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
