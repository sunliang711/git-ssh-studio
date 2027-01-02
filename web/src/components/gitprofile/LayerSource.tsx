import React, { useState } from 'react';
import { gitProfileApi } from '../../api/client';
import type { GitProfileLayer, GitProfileState } from '../../types/api';
import { inputClass, SmallButton } from '../controls';

interface LayerSourceProps {
  layer: GitProfileLayer;
  busy: boolean;
  run: (action: () => Promise<GitProfileState>, done: string) => Promise<boolean>;
}

/** 直接编辑这一层的文件内容，注释和排版都会保留。 */
export const LayerSource: React.FC<LayerSourceProps> = ({ layer, busy, run }) => {
  const [text, setText] = useState(layer.content);
  const dirty = text !== layer.content;
  return (
    <div className="space-y-3">
      <p className="text-[13px] text-[var(--gs-text-2)]">
        这就是普通的 Git 配置文件：<code className="font-mono text-[12px] break-all">{layer.display_path}</code>
      </p>
      <textarea
        aria-label="文件内容"
        rows={Math.min(24, Math.max(10, text.split('\n').length + 1))}
        spellCheck={false}
        value={text}
        onChange={(e) => setText(e.target.value)}
        className={inputClass}
      />
      <div className="flex gap-2">
        <SmallButton
          disabled={busy || !dirty}
          onClick={() =>
            void run(
              () => gitProfileApi.saveLayer({ machine: layer.machine, revision: layer.revision, content: text }),
              '已保存文件内容',
            )
          }
        >
          校验并保存
        </SmallButton>
        {dirty && <SmallButton onClick={() => setText(layer.content)}>还原</SmallButton>}
      </div>
    </div>
  );
};
