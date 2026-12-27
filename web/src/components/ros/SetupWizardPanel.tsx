import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ArrowLeft, ArrowRight, FastForward, Play } from 'lucide-react';
import type { ROSSetupConfig, ROSSetupResult } from '../../types/api';
import { scrollToElement } from '../scrollTo';
import { PrimaryButton, SecondaryButton } from '../ui/primitives';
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
  includePortMapping: boolean;
  onToggleIncludePortMapping: (include: boolean) => void;
  pmSelectedCount: number;
  pmTotalCount: number;
  pmBlockersCount: number;
  onGoToPortMapping: () => void;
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
  includePortMapping,
  onToggleIncludePortMapping,
  pmSelectedCount,
  pmTotalCount,
  pmBlockersCount,
  onGoToPortMapping,
  result,
  resultStale,
  generating,
  onGenerate,
  onCopy,
  onDownload,
  onNotify,
}) => {
  const [step, setStep] = useSessionState('ros.setup.step', 0);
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
    if (includePortMapping && pmSelectedCount > 0 && pmBlockersCount > 0) {
      markReviewed(ALL_STEPS);
      setStep(SETUP_STEP.summary);
      onNotify('error', `已勾选的端口映射还有 ${pmBlockersCount} 处未填完，请补全后再生成`);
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
    <div ref={topRef} className="scroll-mt-16 grid grid-cols-1 gap-4 lg:grid-cols-[22rem_minmax(0,1fr)]">
      {/* 左列：步骤条 + 档案 */}
      <div className="space-y-4">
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
      </div>

      {/* 右列：当前步骤表单 + 生成结果 */}
      <div className="min-w-0 space-y-4">
        <section className="gs-card overflow-hidden">
          <div className="space-y-5 p-6">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div>
                <h2 className="text-[15px] font-medium text-[var(--gs-text)]">{STEPS[step].label}</h2>
                <p className="mt-1 text-[13px] text-[var(--gs-text-2)]">{STEPS[step].desc}</p>
              </div>
              <span className="text-[12px] text-[var(--gs-text-3)]">
                第 {step + 1} 步，共 {STEPS.length} 步
              </span>
            </div>

            {step === SETUP_STEP.lan && (
              <>
                <LanDhcpFields cfg={cfg} onChange={onChange} />
                <section className="space-y-2">
                  <h3 className="text-[14px] font-medium text-[var(--gs-text)]">时间</h3>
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
                includePortMapping={includePortMapping}
                onToggleIncludePortMapping={onToggleIncludePortMapping}
                pmSelectedCount={pmSelectedCount}
                pmTotalCount={pmTotalCount}
                pmBlockersCount={pmBlockersCount}
                onGoToPortMapping={onGoToPortMapping}
                onChange={onChange}
                onEditStep={goTo}
                onShowIssue={showIssue}
              />
            )}
          </div>

          <div className="sticky bottom-0 z-10 flex flex-wrap items-center gap-3 border-t border-[var(--gs-divider)] bg-[var(--gs-card)]/95 px-6 py-4 backdrop-blur-md">
            <SecondaryButton disabled={step === 0} onClick={() => goTo(step - 1)}>
              <ArrowLeft className="h-3.5 w-3.5" />
              上一步
            </SecondaryButton>

            <div className="min-w-0 flex-1 text-[12px]" aria-live="polite">
              {shownIssues.length > 0 && (
                <button
                  type="button"
                  onClick={() => showIssue(shownIssues[0])}
                  className="inline-flex max-w-full items-center gap-1.5 text-left text-[var(--gs-warn-text)] hover:opacity-80"
                >
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">
                    还有 {shownIssues.length} 项待补全：{shownIssues[0].message}
                  </span>
                </button>
              )}
            </div>

            {step === SETUP_STEP.admin && (
              <SecondaryButton
                disabled={generating}
                onClick={() => void handleGenerate()}
                title="高级功能保持当前设置，直接生成脚本"
              >
                <FastForward className="h-3.5 w-3.5" />
                直接生成
              </SecondaryButton>
            )}
            {isLast ? (
              <PrimaryButton disabled={generating} onClick={() => void handleGenerate()}>
                <Play className="h-3.5 w-3.5" />
                {generating
                  ? '生成中...'
                  : `${result ? '重新生成' : '生成'} ${effectiveScriptFilename(cfg)}`}
              </PrimaryButton>
            ) : (
              <PrimaryButton onClick={handleNext}>
                下一步
                <ArrowRight className="h-3.5 w-3.5" />
              </PrimaryButton>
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
    </div>
  );
};
