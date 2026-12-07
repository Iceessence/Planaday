// Prompt 2.4.1A1 (OWNER-FIX-02): keyboard-aware placement of suggestion lists.
//
// On Android, Planaday is drawn edge to edge, so the on-screen keyboard overlays the WebView and only the visual
// viewport shrinks (see keyboardInsets.ts). A suggestion list sized from the layout viewport (a native <datalist>
// popup, or a list capped at 45dvh) then runs under the keyboard or covers the field being typed in; that is what the
// owner saw when typing a custom event category in 5.1.7. Every suggestion list therefore measures the visible area
// (the visual viewport) and the field, and opens on the side with room, never taller than that room.
import { useCallback, useLayoutEffect, useState } from 'react';

/** Comfortable option height (the touch target of .dp-combobox-option). */
export const LISTBOX_ROW_PX = 44;
/** A list shorter than this shows too little to be useful; prefer the other side. */
export const LISTBOX_MIN_PX = LISTBOX_ROW_PX * 3;
/** At most about five and a half rows, and never more than this share of the visible area. */
export const LISTBOX_MAX_ROWS = 5.5;
export const LISTBOX_MAX_SHARE = 0.45;
const GAP = 4;

export interface Span {
  top: number;
  bottom: number;
}

export interface ListboxPlacement {
  side: 'below' | 'above';
  /** Largest height that keeps the list inside the visible area. */
  maxHeight: number;
}

/** Chooses the side and height for a list attached to `anchor` (both in client coordinates of the layout viewport). */
export function placeListbox(anchor: Span, visible: Span): ListboxPlacement {
  const visibleHeight = Math.max(0, visible.bottom - visible.top);
  const desired = Math.min(LISTBOX_ROW_PX * LISTBOX_MAX_ROWS, Math.max(LISTBOX_MIN_PX, visibleHeight * LISTBOX_MAX_SHARE));
  const below = Math.max(0, visible.bottom - anchor.bottom - GAP * 2);
  const above = Math.max(0, anchor.top - visible.top - GAP * 2);
  if (below >= Math.min(desired, LISTBOX_MIN_PX) || below >= above) return { side: 'below', maxHeight: Math.floor(Math.min(desired, below)) };
  return { side: 'above', maxHeight: Math.floor(Math.min(desired, above)) };
}

/** The visible part of the layout viewport: the visual viewport, which excludes an overlaid on-screen keyboard. */
export function visibleArea(win: Window = window): Span {
  const viewport = win.visualViewport;
  if (!viewport || Math.abs(viewport.scale - 1) > 0.01) return { top: 0, bottom: win.innerHeight };
  return { top: Math.max(0, viewport.offsetTop), bottom: viewport.offsetTop + viewport.height };
}

export interface AnchoredListbox extends ListboxPlacement {
  /** Fixed-position coordinates for a list in the top layer (a popover). */
  left: number;
  width: number;
  top: number | null;
  bottom: number | null;
}

/**
 * Measures `anchor` while `open` and keeps the list's side and height current as the keyboard opens or closes, the page
 * scrolls or the window resizes. When the list opens or the visible area shrinks (the keyboard opening) and the field
 * is hidden, the field is scrolled back into view first. While the person scrolls the field out of view, the list hides
 * (null) instead of fighting the scroll.
 */
export function useListboxPlacement(anchor: React.RefObject<HTMLElement | null>, open: boolean): AnchoredListbox | null {
  const [placement, setPlacement] = useState<AnchoredListbox | null>(null);
  const measure = useCallback((reveal: boolean) => {
    const element = anchor.current;
    if (!element || typeof window === 'undefined') return;
    const visible = visibleArea();
    let box = element.getBoundingClientRect();
    const hidden = box.bottom > visible.bottom || box.top < visible.top;
    if (hidden && reveal) {
      element.scrollIntoView?.({ block: 'nearest' });
      box = element.getBoundingClientRect();
    } else if (hidden) {
      setPlacement(null);
      return;
    }
    const next = placeListbox(box, visible);
    const layoutHeight = window.innerHeight;
    const result: AnchoredListbox = {
      ...next,
      left: Math.round(box.left),
      width: Math.round(box.width),
      top: next.side === 'below' ? Math.round(box.bottom + GAP) : null,
      bottom: next.side === 'above' ? Math.round(layoutHeight - box.top + GAP) : null,
    };
    setPlacement(current => current && current.side === result.side && current.maxHeight === result.maxHeight && current.left === result.left
      && current.width === result.width && current.top === result.top && current.bottom === result.bottom ? current : result);
  }, [anchor]);

  useLayoutEffect(() => {
    if (!open) {
      setPlacement(null);
      return undefined;
    }
    measure(true);
    let frame = 0;
    let reveal = false;
    const schedule = (revealField: boolean) => {
      reveal ||= revealField;
      if (!frame) frame = window.requestAnimationFrame(() => { frame = 0; const now = reveal; reveal = false; measure(now); });
    };
    const resized = () => schedule(true);
    const scrolled = () => schedule(false);
    const viewport = window.visualViewport;
    viewport?.addEventListener('resize', resized);
    viewport?.addEventListener('scroll', scrolled);
    window.addEventListener('resize', resized);
    window.addEventListener('scroll', scrolled, true);
    return () => {
      viewport?.removeEventListener('resize', resized);
      viewport?.removeEventListener('scroll', scrolled);
      window.removeEventListener('resize', resized);
      window.removeEventListener('scroll', scrolled, true);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [open, measure]);

  return open ? placement : null;
}
