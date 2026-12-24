import React, { useState } from 'react';
import type { HostEntry, SSHOverview } from '../../types/api';
import { ComboInput } from '../ComboInput';
import { AddButton, inputClass, Labeled, RemoveButton } from '../controls';
import { Modal } from '../Modal';
import { Select } from '../Select';
import {
  hostFormIssue,
  jumpOptions,
  jumpWarnings,
  parsePastedTarget,
  suggestName,
  type HostForm,
} from './hostForm';
import { isConcrete, type WritableTarget } from './hostModel';

interface HostFormModalProps {
  ssh: SSHOverview;
  targets: WritableTarget[];
  initial: HostForm;
  onCancel: () => void;
  /** 打开预览；预览期间表单保留，取消后可以接着改。返回错误信息表示没能生成预览。 */
  onPreview: (form: HostForm) => Promise<string | null>;
}

const EXTRA_KEYS = [
  { value: 'LocalForward', description: '把远端端口映射到本机，例如 8080 localhost:80' },
  { value: 'RemoteForward', description: '把本机端口映射到远端' },
  { value: 'DynamicForward', description: '在本机开一个 SOCKS 代理，例如 1080' },
  { value: 'ServerAliveInterval', description: '每隔多少秒发一次心跳，例如 60' },
  { value: 'IdentitiesOnly', description: '只用上面选的密钥，填 yes' },
  { value: 'RequestTTY', description: '是否分配终端' },
  { value: 'RemoteCommand', description: '登录后自动执行的命令' },
  { value: 'SetEnv', description: '带到远端的环境变量' },
];

const title = (original?: HostEntry) =>
  !original ? '新增主机' : isConcrete(original) ? `编辑 ${original.primary_alias}` : `编辑规则 ${original.header}`;

