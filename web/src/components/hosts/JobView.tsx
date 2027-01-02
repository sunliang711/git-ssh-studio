import React, { useEffect, useRef, useState } from 'react';
import { CheckCircle2, XCircle } from 'lucide-react';
import { remoteApi } from '../../api/client';
import type { Job } from '../../types/remote';
import { formatTime } from '../formatTime';
import { StatusBadge } from '../StatusBadge';
import { formatRevision, formatSeconds, formatValue, isActive, JOB_STATE } from './format';
import { ChangeTable, CodeBlock, Notice, SubTitle } from './parts';

const POLL_MS = 1000;
/** 页面只显示日志的最后一部分，完整内容在记录目录中。 */
const SHOWN_LOG = 200_000;

const sleep = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));

/** 核对结果里的值不带类型，是否以外的原样显示。 */
const checked = (value: string) => formatValue(value === 'true' || value === 'false' ? 'bool' : 'text', value);

/** 跟随一个任务：执行中定时读取状态和新日志，结束后停止。 */
function useJob(id: string) {
  const [job, setJob] = useState<Job | null>(null);
  const [log, setLog] = useState({ text: '', cut: false });
  const [error, setError] = useState('');

  useEffect(() => {
    let stale = false;
    setJob(null);
    setLog({ text: '', cut: false });
    setError('');
    const follow = async () => {
      let offset = 0;
      for (;;) {
        try {
          // 先取状态再取日志：状态显示已结束时，日志已经完整。
          const current = await remoteApi.getJob(id);
          for (let more = true; more; ) {
            const part = await remoteApi.getJobLog(id, offset);
            // 已经换成别的任务，不能把日志接到它后面。
            if (stale) return;
            offset = part.next;
            more = part.more;
            if (part.text) {
              setLog((prev) => {
                const text = prev.text + part.text;
                return { text: text.slice(-SHOWN_LOG), cut: prev.cut || text.length > SHOWN_LOG };
              });
            }
          }
          if (stale) return;
          setJob(current);
          setError('');
          if (!isActive(current.state)) return;
        } catch (err) {
          if (stale) return;
          setError((err as Error).message);
        }
        await sleep(POLL_MS);
        if (stale) return;
      }
    };
    void follow();
    return () => {
      stale = true;
    };
  }, [id]);

  return { job, log, error };
}

/** 一个任务的进度、结果和日志，执行面板和执行记录共用。 */
export const JobView: React.FC<{ id: string; onFinished?: () => void }> = ({ id, onFinished }) => {
  const { job, log, error } = useJob(id);
  const logRef = useRef<HTMLPreElement>(null);
  const finished = job !== null && !isActive(job.state);
  const finishedRef = useRef(onFinished);
  finishedRef.current = onFinished;

  useEffect(() => {
    if (finished) finishedRef.current?.();
  }, [finished]);

  // 停在底部时跟着新日志滚动；往上翻看时不打扰。
  useEffect(() => {
    const el = logRef.current;
    if (el && el.scrollHeight - el.scrollTop - el.clientHeight < 200) el.scrollTop = el.scrollHeight;
  }, [log.text]);

  if (!job) return <Notice tone={error ? 'error' : 'info'}>{error || '正在读取任务…'}</Notice>;

  const state = JOB_STATE[job.state];
  const end = job.finished_at ? new Date(job.finished_at) : new Date();
  const seconds = Math.max(0, Math.round((end.getTime() - new Date(job.created_at).getTime()) / 1000));
  const input = job.input.filter((v) => v.value !== '');
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[13px] text-[var(--gs-text-2)]">
        <StatusBadge tone={state.tone}>{state.label}</StatusBadge>
        <span>{formatTime(job.created_at)} 开始</span>
        <span>{finished ? `用时 ${formatSeconds(seconds)}` : `已执行 ${formatSeconds(seconds)}`}</span>
        {job.exit_code !== undefined && <span>退出码 {job.exit_code}</span>}
      </div>

      {error && <Notice tone="error">{error}</Notice>}
      {job.error && <Notice tone={job.state === 'unverified' ? 'warn' : 'error'}>{job.error}</Notice>}
      {job.notice && <Notice tone="warn">{job.notice}</Notice>}
      {!finished && <Notice tone="info">任务在远程主机上独立运行，关闭页面或断开网络都不会中断它。</Notice>}

      {job.checks.length > 0 && (
        <section className="space-y-2">
          <SubTitle>结果核对</SubTitle>
          <ul className="space-y-1 text-[13px]">
            {job.checks.map((c, i) => (
              <li key={i} className="flex items-start gap-2">
                {c.passed ? (
                  <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--gs-ok-text)]" />
                ) : (
                  <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--gs-danger-text)]" />
                )}
                <span className="min-w-0 break-words text-[var(--gs-text)]">
                  {c.label}: {c.passed ? checked(c.got) : `应为 ${checked(c.want)}，实际为 ${checked(c.got)}`}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {job.changes.length > 0 && finished && (
        <section className="space-y-2">
          <SubTitle>前后状态</SubTitle>
          <ChangeTable changes={job.changes} after="执行后" />
        </section>
      )}

      <section className="space-y-2">
        <SubTitle>日志</SubTitle>
        {(log.cut || job.log_truncated) && (
          <p className="text-[12px] text-[var(--gs-text-3)]">
            {job.log_truncated ? '日志过长，只保存了一部分。' : '只显示最后一部分。'}
          </p>
        )}
        <pre
          ref={logRef}
          tabIndex={0}
          aria-label="任务日志"
          className="max-h-80 min-h-24 overflow-auto rounded-[12px] bg-[var(--gs-workspace)] p-3 font-mono text-[12px] leading-5 whitespace-pre-wrap break-all text-[var(--gs-text-2)]"
        >
          {log.text || (finished ? '没有输出' : '等待输出…')}
        </pre>
      </section>

      <details className="text-[13px] text-[var(--gs-text-2)]">
        <summary className="cursor-pointer text-[12px] font-medium text-[var(--gs-text-3)]">参数和脚本版本</summary>
        <div className="mt-2 space-y-2">
          {input.length > 0 && (
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1">
              {input.map((v) => (
                <React.Fragment key={v.label}>
                  <dt>{v.label}</dt>
                  <dd className="font-mono break-all text-[var(--gs-text)]">{formatValue(v.type, v.value)}</dd>
                </React.Fragment>
              ))}
            </dl>
          )}
          <CodeBlock>{job.commands.join('\n')}</CodeBlock>
          <ScriptVersion files={job.files} revision={job.revision} />
        </div>
      </details>
    </div>
  );
};

export const ScriptVersion: React.FC<Pick<Job, 'files' | 'revision'>> = ({ files, revision }) => (
  <div className="space-y-1 text-[12px] text-[var(--gs-text-3)]">
    <div>工具目录版本: {formatRevision(revision)}</div>
    {files.map((f) => (
      <div key={f.name} className="font-mono break-all">
        {f.name} {f.sha256}
      </div>
    ))}
  </div>
);
