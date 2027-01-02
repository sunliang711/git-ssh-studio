import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { remoteApi } from '../../api/client';
import type { HostStatus, Job, RemoteSettings, ToolCatalog } from '../../types/remote';
import { isActive } from './format';

/** 全部刷新时同时读取的主机数。 */
const PARALLEL = 6;
const POLL_MS = 2000;

export type Remote = ReturnType<typeof useRemote>;

/** 远程主机各页面共用的数据。放在 App 里，切换页面后读取和任务仍在继续。 */
export function useRemote(onNotify: (tone: 'ok' | 'error', text: string) => void) {
  const [hosts, setHosts] = useState<HostStatus[] | null>(null);
  const [catalog, setCatalog] = useState<ToolCatalog | null>(null);
  const [settings, setSettings] = useState<RemoteSettings | null>(null);
  const [jobs, setJobs] = useState<Job[] | null>(null);
  const [probing, setProbing] = useState<ReadonlySet<string>>(new Set());

  // 由 App 在打开页面和全局刷新时调用。
  const reload = useCallback(async () => {
    // 各自更新：例如工具目录有问题时，仍然能打开设置去改。
    const results = await Promise.allSettled([
      remoteApi.listHosts().then((r) => setHosts(r.hosts)),
      remoteApi.listTools().then(setCatalog),
      remoteApi.getSettings().then(setSettings),
      remoteApi.listJobs().then((r) => setJobs(r.jobs)),
    ]);
    const failed = results.find((r) => r.status === 'rejected');
    if (failed) onNotify('error', (failed.reason as Error).message);
  }, [onNotify]);

  const reloadHosts = useCallback(async () => setHosts((await remoteApi.listHosts()).hosts), []);
  const reloadJobs = useCallback(async () => setJobs((await remoteApi.listJobs()).jobs), []);

  const probe = useCallback(
    async (alias: string, password = ''): Promise<HostStatus | null> => {
      setProbing((prev) => new Set(prev).add(alias));
      try {
        const status = await remoteApi.probe(alias, password);
        // 探测接口不返回来自 SSH 配置和设置的内容，保留列表里的。
        setHosts(
          (prev) =>
            prev?.map((h) =>
              h.alias === alias ? { ...status, group: h.group, host_name: h.host_name, hidden: h.hidden } : h,
            ) ?? null,
        );
        return status;
      } catch (err) {
        onNotify('error', `${alias}: ${(err as Error).message}`);
        return null;
      } finally {
        setProbing((prev) => {
          const next = new Set(prev);
          next.delete(alias);
          return next;
        });
      }
    },
    [onNotify],
  );

  const probeAll = useCallback(
    async (aliases: string[]) => {
      const queue = [...aliases];
      const worker = async () => {
        for (let alias = queue.shift(); alias !== undefined; alias = queue.shift()) await probe(alias);
      };
      await Promise.all(Array.from({ length: PARALLEL }, worker));
    },
    [probe],
  );

  const activeJobs = useMemo(() => (jobs ?? []).filter((j) => isActive(j.state)), [jobs]);

  // 有任务时定时刷新。任务结束后主机状态也变了，一起取回。
  const activeCount = activeJobs.length;
  const before = useRef(0);
  useEffect(() => {
    if (activeCount < before.current) void reloadHosts().catch(() => undefined);
    before.current = activeCount;
    if (activeCount === 0) return;
    const timer = window.setInterval(() => void reloadJobs().catch(() => undefined), POLL_MS);
    return () => window.clearInterval(timer);
  }, [activeCount, reloadHosts, reloadJobs]);

  const saveSettings = useCallback(
    async (change: { tools_dir?: string; hidden_hosts?: string[] }) => {
      try {
        await remoteApi.saveSettings(change);
        await reload();
        return true;
      } catch (err) {
        onNotify('error', (err as Error).message);
        return false;
      }
    },
    [onNotify, reload],
  );

  // 保存的是整份名单，所以逐个执行，并以刚保存的名单为准，避免连续点击时互相覆盖。
  const hiding = useRef<Promise<unknown>>(Promise.resolve());
  const setHidden = useCallback(
    (alias: string, hidden: boolean) => {
      const next = hiding.current.then(async () => {
        try {
          const { hidden_hosts } = await remoteApi.getSettings();
          const others = hidden_hosts.filter((h) => h !== alias);
          return await saveSettings({ hidden_hosts: hidden ? [...others, alias] : others });
        } catch (err) {
          onNotify('error', (err as Error).message);
          return false;
        }
      });
      hiding.current = next;
      return next;
    },
    [onNotify, saveSettings],
  );

  return {
    hosts,
    catalog,
    settings,
    jobs,
    activeJobs,
    probing,
    probe,
    probeAll,
    reload,
    reloadHosts,
    reloadJobs,
    saveSettings,
    setHidden,
  };
}
