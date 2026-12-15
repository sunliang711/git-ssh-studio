import React, { useState } from 'react';
import { BookOpen, ChevronDown, ChevronUp, Download, FolderOpen } from 'lucide-react';
import { StatusBadge } from '../StatusBadge';

interface SetupConfImportCardProps {
  template?: string;
  importing: boolean;
  importedPath?: string;
  onImport: (confPath: string) => void;
  onDownloadTemplate: () => void;
}

interface KeyGroup {
  title: string;
  items: { key: string; required?: boolean; desc: string }[];
}

const SETUP_KEY_GROUPS: KeyGroup[] = [
  {
    title: '网络与接口',
    items: [
      { key: 'subnet', desc: '内网 CIDR（默认 10.1.0.0/24）' },
      { key: 'dnsServer', desc: 'DNS 逗号分隔（默认 223.5.5.5,114.114.114.114）' },
      { key: 'brName', desc: '网桥名（默认 br-lan）' },
      { key: 'poolName', desc: 'DHCP 池名（默认 dhcpPool1）' },
      { key: 'pppoeName', desc: 'PPPoE 接口名（默认 pppoe-out1）' },
    ],
  },
  {
    title: '账号与拨号',
    items: [
      { key: 'adminUser', desc: '管理员账号（默认 userxx1）' },
      { key: 'adminUserPassword', required: true, desc: '管理员密码（必填）' },
      { key: 'pppoeUser', required: true, desc: 'PPPoE 宽带账号（必填）' },
      { key: 'pppoePassword', required: true, desc: 'PPPoE 宽带密码（必填）' },
    ],
  },
  {
    title: '管理服务端口',
    items: [
      { key: 'sshPort', desc: 'SSH 端口（默认 20000）' },
      { key: 'wwwPort', desc: 'Web 端口（默认 8000）' },
      { key: 'winboxPort', desc: 'Winbox 端口（默认 8291）' },
    ],
  },
  {
    title: '邮件通知（可选）',
    items: [
      { key: 'emailHost', desc: 'SMTP 服务器（默认 smtp.163.com）' },
      { key: 'emailUser', desc: '发件邮箱（留空跳过邮件配置）' },
      { key: 'emailPassword', desc: '邮箱授权码/密码' },
    ],
  },
];

export const SetupConfImportCard: React.FC<SetupConfImportCardProps> = ({
  template,
  importing,
  importedPath,
  onImport,
  onDownloadTemplate,
}) => {
  const [confPath, setConfPath] = useState('');
  const [showSpec, setShowSpec] = useState(true);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!confPath.trim()) return;
    onImport(confPath.trim());
  };

  return (
    <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <FolderOpen className="h-4 w-4 text-sky-400" />
          <span className="font-medium text-slate-200">从 .conf 配置文件导入（可选）</span>
          {importedPath && <StatusBadge tone="ok">已导入：{importedPath}</StatusBadge>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowSpec((v) => !v)}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800/70 px-2.5 py-1 text-xs text-slate-300 hover:bg-slate-800 hover:text-slate-100"
          >
            <BookOpen className="h-3.5 w-3.5 text-sky-400" />
            格式与 Key 说明
            {showSpec ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
          </button>
          {template && (
            <button
              type="button"
              onClick={onDownloadTemplate}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs text-slate-200 hover:bg-slate-700"
            >
              <Download className="h-3.5 w-3.5" />
              下载 ros-setup.conf 模板
            </button>
          )}
        </div>
      </div>

      <form onSubmit={handleSubmit} className="flex flex-wrap gap-2">
        <input
          value={confPath}
          onChange={(e) => setConfPath(e.target.value)}
          placeholder="输入本机 .conf 路径，例如 ~/ros-setup.conf（仅单向导入到下方表单，不写回文件）"
          className="min-w-72 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
        />
        <button
          type="submit"
          disabled={importing || !confPath.trim()}
          className="rounded-lg border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-40"
        >
          {importing ? '导入中...' : '导入到表单'}
        </button>
      </form>

      {showSpec && (
        <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3.5 space-y-3 text-xs">
          <div className="space-y-1 text-slate-300">
            <div className="font-medium text-slate-200">.conf 文件格式说明</div>
            <ul className="list-disc space-y-0.5 pl-4 text-[11px] leading-relaxed text-slate-400">
              <li>
                纯文本键值对，每行一条 <code className="text-sky-300">key=value</code>；空行与{' '}
                <code className="text-slate-300">#</code> 开头的行作为注释忽略。
              </li>
              <li>
                值按原样读取，<strong>无需加引号</strong>（避免含引号或特殊字符的密码被误截断）；敏感密码可在文件中注释留空，导入后再在下方表单手填。
              </li>
              <li>
                若直接导入 <code className="text-slate-300">portMapping</code> 的{' '}
                <code className="text-slate-300">config</code> 文件，也会自动兼容读取其中的{' '}
                <code className="text-slate-300">subnet</code>、
                <code className="text-slate-300">bridge</code>（→ <code className="text-slate-300">brName</code>）、
                <code className="text-slate-300">wan</code>（→ <code className="text-slate-300">pppoeName</code>）。
              </li>
            </ul>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            {SETUP_KEY_GROUPS.map((group) => (
              <div
                key={group.title}
                className="rounded-lg border border-slate-800/80 bg-slate-900/50 p-2.5 space-y-1.5"
              >
                <div className="text-[11px] font-medium text-slate-300">{group.title}</div>
                <div className="space-y-1">
                  {group.items.map((item) => (
                    <div key={item.key} className="flex flex-wrap items-baseline gap-1.5 text-[11px]">
                      <code className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-sky-300">
                        {item.key}
                        {item.required ? ' *' : ''}
                      </code>
                      <span className="text-slate-400">{item.desc}</span>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
};
