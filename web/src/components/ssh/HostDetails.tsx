import React, { useEffect, useState } from 'react';
import { ArrowLeftRight, Copy, Trash2 } from 'lucide-react';
import { api } from '../../api/client';
import type { HostEntry, SSHProbeResult, SSHResolveResult } from '../../types/api';
import { SmallButton } from '../controls';
import { isConcrete, type WritableTarget } from './hostModel';
import { probeKind, probeStatus } from './useHostChecks';

interface HostDetailsProps {
  host: HostEntry;
  probe?: SSHProbeResult;
  moveTo?: WritableTarget;
  onCopy: () => void;
  onMove: () => void;
  onDelete: () => void;
  onTrustFingerprint?: (alias: string) => void;
}

const Facts: React.FC<{ title: string; rows: [string, string][] }> = ({ title, rows }) => (
  <div className="min-w-0 space-y-1.5">
    <div className="text-[11px] text-slate-400">{title}</div>
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs">
      {rows.map(([label, value], i) => (
        <React.Fragment key={`${label}-${i}`}>
          <dt className="text-slate-500">{label}</dt>
          <dd className="font-mono break-all text-slate-200">{value}</dd>
        </React.Fragment>
      ))}
    </dl>
  </div>
);

/** 一台主机展开后的内容：实际生效的参数、文件里写的内容，以及不常用的操作。 */
export const HostDetails: React.FC<HostDetailsProps> = ({
  host,
  probe,
  moveTo,
  onCopy,
  onMove,
  onDelete,
  onTrustFingerprint,
}) => {
  const [resolved, setResolved] = useState<SSHResolveResult | null>(null);
  const [error, setError] = useState('');
  const concrete = isConcrete(host);

  useEffect(() => {
    if (!concrete) return;
    let stale = false;
    api
      .resolveSSH(host.primary_alias)
      .then((res) => !stale && setResolved(res))
      .catch((err: Error) => !stale && setError(err.message));
    return () => {
      stale = true;
    };
  }, [host, concrete]);

  return (
    <div className="space-y-4 border-t border-slate-800/70 bg-slate-950/40 px-4 py-4">
      {host.note && <p className="text-xs whitespace-pre-line text-slate-300">{host.note}</p>}
      {probe && (!probe.ssh_auth_ok || probe.unsupported) && (
        <div className="space-y-2 text-xs">
          <p className="text-slate-200">{probeStatus(probe).hint}</p>
          <p className="font-mono text-[11px] break-words text-slate-500">
            {probe.resolved_to}
            {probe.remote_os ? ` · ${probe.remote_os}` : ''} · {probe.message}
          </p>
          {onTrustFingerprint &&
            (probeKind(probe) === 'host_key_unknown' || probeKind(probe) === 'host_key_changed') && (
              <div>
                <SmallButton onClick={() => onTrustFingerprint(host.primary_alias)}>
                  {probeKind(probe) === 'host_key_changed' ? '核对指纹' : '确认指纹'}
                </SmallButton>
              </div>
            )}
        </div>
      )}
      <div className="grid gap-5 @2xl:grid-cols-2">
        {resolved && (
          <Facts
            title="实际生效（ssh -G 的结果，已算上公共规则）"
            rows={[
              ['地址', `${resolved.hostname}:${resolved.port}`],
              ['用户', resolved.user],
              ['跳板', resolved.proxy_jump || '不走跳板'],
              ['密钥', resolved.identity_file.join('\n') || '默认'],
              ['密钥代理', resolved.identity_agent || '系统默认'],
              ['转发密钥代理', resolved.forward_agent === 'yes' ? '是' : '否'],
            ]}
          />
        )}
        {error && <p className="text-xs text-rose-300">{error}</p>}
        <Facts
          title={`写在 ${host.display_file} 里`}
          rows={[['Host', host.aliases.join(' ')] as [string, string]]
            .map((row): [string, string] => (host.kind === 'match' ? ['Match', row[1]] : row))
            .concat(host.options.map((o): [string, string] => [o.key, o.value]))}
        />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {concrete && (
          <SmallButton onClick={onCopy}>
            <Copy className="h-3.5 w-3.5" />
            复制成新主机
          </SmallButton>
        )}
        {moveTo && (
          <SmallButton onClick={onMove} title={moveTo.displayPath}>
            <ArrowLeftRight className="h-3.5 w-3.5" />
            {moveTo.layer === 'shared' ? '改为同步到其他电脑' : '改为只留在这台电脑'}
          </SmallButton>
        )}
        {host.read_only ? (
          <span className="text-[11px] text-slate-400">这个文件由其他配置引入，只能查看</span>
        ) : (
          <SmallButton onClick={onDelete} className="text-rose-300! hover:bg-rose-500/15!">
            <Trash2 className="h-3.5 w-3.5" />
            删除
          </SmallButton>
        )}
      </div>
    </div>
  );
};
