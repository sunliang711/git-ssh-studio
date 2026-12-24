import type {
  BackupRecord,
  DoctorResponse,
  EditPreviewResponse,
  FSDirBrowseResult,
  FSDirEntry,
  FSPickDirResult,
  GitConfigOp,
  GitOverview,
  GitSimulateResult,
  HostOption,
  ROSOverview,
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
  SSHOverview,
  SSHProbeResult,
  SSHResolveResult,
  KnownHostScanResult,
  TunnelInfo,
} from '../types/api';

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json' },
    ...init,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `请求失败 (${res.status})`);
  }
  return data as T;
}

export const api = {
  getDoctor: () => request<DoctorResponse>('/api/doctor'),
  listBackups: () => request<{ backups: BackupRecord[] | null }>('/api/backups'),
  restoreBackup: (id: string) =>
    request<{ restored: string }>(`/api/backups/${encodeURIComponent(id)}/restore`, { method: 'POST' }),

  getGit: () => request<GitOverview>('/api/git'),
  updateGitConfig: (payload: {
    target_file?: string;
    summary?: string;
    ops: GitConfigOp[];
    dry_run: boolean;
  }) => request<EditPreviewResponse>('/api/git/config', { method: 'POST', body: JSON.stringify(payload) }),
  simulateGit: (input: string) =>
    request<GitSimulateResult>('/api/git/simulate', {
      method: 'POST',
      body: JSON.stringify({ input }),
    }),
  updateGitGlobal: (payload: {
    name: string;
    email: string;
    editor: string;
    pull_rebase: string;
    push_default: string;
    commit_sign: boolean;
    dry_run: boolean;
  }) => request<EditPreviewResponse>('/api/git/global', { method: 'POST', body: JSON.stringify(payload) }),
  switchGitSigning: (payload: {
    target_file?: string;
    mode: string;
    signing_key: string;
    ssh_program?: string;
    gpg_program?: string;
    tag_gpg_sign?: boolean;
    allowed_signers_file?: string;
    sync_allowed_signers: boolean;
    dry_run: boolean;
  }) => request<EditPreviewResponse>('/api/git/signing', { method: 'POST', body: JSON.stringify(payload) }),
  upsertIncludeIf: (payload: {
    original_condition?: string;
    condition: string;
    raw_path: string;
    name?: string;
    email?: string;
    signing_key?: string;
    dry_run: boolean;
  }) => request<EditPreviewResponse>('/api/git/includeif', { method: 'POST', body: JSON.stringify(payload) }),
  deleteIncludeIf: (condition: string, dry_run: boolean) =>
    request<EditPreviewResponse>('/api/git/includeif', {
      method: 'DELETE',
      body: JSON.stringify({ condition, dry_run }),
    }),
  updateAllowedSigners: (payload: {
    file_path?: string;
    entries: { principal: string; key_type: string; public_key: string; comment?: string }[];
    dry_run: boolean;
  }) => request<EditPreviewResponse>('/api/git/allowed-signers', { method: 'POST', body: JSON.stringify(payload) }),
  setCredentialHelpers: (helpers: string[], dry_run: boolean) =>
    request<EditPreviewResponse>('/api/git/credential-helpers', {
      method: 'POST',
      body: JSON.stringify({ helpers, dry_run }),
    }),

  getSSH: () => request<SSHOverview>('/api/ssh'),
  resolveSSH: (alias: string) =>
    request<SSHResolveResult>(`/api/ssh/resolve/${encodeURIComponent(alias)}`),
  probeSSH: (alias: string) =>
    request<SSHProbeResult>(`/api/ssh/probe/${encodeURIComponent(alias)}`, { method: 'POST' }),
  upsertSSHHost: (payload: {
    original_alias?: string;
    original_file?: string;
    target_file: string;
    aliases: string[];
    group?: string;
    options: HostOption[];
    dry_run: boolean;
  }) => request<EditPreviewResponse>('/api/ssh/hosts', { method: 'POST', body: JSON.stringify(payload) }),
  deleteSSHHost: (payload: { file: string; alias: string; dry_run: boolean }) =>
    request<EditPreviewResponse>('/api/ssh/hosts', { method: 'DELETE', body: JSON.stringify(payload) }),
  moveSSHHost: (payload: { from_file: string; to_file: string; alias: string; group?: string; dry_run: boolean }) =>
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

  listTunnels: () => request<{ tunnels: TunnelInfo[] }>('/api/tunnels'),
  startTunnel: (payload: {
    name: string;
    mode: 'local' | 'remote';
    ssh_dest: string;
    ssh_port?: string;
    listen?: string;
    target: string;
    identity_file?: string;
    jump_host?: string;
    strict_host_key_checking?: string;
    server_alive_interval?: number;
    server_alive_count_max?: number;
    verbose?: boolean;
    dry_run: boolean;
  }) => request<TunnelInfo>('/api/tunnels', { method: 'POST', body: JSON.stringify(payload) }),
  reconnectTunnel: (name: string) =>
    request<TunnelInfo>(`/api/tunnels/${encodeURIComponent(name)}/reconnect`, { method: 'POST' }),
  stopTunnel: (name: string) =>
    request<{ stopped: string }>(`/api/tunnels/${encodeURIComponent(name)}/stop`, { method: 'POST' }),
  cleanTunnels: () => request<{ removed: number }>('/api/tunnels/clean', { method: 'POST' }),
  getTunnelLog: (name: string) =>
    request<{ log: string }>(`/api/tunnels/${encodeURIComponent(name)}/log`),

  getROS: (configPath?: string) => {
    const q = configPath ? `?config=${encodeURIComponent(configPath)}` : '';
    return request<ROSOverview>(`/api/ros${q}`);
  },
  generateROSPortMapping: (payload: {
    config_path?: string;
    from_file?: boolean;
    include_header?: boolean;
    port_mapping: ROSPortMappingConfig;
  }) =>
    request<ROSPortMappingResult>('/api/ros/port-mapping', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  generateROSSetup: (payload: {
    config_path?: string;
    use_config?: boolean;
    setup: ROSSetupConfig;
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
  saveROSConfig: (payload: {
    config_path?: string;
    port_mapping: ROSPortMappingConfig;
    raw_content?: string;
    use_raw?: boolean;
    dry_run: boolean;
  }) =>
    request<EditPreviewResponse>('/api/ros/config', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  saveROSSetupConfig: (payload: {
    config_path?: string;
    setup: ROSSetupConfig;
    redact_secrets: boolean;
    dry_run: boolean;
  }) =>
    request<EditPreviewResponse>('/api/ros/setup/config', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  listROSProfiles: () => request<ROSProfilesResponse>('/api/ros/profiles'),
  saveROSProfile: (payload: {
    name: string;
    password?: string;
    setup: ROSSetupConfig;
  }) =>
    request<ROSProfilesResponse>('/api/ros/profiles', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  setROSProfileWorkDir: (payload: { work_dir: string; migrate_existing?: boolean }) =>
    request<ROSProfilesResponse>('/api/ros/profiles/work-dir', {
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
  browseDirs: (path?: string, showHidden = false) => {
    const params = new URLSearchParams();
    if (path) params.set('path', path);
    if (showHidden) params.set('show_hidden', '1');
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
