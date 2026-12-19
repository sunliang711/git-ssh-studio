import type { ROSNetworkCalc, ROSSetupConfig } from '../../types/api';
import { parseIPv4ToUint32, previewIPv4Network, uint32ToIPv4 } from './setupTypes';

export interface Slash24Row {
  rowStart: number;
  rowEnd: number;
  label: string;
}

export interface SubnetBounds {
  hostMin: string;
  hostMax: string;
  netStr: string;
  dhcpNetwork: string;
  nonCanonical: boolean;
  usableCount: number;
  maxPoolRange: string;
  maxPoolCount: number;
  safeStartStr: string;
  safeEndStr: string;
  hostMinInt: number;
  hostMaxInt: number;
  netInt: number;
  bcastInt: number;
  total: number;
  block24Count: number;
  isSingle: boolean;
  isMultiFull: boolean;
  canSlide: boolean;
  routerInt: number;
  gwInt: number;
  sInt: number;
  eInt: number;
  ones: number;
}

export type PoolPresetMode = 'full' | '100-199' | '100-max' | '10-199';

function rowPrefixLabel(ipInt: number): string {
  const a = (ipInt >>> 24) & 255;
  const b = (ipInt >>> 16) & 255;
  const c = (ipInt >>> 8) & 255;
  return `${a}.${b}.${c}.x`;
}

export function computeSubnetBounds(cfg: ROSSetupConfig, calc?: ROSNetworkCalc): SubnetBounds | null {
  const raw = previewIPv4Network(cfg.subnet);
  if (!raw.calc) return null;
  const hostMinInt = parseIPv4ToUint32(raw.calc.host_min);
  const hostMaxInt = parseIPv4ToUint32(raw.calc.host_max);
  if (hostMinInt === null || hostMaxInt === null) return null;
  const netInt = (hostMinInt - 1) >>> 0;
  const bcastInt = (hostMaxInt + 1) >>> 0;
  const total = bcastInt - netInt + 1;

  const rawRouter = parseIPv4ToUint32(cfg.router_ip || '');
  const routerInt =
    rawRouter !== null && rawRouter >= hostMinInt && rawRouter <= hostMaxInt
      ? rawRouter
      : hostMinInt;
  const rawGw = parseIPv4ToUint32(cfg.dhcp_gateway || '');
  const gwInt =
    rawGw !== null && rawGw >= hostMinInt && rawGw <= hostMaxInt
      ? rawGw
      : routerInt;
  const rawStart = parseIPv4ToUint32(cfg.dhcp_pool_start || '');
  const rawEnd = parseIPv4ToUint32(cfg.dhcp_pool_end || '');
  const poolStr = calc?.dhcp_range || raw.calc.dhcp_range;
  const [sStr, eStr] = poolStr.split('-');
  const sInt =
    rawStart !== null && rawStart >= hostMinInt && rawStart <= hostMaxInt
      ? rawStart
      : parseIPv4ToUint32(sStr || '') ?? hostMinInt + 1;
  const eInt =
    rawEnd !== null && rawEnd >= hostMinInt && rawEnd <= hostMaxInt && rawEnd >= sInt
      ? rawEnd
      : parseIPv4ToUint32(eStr || '') ?? hostMaxInt;

  const netStr = uint32ToIPv4(netInt);
  const inputNetPrefix = cfg.subnet.trim().split('/')[0] || '';
  const nonCanonical = inputNetPrefix !== '' && inputNetPrefix !== netStr;
  let safeStart = hostMinInt;
  let safeEnd = hostMaxInt;
  if (routerInt === safeStart) safeStart++;
  else if (routerInt === safeEnd) safeEnd--;
  if (gwInt === safeStart) safeStart++;
  else if (gwInt === safeEnd) safeEnd--;

  const block24Count = Math.max(1, Math.ceil(total / 256));
  return {
    hostMin: raw.calc.host_min,
    hostMax: raw.calc.host_max,
    netStr,
    dhcpNetwork: raw.calc.dhcp_network,
    nonCanonical,
    usableCount: hostMaxInt - hostMinInt + 1,
    maxPoolRange: `${uint32ToIPv4(safeStart)}-${uint32ToIPv4(safeEnd)}`,
    maxPoolCount: Math.max(0, safeEnd - safeStart + 1),
    safeStartStr: uint32ToIPv4(safeStart),
    safeEndStr: uint32ToIPv4(safeEnd),
    hostMinInt,
    hostMaxInt,
    netInt,
    bcastInt,
    total,
    block24Count,
    isSingle: block24Count === 1,
    isMultiFull: block24Count >= 2 && block24Count <= 16,
    canSlide: hostMaxInt - hostMinInt >= 2 && block24Count <= 16,
    routerInt,
    gwInt,
    sInt,
    eInt,
    ones: raw.calc.netmask_prefix,
  };
}

