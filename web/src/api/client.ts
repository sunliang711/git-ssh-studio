import type {
  BackupRecord,
  DoctorResponse,
  EditPreviewResponse,
  FSDirBrowseResult,
  FSDirEntry,
  FSPickDirResult,
  GitOverview,
  GitProfileApplyPayload,
  GitProfileApplyResult,
  GitProfileChoice,
  GitProfileExport,
  GitProfileImportPreview,
  GitProfileSettingsPayload,
  GitProfileState,
  GitSimulateResult,
  HostKeyInspectResult,
  KnownHostScanResult,
  ROSOneTimeDropStatus,
  ROSPortMappingConfig,
  ROSPortMappingResult,
  ROSProfilesResponse,
  ROSSetupConfig,
  ROSSetupProfile,
  ROSSetupResult,
  ROSSetupSnippetOptions,
  ROSSetupSnippetResult,
  ROSSSHPushResult,
  SSHHostPayload,
  SSHOverview,
  SSHProbeResult,
  SSHResolveResult,
  TrustKnownHostResult,
  TunnelInfo,
  TunnelPayload,
} from '../types/api';
import type {
  HostStatus,
  Job,
  JobLogPart,
  Plan,
  PlanRequest,
  RemoteSettings,
  SettingsChange,
  ToolCatalog,
} from '../types/remote';

/** 会话失效时在 window 上触发，detail 是原因。 */
export const SESSION_LOST = 'opsctl:session-lost';

export class SessionLostError extends Error {}

/** 带 code 的拒绝，页面据此决定下一步，例如要求输入密码。 */
export class RefusedError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
  }
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json' },
    ...init,
  });
  const data = await res.json().catch(() => ({}));
  // 加密档案密码错误也是 401，所以要看 code 才能确定是会话失效。
  if (res.status === 401 && data.code === 'session') {
    window.dispatchEvent(new CustomEvent(SESSION_LOST, { detail: data.error }));
    throw new SessionLostError(data.error);
  }
  if (!res.ok && data.code) throw new RefusedError(data.error, data.code);
  if (!res.ok) {
    throw new Error(data.error || `请求失败 (${res.status})`);
  }
  return data as T;
}

const post = <T>(url: string, payload: unknown) =>
  request<T>(url, { method: 'POST', body: JSON.stringify(payload) });

const machineQuery = (machine: string) => `?machine=${encodeURIComponent(machine)}`;

export const sessionApi = {
  check: () => request<unknown>('/api/session'),
  start: (token: string) => post<unknown>('/api/session', { token }),
};

/** Git 档案接口；修改类接口都返回最新的整页状态。 */
export const gitProfileApi = {
  getState: () => request<GitProfileState>('/api/git/profiles'),
  saveLayer: (payload: { machine: string; revision: string; content: string }) =>
    post<GitProfileState>('/api/git/profiles/layer', payload),
  saveFile: (payload: { machine: string; revision: string; name: string; content?: string; remove?: boolean }) =>
    post<GitProfileState>('/api/git/profiles/file', payload),
  saveSettings: (payload: GitProfileSettingsPayload) =>
    post<EditPreviewResponse>('/api/git/profiles/settings', payload),
  createMachine: (payload: { name: string; copy_from?: string; alias?: string }) =>
    post<GitProfileState>('/api/git/profiles/machines', payload),
  /** alias 为空字符串表示本机。 */
  setTarget: (payload: { machine: string; alias: string }) =>
    post<GitProfileState>('/api/git/profiles/target', payload),
  renameMachine: (payload: { name: string; new_name: string }) =>
    post<GitProfileState>('/api/git/profiles/machines/rename', payload),
  deleteMachine: (name: string) =>
    request<GitProfileState>(`/api/git/profiles/machines/${encodeURIComponent(name)}`, { method: 'DELETE' }),
  previewImport: (machine: string) =>
    request<GitProfileImportPreview>(`/api/git/profiles/import${machineQuery(machine)}`),
  importLocal: (payload: { machine: string; choices: Record<string, GitProfileChoice> }) =>
    post<GitProfileState>('/api/git/profiles/import', payload),
  exportProfile: (machine: string) =>
    request<GitProfileExport>(`/api/git/profiles/export${machineQuery(machine)}`),
  apply: (payload: GitProfileApplyPayload) =>
    post<GitProfileApplyResult>('/api/git/profiles/apply', payload),
};

