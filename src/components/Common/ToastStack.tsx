import React, { useEffect, useRef, useState } from 'react';
import { useApp, useToasts } from '../../core/AppContext';

const SUPPORTS_POPOVER =
  typeof HTMLElement !== 'undefined' && Object.prototype.hasOwnProperty.call(HTMLElement.prototype, 'popover');

export const ToastStack: React.FC = React.memo(() => {
  const toasts = useToasts();
  const { dismissToast, undo, pushToast } = useApp();
  const lock = useRef(false);
  const stackRef = useRef<HTMLDivElement>(null);
  const announcedIds = useRef(new Set<string>());
  const [undoPending, setUndoPending] = useState(false);

  // Promote toast stack into Top Layer via popover="manual" when supported so toasts stay visible above <dialog> modals
  useEffect(() => {
    const el = stackRef.current as (HTMLDivElement & { showPopover?: () => void; hidePopover?: () => void }) | null;
    if (!el || !SUPPORTS_POPOVER) return;
    try {
      if (toasts.length > 0) {
        if (!el.matches(':popover-open')) el.showPopover?.();
      } else if (el.matches(':popover-open')) {
        el.hidePopover?.();
      }
    } catch {
      // Graceful fixed-position fallback when browser rejects popover transition
    }
  }, [toasts.length]);

  // Announce newly added toasts via ariaNotify() where available (pre-populated live-region fallback below)
  useEffect(() => {
    const target = document as Document & { ariaNotify?: (message: string) => void };
    for (const t of toasts) {
      if (!announcedIds.current.has(t.id)) {
        announcedIds.current.add(t.id);
        try {
          target.ariaNotify?.(t.canUndo ? `${t.message} Actions available.` : t.message);
        } catch {
          // The rendered live region remains available if the platform rejects the announcement.
        }
      }
    }
    const activeIds = new Set(toasts.map((t) => t.id));
    for (const id of Array.from(announcedIds.current)) {
      if (!activeIds.has(id)) announcedIds.current.delete(id);
    }
  }, [toasts]);

  const undoLatest = async (id: string) => {
    if (lock.current) return;
    lock.current = true;
    setUndoPending(true);
    try {
      await undo();
      dismissToast(id);
    } catch {
      pushToast('Undo could not be completed. Try again.', { tone: 'danger' });
    } finally {
      lock.current = false;
      setUndoPending(false);
    }
  };

  // The repository undo API is global, not scoped to a particular toast.
  const lastUndo = [...toasts].reverse().find((t) => t.canUndo)?.id;

  return (
    <div
      ref={stackRef}
      className="dp-toast-stack"
      role="region"
      aria-label="Notifications"
      data-back="ignore"
      {...(SUPPORTS_POPOVER ? ({ popover: 'manual' } as Record<string, string>) : {})}
    >
      {toasts.map((t) => (
        <div key={t.id} className="dp-toast" data-tone={t.tone || 'info'}>
          <span role={t.tone === 'danger' ? 'alert' : 'status'} aria-atomic="true" style={{ overflowWrap: 'anywhere' }}>
            {t.message}
          </span>
          <div className="dp-row" style={{ flexWrap: 'nowrap' }}>
            {t.canUndo && t.id === lastUndo && (
              <button type="button" disabled={undoPending} aria-label="Undo last action" onClick={() => void undoLatest(t.id)}>
                {undoPending ? 'Undoing…' : 'Undo'}
              </button>
            )}
            <button
              type="button"
              style={{ background: 'transparent', color: 'inherit', opacity: 0.8, minWidth: 28, minHeight: 28 }}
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
