import React from 'react';
import { FileDiff, ShieldCheck, X } from 'lucide-react';
import type { EditPreviewResponse } from '../types/api';
import { Modal } from './Modal';

interface DiffModalProps {
  title: string;
  preview: EditPreviewResponse | null;
  busy?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

const DiffStat: React.FC<{ diff: string }> = ({ diff }) => {
  let added = 0;
  let removed = 0;
  for (const line of diff.split('\n')) {
    if (line.startsWith('+') && !line.startsWith('+++')) added += 1;
    else if (line.startsWith('-') && !line.startsWith('---')) removed += 1;
  }
  return (
    <span className="font-mono font-medium">
      <span className="text-emerald-400">+{added}</span>{' '}
      <span className="text-rose-400">−{removed}</span>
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
      <div className="flex max-h-[85vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-slate-700 bg-slate-900 shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <FileDiff className="h-5 w-5 text-sky-400" />
            <div>
              <h3 className="text-base font-semibold text-slate-100">{title}</h3>
              <p className="text-xs text-slate-400">
                保存前自动备份至 ~/.local/state/gsctl/backups/，写入后自动执行语法校验
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {!preview.has_diff ? (
            <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-4 text-sm text-slate-300">
              目标文件没有任何变化，无需写入。
            </div>
          ) : (
            preview.changes
              .filter((c) => c.diff || c.remove)
              .map((c) => (
                <div
                  key={c.path}
                  className="overflow-hidden rounded-lg border border-slate-800 bg-slate-950"
                >
                  <div className="flex items-center justify-between border-b border-slate-800 bg-slate-900/70 px-3.5 py-2 text-xs">
                    <span className="font-mono font-medium text-slate-200">{c.display_path}</span>
                    <span className="flex items-center gap-2.5 text-slate-400">
                      <DiffStat diff={c.diff} />
                      {c.remove ? '删除这个文件' : c.exists_before ? '修改现有文件' : '新建文件'}
                    </span>
                  </div>
                  <pre className="overflow-x-auto p-3 text-xs leading-5">
                    {c.diff.split('\n').map((line, idx) => {
                      let cls = 'text-slate-300';
                      if (line.startsWith('+') && !line.startsWith('+++')) {
                        cls = 'bg-emerald-500/15 text-emerald-300';
                      } else if (line.startsWith('-') && !line.startsWith('---')) {
                        cls = 'bg-rose-500/15 text-rose-300';
                      } else if (line.startsWith('@@')) {
                        cls = 'text-sky-400';
                      } else if (line.startsWith('---') || line.startsWith('+++')) {
                        cls = 'text-slate-500';
                      }
                      return (
                        <div key={idx} className={`px-1 font-mono ${cls}`}>
                          {line || ' '}
                        </div>
                      );
                    })}
                  </pre>
                </div>
              ))
          )}
        </div>

        <div className="flex items-center justify-end gap-3 border-t border-slate-800 bg-slate-900/80 px-5 py-3.5">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg border border-slate-700 px-4 py-2 text-sm text-slate-300 hover:bg-slate-800"
          >
            取消
          </button>
          {preview.has_diff && (
            <button
              type="button"
              disabled={busy}
              onClick={onConfirm}
              className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-4 py-2 text-sm font-medium text-white hover:bg-sky-500 disabled:opacity-50"
            >
              <ShieldCheck className="h-4 w-4" />
              {busy ? '正在校验并保存...' : '确认写入并校验'}
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
};
