import { useMemo, useRef, useState } from 'react';
import type { ROSPortMapping, ROSPortMappingConfig } from '../../types/api';
import { useSessionState } from '../useSessionState';
import {
  createRow,
  emptyPortMappingForm,
  formFromConfig,
  isBlankRow,
  portMappingSignature,
  type PortMappingForm,
  type PortMappingGlobals,
  type PortMappingRow,
} from './portMappingModel';

/** replace：先清掉旧映射再写入；append：只添加，不动现有规则。 */
export type PortMappingMode = 'replace' | 'append';

/** 端口映射表单状态。切换页面时保留，后台刷新不会覆盖未保存的修改。 */
export function usePortMapping() {
  const [form, setForm] = useSessionState<PortMappingForm>('ros.pm.form', emptyPortMappingForm);
  const [baseline, setBaseline] = useSessionState<PortMappingForm | null>('ros.pm.baseline', null);
  const [chosenMode, setChosenMode] = useSessionState<PortMappingMode | null>('ros.pm.mode', null);
  const [removed, setRemoved] = useState<{ row: PortMappingRow; index: number } | null>(null);
  const latest = useRef({ form, baseline });
  latest.current = { form, baseline };

  const edited = useMemo(
    () => baseline !== null && portMappingSignature(form) !== portMappingSignature(baseline),
    [form, baseline],
  );

  const filledRows = form.rows.filter((row) => !isBlankRow(row));
  const selectedRows = filledRows.filter((row) => row.selected);
  // Replacing with only part of the list would drop the rest from the router, so default to append.
  const mode: PortMappingMode =
    chosenMode ?? (selectedRows.length === filledRows.length ? 'replace' : 'append');

  const reset = (next: PortMappingForm) => {
    setForm(next);
    setChosenMode(null);
    setRemoved(null);
  };

  const setRows = (update: (rows: PortMappingRow[]) => PortMappingRow[]) =>
    setForm((prev) => ({ ...prev, rows: update(prev.rows) }));

  return {
    form,
    edited,
    filledRows,
    selectedRows,
    mode,
    removed: removed?.row ?? null,
    setMode: setChosenMode,

    /** 填入从文件读到的内容；force 为 false 时不覆盖未保存的修改。 */
    seed(cfg: ROSPortMappingConfig, force: boolean) {
      const incoming = formFromConfig(cfg);
      const current = latest.current;
      if (!force && current.baseline) {
        const baselineSignature = portMappingSignature(current.baseline);
        const hasEdits = portMappingSignature(current.form) !== baselineSignature;
        if (hasEdits || portMappingSignature(incoming) === baselineSignature) return;
      }
      setBaseline(incoming);
      reset(incoming);
    },
    /** 从 .conf 导入到当前表单，保留原有基线以便触发未保存对比与还原。 */
    importConfig(cfg: ROSPortMappingConfig) {
      reset(formFromConfig(cfg));
    },
    markSaved() {
      setBaseline(latest.current.form);
      setRemoved(null);
    },
    revert() {
      if (baseline) reset(baseline);
    },

    updateGlobals(patch: Partial<PortMappingGlobals>) {
      setForm((prev) => ({ ...prev, globals: { ...prev.globals, ...patch } }));
    },
    updateRow(id: number, patch: Partial<ROSPortMapping>) {
      setRows((rows) => rows.map((row) => (row.id === id ? { ...row, ...patch } : row)));
    },
    setSelected(ids: number[], selected: boolean) {
      setChosenMode(null);
      setRows((rows) => rows.map((row) => (ids.includes(row.id) ? { ...row, selected } : row)));
    },
    /** 在末尾新增空白行；已有空白行时直接复用。返回该行 id。 */
    addRow(): number {
      const blank = form.rows.find(isBlankRow);
      if (blank) return blank.id;
      const row = createRow();
      setRows((rows) => [...rows, row]);
      return row.id;
    },
    duplicateRow(source: PortMappingRow): number {
      const copy = createRow(source);
      setRows((rows) => rows.flatMap((row) => (row.id === source.id ? [row, copy] : [row])));
      return copy.id;
    },
    removeRow(row: PortMappingRow) {
      setRemoved(isBlankRow(row) ? null : { row, index: form.rows.indexOf(row) });
      setRows((rows) => rows.filter((r) => r.id !== row.id));
    },
    undoRemove() {
      if (!removed) return;
      setRows((rows) => [...rows.slice(0, removed.index), removed.row, ...rows.slice(removed.index)]);
      setRemoved(null);
    },
  };
}

export type PortMappingState = ReturnType<typeof usePortMapping>;
