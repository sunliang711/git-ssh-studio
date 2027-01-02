import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { gitProfileApi } from '../../api/client';
import type { GitProfileChoice, GitProfileImportPreview, GitProfileState } from '../../types/api';
import { ComboInput } from '../ComboInput';
import { EmptyHint, Labeled } from '../controls';
import { Modal } from '../Modal';
import { Select } from '../Select';
import { PrimaryButton, SecondaryButton } from '../ui/primitives';
import { FILE_REF_PREFIX, settingLabel } from './profileModel';

interface ImportModalProps {
  machines: string[];
  initialMachine: string;
  onImported: (state: GitProfileState, machine: string, count: number) => void;
  onClose: () => void;
}

const showValue = (v: string) => (v.startsWith(FILE_REF_PREFIX) ? `附带文件 ${v.slice(FILE_REF_PREFIX.length)}` : v || '（空）');

/** 把本机 ~/.gitconfig 里的设置分到公共层或这台机器自己的层。 */
export const ImportModal: React.FC<ImportModalProps> = ({ machines, initialMachine, onImported, onClose }) => {
  const [machine, setMachine] = useState(initialMachine);
  const [preview, setPreview] = useState<GitProfileImportPreview | null>(null);
  const [choices, setChoices] = useState<Record<string, GitProfileChoice>>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const name = machine.trim();

  // 建议放哪一层取决于这台机器已有的档案，所以改了名字要重新算。
  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      gitProfileApi
        .previewImport(name)
        .then((res) => {
          if (!active) return;
          setPreview(res);
          setChoices(Object.fromEntries(res.items.map((it) => [it.id, it.suggested])));
          setError('');
        })
        .catch((err: Error) => active && setError(err.message));
    }, 250);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [name]);

  const chosen = Object.values(choices).filter((c) => c !== 'skip').length;
  const needsMachine = !name && Object.values(choices).includes('machine');

  const submit = async () => {
    setBusy(true);
    try {
      const state = await gitProfileApi.importLocal({ machine: name, choices });
      onImported(state, name, chosen);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  return (
    <Modal>
      <div className="flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-[24px] border border-[var(--gs-border)] bg-[var(--gs-card)] shadow-[var(--gs-shadow-pop)]">
        <div className="flex items-start justify-between gap-3 px-6 pt-5 pb-4">
          <div>
            <h3 className="text-[16px] font-medium text-[var(--gs-text)]">从本机导入</h3>
            <p className="mt-1 text-[13px] text-[var(--gs-text-2)]">
              只读取本机的 ~/.gitconfig，不会修改它。注释不会带过去，私钥和密码不会进档案。
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="rounded-full p-1.5 text-[var(--gs-text-3)] hover:bg-[var(--gs-input)] hover:text-[var(--gs-text)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto px-6 pb-4">
          <Labeled label="这台机器叫什么" className="max-w-xs">
            <ComboInput
              ariaLabel="机器名称"
              value={machine}
              onChange={setMachine}
              suggestions={machines}
              placeholder="例如 macbook"
              showAllOnExactMatch
            />
          </Labeled>

          {preview && preview.warnings.length > 0 && (
            <ul className="space-y-1 rounded-[16px] bg-[var(--gs-warn-bg)] p-4 text-[13px] text-[var(--gs-warn-text)]">
              {preview.warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          )}

          {!preview && !error && <p className="text-[13px] text-[var(--gs-text-3)]">正在读取本机配置…</p>}
          {preview && preview.items.length === 0 && <EmptyHint>本机的 ~/.gitconfig 里没有可以导入的设置。</EmptyHint>}
          {preview && preview.items.length > 0 && (
            <ul className="divide-y divide-[var(--gs-divider)]">
              {preview.items.map((it) => {
                const label = settingLabel(it.id);
                return (
                  <li key={it.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-x-2 text-[13px] text-[var(--gs-text)]">
                        {label && <span className="font-medium">{label}</span>}
                        <code className="font-mono text-[12px] break-all text-[var(--gs-text-3)]">{it.id}</code>
                      </div>
                      <div className="font-mono text-[12px] break-all text-[var(--gs-text-2)]">
                        {it.values.map(showValue).join('、')}
                      </div>
                      {(it.blocked || it.reason) && (
                        <div className={`text-[12px] ${it.blocked ? 'text-[var(--gs-warn-text)]' : 'text-[var(--gs-text-3)]'}`}>
                          {it.blocked ? `${it.blocked}，不能放进档案，请留在这台机器上` : it.reason}
                        </div>
                      )}
                    </div>
                    <div className="w-32 shrink-0">
                      <Select
                        size="sm"
                        ariaLabel={`${it.id} 放在哪里`}
                        disabled={Boolean(it.blocked)}
                        value={choices[it.id] ?? 'skip'}
                        onChange={(v) => setChoices((prev) => ({ ...prev, [it.id]: v as GitProfileChoice }))}
                        options={[
                          { value: 'common', label: '公共层' },
                          { value: 'machine', label: '只给这台' },
                          { value: 'skip', label: '不导入' },
                        ]}
                      />
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--gs-divider)] px-6 py-4">
          <p role={error ? 'alert' : undefined} className="min-w-0 flex-1 text-[12px] text-[var(--gs-danger-text)]">
            {error || (needsMachine ? '有设置只给这台机器，请先填机器名称' : '')}
          </p>
          <div className="flex gap-2">
            <SecondaryButton onClick={onClose}>取消</SecondaryButton>
            <PrimaryButton disabled={busy || !preview || chosen === 0 || needsMachine} onClick={() => void submit()}>
              {busy ? '正在导入…' : `导入 ${chosen} 项`}
            </PrimaryButton>
          </div>
        </div>
      </div>
    </Modal>
  );
};
