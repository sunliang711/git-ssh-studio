import React, { useEffect, useState } from 'react';
import { Copy, Download } from 'lucide-react';
import { gitProfileApi } from '../../api/client';
import type { GitProfileExport } from '../../types/api';
import { SmallButton } from '../controls';
import { layerLabel } from './profileModel';

interface ExportPanelProps {
  machine: string;
  onNotify: (tone: 'ok' | 'error', text: string) => void;
}

function downloadZip(res: GitProfileExport) {
  const bytes = Uint8Array.from(atob(res.zip), (c) => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/zip' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = res.filename;
  a.click();
  URL.revokeObjectURL(url);
}

/** 两层合并后的结果，可以复制或下载后手动安装。 */
export const ExportPanel: React.FC<ExportPanelProps> = ({ machine, onNotify }) => {
  const [result, setResult] = useState<GitProfileExport | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    gitProfileApi
      .exportProfile(machine)
      .then((res) => active && setResult(res))
      .catch((err: Error) => active && setError(err.message));
    return () => {
      active = false;
    };
  }, [machine]);

  if (error) return <p role="alert" className="text-[13px] text-[var(--gs-danger-text)]">{error}</p>;
  if (!result) return <p className="text-[13px] text-[var(--gs-text-3)]">正在生成…</p>;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(result.config);
      onNotify('ok', '已复制配置内容');
    } catch {
      onNotify('error', '浏览器不允许写入剪贴板');
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[13px] text-[var(--gs-text-2)]">
          {machine ? `公共层和 ${machine} 合并后的结果` : `只用${layerLabel('')}的结果`}
          {result.files.length > 0 && `，另有 ${result.files.length} 个附属文件`}。连不上的机器可以下载后手动安装，压缩包里有说明。
        </p>
        <div className="flex gap-2">
          <SmallButton onClick={() => void copy()}>
            <Copy className="h-3.5 w-3.5" />
            复制配置
          </SmallButton>
          <SmallButton onClick={() => downloadZip(result)}>
            <Download className="h-3.5 w-3.5" />
            下载压缩包
          </SmallButton>
        </div>
      </div>
      <pre className="max-h-[480px] overflow-auto rounded-[16px] bg-[var(--gs-workspace)] p-4 font-mono text-[12px] leading-5 text-[var(--gs-text)]">
        {result.config}
      </pre>
    </div>
  );
};
