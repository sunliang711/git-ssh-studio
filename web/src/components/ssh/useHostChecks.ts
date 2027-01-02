import { useState } from 'react';
import { api } from '../../api/client';
import type { KnownHostConflict, KnownHostScanResult, SSHProbeResult, TrustKnownHostResult } from '../../types/api';
import { useSessionState } from '../useSessionState';

const PARALLEL_PROBES = 6;

export const conflictKey = (c: KnownHostConflict) => `${c.target}::${c.known_host_file || 'default'}`;

function conflictFromProbe(alias: string, res: SSHProbeResult): KnownHostConflict {
  const raw = res.known_host_target || res.resolved_to;
  const parts = /^\[(.+)\]:(\d+)$/.exec(raw) ?? /^([^:]+):(\d+)$/.exec(raw);
  const host = parts ? parts[1] : raw;
  const port = parts ? parts[2] : '22';
  const file = res.known_host_file || '~/.ssh/known_hosts';
  return {
    target: port === '22' ? host : `[${host}]:${port}`,
    host,
    port,
    aliases: [alias],
    known_host_file: file,
    display_file: file,
    line: res.known_host_line,
    key_type: res.offending_key_type,
    remote_fingerprint: res.remote_fingerprint,
    detail: res.message,
  };
}

function mergeConflict(list: KnownHostConflict[], item: KnownHostConflict): KnownHostConflict[] {
  const same = list.find((c) => conflictKey(c) === conflictKey(item));
  if (!same) return [...list, item];
  const aliases = Array.from(new Set([...same.aliases, ...item.aliases]));
  return list.map((c) => (c === same ? { ...item, aliases } : c));
}

/** 连接测试和主机指纹检查的结果；切换页面后仍保留。 */
export function useHostChecks(onNotify: (tone: 'ok' | 'error', text: string) => void) {
  const [probes, setProbes] = useSessionState<Record<string, SSHProbeResult>>('ssh.probes', {});
  const [conflicts, setConflicts] = useSessionState<KnownHostConflict[]>('ssh.conflicts', []);
  const [scan, setScan] = useSessionState<KnownHostScanResult | null>('ssh.scan', null);
  const [probing, setProbing] = useState<ReadonlySet<string>>(new Set());
  const [scanning, setScanning] = useState(false);
  const [cleaning, setCleaning] = useState(false);

  const forget = (aliases: string[]) =>
    setProbes((prev) => Object.fromEntries(Object.entries(prev).filter(([alias]) => !aliases.includes(alias))));

  const probeOne = async (alias: string) => {
    try {
      const res = await api.probeSSH(alias);
      setProbes((prev) => ({ ...prev, [alias]: res }));
      setConflicts((prev) =>
        res.known_host_conflict
          ? mergeConflict(prev, conflictFromProbe(alias, res))
          : res.known_host_ok
            ? prev.filter((c) => !c.aliases.includes(alias))
            : prev,
      );
    } catch (err) {
      onNotify('error', `测试 ${alias} 失败：${(err as Error).message}`);
    } finally {
      setProbing((prev) => new Set([...prev].filter((a) => a !== alias)));
    }
  };

  const probe = async (aliases: string[]) => {
    const queue = Array.from(new Set(aliases)).filter((a) => !probing.has(a));
    setProbing((prev) => new Set([...prev, ...queue]));
    await Promise.all(
      Array.from({ length: PARALLEL_PROBES }, async () => {
        for (let alias = queue.shift(); alias; alias = queue.shift()) await probeOne(alias);
      }),
    );
  };

  const runScan = async () => {
    setScanning(true);
    try {
      const res = await api.scanKnownHostConflicts();
      setScan(res);
      setConflicts(res.conflicts || []);
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setScanning(false);
    }
  };

  /** 删除旧指纹；失败的保留在列表里。 */
  const clean = async (items: KnownHostConflict[]) => {
    setCleaning(true);
    const failed: string[] = [];
    for (const item of items) {
      try {
        await api.cleanKnownHost(item.host, item.port, item.known_host_file);
        setConflicts((prev) => prev.filter((c) => conflictKey(c) !== conflictKey(item)));
        forget(item.aliases);
      } catch (err) {
        failed.push(`${item.target}：${(err as Error).message}`);
      }
    }
    setCleaning(false);
    if (failed.length > 0) onNotify('error', `没有删掉：${failed.join('；')}`);
    else onNotify('ok', `已删除 ${items.length} 条旧指纹，下次连接会重新确认`);
  };

  const cleanManually = async (host: string, port: string) => {
    try {
      await api.cleanKnownHost(host, port);
      setConflicts((prev) => prev.filter((c) => !(c.host === host && (c.port || '22') === (port || '22'))));
      onNotify('ok', `已删除 ${host} 的旧指纹`);
      return true;
    } catch (err) {
      onNotify('error', (err as Error).message);
      return false;
    }
  };

  const markTrusted = (res: TrustKnownHostResult) => {
    setConflicts((prev) =>
      prev.filter(
        (c) =>
          !c.aliases.includes(res.alias) &&
          !(c.target === res.target && c.known_host_file === res.known_host_file),
      ),
    );
    onNotify('ok', res.replaced ? `已替换 ${res.alias} 的指纹，正在重新测试…` : `已写入 ${res.alias} 的指纹，正在重新测试…`);
    void probe([res.alias]);
  };

  return {
    probes,
    probing,
    probe,
    forget,
    conflicts,
    scan,
    scanning,
    runScan,
    closeScan: () => setScan(null),
    cleaning,
    clean,
    cleanManually,
    markTrusted,
  };
}

