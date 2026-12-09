import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useToastActions, useToasts } from '../../core/AppContext';

const SUPPORTS_POPOVER =
  typeof HTMLElement !== 'undefined' && Object.prototype.hasOwnProperty.call(HTMLElement.prototype, 'popover');

/**
 * The topmost open modal dialog, or null. While a modal dialog is open the browser makes everything outside it inert,
 * a notification drawn above it included: its Dismiss and Undo could not be pressed, and taps went through it to the
 * dialog underneath (D-A4-003). The notifications therefore move into that dialog while it is open; shown as a popover
 * from there they stay above it, positioned against the window, and can be used.
 */
export function topModalDialog(doc: Document = document): HTMLDialogElement | null {
  const modal = (dialog: Element) => {
    try { return dialog.matches(':modal'); } catch { return false; }
  };
  const open = Array.from(doc.querySelectorAll('dialog[open]')).filter(modal) as HTMLDialogElement[];
  return open[open.length - 1] ?? null;
}

const EDITABLE = 'input:not([type="button"]):not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="submit"]):not([type="reset"]), textarea, select, [contenteditable="true"]';
type Box = { left: number; right: number; top: number; bottom: number };
const overlaps = (a: Box, b: Box) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

/**
 * While the on-screen keyboard is open, the field being typed in sits just above it, where the notifications go by
 * default (D-A4-004). When they would cover that field, they move below the top bar, or else just above the keyboard,
 * whichever leaves the field clear; when neither does, they stay where they are.
 */
export function placeClearOfField(stack: HTMLElement, doc: Document = document): string | null {
  delete stack.dataset.placement;
  const field = doc.activeElement as HTMLElement | null;
  if (doc.documentElement.dataset.keyboardInset !== 'true' || !field || field === doc.body || stack.contains(field) || !field.matches(EDITABLE)) return null;
  const fieldBox = field.getBoundingClientRect();
  if (!overlaps(stack.getBoundingClientRect(), fieldBox)) return null;
  const bar = Array.from(doc.querySelectorAll<HTMLElement>('.dp-topbar')).find(el => el.getBoundingClientRect().height > 0 && !stack.contains(el));
  stack.style.setProperty('--dp-toast-top', `${Math.round(Math.max(8, (bar?.getBoundingClientRect().bottom ?? 0) + 8))}px`);
  for (const placement of ['top', 'above-keyboard']) {
    stack.dataset.placement = placement;
    if (!overlaps(stack.getBoundingClientRect(), fieldBox)) return placement;
  }
  delete stack.dataset.placement;
  return null;
}

