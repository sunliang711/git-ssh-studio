/** 说明书里的值类型，决定显示方式和输入框。 */
export type ValueType = 'text' | 'int' | 'bool' | 'select' | 'size' | 'bytes' | 'duration' | 'ip' | 'path';
export type Risk = 'read' | 'change' | 'danger';

export interface ToolField {
  key: string;
  label: string;
  type: ValueType;
  compare: boolean;
  /** 只有管理员权限才能读到。 */
  root: boolean;
}

export interface ToolTable {
  key: string;
  label: string;
  columns: ToolField[];
  /** 用来识别一行的列。 */
  id: string[];
  root: boolean;
}

export interface ToolParam {
  name: string;
  label: string;
  type: ValueType;
  help?: string;
  options?: { value: string; label: string }[];
  required: boolean;
  current?: string;
  default?: string;
  secret?: boolean;
}

export interface ToolAction {
  id: string;
  title: string;
  risk: Risk;
  warning?: string;
  root: boolean;
  /** 针对哪张表的一行。 */
  row?: string;
  params: ToolParam[];
}

export interface Tool {
  id: string;
  title: string;
  category: string;
  status: { fields: ToolField[]; tables: ToolTable[] };
  actions: ToolAction[];
}

export interface ToolCatalog {
  tools: Tool[];
}

export interface Issue {
  level: 'warn' | 'block' | string;
  message: string;
}

export interface Offer {
  id: string;
  reason?: string;
}

export interface ToolStatus {
  values: Record<string, string>;
  tables: Record<string, { rows: string[][]; truncated: boolean }>;
  missing: string[];
  error?: string;
  alerts: Issue[];
  actions: Offer[];
  /** 按表的 key，每行一组动作。 */
  row_actions: Record<string, Offer[][]>;
}

export interface HostInfo {
  user?: string;
  os?: string;
  system?: string;
  kernel?: string;
  arch?: string;
  cpus?: number;
  memory_total?: number;
  memory_available?: number;
  disk_total?: number;
  disk_free?: number;
  uptime_seconds?: number;
  container?: boolean;
  ssh_client_ip?: string;
  machine_id?: string;
}

export interface HostStatus {
  alias: string;
  host_name?: string;
  group?: string;
  hidden: boolean;
  privilege?: 'root' | 'sudo' | 'password' | 'none';
  /** 这次的状态是否以管理员权限读取。 */
  elevated: boolean;
  sudo_error?: string;
  probed_at?: string;
  failure?: {
    kind: 'host_key_unknown' | 'host_key_changed' | 'auth' | 'unreachable' | 'unsupported';
    message: string;
    at: string;
  };
  host?: HostInfo;
  tools: Record<string, ToolStatus>;
}

export interface LabeledValue {
  label: string;
  type: ValueType;
  value: string;
}

export interface ValueChange {
  label: string;
  type: ValueType;
  before: string;
  after: string;
}

export interface PlanRequest {
  host: string;
  tool: string;
  action: string;
  params: Record<string, string>;
  row: Record<string, string>;
  sudo_password: string;
}

export interface Plan {
  /** 为空表示不能执行，原因在 issues 或 preview 里。 */
  id?: string;
  expires_at: string;
  host: string;
  risk: Risk;
  warning?: string;
  issues: Issue[];
  input: LabeledValue[];
  changes: ValueChange[];
  commands: string[];
  files: { name: string; sha256: string }[];
  preview?: { output: string; exit_code: number };
  needs_password: boolean;
}

export type JobState =
  | 'preparing'
  | 'running'
  | 'verifying'
  | 'succeeded'
  | 'unverified'
  | 'failed'
  | 'interrupted';

export interface Job {
  id: string;
  host: string;
  tool: string;
  tool_title: string;
  action: string;
  action_title: string;
  risk: Risk;
  state: JobState;
  error?: string;
  notice?: string;
  input: LabeledValue[];
  commands: string[];
  files: { name: string; sha256: string }[];
  created_at: string;
  finished_at?: string;
  timeout_seconds: number;
  exit_code?: number;
  changes: ValueChange[];
  checks: { label: string; want: string; got: string; passed: boolean }[];
  log_size: number;
  log_truncated: boolean;
}

export interface JobLogPart {
  text: string;
  next: number;
  more: boolean;
}

export interface RemoteSettings {
  configured_work_dir?: string;
  display_work_dir: string;
  default_work_dir: string;
  is_custom_work_dir: boolean;
  hidden_hosts: string[];
}

/** 只改写明的设置，其余保留。 */
export interface SettingsChange {
  work_dir?: string;
  copy_profiles?: boolean;
  hidden_hosts?: string[];
}
