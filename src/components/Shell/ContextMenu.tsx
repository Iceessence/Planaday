// Prompt 2.4 (UX-24-I7): a keyboard-accessible context menu for the Computer shell.
//
// Opens on right-click, Shift+F10 or the Menu key; arrow keys move, Enter or Space chooses, Escape or Tab closes and
// returns focus to where the menu was opened.

import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

export interface ContextMenuItem {
  id: string;
  label: string;
  onSelect: () => void;
  disabled?: boolean;
  /** Why the item is disabled, read out and shown as a tooltip. */
  reason?: string;
}

export interface ContextMenuState {
  x: number;
  y: number;
  label: string;
  items: ContextMenuItem[];
  returnFocus?: HTMLElement | null;
}

export const ContextMenu: React.FC<{ menu: ContextMenuState | null; onClose: () => void }> = ({ menu, onClose }) => {
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);

  useLayoutEffect(() => {
    if (!menu || !ref.current) { setPosition(null); return; }
    const rect = ref.current.getBoundingClientRect();
    const left = Math.max(4, Math.min(menu.x, window.innerWidth - rect.width - 4));
    const top = Math.max(4, Math.min(menu.y, window.innerHeight - rect.height - 4));
    setPosition({ left, top });
    ref.current.querySelector<HTMLButtonElement>('[role="menuitem"]:not([aria-disabled="true"])')?.focus();
  }, [menu]);

  useEffect(() => {
    if (!menu) return undefined;
    const close = (event: Event) => {
      if (ref.current && event.target instanceof Node && ref.current.contains(event.target)) return;
      onClose();
    };
    window.addEventListener('pointerdown', close, true);
    window.addEventListener('resize', onClose);
    window.addEventListener('blur', onClose);
    return () => {
      window.removeEventListener('pointerdown', close, true);
      window.removeEventListener('resize', onClose);
      window.removeEventListener('blur', onClose);
    };
  }, [menu, onClose]);

  if (!menu) return null;

  const finish = () => {
    onClose();
    menu.returnFocus?.focus?.();
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    const items = Array.from(ref.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []);
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      items[(index + step + items.length) % items.length]?.focus();
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      (event.key === 'Home' ? items[0] : items[items.length - 1])?.focus();
    } else if (event.key === 'Escape' || event.key === 'Tab') {
      event.preventDefault();
      event.stopPropagation();
      finish();
    }
  };

  return createPortal(
    <div
      ref={ref}
      role="menu"
      aria-label={menu.label}
      className="dp-context-menu"
      style={{ left: position?.left ?? menu.x, top: position?.top ?? menu.y, visibility: position ? 'visible' : 'hidden' }}
      onKeyDown={onKeyDown}
      onContextMenu={event => event.preventDefault()}
      data-testid="context-menu"
    >
      {menu.items.map(item => (
        <button
          key={item.id}
          type="button"
          role="menuitem"
          className="dp-context-menu-item"
          aria-disabled={item.disabled || undefined}
          title={item.disabled ? item.reason : undefined}
          onClick={() => {
            if (item.disabled) return;
            onClose();
            item.onSelect();
          }}
        >
          {item.label}
          {item.disabled && item.reason && <span className="visually-hidden"> ({item.reason})</span>}
        </button>
      ))}
    </div>,
    document.body,
  );
};

/** Context-menu position for a keyboard request (Shift+F10, Menu key): just below the element. */
export function menuPositionFor(element: HTMLElement): { x: number; y: number } {
  const rect = element.getBoundingClientRect();
  return { x: rect.left + 8, y: rect.bottom - 4 };
}

/** True for the keys that open a context menu from the keyboard. */
export function isContextMenuKey(event: React.KeyboardEvent): boolean {
  return event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey);
}
