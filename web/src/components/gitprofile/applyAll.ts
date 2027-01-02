import { gitProfileApi } from '../../api/client';
import type { EditPreviewResponse, FileChange, GitProfileApplyResult, GitProfileLayer } from '../../types/api';
import { targetLabel } from './profileModel';

interface Planned {
  layer: GitProfileLayer;
  result: GitProfileApplyResult;
}

const name = (layer: GitProfileLayer) => (layer.target ? targetLabel(layer.target) : layer.machine);

const labelled = ({ layer, result }: Planned): FileChange[] =>
  result.changes.map((c) => ({
    ...c,
    path: `${layer.machine}:${c.path}`,
    display_path: `${name(layer)} · ${c.display_path}`,
  }));

/** 合并各台机器的附注，并标明是哪一台。 */
const notes = (items: Planned[]) =>
  items.flatMap(({ layer, result }) => (result.note ? [`${name(layer)}：${result.note}`] : [])).join('；') || undefined;

/**
 * 一次更新多台机器：先逐台预览并合成一份差别，确认后逐台写入。
 * 连不上的机器跳过；目标机器原有的设置一律保留。
 */
export function applyAll(layers: GitProfileLayer[], onSkipped: (message: string) => void) {
  let planned: Planned[] = [];

  const preview = async (): Promise<EditPreviewResponse> => {
    const outcomes = await Promise.allSettled(
      layers.map((l) => gitProfileApi.apply({ machine: l.machine, remove_keys: [], dry_run: true })),
    );
    const failed: string[] = [];
    planned = [];
    outcomes.forEach((o, i) => {
      if (o.status === 'fulfilled') planned.push({ layer: layers[i], result: o.value });
      else failed.push(`${name(layers[i])}：${(o.reason as Error).message}`);
    });
    if (planned.length === 0) throw new Error(failed.join('；'));
    if (failed.length > 0) onSkipped(`这次跳过 ${failed.join('；')}`);
    return {
      dry_run: true,
      has_diff: planned.some((p) => p.result.has_diff),
      changes: planned.flatMap(labelled),
      note: notes(planned),
    };
  };

  const commit = async (): Promise<EditPreviewResponse> => {
    const backups: string[] = [];
    const done: Planned[] = [];
    const failed: string[] = [];
    const remaining: Planned[] = [];
    for (const item of planned) {
      const { layer, result } = item;
      if (!result.has_diff) continue;
      try {
        const res = await gitProfileApi.apply({
          machine: layer.machine,
          remove_keys: [],
          plan_id: result.plan_id,
          dry_run: false,
        });
        done.push(item);
        if (res.backup_id) backups.push(res.backup_id);
      } catch (err) {
        failed.push(`${name(layer)}：${(err as Error).message}`);
        remaining.push(item);
      }
    }
    // 在同一个窗口里重试时，只做还没成功的。
    planned = remaining;
    if (failed.length > 0) {
      throw new Error(`${done.length > 0 ? `${done.map((d) => name(d.layer)).join('、')} 已应用；` : ''}失败的有 ${failed.join('；')}`);
    }
    return {
      dry_run: false,
      has_diff: done.length > 0,
      changes: [],
      backup_id: backups.join('、') || undefined,
      note: notes(done),
    };
  };

  return { preview, commit };
}
