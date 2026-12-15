import type { GitConfigEntry, GitConfigOp } from '../../types/api';

export type GitModuleId =
  | 'identity'
  | 'core'
  | 'workflow'
  | 'diffmerge'
  | 'alias'
  | 'network'
  | 'signing'
  | 'allowed_signers'
  | 'includes'
  | 'url_rewrite'
  | 'credential'
  | 'safe_dir'
  | 'custom';

export type GitModuleTier = 'basic' | 'common' | 'advanced' | 'custom';

export interface GitFieldDef {
  id: string; // lowercase `${section}.${key}`
  section: string;
  key: string; // canonical casing when written
  label: string;
  description: string;
  kind: 'text' | 'select' | 'combo';
  defaultValue: string;
  placeholder?: string;
  options?: { value: string; label: string }[];
  suggestions?: string[];
  dangerHint?: string;
}

export interface GitModuleDef {
  id: GitModuleId;
  title: string;
  subtitle: string;
  tier: GitModuleTier;
  globalOnly?: boolean;
  /** Key-value fields for standard topic modules (also used for network global items). */
  fields?: GitFieldDef[];
  keywords: string[];
}

export interface GitPresetDef {
  id: string;
  title: string;
  description: string;
  badge: string;
  items: {
    label: string;
    section: string;
    subsection?: string;
    key: string;
    value: string;
    action?: 'set' | 'replace_all';
  }[];
}

