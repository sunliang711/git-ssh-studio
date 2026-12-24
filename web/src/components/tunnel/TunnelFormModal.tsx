import React, { useState } from 'react';
import type { HostEntry, TunnelInfo } from '../../types/api';
import { ComboInput } from '../ComboInput';
import { inputClass, Labeled } from '../controls';
import { Modal } from '../Modal';
import { hostOptions } from '../ssh/hostModel';
import {
  describeTunnel,
  isLoopback,
  splitEndpoint,
  suggestedName,
  tunnelFormIssue,
  withLanAccess,
  type TunnelForm,
} from './tunnelForm';
import { TunnelError } from './TunnelError';

interface TunnelFormModalProps {
  initial: TunnelForm;
  hosts: HostEntry[];
  tunnels: TunnelInfo[];
  onCancel: () => void;
  /** 保存并连接；返回错误信息时表单保留。 */
  onSave: (form: TunnelForm) => Promise<string | null>;
}

const MODES: { id: TunnelForm['mode']; title: string; hint: string }[] = [
  { id: 'local', title: '在本机用远端的服务', hint: '比如连服务器上的数据库' },
  { id: 'remote', title: '让远端用本机的服务', hint: '比如把本机网页给服务器访问' },
];

export const TunnelFormModal: React.FC<TunnelFormModalProps> = ({ initial, hosts, tunnels, onCancel, onSave }) => {
  const [form, setForm] = useState(initial);
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const set = (patch: Partial<TunnelForm>) => {
    setForm((prev) => ({ ...prev, ...patch }));
    setError(null);
  };
  const issue = tunnelFormIssue(form, tunnels);
  const showIssue = issue && (touched || (form.sshHost.trim() !== '' && form.target.trim() !== ''));
  const local = form.mode === 'local';
  const options = hostOptions(hosts);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (issue) return;
    setBusy(true);
    setError(await onSave(form));
    setBusy(false);
  };

  return (
    <Modal>
      <form
        onSubmit={submit}
        className="flex max-h-[90vh] w-full max-w-lg flex-col rounded-xl border border-slate-700 bg-slate-900 shadow-2xl"
      >
        <h3 className="border-b border-slate-800 px-5 py-4 text-base font-semibold break-all text-slate-100">
          {form.original ? `编辑 ${form.original.name}` : '新建隧道'}
        </h3>
        <div className="space-y-4 overflow-y-auto px-5 py-4">
          <div role="radiogroup" aria-label="方向" className="grid gap-2 sm:grid-cols-2">
            {MODES.map((m) => (
              <button
                key={m.id}
                type="button"
                role="radio"
                aria-checked={form.mode === m.id}
                onClick={() => set({ mode: m.id })}
                className={`rounded-lg border px-3 py-2 text-left ${
                  form.mode === m.id
                    ? 'border-sky-500/60 bg-sky-500/10'
                    : 'border-slate-800 bg-slate-950/50 hover:border-slate-700'
                }`}
              >
                <div className="text-xs font-medium text-slate-100">{m.title}</div>
                <div className="mt-0.5 text-[11px] text-slate-500">{m.hint}</div>
              </button>
            ))}
          </div>
          <Labeled label="SSH 主机">
            <ComboInput
              ariaLabel="SSH 主机"
              value={form.sshHost}
              onChange={(sshHost) => set({ sshHost })}
              options={options}
              showAllOnExactMatch
              placeholder="选一台，或输入 user@host"
            />
          </Labeled>
          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_9rem]">
            <Labeled label={local ? '远端的服务，从 SSH 主机上看' : '本机的服务'}>
              <input
                aria-label="服务地址"
                value={form.target}
                onChange={(e) => set({ target: e.target.value })}
                placeholder="5432 或 10.0.0.5:5432"
                className={inputClass}
              />
            </Labeled>
            <Labeled label={local ? '在本机用哪个端口' : '在远端用哪个端口'}>
              <input
                aria-label="打开用的端口"
                inputMode="numeric"
                value={form.listenPort}
                onChange={(e) => set({ listenPort: e.target.value })}
                placeholder={splitEndpoint(form.target.trim()).port || '和服务一样'}
                className={inputClass}
              />
            </Labeled>
          </div>
          <Labeled label="名称">
            <input
              aria-label="名称"
              value={form.name}
              onChange={(e) => set({ name: e.target.value })}
              placeholder={suggestedName(form) || '不填会自动取一个'}
              className={inputClass}
            />
          </Labeled>
          <label className="flex items-start gap-2 text-xs text-slate-300">
            <input
              type="checkbox"
              checked={!isLoopback(form.listenBind)}
              onChange={(e) => setForm(withLanAccess(form, e.target.checked))}
              className="mt-0.5"
            />
            <span>
              {local ? '局域网里的其他设备也能用' : '远端网络里的其他设备也能用'}
              {!local && !isLoopback(form.listenBind) && (
                <span className="block text-[11px] text-slate-500">远端的 sshd 要开启 GatewayPorts 才有效</span>
              )}
            </span>
          </label>
          <details open={Boolean(form.jumpHost || form.identityFile || form.sshPort) || undefined}>
            <summary className="cursor-pointer text-xs text-slate-400 hover:text-slate-200">
              跳板、密钥和 SSH 端口（主机里设置过就不用填）
            </summary>
            <div className="mt-3 grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_5rem]">
              <Labeled label="跳板">
                <ComboInput
                  ariaLabel="跳板"
                  value={form.jumpHost}
                  onChange={(jumpHost) => set({ jumpHost })}
                  options={options.filter((o) => o.value !== form.sshHost)}
                  showAllOnExactMatch
                  minDropdownWidth={260}
                />
              </Labeled>
              <Labeled label="密钥">
                <input
                  aria-label="密钥"
                  value={form.identityFile}
                  onChange={(e) => set({ identityFile: e.target.value })}
                  placeholder="~/.ssh/id_ed25519"
                  className={inputClass}
                />
              </Labeled>
              <Labeled label="SSH 端口">
                <input
                  aria-label="SSH 端口"
                  inputMode="numeric"
                  value={form.sshPort}
                  onChange={(e) => set({ sshPort: e.target.value })}
                  className={inputClass}
                />
              </Labeled>
            </div>
          </details>
          {!issue && (
            <p className="rounded-lg bg-slate-950/60 px-3 py-2.5 text-xs break-all text-slate-200">
              {describeTunnel(form)}
            </p>
          )}
          {error && <TunnelError text={error} />}
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-800 px-5 py-3">
          {showIssue && (
            <p role="alert" className="min-w-0 flex-1 text-xs text-rose-300">
              {issue}
            </p>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="rounded-lg border border-slate-700 px-4 py-2 text-xs text-slate-300 hover:bg-slate-800 disabled:opacity-50"
          >
            取消
          </button>
          <button
            type="submit"
            disabled={busy}
            className="rounded-lg bg-sky-600 px-4 py-2 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-50"
          >
            {busy ? '连接中…' : '保存并连接'}
          </button>
        </div>
      </form>
    </Modal>
  );
};
