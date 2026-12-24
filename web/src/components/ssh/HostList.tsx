import React, { useMemo, useState } from 'react';
import type { HostEntry } from '../../types/api';
import { buildSections, hostKey, moveTarget, type WritableTarget } from './hostModel';
import { HostRow, type HostActions } from './HostRow';
import type { HostChecks } from './useHostChecks';

interface HostListProps extends HostActions {
  hosts: HostEntry[];
  targets: WritableTarget[];
  checks: HostChecks;
}

export const HostList: React.FC<HostListProps> = ({ hosts, targets, checks, ...actions }) => {
  const [openKey, setOpenKey] = useState<string | null>(null);
  const sections = useMemo(() => buildSections(hosts), [hosts]);

  return (
    <div className="@container space-y-5">
      {sections.map((s) => (
        <section key={s.title} aria-label={s.title} className="space-y-2">
          <h2 className="flex items-baseline gap-2 px-1 text-xs font-medium text-slate-300">
            {s.title}
            <span className="font-normal text-slate-500">{s.hint ?? `${s.hosts.length} 台`}</span>
          </h2>
          <ul className="divide-y divide-slate-800/70 overflow-hidden rounded-xl border border-slate-800 bg-slate-900/60">
            {s.hosts.map((h) => {
              const key = hostKey(h);
              return (
                <HostRow
                  key={key}
                  host={h}
                  open={openKey === key}
                  probe={checks.probes[h.primary_alias]}
                  probing={checks.probing.has(h.primary_alias)}
                  moveTo={moveTarget(h, targets)}
                  onToggle={() => setOpenKey(openKey === key ? null : key)}
                  {...actions}
                />
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
};
