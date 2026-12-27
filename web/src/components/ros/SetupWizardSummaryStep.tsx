import React from 'react';
import { AlertTriangle, ArrowRight, Pencil } from 'lucide-react';
import type { ROSSetupConfig } from '../../types/api';
import { SetupField, setupInputCls } from './SetupField';
import { listAdvancedFeatures } from './setupSummary';
import {
  effectiveScriptFilename,
  effectiveWanEthName,
  previewIPv4Network,
  trimConfigField,
  validateScriptFilenameInput,
} from './setupTypes';
import { SETUP_STEP, type SetupIssue } from './setupValidation';

interface SetupWizardSummaryStepProps {
  cfg: ROSSetupConfig;
  issues: SetupIssue[];
  includePortMapping: boolean;
  onToggleIncludePortMapping: (include: boolean) => void;
  pmSelectedCount: number;
  pmTotalCount: number;
  pmBlockersCount: number;
  onGoToPortMapping: () => void;
  onChange: (patch: Partial<ROSSetupConfig>) => void;
  onEditStep: (step: number) => void;
  onShowIssue: (issue: SetupIssue) => void;
}

const ROS_VERSIONS = [
  {
    version: '7.25',
    label: '7.25 及以上（默认）',
    desc: '输出全部参数，包含 SSH known-hosts 校验。',
  },
  {
    version: '7.22',
    label: '7.22 及以上',
    desc: '跳过 SSH known-hosts 校验，其余与 7.25 一致。',
  },
  {
    version: '7.18',
    label: '7.18 及以上',
    desc: '跳过 SSH known-hosts 校验，适合较旧的固件。',
  },
] as const;

const SummaryCard: React.FC<{
  title: string;
  onEdit: () => void;
  children: React.ReactNode;
}> = ({ title, onEdit, children }) => (
  <div className="space-y-2.5 rounded-lg border border-slate-800 bg-slate-950/60 p-3.5 text-xs">
    <div className="flex items-center justify-between gap-2">
      <h3 className="font-semibold text-slate-200">{title}</h3>
      <button
        type="button"
        onClick={onEdit}
        aria-label={`修改${title}`}
        className="inline-flex items-center gap-1 text-[11px] text-sky-300 hover:text-sky-200"
      >
        <Pencil className="h-3 w-3" />
        修改
      </button>
    </div>
    {children}
  </div>
);

const Rows: React.FC<{ rows: [string, React.ReactNode][] }> = ({ rows }) => (
  <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-[11px]">
    {rows.map(([name, value]) => (
      <React.Fragment key={name}>
        <dt className="text-slate-500">{name}</dt>
        <dd className="min-w-0 break-words font-mono text-slate-300">{value}</dd>
      </React.Fragment>
    ))}
  </dl>
);

const Missing: React.FC = () => <span className="text-rose-400">未填写</span>;