export const HostFormModal: React.FC<HostFormModalProps> = ({ ssh, targets, initial, onCancel, onPreview }) => {
  const [form, setForm] = useState(initial);
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pasted, setPasted] = useState(false);

  const set = (patch: Partial<HostForm>) => {
    setForm((prev) => ({ ...prev, ...patch }));
    setError(null);
  };
  const issue = hostFormIssue(form, ssh.hosts);
  const warnings = jumpWarnings(form, ssh.hosts, targets);
  const isMatch = form.original?.kind === 'match';
  const groups = Array.from(
    new Set(ssh.hosts.filter((h) => h.file === form.targetFile).flatMap((h) => (h.group ? [h.group] : []))),
  );
  const keys = ssh.public_keys.map((k) => k.replace(/\.pub$/, ''));
  const identityRows = form.identityFiles.length > 0 ? form.identityFiles : [''];
  const setIdentity = (i: number, value: string) =>
    set({ identityFiles: identityRows.map((v, j) => (j === i ? value : v)) });
  const showIssue = issue && (touched || (form.names.trim() !== '' && issue !== '请填写名字'));

  const handlePaste = (e: React.ClipboardEvent) => {
    const patch = parsePastedTarget(e.clipboardData.getData('text'));
    if (!patch) return;
    e.preventDefault();
    set({ ...patch, names: form.names || suggestName(patch.hostName || '') });
    setPasted(true);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (issue) return;
    setBusy(true);
    setError(await onPreview(form));
    setBusy(false);
  };

  return (
    <Modal>
      <form
        onSubmit={submit}
        className="flex max-h-[90vh] w-full max-w-xl flex-col rounded-xl border border-slate-700 bg-slate-900 shadow-2xl"
      >
        <h3 className="border-b border-slate-800 px-5 py-4 text-base font-semibold break-all text-slate-100">
          {title(form.original)}
        </h3>
        <div className="space-y-4 overflow-y-auto px-5 py-4">
          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_6rem]">
            <Labeled label="地址">
              <input
                autoFocus
                data-1p-ignore
                autoComplete="off"
                aria-label="地址"
                value={form.hostName}
                onChange={(e) => set({ hostName: e.target.value })}
                onPaste={handlePaste}
                placeholder="IP 或域名"
                className={inputClass}
              />
            </Labeled>
            <Labeled label="端口">
              <input
                aria-label="端口"
                inputMode="numeric"
                value={form.port}
                onChange={(e) => set({ port: e.target.value })}
                placeholder="22"
                className={inputClass}
              />
            </Labeled>
          </div>
          {!form.original && (
            <p className="text-[11px] text-slate-400">
              {pasted ? '已按粘贴的内容填好，检查一下。' : '也可以把 ssh -p 2222 root@1.2.3.4 这样的命令粘贴到地址里，会自动拆开。'}
            </p>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            {isMatch ? (
              <Labeled label="生效条件（请在文件里修改）">
                <div className="py-2 font-mono text-xs break-all text-slate-300">{form.original?.header}</div>
              </Labeled>
            ) : (
              <Labeled label="名字，ssh 后面输入的">
                <input
                  aria-label="名字"
                  aria-invalid={Boolean(showIssue && !issue.startsWith('端口') && !issue.startsWith('其他'))}
                  value={form.names}
                  onChange={(e) => set({ names: e.target.value })}
                  placeholder="mybox，多个用空格隔开"
                  className={inputClass}
                />
              </Labeled>
            )}
            <Labeled label="用户">
              <input
                data-1p-ignore
                autoComplete="off"
                aria-label="用户"
                value={form.user}
                onChange={(e) => set({ user: e.target.value })}
                placeholder="不填就按公共规则或本机用户名"
                className={inputClass}
              />
            </Labeled>
          </div>

          <div className="space-y-1">
            <div className="text-[11px] text-slate-400">保存到</div>
            <div role="radiogroup" aria-label="保存到" className="grid gap-2 sm:grid-cols-2">
              {targets.map((t) => (
                <button
                  key={t.path}
                  type="button"
                  role="radio"
                  aria-checked={form.targetFile === t.path}
                  onClick={() => set({ targetFile: t.path })}
                  className={`min-w-0 rounded-lg border px-3 py-2 text-left ${
                    form.targetFile === t.path
                      ? 'border-sky-500/60 bg-sky-500/10'
                      : 'border-slate-800 bg-slate-950/50 hover:border-slate-700'
                  }`}
                >
                  <div className="text-xs font-medium text-slate-100">
                    {t.layer === 'shared' ? '同步到其他电脑' : '只在这台电脑'}
                  </div>
                  <div className="mt-0.5 truncate font-mono text-[11px] text-slate-500" title={t.path}>
                    {t.displayPath}
                  </div>
                </button>
              ))}
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <Labeled label="分组（可空）">
              <ComboInput
                ariaLabel="分组"
                value={form.group}
                onChange={(group) => set({ group })}
                suggestions={groups}
                showAllOnExactMatch
                placeholder="选已有的，或输入新组名"
              />
            </Labeled>
            <Labeled label="跳板（可空）">
              <ComboInput
                ariaLabel="跳板"
                value={form.proxyJump}
                onChange={(proxyJump) => set({ proxyJump })}
                options={jumpOptions(form, ssh.hosts)}
                showAllOnExactMatch
                minDropdownWidth={300}
                placeholder="先连到哪台，再连过去"
              />
            </Labeled>
          </div>
          {warnings.map((w) => (
            <p key={w} className="text-[11px] text-amber-300">
              {w}
            </p>
          ))}

          <div className="space-y-2">
            <div className="text-[11px] text-slate-400">密钥（可空，按顺序尝试）</div>
            {identityRows.map((value, i) => (
              <div key={i} className="flex items-center gap-2">
                <ComboInput
                  className="min-w-0 flex-1"
                  ariaLabel={`密钥 ${i + 1}`}
                  value={value}
                  onChange={(v) => setIdentity(i, v)}
                  suggestions={keys}
                  showAllOnExactMatch
                  placeholder="不填就用默认密钥"
                />
                {form.identityFiles.length > 0 && (
                  <RemoveButton
                    label={`删除密钥 ${i + 1}`}
                    onClick={() => set({ identityFiles: form.identityFiles.filter((_, j) => j !== i) })}
                  />
                )}
              </div>
            ))}
            {form.identityFiles.some(Boolean) && (
              <AddButton onClick={() => set({ identityFiles: [...form.identityFiles, ''] })}>再加一把</AddButton>
            )}
          </div>

          <div className="space-y-2 border-t border-slate-800 pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-[11px] text-slate-400">其他参数</div>
              <AddButton onClick={() => set({ extras: [...form.extras, { key: '', value: '' }] })}>新增参数</AddButton>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs text-slate-300">把本机的密钥代理转发过去 (ForwardAgent)</span>
              <div className="w-36 shrink-0">
                <Select
                ariaLabel="转发密钥代理"
                value={form.forwardAgent}
                onChange={(forwardAgent) => set({ forwardAgent })}
                options={[
                  { value: '', label: '不设置' },
                  { value: 'yes', label: '是' },
                  { value: 'no', label: '否' },
                  ...(['', 'yes', 'no'].includes(form.forwardAgent)
                    ? []
                    : [{ value: form.forwardAgent, label: form.forwardAgent }]),
                ]}
                />
              </div>
            </div>
            {form.extras.map((o, i) => (
              <div key={i} className="flex items-center gap-2">
                <ComboInput
                  className="w-2/5 shrink-0"
                  ariaLabel="参数名称"
                  value={o.key}
                  onChange={(key) => set({ extras: form.extras.map((x, j) => (j === i ? { ...x, key } : x)) })}
                  options={EXTRA_KEYS}
                  minDropdownWidth={320}
                  placeholder="LocalForward"
                />
                <input
                  aria-label={`${o.key || '参数'}的值`}
                  value={o.value}
                  onChange={(e) =>
                    set({ extras: form.extras.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)) })
                  }
                  placeholder="8080 localhost:80"
                  className={inputClass}
                />
                <RemoveButton
                  label={`删除参数 ${o.key}`}
                  onClick={() => set({ extras: form.extras.filter((_, j) => j !== i) })}
                />
              </div>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-800 px-5 py-3">
          {(showIssue || error) && (
            <p role="alert" className="min-w-0 flex-1 text-xs break-words text-rose-300">
              {error || issue}
            </p>
          )}
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg border border-slate-700 px-4 py-2 text-xs text-slate-300 hover:bg-slate-800"
          >
            取消
          </button>
          <button
            type="submit"
            disabled={busy}
            className="rounded-lg bg-sky-600 px-4 py-2 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-50"
          >
            {busy ? '生成预览…' : '预览并保存'}
          </button>
        </div>
      </form>
    </Modal>
  );
};