export const GIT_MODULES: GitModuleDef[] = [
  {
    id: 'identity',
    title: '基础身份',
    subtitle: 'Git 提交记录显示的用户名与邮箱 ([user])',
    tier: 'basic',
    keywords: ['user', 'name', 'email', '身份', '用户名', '姓名', '邮箱'],
    fields: [
      {
        id: 'user.name',
        section: 'user',
        key: 'name',
        label: '用户名',
        description: '提交历史中展示的用户名',
        kind: 'text',
        defaultValue: '',
        placeholder: '例如：sunliang711',
      },
      {
        id: 'user.email',
        section: 'user',
        key: 'email',
        label: '邮箱',
        description: '关联 GitHub/GitLab 账号的提交邮箱',
        kind: 'text',
        defaultValue: '',
        placeholder: '例如：you@example.com',
      },
    ],
  },
  {
    id: 'core',
    title: '日常习惯与兼容',
    subtitle: '默认分支、编辑器、中文路径防乱码、换行符与全局忽略 ([core] / [init])',
    tier: 'common',
    keywords: ['core', 'init', 'editor', 'defaultbranch', 'quotepath', 'autocrlf', 'ignorecase', 'excludesfile', 'hookspath', 'sshcommand', '中文', '乱码', '编辑器', '分支'],
    fields: [
      {
        id: 'init.defaultbranch',
        section: 'init',
        key: 'defaultBranch',
        label: '新仓库默认分支',
        description: '执行 git init 时的默认主分支名',
        kind: 'combo',
        defaultValue: 'main',
        suggestions: ['main', 'master', 'develop'],
        placeholder: 'main',
      },
      {
        id: 'core.editor',
        section: 'core',
        key: 'editor',
        label: '默认编辑器',
        description: '编辑 commit message / rebase todo 时启动的编辑器',
        kind: 'combo',
        defaultValue: 'vim',
        suggestions: ['vim', 'nvim', 'code --wait', 'nano', 'subl -n -w'],
        placeholder: 'vim',
      },
      {
        id: 'core.quotepath',
        section: 'core',
        key: 'quotepath',
        label: '中文路径显示 (quotepath)',
        description: '设为 false 可正常显示中文文件名，不再转义成 \\344\\270\\255',
        kind: 'select',
        defaultValue: 'false',
        options: [
          { value: 'false', label: 'false — 正常显示中文路径（推荐）' },
          { value: 'true', label: 'true — 转义非 ASCII 字符' },
        ],
      },
      {
        id: 'core.autocrlf',
        section: 'core',
        key: 'autocrlf',
        label: '换行符自动转换 (autocrlf)',
        description: '跨 macOS / Linux / Windows 协作时统一行尾换行符',
        kind: 'select',
        defaultValue: 'input',
        options: [
          { value: 'input', label: 'input — 提交转 LF，检出不改（macOS/Linux 推荐）' },
          { value: 'false', label: 'false — 不做任何转换' },
          { value: 'true', label: 'true — 检出 CRLF，提交 LF（Windows）' },
        ],
      },
      {
        id: 'core.ignorecase',
        section: 'core',
        key: 'ignorecase',
        label: '文件名大小写忽略',
        description: '设为 false 避免在 macOS 上仅改文件名大小写时 Git 不识别',
        kind: 'select',
        defaultValue: 'false',
        options: [
          { value: 'false', label: 'false — 区分大小写（推荐）' },
          { value: 'true', label: 'true — 忽略大小写' },
        ],
      },
      {
        id: 'core.excludesfile',
        section: 'core',
        key: 'excludesfile',
        label: '全局 .gitignore 路径',
        description: '对本机所有仓库生效的忽略规则文件（如 .DS_Store）',
        kind: 'combo',
        defaultValue: '~/.gitignore_global',
        suggestions: ['~/.gitignore_global', '~/.config/git/ignore'],
        placeholder: '~/.gitignore_global',
      },
      {
        id: 'core.hookspath',
        section: 'core',
        key: 'hooksPath',
        label: '全局 Hooks 目录',
        description: '覆盖默认的 .git/hooks 目录路径',
        kind: 'text',
        defaultValue: '~/.githooks',
        placeholder: '~/.githooks',
      },
      {
        id: 'core.sshcommand',
        section: 'core',
        key: 'sshCommand',
        label: '自定义 SSH 命令',
        description: '常用于在子配置中指定专用密钥或 SSH 参数',
        kind: 'text',
        defaultValue: 'ssh -o IdentitiesOnly=yes',
        placeholder: 'ssh -i ~/.ssh/id_work -o IdentitiesOnly=yes',
      },
    ],
  },
  {
    id: 'workflow',
    title: '拉取、推送与变基',
    subtitle: '控制 pull、push、fetch、rebase 的默认协作行为',
    tier: 'common',
    keywords: ['pull', 'push', 'fetch', 'rebase', 'branch', 'prune', 'autostash', 'autosetupremote', '拉取', '推送', '变基'],
    fields: [
      {
        id: 'pull.rebase',
        section: 'pull',
        key: 'rebase',
        label: 'git pull 策略 (pull.rebase)',
        description: '拉取远程更新时采用 merge 还是 rebase',
        kind: 'select',
        defaultValue: 'false',
        options: [
          { value: 'false', label: 'false — merge 合并' },
          { value: 'true', label: 'true — rebase 线性变基' },
          { value: 'merges', label: 'merges — rebase 并保留合并提交' },
        ],
      },
      {
        id: 'push.default',
        section: 'push',
        key: 'default',
        label: 'git push 默认行为',
        description: '不带参数执行 git push 时推送哪些分支',
        kind: 'select',
        defaultValue: 'simple',
        options: [
          { value: 'simple', label: 'simple — 推送当前分支到同名上游（默认）' },
          { value: 'current', label: 'current — 推送到远程同名分支' },
          { value: 'upstream', label: 'upstream — 推送到配置的上游分支' },
          { value: 'matching', label: 'matching — 推送所有同名分支' },
        ],
      },
      {
        id: 'push.autosetupremote',
        section: 'push',
        key: 'autoSetupRemote',
        label: '首次 push 自动关联上游',
        description: '新建分支直接 git push 时自动建立 upstream，无需每次 -u',
        kind: 'select',
        defaultValue: 'true',
        options: [
          { value: 'true', label: 'true — 自动关联远程分支（推荐）' },
          { value: 'false', label: 'false — 手动指定 -u' },
        ],
      },
      {
        id: 'fetch.prune',
        section: 'fetch',
        key: 'prune',
        label: '拉取自动清理远端已删分支',
        description: 'git fetch / pull 时自动删除本地残留的已删除远程分支引用',
        kind: 'select',
        defaultValue: 'true',
        options: [
          { value: 'true', label: 'true — 自动清理（推荐）' },
          { value: 'false', label: 'false — 保留旧引用' },
        ],
      },
      {
        id: 'rebase.autostash',
        section: 'rebase',
        key: 'autoStash',
        label: 'Rebase 自动暂存改动',
        description: '工作区有未提交修改时自动 stash，变基结束后自动恢复',
        kind: 'select',
        defaultValue: 'true',
        options: [
          { value: 'true', label: 'true — 自动暂存并恢复（推荐）' },
          { value: 'false', label: 'false — 拒绝在脏工作区变基' },
        ],
      },
      {
        id: 'branch.autosetuprebase',
        section: 'branch',
        key: 'autoSetupRebase',
        label: '新分支默认开启 rebase',
        description: '创建追踪分支时自动设置 branch.<name>.rebase = true',
        kind: 'select',
        defaultValue: 'always',
        options: [
          { value: 'always', label: 'always — 本地与远程追踪分支均启用' },
          { value: 'remote', label: 'remote — 仅远程追踪分支' },
          { value: 'local', label: 'local — 仅本地分支' },
          { value: 'never', label: 'never — 关闭' },
        ],
      },
    ],
  },
  {
    id: 'diffmerge',
    title: 'Diff 与冲突解决',
    subtitle: '优化 diff 可读性、冲突上下文风格与分页器 ([diff] / [merge] / [rerere])',
    tier: 'common',
    keywords: ['diff', 'merge', 'rerere', 'pager', 'delta', 'zdiff3', 'histogram', '冲突', '对比', '分页'],
    fields: [
      {
        id: 'merge.conflictstyle',
        section: 'merge',
        key: 'conflictStyle',
        label: '冲突标记风格',
        description: 'zdiff3 / diff3 会同时显示共同祖先版本，大幅降低解冲突难度',
        kind: 'select',
        defaultValue: 'zdiff3',
        options: [
          { value: 'zdiff3', label: 'zdiff3 — 精简三方上下文（推荐，Git 2.35+）' },
          { value: 'diff3', label: 'diff3 — 完整三方上下文' },
          { value: 'merge', label: 'merge — 仅显示双方差异' },
        ],
      },
      {
        id: 'diff.algorithm',
        section: 'diff',
        key: 'algorithm',
        label: 'Diff 算法',
        description: 'histogram 算法在代码移动与块级修改时输出更易读',
        kind: 'select',
        defaultValue: 'histogram',
        options: [
          { value: 'histogram', label: 'histogram — 更清爽的块级对比（推荐）' },
          { value: 'patience', label: 'patience — 耐心算法' },
          { value: 'minimal', label: 'minimal — 最小化变更行' },
          { value: 'myers', label: 'myers — Git 默认算法' },
        ],
      },
      {
        id: 'core.pager',
        section: 'core',
        key: 'pager',
        label: '分页器 / Diff 美化',
        description: '配合 delta 或 diff-so-fancy 获得语法高亮对比',
        kind: 'combo',
        defaultValue: 'delta',
        suggestions: ['delta', 'diff-so-fancy | less --tabs=4 -RFX', 'less -FRX'],
        placeholder: 'delta',
      },
      {
        id: 'rerere.enabled',
        section: 'rerere',
        key: 'enabled',
        label: '记住历史冲突解法 (rerere)',
        description: '开启后 Git 会记住你解决过的冲突，下次遇到相同冲突自动套用',
        kind: 'select',
        defaultValue: 'true',
        options: [
          { value: 'true', label: 'true — 自动记忆并复用冲突解法' },
          { value: 'false', label: 'false — 关闭' },
        ],
      },
      {
        id: 'merge.tool',
        section: 'merge',
        key: 'tool',
        label: '外部合并工具',
        description: '执行 git mergetool 时调用的可视化工具',
        kind: 'combo',
        defaultValue: 'vscode',
        suggestions: ['vscode', 'vimdiff', 'nvimdiff', 'meld', 'opendiff'],
        placeholder: 'vscode',
      },
    ],
  },
  {
    id: 'alias',
    title: '命令别名 (alias)',
    subtitle: '为高频 Git 命令配置快捷缩写 ([alias])',
    tier: 'common',
    keywords: ['alias', 'st', 'co', 'lg', 'br', '别名', '快捷命令'],
  },
  {
    id: 'network',
    title: '网络与代理',
    subtitle: '支持全局代理、按域名定向代理（如仅代理 GitHub）与传输调优 ([http] / [https])',
    tier: 'common',
    keywords: ['http', 'https', 'proxy', 'ssl', 'postbuffer', '代理', '网络', '证书'],
    fields: [
      {
        id: 'http.proxy',
        section: 'http',
        key: 'proxy',
        label: '全局 HTTP 代理',
        description: '所有 HTTP/HTTPS 仓库默认走的代理地址（支持 http:// 与 socks5://）',
        kind: 'combo',
        defaultValue: 'http://127.0.0.1:7890',
        suggestions: ['http://127.0.0.1:7890', 'socks5://127.0.0.1:7890', 'http://127.0.0.1:7897'],
        placeholder: 'http://127.0.0.1:7890',
      },
      {
        id: 'https.proxy',
        section: 'https',
        key: 'proxy',
        label: '全局 HTTPS 代理',
        description: '仅覆盖 HTTPS 请求的代理地址（通常配 http.proxy 即可同时生效）',
        kind: 'combo',
        defaultValue: 'http://127.0.0.1:7890',
        suggestions: ['http://127.0.0.1:7890', 'socks5://127.0.0.1:7890'],
        placeholder: 'http://127.0.0.1:7890',
      },
      {
        id: 'http.postbuffer',
        section: 'http',
        key: 'postBuffer',
        label: '推送缓冲区大小 (postBuffer)',
        description: '大仓库 HTTPS push 报 RPC failed 时适当调大（单位：字节）',
        kind: 'combo',
        defaultValue: '524288000',
        suggestions: ['524288000', '104857600', '1073741824'],
        placeholder: '524288000 (500MB)',
      },
      {
        id: 'http.sslverify',
        section: 'http',
        key: 'sslVerify',
        label: 'SSL 证书校验',
        description: '仅在受信任的内网自签证书仓库中关闭',
        kind: 'select',
        defaultValue: 'true',
        options: [
          { value: 'true', label: 'true — 开启证书校验（安全默认）' },
          { value: 'false', label: 'false — 跳过证书校验（仅限内网自签）' },
        ],
        dangerHint: '全局关闭 SSL 校验会降低 HTTPS 安全性，更推荐通过下方「按域名代理/配置」仅对内网域名关闭。',
      },
      {
        id: 'http.lowspeedlimit',
        section: 'http',
        key: 'lowSpeedLimit',
        label: '最低速率阈值 (bytes/s)',
        description: '低于该速率持续 lowSpeedTime 秒后中止卡死的传输',
        kind: 'text',
        defaultValue: '1000',
        placeholder: '1000',
      },
      {
        id: 'http.lowspeedtime',
        section: 'http',
        key: 'lowSpeedTime',
        label: '低速超时时间 (秒)',
        description: '配合 lowSpeedLimit 使用的超时秒数',
        kind: 'text',
        defaultValue: '60',
        placeholder: '60',
      },
    ],
  },
  {
    id: 'signing',
    title: '提交与标签签名',
    subtitle: '通用支持 SSH 本地密钥、1Password 生物识别签名、传统 GPG 或暂停签名',
    tier: 'advanced',
    keywords: ['sign', 'signing', 'gpg', 'ssh', '1password', 'gpgsign', 'signingkey', 'tag', '签名'],
  },
  {
    id: 'allowed_signers',
    title: '授权签名者 (allowed_signers)',
    subtitle: '管理本地验证 SSH 签名所需的邮箱与公钥映射文件',
    tier: 'advanced',
    globalOnly: true,
    keywords: ['allowed_signers', 'allowedsigners', 'signer', 'ssh', '验签', '公钥', '授权'],
  },
  {
    id: 'includes',
    title: '条件配置与子文件 (includeIf / include)',
    subtitle: '按目录、远程地址或分支动态加载独立子配置文件，并支持直接点入编辑子文件',
    tier: 'advanced',
    globalOnly: true,
    keywords: ['include', 'includeif', 'gitdir', 'hasconfig', 'onbranch', '分身', '多账号', '条件'],
  },
  {
    id: 'url_rewrite',
    title: 'URL 自动重写 (url.*.insteadOf)',
    subtitle: '自动将 HTTPS 地址改写为 SSH 或多账号 SSH 别名（适合 Go 私有库与 submodule）',
    tier: 'advanced',
    keywords: ['url', 'insteadof', 'pushinsteadof', 'ssh', 'rewrite', '重写', '替换'],
  },
  {
    id: 'credential',
    title: '凭证管理 (credential.helper)',
    subtitle: '管理全局及按域名生效的 HTTPS 凭证助手并查看各层级叠加来源',
    tier: 'advanced',
    keywords: ['credential', 'helper', 'osxkeychain', 'store', 'cache', '凭证', '密码'],
  },
  {
    id: 'safe_dir',
    title: '安全目录 (safe.directory)',
    subtitle: '配置受信任的仓库路径，解决跨用户/容器目录 dubious ownership 报错',
    tier: 'advanced',
    keywords: ['safe', 'directory', 'dubious', 'ownership', '安全目录', '权限'],
  },
  {
    id: 'custom',
    title: '自定义 / 其他配置段',
    subtitle: '自动收纳未归类配置段，并支持添加任意自定义 section / key',
    tier: 'custom',
    keywords: ['custom', 'raw', 'section', 'key', '自定义', '原始', '其他'],
  },
];

