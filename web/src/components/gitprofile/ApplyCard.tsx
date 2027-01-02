import React, { useRef, useState } from 'react';
import { AlertTriangle, Send } from 'lucide-react';
import { gitProfileApi } from '../../api/client';
import type { EditPreviewResponse, GitProfileApplyResult, GitProfileOverlap, HostEntry } from '../../types/api';
import { ComboInput } from '../ComboInput';
import { SmallButton } from '../controls';
import { hostOptions } from '../ssh/hostModel';
import { StatusBadge } from '../StatusBadge';
import { Card, PillTabs, PrimaryButton } from '../ui/primitives';
import { layerLabel, settingLabel } from './profileModel';

interface ApplyCardProps {
  machine: string;
  sshHosts: HostEntry[];
  onRequestDiff: (
    title: string,
    buildPreview: () => Promise<EditPreviewResponse>,
    applyCommit: () => Promise<EditPreviewResponse>,
  ) => void;
  onApplied: () => void;
}

const KIND_TEXT: Record<GitProfileOverlap['kind'], { label: string; tone: 'info' | 'warn'; hint: string }> = {
  same: { label: '两边相同', tone: 'info', hint: '勾选后交给档案管理，以后改档案才会在这台生效' },
  different: { label: '两边不同', tone: 'warn', hint: '不勾选则继续用目标机器的值' },
  stack: { label: '会叠加', tone: 'info', hint: '这项可以有多个值，不勾选则两边同时生效' },
  identity: { label: '盖过条件身份', tone: 'warn', hint: '不勾选的话，按目录切换的身份不会生效；勾选后这台就没有默认值了' },
};

const OverlapRow: React.FC<{ overlap: GitProfileOverlap; checked: boolean; onToggle: () => void }> = ({
  overlap,
  checked,
  onToggle,
}) => {
  const kind = KIND_TEXT[overlap.kind];
  const label = settingLabel(overlap.id);
  return (
    <li>
      <label className="flex cursor-pointer items-start gap-3 py-2.5">
        <input type="checkbox" checked={checked} onChange={onToggle} className="mt-1 h-4 w-4 accent-[var(--gs-blue)]" />
        <span className="min-w-0 flex-1 space-y-0.5">
          <span className="flex flex-wrap items-center gap-2 text-[13px] text-[var(--gs-text)]">
            {label && <span className="font-medium">{label}</span>}
            <code className="font-mono text-[12px] break-all text-[var(--gs-text-3)]">{overlap.id}</code>
            <StatusBadge tone={kind.tone}>{kind.label}</StatusBadge>
          </span>
          <span className="block font-mono text-[12px] break-all text-[var(--gs-text-2)]">
            目标机器：{overlap.target_values.join('、')}
            {overlap.kind !== 'same' && (
              <>
                <br />
                档案：{(overlap.profile_values || []).join('、')}
              </>
            )}
          </span>
          <span className="block text-[12px] text-[var(--gs-text-3)]">
            {kind.hint}
            {overlap.masks_identity && overlap.kind !== 'identity' && '；保留它还会盖过按目录切换的身份'}
          </span>
        </span>
      </label>
    </li>
  );
};

