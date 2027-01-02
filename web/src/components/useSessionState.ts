import { useEffect, useState, type Dispatch, type SetStateAction } from 'react';

const memory = new Map<string, unknown>();
const STORAGE_PREFIX = 'opsctl:';

function readInitial<T>(key: string, initial: T, persist: boolean): T {
  if (memory.has(key)) return memory.get(key) as T;
  if (persist) {
    try {
      const raw = window.sessionStorage.getItem(STORAGE_PREFIX + key);
      if (raw !== null) return JSON.parse(raw) as T;
    } catch {
      // ignore storage errors
    }
  }
  return initial;
}

/**
 * 与 useState 用法一致，但组件卸载（切换到其他页面）后再回来时保留原值。
 * 默认只留在内存里，适合含密码的表单；persist 会额外写入 sessionStorage 以便浏览器刷新后恢复，
 * 只能用于不含凭据的界面状态。
 */
export function useSessionState<T>(
  key: string,
  initial: T,
  options: { persist?: boolean } = {},
): [T, Dispatch<SetStateAction<T>>] {
  const persist = Boolean(options.persist);
  const [value, setValue] = useState<T>(() => readInitial(key, initial, persist));

  useEffect(() => {
    memory.set(key, value);
    if (!persist) return;
    try {
      window.sessionStorage.setItem(STORAGE_PREFIX + key, JSON.stringify(value));
    } catch {
      // ignore storage errors
    }
  }, [key, value, persist]);

  return [value, setValue];
}
