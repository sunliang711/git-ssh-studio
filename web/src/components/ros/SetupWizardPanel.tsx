import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ArrowLeft, ArrowRight, FastForward, Play } from 'lucide-react';
import type { ROSSetupConfig, ROSSetupResult } from '../../types/api';
import { scrollToElement } from '../scrollTo';
import { useSessionState } from '../useSessionState';
import { AdminFields, LanDhcpFields, TimeNTPFields, WanFields } from './SetupBasicFields';
import { SetupStepper } from './SetupStepper';
import { listAdvancedFeatures } from './setupSummary';
import { effectiveScriptFilename } from './setupTypes';
import { SETUP_STEP, collectSetupIssues, setupTargetId, type SetupIssue } from './setupValidation';
import { SetupWizardAdvancedStep } from './SetupWizardAdvancedStep';
import { SetupWizardOutputCard } from './SetupWizardOutputCard';
import { SetupWizardSummaryStep } from './SetupWizardSummaryStep';

interface SetupWizardPanelProps {
  cfg: ROSSetupConfig;
  onChange: (patch: Partial<ROSSetupConfig>) => void;
  result: ROSSetupResult | null;
  resultStale: boolean;
  generating: boolean;
  onGenerate: () => Promise<boolean>;
  onCopy: (text: string, label: string) => void;
  onDownload: (filename: string, content: string) => void;
  onNotify: (tone: 'ok' | 'error', text: string) => void;
}

const STEPS = [
  { label: '内网与时间', desc: '设置内网网段、DHCP 地址池、DNS 和系统时间。' },
  { label: '外网接入', desc: '选择上网方式，并指定外网线插在哪个网口。' },
  { label: '管理员账号', desc: '新建一个拥有完整权限的管理员，用来替代默认的 admin。' },
  { label: '高级功能', desc: '默认值已可直接使用，按需开关即可；点标题展开参数。' },
  { label: '核对与生成', desc: '确认下面的配置无误后生成脚本。' },
];

const ALL_STEPS = STEPS.map((_, id) => id);

