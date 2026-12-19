import React, { useEffect, useState } from 'react';
import { CheckCircle2, Play, ShieldCheck, XCircle } from 'lucide-react';
import { api } from '../../api/client';
import type { ROSSSHPushResult } from '../../types/api';
import { ComboInput } from '../ComboInput';

interface SetupSSHPushPanelProps {
  moduleId: string;
  script: string;
  onNotify: (tone: 'ok' | 'error', text: string) => void;
}

export const SetupSSHPushPanel: React.FC<SetupSSHPushPanelProps> = ({
  moduleId,
  script,
  onNotify,
}) => {
  const [aliases, setAliases] = useState<string[]>([]);
  const [alias, setAlias] = useState('');
  const [backupBeforePush, setBackupBeforePush] = useState(true);
  const [busy, setBusy] = useState<'none' | 'validate' | 'push'>('none');
  const [result, setResult] = useState<ROSSSHPushResult | null>(null);

  useEffect(() => {
    let active = true;
    api
      .getSSH()
      .then((ov) => {
        if (!active) return;
        const list = Array.from(
          new Set(
            (ov.hosts || [])
              .filter((h) => h.kind === 'host' && h.primary_alias && !h.primary_alias.includes('*'))
              .map((h) => h.primary_alias),
          ),
        );
        setAliases(list);
      })
      .catch(() => {
        // Non-blocking if SSH config is unavailable
      });
    return () => {
      active = false;
    };
  }, []);

  const run = async (validateOnly: boolean) => {
    const target = alias.trim();
    if (!target) {
      onNotify('error', '请先选择或输入目标 SSH 主机别名（如 shros）');
      return;
    }
    setBusy(validateOnly ? 'validate' : 'push');
    setResult(null);
    try {
      const res = await api.pushROSSnippetViaSSH({
        alias: target,
        script,
        module: moduleId,
        backup_before_push: backupBeforePush,
        validate_only: validateOnly,
      });
      setResult(res);
      if (res.ok) {
        onNotify(
          'ok',
          validateOnly
            ? `已在 ${res.alias} 完成上传与 :parse 语法校验（未执行）`
            : `已备份并在 ${res.alias} 成功导入命令片段`,
        );
      } else {
        onNotify('error', res.error || '推送失败，请查看返回日志');
      }
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setBusy('none');
    }
  };

  return (
    <div className="space-y-3 rounded-lg border border-sky-500/25 bg-sky-500/5 p-3.5 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <ShieldCheck className="h-4 w-4 text-sky-400" />
        <span className="font-semibold text-slate-100">通过 SSH 一键推送到运行中路由器</span>
        <span className="text-[11px] text-slate-400">
          （自动复用 ~/.ssh/config 主机别名；手动复制/下载方式仍完整保留）
        </span>
      </div>

      <div className="grid gap-2.5 sm:grid-cols-[240px_auto] sm:items-center">
        <ComboInput
          value={alias}
          onChange={setAlias}
          suggestions={aliases}
          placeholder="选择或输入 SSH 别名（如 shros）"
          toggleTitle="展开 SSH 主机列表"
          showAllOnExactMatch
        />

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busy !== 'none'}
            onClick={() => void run(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-xs text-slate-200 hover:bg-slate-700 disabled:opacity-50"
          >
            <ShieldCheck className="h-3.5 w-3.5 text-sky-400" />
            {busy === 'validate' ? '校验中...' : '仅上传校验语法'}
          </button>
          <button
            type="button"
            disabled={busy !== 'none'}
            onClick={() => void run(false)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3 py-2 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-50"
          >
            <Play className="h-3.5 w-3.5" />
            {busy === 'push' ? '推送中...' : backupBeforePush ? '备份并推送执行' : '直接推送执行'}
          </button>
        </div>
      </div>

      <label className="inline-flex cursor-pointer items-center gap-2 text-[11px] text-slate-300">
        <input
          type="checkbox"
          checked={backupBeforePush}
          onChange={(e) => setBackupBeforePush(e.target.checked)}
          className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-950 accent-sky-500"
        />
        执行前先在路由器上自动备份（生成带时间戳的 .backup 与 .rsc，推荐）
      </label>

      {result && (
        <div
          className={`space-y-2 rounded-lg border p-3 ${
            result.ok
              ? 'border-emerald-500/30 bg-emerald-500/5'
              : 'border-rose-500/30 bg-rose-500/5'
          }`}
        >
          <div className="flex flex-wrap items-center gap-2 font-medium">
            {result.ok ? (
              <CheckCircle2 className="h-4 w-4 text-emerald-400" />
            ) : (
              <XCircle className="h-4 w-4 text-rose-400" />
            )}
            <span className={result.ok ? 'text-emerald-200' : 'text-rose-200'}>
              {result.ok
                ? result.executed
                  ? `推送并执行成功（${result.alias}）`
                  : `语法校验通过，未执行（${result.alias}）`
                : result.error || '推送失败'}
            </span>
            {result.backup_name && (
              <span className="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
                备份: {result.backup_name}
              </span>
            )}
          </div>
          {result.output && (
            <pre className="max-h-56 overflow-auto rounded border border-slate-800 bg-slate-950 p-2.5 font-mono text-[11px] leading-5 text-slate-300">
              {result.output}
            </pre>
          )}
        </div>
      )}
    </div>
  );
};
