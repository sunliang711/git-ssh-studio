import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';

export const HEADER_ACTIONS_ID = 'gs-header-actions';

/** 将页面右上角操作按钮渲染进顶栏，使每个页面各自管理自己的按钮状态。 */
export const HeaderActions: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [target, setTarget] = useState<HTMLElement | null>(() =>
    typeof document !== 'undefined' ? document.getElementById(HEADER_ACTIONS_ID) : null,
  );

  useEffect(() => {
    setTarget(document.getElementById(HEADER_ACTIONS_ID));
  }, []);

  if (!target) return null;
  return createPortal(children, target);
};