// Prompt 2.4.1A1 (OWNER-FIX-03): draws what the notification manager (core/toastManager.ts) decided to show: at most
// one routine notification on Phone (two elsewhere), each with its own exact Undo. Only the notifications themselves
// take taps; the region around them lets every tap through. Expiry pauses while a notification is pointed at or
// focused, so Undo stays reachable for people who need more time.
// Prompt 2.4.1A4: inside the topmost modal dialog while one is open (D-A4-003), and clear of the field being typed in
// while the on-screen keyboard is open (D-A4-004).
export const ToastStack: React.FC = React.memo(() => {
  const toasts = useToasts();
  const { dismissToast, undoToast, pauseToast, resumeToast } = useToastActions();
  const stackRef = useRef<HTMLDivElement>(null);
  const announced = useRef(new Map<string, string>());
  const [host, setHost] = useState<HTMLDialogElement | null>(null);
  const showing = toasts.length > 0;
  const idsRef = useRef<string[]>([]);
  idsRef.current = toasts.map((t) => t.id);

  // Follow the topmost modal dialog while notifications show.
  useEffect(() => {
    if (!showing || typeof MutationObserver === 'undefined') { setHost(null); return; }
    const update = () => {
      const dialog = topModalDialog();
      setHost((current) => (current === dialog ? current : dialog));
    };
    update();
    const observer = new MutationObserver(update);
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['open'] });
    return () => observer.disconnect();
  }, [showing]);

  // Moving the notifications re-creates them, so a pause held by focus on the old ones would never be released.
  useEffect(() => {
    for (const id of idsRef.current) resumeToast(id);
  }, [host, resumeToast]);

  // Promote toast stack into Top Layer via popover="manual" when supported so toasts stay visible above <dialog> modals.
  // Shown before it is painted, and before the placement below measures it (a hidden popover has no size).
  useLayoutEffect(() => {
    const el = stackRef.current as (HTMLDivElement & { showPopover?: () => void; hidePopover?: () => void }) | null;
    if (!el || !SUPPORTS_POPOVER) return;
    try {
      if (toasts.length > 0) {
        // Shown again so it stays above a dialog opened after it.
        if (el.matches(':popover-open')) el.hidePopover?.();
        el.showPopover?.();
      } else if (el.matches(':popover-open')) {
        el.hidePopover?.();
      }
    } catch {
      // Graceful fixed-position fallback when browser rejects popover transition
    }
  }, [toasts.length, host]);

  // Keep clear of the field being typed in while the on-screen keyboard is open.
  useLayoutEffect(() => {
    const el = stackRef.current;
    if (!el || !showing) return;
    const place = () => { placeClearOfField(el); };
    place();
    document.addEventListener('focusin', place);
    document.addEventListener('focusout', place);
    window.visualViewport?.addEventListener('resize', place);
    const observer = typeof MutationObserver === 'undefined' ? null : new MutationObserver(place);
    observer?.observe(document.documentElement, { attributes: true, attributeFilter: ['data-keyboard-inset'] });
    return () => {
      document.removeEventListener('focusin', place);
      document.removeEventListener('focusout', place);
      window.visualViewport?.removeEventListener('resize', place);
      observer?.disconnect();
    };
  }, [showing, host, toasts]);

  // Announce new notifications, and a merged summary when its text changes ("5 tasks completed").
  useEffect(() => {
    const target = document as Document & { ariaNotify?: (message: string) => void };
    for (const t of toasts) {
      if (announced.current.get(t.id) !== t.message) {
        announced.current.set(t.id, t.message);
        try {
          target.ariaNotify?.(t.canUndo ? `${t.message}. Undo available.` : t.message);
        } catch {
          // The rendered live region remains available if the platform rejects the announcement.
        }
      }
    }
    const activeIds = new Set(toasts.map((t) => t.id));
    for (const id of Array.from(announced.current.keys())) {
      if (!activeIds.has(id)) announced.current.delete(id);
    }
  }, [toasts]);

  const stack = (
    <div
      ref={stackRef}
      className="dp-toast-stack"
      role="region"
      aria-label="Notifications"
      data-back="ignore"
      data-count={toasts.length}
      {...(SUPPORTS_POPOVER ? ({ popover: 'manual' } as Record<string, string>) : {})}
    >
      {toasts.map((t) => (
        <div
          key={t.id}
          className="dp-toast"
          data-tone={t.tone || 'info'}
          data-priority={t.priority}
          onPointerEnter={() => pauseToast(t.id)}
          onPointerLeave={() => resumeToast(t.id)}
          onFocus={() => pauseToast(t.id)}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) resumeToast(t.id);
          }}
        >
          <span role={t.tone === 'danger' ? 'alert' : 'status'} aria-atomic="true" style={{ overflowWrap: 'anywhere' }}>
            {t.message}
          </span>
          <div className="dp-row" style={{ flexWrap: 'nowrap' }}>
            {(t.canUndo || t.undoPending) && (
              <button
                type="button"
                disabled={t.undoPending}
                aria-label={`Undo: ${t.undoLabel ?? t.message}`}
                onClick={() => void undoToast(t.id)}
              >
                {t.undoPending ? 'Undoing…' : 'Undo'}
              </button>
            )}
            <button
              type="button"
              className="dp-toast-dismiss"
              onClick={() => dismissToast(t.id)}
              aria-label={`Dismiss notification: ${t.message}`}
            >
              ✕
            </button>
          </div>
        </div>
      ))}
    </div>
  );
  return host ? createPortal(stack, host) : stack;
});
