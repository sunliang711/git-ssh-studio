import React from 'react';
import { ChevronDown, Network, RefreshCw } from 'lucide-react';
import type { PortMappingGlobals } from './portMappingModel';
import type { PortMappingIssue } from './portMappingValidation';
import { SetupField, setupInputCls } from './SetupField';

interface PortMappingNetworkFieldsProps {
  globals: PortMappingGlobals;
  issues: PortMappingIssue[];
  open: boolean;
  onToggle: () => void;
  onChange: (patch: Partial<PortMappingGlobals>) => void;
  canSyncFromSetup?: boolean;
  onSyncFromSetup?: () => void;
  headerAction?: React.ReactNode;
}

interface FieldSpec {
  key: keyof PortMappingGlobals;
  label: string;
  placeholder: string;
  required?: boolean;
  hint: string;
}

const SCRIPT_FIELDS: FieldSpec[] = [
  { key: 'subnet', label: '内网网段', placeholder: '10.1.1.0/24', required: true, hint: '用于内网设备通过公网地址回访' },
  { key: 'bridge', label: '内网网桥', placeholder: 'br-lan', required: true, hint: '路由器上内网网桥的名字' },
  { key: 'address_list', label: '公网地址列表', placeholder: 'pub_ip', required: true, hint: '路由器上存放公网 IP 的 address-list' },
  { key: 'dyn_wan_tag', label: '转发规则标签', placeholder: 'pm-dnat', hint: '写在规则备注末尾，更新时靠它找到旧规则' },
  { key: 'hairpin_tag', label: '回流规则标签', placeholder: 'pm-hairpin', hint: '同上，用于内网回流规则' },
];

const CONFIG_ONLY_FIELDS: FieldSpec[] = [
  { key: 'gateway', label: '网关', placeholder: '10.1.1.1', hint: '只存入配置文件，不影响脚本' },
  { key: 'wan', label: 'WAN 接口', placeholder: 'pppoe-out1', hint: '只存入配置文件，不影响脚本' },
];

export const PortMappingNetworkFields: React.FC<PortMappingNetworkFieldsProps> = ({
  globals,
  issues,
  open,
  onToggle,
  onChange,
  canSyncFromSetup,
  onSyncFromSetup,
  headerAction,
}) => {
  const renderField = (spec: FieldSpec) => (
    <SetupField
      key={spec.key}
      name={spec.key}
      label={spec.label}
      required={spec.required}
      hint={spec.hint}
      error={issues.find((issue) => issue.field === spec.key)?.message}
    >
      {(control) => (
        <input
          {...control}
          value={globals[spec.key]}
          onChange={(e) => onChange({ [spec.key]: e.target.value })}
          placeholder={spec.placeholder}
          className={setupInputCls}
        />
      )}
    </SetupField>
  );

  return (
    <div className="space-y-3 px-4 py-3">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <Network className="h-4 w-4 shrink-0 text-sky-400" />
        <span className="font-medium text-slate-200">网络参数</span>
        {issues.length > 0 ? (
          <span className="text-rose-400">{issues[0].message}</span>
        ) : (
          <span className="min-w-0 break-all text-slate-400">
            内网 <code>{globals.subnet}</code> · 网桥 <code>{globals.bridge}</code> · 公网列表{' '}
            <code>{globals.address_list}</code>
          </span>
        )}
        <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
          {canSyncFromSetup && onSyncFromSetup && (
            <button
              type="button"
              onClick={onSyncFromSetup}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs text-slate-200 hover:bg-slate-700"
              title="从「初始化脚本」填入网段、网桥、网关与 WAN 接口名"
            >
              <RefreshCw className="h-3 w-3 text-sky-400" />
              同步初始化参数
            </button>
          )}
          <button
            type="button"
            aria-expanded={open}
            aria-label="编辑网络参数"
            onClick={onToggle}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs text-slate-200 hover:bg-slate-700"
          >
            {open ? '收起' : '编辑'}
            <ChevronDown className={`h-3.5 w-3.5 transition-transform ${open ? 'rotate-180' : ''}`} />
          </button>
          {headerAction}
        </div>
      </div>

      {open && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {SCRIPT_FIELDS.map(renderField)}
          {CONFIG_ONLY_FIELDS.map(renderField)}
        </div>
      )}
    </div>
  );
};
