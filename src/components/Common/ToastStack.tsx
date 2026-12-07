import React, { useEffect, useRef } from 'react';
import { useToastActions, useToasts } from '../../core/AppContext';

const SUPPORTS_POPOVER =
  typeof HTMLElement !== 'undefined' && Object.prototype.hasOwnProperty.call(HTMLElement.prototype, 'popover');

// Prompt 2.4.1A1 (OWNER-FIX-03): draws what the notification manager (core/toastManager.ts) decided to show: at most
// one routine notification on Phone (two elsewhere), each with its own exact Undo. Only the notifications themselves
// take taps; the region around them lets every tap through. Expiry pauses while a notification is pointed at or
// focused, so Undo stays reachable for people who need more time.
export const ToastStack: React.FC = React.memo(() => {
  const toasts = useToasts();
  const { dismissToast, undoToast, pauseToast, resumeToast } = useToastActions();
  const stackRef = useRef<HTMLDivElement>(null);
  const announced = useRef(new Map<string, string>());

  // Promote toast stack into Top Layer via popover="manual" when supported so toasts stay visible above <dialog> modals
  useEffect(() => {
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
  }, [toasts.length]);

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

  return (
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
});
