import type { ROSPortMapping } from '../../types/api';
import {
  isBlankRow,
  rowLabel,
  type PortMappingForm,
  type PortMappingGlobals,
  type PortMappingRow,
} from './portMappingModel';
import { parseIPv4ToUint32 } from './setupTypes';
import { setupTargetId } from './setupValidation';

export interface PortMappingIssue {
  /** 为空表示网络参数的问题。 */
  row?: PortMappingRow;
  field: keyof ROSPortMapping | keyof PortMappingGlobals;
  /** missing：必填项没填；error：填了但不对；warn：可以生成，但结果可能不符合预期。 */
  level: 'missing' | 'error' | 'warn';
  message: string;
}

type PortRange = [low: number, high: number];

export function rowFieldId(rowId: number, field: string): string {
  return `pm-row-${rowId}-${field}`;
}

export function issueElementId(issue: PortMappingIssue): string {
  return issue.row ? rowFieldId(issue.row.id, issue.field) : setupTargetId(issue.field);
}

function parsePorts(raw: string): PortRange[] | null {
  const ranges: PortRange[] = [];
  for (const part of raw.trim().split(',')) {
    const m = /^(\d{1,5})(?:-(\d{1,5}))?$/.exec(part);
    if (!m) return null;
    const low = Number(m[1]);
    const high = m[2] === undefined ? low : Number(m[2]);
    if (low < 1 || high > 65535 || low > high) return null;
    ranges.push([low, high]);
  }
  return ranges;
}

function isCidr(raw: string): boolean {
  const m = /^([\d.]+)\/(\d{1,2})$/.exec(raw);
  return Boolean(m && parseIPv4ToUint32(m[1]) !== null && Number(m[2]) <= 32);
}

function isIPv4OrRange(raw: string): boolean {
  const parts = raw.split('-');
  return parts.length <= 2 && parts.every((p) => parseIPv4ToUint32(p) !== null);
}

function collectRowIssues(row: PortMappingRow): PortMappingIssue[] {
  const issues: PortMappingIssue[] = [];
  const add = (field: keyof ROSPortMapping, level: PortMappingIssue['level'], message: string) =>
    issues.push({ row, field, level, message });

  const dstPort = row.dst_port.trim();
  const toAddress = row.to_addresses.trim();
  const toPorts = row.to_ports.trim();
  const src = row.src_address.trim().replace(/^!/, '');

  if (row.protocol !== 'tcp' && row.protocol !== 'udp') add('protocol', 'error', '协议请选择 TCP 或 UDP');
  if (!dstPort) add('dst_port', 'missing', '请填写外网端口');
  else if (!parsePorts(dstPort)) {
    add('dst_port', 'error', '外网端口应为 1-65535，多个用逗号分隔，范围用短横线，例如 80,8000-8100');
  }
  if (!toAddress) add('to_addresses', 'missing', '请填写内网 IP');
  else if (!isIPv4OrRange(toAddress)) add('to_addresses', 'error', '内网 IP 格式不对，例如 10.1.1.33');
  if (toPorts && !parsePorts(toPorts)) add('to_ports', 'error', '内网端口应为 1-65535');
  else if (/[,-]/.test(toPorts) && toPorts !== dstPort) {
    add('to_ports', 'warn', '内网端口填多个或范围时会被忽略，实际转发到与外网相同的端口');
  }
  if (src && !isCidr(src) && !isIPv4OrRange(src)) {
    add('src_address', 'error', '来源限制应为 IP、网段或 IP 范围，例如 203.0.113.5');
  }
  // These characters are delimiters in the config file's mappings=( "a|b|c" ) block.
  if (/[|")\r\n]/.test(row.comment)) add('comment', 'error', '名称不能包含 | " ) 这几个符号');
  return issues;
}

function overlaps(a: PortRange[], b: PortRange[]): boolean {
  return a.some(([aLow, aHigh]) => b.some(([bLow, bHigh]) => aLow <= bHigh && bLow <= aHigh));
}

/** 同协议端口重叠时 RouterOS 只命中靠前的一条，后面那条会悄悄失效。 */
function collectOverlapIssues(rows: PortMappingRow[]): PortMappingIssue[] {
  const issues: PortMappingIssue[] = [];
  const earlier: { row: PortMappingRow; ports: PortRange[] }[] = [];
  for (const row of rows) {
    const ports = row.selected ? parsePorts(row.dst_port) : null;
    if (!ports) continue;
    const src = row.src_address.trim();
    const hit = earlier.find(
      (e) =>
        e.row.protocol === row.protocol &&
        (!e.row.src_address.trim() || e.row.src_address.trim() === src) &&
        overlaps(e.ports, ports),
    );
    if (hit) {
      issues.push({
        row,
        field: 'dst_port',
        level: 'warn',
        message: `外网端口与前面的「${rowLabel(hit.row)}」重叠，重叠部分只有前面那条生效`,
      });
    }
    earlier.push({ row, ports });
  }
  return issues;
}

/** 端口映射表单的全部检查项；就地提示、能否生成和能否保存都由它决定。 */
export function collectPortMappingIssues({ globals, rows }: PortMappingForm): PortMappingIssue[] {
  const issues: PortMappingIssue[] = [];
  const subnet = globals.subnet.trim();
  if (!subnet) issues.push({ field: 'subnet', level: 'missing', message: '请填写内网网段' });
  else if (!isCidr(subnet)) {
    issues.push({ field: 'subnet', level: 'error', message: '内网网段格式不对，例如 10.1.1.0/24' });
  }
  if (!globals.bridge.trim()) issues.push({ field: 'bridge', level: 'missing', message: '请填写内网网桥' });
  if (!globals.address_list.trim()) {
    issues.push({ field: 'address_list', level: 'missing', message: '请填写公网地址列表' });
  }
  const filled = rows.filter((row) => !isBlankRow(row));
  return [...issues, ...filled.flatMap(collectRowIssues), ...collectOverlapIssues(filled)];
}
