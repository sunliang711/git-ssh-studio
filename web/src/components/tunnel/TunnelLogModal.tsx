import React from 'react';
import { X } from 'lucide-react';
import { Modal } from '../Modal';

export const TunnelLogModal: React.FC<{ name: string; content: string; onClose: () => void }> = ({
  name,
  content,
  onClose,
}) => (
  <Modal dismissible onClose={onClose}>
    <div className="flex max-h-[80vh] w-full max-w-2xl flex-col rounded-xl border border-slate-700 bg-slate-900 shadow-2xl">
      <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
        <h3 className="text-sm font-semibold break-all text-slate-100">{name} 的日志，只显示最后一部分</h3>
        <button type="button" aria-label="关闭" onClick={onClose} className="text-slate-400 hover:text-slate-100">
          <X className="h-4 w-4" />
        </button>
      </div>
      <pre className="flex-1 overflow-auto p-4 font-mono text-xs leading-5 whitespace-pre-wrap text-slate-300">
        {content || '日志是空的，说明没有报错'}
      </pre>
    </div>
  </Modal>
);
