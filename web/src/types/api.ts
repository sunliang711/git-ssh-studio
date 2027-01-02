export interface FileChange {
  path: string;
  display_path: string;
  exists_before: boolean;
  diff: string;
  remove?: boolean;
}

export interface EditPreviewResponse {
  dry_run: boolean;
  has_diff: boolean;
  changes: FileChange[];
  backup_id?: string;
  /** 除了列出的文件，还会影响到什么。 */
  note?: string;
}

export interface CheckItem {
  id: string;
  category: 'git' | 'ssh' | 'tunnel';
  status: 'ok' | 'warn' | 'error';
  title: string;
  detail: string;
  suggestion?: string;
  /** 在终端里能解决问题的命令。 */
  command?: string;
}

export interface DoctorResponse {
  report: {
    counts: { ok: number; warn: number; error: number };
    checks: CheckItem[];
  };
  paths: {
    home_dir: string;
    git_config: string;
    git_profile_dir: string;
    git_allowed_signers: string;
    ssh_config: string;
    default_local_ssh_config: string;
    init_local_ssh_config?: string;
    init_shared_ssh_config?: string;
    init_repo_root?: string;
    tunnel_dir: string;
    backup_dir: string;
  };
}

export interface BackupRecord {
  id: string;
  summary: string;
  created_at: string;
  files: {
    path: string;
    display_path: string;
    existed: boolean;
  }[];
}

export interface UserIdentity {
  name: string;
  email: string;
  signing_key: string;
}

export interface GitConfigEntry {
  section: string;
  subsection?: string;
  key: string;
  value: string;
}

export interface GitConfigFileSnapshot {
  path: string;
  display_path: string;
  exists: boolean;
  entries: GitConfigEntry[];
}

export interface GitConfigOp {
  action: 'set' | 'delete' | 'replace_all';
  section: string;
  subsection?: string;
  key: string;
  value?: string;
  values?: string[];
}

export interface GitSigningRequest {
  target_file?: string;
  mode: '1password' | 'local' | 'gpg' | 'disabled';
  signing_key: string;
  ssh_program?: string;
  gpg_program?: string;
  tag_gpg_sign?: boolean;
  allowed_signers_file?: string;
}

/** 设置界面里各个文件的全部改动，保存前再翻译成对档案各层的修改。 */
export interface GitSettingsChanges {
  delete_include_if_rules?: { condition: string; source_file?: string }[];
  include_ifs?: {
    original_condition?: string;
    original_source_file?: string;
    condition: string;
    raw_path: string;
    source_file?: string;
  }[];
  configs: { target_file?: string; ops: GitConfigOp[] }[];
  signing: GitSigningRequest[];
  allowed_signers?: {
    file_path?: string;
    entries: { principal: string; key_type: string; public_key: string; comment?: string }[];
  };
}

export interface GitIncludeRule {
  raw_path: string;
  path: string;
  exists: boolean;
  after_main?: boolean;
  config: GitConfigFileSnapshot;
}

export interface GitIncludeIfRule {
  condition: string;
  raw_path: string;
  path: string;
  source_file?: string;
  exists: boolean;
  identity: UserIdentity;
  config: GitConfigFileSnapshot;
}

export interface GitOverview {
  global_user: UserIdentity;
  core_settings: {
    editor: string;
    pull_rebase: string;
    push_default: string;
    excludes_file: string;
  };
  signing: {
    mode: '1password' | 'local' | 'gpg' | 'disabled' | 'custom';
    commit_gpg_sign: boolean;
    tag_gpg_sign: boolean;
    gpg_format: string;
    ssh_program: string;
    gpg_program?: string;
    signing_key: string;
    allowed_signers_file: string;
    one_password_bin_ready: boolean;
    one_password_sock_ready: boolean;
    local_key_ready: boolean;
    commented_one_pass_key?: string;
  };
  global_config: GitConfigFileSnapshot;
  include_rules: GitIncludeRule[];
  include_if_rules: GitIncludeIfRule[];
  allowed_signers: {
    principal: string;
    key_type: string;
    public_key: string;
    comment?: string;
  }[];
  credential_helpers: {
    origin: string;
    scope: string;
    helper: string;
  }[];
  local_pub_keys: {
    source: string;
    value: string;
    comment?: string;
    file_path?: string;
    public_key_line?: string;
  }[];
  one_password_keys: {
    source: string;
    value: string;
    comment?: string;
    public_key_line?: string;
  }[];
}