export const GIT_PRESETS: GitPresetDef[] = [
  {
    id: 'modern-defaults',
    title: '现代 Git 推荐习惯',
    description: '一键配置默认分支 main、中文路径防乱码、首次 push 自动建上游、自动 prune/autoStash 与 zdiff3 冲突视图',
    badge: '推荐',
    items: [
      { label: '默认分支 main', section: 'init', key: 'defaultBranch', value: 'main' },
      { label: '中文路径防乱码', section: 'core', key: 'quotepath', value: 'false' },
      { label: '首次 push 自动关联上游', section: 'push', key: 'autoSetupRemote', value: 'true' },
      { label: '拉取自动清理已删远程分支', section: 'fetch', key: 'prune', value: 'true' },
      { label: 'Rebase 自动暂存改动', section: 'rebase', key: 'autoStash', value: 'true' },
      { label: 'zdiff3 三方冲突视图', section: 'merge', key: 'conflictStyle', value: 'zdiff3' },
    ],
  },
  {
    id: 'zh-macos',
    title: '中文 & macOS 兼容包',
    description: '解决 macOS 常见的中文八进制转义、换行符差异与文件名大小写敏感问题',
    badge: 'macOS',
    items: [
      { label: '中文路径防乱码', section: 'core', key: 'quotepath', value: 'false' },
      { label: '换行符策略 input', section: 'core', key: 'autocrlf', value: 'input' },
      { label: '区分文件名大小写', section: 'core', key: 'ignorecase', value: 'false' },
    ],
  },
  {
    id: 'github-ssh',
    title: 'GitHub HTTPS 自动改走 SSH',
    description: '将所有 https://github.com/ 请求透明重写为 git@github.com:，方便 Go 私有库与 submodule 鉴权',
    badge: 'SSH 联动',
    items: [
      {
        label: 'https://github.com/ → git@github.com:',
        section: 'url',
        subsection: 'git@github.com:',
        key: 'insteadOf',
        value: 'https://github.com/',
      },
    ],
  },
];

