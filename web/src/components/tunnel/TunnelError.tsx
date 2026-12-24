import React from 'react';

/** 连接失败：第一行是原因，其余是 ssh 的原始输出。 */
export const TunnelError: React.FC<{ text: string }> = ({ text }) => {
  const [reason, ...output] = text.split('\n');
  return (
    <div role="alert" className="space-y-1.5 text-xs">
      <p className="break-words text-rose-300">{reason}</p>
      {output.length > 0 && (
        <pre className="max-h-32 overflow-auto rounded-lg bg-slate-950/70 p-2.5 font-mono text-[11px] whitespace-pre-wrap text-slate-400">
          {output.join('\n')}
        </pre>
      )}
    </div>
  );
};