export interface GitSimulateResult {
  input: string;
  mode: string;
  remote_url?: string;
  effective: UserIdentity;
  commit_sign: boolean;
  ssh_program: string;
  sources: Record<string, string>;
  /** 普通目录（不是仓库）时为 false，此时按目录或远程地址区分的身份不会生效。 */
  in_repo: boolean;
}

export interface SSHIncludeEntry {
  raw_path: string;
  path: string;
  exists: boolean;
  layer: 'local' | 'shared';
  tracked: boolean;
  repo_root?: string;
  label: string;
  order: number;
}

export interface HostOption {
  key: string;
  value: string;
}

export interface HostEntry {
  kind: 'host' | 'match';
  header: string;
  aliases: string[];
  primary_alias: string;
  file: string;
  display_file: string;
  layer: 'local' | 'shared';
  tracked: boolean;
  group?: string;
  host_name?: string;
  user?: string;
  port?: string;
  forward_agent?: string;
  identity_file?: string;
  identity_agent?: string;
  proxy_jump?: string;
  options: HostOption[];
  overridden_by?: string;
  /** 在所在文件里是第几段，用来区分同名主机。 */
  index: number;
  read_only: boolean;
  /** 写在主机上方的注释。 */
  note?: string;
}

export interface SSHHostPayload {
  original_alias?: string;
  original_file?: string;
  original_index?: number;
  target_file: string;
  aliases: string[];
  group?: string;
  options: HostOption[];
}

export interface SSHOverview {
  wrapper_path: string;
  default_local_file: string;
  includes: SSHIncludeEntry[];
  hosts: HostEntry[];
  orphan_files: {
    path: string;
    display_path: string;
    kind: 'legacy_local' | 'orbstack';
    summary: string;
    preview: string;
  }[];
  one_password_agent: {
    one_password_sock: string;
    one_password_up: boolean;
    active_in_config: boolean;
    ssh_auth_sock?: string;
  };
  public_keys: string[];
}

export interface SSHResolveResult {
  alias: string;
  hostname: string;
  user: string;
  port: string;
  identity_file: string[];
  identity_agent: string;
  forward_agent: string;
  proxy_jump: string;
  server_alive_interval: string;
  effective: Record<string, string>;
}

export interface SSHProbeResult {
  alias: string;
  resolved_to: string;
  tcp_reachable: boolean;
  tcp_millis: number;
  ssh_auth_ok: boolean;
  unsupported?: boolean;
  remote_os?: string;
  known_host_ok: boolean;
  known_host_conflict: boolean;
  known_host_target?: string;
  known_host_file?: string;
  known_host_line?: number;
  offending_key_type?: string;
  remote_fingerprint?: string;
  message: string;
}

export interface KnownHostConflict {
  target: string;
  host: string;
  port: string;
  aliases: string[];
  known_host_file: string;
  display_file: string;
  line?: number;
  key_type?: string;
  remote_fingerprint?: string;
  detail: string;
}

export interface KnownHostScanResult {
  scanned_hosts: number;
  checked_targets: number;
  unreachable: number;
  skipped: number;
  unreachable_aliases?: string[];
  conflicts: KnownHostConflict[];
  duration_ms: number;
}

export interface HostKeyInspectResult {
  alias: string;
  target: string;
  host: string;
  port: string;
  known_host_file: string;
  display_file: string;
  key_type: string;
  bits?: number;
  fingerprint: string;
  public_key: string;
  has_existing: boolean;
  existing_match: boolean;
  existing_line?: number;
  existing_key_type?: string;
  existing_fingerprint?: string;
}

export interface TrustKnownHostResult {
  alias: string;
  target: string;
  known_host_file: string;
  display_file: string;
  fingerprint: string;
  replaced: boolean;
}

