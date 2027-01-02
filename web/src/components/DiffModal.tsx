import React from 'react';
import { FileCode2, ShieldCheck, X } from 'lucide-react';
import type { EditPreviewResponse } from '../types/api';
import { Modal } from './Modal';
import { PrimaryButton, SecondaryButton } from './ui/primitives';

interface DiffModalProps {
  title: string;
  preview: EditPreviewResponse | null;
  busy?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

interface SideRow {
  leftNum?: number;
  leftText?: string;
  leftKind?: 'del' | 'ctx' | 'empty';
  rightNum?: number;
  rightText?: string;
  rightKind?: 'add' | 'ctx' | 'empty';
}

function parseSideBySide(diff: string): SideRow[] | null {
  const lines = diff.split('\n');
  const rows: SideRow[] = [];
  let leftLine = 0;
  let rightLine = 0;
  let pendingDel: { num: number; text: string }[] = [];
  let pendingAdd: { num: number; text: string }[] = [];
  let sawHunk = false;

  const flushPending = () => {
    const n = Math.max(pendingDel.length, pendingAdd.length);
    for (let i = 0; i < n; i++) {
      const d = pendingDel[i];
      const a = pendingAdd[i];
      rows.push({
        leftNum: d?.num,
        leftText: d?.text,
        leftKind: d ? 'del' : 'empty',
        rightNum: a?.num,
        rightText: a?.text,
        rightKind: a ? 'add' : 'empty',
      });
    }
    pendingDel = [];
    pendingAdd = [];
  };

  for (const line of lines) {
    if (line.startsWith('---') || line.startsWith('+++') || line.startsWith('\\')) continue;
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (hunk) {
      flushPending();
      sawHunk = true;
      leftLine = Number(hunk[1]);
      rightLine = Number(hunk[2]);
      continue;
    }
    if (!sawHunk) continue;
    if (line.startsWith('-')) {
      pendingDel.push({ num: leftLine++, text: line.slice(1) });
    } else if (line.startsWith('+')) {
      pendingAdd.push({ num: rightLine++, text: line.slice(1) });
    } else if (line.startsWith(' ')) {
      flushPending();
      const text = line.slice(1);
      rows.push({
        leftNum: leftLine++,
        leftText: text,
        leftKind: 'ctx',
        rightNum: rightLine++,
        rightText: text,
        rightKind: 'ctx',
      });
    }
  }
  flushPending();
  return rows.length > 0 ? rows : null;
}

const DiffStat: React.FC<{ diff: string }> = ({ diff }) => {
  let added = 0;
  let removed = 0;
  for (const line of diff.split('\n')) {
    if (line.startsWith('+') && !line.startsWith('+++')) added += 1;
    else if (line.startsWith('-') && !line.startsWith('---')) removed += 1;
  }
  return (
    <span className="font-mono text-[12px] font-medium tabular-nums">
      <span className="text-[var(--gs-ok-text)]">+{added}</span>{' '}
      <span className="text-[var(--gs-danger-text)]">−{removed}</span>
    </span>
  );
};

export const DiffModal: React.FC<DiffModalProps> = ({
  title,
  preview,
  busy,
  onCancel,
  onConfirm,
}) => {
  if (!preview) return null;

  return (
    <Modal zIndex="z-50" dismissible={!busy} onClose={onCancel}>
      <div className="flex max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-[24px] border border-[var(--gs-border)] bg-[var(--gs-card)] shadow-[var(--gs-shadow-pop)]">
        <div className="flex items-start justify-between gap-3 px-6 pt-5 pb-4">
          <div>
            <h3 className="text-[16px] font-medium text-[var(--gs-text)]">写入前预览</h3>
            <p className="mt-1 text-[13px] text-[var(--gs-text-2)]">{title}</p>
            {preview.note && <p className="mt-1 text-[13px] text-[var(--gs-warn-text)]">{preview.note}</p>}
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="关闭预览"
            className="rounded-full p-1.5 text-[var(--gs-text-3)] hover:bg-[var(--gs-input)] hover:text-[var(--gs-text)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto px-6 pb-4">
          {!preview.has_diff ? (
            <div className="rounded-[16px] bg-[var(--gs-workspace)] p-4 text-[13px] text-[var(--gs-text-2)]">
              目标文件没有任何变化，无需写入。
            </div>
          ) : (
            preview.changes
              .filter((c) => c.diff || c.remove)
              .map((c) => {
                const splitRows = c.diff ? parseSideBySide(c.diff) : null;
                return (
                  <div
                    key={c.path}
                    className="overflow-hidden rounded-[16px] border border-[var(--gs-border)] bg-[var(--gs-card)]"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--gs-divider)] bg-[var(--gs-workspace)] px-4 py-2.5 text-[13px]">
                      <span className="flex items-center gap-2 font-mono font-medium text-[var(--gs-text)]">
                        <FileCode2 className="h-4 w-4 text-[var(--gs-text-2)]" />
                        {c.display_path}
                      </span>
                      <span className="flex items-center gap-3 text-[12px] text-[var(--gs-text-3)]">
                        <DiffStat diff={c.diff} />
                        <span>{c.remove ? '删除文件' : c.exists_before ? '修改现有文件' : '新建文件'}</span>
                      </span>
                    </div>

                    {splitRows ? (
                      <>
                        {/* 桌面并排差异（11 写入前预览） */}
                        <div className="hidden md:block">
                          <div className="grid grid-cols-2 border-b border-[var(--gs-divider)] text-[12px] text-[var(--gs-text-3)]">
                            <div className="border-r border-[var(--gs-divider)] px-4 py-1.5">当前配置</div>
                            <div className="px-4 py-1.5">写入后</div>
                          </div>
                          <div className="max-h-[340px] overflow-auto font-mono text-[12px] leading-6">
                            {splitRows.map((r, i) => (
                              <div key={i} className="grid grid-cols-2">
                                <div
                                  className={`flex min-w-0 border-r border-[var(--gs-divider)] px-3 ${
                                    r.leftKind === 'del'
                                      ? 'bg-[var(--gs-danger-bg)] text-[var(--gs-danger-text)]'
                                      : r.leftKind === 'empty'
                                        ? 'bg-[var(--gs-workspace)]/50'
                                        : 'text-[var(--gs-text-2)]'
                                  }`}
                                >
                                  <span className="w-7 shrink-0 select-none text-[var(--gs-text-3)] tabular-nums">
                                    {r.leftNum ?? ''}
                                  </span>
                                  <span className="w-4 shrink-0 select-none">
                                    {r.leftKind === 'del' ? '−' : ''}
                                  </span>
                                  <span className="min-w-0 flex-1 whitespace-pre-wrap break-all">
                                    {r.leftText ?? ''}
                                  </span>
                                </div>
                                <div
                                  className={`flex min-w-0 px-3 ${
                                    r.rightKind === 'add'
                                      ? 'bg-[var(--gs-ok-bg)] text-[var(--gs-ok-text)]'
                                      : r.rightKind === 'empty'
                                        ? 'bg-[var(--gs-workspace)]/50'
                                        : 'text-[var(--gs-text-2)]'
                                  }`}
                                >
                                  <span className="w-7 shrink-0 select-none text-[var(--gs-text-3)] tabular-nums">
                                    {r.rightNum ?? ''}
                                  </span>
                                  <span className="w-4 shrink-0 select-none">
                                    {r.rightKind === 'add' ? '+' : ''}
                                  </span>
                                  <span className="min-w-0 flex-1 whitespace-pre-wrap break-all">
                                    {r.rightText ?? ''}
                                  </span>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>

                        {/* 窄屏统一差异 */}
                        <pre className="max-h-[320px] overflow-auto p-3 font-mono text-[12px] leading-5 md:hidden">
                          {c.diff.split('\n').map((line, idx) => {
                            let cls = 'text-[var(--gs-text-2)]';
                            if (line.startsWith('+') && !line.startsWith('+++')) {
                              cls = 'bg-[var(--gs-ok-bg)] text-[var(--gs-ok-text)]';
                            } else if (line.startsWith('-') && !line.startsWith('---')) {
                              cls = 'bg-[var(--gs-danger-bg)] text-[var(--gs-danger-text)]';
                            } else if (line.startsWith('@@')) {
                              cls = 'text-[var(--gs-blue)]';
                            }
                            return (
                              <div key={idx} className={`rounded px-1.5 ${cls}`}>
                                {line || ' '}
                              </div>
                            );
                          })}
                        </pre>
                      </>
                    ) : (
                      <div className="p-4 font-mono text-[12px] text-[var(--gs-text-2)]">
                        {c.remove ? '将删除该文件（已自动备份）' : c.diff || '无文本差异'}
                      </div>
                    )}
                  </div>
                );
              })
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--gs-divider)] px-6 py-4">
          <div className="flex items-start gap-2 text-[12px] text-[var(--gs-text-2)]">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[var(--gs-ok-text)]" />
            <div>
              <div>写入前自动备份，写入后校验配置语法。</div>
              <div className="font-mono text-[11px] text-[var(--gs-text-3)]">~/.local/state/opsctl/backups</div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <SecondaryButton onClick={onCancel}>取消</SecondaryButton>
            {preview.has_diff && (
              <PrimaryButton disabled={busy} onClick={onConfirm}>
                {busy ? '正在校验并保存...' : '确认写入并校验'}
              </PrimaryButton>
            )}
          </div>
        </div>
      </div>
    </Modal>
  );
};
