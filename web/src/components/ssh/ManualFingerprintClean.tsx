import React, { useState } from 'react';
import { inputClass } from '../controls';

interface Props {
  onClean: (host: string, port: string) => Promise<boolean>;
}

/** 按地址手动删除一条旧指纹，用于不在配置里的主机。 */
export const ManualFingerprintClean: React.FC<Props> = ({ onClean }) => {
  const [host, setHost] = useState('');
  const [port, setPort] = useState('');

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (host.trim() && (await onClean(host.trim(), port.trim()))) {
      setHost('');
      setPort('');
    }
  };

  return (
    <details className="text-xs text-slate-400">
      <summary className="cursor-pointer py-1 hover:text-slate-200">按地址删除一条旧指纹（主机不在上面的列表里时用）</summary>
      <form onSubmit={submit} className="mt-2 flex flex-wrap gap-2">
        <input
          aria-label="主机地址"
          value={host}
          onChange={(e) => setHost(e.target.value)}
          placeholder="IP 或域名"
          className={`${inputClass} min-w-48 flex-1`}
        />
        <input
          aria-label="主机端口"
          value={port}
          onChange={(e) => setPort(e.target.value)}
          placeholder="端口 22"
          className={`${inputClass} w-28!`}
        />
        <button
          type="submit"
          disabled={!host.trim()}
          className="rounded-lg border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs text-slate-200 hover:bg-slate-700 disabled:opacity-40"
        >
          删除旧指纹
        </button>
      </form>
    </details>
  );
};