export const SetupWizardPanel: React.FC<SetupWizardPanelProps> = ({
  cfg,
  onChange,
  result,
  resultStale,
  generating,
  onGenerate,
  onCopy,
  onDownload,
  onNotify,
}) => {
  const [step, setStep] = useSessionState('ros.setup.step', 0);
  // Steps the user has already been through; only these show missing-field errors.
  const [reviewed, setReviewed] = useSessionState<number[]>('ros.setup.reviewed', []);
  const [focusRequest, setFocusRequest] = useState<{ target: string } | null>(null);
  const [outputSeq, setOutputSeq] = useState(0);
  const topRef = useRef<HTMLDivElement>(null);
  const outputRef = useRef<HTMLDivElement>(null);

  const issues = useMemo(() => collectSetupIssues(cfg), [cfg]);
  const stepIssues = issues.filter((i) => i.step === step);
  const shownIssues = reviewed.includes(step) ? stepIssues : [];
  const fieldErrors = Object.fromEntries(shownIssues.map((i) => [i.target, i.message]));

  const markReviewed = (ids: number[]) =>
    setReviewed((prev) => Array.from(new Set([...prev, ...ids])));

  const goTo = (next: number) => {
    // The summary lists everything that is missing, so all earlier steps count as reviewed.
    markReviewed(next === SETUP_STEP.summary ? ALL_STEPS.slice(0, -1) : [step]);
    setStep(next);
    const top = topRef.current;
    if (top && top.getBoundingClientRect().top < 0) scrollToElement(top);
  };

  const showIssue = (issue: SetupIssue) => {
    markReviewed([step, issue.step]);
    setStep(issue.step);
    setFocusRequest({ target: issue.target });
  };

  useEffect(() => {
    if (!focusRequest) return;
    const el = document.getElementById(setupTargetId(focusRequest.target));
    scrollToElement(el, 'center');
    el?.focus({ preventScroll: true });
  }, [focusRequest]);

  useEffect(() => {
    if (outputSeq > 0) scrollToElement(outputRef.current);
  }, [outputSeq]);

  const handleNext = () => {
    if (stepIssues.length > 0) showIssue(stepIssues[0]);
    else goTo(step + 1);
  };

  const handleGenerate = async () => {
    if (issues.length > 0) {
      markReviewed(ALL_STEPS);
      showIssue(issues[0]);
      return;
    }
    markReviewed(ALL_STEPS);
    setStep(SETUP_STEP.summary);
    if (await onGenerate()) setOutputSeq((n) => n + 1);
  };

  const briefs = [
    cfg.subnet || '未填网段',
    (cfg.wan_mode || 'pppoe') === 'dhcp' ? 'DHCP 自动获取' : 'PPPoE 拨号',
    cfg.admin_user || '未填用户名',
    `${listAdvancedFeatures(cfg).length} 项已启用`,
    result ? (resultStale ? '脚本已过期' : '脚本已生成') : '待生成',
  ];
  const isLast = step === SETUP_STEP.summary;

  return (
    <div ref={topRef} className="scroll-mt-16 space-y-4">
      <SetupStepper
        current={step}
        onSelect={goTo}
        steps={STEPS.map((item, id) => ({
          id,
          label: item.label,
          brief: briefs[id],
          issueCount: issues.filter((i) => i.step === id).length,
          reviewed:
            id === SETUP_STEP.summary
              ? Boolean(result) && !resultStale
              : reviewed.includes(id),
        }))}
      />

      <section className="rounded-xl border border-slate-800 bg-slate-900/60">
        <div className="space-y-5 p-5">
          <div>
            <h2 className="text-base font-semibold text-slate-100">{STEPS[step].label}</h2>
            <p className="mt-1 text-xs text-slate-400">{STEPS[step].desc}</p>
          </div>

          {step === SETUP_STEP.lan && (
            <>
              <LanDhcpFields cfg={cfg} onChange={onChange} />
              <section className="space-y-2">
                <h3 className="text-sm font-medium text-slate-200">时间</h3>
                <TimeNTPFields cfg={cfg} onChange={onChange} />
              </section>
            </>
          )}
          {step === SETUP_STEP.wan && <WanFields cfg={cfg} onChange={onChange} errors={fieldErrors} />}
          {step === SETUP_STEP.admin && (
            <AdminFields cfg={cfg} onChange={onChange} errors={fieldErrors} />
          )}
          {step === SETUP_STEP.advanced && (
            <SetupWizardAdvancedStep
              cfg={cfg}
              onChange={onChange}
              onNotify={onNotify}
              issues={shownIssues}
            />
          )}
          {isLast && (
            <SetupWizardSummaryStep
              cfg={cfg}
              issues={issues}
              onChange={onChange}
              onDownload={onDownload}
              onEditStep={goTo}
              onShowIssue={showIssue}
            />
          )}
        </div>

        {/* Always reachable, however long the current step is. */}
        <div className="sticky bottom-0 z-10 flex flex-wrap items-center gap-3 rounded-b-xl border-t border-slate-800 bg-slate-900/95 px-5 py-3 backdrop-blur-md">
          <button
            type="button"
            disabled={step === 0}
            onClick={() => goTo(step - 1)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs text-slate-200 hover:bg-slate-700 disabled:opacity-40"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            上一步
          </button>

          <div className="min-w-0 flex-1 text-xs" aria-live="polite">
            {shownIssues.length > 0 ? (
              <button
                type="button"
                onClick={() => showIssue(shownIssues[0])}
                className="inline-flex max-w-full items-center gap-1.5 text-left text-amber-300 hover:text-amber-200"
              >
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">
                  还有 {shownIssues.length} 项待补全：{shownIssues[0].message}
                </span>
              </button>
            ) : (
              <span className="whitespace-nowrap text-slate-500">
                第 {step + 1} / {STEPS.length} 步
              </span>
            )}
          </div>

          {step === SETUP_STEP.admin && (
            <button
              type="button"
              disabled={generating}
              onClick={() => void handleGenerate()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs text-slate-200 hover:bg-slate-700 disabled:opacity-50"
              title="高级功能保持当前设置，直接生成脚本"
            >
              <FastForward className="h-3.5 w-3.5" />
              不改高级功能，直接生成
            </button>
          )}
          {isLast ? (
            <button
              type="button"
              disabled={generating}
              onClick={() => void handleGenerate()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-4 py-2 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-50"
            >
              <Play className="h-3.5 w-3.5" />
              {generating
                ? '生成中...'
                : `${result ? '重新生成' : '生成'} ${effectiveScriptFilename(cfg)}`}
            </button>
          ) : (
            <button
              type="button"
              onClick={handleNext}
              className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-4 py-2 text-xs font-medium text-white hover:bg-sky-500"
            >
              下一步
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </section>

      {isLast && result && (
        <div ref={outputRef} className="scroll-mt-16">
          <SetupWizardOutputCard
            result={result}
            stale={resultStale}
            generating={generating}
            onRegenerate={() => void handleGenerate()}
            onCopy={onCopy}
            onDownload={onDownload}
            onNotify={onNotify}
          />
        </div>
      )}
    </div>
  );
};
