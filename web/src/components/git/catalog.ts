import type { GitConfigEntry } from '../../types/api';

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

export type GitCategoryId = 'identity' | 'habits' | 'network' | 'signing' | 'advanced';

export interface GitFieldDef {
  id: string; // lowercase `${section}.${key}`
  section: string;
  key: string; // canonical casing when written
  label: string;
  description: string;
  kind: 'text' | 'select' | 'combo';
  placeholder?: string;
  options?: { value: string; label: string }[];
  suggestions?: string[];
  dangerHint?: string;
  /** 若该配置值是文件或目录路径，提供选择器类型。 */
  pathKind?: 'file' | 'dir';
  defaultFilename?: string;
}

export interface GitModuleDef {
  id: GitModuleId;
  title: string;
  subtitle: string;
  /** 对应的配置段，供熟悉 gitconfig 的人对照。 */
  code: string;
  /** 只能写在 ~/.gitconfig 里的设置。 */
  globalOnly?: boolean;
  fields?: GitFieldDef[];
  keywords: string[];
}

export interface GitPresetDef {
  id: string;
  title: string;
  description: string;
  /** 字段 id → 推荐值 */
  values: Record<string, string>;
}

export const GIT_MODULES: GitModuleDef[] = [
  {
    id: 'identity',
    title: '名字和邮箱',
    subtitle: '写进每个提交里的署名',
    code: '[user]',
    keywords: ['user', 'name', 'email', '身份', '用户名', '姓名', '邮箱'],
    fields: [
      {
        id: 'user.name',
        section: 'user',
        key: 'name',
        label: '用户名',
        description: '提交历史中展示的用户名',
        kind: 'text',
        placeholder: '例如：Your Name',
      },
      {
        id: 'user.email',
        section: 'user',
        key: 'email',
        label: '邮箱',
        description: '关联 GitHub/GitLab 账号的提交邮箱',
        kind: 'text',
        placeholder: '例如：you@example.com',
      },
    ],
  },
  {
    id: 'core',
    title: '编辑与文件',
    subtitle: '默认分支、编辑器、中文文件名、换行符和全局忽略规则',
    code: '[core] [init] [commit]',
    keywords: ['core', 'init', 'commit', 'template', 'editor', 'defaultbranch', 'quotepath', 'autocrlf', 'ignorecase', 'excludesfile', 'hookspath', 'sshcommand', '中文', '乱码', '编辑器', '分支', '模板'],
    fields: [
      {
        id: 'init.defaultbranch',
        section: 'init',
        key: 'defaultBranch',
        label: '新仓库默认分支',
        description: '执行 git init 时的默认主分支名',
        kind: 'combo',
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
        suggestions: ['vim', 'nvim', 'code --wait', 'nano', 'subl -n -w'],
        placeholder: 'vim',
      },
      {
        id: 'core.quotepath',
        section: 'core',
        key: 'quotepath',
        label: '中文文件名显示',
        description: '设为 false 可正常显示中文文件名，不再转义成 \\344\\270\\255',
        kind: 'select',
        options: [
          { value: 'false', label: 'false — 正常显示中文路径（推荐）' },
          { value: 'true', label: 'true — 转义非 ASCII 字符' },
        ],
      },
      {
        id: 'core.autocrlf',
        section: 'core',
        key: 'autocrlf',
        label: '换行符自动转换',
        description: '跨 macOS / Linux / Windows 协作时统一行尾换行符',
        kind: 'select',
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
        label: '忽略文件名大小写',
        description: '设为 false 避免在 macOS 上仅改文件名大小写时 Git 不识别',
        kind: 'select',
        options: [
          { value: 'false', label: 'false — 区分大小写（推荐）' },
          { value: 'true', label: 'true — 忽略大小写' },
        ],
      },
      {
        id: 'core.excludesfile',
        section: 'core',
        key: 'excludesfile',
        label: '全局忽略文件',
        description: '对本机所有仓库生效的忽略规则文件（如 .DS_Store）',
        kind: 'combo',
        suggestions: ['~/.gitignore_global', '~/.config/git/ignore'],
        placeholder: '~/.gitignore_global',
        pathKind: 'file',
        defaultFilename: '.gitignore_global',
      },
      {
        id: 'core.hookspath',
        section: 'core',
        key: 'hooksPath',
        label: '全局 Hooks 目录',
        description: '覆盖默认的 .git/hooks 目录路径',
        kind: 'text',
        placeholder: '~/.githooks',
        pathKind: 'dir',
      },
      {
        id: 'commit.template',
        section: 'commit',
        key: 'template',
        label: '提交模板文件',
        description: '执行 git commit 时预填的提交说明模板文件路径',
        kind: 'text',
        placeholder: '~/.stCommitMsg',
        pathKind: 'file',
        defaultFilename: '.stCommitMsg',
      },
      {
        id: 'core.sshcommand',
        section: 'core',
        key: 'sshCommand',
        label: '自定义 SSH 命令',
        description: '常用于在子配置中指定专用密钥或 SSH 参数',
        kind: 'text',
        placeholder: 'ssh -i ~/.ssh/id_work -o IdentitiesOnly=yes',
      },
    ],
  },
  {
    id: 'workflow',
    title: '拉取和推送',
    subtitle: 'pull、push、fetch、rebase 时的默认做法',
    code: '[pull] [push] [fetch] [rebase]',
    keywords: ['pull', 'push', 'fetch', 'rebase', 'branch', 'prune', 'autostash', 'autosetupremote', '拉取', '推送', '变基'],
    fields: [
      {
        id: 'pull.rebase',
        section: 'pull',
        key: 'rebase',
        label: 'git pull 时怎么合并',
        description: '拉取远程更新时采用 merge 还是 rebase',
        kind: 'select',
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
        label: 'git push 默认推哪些分支',
        description: '不带参数执行 git push 时推送哪些分支',
        kind: 'select',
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
        options: [
          { value: 'true', label: 'true — 自动清理（推荐）' },
          { value: 'false', label: 'false — 保留旧引用' },
        ],
      },
      {
        id: 'rebase.autostash',
        section: 'rebase',
        key: 'autoStash',
        label: '变基时自动暂存改动',
        description: '工作区有未提交修改时自动 stash，变基结束后自动恢复',
        kind: 'select',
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
    title: '对比和冲突',
    subtitle: '看 diff、解冲突时的显示方式和工具',
    code: '[diff] [merge] [rerere]',
    keywords: ['diff', 'merge', 'rerere', 'pager', 'delta', 'zdiff3', 'histogram', '冲突', '对比', '分页'],
    fields: [
      {
        id: 'merge.conflictstyle',
        section: 'merge',
        key: 'conflictStyle',
        label: '冲突标记风格',
        description: 'zdiff3 / diff3 会同时显示共同祖先版本，大幅降低解冲突难度',
        kind: 'select',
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
        suggestions: ['delta', 'diff-so-fancy | less --tabs=4 -RFX', 'less -FRX'],
        placeholder: 'delta',
      },
      {
        id: 'rerere.enabled',
        section: 'rerere',
        key: 'enabled',
        label: '记住冲突的解法',
        description: '开启后 Git 会记住你解决过的冲突，下次遇到相同冲突自动套用',
        kind: 'select',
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
        suggestions: ['vscode', 'vimdiff', 'nvimdiff', 'meld', 'opendiff'],
        placeholder: 'vscode',
      },
    ],
  },
  {
    id: 'alias',
    title: '命令别名',
    subtitle: '给常用命令起短名字，例如 git st、git lg',
    code: '[alias]',
    keywords: ['alias', 'st', 'co', 'lg', 'br', '别名', '快捷命令'],
  },
  {
    id: 'network',
    title: '代理与连接',
    subtitle: '访问 HTTPS 仓库时用的代理、证书和超时',
    code: '[http] [https]',
    keywords: ['http', 'https', 'proxy', 'ssl', 'postbuffer', '代理', '网络', '证书'],
    fields: [
      {
        id: 'http.proxy',
        section: 'http',
        key: 'proxy',
        label: '全局 HTTP 代理',
        description: '所有 HTTP/HTTPS 仓库默认走的代理地址（支持 http:// 与 socks5://）',
        kind: 'combo',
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
        suggestions: ['http://127.0.0.1:7890', 'socks5://127.0.0.1:7890'],
        placeholder: 'http://127.0.0.1:7890',
      },
      {
        id: 'http.postbuffer',
        section: 'http',
        key: 'postBuffer',
        label: '推送缓冲区大小',
        description: '大仓库 HTTPS push 报 RPC failed 时适当调大（单位：字节）',
        kind: 'combo',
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
        options: [
          { value: 'true', label: 'true — 开启证书校验（安全默认）' },
          { value: 'false', label: 'false — 跳过证书校验（仅限内网自签）' },
        ],
        dangerHint: '全局关闭 SSL 校验会降低 HTTPS 安全性，更推荐在下方按网站单独关闭。',
      },
      {
        id: 'http.lowspeedlimit',
        section: 'http',
        key: 'lowSpeedLimit',
        label: '最低速率阈值 (bytes/s)',
        description: '低于该速率持续 lowSpeedTime 秒后中止卡死的传输',
        kind: 'text',
        placeholder: '1000',
      },
      {
        id: 'http.lowspeedtime',
        section: 'http',
        key: 'lowSpeedTime',
        label: '低速超时时间 (秒)',
        description: '配合 lowSpeedLimit 使用的超时秒数',
        kind: 'text',
        placeholder: '60',
      },
    ],
  },
  {
    id: 'signing',
    title: '提交签名',
    subtitle: '给提交和标签签名，证明确实是你提交的',
    code: '[commit] [gpg]',
    keywords: ['sign', 'signing', 'gpg', 'ssh', '1password', 'gpgsign', 'signingkey', 'tag', '签名'],
  },
  {
    id: 'allowed_signers',
    title: '授权签名者',
    subtitle: '本机验证签名时，认哪些邮箱和公钥',
    code: 'allowed_signers',
    globalOnly: true,
    keywords: ['allowed_signers', 'allowedsigners', 'signer', 'ssh', '验签', '公钥', '授权'],
  },
  {
    id: 'includes',
    title: '公共配置文件',
    subtitle: '每个仓库都会额外加载的配置文件；按目录或仓库区分的，请到「身份」里设置',
    code: '[include]',
    globalOnly: true,
    keywords: ['include', 'includeif', 'gitdir', 'hasconfig', 'onbranch', '分身', '多账号', '条件'],
  },
  {
    id: 'url_rewrite',
    title: '地址自动替换',
    subtitle: '把一种仓库地址自动换成另一种，例如 HTTPS 换成 SSH',
    code: '[url] insteadOf',
    keywords: ['url', 'insteadof', 'pushinsteadof', 'ssh', 'rewrite', '重写', '替换'],
  },
  {
    id: 'credential',
    title: '登录凭证',
    subtitle: 'HTTPS 仓库的账号密码存在哪里',
    code: '[credential]',
    keywords: ['credential', 'helper', 'osxkeychain', 'store', 'cache', '凭证', '密码'],
  },
  {
    id: 'safe_dir',
    title: '信任的目录',
    subtitle: '解决共享盘、容器目录报 dubious ownership 的问题',
    code: '[safe]',
    keywords: ['safe', 'directory', 'dubious', 'ownership', '安全目录', '权限'],
  },
  {
    id: 'custom',
    title: '其他设置',
    subtitle: '上面没有列出的配置项，也可以自己新增',
    code: '任意配置段',
    keywords: ['custom', 'raw', 'section', 'key', '自定义', '原始', '其他'],
  },
];

export const GIT_CATEGORIES: { id: GitCategoryId; label: string; modules: GitModuleId[] }[] = [
  { id: 'identity', label: '身份', modules: ['identity'] },
  { id: 'habits', label: '日常习惯', modules: ['core', 'workflow', 'diffmerge', 'alias'] },
  { id: 'network', label: '网络', modules: ['network', 'url_rewrite', 'credential'] },
  { id: 'signing', label: '签名', modules: ['signing', 'allowed_signers'] },
  { id: 'advanced', label: '高级', modules: ['safe_dir', 'includes', 'custom'] },
];

export const GIT_PRESETS: GitPresetDef[] = [
  {
    id: 'modern-defaults',
    title: '推荐习惯',
    description: '默认分支 main、中文文件名正常显示、首次推送自动关联、自动清理已删分支、变基自动暂存、冲突显示更清楚',
    values: {
      'init.defaultbranch': 'main',
      'core.quotepath': 'false',
      'push.autosetupremote': 'true',
      'fetch.prune': 'true',
      'rebase.autostash': 'true',
      'merge.conflictstyle': 'zdiff3',
    },
  },
  {
    id: 'zh-macos',
    title: 'macOS 中文环境',
    description: '中文文件名正常显示、换行符统一、区分文件名大小写',
    values: {
      'core.quotepath': 'false',
      'core.autocrlf': 'input',
      'core.ignorecase': 'false',
    },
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

export function getModuleCategory(id: GitModuleId): GitCategoryId {
  return GIT_CATEGORIES.find((c) => c.modules.includes(id))?.id ?? 'advanced';
}

const fieldIndex = new Map<string, { field: GitFieldDef; module: GitModuleId }>();
for (const mod of GIT_MODULES) {
  for (const field of mod.fields || []) fieldIndex.set(field.id, { field, module: mod.id });
}

export function findField(id: string) {
  return fieldIndex.get(id);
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
    const known = fieldIndex.get(id);
    if (known) return known.module;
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

/** 没有专门界面的配置项；子文件里的 include 也归到这里，避免被忽略。 */
export function getCustomEntries(entries: GitConfigEntry[], isGlobal: boolean): GitConfigEntry[] {
  return entries.filter((e) => {
    const mod = classifyEntryModule(e);
    return mod === 'custom' || (!isGlobal && mod === 'includes');
  });
}

/** 搜索：标题或关键词命中时返回整个模块，否则只返回命中的字段。 */
export function searchModule(mod: GitModuleDef, query: string): 'all' | string[] | null {
  const q = query.trim().toLowerCase();
  const hit = (text: string) => text.toLowerCase().includes(q);
  if (hit(mod.title)) return 'all';
  const fields = (mod.fields || []).filter((f) => hit(f.label) || hit(f.id) || hit(f.description));
  if (fields.length > 0) return fields.map((f) => f.id);
  return hit(mod.subtitle) || hit(mod.code) || mod.keywords.some(hit) ? 'all' : null;
}
