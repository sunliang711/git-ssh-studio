import { useEffect, useState } from 'react';
import { api } from '../../api/client';
import type { ROSPortMappingConfig } from '../../types/api';

const DEBOUNCE_MS = 200;

interface ScriptState {
  request: string;
  script: string;
  error: string;
}

/**
 * 随表单实时生成 NAT 脚本。config 传 null 表示当前内容还不能生成。
 * ready 为 false 时 script 仍是上一次的结果，不要用于复制。
 */
export function usePortMappingScript(config: ROSPortMappingConfig | null, includeHeader: boolean) {
  const [state, setState] = useState<ScriptState>({ request: '', script: '', error: '' });
  const request = config ? JSON.stringify({ include_header: includeHeader, port_mapping: config }) : '';

  useEffect(() => {
    if (!request) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      api
        .generateROSPortMapping(JSON.parse(request))
        .then((res) => ({ request, script: res.script, error: '' }))
        .catch((err: Error) => ({ request, script: '', error: err.message }))
        .then((next) => {
          if (!cancelled) setState(next);
        });
    }, DEBOUNCE_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [request]);

  return {
    script: request ? state.script : '',
    error: state.request === request ? state.error : '',
    ready: Boolean(request) && state.request === request && !state.error,
  };
}