/** 远程主机、工具和任务。 */
export const remoteApi = {
  listHosts: () => request<{ hosts: HostStatus[] }>('/api/hosts'),
  probe: (alias: string, sudo_password = '') =>
    post<HostStatus>(`/api/hosts/${encodeURIComponent(alias)}/probe`, { sudo_password }),
  listTools: () => request<ToolCatalog>('/api/tools'),
  createPlan: (payload: PlanRequest) => post<Plan>('/api/plans', payload),
  startJob: (payload: { plan_id: string; confirm: string; sudo_password: string }) => post<Job>('/api/jobs', payload),
  listJobs: () => request<{ jobs: Job[] }>('/api/jobs'),
  getJob: (id: string) => request<Job>(`/api/jobs/${encodeURIComponent(id)}`),
  getJobLog: (id: string, offset: number) =>
    request<JobLogPart>(`/api/jobs/${encodeURIComponent(id)}/log?offset=${offset}`),
  deleteJob: (id: string) => request<unknown>(`/api/jobs/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  getSettings: () => request<RemoteSettings>('/api/settings'),
  /** 只修改给出的项。 */
  saveSettings: (payload: SettingsChange) =>
    request<RemoteSettings>('/api/settings', { method: 'PUT', body: JSON.stringify(payload) }),
};

export const api = {
  getDoctor: () => request<DoctorResponse>('/api/doctor'),
  listBackups: () => request<{ backups: BackupRecord[] | null }>('/api/backups'),
  restoreBackup: (id: string, dry_run: boolean) =>
    request<EditPreviewResponse>(`/api/backups/${encodeURIComponent(id)}/restore`, {
      method: 'POST',
      body: JSON.stringify({ dry_run }),
    }),

  getGit: () => request<GitOverview>('/api/git'),
  simulateGit: (input: string) =>
    request<GitSimulateResult>('/api/git/simulate', {
      method: 'POST',
      body: JSON.stringify({ input }),
    }),

  getSSH: () => request<SSHOverview>('/api/ssh'),
  resolveSSH: (alias: string) =>
    request<SSHResolveResult>(`/api/ssh/resolve/${encodeURIComponent(alias)}`),
  probeSSH: (alias: string) =>
    request<SSHProbeResult>(`/api/ssh/probe/${encodeURIComponent(alias)}`, { method: 'POST' }),
  upsertSSHHost: (payload: SSHHostPayload & { dry_run: boolean }) => request<EditPreviewResponse>('/api/ssh/hosts', { method: 'POST', body: JSON.stringify(payload) }),
  deleteSSHHost: (payload: { file: string; alias: string; index: number; dry_run: boolean }) =>
    request<EditPreviewResponse>('/api/ssh/hosts', { method: 'DELETE', body: JSON.stringify(payload) }),
  moveSSHHost: (payload: { from_file: string; to_file: string; alias: string; index: number; group?: string; dry_run: boolean }) =>
    request<EditPreviewResponse>('/api/ssh/hosts/move', { method: 'POST', body: JSON.stringify(payload) }),
  enableOrbStack: (target_file: string, dry_run: boolean) =>
    request<EditPreviewResponse>('/api/ssh/enable-orbstack', {
      method: 'POST',
      body: JSON.stringify({ target_file, dry_run }),
    }),
  migrateLegacyLocal: (target_file: string, dry_run: boolean) =>
    request<EditPreviewResponse>('/api/ssh/migrate-legacy-local', {
      method: 'POST',
      body: JSON.stringify({ target_file, dry_run }),
    }),
  scanKnownHostConflicts: () =>
    request<KnownHostScanResult>('/api/ssh/known-hosts/scan', {
      method: 'POST',
    }),
  cleanKnownHost: (host: string, port: string, file?: string) =>
    request<{ output: string }>('/api/ssh/known-hosts/clean', {
      method: 'POST',
      body: JSON.stringify({ host, port, ...(file ? { file } : {}) }),
    }),
  inspectHostKey: (alias: string) =>
    request<HostKeyInspectResult>(`/api/ssh/known-hosts/inspect/${encodeURIComponent(alias)}`, {
      method: 'POST',
    }),
  trustKnownHost: (alias: string, expectedFingerprint: string, replace = false) =>
    request<TrustKnownHostResult>('/api/ssh/known-hosts/trust', {
      method: 'POST',
      body: JSON.stringify({
        alias,
        expected_fingerprint: expectedFingerprint,
        ...(replace ? { replace: true } : {}),
      }),
    }),

  listTunnels: () => request<{ tunnels: TunnelInfo[] }>('/api/tunnels'),
  startTunnel: (payload: TunnelPayload) => request<TunnelInfo>('/api/tunnels', { method: 'POST', body: JSON.stringify(payload) }),
  reconnectTunnel: (name: string) =>
    request<TunnelInfo>(`/api/tunnels/${encodeURIComponent(name)}/reconnect`, { method: 'POST' }),
  stopTunnel: (name: string) =>
    request<{ stopped: string }>(`/api/tunnels/${encodeURIComponent(name)}/stop`, { method: 'POST' }),
  deleteTunnel: (name: string) =>
    request<{ deleted: string }>(`/api/tunnels/${encodeURIComponent(name)}`, { method: 'DELETE' }),
  getTunnelLog: (name: string) =>
    request<{ log: string }>(`/api/tunnels/${encodeURIComponent(name)}/log`),

  generateROSPortMapping: (payload: {
    include_header?: boolean;
    port_mapping: ROSPortMappingConfig;
  }) =>
    request<ROSPortMappingResult>('/api/ros/port-mapping', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  generateROSSetup: (payload: {
    setup: ROSSetupConfig;
    include_port_mapping?: boolean;
    port_mapping?: ROSPortMappingConfig;
  }) =>
    request<ROSSetupResult>('/api/ros/setup', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  generateROSSetupSnippet: (payload: {
    setup: ROSSetupConfig;
    options: ROSSetupSnippetOptions;
  }) =>
    request<ROSSetupSnippetResult>('/api/ros/setup/snippet', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  listROSProfiles: () => request<ROSProfilesResponse>('/api/ros/profiles'),
  saveROSProfile: (payload: {
    name: string;
    password?: string;
    setup: ROSSetupConfig;
    port_mapping?: ROSPortMappingConfig;
  }) =>
    request<ROSProfilesResponse>('/api/ros/profiles', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  unlockROSProfile: (payload: { name: string; password: string }) =>
    request<{ profile: ROSSetupProfile }>('/api/ros/profiles/unlock', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  renameROSProfile: (payload: { name: string; new_name: string; password?: string }) =>
    request<ROSProfilesResponse>('/api/ros/profiles/rename', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  deleteROSProfile: (name: string) =>
    request<ROSProfilesResponse>(
      `/api/ros/profiles/${encodeURIComponent(name)}`,
      { method: 'DELETE' },
    ),
  browseDirs: (path?: string, showHidden = false, includeFiles = false) => {
    const params = new URLSearchParams();
    if (path) params.set('path', path);
    if (showHidden) params.set('show_hidden', '1');
    if (includeFiles) params.set('include_files', '1');
    const qs = params.toString();
    return request<FSDirBrowseResult>(`/api/fs/dirs${qs ? `?${qs}` : ''}`);
  },
  createDir: (parent_dir: string, name: string) =>
    request<FSDirEntry>('/api/fs/mkdir', {
      method: 'POST',
      body: JSON.stringify({ parent_dir, name }),
    }),
  pickDir: (initial_path?: string, prompt?: string) =>
    request<FSPickDirResult>('/api/fs/pick-dir', {
      method: 'POST',
      body: JSON.stringify({ initial_path, prompt }),
    }),
  startROSDrop: (payload: { script: string; filename?: string; ttl_seconds?: number }) =>
    request<ROSOneTimeDropStatus>('/api/ros/setup/drop', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getROSDrop: () => request<ROSOneTimeDropStatus>('/api/ros/setup/drop'),
  revokeROSDrop: () =>
    request<ROSOneTimeDropStatus>('/api/ros/setup/drop', { method: 'DELETE' }),
  pushROSSnippetViaSSH: (payload: {
    alias: string;
    script: string;
    module?: string;
    backup_before_push?: boolean;
    validate_only?: boolean;
  }) =>
    request<ROSSSHPushResult>('/api/ros/setup/push', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
};
