import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Fingerprint, RefreshCw, ShieldAlert, X } from 'lucide-react';
import { api } from '../../api/client';
import type { HostKeyInspectResult, TrustKnownHostResult } from '../../types/api';
import { Modal } from '../Modal';
import { CopyField, PrimaryButton, SecondaryButton } from '../ui/primitives';

interface Props {
  alias: string;
  onClose: () => void;
  onTrusted: (result: TrustKnownHostResult) => void;
}

/** 弹窗获取并展示远端 SSH 主机公钥指纹，由用户核对后决定是否写入 known_hosts。 */
export const FingerprintTrustModal: React.FC<Props> = ({ alias, onClose, onTrusted }) => {
  const [info, setInfo] = useState<HostKeyInspectResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [copiedKey, setCopiedKey] = useState<'fp' | 'pub' | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.inspectHostKey(alias);
      setInfo(res);
    } catch (err) {
      setInfo(null);
      setError((err as Error).message || '获取主机指纹失败');
    } finally {
      setLoading(false);
    }
  }, [alias]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCopy = (kind: 'fp' | 'pub', text: string) => {
    void navigator.clipboard?.writeText(text);
    setCopiedKey(kind);
    window.setTimeout(() => setCopiedKey((cur) => (cur === kind ? null : cur)), 1200);
  };

  const handleTrust = async () => {
    if (!info || submitting) return;
    setSubmitting(true);
    setError('');
    try {
      const replace = info.has_existing && !info.existing_match;
      const res = await api.trustKnownHost(info.alias, info.fingerprint, replace);
      onTrusted(res);
    } catch (err) {
      setError((err as Error).message || '写入指纹失败');
      setSubmitting(false);
    }
  };

  const isConflict = Boolean(info && info.has_existing && !info.existing_match);
  const isMatched = Boolean(info && info.has_existing && info.existing_match);

  return (
    <Modal zIndex="z-50" dismissible={!submitting} onClose={onClose}>
      <div className="modal-panel flex max-h-[88vh] w-full max-w-lg flex-col overflow-hidden rounded-[24px] border border-[var(--gs-border)] bg-[var(--gs-card)] shadow-[var(--gs-shadow-pop)]">
        <div className="flex items-start justify-between gap-3 px-6 pt-5 pb-4">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[12px] border border-[var(--gs-border)] bg-[var(--gs-workspace)] text-[var(--gs-blue)]">
              <Fingerprint className="h-4 w-4" />
            </span>
            <div>
              <h3 className="text-[16px] font-medium text-[var(--gs-text)]">核对主机指纹</h3>
              <p className="mt-0.5 font-mono text-[12px] text-[var(--gs-text-3)]">{alias}</p>
            </div>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            aria-label="关闭指纹确认"
            className="rounded-full p-1.5 text-[var(--gs-text-3)] hover:bg-[var(--gs-input)] hover:text-[var(--gs-text)] disabled:opacity-40"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto px-6 pb-5">
          {loading && (
            <div className="rounded-[16px] bg-[var(--gs-workspace)] p-4 text-[13px] text-[var(--gs-text-2)]">
              正在向主机获取公钥指纹…
            </div>
          )}

          {!loading && error && (
            <div className="space-y-3 rounded-[16px] bg-[var(--gs-danger-bg)] p-4 text-[13px] text-[var(--gs-danger-text)]">
              <p className="break-words">{error}</p>
              <div>
                <SecondaryButton onClick={() => void load()}>
                  <RefreshCw className="h-3.5 w-3.5" />
                  重新获取
                </SecondaryButton>
              </div>
            </div>
          )}

          {!loading && info && (
            <>
              <div className="space-y-3 rounded-[16px] border border-[var(--gs-border)] bg-[var(--gs-workspace)] p-4">
                <div className="grid grid-cols-[5rem_minmax(0,1fr)] items-center gap-2 text-[13px]">
                  <span className="text-[var(--gs-text-3)]">目标地址</span>
                  <span className="font-mono break-all text-[var(--gs-text)]">{info.target}</span>
                </div>
                <div className="grid grid-cols-[5rem_minmax(0,1fr)] items-center gap-2 text-[13px]">
                  <span className="text-[var(--gs-text-3)]">密钥类型</span>
                  <span className="font-mono text-[var(--gs-text)]">
                    {info.key_type || '未知'}
                    {info.bits ? ` · ${info.bits} 位` : ''}
                  </span>
                </div>
                <div className="grid grid-cols-[5rem_minmax(0,1fr)] items-center gap-2 text-[13px]">
                  <span className="text-[var(--gs-text-3)]">写入位置</span>
                  <span className="font-mono break-all text-[var(--gs-text-2)]">{info.display_file}</span>
                </div>
                <div className="space-y-1.5 pt-1">
                  <div className="flex items-center justify-between text-[12px] text-[var(--gs-text-3)]">
                    <span>SHA256 指纹</span>
                    {copiedKey === 'fp' && <span className="text-[var(--gs-ok-text)]">已复制</span>}
                  </div>
                  <CopyField
                    value={info.fingerprint}
                    onCopy={() => handleCopy('fp', info.fingerprint)}
                    label="复制 SHA256 指纹"
                  />
                </div>
                <details className="pt-1 text-[12px] text-[var(--gs-text-3)]">
                  <summary className="cursor-pointer hover:text-[var(--gs-text)]">查看完整公钥内容</summary>
                  <div className="mt-2 space-y-1.5">
                    <CopyField
                      value={info.public_key}
                      onCopy={() => handleCopy('pub', info.public_key)}
                      label="复制公钥"
                    />
                    {copiedKey === 'pub' && <div className="text-right text-[11px] text-[var(--gs-ok-text)]">已复制公钥</div>}
                  </div>
                </details>
              </div>

              {isMatched && (
                <div className="flex items-start gap-2 rounded-[14px] bg-[var(--gs-ok-bg)] p-3.5 text-[13px] text-[var(--gs-ok-text)]">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                  <div>
                    本地 <span className="font-mono">{info.display_file}</span>
                    {info.existing_line ? ` 第 ${info.existing_line} 行` : ''} 已经记录了相同的指纹，无需再次写入。
                  </div>
                </div>
              )}

              {isConflict && (
                <div className="flex items-start gap-2 rounded-[14px] bg-[var(--gs-warn-bg)] p-3.5 text-[13px] leading-5 text-[var(--gs-warn-text)]">
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
                  <div className="min-w-0 space-y-1">
                    <div className="font-medium">本地已有不同的旧指纹记录</div>
                    <div className="font-mono text-[12px] break-all">
                      旧记录：{info.display_file}
                      {info.existing_line ? ` 第 ${info.existing_line} 行` : ''}
                      {info.existing_key_type ? ` · ${info.existing_key_type}` : ''}
                      {info.existing_fingerprint ? ` ${info.existing_fingerprint}` : ''}
                    </div>
                    <p className="text-[12px]">
                      如果机器刚重装或更换过 IP，确认上面的新指纹无误后可以替换旧记录；如果没动过这台机器，请先别写入。
                    </p>
                  </div>
                </div>
              )}

              {!info.has_existing && (
                <p className="text-[12px] leading-5 text-[var(--gs-text-2)]">
                  请对照机器控制台或初始化输出核对上面的 SHA256 指纹，确认是本人要连的机器后再写入。
                </p>
              )}
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[var(--gs-divider)] px-6 py-4">
          <SecondaryButton disabled={submitting} onClick={onClose}>
            {isMatched ? '关闭' : '取消'}
          </SecondaryButton>
          {info && !isMatched && (
            <PrimaryButton disabled={loading || submitting} onClick={() => void handleTrust()}>
              {submitting
                ? '正在写入…'
                : isConflict
                  ? '替换旧指纹并信任'
                  : '确认信任并写入'}
            </PrimaryButton>
          )}
        </div>
      </div>
    </Modal>
  );
};