export type HostChecks = ReturnType<typeof useHostChecks>;

export type ProbeKind = 'ok' | 'unsupported' | 'unreachable' | 'host_key_unknown' | 'host_key_changed' | 'auth';

export interface ProbeStatus {
  kind: ProbeKind;
  tone: 'ok' | 'warn' | 'error';
  label: string;
  /** 没通过时该怎么办。 */
  hint: string;
}

const UNREACHABLE = /refused|timed out|timeout|no route|could not resolve|unreachable|connection closed/i;

export function probeKind(res: SSHProbeResult): ProbeKind {
  if (res.ssh_auth_ok && res.unsupported) return 'unsupported';
  if (res.ssh_auth_ok) return 'ok';
  if (res.known_host_conflict) return 'host_key_changed';
  if (!res.tcp_reachable || UNREACHABLE.test(res.message)) return 'unreachable';
  if (!res.known_host_ok) return 'host_key_unknown';
  return 'auth';
}

export function probeStatus(res: SSHProbeResult): ProbeStatus {
  const kind = probeKind(res);
  switch (kind) {
    case 'ok':
      return { kind, tone: 'ok', label: '可以登录', hint: '' };
    case 'unsupported':
      return {
        kind,
        tone: 'warn',
        label: '不支持',
        hint: res.message || (res.remote_os ? `${res.remote_os}：SSH 可以登录，但不支持 Linux 远程工具。` : 'SSH 可以登录，但不支持 Linux 远程工具。'),
      };
    case 'host_key_changed':
      return {
        kind,
        tone: 'warn',
        label: '指纹对不上',
        hint: '对方的指纹和以前记录的不一样，点「核对指纹」或查看上方提示。',
      };
    case 'unreachable':
      return {
        kind,
        tone: 'error',
        label: '连不上',
        hint: '网络不通：检查机器是否开着、地址和端口对不对，或者是否要先连 VPN。',
      };
    case 'host_key_unknown':
      return {
        kind,
        tone: 'warn',
        label: '没确认过指纹',
        hint: '还没确认过这台的指纹：点「确认指纹」核对并写入，或在终端里 ssh 一次后再测试。',
      };
    case 'auth':
      return {
        kind,
        tone: 'warn',
        label: '登录失败',
        hint: '机器能连上，但没接受你的登录：检查用户名，以及公钥有没有放到对方机器上。',
      };
  }
}
