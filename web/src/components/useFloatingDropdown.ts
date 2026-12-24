import { useCallback, useEffect, useLayoutEffect, useState, type RefObject } from 'react';

export interface DropdownPosition {
  top: number;
  left: number;
  width: number;
  openUp: boolean;
  maxHeight: number;
}

export function useFloatingDropdown(
  open: boolean,
  onClose: () => void,
  triggerRef: RefObject<HTMLElement | null>,
  menuRef: RefObject<HTMLElement | null>,
  estimatedHeight = 240,
  minWidth = 120,
) {
  const [pos, setPos] = useState<DropdownPosition | null>(null);

  const updatePosition = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom - 12;
    const spaceAbove = rect.top - 12;
    const openUp = spaceBelow < estimatedHeight && spaceAbove > spaceBelow;
    const maxHeight = Math.max(120, Math.min(260, openUp ? spaceAbove : spaceBelow));
    const width = Math.min(Math.max(rect.width, minWidth), window.innerWidth - 24);
    const left = Math.max(12, Math.min(rect.left, window.innerWidth - width - 12));
    setPos({
      top: openUp ? rect.top - 6 : rect.bottom + 6,
      left,
      width,
      openUp,
      maxHeight,
    });
  }, [estimatedHeight, minWidth, triggerRef]);

  useLayoutEffect(() => {
    if (open) updatePosition();
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      onClose();
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        // 标记已处理，避免外层弹窗把同一次 Esc 当作“关闭弹窗”。
        e.preventDefault();
        onClose();
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKey);
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey);
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [open, onClose, triggerRef, menuRef, updatePosition]);

  return pos;
}
