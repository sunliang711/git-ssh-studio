import React, { useState } from 'react';
import { FolderSearch } from 'lucide-react';
import { api } from '../api/client';
import type { RemoteSettings } from '../types/remote';
import { inputClass, SmallButton } from './controls';
import { FolderPickerModal } from './ros/FolderPickerModal';
import { Card, PrimaryButton } from './ui/primitives';

interface WorkDirCardProps {
  settings: RemoteSettings;
  /** 切换目录，空字符串表示恢复默认。返回是否成功。 */
  onSave: (change: { work_dir: string; copy_profiles: boolean }) => Promise<boolean>;
}

/** Git 档案和 RouterOS 配置档案共用的工作目录。 */
export const WorkDirCard: React.FC<WorkDirCardProps> = ({ settings, onSave }) => {
  const current = settings.configured_work_dir || settings.display_work_dir;
  const [draft, setDraft] = useState<string | null>(null);
  const [copy, setCopy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [browsing, setBrowsing] = useState(false);
  const dir = draft ?? current;

  const save = async (work_dir: string) => {
    setBusy(true);
    if (await onSave({ work_dir, copy_profiles: copy })) {
      setDraft(null);
      setCopy(false);
    }
    setBusy(false);
  };

  // 系统的选择框不可用时，改用网页内的目录浏览。
  const browse = async () => {
    setBusy(true);
    try {
      const res = await api.pickDir(dir.trim() || '~', '选择工作目录');
      if (!res.supported) setBrowsing(true);
      else if (!res.canceled && res.display_path) setDraft(res.display_path);
    } catch {
      setBrowsing(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <h2 className="text-[15px] font-medium text-[var(--gs-text)]">工作目录</h2>
      <p className="mt-0.5 text-[12px] text-[var(--gs-text-3)]">
        存放 Git 档案和 RouterOS 配置档案。换成同步盘里的目录，其他电脑指向同一个目录就能共用
      </p>
      <form
        className="mt-3 flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void save(dir.trim());
        }}
      >
        <input
          value={dir}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="例如 ~/Dropbox/ops-studio"
          aria-label="工作目录"
          spellCheck={false}
          className={`${inputClass} min-w-[240px] flex-1`}
        />
        <SmallButton className="h-[38px]" disabled={busy} onClick={() => void browse()}>
          <FolderSearch className="h-3.5 w-3.5" />
          浏览
        </SmallButton>
        <PrimaryButton type="submit" className="h-[38px]" disabled={busy || !dir.trim() || dir.trim() === current}>
          切换
        </PrimaryButton>
        {settings.is_custom_work_dir && (
          <SmallButton className="h-[38px]" disabled={busy} onClick={() => void save('')} title={settings.default_work_dir}>
            恢复默认
          </SmallButton>
        )}
      </form>
      <label className="mt-3 flex cursor-pointer items-center gap-2 text-[13px] text-[var(--gs-text-2)]">
        <input type="checkbox" checked={copy} onChange={(e) => setCopy(e.target.checked)} />
        切换时把现有档案复制过去。新目录里已经有档案时不会覆盖，要直接使用那里的档案就不要勾选
      </label>
      {browsing && (
        <FolderPickerModal
          initialPath={dir.trim() || '~'}
          onSelect={setDraft}
          onClose={() => setBrowsing(false)}
        />
      )}
    </Card>
  );
};
