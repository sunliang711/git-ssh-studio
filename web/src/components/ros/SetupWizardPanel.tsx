import React, { useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  FastForward,
  Play,
} from 'lucide-react';
import type { ROSSetupConfig, ROSSetupResult } from '../../types/api';
import { AdminFields, LanDhcpFields, TimeNTPFields, WanFields } from './SetupBasicFields';
import { SetupWizardAdvancedStep } from './SetupWizardAdvancedStep';
import { SetupWizardOutputCard } from './SetupWizardOutputCard';
import { SetupWizardSummaryStep } from './SetupWizardSummaryStep';
import {
  effectiveScriptFilename,
  previewIPv4Network,
  validateScriptFilenameInput,
} from './setupTypes';

interface SetupWizardPanelProps {
  cfg: ROSSetupConfig;
  onChange: (patch: Partial<ROSSetupConfig>) => void;
  result: ROSSetupResult | null;
  generating: boolean;
  onGenerate: () => Promise<boolean>;
  onCopy: (text: string, label: string) => void;
  onDownload: (filename: string, content: string) => void;
  onNotify: (tone: 'ok' | 'error', text: string) => void;
}

const STEPS = [
  { id: 0, label: '内网、DHCP 与时间', tag: '基础' },
  { id: 1, label: '外网接入 (WAN)', tag: '基础' },
  { id: 2, label: '管理员账号', tag: '基础' },
  { id: 3, label: '高级选装包', tag: '高级' },
  { id: 4, label: '汇总与生成', tag: '交付' },
];

