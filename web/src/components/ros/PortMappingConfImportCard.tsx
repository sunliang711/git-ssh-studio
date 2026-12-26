import React, { useEffect, useState } from 'react';
import { BookOpen, ChevronDown, FileText, Save } from 'lucide-react';
import { ScriptPreviewModal } from './ScriptPreviewModal';

interface PortMappingConfImportCardProps {
  importing: boolean;
  importedPath?: string;
  defaultDisplayPath?: string;
  rawConfig?: string;
  onImport: (confPath: string) => void;
  onSaveToConf: (targetPath: string) => void;
}

interface KeyGroup {
  title: string;
  items: { key: string; required?: boolean; desc: string }[];
}

const PM_KEY_GROUPS: KeyGroup[] = [
  {
    title: '全局网络参数',
    items: [
      { key: 'subnet', required: true, desc: '内网 CIDR（例如 10.1.0.0/24），用于同网段 Hairpin NAT 回流' },
      { key: 'bridge', required: true, desc: '内网网桥名（默认 br-lan），也可由 brName 继承' },
      { key: 'addressList', required: true, desc: '存放公网 IP 的 RouterOS address-list（默认 pub_ip）' },
      { key: 'dynWanTag', desc: '写进 dstnat 规则备注末尾的标签（默认 pm-dnat），整体替换时靠它识别旧规则' },
      { key: 'hairpinTag', desc: '写进回流 masquerade 规则备注末尾的标签（默认 pm-hairpin）' },
      { key: 'gateway / wan', desc: '可选网关与 WAN 接口名（仅存入 .conf，不影响脚本生成）' },
    ],
  },
  {
    title: 'mappings=(...) 规则列表',
    items: [
      {
        key: 'mappings=( "..." )',
        required: true,
        desc: '每行一条映射，双引号包裹，竖线分隔 6 个字段：protocol|dstPort|toAddresses|toPorts|comment|srcAddress',
      },
      { key: 'protocol / dstPort / toAddresses', required: true, desc: '前三段必填，例如 "tcp|8443|10.1.0.10|443|nas https"' },
      { key: 'toPorts / comment / srcAddress', desc: '后三段可留空；srcAddress 支持 IP/CIDR/范围或 ! 取反' },
    ],
  },
];

const secondaryBtnCls =
  'inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs text-slate-200 hover:bg-slate-700 disabled:opacity-40';

export const PortMappingConfImportCard: React.FC<PortMappingConfImportCardProps> = ({
  importing,
  importedPath,
  defaultDisplayPath,
  rawConfig,
  onImport,
  onSaveToConf,
}) => {
  const [confPath, setConfPath] = useState(importedPath || defaultDisplayPath || '');
  const [showSpec, setShowSpec] = useState(false);
  const [showRaw, setShowRaw] = useState(false);

  useEffect(() => {
    if (importedPath) setConfPath(importedPath);
  }, [importedPath]);

  const trimmed = confPath.trim();

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!trimmed) return;
    onImport(trimmed);
  };

  return (
    <div className="space-y-3">
      <form onSubmit={handleSubmit} className="flex flex-wrap gap-2">
        <input
          value={confPath}
          onChange={(e) => setConfPath(e.target.value)}
          aria-label=".conf 文件路径"
          placeholder={defaultDisplayPath ? `例如 ${defaultDisplayPath}` : '本机 .conf 路径，例如 ~/ros-setup.conf'}
          className="min-w-60 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
        />
        <button
          type="submit"
          disabled={importing || !trimmed}
          className="rounded-lg bg-sky-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-40"
        >
          {importing ? '导入中...' : '导入到表单'}
        </button>
      </form>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[11px] text-slate-400">
          {importedPath ? `已导入 ${importedPath}。` : ''}导入会覆盖当前端口映射表单，不改动文件；写回前会先预览差异，并保留文件中的 ros-setup 参数。
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {rawConfig && (
            <button type="button" onClick={() => setShowRaw(true)} className={secondaryBtnCls}>
              <FileText className="h-3.5 w-3.5" />
              查看原文
            </button>
          )}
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
          <button
            type="button"
            onClick={() => onSaveToConf(trimmed)}
            className={secondaryBtnCls}
            title="把当前端口映射写回 .conf 文件，保留其中的 ros-setup 参数"
          >
            <Save className="h-3.5 w-3.5" />
            写回 .conf
          </button>
        </div>
      </div>

      {showSpec && (
        <div className="space-y-3 rounded-lg border border-slate-800 bg-slate-950/60 p-3.5 text-xs">
          <div className="space-y-1 text-slate-300">
            <div className="font-medium text-slate-200">.conf 端口映射格式说明</div>
            <ul className="list-disc space-y-0.5 pl-4 text-[11px] leading-relaxed text-slate-400">
              <li>
                兼容传统 <code className="text-sky-300">portMapping.sh</code> 配置文件，与{' '}
                <code className="text-slate-300">ros-setup</code> 共用同一份 <code className="text-slate-300">.conf</code> 时互不覆盖对方配置。
              </li>
              <li>
                全局标量（如 <code className="text-sky-300">subnet</code> / <code className="text-sky-300">bridge</code>）直接写{' '}
                <code className="text-sky-300">key=value</code>，规则列表放在{' '}
                <code className="text-sky-300">mappings=( ... )</code> 内。
              </li>
            </ul>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            {PM_KEY_GROUPS.map((group) => (
              <div
                key={group.title}
                className="space-y-1.5 rounded-lg border border-slate-800/80 bg-slate-900/50 p-2.5"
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

      {showRaw && rawConfig && (
        <ScriptPreviewModal
          title={importedPath || defaultDisplayPath || '.conf 原文'}
          content={rawConfig}
          onClose={() => setShowRaw(false)}
        />
      )}
    </div>
  );
};
