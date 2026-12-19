import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Plus, X } from 'lucide-react';

interface DNSProvider {
  name: string;
  servers: string[];
}

export const DNS_PROVIDERS: DNSProvider[] = [
  { name: '阿里云', servers: ['223.5.5.5', '223.6.6.6'] },
  { name: '腾讯云', servers: ['119.29.29.29'] },
  { name: '114DNS', servers: ['114.114.114.114'] },
  { name: '百度', servers: ['180.76.76.76'] },
  { name: 'Cloudflare', servers: ['1.1.1.1', '1.0.0.1'] },
  { name: 'Google', servers: ['8.8.8.8', '8.8.4.4'] },
  { name: 'Quad9', servers: ['9.9.9.9'] },
];

const IP_TO_PROVIDER = new Map<string, string>();
for (const p of DNS_PROVIDERS) {
  for (const s of p.servers) {
    IP_TO_PROVIDER.set(s, p.name);
  }
}

function parseDNSList(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of (raw || '').split(/[\s,]+/)) {
    const v = part.trim();
    if (!v || seen.has(v)) continue;
    seen.add(v);
    out.push(v);
  }
  return out;
}

function isLikelyIP(s: string): boolean {
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(s);
  if (v4) {
    return v4.slice(1, 5).every((o) => Number(o) >= 0 && Number(o) <= 255);
  }
  return s.includes(':') && /^[0-9a-fA-F:]+$/.test(s);
}

interface DNSServerPickerProps {
  value: string;
  onChange: (next: string) => void;
  compact?: boolean;
}

export const DNSServerPicker: React.FC<DNSServerPickerProps> = ({
  value,
  onChange,
  compact = false,
}) => {
  const [expanded, setExpanded] = useState(false);
  const [customInput, setCustomInput] = useState('');
  const [errMsg, setErrMsg] = useState('');
  const [dragIdx, setDragIdx] = useState<number | null>(null);

  const selected = useMemo(() => parseDNSList(value), [value]);

  const commit = (list: string[]) => {
    onChange(list.join(','));
  };

  const moveItem = (from: number, to: number) => {
    if (from === to || from < 0 || to < 0 || from >= selected.length || to >= selected.length) return;
    const next = [...selected];
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item);
    commit(next);
  };

  const toggleIP = (ip: string) => {
    if (selected.includes(ip)) {
      commit(selected.filter((item) => item !== ip));
    } else {
      commit([...selected, ip]);
    }
  };

  const handleAddCustom = () => {
    const parts = parseDNSList(customInput);
    if (parts.length === 0) return;
    const bad = parts.find((p) => !isLikelyIP(p));
    if (bad) {
      setErrMsg(`无效的 DNS IP：${bad}`);
      return;
    }
    setErrMsg('');
    const merged = [...selected];
    for (const p of parts) {
      if (!merged.includes(p)) merged.push(p);
    }
    commit(merged);
    setCustomInput('');
  };

  return (
    <div className="space-y-2.5">
      {/* Selected chips + toggle button */}
      <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-950/90 px-2.5 py-1.5">
        <div className="flex min-h-[22px] flex-1 flex-wrap items-center gap-1.5">
          {selected.length === 0 ? (
            <span className="text-[11px] text-slate-500">未选择 DNS，点击右侧展开选择或添加</span>
          ) : (
            selected.map((ip, idx) => {
              const label = IP_TO_PROVIDER.get(ip);
              const isDragging = dragIdx === idx;
              return (
                <span
                  key={ip}
                  draggable={selected.length > 1}
                  onDragStart={() => setDragIdx(idx)}
                  onDragOver={(e) => {
                    if (dragIdx !== null && dragIdx !== idx) e.preventDefault();
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (dragIdx !== null) moveItem(dragIdx, idx);
                    setDragIdx(null);
                  }}
                  onDragEnd={() => setDragIdx(null)}
                  className={`inline-flex items-center gap-1 rounded-md border border-sky-500/40 bg-sky-500/15 px-2 py-0.5 font-mono text-[11px] text-sky-200 transition ${
                    selected.length > 1 ? 'cursor-grab active:cursor-grabbing' : ''
                  } ${isDragging ? 'opacity-50' : ''}`}
                  title={selected.length > 1 ? '可拖拽或点左右箭头调整主/备顺序' : undefined}
                >
                  {selected.length > 1 && idx > 0 && (
                    <button
                      type="button"
                      onClick={() => moveItem(idx, idx - 1)}
                      className="text-slate-400 hover:text-sky-100"
                      title="向前移动"
                    >
                      <ChevronLeft className="h-3 w-3" />
                    </button>
                  )}
                  <span>{ip}</span>
                  {label && <span className="font-sans text-[10px] text-slate-400">({label})</span>}
                  {selected.length > 1 && idx < selected.length - 1 && (
                    <button
                      type="button"
                      onClick={() => moveItem(idx, idx + 1)}
                      className="text-slate-400 hover:text-sky-100"
                      title="向后移动"
                    >
                      <ChevronRight className="h-3 w-3" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => toggleIP(ip)}
                    className="ml-0.5 text-slate-400 hover:text-rose-300"
                    title={`移除 ${ip}`}
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              );
            })
          )}
        </div>
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="inline-flex shrink-0 items-center gap-1 rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-300 hover:border-slate-600 hover:text-slate-100"
        >
          <span>{expanded ? '收起' : '选择 / 添加 DNS'}</span>
          {expanded ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
        </button>
      </div>

      {expanded && (
        <div className="space-y-2.5 rounded-lg border border-slate-800 bg-slate-950/50 p-3">
          {/* Provider presets */}
          <div className="flex flex-wrap gap-1.5">
            {DNS_PROVIDERS.map((provider) =>
              provider.servers.map((ip) => {
                const active = selected.includes(ip);
                return (
                  <button
                    key={ip}
                    type="button"
                    onClick={() => toggleIP(ip)}
                    className={`rounded-md border px-2 py-1 text-[11px] transition ${
                      active
                        ? 'border-sky-500/70 bg-sky-500/20 text-sky-200'
                        : 'border-slate-700 bg-slate-900/70 text-slate-300 hover:border-slate-600 hover:text-slate-100'
                    }`}
                  >
                    <span>{provider.name}</span>
                    {!compact && <span className="ml-1 font-mono text-[10px] opacity-75">{ip}</span>}
                  </button>
                );
              }),
            )}
          </div>

          {/* Add custom DNS */}
          <div className="flex gap-2">
            <input
              value={customInput}
              onChange={(e) => {
                setCustomInput(e.target.value);
                if (errMsg) setErrMsg('');
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleAddCustom();
                }
              }}
              placeholder="添加自定义 DNS（如 10.1.1.2，支持逗号分隔多个）"
              className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
            />
            <button
              type="button"
              onClick={handleAddCustom}
              disabled={!customInput.trim()}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-700 disabled:opacity-40"
            >
              <Plus className="h-3.5 w-3.5" />
              添加
            </button>
          </div>
          {errMsg && <p className="text-[11px] text-rose-300">{errMsg}</p>}
        </div>
      )}
    </div>
  );
};
