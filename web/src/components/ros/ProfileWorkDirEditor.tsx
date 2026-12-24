import React, { useState } from 'react';
import { FolderSearch, RotateCcw } from 'lucide-react';
import { api } from '../../api/client';
import type { ROSProfilesResponse } from '../../types/api';
import { FolderPickerModal } from './FolderPickerModal';

export type ProfileWorkDirInfo = Omit<ROSProfilesResponse, 'profiles'>;

interface ProfileWorkDirEditorProps {
  info: ProfileWorkDirInfo | null;
  onApplied: (res: ROSProfilesResponse) => void;
  onClose: () => void;
  onNotify: (tone: 'ok' | 'error', text: string) => void;
}

export const ProfileWorkDirEditor: React.FC<ProfileWorkDirEditorProps> = ({
  info,
  onApplied,
  onClose,
  onNotify,
}) => {
  const [input, setInput] = useState(info?.configured_work_dir || info?.display_work_dir || '');
  const [migrate, setMigrate] = useState(false);
  const [busy, setBusy] = useState(false);
  const [nativePicking, setNativePicking] = useState(false);
  const [pickingFolder, setPickingFolder] = useState(false);

  const apply = async (targetDir: string, migrateExisting: boolean) => {
    setBusy(true);
    try {
      const res = await api.setROSProfileWorkDir({
        work_dir: targetDir.trim(),
        migrate_existing: migrateExisting,
      });
      onApplied(res);
      const count = (res.profiles || []).length;
      onNotify(
        'ok',
        res.is_custom_work_dir
          ? `已切换档案工作目录至 ${res.display_work_dir}（共加载 ${count} 个档案）`
          : `已恢复默认工作目录 ${res.display_work_dir}（共加载 ${count} 个档案）`,
      );
      onClose();
    } catch (err) {
      onNotify('error', (err as Error).message);
      setBusy(false);
    }
  };

  const browse = async () => {
    setNativePicking(true);
    try {
      const res = await api.pickDir(
        input.trim() || info?.display_work_dir || '~',
        '选择 ros-setup 配置档案工作目录',
      );
      if (res.supported) {
        if (!res.canceled && res.display_path) setInput(res.display_path);
        return;
      }
      // Fall back to the built-in web directory browser when native dialog is unavailable.
      setPickingFolder(true);
    } catch {
      setPickingFolder(true);
    } finally {
      setNativePicking(false);
    }
  };

  return (
    <div className="space-y-2.5 rounded-lg border border-slate-700/80 bg-slate-950/70 p-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="font-medium text-slate-200">档案工作目录</div>
        <span className="text-[11px] text-slate-500">
          默认：<code className="text-slate-400">{info?.default_work_dir || '~/.local/state/gsctl'}</code>
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          aria-label="档案工作目录"
          placeholder="例如 ~/Dropbox/ros-setup 或 ~/Library/CloudStorage/Dropbox/ros-setup"
          className="min-w-64 flex-1 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
        />
        <button
          type="button"
          disabled={busy || nativePicking}
          onClick={() => void browse()}
          className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs text-slate-200 hover:bg-slate-700 disabled:opacity-50"
          title="打开系统原生文件夹选择框（不可用时自动切换为网页内目录浏览）"
        >
          <FolderSearch className="h-3.5 w-3.5 text-sky-400" />
          {nativePicking ? '等待选择...' : '浏览...'}
        </button>
        <button
          type="button"
          disabled={busy || nativePicking}
          onClick={() => setPickingFolder(true)}
          className="rounded-lg border border-slate-700 px-2 py-1.5 text-[11px] text-slate-400 hover:bg-slate-800 hover:text-slate-200 disabled:opacity-50"
          title="改用网页内置目录选择器（支持新建子目录，适合 SSH 端口转发等无桌面会话）"
        >
          网页浏览
        </button>
        <button
          type="button"
          disabled={busy || !input.trim()}
          onClick={() => void apply(input, migrate)}
          className="rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-50"
        >
          {busy ? '切换中...' : '应用目录'}
        </button>
        {info?.is_custom_work_dir && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void apply('', false)}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs text-slate-200 hover:bg-slate-700 disabled:opacity-50"
          >
            <RotateCcw className="h-3 w-3" />
            恢复默认
          </button>
        )}
        <button
          type="button"
          disabled={busy}
          onClick={onClose}
          className="rounded-lg border border-slate-700 px-2.5 py-1.5 text-xs text-slate-400 hover:bg-slate-800 hover:text-slate-200"
        >
          取消
        </button>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
        <label className="inline-flex cursor-pointer items-center gap-2">
          <input
            type="checkbox"
            checked={migrate}
            onChange={(e) => setMigrate(e.target.checked)}
            className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-950 accent-sky-500"
          />
          若新目录尚无 <code className="text-slate-300">ros-profiles.json</code>，将当前目录档案复制过去（已有则拒绝覆盖）
        </label>
        <span className="text-slate-500">目录设置保存在本机，跨设备可各自指向云盘路径</span>
      </div>

      {pickingFolder && (
        <FolderPickerModal
          initialPath={input.trim() || info?.display_work_dir || '~'}
          onSelect={setInput}
          onClose={() => setPickingFolder(false)}
        />
      )}
    </div>
  );
};
