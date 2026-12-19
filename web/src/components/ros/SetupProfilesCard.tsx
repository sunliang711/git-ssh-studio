import React, { useEffect, useState } from 'react';
import { Bookmark, Save, Trash2 } from 'lucide-react';
import { api } from '../../api/client';
import type { ROSSetupConfig, ROSSetupProfile } from '../../types/api';
import { Select } from '../Select';
import { normalizeSetupConfig } from './setupTypes';

interface SetupProfilesCardProps {
  cfg: ROSSetupConfig;
  onLoadProfile: (cfg: ROSSetupConfig, name: string) => void;
  onSaveToConf: (redactSecrets: boolean) => void;
  onNotify: (tone: 'ok' | 'error', text: string) => void;
}

export const SetupProfilesCard: React.FC<SetupProfilesCardProps> = ({
  cfg,
  onLoadProfile,
  onSaveToConf,
  onNotify,
}) => {
  const [profiles, setProfiles] = useState<ROSSetupProfile[]>([]);
  const [selectedName, setSelectedName] = useState('');
  const [profileName, setProfileName] = useState('');
  const [includeSecrets, setIncludeSecrets] = useState(false);
  const [busy, setBusy] = useState(false);

  const loadList = async () => {
    try {
      const res = await api.listROSProfiles();
      setProfiles(res.profiles || []);
    } catch {
      // Non-blocking on initial render
    }
  };

  useEffect(() => {
    void loadList();
  }, []);

  const handleSave = async () => {
    const name = profileName.trim() || selectedName.trim();
    if (!name) {
      onNotify('error', '请先输入档案名称（例如 shros 或 lab-chr）');
      return;
    }
    setBusy(true);
    try {
      const res = await api.saveROSProfile({
        name,
        include_secrets: includeSecrets,
        setup: cfg,
      });
      setProfiles(res.profiles || []);
      setSelectedName(name);
      setProfileName(name);
      onNotify(
        'ok',
        `已保存档案「${name}」${includeSecrets ? '（含密码/Token）' : '（已脱敏密码/Token）'}`,
      );
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleLoad = (name: string) => {
    setSelectedName(name);
    const hit = profiles.find((p) => p.name === name);
    if (!hit) return;
    setProfileName(hit.name);
    setIncludeSecrets(Boolean(hit.include_secrets));
    onLoadProfile(normalizeSetupConfig(hit.setup), hit.name);
  };

  const handleDelete = async () => {
    if (!selectedName) return;
    setBusy(true);
    try {
      const res = await api.deleteROSProfile(selectedName);
      setProfiles(res.profiles || []);
      onNotify('ok', `已删除档案「${selectedName}」`);
      setSelectedName('');
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs">
          <Bookmark className="h-4 w-4 text-sky-400" />
          <span className="font-medium text-slate-200">配置档案（多台路由器预设）</span>
          <span className="text-[11px] text-slate-500">
            保存在本机 <code className="text-slate-400">~/.local/state/gsctl/ros-profiles.json</code>
          </span>
        </div>

        <button
          type="button"
          onClick={() => onSaveToConf(!includeSecrets)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs text-slate-200 hover:bg-slate-700"
          title="将当前 ros-setup 字段写回默认或已导入的 .conf 文件（保留 portMapping 条目，先预览 Diff）"
        >
          <Save className="h-3.5 w-3.5" />
          写回 .conf（预览 Diff）
        </button>
      </div>

      <div className="grid gap-2 sm:grid-cols-[220px_1fr_auto]">
        <Select
          value={selectedName}
          onChange={handleLoad}
          placeholder={profiles.length > 0 ? '选择已存档案切换...' : '暂无已存档案'}
          disabled={profiles.length === 0}
          options={profiles.map((p) => ({
            value: p.name,
            label: p.name,
            description: `${p.setup.subnet || '未填网段'} · ${p.include_secrets ? '含凭据' : '已脱敏'}`,
          }))}
        />

        <input
          value={profileName}
          onChange={(e) => setProfileName(e.target.value)}
          placeholder="输入档案名以新建或覆盖，例如 shros / office / lab"
          className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
        />

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleSave()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3 py-2 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-50"
          >
            <Save className="h-3.5 w-3.5" />
            保存档案
          </button>
          <button
            type="button"
            disabled={busy || !selectedName}
            onClick={() => void handleDelete()}
            className="inline-flex items-center justify-center rounded-lg border border-slate-700 bg-slate-800 p-2 text-slate-300 hover:bg-rose-500/20 hover:text-rose-300 disabled:opacity-40"
            title="删除当前选中的档案"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <label className="inline-flex cursor-pointer items-center gap-2 text-[11px] text-slate-400">
        <input
          type="checkbox"
          checked={includeSecrets}
          onChange={(e) => setIncludeSecrets(e.target.checked)}
          className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-950 accent-sky-500"
        />
        保存档案 / 写回 .conf 时包含密码与 Token（默认关闭，更安全）
      </label>
    </section>
  );
};
