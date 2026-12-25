import React, { useState } from 'react';
import { ArrowLeftRight, X } from 'lucide-react';
import type { HostEntry, TunnelInfo } from '../../types/api';
import { ComboInput } from '../ComboInput';
import { inputClass, Labeled } from '../controls';
import { Modal } from '../Modal';
import { hostOptions } from '../ssh/hostModel';
import { IconBox, PrimaryButton, SecondaryButton } from '../ui/primitives';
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

const MODES: { id: TunnelForm['mode']; title: string }[] = [
  { id: 'local', title: '在本机用远端的服务' },
  { id: 'remote', title: '让远端用本机的服务' },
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
        className="flex max-h-[90vh] w-full max-w-[500px] flex-col overflow-hidden rounded-[24px] border border-[var(--gs-border)] bg-[var(--gs-card)] shadow-[var(--gs-shadow-pop)]"
      >
        <div className="flex items-start justify-between gap-3 px-6 pt-5 pb-3">
          <div className="flex items-center gap-3">
            <IconBox tone="tunnel">
              <ArrowLeftRight className="h-[18px] w-[18px]" />
            </IconBox>
            <div>
              <h3 className="text-[16px] font-medium break-all text-[var(--gs-text)]">
                {form.original ? `编辑 ${form.original.name}` : '新建隧道'}
              </h3>
              <p className="text-[12px] text-[var(--gs-text-3)]">设置本机端口和远端服务地址。</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="关闭"
            className="rounded-full p-1.5 text-[var(--gs-text-3)] hover:bg-[var(--gs-input)] hover:text-[var(--gs-text)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 overflow-y-auto px-6 py-3">
          <div role="radiogroup" aria-label="方向" className="grid grid-cols-2 rounded-full bg-[var(--gs-input)] p-1">
            {MODES.map((m) => {
              const active = form.mode === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => set({ mode: m.id })}
                  className={`rounded-full px-3 py-1.5 text-center text-[13px] font-medium transition ${
                    active ? 'bg-[var(--gs-card)] text-[var(--gs-text)] shadow-xs' : 'text-[var(--gs-text-2)] hover:text-[var(--gs-text)]'
                  }`}
                >
                  {m.title}
                </button>
              );
            })}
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

          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_9.5rem]">
            <Labeled label={local ? '远端服务地址' : '本机服务地址'}>
              <input
                aria-label="服务地址"
                value={form.target}
                onChange={(e) => set({ target: e.target.value })}
                placeholder="5432 或 127.0.0.1:6379"
                className={inputClass}
              />
            </Labeled>
            <Labeled label={local ? '本机端口' : '远端端口'}>
              <input
                aria-label="打开用的端口"
                inputMode="numeric"
                value={form.listenPort}
                onChange={(e) => set({ listenPort: e.target.value })}
                placeholder={splitEndpoint(form.target.trim()).port || '16380'}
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

          <details open={Boolean(form.jumpHost || form.identityFile || form.sshPort || !isLoopback(form.listenBind)) || undefined}>
            <summary className="cursor-pointer text-[13px] font-medium text-[var(--gs-text-2)] hover:text-[var(--gs-text)]">
              高级设置
            </summary>
            <div className="mt-3 space-y-3 border-t border-[var(--gs-divider)] pt-3">
              <label className="flex items-start gap-2 text-[13px] text-[var(--gs-text-2)]">
                <input
                  type="checkbox"
                  checked={!isLoopback(form.listenBind)}
                  onChange={(e) => setForm(withLanAccess(form, e.target.checked))}
                  className="mt-0.5"
                />
                <span>
                  {local ? '局域网里的其他设备也能用' : '远端网络里的其他设备也能用'}
                  {!local && !isLoopback(form.listenBind) && (
                    <span className="block text-[11px] text-[var(--gs-text-3)]">
                      远端的 sshd 要开启 GatewayPorts 才有效
                    </span>
                  )}
                </span>
              </label>
              <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_5rem]">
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
            </div>
          </details>

          {!issue && (
            <p className="rounded-[12px] bg-[var(--gs-workspace)] px-3 py-2 text-[12px] break-all text-[var(--gs-text-2)]">
              {describeTunnel(form)}
            </p>
          )}
          {error && <TunnelError text={error} />}
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[var(--gs-divider)] px-6 py-4">
          {showIssue && (
            <p role="alert" className="min-w-0 flex-1 text-[12px] text-[var(--gs-danger-text)]">
              {issue}
            </p>
          )}
          <SecondaryButton disabled={busy} onClick={onCancel}>
            取消
          </SecondaryButton>
          <PrimaryButton type="submit" disabled={busy}>
            {busy ? '连接中…' : '保存并连接'}
          </PrimaryButton>
        </div>
      </form>
    </Modal>
  );
};
