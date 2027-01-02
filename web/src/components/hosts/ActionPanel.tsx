import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, X } from 'lucide-react';
import { RefusedError, SessionLostError, remoteApi } from '../../api/client';
import type { HostStatus, Plan, Tool, ToolAction, ToolParam } from '../../types/remote';
import { inputClass } from '../controls';
import { Modal } from '../Modal';
import { PrimaryButton, SecondaryButton } from '../ui/primitives';
import { JobView, ScriptVersion } from './JobView';
import { ChangeTable, CodeBlock, Notice, PasswordForm, SubTitle } from './parts';

export interface ActionTarget {
  host: HostStatus;
  tool: Tool;
  action: ToolAction;
  /** 表格行动作选中的行，只含识别列。 */
  row: Record<string, string>;
}

type Step = { name: 'params' } | { name: 'preview'; plan: Plan } | { name: 'progress'; jobId: string };

const STEPS: [Step['name'], string][] = [
  ['params', '参数'],
  ['preview', '预览'],
  ['progress', '进度'],
];

const BOOL_OPTIONS = [
  { value: 'true', label: '是' },
  { value: 'false', label: '否' },
];

/** 只能从中选择的值，可以随意填写时为 null。 */
const optionsOf = (p: ToolParam) =>
  p.type === 'bool' ? BOOL_OPTIONS : p.type === 'select' ? (p.options ?? []) : null;

function initialParams({ host, tool, action }: ActionTarget): Record<string, string> {
  const values = host.tools[tool.id]?.values ?? {};
  return Object.fromEntries(
    action.params.map((p) => {
      const options = optionsOf(p);
      const allowed = (v?: string) => (v && (!options || options.some((o) => o.value === v)) ? v : '');
      return [p.name, allowed(p.current && values[p.current]) || allowed(p.default)];
    }),
  );
}

const ParamInput: React.FC<{ param: ToolParam; value: string; onChange: (v: string) => void }> = ({
  param,
  value,
  onChange,
}) => {
  const options = optionsOf(param);
  return (
    <label className="block space-y-1.5">
      <span className="text-[12px] font-medium text-[var(--gs-text-2)]">
        {param.label}
        {param.required && <span className="text-[var(--gs-danger-text)]"> *</span>}
      </span>
      {options ? (
        <select value={value} onChange={(e) => onChange(e.target.value)} className={inputClass}>
          <option value="" disabled={param.required}>
            {param.required ? '请选择' : '不设置'}
          </option>
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label || o.value}
            </option>
          ))}
        </select>
      ) : (
        <input
          type={param.secret ? 'password' : 'text'}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          autoComplete="off"
          spellCheck={false}
          placeholder={param.type === 'size' ? '例如 500M 或 2G' : undefined}
          className={inputClass}
        />
      )}
      {param.help && <span className="block text-[12px] text-[var(--gs-text-3)]">{param.help}</span>}
    </label>
  );
};

