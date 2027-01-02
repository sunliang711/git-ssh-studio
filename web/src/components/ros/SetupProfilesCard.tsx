import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bookmark,
  Check,
  ChevronDown,
  CopyPlus,
  Eye,
  EyeOff,
  FolderOpen,
  Lock,
  Save,
  Undo2,
} from 'lucide-react';
import { api } from '../../api/client';
import type {
  ROSPortMappingConfig,
  ROSProfilesResponse,
  ROSSetupConfig,
  ROSSetupProfile,
} from '../../types/api';
import { Select } from '../Select';
import { useSessionState } from '../useSessionState';
import { alignPortMappingWithSetup, normalizePortMappingConfig } from './portMappingModel';
import { ProfileDiffList } from './ProfileDiffList';
import { ProfileList, describeProfile } from './ProfileList';
import { ProfileUnlockModal } from './ProfileUnlockModal';
import { ProfileWorkDirEditor, type ProfileWorkDirInfo } from './ProfileWorkDirEditor';
import { SecretWhitespaceHint } from './SecretWhitespaceHint';
import { diffProfileChanges } from './setupProfileDiff';
import { cloneSetupConfig, defaultSetupConfig, normalizeSetupConfig } from './setupTypes';

interface ProfileBaseline {
  name: string;
  password: string;
  config: ROSSetupConfig;
  portMapping?: ROSPortMappingConfig;
}

interface SetupProfilesCardProps {
  cfg: ROSSetupConfig;
  portMapping: ROSPortMappingConfig;
  /** 表单里有用户改动过、尚未存入任何档案的内容。 */
  cfgEdited: boolean;
  pmEdited: boolean;
  onLoadProfile: (cfg: ROSSetupConfig, portMapping: ROSPortMappingConfig, name: string) => void;
  onProfileSaved?: () => void;
  onProfileCleared?: () => void;
  onNotify: (tone: 'ok' | 'error', text: string) => void;
}

const DEFAULT_PROFILES_FILE = '~/.local/state/opsctl/ros-profiles.json';

const secondaryBtnCls =
  'inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs text-slate-200 hover:bg-slate-700 disabled:opacity-40';

