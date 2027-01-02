import React, { useMemo, useState } from 'react';
import { RefreshCw, Trash2 } from 'lucide-react';
import { remoteApi } from '../api/client';
import { EmptyHint, inputClass, SmallButton } from '../components/controls';
import { formatTime } from '../components/formatTime';
import { HeaderActions } from '../components/HeaderActions';
import { isActive, JOB_STATE } from '../components/hosts/format';
import { JobView } from '../components/hosts/JobView';
import type { Remote } from '../components/hosts/useRemote';
import { PageSkeleton } from '../components/PageSkeleton';
import { StatusBadge } from '../components/StatusBadge';
import { Card, PrimaryButton, SecondaryButton } from '../components/ui/primitives';
import { useSessionState } from '../components/useSessionState';
import type { Job, JobState } from '../types/remote';

const PAGE_SIZE = 30;

interface JobsPageProps {
  remote: Remote;
  selected: string;
  onSelect: (id: string) => void;
  onNotify: (tone: 'ok' | 'error', text: string) => void;
}

const unique = (values: [string, string][]) => Array.from(new Map(values).entries()).sort((a, b) => a[1].localeCompare(b[1]));

export const JobsPage: React.FC<JobsPageProps> = ({ remote, selected, onSelect, onNotify }) => {
  const jobs = remote.jobs;
  const [host, setHost] = useSessionState('jobs.host', '', { persist: true });
  const [tool, setTool] = useSessionState('jobs.tool', '', { persist: true });
  const [state, setState] = useSessionState('jobs.state', '', { persist: true });
  const [limit, setLimit] = useState(PAGE_SIZE);
  const visible = useMemo(
    () =>
      (jobs ?? []).filter(
        (j) =>
          (!host || j.host === host) &&
          (!tool || j.tool === tool) &&
          (!state || (state === 'active' ? isActive(j.state) : j.state === state)),
      ),
    [jobs, host, tool, state],
  );
  if (!jobs) return <PageSkeleton label="正在加载执行记录..." rows={5} />;
  const current = jobs.find((j) => j.id === selected) ?? visible[0];

  const remove = async (job: Job) => {
    if (!window.confirm(`删除这条记录和它的日志？\n${job.host} · ${job.tool_title} · ${job.action_title}`)) return;
    try {
      await remoteApi.deleteJob(job.id);
      onSelect('');
      await remote.reloadJobs();
      onNotify('ok', '记录已删除');
    } catch (err) {
      onNotify('error', (err as Error).message);
    }
  };

  const ended: JobState[] = ['succeeded', 'unverified', 'failed', 'interrupted'];
  return (
    <>
      <HeaderActions>
        <PrimaryButton onClick={() => void remote.reload()}>
          <RefreshCw className="h-3.5 w-3.5" />
          刷新记录
        </PrimaryButton>
      </HeaderActions>
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
        <Card>
          <h2 className="text-[15px] font-medium text-[var(--gs-text)]">执行记录</h2>
          <p className="mt-0.5 text-[12px] text-[var(--gs-text-3)]">在远程主机上执行过的操作 · 共 {jobs.length} 条</p>
          <div className="mt-3 grid grid-cols-[repeat(auto-fit,minmax(112px,1fr))] gap-2">
            <Filter label="主机" value={host} onChange={setHost} options={unique(jobs.map((j) => [j.host, j.host]))} />
            <Filter label="工具" value={tool} onChange={setTool} options={unique(jobs.map((j) => [j.tool, j.tool_title]))} />
            <Filter
              label="结果"
              value={state}
              onChange={setState}
              options={[['active', '进行中'], ...ended.map((s): [string, string] => [s, JOB_STATE[s].label])]}
            />
          </div>
          {visible.length === 0 ? (
            <div className="mt-3">
              <EmptyHint>{jobs.length === 0 ? '还没有执行过操作' : '没有符合条件的记录'}</EmptyHint>
            </div>
          ) : (
            <ul className="mt-3 space-y-1">
              {visible.slice(0, limit).map((j) => (
                <li key={j.id}>
                  <button
                    type="button"
                    onClick={() => onSelect(j.id)}
                    aria-current={current?.id === j.id ? 'true' : undefined}
                    className={`flex w-full items-center gap-3 rounded-[12px] px-3 py-2.5 text-left transition ${
                      current?.id === j.id ? 'bg-[var(--gs-input)]' : 'hover:bg-[var(--gs-workspace)]'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[14px] font-medium text-[var(--gs-text)]">
                        {j.tool_title} · {j.action_title}
                      </div>
                      <div className="truncate text-[12px] text-[var(--gs-text-3)]">
                        {j.host} · {formatTime(j.created_at)}
                      </div>
                    </div>
                    <StatusBadge tone={JOB_STATE[j.state].tone}>{JOB_STATE[j.state].label}</StatusBadge>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {visible.length > limit && (
            <div className="mt-3 flex justify-center">
              <SecondaryButton onClick={() => setLimit((n) => n + PAGE_SIZE)}>显示更多（还有 {visible.length - limit} 条）</SecondaryButton>
            </div>
          )}
        </Card>

        {current && (
          <Card>
            <div className="mb-4 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 className="text-[15px] font-medium text-[var(--gs-text)]">
                  {current.tool_title} · {current.action_title}
                </h2>
                <p className="mt-0.5 text-[12px] text-[var(--gs-text-3)]">{current.host}</p>
              </div>
              {!isActive(current.state) && (
                <SmallButton onClick={() => void remove(current)}>
                  <Trash2 className="h-3.5 w-3.5" />
                  删除
                </SmallButton>
              )}
            </div>
            <JobView key={current.id} id={current.id} />
          </Card>
        )}
      </div>
    </>
  );
};

const Filter: React.FC<{
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: [string, string][];
}> = ({ label, value, onChange, options }) => (
  <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={`按${label}筛选`} className={inputClass}>
    <option value="">全部{label}</option>
    {/* 选中的值可能已经没有记录了，仍要显示出来。 */}
    {value && !options.some(([v]) => v === value) && <option value={value}>{value}</option>}
    {options.map(([v, text]) => (
      <option key={v} value={v}>
        {text}
      </option>
    ))}
  </select>
);