/** 把档案装到本机或 SSH 主机：先检查，再看差别，最后写入。 */
export const ApplyCard: React.FC<ApplyCardProps> = ({ machine, sshHosts, onRequestDiff, onApplied }) => {
  const [where, setWhere] = useState<'local' | 'ssh'>('local');
  const [host, setHost] = useState('');
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<GitProfileApplyResult | null>(null);
  const [removeKeys, setRemoveKeys] = useState<Set<string>>(new Set());
  const checkSeq = useRef(0);

  const alias = where === 'ssh' ? host.trim() : '';
  const targetName = where === 'ssh' ? alias : '本机';

  // 换了目标，上一次检查的结果就不再适用；还在路上的检查也要作废。
  const reset = () => {
    checkSeq.current += 1;
    setChecking(false);
    setResult(null);
    setError('');
  };

  const check = async () => {
    reset();
    const seq = checkSeq.current;
    setChecking(true);
    try {
      const res = await gitProfileApi.apply({ machine, alias, remove_keys: [], dry_run: true });
      if (seq !== checkSeq.current) return;
      setResult(res);
      setRemoveKeys(new Set(res.overlaps.filter((o) => o.kind === 'same').map((o) => o.id)));
    } catch (err) {
      if (seq === checkSeq.current) setError((err as Error).message);
    } finally {
      if (seq === checkSeq.current) setChecking(false);
    }
  };

  const preview = () => {
    const payload = { machine, alias, remove_keys: Array.from(removeKeys) };
    let planId = '';
    onRequestDiff(
      `把 ${layerLabel(machine)} 应用到 ${targetName}`,
      async () => {
        const res = await gitProfileApi.apply({ ...payload, dry_run: true });
        planId = res.plan_id;
        return res;
      },
      async () => {
        const res = await gitProfileApi.apply({ ...payload, plan_id: planId, dry_run: false });
        reset();
        onApplied();
        return res;
      },
    );
  };

  const toggle = (id: string) =>
    setRemoveKeys((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  return (
    <Card className="space-y-4">
      <div>
        <h2 className="text-[15px] font-medium text-[var(--gs-text)]">应用「{layerLabel(machine)}」</h2>
        <p className="mt-1 text-[13px] text-[var(--gs-text-2)]">
          {machine ? `公共层加上 ${machine} 自己的设置` : '只用公共层'}
          ，装成一个独立文件，再由目标机器的 ~/.gitconfig 引入。原有设置默认保留。
        </p>
      </div>

      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void check();
        }}
      >
        <PillTabs
          ariaLabel="应用到哪里"
          value={where}
          onChange={(id) => {
            setWhere(id);
            reset();
          }}
          options={[
            { id: 'local', label: '本机' },
            { id: 'ssh', label: 'SSH 主机' },
          ]}
        />
        {where === 'ssh' && (
          <div className="w-64">
            <ComboInput
              ariaLabel="SSH 主机"
              value={host}
              onChange={(v) => {
                setHost(v);
                reset();
              }}
              options={hostOptions(sshHosts)}
              placeholder="选择或输入 SSH 别名"
              showAllOnExactMatch
            />
          </div>
        )}
        <SmallButton type="submit" disabled={checking || (where === 'ssh' && !alias)}>
          {checking ? '检查中…' : result ? '重新检查' : '检查目标机器'}
        </SmallButton>
        {result && (
          <span className="text-[12px] text-[var(--gs-text-3)]">
            {result.os === 'Darwin' ? 'macOS' : result.os} · git {result.git_version}
          </span>
        )}
      </form>

      {error && (
        <p role="alert" className="text-[13px] break-words text-[var(--gs-danger-text)]">
          {error}
        </p>
      )}

      {result && (
        <div className="space-y-4">
          {result.warnings.length > 0 && (
            <ul className="space-y-1.5 rounded-[16px] bg-[var(--gs-warn-bg)] p-4 text-[13px] text-[var(--gs-warn-text)]">
              {result.warnings.map((w) => (
                <li key={w} className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span className="min-w-0 break-words">{w}</span>
                </li>
              ))}
            </ul>
          )}

          {result.overlaps.length > 0 && (
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-[13px] font-medium text-[var(--gs-text)]">
                  {targetName}的 ~/.gitconfig 里已有这些设置，勾选表示删掉它、改用档案的值
                </h3>
                <div className="flex gap-2">
                  <SmallButton onClick={() => setRemoveKeys(new Set(result.overlaps.map((o) => o.id)))}>全部用档案的</SmallButton>
                  <SmallButton onClick={() => setRemoveKeys(new Set())}>全部保留</SmallButton>
                </div>
              </div>
              <ul className="mt-1 divide-y divide-[var(--gs-divider)]">
                {result.overlaps.map((o) => (
                  <OverlapRow key={o.id} overlap={o} checked={removeKeys.has(o.id)} onToggle={() => toggle(o.id)} />
                ))}
              </ul>
            </div>
          )}

          {!result.has_diff && removeKeys.size === 0 ? (
            <p className="text-[13px] text-[var(--gs-ok-text)]">{targetName}已经是最新的，不需要应用。</p>
          ) : (
            <PrimaryButton onClick={preview}>
              <Send className="h-3.5 w-3.5" />
              预览差别并应用
            </PrimaryButton>
          )}
        </div>
      )}
    </Card>
  );
};
