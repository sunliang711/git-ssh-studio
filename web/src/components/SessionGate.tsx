import React, { useCallback, useEffect, useRef, useState } from 'react';
import { SESSION_LOST, SessionLostError, sessionApi } from '../api/client';
import { Modal } from './Modal';
import { PrimaryButton } from './ui/primitives';

/** 取出 `opsctl open` 地址里的令牌，并立即从地址栏和浏览历史的当前条目中清除，换回 hash。 */
function takeToken(hash: string): string {
  const token = /^#session=(\w+)$/.exec(window.location.hash)?.[1];
  if (!token) return '';
  window.history.replaceState(null, '', window.location.pathname + window.location.search + hash);
  return token;
}

/** 有会话才显示页面。使用途中失效时只盖上提示，不卸载页面，避免丢失正在填写的内容。 */
export const SessionGate: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [ready, setReady] = useState(false);
  const [lost, setLost] = useState('');
  const queue = useRef<Promise<void>>(Promise.resolve());

  const enter = useCallback((hash = '') => {
    // 逐个执行：换取会话的请求完成后，下一次检查才能带上新的 Cookie。
    queue.current = queue.current.then(async () => {
      const token = takeToken(hash);
      try {
        await (token ? sessionApi.start(token) : sessionApi.check());
        setLost('');
      } catch (err) {
        if (err instanceof SessionLostError) return;
        // 连不上服务之类的问题由页面自己提示。
      }
      setReady(true);
    });
  }, []);

  useEffect(() => {
    const handleLost = (e: Event) => setLost((e as CustomEvent<string>).detail);
    // 在已打开的标签页里粘贴新地址时，浏览器只改 hash，不会重新加载。
    const handleHash = (e: HashChangeEvent) => {
      if (window.location.hash.startsWith('#session=')) enter(new URL(e.oldURL).hash);
    };
    window.addEventListener(SESSION_LOST, handleLost);
    window.addEventListener('hashchange', handleHash);
    enter();
    return () => {
      window.removeEventListener(SESSION_LOST, handleLost);
      window.removeEventListener('hashchange', handleHash);
    };
  }, [enter]);

  return (
    <>
      {ready && children}
      {lost && (
        <Modal zIndex="z-50">
          <div className="w-full max-w-md rounded-[24px] border border-[var(--gs-border)] bg-[var(--gs-card)] p-6 shadow-[var(--gs-shadow-pop)]">
            <h3 className="text-[16px] font-medium text-[var(--gs-text)]">{lost}</h3>
            <p className="mt-2 text-[13px] leading-6 text-[var(--gs-text-2)]">
              在运行 opsctl 的电脑上执行下面的命令，用它给出的地址重新打开页面。
              {ready && '之后回到这里点「继续」，没保存的内容还在。'}
            </p>
            <code className="mt-3 block rounded-[10px] bg-[var(--gs-input)] px-3 py-2 font-mono text-[13px] text-[var(--gs-text)]">
              opsctl open
            </code>
            <div className="mt-5 flex justify-end">
              <PrimaryButton onClick={() => enter()}>继续</PrimaryButton>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
};
