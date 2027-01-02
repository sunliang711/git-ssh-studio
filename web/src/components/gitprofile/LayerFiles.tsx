import React, { useState } from 'react';
import { Plus } from 'lucide-react';
import { gitProfileApi } from '../../api/client';
import type { GitProfileFile, GitProfileLayer, GitProfileState } from '../../types/api';
import { inputClass, SmallButton } from '../controls';
import { FILE_REF_PREFIX } from './profileModel';

interface LayerFilesProps {
  layer: GitProfileLayer;
  /** 看一台机器时，它还会用到的公共层。 */
  common?: GitProfileLayer;
  busy: boolean;
  run: (action: () => Promise<GitProfileState>, done: string) => Promise<boolean>;
}

const FileEditor: React.FC<LayerFilesProps & { file: GitProfileFile }> = ({ layer, file, busy, run }) => {
  const [text, setText] = useState(file.content);
  const base = { machine: layer.machine, revision: layer.revision, name: file.name };
  return (
    <div className="space-y-2 rounded-[16px] border border-[var(--gs-border)] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="font-mono text-[13px] font-medium break-all text-[var(--gs-text)]">{file.name}</div>
          <div className="text-[12px] break-all text-[var(--gs-text-3)]">
            {file.used_by.length > 0 ? `用于 ${file.used_by.join('、')}` : `这一层没有设置使用它。没人使用的文件应用时不会带上。引用方式：${FILE_REF_PREFIX}${file.name}`}
          </div>
        </div>
        <div className="flex gap-2">
          {text !== file.content && (
            <>
              <SmallButton onClick={() => setText(file.content)}>还原</SmallButton>
              <SmallButton
                disabled={busy}
                onClick={() => void run(() => gitProfileApi.saveFile({ ...base, content: text }), `已保存 ${file.name}`)}
              >
                保存
              </SmallButton>
            </>
          )}
          {file.used_by.length === 0 && (
            <SmallButton
              disabled={busy}
              onClick={() => void run(() => gitProfileApi.saveFile({ ...base, remove: true }), `已删除 ${file.name}`)}
            >
              删除
            </SmallButton>
          )}
        </div>
      </div>
      <textarea
        aria-label={`${file.name} 的内容`}
        rows={Math.min(14, Math.max(3, text.split('\n').length))}
        spellCheck={false}
        value={text}
        onChange={(e) => setText(e.target.value)}
        className={inputClass}
      />
    </div>
  );
};

export const LayerFiles: React.FC<LayerFilesProps> = (props) => {
  const { layer, common, busy, run } = props;
  const shared = common?.files.filter((f) => !layer.files.some((own) => own.name === f.name)) ?? [];
  const [name, setName] = useState('');
  const trimmed = name.trim();
  const taken = layer.files.some((f) => f.name.toLowerCase() === trimmed.toLowerCase());

  return (
    <div className="space-y-3">
      <p className="text-[13px] text-[var(--gs-text-2)]">
        忽略规则、allowed_signers、按目录切换的身份文件等，会和设置一起装到目标机器。不要放私钥或密码。
      </p>
      {layer.files.map((f) => (
        <FileEditor key={`${f.name}:${f.content}`} file={f} {...props} />
      ))}
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void run(
            () => gitProfileApi.saveFile({ machine: layer.machine, revision: layer.revision, name: trimmed, content: '' }),
            `已新建 ${trimmed}`,
          ).then((ok) => ok && setName(''));
        }}
      >
        <input
          aria-label="新文件名"
          placeholder="新文件名，例如 gitignore_global"
          value={name}
          onChange={(e) => setName(e.target.value)}
          className={`${inputClass} max-w-xs`}
        />
        <SmallButton type="submit" disabled={busy || !trimmed || taken}>
          <Plus className="h-3.5 w-3.5" />
          新建文件
        </SmallButton>
        {taken && <span className="text-[12px] text-[var(--gs-danger-text)]">已有同名文件</span>}
      </form>
      {common && shared.length > 0 && (
        <>
          <p className="pt-2 text-[13px] text-[var(--gs-text-2)]">下面是公共层的文件，改动会影响所有机器。</p>
          {shared.map((f) => (
            <FileEditor key={`${f.name}:${f.content}`} file={f} layer={common} busy={busy} run={run} />
          ))}
        </>
      )}
    </div>
  );
};
