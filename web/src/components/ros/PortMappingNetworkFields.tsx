import React from 'react';
import { ArrowUpRight, ChevronDown, Network } from 'lucide-react';
import type { PortMappingGlobals } from './portMappingModel';
import type { PortMappingIssue } from './portMappingValidation';
import { SetupField, setupInputCls } from './SetupField';

interface PortMappingNetworkFieldsProps {
  globals: PortMappingGlobals;
  issues: PortMappingIssue[];
  open: boolean;
  followSetup: boolean;
  onToggle: () => void;
  onToggleFollowSetup: (follow: boolean) => void;
  onChange: (patch: Partial<PortMappingGlobals>) => void;
  onGoToSetup?: () => void;
}

interface FieldSpec {
  key: keyof PortMappingGlobals;
  label: string;
  placeholder: string;
  required?: boolean;
  hint: string;
  derived?: boolean;
}

const SCRIPT_FIELDS: FieldSpec[] = [
  { key: 'subnet', label: '内网网段', placeholder: '10.1.1.0/24', required: true, hint: '用于内网设备通过公网地址回访', derived: true },
  { key: 'bridge', label: '内网网桥', placeholder: 'br-lan', required: true, hint: '路由器上内网网桥的名字', derived: true },
  { key: 'address_list', label: '公网地址列表', placeholder: 'pub_ip', required: true, hint: '路由器上存放公网 IP 的 address-list', derived: true },
  { key: 'dyn_wan_tag', label: '转发规则标签', placeholder: 'pm-dnat', hint: '写在规则备注末尾，更新时靠它找到旧规则' },
  { key: 'hairpin_tag', label: '回流规则标签', placeholder: 'pm-hairpin', hint: '同上，用于内网回流规则' },
];

const CONFIG_ONLY_FIELDS: FieldSpec[] = [
  { key: 'gateway', label: '网关', placeholder: '10.1.1.1', hint: '随档案保存，不影响脚本', derived: true },
  { key: 'wan', label: 'WAN 接口', placeholder: 'pppoe-out1', hint: '随档案保存，不影响脚本', derived: true },
];

export const PortMappingNetworkFields: React.FC<PortMappingNetworkFieldsProps> = ({
  globals,
  issues,
  open,
  followSetup,
  onToggle,
  onToggleFollowSetup,
  onChange,
  onGoToSetup,
}) => {
  const renderField = (spec: FieldSpec) => {
    const locked = followSetup && Boolean(spec.derived);
    return (
      <SetupField
        key={spec.key}
        name={spec.key}
        label={spec.label}
        required={spec.required}
        hint={locked ? '已跟随「初始化脚本」' : spec.hint}
        error={issues.find((issue) => issue.field === spec.key)?.message}
      >
        {(control) => (
          <input
            {...control}
            value={globals[spec.key]}
            disabled={locked}
            onChange={(e) => onChange({ [spec.key]: e.target.value })}
            placeholder={spec.placeholder}
            className={`${setupInputCls} disabled:cursor-not-allowed disabled:opacity-60`}
          />
        )}
      </SetupField>
    );
  };

  return (
    <div className="space-y-3 px-4 py-3">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <Network className="h-4 w-4 shrink-0 text-sky-400" />
        <span className="font-medium text-slate-200">网络参数</span>
        <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">
          {followSetup ? '跟随初始化配置' : '自定义覆盖'}
        </span>
        {issues.length > 0 ? (
          <span className="text-rose-400">{issues[0].message}</span>
        ) : (
          <span className="min-w-0 break-all text-slate-400">
            内网 <code>{globals.subnet}</code> · 网桥 <code>{globals.bridge}</code> · 公网列表{' '}
            <code>{globals.address_list}</code>
          </span>
        )}
        <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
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
        </div>
      </div>

      {open && (
        <div className="space-y-3 border-t border-slate-800/80 pt-3">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950/50 px-3 py-2 text-xs">
            <label className="flex cursor-pointer items-center gap-2 text-slate-200">
              <input
                type="checkbox"
                checked={followSetup}
                onChange={(e) => onToggleFollowSetup(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-950 accent-sky-500"
              />
              <span>
                跟随「初始化脚本」参数（推荐）
                <span className="ml-2 text-[11px] text-slate-400">
                  自动同步内网网段、网桥、公网地址列表与网关/WAN
                </span>
              </span>
            </label>
            {followSetup && onGoToSetup && (
              <button
                type="button"
                onClick={onGoToSetup}
                className="inline-flex items-center gap-1 text-[11px] text-sky-400 hover:text-sky-300"
              >
                去修改初始化参数
                <ArrowUpRight className="h-3 w-3" />
              </button>
            )}
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {SCRIPT_FIELDS.map(renderField)}
            {CONFIG_ONLY_FIELDS.map(renderField)}
          </div>
        </div>
      )}
    </div>
  );
};
