import React, { useLayoutEffect, useId, useRef, useState } from 'react';
import { X } from 'lucide-react';

interface ModalDialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  wide?: boolean;
  sheet?: boolean;
  footer?: React.ReactNode;
  initialFocusRef?: React.RefObject<HTMLElement | null>;
  children: React.ReactNode;
  /** Disable implicit dismissal for critical workflows; explicit actions remain available. */
  dismissible?: boolean;
  /** Prompt 2.1 (NAV-02): system Back never closes this dialog (a ringing alarm), whatever `dismissible` says. */
  backProtected?: boolean;
}

/** Prompt 2.1: a sheet follows a downward drag on its header and closes past this distance. */
const SHEET_DISMISS_PX = 96;

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

function getDialogFocusables(dialog: HTMLDialogElement): HTMLElement[] {
  return Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (el) => !el.hasAttribute('hidden') && el.getAttribute('aria-hidden') !== 'true' && !el.closest('[hidden], [aria-hidden="true"]'),
  );
}

// Unmount closed content while explicitly closing the native dialog to restore focus.
export const ModalDialog: React.FC<ModalDialogProps> = ({
  open, onClose, title, wide, sheet, footer, children, dismissible = true, initialFocusRef, backProtected = false,
}) => {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const closeRef = useRef(onClose);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const titleId = useId();
  const backdropDown = useRef(false);
  const closing = useRef(false);
  const drag = useRef<{ startY: number; pointerId: number } | null>(null);
  const [dragY, setDragY] = useState(0);
  useLayoutEffect(() => { closeRef.current = onClose; }, [onClose]);
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!open || !dialog) return;
    closing.current = false;
    if (!dialog.open) {
      returnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      dialog.showModal();
      const target = initialFocusRef?.current ?? getDialogFocusables(dialog)[0] ?? dialog;
      target.focus({ preventScroll: true });
    }
    const handleNativeClose = () => {
      if (!dialog.open && !closing.current) {
        closing.current = true;
        closeRef.current();
      }
    };
    dialog.addEventListener('close', handleNativeClose);
    return () => {
      dialog.removeEventListener('close', handleNativeClose);
      if (dialog.open) dialog.close();
      // Prompt 2.3 (A11Y): restore keyboard focus to the trigger control when no other modal took over.
      const prev = returnFocusRef.current;
      returnFocusRef.current = null;
      if (prev && prev.isConnected && !document.querySelector('dialog[open]')) {
        try { prev.focus({ preventScroll: true }); } catch { /* ignore unfocusable element */ }
      }
    };
  }, [open, initialFocusRef]);
  const handleTrapKeyDown = (event: React.KeyboardEvent<HTMLDialogElement>) => {
    if (event.key !== 'Tab') return;
    const dialog = dialogRef.current;
    if (!dialog) return;
    const focusables = getDialogFocusables(dialog);
    if (focusables.length === 0) {
      event.preventDefault();
      dialog.focus({ preventScroll: true });
      return;
    }
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const active = document.activeElement as HTMLElement | null;
    if (event.shiftKey) {
      if (!active || active === first || !dialog.contains(active)) {
        event.preventDefault();
        last.focus();
      }
    } else if (!active || active === last || !dialog.contains(active)) {
      event.preventDefault();
      first.focus();
    }
  };
  const requestClose = () => {
    if (!dismissible || closing.current) return;
    closeRef.current();
  };
  const outside = (event: React.MouseEvent<HTMLDialogElement> | React.PointerEvent<HTMLDialogElement>) => {
    const r = event.currentTarget.getBoundingClientRect();
    return event.target === event.currentTarget &&
      (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom);
  };
  // Swipe-down is scoped to the header, so sliders, lists and text selection inside the sheet keep their gestures.
  const swipeEnabled = Boolean(sheet && dismissible);
  const headerGestures = swipeEnabled ? {
    onPointerDown: (event: React.PointerEvent<HTMLDivElement>) => {
      if ((event.target as Element).closest('button, a, input, select, textarea')) return;
      drag.current = { startY: event.clientY, pointerId: event.pointerId };
      event.currentTarget.setPointerCapture?.(event.pointerId);
    },
    onPointerMove: (event: React.PointerEvent<HTMLDivElement>) => {
      if (drag.current?.pointerId === event.pointerId) setDragY(Math.max(0, event.clientY - drag.current.startY));
    },
    onPointerUp: (event: React.PointerEvent<HTMLDivElement>) => {
      if (drag.current?.pointerId !== event.pointerId) return;
      const distance = event.clientY - drag.current.startY;
      drag.current = null;
      setDragY(0);
      if (distance > SHEET_DISMISS_PX) requestClose();
    },
    onPointerCancel: () => {
      drag.current = null;
      setDragY(0);
    },
  } : {};
  if (!open) return null;
  return (
    <dialog
      ref={dialogRef}
      tabIndex={-1}
      aria-labelledby={titleId}
      className={`dp-dialog${wide ? ' wide' : ''}${sheet ? ' sheet' : ''}`}
      data-back={backProtected ? 'protect' : undefined}
      style={dragY ? { transform: `translateY(${dragY}px)` } : undefined}
      onKeyDown={handleTrapKeyDown}
      onCancel={(event) => { event.preventDefault(); requestClose(); }}
      onPointerDown={(event) => { backdropDown.current = outside(event); }}
      onPointerCancel={() => { backdropDown.current = false; }}
      onClick={(event) => {
        if (backdropDown.current && outside(event)) requestClose();
        backdropDown.current = false;
      }}
    >
      <div className={`dp-dialog-header${swipeEnabled ? ' dp-sheet-drag' : ''}`} {...headerGestures}>
        {swipeEnabled && <span className="dp-sheet-handle" aria-hidden="true" />}
        <h3 id={titleId}>{title}</h3>
        {dismissible && <button type="button" className="dp-icon-btn" aria-label="Close dialog" onClick={requestClose}>
          <X size={18} aria-hidden="true" />
        </button>}
      </div>
      <div className="dp-dialog-body">{children}</div>
      {footer && <div className="dp-dialog-footer">{footer}</div>}
    </dialog>
  );
};
