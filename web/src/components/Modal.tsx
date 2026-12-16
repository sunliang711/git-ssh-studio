import React, { useEffect, useRef } from 'react';

interface ModalProps {
  /** 关闭弹窗；不传或 dismissible=false 时 Esc / 点击遮罩不生效。 */
  onClose?: () => void;
  /** 只读查看类弹窗可开启：Esc 与点击遮罩即可关闭。编辑表单保持关闭，避免误触丢失输入。 */
  dismissible?: boolean;
  zIndex?: 'z-40' | 'z-50';
  children: React.ReactNode;
}

let openCount = 0;

/**
 * 统一的弹窗遮罩：负责背景模糊、进入动画、锁定页面滚动，以及可选的 Esc / 遮罩关闭。
 * 内容面板由调用方自行渲染，保持各弹窗原有结构。
 */
export const Modal: React.FC<ModalProps> = ({
  onClose,
  dismissible = false,
  zIndex = 'z-40',
  children,
}) => {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const pressStartedOnBackdrop = useRef(false);

  useEffect(() => {
    openCount += 1;
    document.body.style.overflow = 'hidden';
    return () => {
      openCount -= 1;
      if (openCount === 0) document.body.style.overflow = '';
    };
  }, []);

  useEffect(() => {
    if (!dismissible) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      e.preventDefault();
      closeRef.current?.();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [dismissible]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      className={`modal-backdrop fixed inset-0 ${zIndex} flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-sm`}
      onMouseDown={(e) => {
        pressStartedOnBackdrop.current = e.target === e.currentTarget;
      }}
      onMouseUp={(e) => {
        if (
          dismissible &&
          pressStartedOnBackdrop.current &&
          e.target === e.currentTarget
        ) {
          closeRef.current?.();
        }
        pressStartedOnBackdrop.current = false;
      }}
    >
      {children}
    </div>
  );
};
