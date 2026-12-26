import React from 'react';
import { ComboInput } from '../ComboInput';
import { Select } from '../Select';
import type { FileCardProps } from './cardTypes';
import { AddButton, Labeled, RemoveButton } from '../controls';
import { FieldList, hasSavedFields, resetFields } from './FieldsCard';
import { hostRuleModel } from './listModels';
import { MoveTargetMenu } from './MoveTargetMenu';
import { SettingsCard } from './SettingsCard';
import { useListDraft } from './useListDraft';

const PROXIES = ['http://127.0.0.1:7890', 'socks5://127.0.0.1:7890', 'http://127.0.0.1:7897'];
const HOSTS = ['https://github.com', 'https://gitlab.com', 'https://bitbucket.org'];

/** 全局代理等单值设置，加上“只对某个网站生效”的代理和证书设置。 */
export const NetworkCard: React.FC<FileCardProps & { onlyFields?: string[] }> = (props) => {
  const { module, target, draft, pending, onChange, moveCtx } = props;
  const list = useListDraft(
    draft.hostRules,
    () => hostRuleModel.parse(target.entries),
    [target.entries],
    (hostRules) => onChange({ hostRules }),
  );
  const canClear = hasSavedFields(props) || Boolean(list.clear);

  return (
    <SettingsCard
      module={module}
      pending={pending}
      onRevert={() => onChange({ fields: resetFields(props, 'revert'), hostRules: undefined })}
      onClear={
        canClear
          ? () => {
              onChange({ fields: resetFields(props, 'clear') });
              list.clear?.();
            }
          : undefined
      }
    >
      <FieldList {...props} />
      <div className="space-y-2 border-t border-slate-800/70 pt-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-xs font-medium text-slate-100">只对某个网站生效</div>
            <p className="mt-0.5 text-[11px] text-slate-400">例如只让 GitHub 走代理，不影响公司内网</p>
          </div>
          <AddButton
            onClick={() =>
              list.add({ scheme: 'http', hostUrl: 'https://github.com', proxy: PROXIES[0], sslVerify: '' })
            }
          >
            新增网站
          </AddButton>
        </div>
        {list.rows.map((r) => (
          <div
            key={r.id}
            className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-2 rounded-lg border border-slate-800 bg-slate-950/50 p-3 @xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1.2fr)_minmax(0,1fr)_auto]"
          >
            <Labeled label="网站" className="col-span-2 @xl:col-span-1">
              <ComboInput
                ariaLabel="网站"
                value={r.hostUrl}
                onChange={(hostUrl) => list.update(r.id, { hostUrl })}
                suggestions={HOSTS}
                showAllOnExactMatch
                placeholder="https://github.com"
              />
            </Labeled>
            <Labeled label="代理" className="col-span-2 @xl:col-span-1">
              <ComboInput
                ariaLabel="代理"
                value={r.proxy}
                onChange={(proxy) => list.update(r.id, { proxy })}
                suggestions={PROXIES}
                showAllOnExactMatch
                placeholder="留空就不单独设代理"
              />
            </Labeled>
            <Labeled label="证书校验">
              <Select
                ariaLabel="证书校验"
                value={r.sslVerify}
                onChange={(sslVerify) => list.update(r.id, { sslVerify })}
                options={[
                  { value: '', label: '跟随上面的设置' },
                  { value: 'true', label: '校验' },
                  { value: 'false', label: '跳过' },
                ]}
              />
            </Labeled>
            <div className="flex items-center gap-1.5">
              {moveCtx && r.hostUrl.trim() && (
                <MoveTargetMenu
                  ariaLabel={`移动 ${r.hostUrl} 的设置`}
                  destinations={moveCtx.destinations(target.path)}
                  onMove={(destPath) =>
                    moveCtx.moveListRow(
                      'hostRules',
                      hostRuleModel,
                      target,
                      r,
                      destPath,
                      (a, b) => a.scheme === b.scheme && a.hostUrl.trim() === b.hostUrl.trim(),
                    )
                  }
                />
              )}
              <RemoveButton label={`删除 ${r.hostUrl} 的设置`} onClick={() => list.remove(r.id)} />
            </div>
          </div>
        ))}
      </div>
    </SettingsCard>
  );
};
