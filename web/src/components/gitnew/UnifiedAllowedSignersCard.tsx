import React, { useMemo, useState } from 'react';
import { ChevronDown, FolderOpen, Trash2 } from 'lucide-react';
import { api } from '../../api/client';
import type { GitOverview } from '../../types/api';
import { collapseHome } from '../collapseHome';
import { AddButton, EmptyHint, inputClass, Labeled, RemoveButton, SmallButton } from '../controls';
import type { GitModuleDef } from '../git/catalog';
import { parseSigners, type SignerRow } from '../git/listModels';
import { SettingsCard } from '../git/SettingsCard';
import { mergeSigning, parseSigning, withSigning } from '../git/signingModel';
import { homeOf, type GitTarget } from '../git/targets';
import { useListDraft } from '../git/useListDraft';
import { DirBrowserModal } from './AddConfigFileModal';
import { FileSelectPill } from './FileSelectPill';
import { buildFileChoices, getTargetMeta } from './unifiedModel';
import type { UnifiedCardContext } from './UnifiedFieldList';

interface UnifiedAllowedSignersCardProps {
  module: GitModuleDef;
  git: GitOverview;
  ctx: UnifiedCardContext;
}

interface AllowedFileLayer {
  target: GitTarget;
  value: string;
}

export const UnifiedAllowedSignersCard: React.FC<UnifiedAllowedSignersCardProps> = ({
  module,
  git,
  ctx,
}) => {
  const { allTargets, scopeTargets, stackIndexMap, defaultTarget, drafts, controller, changes } = ctx;
  const home = homeOf(git);
  const [preferredOwnerPath, setPreferredOwnerPath] = useState<string | null>(null);
  const [expandedLayers, setExpandedLayers] = useState(false);
  const [browsing, setBrowsing] = useState(false);

  const list = useListDraft(
    drafts.signers,
    () => parseSigners(git),
    [git.allowed_signers],
    (signers) => controller.updateShared({ signers }),
  );

  // 解析当前范围（或全栈）里 gpg.ssh.allowedSignersFile 的归属与覆盖层级。
  const layers: AllowedFileLayer[] = useMemo(() => {
    const out: AllowedFileLayer[] = [];
    for (const target of scopeTargets) {
      const saved = parseSigning(target.entries);
      const val = mergeSigning(saved, drafts.files[target.path]?.signing).allowedFile.trim();
      if (val) out.push({ target, value: val });
    }
    return out;
  }, [scopeTargets, drafts.files]);

  const activeLayer = layers.at(-1);
  const overriddenLayers = layers.slice(0, -1);
  const ownerTarget =
    activeLayer?.target ??
    (preferredOwnerPath ? allTargets.find((t) => t.path === preferredOwnerPath) : undefined) ??
    defaultTarget;
  const pointerValue = activeLayer?.value ?? '';
  const hasPointer = pointerValue !== '';

  const setPointerValue = (target: GitTarget, nextPath: string) => {
    const saved = parseSigning(target.entries);
    controller.updateFile(target.path, {
      signing: withSigning(saved, drafts.files[target.path]?.signing, { allowedFile: nextPath }),
    });
  };

  const movePointer = (fromTarget: GitTarget, toTarget: GitTarget) => {
    if (fromTarget.path === toTarget.path || !pointerValue) return;
    setPointerValue(fromTarget, '');
    setPointerValue(toTarget, pointerValue);
  };

  const pointerChoices = useMemo(
    () =>
      buildFileChoices(allTargets, stackIndexMap, (dest) => {
        if (dest.path === ownerTarget.path || !hasPointer) return undefined;
        const saved = parseSigning(dest.entries);
        const existing = mergeSigning(saved, drafts.files[dest.path]?.signing).allowedFile.trim();
        return existing ? `目标已有「${existing}」，切换将覆盖` : undefined;
      }),
    [allTargets, stackIndexMap, ownerTarget.path, hasPointer, drafts.files],
  );

  const pickDirectory = async () => {
    const base = pointerValue || git.signing.allowed_signers_file;
    const startDir = base.includes('/') ? base.slice(0, base.lastIndexOf('/')) || home : home;
    try {
      const res = await api.pickDir(startDir, '选择存放 allowed_signers 的目录');
      if (res.supported) {
        if (!res.canceled && res.path) {
          const baseName = base.split('/').filter(Boolean).pop() || 'allowed_signers';
          const dir = res.display_path || res.path;
          setPointerValue(ownerTarget, `${dir.replace(/\/$/, '')}/${baseName}`);
        }
        return;
      }
    } catch {
      // fallback to built-in browser
    }
    setBrowsing(true);
  };

  const principal = git.global_user.email;
  const candidates = [
    ...git.one_password_keys.map((k) => ({
      label: k.source === '1password-agent' ? `1Password ${k.comment || ''}` : '1Password 公钥',
      line: k.public_key_line || k.value,
    })),
    ...git.local_pub_keys.map((k) => ({ label: k.value, line: k.public_key_line || '' })),
  ]
    .map(({ label, line }) => {
      const [key_type, public_key, ...comment] = line.trim().split(/\s+/);
      return { label: label.trim(), key_type, public_key, comment: comment.join(' ') };
    })
    .filter((c) => c.public_key && !list.rows.some((r) => r.public_key.trim() === c.public_key));

  const signerPending = changes.find((c) => c.module === 'allowed_signers');
  const pointerDirty = scopeTargets.some(
    (t) => drafts.files[t.path]?.signing?.allowedFile !== undefined,
  );
  const pending =
    signerPending ??
    (pointerDirty
      ? {
          module: 'allowed_signers',
          targetPath: ownerTarget.path,
          title: module.title,
          count: 1,
        }
      : undefined);

  const revertAll = () => {
    list.revert();
    for (const t of scopeTargets) {
      const s = drafts.files[t.path]?.signing;
      if (s && s.allowedFile !== undefined) {
        const saved = parseSigning(t.entries);
        controller.updateFile(t.path, {
          signing: withSigning(saved, s, { allowedFile: saved.allowedFile }),
        });
      }
    }
  };

  return (
    <>
      <SettingsCard
        module={module}
        pending={pending}
        onRevert={revertAll}
        actions={
          <AddButton
            onClick={() =>
              list.add({ principal, key_type: 'ssh-ed25519', public_key: '', comment: '' })
            }
          >
            新增签名者
          </AddButton>
        }
      >
        {/* allowed_signers 文件路径 + gpg.ssh.allowedSignersFile 保存到哪个配置文件 */}
        {!ctx.profile && (
          <div className="space-y-2 rounded-xl border border-[var(--gs-border)] bg-[var(--gs-workspace)] p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-[12px] font-medium text-[var(--gs-text)]">
                  授权签名者文件路径 <code className="ml-1 text-[11px] text-[var(--gs-text-3)]">gpg.ssh.allowedSignersFile</code>
                </div>
                <p className="mt-0.5 text-[11px] text-[var(--gs-text-3)]">
                  可放在本机或 Dropbox / dotfiles 同步目录；右侧选择这条指向配置写进哪个配置文件。
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
              <input
                aria-label="授权签名者文件路径"
                value={pointerValue}
                onChange={(e) => setPointerValue(ownerTarget, e.target.value)}
                placeholder={collapseHome(git.signing.allowed_signers_file, home)}
                className={`${inputClass} font-mono`}
              />
              <SmallButton type="button" onClick={() => setBrowsing(true)} className="shrink-0">
                <FolderOpen className="h-3.5 w-3.5" />
                浏览
              </SmallButton>
              <SmallButton type="button" onClick={() => void pickDirectory()} className="shrink-0">
                选目录
              </SmallButton>
              <FileSelectPill
                ariaLabel="选择 allowedSignersFile 配置保存在哪个配置文件"
                choices={pointerChoices}
                selectedPath={ownerTarget.path}
                hasValue={hasPointer}
                prefix={hasPointer ? '指针在' : '写入'}
                onSelect={(destPath) => {
                  const dest = allTargets.find((t) => t.path === destPath);
                  if (!dest) return;
                  if (!hasPointer) {
                    setPreferredOwnerPath(destPath);
                    return;
                  }
                  movePointer(ownerTarget, dest);
                }}
              />
            </div>

            {!hasPointer && (
              <p className="text-[11px] text-[var(--gs-text-3)]">
                当前未单独指定路径，默认读写：{collapseHome(git.signing.allowed_signers_file, home)}
              </p>
            )}

            {overriddenLayers.length > 0 && (
              <div>
                <button
                  type="button"
                  onClick={() => setExpandedLayers((v) => !v)}
                  className="inline-flex items-center gap-1 rounded-full bg-[var(--gs-warn-bg)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--gs-warn-text)]"
                >
                  <span>另有 {overriddenLayers.length} 个低优先级文件也设置了路径（已被覆盖）</span>
                  <ChevronDown
                    className={`h-3 w-3 transition-transform ${expandedLayers ? 'rotate-180' : ''}`}
                  />
                </button>
                {expandedLayers && (
                  <ul className="mt-1.5 space-y-1 rounded-lg border border-[var(--gs-border)] bg-[var(--gs-card)] p-2 text-[11px]">
                    {overriddenLayers.map((layer) => {
                      const meta = getTargetMeta(layer.target, stackIndexMap);
                      return (
                        <li
                          key={layer.target.path}
                          className="flex flex-wrap items-center justify-between gap-2"
                        >
                          <span className="text-[var(--gs-text-2)]">
                            {meta.badge ? `${meta.badge} ` : ''}
                            {meta.title}：<code className="text-[var(--gs-text)]">{layer.value}</code>
                          </span>
                          <button
                            type="button"
                            onClick={() => setPointerValue(layer.target, '')}
                            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-[var(--gs-text-3)] hover:bg-[var(--gs-danger-bg)] hover:text-[var(--gs-danger-text)]"
                          >
                            <Trash2 className="h-3 w-3" />
                            清理旧值
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            )}
          </div>
        )}

        {candidates.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className="text-slate-400">本机的公钥：</span>
            {candidates.map((c) => (
              <SmallButton
                key={c.public_key}
                className="px-2! py-0.5! text-[11px]!"
                onClick={() =>
                  list.add({
                    principal,
                    key_type: c.key_type,
                    public_key: c.public_key,
                    comment: c.comment,
                  })
                }
              >
                + {c.label}
              </SmallButton>
            ))}
          </div>
        )}

        {list.rows.length === 0 ? (
          <EmptyHint>列表是空的，本机验证签名时不会认任何人</EmptyHint>
        ) : (
          <div className="space-y-2">
            {list.rows.map((r: SignerRow) => (
              <div
                key={r.id}
                className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-2 rounded-lg border border-slate-800 bg-slate-950/50 p-3 @xl:grid-cols-[minmax(0,1.3fr)_minmax(0,0.9fr)_minmax(0,1.5fr)_minmax(0,0.8fr)_auto]"
              >
                {(
                  [
                    ['principal', '邮箱', 'you@example.com'],
                    ['key_type', '密钥类型', 'ssh-ed25519'],
                    ['public_key', '公钥', 'AAAAC3Nza...'],
                    ['comment', '备注（可空）', ''],
                  ] as const
                ).map(([key, label, placeholder]) => (
                  <Labeled
                    key={key}
                    label={label}
                    className={key === 'comment' ? '' : 'col-span-2 @xl:col-span-1'}
                  >
                    <input
                      aria-label={label}
                      value={r[key]}
                      onChange={(e) => list.update(r.id, { [key]: e.target.value })}
                      placeholder={placeholder}
                      className={inputClass}
                    />
                  </Labeled>
                ))}
                <RemoveButton label={`删除签名者 ${r.principal}`} onClick={() => list.remove(r.id)} />
              </div>
            ))}
          </div>
        )}
      </SettingsCard>

      {browsing && (
        <DirBrowserModal
          initialDir={
            (pointerValue || git.signing.allowed_signers_file).includes('/')
              ? (pointerValue || git.signing.allowed_signers_file).slice(
                  0,
                  (pointerValue || git.signing.allowed_signers_file).lastIndexOf('/'),
                )
              : home
          }
          includeFiles
          fileRole="any"
          onClose={() => setBrowsing(false)}
          onSelectFile={(fileDisplayPath) => {
            setPointerValue(ownerTarget, fileDisplayPath);
            setBrowsing(false);
          }}
          onSelect={(dirDisplayPath) => {
            const baseName =
              (pointerValue || git.signing.allowed_signers_file).split('/').filter(Boolean).pop() ||
              'allowed_signers';
            setPointerValue(ownerTarget, `${dirDisplayPath.replace(/\/$/, '')}/${baseName}`);
            setBrowsing(false);
          }}
        />
      )}
    </>
  );
};
