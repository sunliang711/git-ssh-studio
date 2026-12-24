import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Bookmark,
  Check,
  ChevronDown,
  ChevronUp,
  CopyPlus,
  Eye,
  EyeOff,
  FileDiff,
  FolderOpen,
  FolderSearch,
  Lock,
  RotateCcw,
  Save,
  Trash2,
  Unlock,
  Undo2,
  X,
} from 'lucide-react';
import { api } from '../../api/client';
import type { ROSProfilesResponse, ROSSetupConfig, ROSSetupProfile } from '../../types/api';
import { Modal } from '../Modal';
import { Select } from '../Select';
import { useSessionState } from '../useSessionState';
import { FolderPickerModal } from './FolderPickerModal';
import { SecretWhitespaceHint } from './SecretWhitespaceHint';
import { diffProfileChanges } from './setupProfileDiff';
import {
  cloneSetupConfig,
  defaultSetupConfig,
  normalizeSetupConfig,
} from './setupTypes';

interface ProfileBaseline {
  name: string;
  password: string;
  config: ROSSetupConfig;
}

interface SetupProfilesCardProps {
  cfg: ROSSetupConfig;
  onLoadProfile: (cfg: ROSSetupConfig, name: string) => void;
  onSaveToConf: (redactSecrets: boolean) => void;
  onNotify: (tone: 'ok' | 'error', text: string) => void;
}

function describeProfile(p: ROSSetupProfile): string {
  const subnet = p.subnet_hint || p.setup?.subnet || '未填网段';
  if (p.encrypted) return `${subnet} · 已加密`;
  if (p.include_secrets) return `${subnet} · 含凭据（旧版未加密）`;
  return `${subnet} · 已脱敏`;
}