export function buildSlash24Rows(bounds: SubnetBounds): Array<Slash24Row | { gapCount: number }> {
  if (bounds.isSingle) return [];
  const { netInt, block24Count, routerInt, gwInt, sInt, eInt } = bounds;
  if (bounds.isMultiFull) {
    return Array.from({ length: block24Count }, (_, idx) => {
      const rs = (netInt + idx * 256) >>> 0;
      return { rowStart: rs, rowEnd: (rs + 255) >>> 0, label: rowPrefixLabel(rs) };
    });
  }
  const keyIndices = new Set<number>([0, block24Count - 1]);
  for (const ip of [routerInt, gwInt, sInt, eInt]) {
    const idx = Math.floor((ip - netInt) / 256);
    if (idx >= 0 && idx < block24Count) keyIndices.add(idx);
  }
  const sorted = Array.from(keyIndices).sort((a, b) => a - b);
  const result: Array<Slash24Row | { gapCount: number }> = [];
  for (let i = 0; i < sorted.length; i++) {
    const idx = sorted[i];
    if (i > 0 && idx - sorted[i - 1] > 1) {
      result.push({ gapCount: idx - sorted[i - 1] - 1 });
    }
    const rs = (netInt + idx * 256) >>> 0;
    result.push({ rowStart: rs, rowEnd: (rs + 255) >>> 0, label: rowPrefixLabel(rs) });
  }
  return result;
}

export function computePresetRange(bounds: SubnetBounds, mode: PoolPresetMode): [number, number] | null {
  const { hostMinInt, hostMaxInt, routerInt, gwInt, netInt } = bounds;
  const avoid = new Set([routerInt, gwInt]);
  const pickSafe = (from: number, to: number): [number, number] | null => {
    let s = Math.max(hostMinInt, from);
    let e = Math.min(hostMaxInt, to);
    while (s <= e && avoid.has(s)) s++;
    while (e >= s && avoid.has(e)) e--;
    if (s > e) return null;
    if ((routerInt > s && routerInt < e) || (gwInt > s && gwInt < e)) {
      const blockers = [routerInt, gwInt].filter((b) => b > s && b < e).sort((a, b) => a - b);
      const firstBlock = blockers[0];
      if (e - firstBlock >= firstBlock - s) return [firstBlock + 1, e];
      return [s, firstBlock - 1];
    }
    return [s, e];
  };
  if (mode === 'full') return pickSafe(hostMinInt, hostMaxInt);
  if (mode === '100-199') return pickSafe(netInt + 100, netInt + 199);
  if (mode === '100-max') return pickSafe(netInt + 100, hostMaxInt);
  return pickSafe(netInt + 10, netInt + 199);
}

export function computeRowJumpRange(bounds: SubnetBounds, edge: 'start' | 'end', row: Slash24Row): [number, number] | null {
  const { hostMinInt, hostMaxInt, routerInt, gwInt, sInt, eInt } = bounds;
  const avoid = new Set([routerInt, gwInt]);
  if (edge === 'start') {
    let target = Math.max(hostMinInt, row.rowStart);
    while (target <= row.rowEnd && avoid.has(target)) target++;
    if (target > hostMaxInt) return null;
    const nextEnd = Math.max(eInt, target);
    if ((target <= routerInt && routerInt <= nextEnd) || (target <= gwInt && gwInt <= nextEnd)) {
      return null;
    }
    return [target, nextEnd];
  }
  let target = Math.min(hostMaxInt, row.rowEnd);
  while (target >= row.rowStart && avoid.has(target)) target--;
  if (target < hostMinInt) return null;
  const nextStart = Math.min(sInt, target);
  if ((nextStart <= routerInt && routerInt <= target) || (nextStart <= gwInt && gwInt <= target)) {
    return null;
  }
  return [nextStart, target];
}
