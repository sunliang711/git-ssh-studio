import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Send } from 'lucide-react';
import { gitProfileApi } from '../../api/client';
import type { EditPreviewResponse, GitProfileApplyResult, GitProfileOverlap } from '../../types/api';
import { SmallButton } from '../controls';
import { StatusBadge } from '../StatusBadge';
import { Card, PrimaryButton } from '../ui/primitives';
import { settingLabel } from './profileModel';

interface ApplyCardProps {
  machine: string;
  /** 目标电脑的叫法，例如「本机」或 SSH 别名。 */
  targetName: string;
  onRequestDiff: (
    title: string,
    buildPreview: () => Promise<EditPreviewResponse>,
    applyCommit: () => Promise<EditPreviewResponse>,
  ) => void;
  onApplied: () => void;
  /** 检查后发现没有差别。 */
  onUpToDate: () => void;
  onClose: () => void;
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

/** 把一台机器的档案装到它对应的电脑：先检查，再看差别，最后写入。 */
export const ApplyCard: React.FC<ApplyCardProps> = ({
  machine,
  targetName,
  onRequestDiff,
  onApplied,
  onUpToDate,
  onClose,
}) => {
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<GitProfileApplyResult | null>(null);
  const [removeKeys, setRemoveKeys] = useState<Set<string>>(new Set());
  const checkSeq = useRef(0);

  const check = async () => {
    // 重新检查时，还在路上的上一次检查作废。
    const seq = ++checkSeq.current;
    setResult(null);
    setError('');
    setChecking(true);
    try {
      const res = await gitProfileApi.apply({ machine, remove_keys: [], dry_run: true });
      if (seq !== checkSeq.current) return;
      setResult(res);
      setRemoveKeys(new Set(res.overlaps.filter((o) => o.kind === 'same').map((o) => o.id)));
      if (!res.has_diff) onUpToDate();
    } catch (err) {
      if (seq === checkSeq.current) setError((err as Error).message);
    } finally {
      if (seq === checkSeq.current) setChecking(false);
    }
  };

  // 打开就检查一次；离开时作废，免得结果写进已经关掉的卡片。
  useEffect(() => {
    void check();
    return () => {
      checkSeq.current += 1;
    };
    // 换机器或档案变化时，页面会用新的 key 重建这张卡片。
  }, []);

  const preview = () => {
    const payload = { machine, remove_keys: Array.from(removeKeys) };
    let planId = '';
    onRequestDiff(
      `把「${machine}」应用到 ${targetName}`,
      async () => {
        const res = await gitProfileApi.apply({ ...payload, dry_run: true });
        planId = res.plan_id;
        return res;
      },
      async () => {
        const res = await gitProfileApi.apply({ ...payload, plan_id: planId, dry_run: false });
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
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-[15px] font-medium text-[var(--gs-text)]">应用到 {targetName}</h2>
          <p className="mt-1 text-[13px] text-[var(--gs-text-2)]">
            公共层加上 {machine} 自己的设置，装成一个独立文件，再由那台电脑的 ~/.gitconfig 引入。原有设置默认保留。
          </p>
        </div>
        <div className="flex items-center gap-2">
          {result && (
            <span className="text-[12px] text-[var(--gs-text-3)]">
              {result.os === 'Darwin' ? 'macOS' : result.os} · git {result.git_version}
            </span>
          )}
          <SmallButton disabled={checking} onClick={() => void check()}>
            {checking ? '检查中…' : '重新检查'}
          </SmallButton>
          <SmallButton onClick={onClose}>返回设置</SmallButton>
        </div>
      </div>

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
