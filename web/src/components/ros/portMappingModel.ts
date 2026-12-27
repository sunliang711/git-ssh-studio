import type { ROSPortMapping, ROSPortMappingConfig, ROSSetupConfig } from '../../types/api';
import { derivePortMappingFromSetup } from './setupTypes';

export type PortMappingGlobals = Omit<ROSPortMappingConfig, 'mappings'>;

export interface PortMappingRow extends ROSPortMapping {
  /** 仅供界面使用的稳定标识，不会写入配置。 */
  id: number;
  /** 是否写入生成的脚本；保存到 config 时始终包含全部条目。 */
  selected: boolean;
}

export interface PortMappingForm {
  globals: PortMappingGlobals;
  rows: PortMappingRow[];
}

const DEFAULT_GLOBALS: PortMappingGlobals = {
  gateway: '',
  subnet: '',
  bridge: 'br-lan',
  wan: 'pppoe-out1',
  dyn_wan_tag: 'pm-dnat',
  hairpin_tag: 'pm-hairpin',
  address_list: 'pub_ip',
};

export const emptyPortMappingForm: PortMappingForm = { globals: DEFAULT_GLOBALS, rows: [] };

let lastRowId = 0;

export function createRow(values: Partial<ROSPortMapping> = {}): PortMappingRow {
  lastRowId += 1;
  return {
    protocol: 'tcp',
    dst_port: '',
    to_addresses: '',
    to_ports: '',
    comment: '',
    src_address: '',
    ...values,
    id: lastRowId,
    selected: true,
  };
}

/** 新增后还没填任何内容的行：不参与校验，也不会保存。 */
export function isBlankRow(row: PortMappingRow): boolean {
  return !`${row.dst_port}${row.to_addresses}${row.to_ports}${row.comment}${row.src_address}`.trim();
}

export function rowLabel(row: PortMappingRow): string {
  return row.comment.trim() || `${row.protocol} ${row.dst_port.trim() || '未填端口'}`;
}

export function formFromConfig(cfg: ROSPortMappingConfig): PortMappingForm {
  const rows = (cfg.mappings || []).map((m) => createRow(m));
  const globals = { ...DEFAULT_GLOBALS };
  for (const key of Object.keys(DEFAULT_GLOBALS) as (keyof PortMappingGlobals)[]) {
    // Once a file has mappings, an empty value (such as a cleared tag) is deliberate.
    globals[key] = cfg[key] || (rows.length > 0 ? '' : DEFAULT_GLOBALS[key]);
  }
  return { globals, rows };
}

export function toPortMappingConfig(
  globals: PortMappingGlobals,
  rows: PortMappingRow[],
): ROSPortMappingConfig {
  return {
    gateway: globals.gateway.trim(),
    subnet: globals.subnet.trim(),
    bridge: globals.bridge.trim(),
    wan: globals.wan.trim(),
    dyn_wan_tag: globals.dyn_wan_tag.trim(),
    hairpin_tag: globals.hairpin_tag.trim(),
    address_list: globals.address_list.trim(),
    mappings: rows
      .filter((row) => !isBlankRow(row))
      .map((row) => ({
        protocol: row.protocol.trim(),
        dst_port: row.dst_port.trim(),
        to_addresses: row.to_addresses.trim(),
        to_ports: row.to_ports.trim(),
        comment: row.comment.trim(),
        src_address: row.src_address.trim(),
      })),
  };
}

export function normalizePortMappingConfig(
  incoming?: Partial<ROSPortMappingConfig> | null,
): ROSPortMappingConfig {
  const form = formFromConfig({
    gateway: incoming?.gateway ?? '',
    subnet: incoming?.subnet ?? '',
    bridge: incoming?.bridge ?? '',
    wan: incoming?.wan ?? '',
    dyn_wan_tag: incoming?.dyn_wan_tag ?? '',
    hairpin_tag: incoming?.hairpin_tag ?? '',
    address_list: incoming?.address_list ?? '',
    mappings: incoming?.mappings ?? [],
  });
  return toPortMappingConfig(form.globals, form.rows);
}

export function isPortMappingFollowingSetup(
  setupCfg: ROSSetupConfig,
  pmCfg: ROSPortMappingConfig,
): boolean {
  const derived = derivePortMappingFromSetup(setupCfg);
  const sub = (pmCfg.subnet || '').trim();
  const br = (pmCfg.bridge || '').trim();
  const addr = (pmCfg.address_list || '').trim();
  return (
    (!sub || sub === derived.subnet) &&
    (!br || br === derived.bridge) &&
    (!addr || addr === derived.address_list)
  );
}

export function alignPortMappingWithSetup(
  setupCfg: ROSSetupConfig,
  pmCfg: ROSPortMappingConfig,
): ROSPortMappingConfig {
  if (!isPortMappingFollowingSetup(setupCfg, pmCfg)) return pmCfg;
  return {
    ...pmCfg,
    ...derivePortMappingFromSetup(setupCfg),
  };
}

/** 会写入 config 的内容的指纹，不受勾选状态和空白行影响。 */
export function portMappingSignature(form: PortMappingForm): string {
  return JSON.stringify(toPortMappingConfig(form.globals, form.rows));
}
