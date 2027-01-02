import React, { useMemo } from 'react';
import { api } from '../../api/client';
import type { EditPreviewResponse, SSHOverview } from '../../types/api';
import { toHostPayload, type HostForm } from './hostForm';
import { HostFormModal } from './HostFormModal';
import { writableTargets } from './hostModel';

interface HostEditorProps {
  ssh: SSHOverview;
  form: HostForm;
  onClose: () => void;
  onRequestDiff: (
    title: string,
    buildPreview: () => Promise<EditPreviewResponse>,
    applyCommit: () => Promise<EditPreviewResponse>,
  ) => Promise<void>;
  /** 写入成功后调用，带上改动前后的所有名字。 */
  onSaved: (aliases: string[]) => void;
}

/** 新增或编辑主机：填表、预览差异、写入。 */
export const HostEditor: React.FC<HostEditorProps> = ({ ssh, form, onClose, onRequestDiff, onSaved }) => {
  const targets = useMemo(() => writableTargets(ssh), [ssh]);

  const preview = async (next: HostForm): Promise<string | null> => {
    const payload = toHostPayload(next);
    let failure: string | null = null;
    await onRequestDiff(
      next.original ? `保存 ${next.original.primary_alias} 的改动` : `新增主机 ${payload.aliases[0]}`,
      async () => {
        try {
          return await api.upsertSSHHost({ ...payload, dry_run: true });
        } catch (err) {
          failure = (err as Error).message;
          throw err;
        }
      },
      async () => {
        const res = await api.upsertSSHHost({ ...payload, dry_run: false });
        onSaved([...payload.aliases, ...(next.original?.aliases ?? [])]);
        onClose();
        return res;
      },
    );
    return failure;
  };

  return <HostFormModal ssh={ssh} targets={targets} initial={form} onCancel={onClose} onPreview={preview} />;
};