export const SetupProfilesCard: React.FC<SetupProfilesCardProps> = ({
  cfg,
  onLoadProfile,
  onSaveToConf,
  onNotify,
}) => {
  const [profiles, setProfiles] = useState<ROSSetupProfile[]>([]);
  const [selectedName, setSelectedName] = useSessionState('ros.profile.selected', '');
  const [profileName, setProfileName] = useSessionState('ros.profile.name', '');
  const [savePassword, setSavePassword] = useSessionState('ros.profile.password', '');
  const [showSavePassword, setShowSavePassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const nameInputRef = useRef<HTMLInputElement>(null);

  // Work directory state (persisted locally in ~/.local/state/gsctl/settings.json).
  const [workDirInfo, setWorkDirInfo] = useState<Omit<ROSProfilesResponse, 'profiles'> | null>(null);
  const [editingWorkDir, setEditingWorkDir] = useState(false);
  const [workDirInput, setWorkDirInput] = useState('');
  const [migrateOnSwitch, setMigrateOnSwitch] = useState(false);
  const [workDirBusy, setWorkDirBusy] = useState(false);
  const [nativePicking, setNativePicking] = useState(false);
  const [pickingFolder, setPickingFolder] = useState(false);
  const [baseline, setBaseline] = useSessionState<ProfileBaseline | null>('ros.profile.baseline', null);
  const [diffExpanded, setDiffExpanded] = useState(true);

  // Unlock modal state when selecting an encrypted profile.
  const [pendingUnlock, setPendingUnlock] = useState<ROSSetupProfile | null>(null);
  const [unlockPassword, setUnlockPassword] = useState('');
  const [showUnlockPassword, setShowUnlockPassword] = useState(false);
  const [unlockError, setUnlockError] = useState('');
  const [unlockBusy, setUnlockBusy] = useState(false);

  const applyProfilesResponse = (res: ROSProfilesResponse) => {
    const nextProfiles = res.profiles || [];
    setProfiles(nextProfiles);
    setWorkDirInfo({
      work_dir: res.work_dir,
      configured_work_dir: res.configured_work_dir,
      display_work_dir: res.display_work_dir,
      default_work_dir: res.default_work_dir,
      profiles_file: res.profiles_file,
      display_profiles_file: res.display_profiles_file,
      is_custom_work_dir: res.is_custom_work_dir,
    });
    if (selectedName && !nextProfiles.some((p) => p.name === selectedName)) {
      setSelectedName('');
      setSavePassword('');
      setBaseline(null);
    }
  };

  const setLoadedBaseline = (name: string, loadedCfg: ROSSetupConfig, password: string) => {
    const cloned = cloneSetupConfig(loadedCfg);
    setBaseline({
      name,
      password,
      config: cloned,
    });
    setDiffExpanded(true);
  };

  const loadList = async () => {
    try {
      const res = await api.listROSProfiles();
      applyProfilesResponse(res);
    } catch {
      // Non-blocking on initial render
    }
  };

  useEffect(() => {
    void loadList();
  }, []);

  const handleSave = async () => {
    const name = profileName.trim();
    if (!name) {
      onNotify('error', '请先输入档案名称（例如 shros 或 lab-chr）');
      nameInputRef.current?.focus();
      return;
    }
    const existing = profiles.find((p) => p.name === name);
    if (existing?.encrypted && !savePassword) {
      const ok = window.confirm(
        `档案「${name}」当前为加密完整保存。未填写密码将继续覆盖为「脱敏明文」档案（密码/Token 会被清空），确定覆盖吗？`,
      );
      if (!ok) return;
    } else if (existing && selectedName && name !== selectedName) {
      const ok = window.confirm(`档案「${name}」已存在，确定用当前配置覆盖它吗？`);
      if (!ok) return;
    }
    setBusy(true);
    try {
      const encrypted = savePassword.length > 0;
      const isNew = !existing;
      const res = await api.saveROSProfile({
        name,
        password: encrypted ? savePassword : '',
        setup: cfg,
      });
      applyProfilesResponse(res);
      setSelectedName(name);
      setProfileName(name);
      setLoadedBaseline(name, cfg, encrypted ? savePassword : '');
      const verb = isNew && selectedName ? '已另存为新档案' : isNew ? '已新建档案' : '已覆盖保存档案';
      onNotify(
        'ok',
        `${verb}「${name}」${encrypted ? '（密码加密完整保存，未脱敏）' : '（已脱敏保存）'}`,
      );
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleSelectProfile = (name: string) => {
    const hit = profiles.find((p) => p.name === name);
    if (!hit) return;
    if (hit.encrypted) {
      setPendingUnlock(hit);
      setUnlockPassword('');
      setShowUnlockPassword(false);
      setUnlockError('');
      return;
    }
    const normalized = normalizeSetupConfig(hit.setup ?? defaultSetupConfig);
    setSelectedName(hit.name);
    setProfileName(hit.name);
    setSavePassword('');
    setLoadedBaseline(hit.name, normalized, '');
    onLoadProfile(normalized, hit.name);
  };

  const handleConfirmUnlock = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!pendingUnlock) return;
    if (!unlockPassword) {
      setUnlockError('请输入解密密码');
      return;
    }
    setUnlockBusy(true);
    setUnlockError('');
    try {
      const res = await api.unlockROSProfile({
        name: pendingUnlock.name,
        password: unlockPassword,
      });
      const unlocked = res.profile;
      const normalized = normalizeSetupConfig(unlocked.setup ?? defaultSetupConfig);
      setSelectedName(unlocked.name);
      setProfileName(unlocked.name);
      // Keep the password in memory so re-saving this profile stays encrypted by default.
      setSavePassword(unlockPassword);
      setLoadedBaseline(unlocked.name, normalized, unlockPassword);
      setPendingUnlock(null);
      setUnlockPassword('');
      onLoadProfile(normalized, unlocked.name);
    } catch (err) {
      setUnlockError((err as Error).message);
    } finally {
      setUnlockBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!selectedName) return;
    setBusy(true);
    try {
      const res = await api.deleteROSProfile(selectedName);
      applyProfilesResponse(res);
      onNotify('ok', `已删除档案「${selectedName}」`);
      setSelectedName('');
      setSavePassword('');
      setBaseline(null);
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const openWorkDirEditor = () => {
    setWorkDirInput(workDirInfo?.configured_work_dir || workDirInfo?.display_work_dir || '');
    setMigrateOnSwitch(false);
    setEditingWorkDir((prev) => !prev);
  };

  const handleApplyWorkDir = async (targetDir: string, migrate = false) => {
    setWorkDirBusy(true);
    try {
      const res = await api.setROSProfileWorkDir({
        work_dir: targetDir.trim(),
        migrate_existing: migrate,
      });
      applyProfilesResponse(res);
      setEditingWorkDir(false);
      setMigrateOnSwitch(false);
      onNotify(
        'ok',
        res.is_custom_work_dir
          ? `已切换档案工作目录至 ${res.display_work_dir}（共加载 ${(res.profiles || []).length} 个档案）`
          : `已恢复默认工作目录 ${res.display_work_dir}（共加载 ${(res.profiles || []).length} 个档案）`,
      );
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setWorkDirBusy(false);
    }
  };

  const handleBrowseWorkDir = async () => {
    setNativePicking(true);
    try {
      const res = await api.pickDir(
        workDirInput.trim() || workDirInfo?.display_work_dir || '~',
        '选择 ros-setup 配置档案工作目录',
      );
      if (res.supported) {
        if (!res.canceled && res.display_path) {
          setWorkDirInput(res.display_path);
        }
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

  const targetName = profileName.trim();
  const targetExisting = targetName ? profiles.find((p) => p.name === targetName) : undefined;
  const isSaveAsNew = Boolean(targetName && !targetExisting);
  const isOverwriteOther = Boolean(targetName && targetExisting && selectedName && targetName !== selectedName);

  const hasBaseline = Boolean(baseline && selectedName && baseline.name === selectedName);
  const changes = useMemo(
    () =>
      hasBaseline && baseline
        ? diffProfileChanges(baseline.config, cfg, baseline.password, savePassword)
        : [],
    [hasBaseline, baseline, cfg, savePassword],
  );
  const isDirty = changes.length > 0;
  const isTargetCurrent = Boolean(hasBaseline && targetName === selectedName);
  const canSave = Boolean(!busy && targetName && (!isTargetCurrent || isDirty));

  const handleRevertToBaseline = () => {
    if (!baseline) return;
    setSavePassword(baseline.password);
    setProfileName(baseline.name);
    onLoadProfile(cloneSetupConfig(baseline.config), `${baseline.name}（已还原）`);
  };

  const saveButtonLabel = isTargetCurrent && !isDirty
    ? '已保存 · 无变更'
    : isSaveAsNew
      ? selectedName
        ? savePassword
          ? '加密另存为'
          : '脱敏另存为'
        : savePassword
          ? '加密新建'
          : '脱敏新建'
      : savePassword
        ? '加密覆盖保存'
        : '脱敏覆盖保存';

  return (
    <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <Bookmark className="h-4 w-4 text-sky-400" />
          <span className="font-medium text-slate-200">配置档案（多台路由器预设）</span>
          <span
            className="text-[11px] text-slate-500"
            title={workDirInfo?.profiles_file || '~/.local/state/gsctl/ros-profiles.json'}
          >
            保存在{' '}
            <code className="text-slate-400">
              {workDirInfo?.display_profiles_file || '~/.local/state/gsctl/ros-profiles.json'}
            </code>
          </span>
          {workDirInfo?.is_custom_work_dir && (
            <span className="rounded border border-sky-500/30 bg-sky-500/10 px-1.5 py-0.5 text-[10px] text-sky-300">
              自定义目录
            </span>
          )}
          {hasBaseline && isDirty && (
            <button
              type="button"
              onClick={() => setDiffExpanded((v) => !v)}
              className="inline-flex items-center gap-1 rounded border border-amber-500/40 bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-300 hover:bg-amber-500/25"
              title="展开或收起具体变更条目"
            >
              <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
              「{selectedName}」有 {changes.length} 项未保存修改
              {diffExpanded ? (
                <ChevronUp className="h-3 w-3" />
              ) : (
                <ChevronDown className="h-3 w-3" />
              )}
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {hasBaseline && isDirty && (
            <button
              type="button"
              onClick={handleRevertToBaseline}
              className="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-1 text-xs text-amber-200 hover:bg-amber-500/20"
              title={`放弃本次编辑，还原到上次加载/保存的「${selectedName}」配置`}
            >
              <Undo2 className="h-3.5 w-3.5" />
              还原
            </button>
          )}
          <button
            type="button"
            onClick={openWorkDirEditor}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs text-slate-200 hover:bg-slate-700"
            title="自定义 ros-profiles.json 所在的本地/云盘同步目录（设置保存在本机）"
          >
            <FolderOpen className="h-3.5 w-3.5 text-sky-400" />
            工作目录
          </button>

          <button
            type="button"
            onClick={() => onSaveToConf(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs text-slate-200 hover:bg-slate-700"
            title="将当前 ros-setup 字段写回默认或已导入的明文 .conf 文件（始终脱敏密码/Token，保留 portMapping 条目，先预览 Diff）"
          >
            <Save className="h-3.5 w-3.5" />
            写回 .conf（脱敏，预览 Diff）
          </button>
        </div>
      </div>

      {editingWorkDir && (
        <div className="space-y-2.5 rounded-lg border border-slate-700/80 bg-slate-950/70 p-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-medium text-slate-200">
              设置配置档案工作目录（<code className="text-slate-300">work dir</code>）
            </div>
            <span className="text-[11px] text-slate-500">
              默认：<code className="text-slate-400">{workDirInfo?.default_work_dir || '~/.local/state/gsctl'}</code>
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              value={workDirInput}
              onChange={(e) => setWorkDirInput(e.target.value)}
              placeholder="例如 ~/Dropbox/ros-setup 或 ~/Library/CloudStorage/Dropbox/ros-setup"
              className="min-w-64 flex-1 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
            />
            <button
              type="button"
              disabled={workDirBusy || nativePicking}
              onClick={() => void handleBrowseWorkDir()}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs text-slate-200 hover:bg-slate-700 disabled:opacity-50"
              title="打开系统原生文件夹选择框（不可用时自动切换为网页内目录浏览）"
            >
              <FolderSearch className="h-3.5 w-3.5 text-sky-400" />
              {nativePicking ? '等待选择...' : '浏览...'}
            </button>
            <button
              type="button"
              disabled={workDirBusy || nativePicking}
              onClick={() => setPickingFolder(true)}
              className="rounded-lg border border-slate-700 px-2 py-1.5 text-[11px] text-slate-400 hover:bg-slate-800 hover:text-slate-200 disabled:opacity-50"
              title="改用网页内置目录选择器（支持新建子目录，适合 SSH 端口转发等无桌面会话）"
            >
              网页浏览
            </button>
            <button
              type="button"
              disabled={workDirBusy || !workDirInput.trim()}
              onClick={() => void handleApplyWorkDir(workDirInput, migrateOnSwitch)}
              className="rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-50"
            >
              {workDirBusy ? '切换中...' : '应用目录'}
            </button>
            {workDirInfo?.is_custom_work_dir && (
              <button
                type="button"
                disabled={workDirBusy}
                onClick={() => void handleApplyWorkDir('', false)}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs text-slate-200 hover:bg-slate-700 disabled:opacity-50"
              >
                <RotateCcw className="h-3 w-3" />
                恢复默认
              </button>
            )}
            <button
              type="button"
              disabled={workDirBusy}
              onClick={() => setEditingWorkDir(false)}
              className="rounded-lg border border-slate-700 px-2.5 py-1.5 text-xs text-slate-400 hover:bg-slate-800 hover:text-slate-200"
            >
              取消
            </button>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
            <label className="inline-flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={migrateOnSwitch}
                onChange={(e) => setMigrateOnSwitch(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-950 accent-sky-500"
              />
              若新目录尚无 <code className="text-slate-300">ros-profiles.json</code>，将当前目录档案复制过去（已有则拒绝覆盖）
            </label>
            <span className="text-slate-500">
              目录指针保存在本机 <code className="text-slate-400">settings.json</code>，跨设备可各自指向云盘路径
            </span>
          </div>
        </div>
      )}

      <div className="grid gap-2 sm:grid-cols-[230px_1fr_auto]">
        <Select
          value={selectedName}
          onChange={handleSelectProfile}
          placeholder={profiles.length > 0 ? '选择已存档案切换...' : '暂无已存档案'}
          disabled={profiles.length === 0}
          options={profiles.map((p) => ({
            value: p.name,
            label: p.encrypted ? `🔒 ${p.name}` : p.name,
            description: describeProfile(p),
          }))}
        />

        <div className="relative flex items-center">
          <input
            ref={nameInputRef}
            value={profileName}
            onChange={(e) => setProfileName(e.target.value)}
            placeholder={selectedName ? '输入新档案名以另存为...' : '输入档案名以新建或覆盖，例如 shros / office / lab'}
            className={`w-full rounded-lg border border-slate-700 bg-slate-950 py-2 pl-3 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none ${
              selectedName && targetName === selectedName ? 'pr-20' : 'pr-3'
            }`}
          />
          {selectedName && targetName === selectedName && (
            <button
              type="button"
              onClick={() => {
                setProfileName('');
                nameInputRef.current?.focus();
              }}
              className="absolute right-1.5 inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] text-slate-200 hover:bg-slate-700"
              title={`清空档案名，将当前配置另存为新档案（保留「${selectedName}」）`}
            >
              <CopyPlus className="h-3 w-3 text-emerald-400" />
              另存为
            </button>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={!canSave}
            onClick={() => void handleSave()}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium text-white disabled:cursor-not-allowed disabled:opacity-50 ${
              isTargetCurrent && !isDirty
                ? 'bg-slate-700 text-slate-300'
                : isSaveAsNew
                  ? 'bg-emerald-600 hover:bg-emerald-500'
                  : isTargetCurrent && isDirty
                    ? 'bg-amber-600 hover:bg-amber-500'
                    : 'bg-sky-600 hover:bg-sky-500'
            }`}
          >
            {isTargetCurrent && !isDirty ? (
              <Check className="h-3.5 w-3.5 text-emerald-400" />
            ) : savePassword ? (
              <Lock className="h-3.5 w-3.5" />
            ) : (
              <Save className="h-3.5 w-3.5" />
            )}
            {saveButtonLabel}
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

      <div className="flex flex-wrap items-center gap-2.5 text-[11px]">
        <div className="relative flex w-full max-w-xs items-center">
          <Lock className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-slate-500" />
          <input
            type={showSavePassword ? 'text' : 'password'}
            value={savePassword}
            onChange={(e) => setSavePassword(e.target.value)}
            autoComplete="new-password"
            placeholder="档案加密密码（留空则脱敏保存）"
            className="w-full rounded-lg border border-slate-700 bg-slate-950 py-1.5 pl-8 pr-8 font-mono text-xs text-slate-100 placeholder:font-sans placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
          />
          <button
            type="button"
            onClick={() => setShowSavePassword((v) => !v)}
            className="absolute right-2 text-slate-500 hover:text-slate-300"
            title={showSavePassword ? '隐藏密码' : '显示密码'}
          >
            {showSavePassword ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
          </button>
        </div>

        <span className="text-slate-400">
          {!targetName ? (
            selectedName ? (
              <span className="text-emerald-400">
                请输入新档案名（原档案「{selectedName}」不会被修改）
              </span>
            ) : (
              '未设密码时自动脱敏保存（清除密码/Token）；设密码后加密完整保存'
            )
          ) : isSaveAsNew && selectedName ? (
            <span className="text-emerald-400">
              将另存为新档案「{targetName}」（原档案「{selectedName}」保持不变；
              {savePassword ? 'AES-256-GCM 加密完整保存' : '未设密码将脱敏保存'}）
            </span>
          ) : isOverwriteOther ? (
            <span className="text-amber-400">
              档案「{targetName}」已存在，保存将覆盖该档案
              {!savePassword && targetExisting?.encrypted ? '（留空密码将转为脱敏明文）' : ''}
            </span>
          ) : !savePassword && targetExisting?.encrypted ? (
            <span className="inline-flex items-center gap-1 text-amber-400">
              当前档案已加密：留空覆盖将转为脱敏明文保存
            </span>
          ) : savePassword ? (
            <span className="inline-flex items-center gap-1 text-emerald-400">
              将使用 AES-256-GCM 加密完整保存（含全部密码与 Token，不脱敏）
            </span>
          ) : (
            '未设密码时自动脱敏保存（清除密码/Token）；设密码后加密完整保存'
          )}
        </span>
      </div>

      <SecretWhitespaceHint value={savePassword} onTrim={(v) => setSavePassword(v)} />

      {hasBaseline && isDirty && (
        <div className="rounded-lg border border-amber-500/35 bg-amber-500/5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
            <button
              type="button"
              onClick={() => setDiffExpanded((v) => !v)}
              className="flex flex-wrap items-center gap-2 text-left text-amber-200 hover:text-amber-100"
            >
              <FileDiff className="h-3.5 w-3.5 shrink-0 text-amber-400" />
              <span className="font-medium">
                {isTargetCurrent
                  ? `「${selectedName}」待保存变更（${changes.length} 项）`
                  : `相对原档案「${selectedName}」的变更（${changes.length} 项）`}
              </span>
              {!isTargetCurrent && targetName && (
                <span className="text-[11px] text-emerald-300/90">
                  · 将写入「{targetName}」
                </span>
              )}
              {diffExpanded ? (
                <ChevronUp className="h-3.5 w-3.5 text-amber-300/80" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5 text-amber-300/80" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setDiffExpanded((v) => !v)}
              className="text-[11px] text-amber-300/90 hover:text-amber-200"
            >
              {diffExpanded ? '收起明细' : '查看明细'}
            </button>
          </div>

          {diffExpanded && (
            <div className="max-h-60 divide-y divide-slate-800/80 overflow-y-auto border-t border-amber-500/20 bg-slate-950/60">
              {changes.map((item) => (
                <div
                  key={item.id}
                  className="grid gap-1.5 px-3 py-2 sm:grid-cols-[minmax(180px,auto)_1fr] sm:items-center sm:gap-3"
                >
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="rounded border border-slate-700/80 bg-slate-800/80 px-1.5 py-0.5 text-[10px] text-slate-400">
                      {item.group}
                    </span>
                    <span className="font-medium text-slate-200">{item.label}</span>
                    {item.isSecret && (
                      <Lock className="h-3 w-3 text-slate-500" aria-label="凭据已脱敏展示" />
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px]">
                    <span className="rounded bg-rose-500/10 px-1.5 py-0.5 text-rose-300/90 line-through break-all">
                      {item.before}
                    </span>
                    <ArrowRight className="h-3 w-3 shrink-0 text-slate-500" />
                    <span className="rounded bg-emerald-500/10 px-1.5 py-0.5 text-emerald-300 break-all">
                      {item.after}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {pickingFolder && (
        <FolderPickerModal
          initialPath={workDirInput.trim() || workDirInfo?.display_work_dir || '~'}
          onSelect={(displayPath) => setWorkDirInput(displayPath)}
          onClose={() => setPickingFolder(false)}
        />
      )}

      {pendingUnlock && (
        <Modal
          dismissible={!unlockBusy}
          zIndex="z-50"
          onClose={() => {
            setPendingUnlock(null);
            setUnlockPassword('');
            setUnlockError('');
          }}
        >
          <form
            onSubmit={(e) => void handleConfirmUnlock(e)}
            className="w-full max-w-md space-y-4 rounded-xl border border-slate-700 bg-slate-900 p-5 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-sky-500/15 text-sky-400">
                  <Lock className="h-4 w-4" />
                </span>
                <div>
                  <h3 className="text-sm font-semibold text-slate-100">
                    解锁加密档案「{pendingUnlock.name}」
                  </h3>
                  <p className="text-xs text-slate-400">
                    {pendingUnlock.subnet_hint ? `网段 ${pendingUnlock.subnet_hint} · ` : ''}
                    请输入保存该档案时设置的密码
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={unlockBusy}
                onClick={() => {
                  setPendingUnlock(null);
                  setUnlockPassword('');
                  setUnlockError('');
                }}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-200 disabled:opacity-40"
                aria-label="关闭"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-2">
              <div className="relative flex items-center">
                <input
                  type={showUnlockPassword ? 'text' : 'password'}
                  value={unlockPassword}
                  onChange={(e) => {
                    setUnlockPassword(e.target.value);
                    if (unlockError) setUnlockError('');
                  }}
                  autoFocus
                  autoComplete="current-password"
                  placeholder="输入解密密码"
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 py-2 pl-3 pr-9 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowUnlockPassword((v) => !v)}
                  className="absolute right-2.5 text-slate-500 hover:text-slate-300"
                  title={showUnlockPassword ? '隐藏密码' : '显示密码'}
                >
                  {showUnlockPassword ? (
                    <EyeOff className="h-4 w-4" />
                  ) : (
                    <Eye className="h-4 w-4" />
                  )}
                </button>
              </div>
              {unlockError && (
                <p className="text-xs text-rose-400">{unlockError}</p>
              )}
              <SecretWhitespaceHint value={unlockPassword} onTrim={(v) => setUnlockPassword(v)} />
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={unlockBusy}
                onClick={() => {
                  setPendingUnlock(null);
                  setUnlockPassword('');
                  setUnlockError('');
                }}
                className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-700 disabled:opacity-50"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={unlockBusy}
                className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-50"
              >
                <Unlock className="h-3.5 w-3.5" />
                {unlockBusy ? '解密中...' : '解锁并加载'}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </section>
  );
};