export interface TunnelInfo {
  name: string;
  /** stopped 是用户自己停的，stale 是断开了。 */
  status: 'running' | 'stopped' | 'stale' | 'preview';
  mode: 'local' | 'remote';
  ssh_dest: string;
  ssh_port?: string;
  listen: string;
  target: string;
  flow: string;
  log_file: string;
  log_exists: boolean;
  identity_file?: string;
  jump_host?: string;
  strict_host_key_checking?: string;
  server_alive_interval?: string;
  server_alive_count_max?: string;
  verbose: boolean;
  started_at?: string;
  command_preview: string;
}

export interface TunnelPayload {
  original_name?: string;
  name: string;
  mode: 'local' | 'remote';
  ssh_dest: string;
  ssh_port?: string;
  listen: string;
  target: string;
  identity_file?: string;
  jump_host?: string;
  strict_host_key_checking?: string;
  server_alive_interval?: number;
  server_alive_count_max?: number;
  verbose?: boolean;
  dry_run: boolean;
}

export interface ROSPortMapping {
  protocol: string;
  dst_port: string;
  to_addresses: string;
  to_ports: string;
  comment: string;
  src_address: string;
}

export interface ROSPortMappingConfig {
  gateway: string;
  subnet: string;
  bridge: string;
  wan: string;
  dyn_wan_tag: string;
  hairpin_tag: string;
  address_list: string;
  mappings: ROSPortMapping[];
}

export type ROSWanMode = 'pppoe' | 'dhcp';

export type ROSSetupModule =
  | 'lan_dhcp'
  | 'wan'
  | 'time_ntp'
  | 'admin'
  | 'services'
  | 'ssh'
  | 'firewall'
  | 'fasttrack'
  | 'ipv6'
  | 'upnp'
  | 'logging'
  | 'conntrack'
  | 'email'
  | 'backup'
  | 'cf_ddns'
  | 'lan_routes';

export interface ROSExtraServiceConfig {
  name: 'telnet' | 'ftp' | 'api' | 'api-ssl' | 'reverse-proxy';
  enabled: boolean;
  port?: string;
  lan_only?: boolean;
}

export interface ROSLanRouteConfig {
  dst_address: string;
  gateway: string;
  comment?: string;
  option_121?: boolean;
  raw_notrack?: boolean;
  static_route?: boolean;
}

export interface ROSStaticRouteConfig {
  dst_address: string;
  gateway: string;
  routing_table?: string;
  distance?: number;
  check_gateway?: string;
  comment?: string;
}

export interface ROSSetupConfig {
  target_ros_version?: string;
  startup_delay_sec?: number;
  self_delete_script?: boolean;
  script_filename?: string;

  subnet: string;
  router_ip?: string;
  dhcp_gateway?: string;
  dhcp_dns?: string;
  dns_server: string;
  dns_cache_size?: string;
  br_name: string;
  pool_name: string;
  dhcp_pool_start?: string;
  dhcp_pool_end?: string;
  lease_time?: string;
  wan_port?: number;
  wan_eth_name?: string;

  enable_time_ntp?: boolean;
  time_zone?: string;
  enable_ntp?: boolean;
  ntp_servers?: string;

  wan_mode?: ROSWanMode;
  pppoe_user: string;
  pppoe_password: string;
  pppoe_name: string;
  enable_modem_access?: boolean;
  modem_interface_ip?: string;

  admin_user: string;
  admin_user_password: string;
  disable_default_admin?: boolean;

  enable_services?: boolean;
  ssh_port: string;
  www_port: string;
  winbox_port: string;
  ssh_lan_only?: boolean;
  www_lan_only?: boolean;
  winbox_lan_only?: boolean;
  disable_legacy_svcs?: boolean;
  mac_server_lan_only?: boolean;
  neighbor_discovery_lan_only?: boolean;
  enable_mgmt_brute_force_guard?: boolean;
  mgmt_guard_max_attempts?: number;
  mgmt_guard_window?: string;
  mgmt_guard_ban_duration?: string;
  mgmt_whitelist?: string;
  enable_mgmt_mode_switch?: boolean;
  mgmt_default_mode?: 'whitelist' | 'bruteforce' | 'hybrid' | string;
  extra_services?: ROSExtraServiceConfig[];

