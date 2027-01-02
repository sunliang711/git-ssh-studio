import React from 'react';
import { api } from '../../api/client';
import type { ROSProfilesResponse } from '../../types/api';
import { WorkDirEditor } from '../WorkDirEditor';

export type ProfileWorkDirInfo = Omit<ROSProfilesResponse, 'profiles'>;

interface ProfileWorkDirEditorProps {
  info: ProfileWorkDirInfo | null;
  onApplied: (res: ROSProfilesResponse) => void;
  onClose: () => void;
  onNotify: (tone: 'ok' | 'error', text: string) => void;
}

export const ProfileWorkDirEditor: React.FC<ProfileWorkDirEditorProps> = ({ onApplied, ...props }) => (
  <WorkDirEditor
    {...props}
    pickPrompt="选择 ros-setup 配置档案工作目录"
    placeholder="例如 ~/Dropbox/ros-setup 或 ~/Library/CloudStorage/Dropbox/ros-setup"
    migrateLabel={
      <>
        若新目录尚无 <code className="text-slate-300">ros-profiles.json</code>
        ，将当前目录档案复制过去（已有则拒绝覆盖）
      </>
    }
    onApply={async (work_dir, migrate_existing) => {
      const res = await api.setROSProfileWorkDir({ work_dir, migrate_existing });
      onApplied(res);
      const count = (res.profiles || []).length;
      return res.is_custom_work_dir
        ? `已切换档案工作目录至 ${res.display_work_dir}（共加载 ${count} 个档案）`
        : `已恢复默认工作目录 ${res.display_work_dir}（共加载 ${count} 个档案）`;
    }}
  />
);
