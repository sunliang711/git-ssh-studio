import React, { useState } from 'react';
import { BookOpen, ChevronDown, Download, Save } from 'lucide-react';

interface SetupConfImportCardProps {
  template?: string;
  importing: boolean;
  importedPath?: string;
  defaultDisplayPath?: string;
  onImport: (confPath: string) => void;
  onSaveToConf: (redactSecrets: boolean, targetPath?: string) => void;
  onDownloadTemplate: () => void;
}

interface KeyGroup {
  title: string;
  items: { key: string; required?: boolean; desc: string }[];
}

const SETUP_KEY_GROUPS: KeyGroup[] = [
  {
    title: '基础 · 内网与接口',
    items: [
      { key: 'targetROSVersion / startupDelaySec / selfDeleteScript / scriptFilename', desc: '目标版本（7.18/7.22/7.25）、启动延时秒数、自删开关与脚本文件名（默认 setup.rsc）' },
      { key: 'subnet', desc: '内网 CIDR（默认 10.1.0.0/24）' },
      { key: 'routerIP / dhcpGateway / dhcpDNS', desc: '可选自定义管理 IP、DHCP 默认网关与 DHCP 下发 DNS（留空默认跟随路由器 IP）' },
      { key: 'dnsServer', desc: '路由器上游 DNS 逗号分隔（默认 223.5.5.5,119.29.29.29）' },
      { key: 'brName / poolName / leaseTime', desc: '网桥、DHCP 池名与租期（默认 br-lan / dhcpPool1 / 1d）' },
      { key: 'dhcpPoolStart / dhcpPoolEnd', desc: '可选自定义 DHCP 地址池起止 IP（如 10.1.0.100 / 10.1.0.199）' },
      { key: 'enableTimeNTP / timeZone / ntpServers', desc: '时区（默认 Asia/Shanghai）与 NTP 服务器' },
      { key: 'wanPort / wanEthName', desc: 'WAN 物理口号（默认 1）或单模块接口名' },
    ],
  },
  {
    title: '基础 · 外网与管理员',
    items: [
      { key: 'wanMode', desc: 'pppoe（默认）或 dhcp（光猫拨号）' },
      { key: 'pppoeUser / pppoePassword', desc: 'PPPoE 拨号账号密码（pppoe 模式必填）' },
      { key: 'adminUser / adminUserPassword', required: true, desc: '管理员账号（默认 userxx1）与密码' },
      { key: 'disableDefaultAdmin', desc: '是否禁用自带 admin（默认 true）' },
    ],
  },
  {
    title: '高级 · 端口、防火墙与加速',
    items: [
      { key: 'sshPort / wwwPort / winboxPort', desc: '管理端口（默认 20000 / 8000 / 8291）' },
      { key: 'sshLanOnly / wwwLanOnly / winboxLanOnly', desc: '端口是否仅限内网 LAN 访问' },
      { key: 'mgmtWhitelist', desc: '非 LAN 管理端口可选公网白名单（IP/CIDR/域名|备注，逗号分隔）' },
      { key: 'enableSSHConfig / sshStrongCrypto / sshPublicKey / sshHostKeyType', desc: 'SSH 公钥导入、strong-crypto、host-key-type 与 known-hosts 校验' },
      { key: 'enableUPnP / upnpWhitelist', desc: '开启 UPnP 及 upnplist 白名单（IP|备注 逗号分隔）' },
      { key: 'enableLogFilter / logFilterTopics', desc: '日志降噪（默认 info,!fetch）' },
      { key: 'enableConntrackTuning / conntrackUDPTimeout', desc: '连接跟踪 UDP 超时（默认 10s）' },
      { key: 'enableFirewall / enableDDNS', desc: 'IPv4 基础防火墙与 IP Cloud DDNS 开关' },
      { key: 'enableFastTrack', desc: '开启 FastTrack（开启 IPv6 时自动附带 fasttrack6）' },
    ],
  },
  {
    title: '高级 · IPv6 与 Email',
    items: [
      { key: 'enableIPv6', desc: '开启 DHCPv6 PD + SLAAC + IPv6 防火墙' },
      { key: 'ipv6PoolName / ipv6PrefixLength / ipv6NDMTU', desc: '地址池（v6Pool）、前缀（64）、ND MTU' },
      { key: 'emailHost / emailPort / emailTLS', desc: 'SMTP 服务器、可选端口与 TLS（starttls/yes/no）' },
      { key: 'emailUser / emailFrom / emailPassword', desc: 'SMTP 登录账号、可选发件人地址 (from) 与授权码' },
    ],
  },
];

const secondaryBtnCls =
  'inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs text-slate-200 hover:bg-slate-700';

export const SetupConfImportCard: React.FC<SetupConfImportCardProps> = ({
  template,
  importing,
  importedPath,
  defaultDisplayPath,
  onImport,
  onSaveToConf,
  onDownloadTemplate,
}) => {
  const [confPath, setConfPath] = useState(importedPath || defaultDisplayPath || '');
  const [showSpec, setShowSpec] = useState(false);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!confPath.trim()) return;
    onImport(confPath.trim());
  };

  return (
    <div className="space-y-3">
      <form onSubmit={handleSubmit} className="flex flex-wrap gap-2">
        <input
          value={confPath}
          onChange={(e) => setConfPath(e.target.value)}
          aria-label=".conf 文件路径"
          placeholder="本机 .conf 路径，例如 ~/ros-setup.conf"
          className="min-w-60 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
        />
        <button
          type="submit"
          disabled={importing || !confPath.trim()}
          className="rounded-lg bg-sky-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-40"
        >
          {importing ? '导入中...' : '导入到表单'}
        </button>
      </form>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[11px] text-slate-400">
          {importedPath ? `已导入 ${importedPath}。` : ''}导入会覆盖当前表单，不改动文件；写回前会先预览差异，密码与 Token 始终脱敏。
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            aria-expanded={showSpec}
            onClick={() => setShowSpec((v) => !v)}
            className={secondaryBtnCls}
          >
            <BookOpen className="h-3.5 w-3.5 text-sky-400" />
            格式说明
            <ChevronDown className={`h-3.5 w-3.5 transition-transform ${showSpec ? 'rotate-180' : ''}`} />
          </button>
          {template && (
            <button type="button" onClick={onDownloadTemplate} className={secondaryBtnCls}>
              <Download className="h-3.5 w-3.5" />
              空白模板
            </button>
          )}
          <button
            type="button"
            onClick={() => onSaveToConf(true, confPath.trim())}
            className={secondaryBtnCls}
            title="把当前参数写回指定的（或默认的）.conf 文件，保留其中的 portMapping 条目"
          >
            <Save className="h-3.5 w-3.5" />
            写回 .conf
          </button>
        </div>
      </div>

      {showSpec && (
        <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3.5 space-y-3 text-xs">
          <div className="space-y-1 text-slate-300">
            <div className="font-medium text-slate-200">.conf 文件格式说明</div>
            <ul className="list-disc space-y-0.5 pl-4 text-[11px] leading-relaxed text-slate-400">
              <li>
                纯文本键值对，每行一条 <code className="text-sky-300">key=value</code>；空行与{' '}
                <code className="text-slate-300">#</code> 开头的行作为注释忽略，完全兼容旧版配置。
              </li>
              <li>
                值按原样读取，<strong>无需加引号</strong>；敏感密码可在文件中注释留空，导入后再在页面手填。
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
    </div>
  );
};