export const POPULAR_ALIASES: { name: string; command: string; desc: string }[] = [
  { name: 'st', command: 'status -sb', desc: '简洁状态' },
  { name: 'co', command: 'checkout', desc: '切换分支' },
  { name: 'br', command: 'branch', desc: '分支列表' },
  { name: 'cm', command: 'commit -m', desc: '快捷提交' },
  { name: 'lg', command: 'log --oneline --graph --decorate -n 20', desc: '树形日志' },
  { name: 'unstage', command: 'reset HEAD --', desc: '取消暂存' },
  { name: 'amend', command: 'commit --amend --no-edit', desc: '追加到上次提交' },
];

export function getModuleDef(id: GitModuleId): GitModuleDef {
  return GIT_MODULES.find((m) => m.id === id) || GIT_MODULES[0];
}

const fieldToModuleMap = new Map<string, GitModuleId>();
for (const mod of GIT_MODULES) {
  if (!mod.fields) continue;
  for (const f of mod.fields) {
    fieldToModuleMap.set(f.id, mod.id);
  }
}

const SIGNING_PLAIN_KEYS = new Set([
  'commit.gpgsign',
  'tag.gpgsign',
  'gpg.format',
  'gpg.program',
  'user.signingkey',
]);

export function classifyEntryModule(entry: GitConfigEntry): GitModuleId {
  const sec = entry.section.toLowerCase();
  const key = entry.key.toLowerCase();
  const hasSub = Boolean(entry.subsection);

  if (!hasSub) {
    const id = `${sec}.${key}`;
    if (fieldToModuleMap.has(id)) {
      return fieldToModuleMap.get(id)!;
    }
    if (SIGNING_PLAIN_KEYS.has(id)) {
      return 'signing';
    }
    if (sec === 'alias') return 'alias';
    if (sec === 'credential') return 'credential';
    if (sec === 'safe' && key === 'directory') return 'safe_dir';
    if (sec === 'include' && key === 'path') return 'includes';
    return 'custom';
  }

  // Entries with subsections:
  if (sec === 'gpg' && entry.subsection === 'ssh' && (key === 'program' || key === 'allowedsignersfile')) {
    return 'signing';
  }
  if (sec === 'includeif' && key === 'path') {
    return 'includes';
  }
  if ((sec === 'http' || sec === 'https') && (key === 'proxy' || key === 'sslverify')) {
    return 'network';
  }
  if (sec === 'url' && (key === 'insteadof' || key === 'pushinsteadof')) {
    return 'url_rewrite';
  }
  if (sec === 'credential' && key === 'helper') {
    return 'credential';
  }

  return 'custom';
}