  enable_ssh_config?: boolean;
  ssh_strong_crypto?: boolean;
  ssh_public_key?: string;
  ssh_key_comment?: string;
  ssh_host_key_type?: string;
  ssh_known_hosts_validation?: boolean;

  enable_firewall?: boolean;
  enable_ddns?: boolean;
  enable_upnp_drop?: boolean;

  enable_upnp?: boolean;
  upnp_allow_disable_ext?: boolean;
  upnp_whitelist?: string;

  enable_log_filter?: boolean;
  log_filter_topics?: string;
  enable_conntrack_tuning?: boolean;
  conntrack_udp_timeout?: string;

  enable_fasttrack?: boolean;

  enable_ipv6?: boolean;
  ipv6_pool_name?: string;
  ipv6_prefix_length?: number;
  ipv6_interface?: string;
  ipv6_nd_mtu?: number;
  ipv6_nd_advertise_dns?: boolean;
  ipv6_enable_firewall?: boolean;
  ipv6_drop_non_lan?: boolean;

  enable_email?: boolean;
  email_host: string;
  email_port?: string;
  email_tls?: string;
  email_user: string;
  email_from?: string;
  email_password: string;

  enable_backup?: boolean;
  backup_email_to?: string;
  backup_prefix?: string;
  backup_interval?: string;
  backup_encrypt?: boolean;
  backup_password?: string;
  backup_include_rsc?: boolean;

  enable_cf_ddns?: boolean;
  cf_ddns_zone_id?: string;
  cf_ddns_token?: string;
  cf_ddns_domain?: string;
  cf_ddns_record_v4?: boolean;
  cf_ddns_record_v6?: boolean;
  cf_ddns_email_to?: string;
  cf_ddns_title?: string;
  cf_ddns_ttl?: number;
  cf_ddns_proxied?: boolean;
  cf_ddns_v4_interface?: string;
  cf_ddns_v6_interface?: string;
  cf_ddns_v4_cache_list?: string;
  cf_ddns_v6_cache_list?: string;
  cf_ddns_sync_pub_ip?: boolean;
  cf_ddns_v4_pub_list?: string;
  cf_ddns_fast_interval?: string;
  cf_ddns_sync_interval?: string;
  cf_ddns_ppp_on_up?: boolean;

  enable_lan_routes?: boolean;
  lan_route_option_name?: string;
  lan_routes?: ROSLanRouteConfig[];
  static_routes?: ROSStaticRouteConfig[];
}

export interface ROSSetupSnippetOptions {
  module: ROSSetupModule;
  place_before_zero?: boolean;
  include_ipv6_ft?: boolean;
  include_bridge?: boolean;
}

export interface ROSSetupSnippetResult {
  module: ROSSetupModule;
  title: string;
  script: string;
  warnings?: string[];
  network?: ROSNetworkCalc;
}

export interface ROSNetworkCalc {
  subnet: string;
  host_min: string;
  host_max: string;
  netmask_prefix: number;
  admin_ip: string;
  gateway: string;
  dhcp_network: string;
  dhcp_range: string;
}

export interface ROSPortMappingResult {
  rule_count: number;
  script: string;
}

export interface ROSSetupResult {
  script_filename?: string;
  network: ROSNetworkCalc;
  script: string;
  port_mapping_count?: number;
  warnings?: string[];
}

export interface ROSSetupProfile {
  name: string;
  updated_at: string;
  include_secrets: boolean;
  encrypted?: boolean;
  subnet_hint?: string;
  port_mapping_count?: number;
  setup?: ROSSetupConfig;
  port_mapping?: ROSPortMappingConfig;
}

export interface ROSProfilesResponse {
  profiles: ROSSetupProfile[];
  display_profiles_file: string;
}