export const SetupProfilesCard: React.FC<SetupProfilesCardProps> = ({
  cfg,
  portMapping,
  cfgEdited,
  pmEdited,
  onLoadProfile,
  onProfileSaved,
  onProfileCleared,
  onNotify,
}) => {
  const [profiles, setProfiles] = useState<ROSSetupProfile[]>([]);
  const [selectedName, setSelectedName] = useSessionState('ros.profile.selected', '');
  const [profileName, setProfileName] = useSessionState('ros.profile.name', '');
  const [savePassword, setSavePassword] = useSessionState('ros.profile.password', '');
  const [baseline, setBaseline] = useSessionState<ProfileBaseline | null>('ros.profile.baseline', null);
  // Passwords of profiles unlocked in this session, by name. Kept in memory only.
  const [knownPasswords, setKnownPasswords] = useSessionState<Record<string, string>>(
    'ros.profile.knownPasswords',
    {},
  );
  const [showSavePassword, setShowSavePassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [panelOpen, setPanelOpen] = useState(false);
  const [diffOpen, setDiffOpen] = useState(false);
  const [editingWorkDir, setEditingWorkDir] = useState(false);
  const [workDirInfo, setWorkDirInfo] = useState<ProfileWorkDirInfo | null>(null);
  const [pendingUnlock, setPendingUnlock] = useState<ROSSetupProfile | null>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);

  const clearSelection = () => {
    setSelectedName('');
    setSavePassword('');
    setBaseline(null);
    onProfileCleared?.();
  };

  const rememberPassword = (name: string, password: string) =>
    setKnownPasswords(({ [name]: _previous, ...rest }) => (password ? { ...rest, [name]: password } : rest));

  const applyProfilesResponse = (res: ROSProfilesResponse, currentName = selectedName) => {
    const { profiles: list, ...info } = res;
    const nextProfiles = list || [];
    setProfiles(nextProfiles);
    setWorkDirInfo(info);
    if (currentName && !nextProfiles.some((p) => p.name === currentName)) clearSelection();
  };

  const markLoaded = (
    name: string,
    loadedCfg: ROSSetupConfig,
    loadedPM: ROSPortMappingConfig,
    password: string,
  ) => {
    setSelectedName(name);
    setProfileName(name);
    // Keep the password in memory so re-saving this profile stays encrypted by default.
    setSavePassword(password);
    rememberPassword(name, password);
    setBaseline({
      name,
      password,
      config: cloneSetupConfig(loadedCfg),
      portMapping: normalizePortMappingConfig(loadedPM),
    });
    setDiffOpen(false);
  };

  useEffect(() => {
    api
      .listROSProfiles()
      .then(applyProfilesResponse)
      .catch(() => {
        // Non-blocking on initial render
      });
  }, []);

  const hasBaseline = Boolean(baseline && selectedName && baseline.name === selectedName);
  const changes = useMemo(
    () =>
      hasBaseline && baseline
        ? diffProfileChanges(
            baseline.config,
            cfg,
            baseline.portMapping,
            portMapping,
            baseline.password,
            savePassword,
          )
        : [],
    [hasBaseline, baseline, cfg, portMapping, savePassword],
  );
  const isDirty = changes.length > 0;

  const targetName = profileName.trim();
  const targetExisting = targetName ? profiles.find((p) => p.name === targetName) : undefined;
  const isSaveAsNew = Boolean(targetName && !targetExisting);
  const isTargetCurrent = Boolean(hasBaseline && targetName === selectedName);
  const canSave = Boolean(!busy && targetName && (!isTargetCurrent || isDirty));

  const openPanelForNaming = () => {
    setPanelOpen(true);
    window.setTimeout(() => nameInputRef.current?.focus(), 0);
  };

  const handleSave = async (name: string) => {
    if (!name) {
      onNotify('error', '请先输入档案名称（例如 shros 或 lab-chr）');
      openPanelForNaming();
      return;
    }
    const existing = profiles.find((p) => p.name === name);
    if (existing?.encrypted && !savePassword) {
      const ok = window.confirm(
        `档案「${name}」当前为加密完整保存。未填写密码将继续覆盖为「脱敏明文」档案（密码/Token 会被清空），确定覆盖吗？`,
      );
      if (!ok) return;
    } else if (existing && name !== selectedName) {
      if (!window.confirm(`档案「${name}」已存在，确定用当前配置覆盖它吗？`)) return;
    }
    setBusy(true);
    try {
      const res = await api.saveROSProfile({
        name,
        password: savePassword,
        setup: cfg,
        port_mapping: portMapping,
      });
      applyProfilesResponse(res);
      markLoaded(name, cfg, portMapping, savePassword);
      onProfileSaved?.();
      const verb = existing ? '已保存档案' : selectedName ? '已另存为新档案' : '已新建档案';
      onNotify(
        'ok',
        `${verb}「${name}」${savePassword ? '（密码加密完整保存，未脱敏）' : '（已脱敏保存）'}`,
      );
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const unlockAndLoad = async (name: string, password: string) => {
    const { profile } = await api.unlockROSProfile({ name, password });
    const normalized = normalizeSetupConfig(profile.setup ?? defaultSetupConfig);
    const normalizedPM = alignPortMappingWithSetup(
      normalized,
      normalizePortMappingConfig(profile.port_mapping),
    );
    markLoaded(profile.name, normalized, normalizedPM, password);
    onLoadProfile(normalized, normalizedPM, profile.name);
  };

  const handleSelectProfile = async (name: string) => {
    const hit = profiles.find((p) => p.name === name);
    if (!hit) return;
    const unsaved = hasBaseline ? isDirty : cfgEdited || pmEdited;
    if (unsaved) {
      const what = hasBaseline
        ? `「${selectedName}」有 ${changes.length} 项修改还没保存`
        : '当前填写的初始化参数或端口映射还没存入档案';
      if (!window.confirm(`${what}，加载「${name}」会覆盖它们。确定继续吗？`)) return;
    }
    if (hit.encrypted) {
      const known = knownPasswords[name];
      if (!known) {
        setPendingUnlock(hit);
        return;
      }
      setBusy(true);
      try {
        await unlockAndLoad(name, known);
      } catch {
        // The profile was re-encrypted elsewhere: ask for the current password.
        rememberPassword(name, '');
        setPendingUnlock(hit);
      } finally {
        setBusy(false);
      }
      return;
    }
    const normalized = normalizeSetupConfig(hit.setup ?? defaultSetupConfig);
    const normalizedPM = alignPortMappingWithSetup(
      normalized,
      normalizePortMappingConfig(hit.port_mapping),
    );
    markLoaded(hit.name, normalized, normalizedPM, '');
    onLoadProfile(normalized, normalizedPM, hit.name);
  };

  const handleUnlock = async (password: string) => {
    if (!pendingUnlock) return;
    await unlockAndLoad(pendingUnlock.name, password);
    setPendingUnlock(null);
  };

  const handleRename = async (name: string, newName: string, password: string) => {
    setBusy(true);
    try {
      const res = await api.renameROSProfile({ name, new_name: newName, password });
      const isCurrent = name === selectedName;
      applyProfilesResponse(res, isCurrent ? newName : selectedName);
      if (isCurrent) {
        // Only the name changes: unsaved form edits stay pending against the same baseline.
        setSelectedName(newName);
        setBaseline(baseline && { ...baseline, name: newName });
      }
      if (targetName === name) setProfileName(newName);
      rememberPassword(name, '');
      rememberPassword(newName, password);
      onNotify('ok', `已将档案「${name}」重命名为「${newName}」`);
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (name: string) => {
    const keepNote = name === selectedName ? '，当前表单内容会保留' : '';
    if (!window.confirm(`确定删除档案「${name}」吗？删除后无法恢复${keepNote}。`)) return;
    setBusy(true);
    try {
      applyProfilesResponse(await api.deleteROSProfile(name));
      rememberPassword(name, '');
      onNotify('ok', `已删除档案「${name}」`);
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleRevert = () => {
    if (!baseline) return;
    setSavePassword(baseline.password);
    setProfileName(baseline.name);
    onLoadProfile(
      cloneSetupConfig(baseline.config),
      normalizePortMappingConfig(baseline.portMapping),
      `${baseline.name}（已还原）`,
    );
  };

  const saveMode = savePassword ? '加密' : '脱敏';
  const saveButtonLabel =
    isTargetCurrent && !isDirty
      ? '已保存 · 无变更'
      : isSaveAsNew
        ? `${saveMode}${selectedName ? '另存为' : '新建'}`
        : `${saveMode}${targetExisting ? '覆盖保存' : '保存'}`;

  const renderSaveHint = () => {
    if (!targetName && selectedName) {
      return <span className="text-emerald-400">请输入新档案名（原档案「{selectedName}」不会被修改）</span>;
    }
    if (targetExisting?.encrypted && !savePassword) {
      return <span className="text-amber-400">该档案已加密：不填密码会转为脱敏明文保存</span>;
    }
    if (targetExisting && !isTargetCurrent) {
      return <span className="text-amber-400">档案「{targetName}」已存在，保存将覆盖它</span>;
    }
    if (savePassword) {
      return <span className="text-emerald-400">加密保存全部内容，包含密码与 Token（AES-256-GCM）</span>;
    }
    return '不填密码：密码和 Token 会被清除后再保存；填密码：加密保存全部内容';
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="flex items-center gap-1.5 text-xs font-medium text-slate-200">
          <Bookmark className="h-4 w-4 text-sky-400" />
          配置档案
        </span>
        <div className="w-full sm:w-60">
          <Select
            size="sm"
            value={selectedName}
            onChange={(name) => void handleSelectProfile(name)}
            placeholder={profiles.length > 0 ? '选择已存档案...' : '暂无已存档案'}
            disabled={busy || profiles.length === 0}
            options={profiles.map((p) => ({
              value: p.name,
              label: p.encrypted ? `🔒 ${p.name}` : p.name,
              description: describeProfile(p),
            }))}
          />
        </div>

        {hasBaseline && !isDirty && (
          <span className="inline-flex items-center gap-1 text-[11px] text-emerald-400">
            <Check className="h-3.5 w-3.5" />
            已保存
          </span>
        )}
        {isDirty && (
          <button
            type="button"
            aria-expanded={diffOpen}
            onClick={() => setDiffOpen((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-xs text-amber-300 hover:bg-amber-500/20"
          >
            <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
            {changes.length} 项未保存
            <ChevronDown className={`h-3.5 w-3.5 transition-transform ${diffOpen ? 'rotate-180' : ''}`} />
          </button>
        )}

        <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
          {isDirty && (
            <>
              <button
                type="button"
                onClick={handleRevert}
                className={secondaryBtnCls}
                title={`放弃本次编辑，还原到上次加载或保存的「${selectedName}」`}
              >
                <Undo2 className="h-3.5 w-3.5" />
                还原
              </button>
              {/* With the panel open, its own save button decides the target name. */}
              {!panelOpen && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleSave(selectedName)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-50"
                  title={`${saveMode}保存到「${selectedName}」`}
                >
                  {savePassword ? <Lock className="h-3.5 w-3.5" /> : <Save className="h-3.5 w-3.5" />}
                  保存修改
                </button>
              )}
            </>
          )}
          {!hasBaseline && !panelOpen && (
            <button type="button" onClick={openPanelForNaming} className={secondaryBtnCls}>
              <Save className="h-3.5 w-3.5" />
              存为档案
            </button>
          )}
          <button
            type="button"
            aria-expanded={panelOpen}
            onClick={() => setPanelOpen((v) => !v)}
            className={secondaryBtnCls}
          >
            管理档案
            <ChevronDown className={`h-3.5 w-3.5 transition-transform ${panelOpen ? 'rotate-180' : ''}`} />
          </button>
        </div>
      </div>

      {isDirty && diffOpen && <ProfileDiffList changes={changes} />}

      {panelOpen && (
        <div className="space-y-3 rounded-lg border border-slate-800 bg-slate-950/40 p-3">
          {profiles.length > 0 && (
            <ProfileList
              profiles={profiles}
              currentName={hasBaseline ? selectedName : ''}
              knownPasswords={knownPasswords}
              busy={busy}
              onRename={handleRename}
              onDelete={(name) => void handleDelete(name)}
            />
          )}

          <form
            className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]"
            onSubmit={(e) => {
              e.preventDefault();
              if (canSave) void handleSave(targetName);
            }}
          >
            <div className="relative flex items-center">
              <input
                ref={nameInputRef}
                value={profileName}
                onChange={(e) => setProfileName(e.target.value)}
                aria-label="档案名称"
                placeholder={selectedName ? '输入新档案名以另存为...' : '档案名，例如 shros / office / lab'}
                className={`w-full rounded-lg border border-slate-700 bg-slate-950 py-2 pl-3 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none ${
                  isTargetCurrent ? 'pr-20' : 'pr-3'
                }`}
              />
              {isTargetCurrent && (
                <button
                  type="button"
                  onClick={() => {
                    setProfileName('');
                    nameInputRef.current?.focus();
                  }}
                  className="absolute right-1.5 inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] text-slate-200 hover:bg-slate-700"
                  title={`换个名字保存，保留「${selectedName}」不变`}
                >
                  <CopyPlus className="h-3 w-3 text-emerald-400" />
                  另存为
                </button>
              )}
            </div>

            <div className="relative flex items-center">
              <Lock className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-slate-500" />
              <input
                type={showSavePassword ? 'text' : 'password'}
                value={savePassword}
                onChange={(e) => setSavePassword(e.target.value)}
                autoComplete="new-password"
                aria-label="档案加密密码"
                placeholder="加密密码（留空则脱敏保存）"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 py-2 pl-8 pr-8 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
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

            <button
              type="submit"
              disabled={!canSave}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-sky-600 px-3 py-2 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-50"
            >
              {savePassword ? <Lock className="h-3.5 w-3.5" /> : <Save className="h-3.5 w-3.5" />}
              {saveButtonLabel}
            </button>
          </form>

          <p className="text-[11px] text-slate-400">{renderSaveHint()}</p>
          <SecretWhitespaceHint value={savePassword} onTrim={setSavePassword} />

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 pt-3 text-[11px] text-slate-500">
            <span className="min-w-0 break-all" title={workDirInfo?.profiles_file || DEFAULT_PROFILES_FILE}>
              保存在{' '}
              <code className="text-slate-400">
                {workDirInfo?.display_profiles_file || DEFAULT_PROFILES_FILE}
              </code>
              {workDirInfo?.is_custom_work_dir ? '（自定义目录）' : ''}
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                aria-expanded={editingWorkDir}
                onClick={() => setEditingWorkDir((v) => !v)}
                className={secondaryBtnCls}
              >
                <FolderOpen className="h-3.5 w-3.5 text-sky-400" />
                更换目录
              </button>
            </div>
          </div>

          {editingWorkDir && (
            <ProfileWorkDirEditor
              info={workDirInfo}
              onApplied={applyProfilesResponse}
              onClose={() => setEditingWorkDir(false)}
              onNotify={onNotify}
            />
          )}
        </div>
      )}

      {pendingUnlock && (
        <ProfileUnlockModal
          profile={pendingUnlock}
          onUnlock={handleUnlock}
          onClose={() => setPendingUnlock(null)}
        />
      )}
    </div>
  );
};