export function detectModulesFromEntries(
  entries: GitConfigEntry[],
  isGlobal: boolean,
  hasAllowedSigners: boolean,
): GitModuleId[] {
  const detected = new Set<GitModuleId>();
  if (isGlobal) {
    detected.add('identity');
  }
  for (const e of entries) {
    const mod = classifyEntryModule(e);
    if (!isGlobal && (mod === 'includes' || mod === 'allowed_signers')) {
      detected.add('custom');
      continue;
    }
    detected.add(mod);
  }
  if (isGlobal && hasAllowedSigners) {
    detected.add('allowed_signers');
  }

  return GIT_MODULES.map((m) => m.id).filter((id) => detected.has(id));
}

export function getCustomEntries(entries: GitConfigEntry[], isGlobal: boolean): GitConfigEntry[] {
  return entries.filter((e) => {
    const mod = classifyEntryModule(e);
    if (mod === 'custom') return true;
    if (!isGlobal && (mod === 'includes' || mod === 'allowed_signers')) return true;
    return false;
  });
}

export function buildPresetOps(preset: GitPresetDef): GitConfigOp[] {
  return preset.items.map((item) => ({
    action: item.action || 'set',
    section: item.section,
    subsection: item.subsection,
    key: item.key,
    value: item.value,
  }));
}