export interface FSDirEntry {
  name: string;
  path: string;
  display_path: string;
  has_profiles_file?: boolean;
}

export interface FSDirShortcut {
  label: string;
  path: string;
  display_path: string;
}

export interface FSDirBrowseResult {
  current_dir: string;
  display_dir: string;
  parent_dir?: string;
  has_profiles_file: boolean;
  shortcuts: FSDirShortcut[];
  entries: FSDirEntry[];
  files?: FSDirEntry[];
}

export interface FSPickDirResult {
  supported: boolean;
  canceled?: boolean;
  path?: string;
  display_path?: string;
  fallback_reason?: string;
}

export interface ROSDropURL {
  interface: string;
  ip: string;
  url: string;
  fetch_cmd: string;
}

export interface ROSOneTimeDropStatus {
  active: boolean;
  status: 'idle' | 'active' | 'fetched' | 'expired' | 'revoked';
  filename?: string;
  port?: number;
  token_preview?: string;
  expires_at?: string;
  fetched_at?: string;
  urls?: ROSDropURL[];
  reset_cmd?: string;
}

export interface ROSSSHPushResult {
  ok: boolean;
  alias: string;
  backup_name?: string;
  parsed_ok: boolean;
  executed: boolean;
  output: string;
  error?: string;
}

/** Git 档案里随设置一起带走的文本文件。 */
export interface GitProfileFile {
  name: string;
  content: string;
  used_by: string[];
  /** 只有 .gitconfig 附属文件有。 */
  entries?: GitConfigEntry[];
  /** 只有 allowed_signers 附属文件有。 */
  signers?: GitOverview['allowed_signers'];
}

/** 一层 Git 设置：machine 为空是公共层，否则是某台机器自己的。 */
export interface GitProfileLayer {
  machine: string;
  display_path: string;
  content: string;
  revision: string;
  entries: GitConfigEntry[];
  files: GitProfileFile[];
  /** 机器层对应哪台电脑；还没选时没有。每台电脑各记各的，不随档案同步。 */
  target?: GitProfileTarget;
  problem?: string;
}

export interface GitProfileTarget {
  /** SSH 别名，空字符串表示本机。 */
  alias: string;
  status: 'never' | 'current' | 'outdated' | 'unlinked';
}

export interface GitProfileState {
  display_work_dir: string;
  is_custom_work_dir: boolean;
  common: GitProfileLayer;
  machines: GitProfileLayer[];
  suggested_name: string;
  sync_conflicts: string[];
  local: { installed: boolean; machine: string; up_to_date: boolean; linked: boolean };
}

/** 一次保存公共层、一台机器和它们的附属文件。 */
export interface GitProfileSettingsPayload {
  layers: { machine: string; revision: string; ops: GitConfigOp[]; signing?: GitSigningRequest }[];
  files: {
    name: string;
    ops?: GitConfigOp[];
    signing?: GitSigningRequest;
    signers?: GitOverview['allowed_signers'];
  }[];
  dry_run: boolean;
}

export type GitProfileChoice = 'common' | 'machine' | 'skip';

export interface GitProfileImportItem {
  id: string;
  section: string;
  subsection?: string;
  key: string;
  values: string[];
  files: string[];
  suggested: GitProfileChoice;
  reason?: string;
  blocked?: string;
}

export interface GitProfileImportPreview {
  items: GitProfileImportItem[];
  warnings: string[];
}

export interface GitProfileOverlap {
  id: string;
  kind: 'same' | 'different' | 'stack' | 'identity';
  target_values: string[];
  profile_values: string[] | null;
  masks_identity?: boolean;
}

export interface GitProfileApplyPayload {
  machine: string;
  remove_keys: string[];
  plan_id?: string;
  dry_run: boolean;
}

export interface GitProfileApplyResult extends EditPreviewResponse {
  plan_id: string;
  overlaps: GitProfileOverlap[];
  warnings: string[];
  os: string;
  git_version: string;
}

export interface GitProfileExport {
  filename: string;
  config: string;
  files: { name: string; content: string }[];
  /** zip 内容的 base64。 */
  zip: string;
}