/** 执行面板：填写参数、核对预览、查看进度。关闭面板不影响已经开始的任务。 */
export const ActionPanel: React.FC<{
  target: ActionTarget;
  onStarted: () => void;
  onFinished: () => void;
  onClose: () => void;
}> = ({ target, onStarted, onFinished, onClose }) => {
  const { host, tool, action, row } = target;
  const [params, setParams] = useState(() => initialParams(target));
  const [step, setStep] = useState<Step>({ name: 'params' });
  const [askPassword, setAskPassword] = useState(action.root && host.privilege === 'password');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // 预览失效后只能重新预览。
  const [stale, setStale] = useState(false);

  const preview = useCallback(
    async (password: string) => {
      setBusy(true);
      setError('');
      try {
        const plan = await remoteApi.createPlan({
          host: host.alias,
          tool: tool.id,
          action: action.id,
          params,
          row,
          sudo_password: password,
        });
        setConfirm('');
        setStale(false);
        setStep({ name: 'preview', plan });
      } catch (err) {
        if (err instanceof RefusedError && err.code === 'password_required') setAskPassword(true);
        setError((err as Error).message);
      } finally {
        setBusy(false);
      }
    },
    [host.alias, tool.id, action.id, params, row],
  );

  // 没有要填的内容时直接预览。
  const skipped = useRef(false);
  useEffect(() => {
    if (skipped.current || action.params.length > 0 || askPassword) return;
    skipped.current = true;
    void preview('');
  }, [action.params.length, askPassword, preview]);

  const start = async (plan: Plan, password: string) => {
    setBusy(true);
    setError('');
    try {
      const job = await remoteApi.startJob({ plan_id: plan.id ?? '', confirm, sudo_password: password });
      setStep({ name: 'progress', jobId: job.id });
      onStarted();
    } catch (err) {
      const code = err instanceof RefusedError ? err.code : '';
      // 会话失效或连不上服务时，预览还在，可以再试。万一其实已经执行，服务端不会执行第二次。
      const unreached = err instanceof SessionLostError || err instanceof TypeError;
      if (code === 'password_required') setStep({ name: 'preview', plan: { ...plan, needs_password: true } });
      else if (!unreached && code !== 'sudo_failed' && code !== 'confirm' && code !== 'busy') setStale(true);
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const missing = action.params.some((p) => p.required && !params[p.name]);
  const rowText = Object.values(row).join(' ');
  return (
    <Modal>
      <div className="flex max-h-[88vh] w-full max-w-2xl flex-col rounded-[24px] border border-[var(--gs-border)] bg-[var(--gs-card)] shadow-[var(--gs-shadow-pop)]">
        <header className="flex items-start justify-between gap-3 px-6 pt-5">
          <div className="min-w-0">
            <h3 className="truncate text-[16px] font-medium text-[var(--gs-text)]">
              {action.title}
              {rowText && ` · ${rowText}`}
            </h3>
            <p className="mt-0.5 truncate text-[12px] text-[var(--gs-text-3)]">
              {host.alias} · {tool.title}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="rounded-full p-1.5 text-[var(--gs-text-3)] hover:bg-[var(--gs-input)] hover:text-[var(--gs-text)]"
          >
            <X className="h-4 w-4" />
          </button>
        </header>
        <ol className="flex gap-4 border-b border-[var(--gs-divider)] px-6 pt-3 text-[13px]">
          {STEPS.map(([name, label], i) => (
            <li
              key={name}
              aria-current={step.name === name ? 'step' : undefined}
              className={`border-b-2 pb-2 ${
                step.name === name
                  ? 'border-[var(--gs-blue)] font-medium text-[var(--gs-text)]'
                  : 'border-transparent text-[var(--gs-text-3)]'
              }`}
            >
              {i + 1}. {label}
            </li>
          ))}
        </ol>

        {/* 不随内容滚动：出错时输入框通常在底部。 */}
        {error && (
          <div role="alert" className="px-6 pt-4">
            <Notice tone="error">{error}</Notice>
          </div>
        )}
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-6 py-5">

          {step.name === 'params' && (
            <>
              {action.params.map((p) => (
                <ParamInput
                  key={p.name}
                  param={p}
                  value={params[p.name]}
                  onChange={(v) => setParams((prev) => ({ ...prev, [p.name]: v }))}
                />
              ))}
              {askPassword ? (
                <PasswordForm
                  label={`${host.host?.user ?? ''} 的 sudo 密码，用于读取状态`}
                  submit={busy ? '正在预览…' : '预览'}
                  busy={busy}
                  disabled={missing}
                  onSubmit={(password) => void preview(password)}
                />
              ) : (
                <div className="flex justify-end">
                  <PrimaryButton disabled={busy || missing} onClick={() => void preview('')}>
                    {busy ? '正在预览…' : '预览'}
                  </PrimaryButton>
                </div>
              )}
            </>
          )}

          {step.name === 'preview' && (
            <PlanView plan={step.plan}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <SecondaryButton
                  disabled={busy}
                  onClick={() => {
                    setError('');
                    if (action.params.length === 0 && !askPassword) void preview('');
                    else setStep({ name: 'params' });
                  }}
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  {action.params.length > 0 ? '修改参数' : '重新预览'}
                </SecondaryButton>
                {step.plan.id && !stale && !step.plan.needs_password && (
                  <PrimaryButton
                    disabled={busy || (step.plan.risk === 'danger' && confirm !== host.alias)}
                    onClick={() => void start(step.plan, '')}
                  >
                    {busy ? '正在启动…' : '执行'}
                  </PrimaryButton>
                )}
              </div>
              {step.plan.id && !stale && step.plan.risk === 'danger' && (
                <label className="block space-y-1.5">
                  <span className="text-[12px] font-medium text-[var(--gs-text-2)]">输入主机名 {host.alias} 确认</span>
                  <input
                    value={confirm}
                    onChange={(e) => setConfirm(e.target.value)}
                    autoComplete="off"
                    spellCheck={false}
                    className={inputClass}
                  />
                </label>
              )}
              {step.plan.id && !stale && step.plan.needs_password && (
                <PasswordForm
                  label="再次输入 sudo 密码，用于执行"
                  submit={busy ? '正在启动…' : '执行'}
                  busy={busy}
                  disabled={step.plan.risk === 'danger' && confirm !== host.alias}
                  onSubmit={(password) => void start(step.plan, password)}
                />
              )}
            </PlanView>
          )}

          {step.name === 'progress' && <JobView id={step.jobId} onFinished={onFinished} />}
        </div>
      </div>
    </Modal>
  );
};

const PlanView: React.FC<{ plan: Plan; children: React.ReactNode }> = ({ plan, children }) => {
  const failed = plan.preview !== undefined && plan.preview.exit_code !== 0;
  return (
    <>
      {plan.issues.map((i) => (
        <Notice key={i.message} tone={i.level === 'block' ? 'error' : 'warn'}>
          {i.level === 'block' ? `不能执行: ${i.message}` : i.message}
        </Notice>
      ))}
      {failed && <Notice tone="error">脚本在预览时报错，不能执行。原因见下方输出。</Notice>}
      {plan.warning && plan.id && <Notice tone="warn">{plan.warning}</Notice>}
      {plan.changes.length > 0 && (
        <section className="space-y-2">
          <SubTitle>要做的改动</SubTitle>
          <ChangeTable changes={plan.changes} after="改为" />
        </section>
      )}
      <section className="space-y-2">
        <SubTitle>要执行的命令</SubTitle>
        <CodeBlock>{plan.commands.join('\n')}</CodeBlock>
      </section>
      {plan.preview && (
        <section className="space-y-2">
          <SubTitle>预览输出</SubTitle>
          <CodeBlock className="max-h-64">{plan.preview.output || '没有输出'}</CodeBlock>
        </section>
      )}
      <ScriptVersion files={plan.files} revision={plan.revision} />
      {children}
    </>
  );
};
