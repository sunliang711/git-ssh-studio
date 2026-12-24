import React from 'react';
import { Copy, FileCode2 } from 'lucide-react';
import { Modal } from '../Modal';

interface ScriptPreviewModalProps {
  title: string;
  content: string;
  /** 传入时显示复制按钮。 */
  onCopy?: () => void;
  onClose: () => void;
}

/** 只读文本预览弹窗。 */
export const ScriptPreviewModal: React.FC<ScriptPreviewModalProps> = ({
  title,
  content,
  onCopy,
  onClose,
}) => (
  <Modal zIndex="z-50" dismissible onClose={onClose}>
    <div className="flex max-h-[80vh] w-full max-w-3xl flex-col rounded-xl border border-slate-700 bg-slate-900 shadow-2xl">
      <div className="flex items-center justify-between gap-3 border-b border-slate-800 px-5 py-3.5">
        <span className="flex min-w-0 items-center gap-2 text-sm font-semibold text-slate-100">
          <FileCode2 className="h-4 w-4 shrink-0 text-sky-400" />
          <span className="min-w-0 break-all">{title}</span>
        </span>
        <div className="flex shrink-0 items-center gap-2">
          {onCopy && (
            <button
              type="button"
              onClick={onCopy}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs text-slate-200 hover:bg-slate-700"
            >
              <Copy className="h-3 w-3" />
              复制
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="rounded px-2.5 py-1 text-xs text-slate-400 hover:bg-slate-800 hover:text-slate-100"
          >
            关闭
          </button>
        </div>
      </div>
      <pre className="flex-1 overflow-auto p-4 font-mono text-xs leading-6 text-slate-200">{content}</pre>
    </div>
  </Modal>
);
