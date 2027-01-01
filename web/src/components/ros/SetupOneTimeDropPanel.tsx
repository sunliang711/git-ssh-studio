import React, { useEffect, useRef, useState } from 'react';
import { CheckCircle2, ChevronDown, ChevronRight, Link2, ShieldCheck, Trash2 } from 'lucide-react';
import { api } from '../../api/client';
import type { ROSOneTimeDropStatus } from '../../types/api';
import { Select } from '../Select';
import { StatusBadge } from '../StatusBadge';
import { useSessionState } from '../useSessionState';
import { CommandBlock } from './CommandBlock';

interface SetupOneTimeDropPanelProps {
  script: string;
  filename?: string;
  onCopy: (text: string, label: string) => void;
  onNotify: (tone: 'ok' | 'error', text: string) => void;
}

const IDLE_DROP_STATUS: ROSOneTimeDropStatus = { active: false, status: 'idle' };

export const SetupOneTimeDropPanel: React.FC<SetupOneTimeDropPanelProps> = ({
  script,
  filename,
  onCopy,
  onNotify,
}) => {
  const targetFilename = (filename || '').trim() || 'setup.rsc';
  const [status, setStatus] = useSessionState<ROSOneTimeDropStatus>('ros.drop.status', IDLE_DROP_STATUS);
  const [selectedIP, setSelectedIP] = useSessionState('ros.drop.selectedIP', '');
  const [busy, setBusy] = useState(false);
  const [showEmptyTip, setShowEmptyTip] = useState(false);
  const [showDeviceModeTip, setShowDeviceModeTip] = useState(false);
  // Script served by the active/last link; regenerating the script invalidates an older drop.
  const [servedScript, setServedScript] = useSessionState('ros.drop.script', '');
  const mutationSeqRef = useRef(0);

  const scriptChanged = servedScript !== '' && servedScript !== script;
  const linkOutdated = status.active && scriptChanged;
  const fetchedOutdated = status.status === 'fetched' && scriptChanged;

  // Sync with backend on mount (preserving active or recently fetched state across tab switches).
  useEffect(() => {
    let cancelled = false;
    const seq = mutationSeqRef.current;
    const wasActive = status.active;
    const matchesServed = servedScript !== '' && servedScript === script;

    api
      .getROSDrop()
      .then((current) => {
        if (cancelled || seq !== mutationSeqRef.current) return;
        if (current.active || wasActive || (current.status === 'fetched' && matchesServed)) {
          setStatus(current);
          if (wasActive && !current.active && current.status === 'fetched') {
            onNotify(
              'ok',
              `${current.filename || targetFilename} 已被路由器拉取，一次性临时链接已自动销毁（下方重置命令已保留）`,
            );
          }
        }
      })
      .catch(() => {
        // Non-blocking on initial render
      });

    return () => {
      cancelled = true;
    };
    // Run only when mounting the panel; polling handles live transitions while active.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Poll drop status lightly while active so the UI flips to "fetched" automatically.
  useEffect(() => {
    if (!status.active) return;
    let cancelled = false;
    const seq = mutationSeqRef.current;
    const timer = window.setInterval(async () => {
      try {
        const next = await api.getROSDrop();
        if (cancelled || seq !== mutationSeqRef.current) return;
        setStatus(next);
        if (!next.active && next.status === 'fetched') {
          onNotify(
            'ok',
            `${next.filename || targetFilename} 已被路由器拉取，一次性临时链接已自动销毁（下方重置命令已保留）`,
          );
        }
      } catch {
        // Ignore transient poll errors
      }
    }, 2000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [status.active, onNotify, setStatus, targetFilename]);

  const handleStart = async () => {
    setBusy(true);
    try {
      const next = await api.startROSDrop({
        script,
        filename: targetFilename,
        ttl_seconds: 600,
      });
      mutationSeqRef.current += 1;
      setStatus(next);
      setServedScript(script);
      setSelectedIP(next.urls?.[0]?.ip || '');
      onNotify('ok', '已开启一次性局域网临时下载口（10 分钟有效，拉取 1 次后自动销毁）');
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleRevoke = async () => {
    setBusy(true);
    try {
      const next = await api.revokeROSDrop();
      mutationSeqRef.current += 1;
      setStatus(next);
      onNotify('ok', '已立即销毁一次性临时下载口');
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const activeURL =
    status.urls?.find((u) => u.ip === selectedIP) || status.urls?.[0];
  const showActiveBox = status.active && Boolean(activeURL);
  const showFetchedResetBox =
    !status.active && status.status === 'fetched' && !fetchedOutdated && Boolean(status.reset_cmd);

  const badge = () => {
    if (status.status === 'active') return <StatusBadge tone="info">等待拉取</StatusBadge>;
    if (status.status === 'fetched') return <StatusBadge tone="ok">已拉取并销毁</StatusBadge>;
    if (status.status === 'expired') return <StatusBadge tone="warn">已过期销毁</StatusBadge>;
    if (status.status === 'revoked') return <StatusBadge tone="warn">已手动销毁</StatusBadge>;
    return null;
  };

  return (
    <div className="rounded-lg border border-sky-500/25 bg-sky-500/5 p-3.5 text-xs space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <ShieldCheck className="h-4 w-4 text-sky-400" />
          <span className="font-semibold text-slate-100">方式一：一次性局域网临时下载口（推荐）</span>
          {badge()}
        </div>
        <div className="flex items-center gap-2">
          {status.active && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleRevoke()}
              className="inline-flex items-center gap-1 rounded-lg border border-rose-500/40 bg-rose-500/10 px-2.5 py-1.5 text-xs text-rose-200 hover:bg-rose-500/20 disabled:opacity-50"
            >
              <Trash2 className="h-3.5 w-3.5" />
              立即销毁
            </button>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleStart()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-50"
          >
            <Link2 className="h-3.5 w-3.5" />
            {status.active ? '重新生成链接' : '生成一次性下发命令'}
          </button>
        </div>
      </div>

      <p className="text-[11px] text-slate-400">
        仅驻留内存、不写盘；随机 Token + 10 分钟有效期，被路由器拉取一次后立即关闭临时端口并清零内存。
      </p>

      {linkOutdated && (
        <p role="status" className="text-xs text-amber-300">
          当前链接提供的仍是旧脚本，请点「重新生成链接」后再到路由器执行。
        </p>
      )}

      {fetchedOutdated && (
        <p role="status" className="text-xs text-amber-300">
          刚才拉取的是旧版脚本，请点「生成一次性下发命令」重新下发新版后再重置。
        </p>
      )}

      {(showActiveBox || showFetchedResetBox) && (
        <div className="space-y-2.5 rounded-lg border border-slate-800 bg-slate-950/70 p-3">
          {showActiveBox && activeURL && (
            <>
              {status.urls && status.urls.length > 1 && (
                <div className="max-w-xs">
                  <label className="text-[11px] text-slate-400">选择本机局域网网卡</label>
                  <div className="mt-1">
                    <Select
                      size="sm"
                      mono
                      value={activeURL.ip}
                      onChange={setSelectedIP}
                      options={status.urls.map((u) => ({
                        value: u.ip,
                        label: `${u.ip} (${u.interface})`,
                      }))}
                    />
                  </div>
                </div>
              )}

              <CommandBlock
                label={`1. 在路由器 Terminal 执行拉取（过期时间：${
                  status.expires_at ? new Date(status.expires_at).toLocaleTimeString() : '10 分钟后'
                }）`}
                command={activeURL.fetch_cmd}
                copyLabel="fetch 命令"
                onCopy={onCopy}
              />
            </>
          )}

          {showFetchedResetBox && (
            <div className="flex items-center gap-1.5 rounded border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-1.5 text-[11px] text-emerald-300">
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
              <span>
                1. {status.filename || targetFilename} 已拉取成功，一次性临时下载口已自动销毁
                {status.fetched_at ? `（${new Date(status.fetched_at).toLocaleTimeString()}）` : ''}
              </span>
            </div>
          )}

          {status.reset_cmd && (
            <CommandBlock
              label={
                showFetchedResetBox
                  ? '2. 下一步：在路由器 Terminal 执行重置并自动应用（会清空路由器现有配置）'
                  : '2. 确认文件拉取成功后，重置并自动执行（会清空路由器现有配置）'
              }
              command={status.reset_cmd}
              copyLabel="reset-configuration 命令"
              onCopy={onCopy}
            />
          )}
        </div>
      )}

      <div className="border-t border-sky-500/15 pt-2.5">
        <button
          type="button"
          onClick={() => setShowEmptyTip((v) => !v)}
          className="inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-slate-200"
        >
          {showEmptyTip ? (
            <ChevronDown className="h-3.5 w-3.5" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5" />
          )}
          空机连不上？展开临时给路由器配 IP 命令（重置后自动清除）
        </button>

        {showEmptyTip && (
          <div className="mt-2 space-y-2 rounded-lg border border-slate-800 bg-slate-950/60 p-3 text-[11px] text-slate-300">
            <p className="text-slate-400">
              先用 <strong className="text-slate-200">Winbox → Neighbors → 点 MAC 地址</strong>{' '}
              登录空机（二层通信无需 IP），按接线方式在 Terminal 执行其中一条即可拉取：
            </p>

            <CommandBlock
              label="接在现有路由 / 交换机下（有 DHCP，推荐）"
              command="/ip dhcp-client add interface=ether1 disabled=no"
              copyLabel="临时 DHCP 命令"
              onCopy={onCopy}
            />
            <CommandBlock
              label="网线直连电脑（电脑先临时设 192.168.88.2/24）"
              command="/ip address add address=192.168.88.1/24 interface=ether1"
              copyLabel="临时静态 IP 命令"
              onCopy={onCopy}
            />

            <p className="text-slate-500">
              拉取后执行 <code className="text-slate-400">reset-configuration</code> 会自动清空上述临时配置。若仍超时，请检查 macOS 防火墙 / AP 隔离，或直接通过 Winbox MAC 连接把 <code className="text-slate-400">{targetFilename}</code> 拖进 Files 上传。
            </p>
          </div>
        )}
      </div>

      <div className="border-t border-sky-500/15 pt-2.5">
        <button
          type="button"
          aria-expanded={showDeviceModeTip}
          onClick={() => setShowDeviceModeTip((v) => !v)}
          className="inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-slate-200"
        >
          {showDeviceModeTip ? (
            <ChevronDown className="h-3.5 w-3.5" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5" />
          )}
          报错 not allowed by device-mode？展开 RouterOS 7.17+ 解锁命令
        </button>

        {showDeviceModeTip && (
          <div className="mt-2 space-y-2 rounded-lg border border-slate-800 bg-slate-950/60 p-3 text-[11px] text-slate-300">
            <p className="text-slate-400">
              RouterOS 7.17+ 出厂或升级后可能处于受限 <code className="text-slate-300">device-mode</code>，默认禁用{' '}
              <code className="text-slate-300">fetch</code>、<code className="text-slate-300">scheduler</code> 等功能（且{' '}
              <code className="text-slate-300">reset-configuration</code> 不会重置它），会同时拦截脚本拉取以及自动备份 / CF DDNS 定时任务。
            </p>

            <CommandBlock
              label="1. 查看当前受限状态（确认 fetch / scheduler 是否为 no）"
              command="/system/device-mode/print"
              copyLabel="device-mode 查看命令"
              onCopy={onCopy}
            />
            <CommandBlock
              label="2. 放开完整运维模式（推荐，同时解锁 fetch / scheduler / email 等）"
              command="/system/device-mode/update mode=advanced"
              copyLabel="device-mode advanced 命令"
              onCopy={onCopy}
            />
            <CommandBlock
              label="或仅放开本次脚本所需的 fetch 与定时任务"
              command="/system/device-mode/update fetch=yes scheduler=yes"
              copyLabel="device-mode 局部解锁命令"
              onCopy={onCopy}
            />

            <div className="space-y-1 rounded border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200">
              <p>
                <strong>必须物理确认（5 分钟内）：</strong>执行 update 后需<strong>拔掉电源重插</strong>、<strong>开机下短按机身 Reset / Mode 键（&lt; 1 秒）</strong>，或虚拟机在宿主机关机再开机；执行 <code className="text-amber-100">/system reboot</code> 软重启会取消修改。
              </p>
              <p>
                <strong>不会丢配置：</strong>正常拔插电源不会清空原有配置（确保未停留在未退出的 Safe Mode，且通电时勿按住 Reset 键）。
              </p>
              <p>
                <strong>远程不便断电时：</strong>可先点右上角「下载」并通过 Winbox Files 上传 <code className="text-amber-100">{targetFilename}</code> 执行重置，但定时备份与 Cloudflare DDNS 仍需后续解锁 <code className="text-amber-100">device-mode</code> 才会生效。
              </p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