export const SetupWizardPanel: React.FC<SetupWizardPanelProps> = ({
  cfg,
  onChange,
  result,
  generating,
  onGenerate,
  onCopy,
  onDownload,
  onNotify,
}) => {
  const [step, setStep] = useState(0);
  const netPreview = previewIPv4Network(
    cfg.subnet,
    cfg.router_ip,
    cfg.dhcp_gateway,
    cfg.dhcp_pool_start,
    cfg.dhcp_pool_end,
  );
  const wanMode = cfg.wan_mode || 'pppoe';

  const validateStep = (targetStep: number): string | null => {
    if (targetStep === 0 && !netPreview.calc) {
      return netPreview.error || '请填写有效的 IPv4 网段';
    }
    if (targetStep === 1 && wanMode === 'pppoe') {
      if (!cfg.pppoe_user.trim()) return 'PPPoE 模式下请填写宽带用户名';
      if (!cfg.pppoe_password) return 'PPPoE 模式下请填写宽带密码';
    }
    if (targetStep === 2) {
      if (!cfg.admin_user_password) return '请先填写管理员密码';
    }
    if (targetStep === 3) {
      if (cfg.enable_email && (!cfg.email_host.trim() || !cfg.email_user.trim() || !cfg.email_password)) {
        return '已开启 Email 通知，请补全 SMTP 服务器、发件邮箱和授权码';
      }
      if (cfg.enable_backup) {
        if (!(cfg.backup_email_to || '').trim() && !(cfg.email_from || '').trim() && !cfg.email_user.trim()) {
          return '已开启自动备份，请填写备份收件邮箱、发件人地址或发件邮箱';
        }
        if (cfg.backup_encrypt && !cfg.backup_password) {
          return '已开启 .backup 加密，请填写备份加密密码';
        }
      }
      if (cfg.enable_cf_ddns) {
        if (!(cfg.cf_ddns_domain || '').trim()) {
          return '已开启 Cloudflare DDNS，请填写完整域名';
        }
        if (cfg.cf_ddns_record_v4 === false && cfg.cf_ddns_record_v6 === false) {
          return 'Cloudflare DDNS 至少需启用 IPv4 (A) 或 IPv6 (AAAA) 之一';
        }
      }
      if (cfg.enable_ssh_config && (cfg.ssh_public_key || '').includes('\n')) {
        return 'SSH 公钥必须为单行 OpenSSH 格式';
      }
      if (cfg.enable_lan_routes) {
        for (const r of cfg.lan_routes || []) {
          if (!r.dst_address.trim() || !r.gateway.trim()) {
            return '已开启旁路路由，请补全每条路由的目标网段与下一跳网关';
          }
        }
        for (const sr of cfg.static_routes || []) {
          if (!sr.dst_address.trim() || !sr.gateway.trim()) {
            return '已添加自定义静态路由，请补全每条路由的目标网段与网关';
          }
        }
      }
    }
    if (targetStep === 4) {
      const fnErr = validateScriptFilenameInput(cfg.script_filename);
      if (fnErr) return fnErr;
    }
    return null;
  };

  const handleNext = () => {
    const err = validateStep(step);
    if (err) {
      onNotify('error', err);
      return;
    }
    setStep((s) => Math.min(STEPS.length - 1, s + 1));
  };

  const handleSkipAdvancedAndGenerate = async () => {
    for (const s of [0, 1, 2]) {
      const err = validateStep(s);
      if (err) {
        setStep(s);
        onNotify('error', err);
        return;
      }
    }
    setStep(4);
    await onGenerate();
  };

  const handleRunGenerate = async () => {
    for (const s of [0, 1, 2, 3, 4]) {
      const err = validateStep(s);
      if (err) {
        setStep(s);
        onNotify('error', err);
        return;
      }
    }
    await onGenerate();
  };

  return (
    <div className="space-y-5">
      {/* Stepper bar */}
      <nav className="grid gap-2 rounded-xl border border-slate-800 bg-slate-900/60 p-3 sm:grid-cols-5">
        {STEPS.map((item) => {
          const active = item.id === step;
          const passed = item.id < step;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setStep(item.id)}
              className={`flex items-center gap-2.5 rounded-lg border px-3 py-2 text-left transition ${
                active
                  ? 'border-sky-500 bg-sky-500/15 text-slate-100'
                  : passed
                    ? 'border-slate-800 bg-slate-950/60 text-slate-200 hover:border-slate-700'
                    : 'border-slate-800/60 bg-slate-950/30 text-slate-400 hover:border-slate-700 hover:text-slate-200'
              }`}
            >
              <span
                className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${
                  active
                    ? 'bg-sky-500 text-white'
                    : passed
                      ? 'bg-emerald-500/20 text-emerald-300'
                      : 'bg-slate-800 text-slate-400'
                }`}
              >
                {passed ? <Check className="h-3.5 w-3.5" /> : item.id + 1}
              </span>
              <div className="min-w-0">
                <div className="truncate text-xs font-medium">{item.label}</div>
                <div className="text-[10px] text-slate-500">{item.tag}</div>
              </div>
            </button>
          );
        })}
      </nav>

      {/* Step body */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-5 space-y-5">
        {step === 0 && (
          <>
            <div>
              <h2 className="text-base font-semibold text-slate-100">第 1 步 · 内网、DHCP 与时间（基础）</h2>
              <p className="mt-1 text-xs text-slate-400">
                配置局域网网段、DNS、DHCP 地址池范围与租期、WAN 物理口号，以及系统时区和 NTP 自动对时。
              </p>
            </div>
            <LanDhcpFields cfg={cfg} onChange={onChange} />
            <div className="rounded-xl border border-slate-800 bg-slate-950/40 p-4 space-y-2">
              <div className="text-xs font-semibold text-slate-200">时区与 NTP 对时</div>
              <TimeNTPFields cfg={cfg} onChange={onChange} />
            </div>
          </>
        )}

        {step === 1 && (
          <>
            <div>
              <h2 className="text-base font-semibold text-slate-100">第 2 步 · 外网接入 WAN（基础）</h2>
              <p className="mt-1 text-xs text-slate-400">
                选择 RouterOS 的上网方式：光猫桥接选 PPPoE 拨号，光猫/上级路由已拨号选 DHCP 客户端。
              </p>
            </div>
            <WanFields cfg={cfg} onChange={onChange} />
          </>
        )}

        {step === 2 && (
          <>
            <div>
              <h2 className="text-base font-semibold text-slate-100">第 3 步 · 管理员账号（基础）</h2>
              <p className="mt-1 text-xs text-slate-400">
                创建拥有完整权限的管理账号并禁用默认 admin；至此基础配置已全部完成。
              </p>
            </div>
            <AdminFields cfg={cfg} onChange={onChange} />
          </>
        )}

        {step === 3 && (
          <SetupWizardAdvancedStep cfg={cfg} onChange={onChange} onNotify={onNotify} />
        )}

        {step === 4 && (
          <SetupWizardSummaryStep
            cfg={cfg}
            netCalc={netPreview.calc}
            generating={generating}
            onChange={onChange}
            onDownload={onDownload}
            onGenerate={() => void handleRunGenerate()}
          />
        )}

        {/* Wizard footer navigation */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-800 pt-4">
          <button
            type="button"
            disabled={step === 0}
            onClick={() => setStep((s) => Math.max(0, s - 1))}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs text-slate-200 hover:bg-slate-700 disabled:opacity-40"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            上一步
          </button>

          <div className="flex flex-wrap items-center gap-2">
            {step === 2 && (
              <button
                type="button"
                disabled={generating}
                onClick={() => void handleSkipAdvancedAndGenerate()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3.5 py-2 text-xs font-medium text-emerald-200 hover:bg-emerald-500/20 disabled:opacity-50"
              >
                <FastForward className="h-3.5 w-3.5" />
                跳过高级，直接生成
              </button>
            )}
            {step < STEPS.length - 1 ? (
              <button
                type="button"
                onClick={handleNext}
                className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-4 py-2 text-xs font-medium text-white hover:bg-sky-500"
              >
                下一步
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            ) : (
              <button
                type="button"
                disabled={generating}
                onClick={() => void handleRunGenerate()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-4 py-2 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-50"
              >
                <Play className="h-3.5 w-3.5" />
                {generating ? '生成中...' : `重新生成 ${effectiveScriptFilename(cfg)}`}
              </button>
            )}
          </div>
        </div>
      </section>

      {result && (
        <SetupWizardOutputCard
          result={result}
          onCopy={onCopy}
          onDownload={onDownload}
          onNotify={onNotify}
        />
      )}
    </div>
  );
};