export const SetupWizardSummaryStep: React.FC<SetupWizardSummaryStepProps> = ({
  cfg,
  issues,
  includePortMapping,
  onToggleIncludePortMapping,
  pmSelectedCount,
  pmTotalCount,
  pmBlockersCount,
  onGoToPortMapping,
  onChange,
  onEditStep,
  onShowIssue,
}) => {
  const net = previewIPv4Network(
    cfg.subnet,
    cfg.router_ip,
    cfg.dhcp_gateway,
    cfg.dhcp_pool_start,
    cfg.dhcp_pool_end,
  ).calc;
  const targetVer = cfg.target_ros_version || '7.25';
  const scriptFilename = effectiveScriptFilename(cfg);
  const features = listAdvancedFeatures(cfg);
  const wanIface = effectiveWanEthName(cfg);

  const publicPorts: string[] = [];
  if (cfg.enable_services !== false && !(cfg.mgmt_whitelist || '').trim()) {
    if (!cfg.ssh_lan_only) publicPorts.push(`SSH ${cfg.ssh_port}`);
    if (cfg.www_lan_only === false) publicPorts.push(`Web ${cfg.www_port}`);
    if (!cfg.winbox_lan_only) publicPorts.push(`Winbox ${cfg.winbox_port}`);
  }

  const wanRows: [string, React.ReactNode][] =
    (cfg.wan_mode || 'pppoe') === 'dhcp'
      ? [
          ['上网方式', 'DHCP 自动获取'],
          ['外网口', wanIface],
        ]
      : [
          ['上网方式', 'PPPoE 拨号'],
          ['外网口', `${wanIface}（${cfg.pppoe_name}）`],
          ['宽带账号', cfg.pppoe_user.trim() || <Missing />],
          ['宽带密码', cfg.pppoe_password ? '已填写' : <Missing />],
        ];

  return (
    <div className="space-y-4">
      {issues.length > 0 && (
        <div className="space-y-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs">
          <div className="flex items-center gap-1.5 font-medium text-amber-200">
            <AlertTriangle className="h-3.5 w-3.5" />
            生成前还需补全 {issues.length} 项
          </div>
          <ul className="space-y-1">
            {issues.map((issue) => (
              <li key={`${issue.target}:${issue.message}`}>
                <button
                  type="button"
                  onClick={() => onShowIssue(issue)}
                  className="inline-flex items-center gap-1 text-left text-amber-300 underline-offset-2 hover:underline"
                >
                  {issue.message}
                  <ArrowRight className="h-3 w-3 shrink-0" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="grid gap-3 md:grid-cols-2">
        <SummaryCard title="内网与时间" onEdit={() => onEditStep(SETUP_STEP.lan)}>
          <Rows
            rows={[
              ['内网网段', cfg.subnet || <Missing />],
              ['路由器 IP', net?.admin_ip || '—'],
              ['DHCP 范围', net ? `${net.dhcp_range}（租期 ${cfg.lease_time || '1d'}）` : '—'],
              ['终端 DNS', cfg.dhcp_dns?.trim() || '跟随路由器'],
              ['上游 DNS', `${cfg.dns_server}（缓存 ${cfg.dns_cache_size || '10M'}）`],
              ['网桥 / 池名', `${cfg.br_name} / ${cfg.pool_name}`],
              [
                '时区',
                cfg.enable_time_ntp !== false
                  ? `${cfg.time_zone || 'Asia/Shanghai'}（NTP ${cfg.enable_ntp !== false ? '开启' : '关闭'}）`
                  : '不配置',
              ],
            ]}
          />
        </SummaryCard>

        <div className="space-y-3">
          <SummaryCard title="外网接入" onEdit={() => onEditStep(SETUP_STEP.wan)}>
            <Rows rows={wanRows} />
          </SummaryCard>
          <SummaryCard title="管理员账号" onEdit={() => onEditStep(SETUP_STEP.admin)}>
            <Rows
              rows={[
                ['用户名', cfg.admin_user],
                ['密码', cfg.admin_user_password ? '已填写' : <Missing />],
                ['默认 admin', cfg.disable_default_admin !== false ? '禁用' : '保留'],
              ]}
            />
          </SummaryCard>
        </div>
      </div>

      <SummaryCard title={`高级功能（${features.length} 项）`} onEdit={() => onEditStep(SETUP_STEP.advanced)}>
        {features.length === 0 ? (
          <p className="text-[11px] text-slate-500">仅生成基础配置。</p>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {features.map((tag) => (
              <span
                key={tag}
                className="rounded-md border border-slate-700 bg-slate-800/60 px-2 py-0.5 font-mono text-[11px] text-slate-300"
              >
                {tag}
              </span>
            ))}
          </div>
        )}
        {publicPorts.length > 0 && (
          <div className="flex items-start gap-1.5 text-[11px] text-amber-300">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            {publicPorts.join('、')} 端口允许从公网访问；只在内网管理的话，可在「服务端口与访问策略」里改为仅内网。
          </div>
        )}
      </SummaryCard>

      <div className="space-y-4 rounded-lg border border-slate-800 bg-slate-950/60 p-3.5 text-xs">
        <h3 className="font-semibold text-slate-200">脚本选项</h3>

        <div className="space-y-1.5">
          <span id="ros-version-label" className="block text-xs text-slate-300">
            路由器的 RouterOS 版本
          </span>
          <div role="radiogroup" aria-labelledby="ros-version-label" className="grid gap-2 sm:grid-cols-3">
            {ROS_VERSIONS.map((item) => {
              const active = targetVer === item.version;
              return (
                <button
                  key={item.version}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => onChange({ target_ros_version: item.version })}
                  className={`rounded-lg border px-3 py-2 text-left transition ${
                    active
                      ? 'border-sky-500 bg-sky-500/10'
                      : 'border-slate-800 bg-slate-950/40 hover:border-slate-700'
                  }`}
                >
                  <span className={`block text-xs font-medium ${active ? 'text-sky-300' : 'text-slate-300'}`}>
                    {item.label}
                  </span>
                  <span className="mt-0.5 block text-[11px] text-slate-400">{item.desc}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          <SetupField
            name="script_filename"
            label="脚本文件名"
            error={validateScriptFilenameInput(cfg.script_filename) || undefined}
            hint="要换名请在这里改，下载或上传后不要改名"
          >
            {(control) => (
              <input
                {...control}
                value={cfg.script_filename ?? 'setup.rsc'}
                onChange={(e) => onChange({ script_filename: e.target.value })}
                onBlur={() => trimConfigField(cfg, 'script_filename', onChange)}
                placeholder="setup.rsc"
                className={setupInputCls}
              />
            )}
          </SetupField>
          <SetupField name="startup_delay_sec" label="启动延时（秒）" hint="等网口就绪后再执行，0 为不等待">
            {(control) => (
              <input
                {...control}
                type="number"
                min={0}
                max={300}
                value={cfg.startup_delay_sec ?? 10}
                onChange={(e) =>
                  onChange({
                    startup_delay_sec: Math.max(0, Math.min(300, Number(e.target.value) || 0)),
                  })
                }
                className={setupInputCls}
              />
            )}
          </SetupField>
          <label className="flex cursor-pointer items-start gap-2 text-xs text-slate-300 sm:pt-9">
            <input
              type="checkbox"
              checked={cfg.self_delete_script !== false}
              onChange={(e) => onChange({ self_delete_script: e.target.checked })}
              className="mt-0.5 h-3.5 w-3.5 shrink-0 rounded border-slate-600 bg-slate-950 accent-sky-500"
            />
            执行完自动删除脚本（内含明文密码，推荐）
          </label>
        </div>

        {pmTotalCount > 0 && (
          <div className="space-y-1.5 border-t border-slate-800/80 pt-3">
            <label
              className={`flex items-start gap-2 text-xs ${
                pmSelectedCount === 0 ? 'cursor-not-allowed text-slate-500' : 'cursor-pointer text-slate-200'
              }`}
            >
              <input
                type="checkbox"
                disabled={pmSelectedCount === 0}
                checked={includePortMapping && pmSelectedCount > 0}
                onChange={(e) => onToggleIncludePortMapping(e.target.checked)}
                className="mt-0.5 h-3.5 w-3.5 shrink-0 rounded border-slate-600 bg-slate-950 accent-sky-500 disabled:opacity-40"
              />
              <span>
                一并写入端口映射规则（已选 {pmSelectedCount} / {pmTotalCount} 条）
                <span className="mt-0.5 block text-[11px] text-slate-400">
                  {pmSelectedCount === 0
                    ? '当前没有已勾选的映射条目；可前往「端口映射」勾选后再附带。'
                    : '以无清理头、容错包裹的方式附在初始化脚本末尾，不影响基础联网和自删。'}
                </span>
              </span>
            </label>
            {includePortMapping && pmSelectedCount > 0 && pmBlockersCount > 0 && (
              <div className="flex items-center gap-1.5 pl-5 text-[11px] text-amber-300">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                <span>已选端口映射还有 {pmBlockersCount} 处未填完，</span>
                <button
                  type="button"
                  onClick={onGoToPortMapping}
                  className="inline-flex items-center gap-0.5 underline underline-offset-2 hover:text-amber-200"
                >
                  前往「端口映射」补全
                  <ArrowRight className="h-3 w-3" />
                </button>
              </div>
            )}
          </div>
        )}

        <details className="text-[11px] text-slate-400">
          <summary className="cursor-pointer text-slate-300 hover:text-slate-100">为什么下载后不能改名？</summary>
          <p className="mt-1.5 leading-relaxed">
            重置命令和脚本末尾的自删命令都写死了 <code className="text-slate-300">{scriptFilename}</code>
            。改名后，重置时会找不到脚本，路由器停在没有 IP 和账号的空配置，只能接网线用 MAC Winbox
            恢复；脚本也删不掉自己，明文密码会留在路由器里。
          </p>
        </details>
      </div>
    </div>
  );
};
