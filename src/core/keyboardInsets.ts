// Prompt 2.2 (Phone Mode, on-screen keyboard): Android 15 and later draw Planaday edge to edge, so the on-screen
// keyboard overlays the WebView instead of resizing it. Chromium then shrinks only the visual viewport; the layout
// viewport, in which fixed elements and modal dialogs are placed, keeps its full height. A bottom sheet therefore
// stayed under the keyboard with its fields and Save hidden (found in the 5.1.3 packaged acceptance on Android 17).
//
// While an editable field has focus and the visible area is clearly shorter than the layout viewport at normal zoom,
// this module publishes the covered area on <html> so dialogs can stay inside the visible part (shell.css):
//   --dp-keyboard-inset   CSS px of the layout viewport hidden below the visible area (the keyboard)
//   --dp-keyboard-top     CSS px hidden above it (the visible area scrolled down), usually 0
//   --dp-visual-height    height of the visible area
//   data-keyboard-inset="true"
// Everything is removed again when the keyboard closes, the field loses focus or the page is pinch-zoomed.

/** A keyboard covers far more than this; smaller differences are browser toolbars or rounding. */
export const MIN_KEYBOARD_PX = 120;

export interface ViewportSample {
  layoutHeight: number;
  visualHeight: number;
  offsetTop: number;
  scale: number;
  editableFocused: boolean;
}

export interface KeyboardInsets {
  bottom: number;
  top: number;
  visibleHeight: number;
}

export function measureKeyboardInsets(sample: ViewportSample): KeyboardInsets | null {
  if (!sample.editableFocused || !(sample.layoutHeight > 0) || !(sample.visualHeight > 0)) return null;
  // A pinch-zoomed page also has a smaller visual viewport; that is not a keyboard.
  if (Math.abs(sample.scale - 1) > 0.01) return null;
  const top = Math.max(0, Math.round(sample.offsetTop));
  const bottom = Math.max(0, Math.round(sample.layoutHeight - (sample.visualHeight + sample.offsetTop)));
  if (bottom < MIN_KEYBOARD_PX) return null;
  return { bottom, top, visibleHeight: Math.round(sample.visualHeight) };
}

const NON_TEXT_INPUTS = new Set(['button', 'checkbox', 'color', 'file', 'hidden', 'image', 'radio', 'range', 'reset', 'submit']);

/** Elements that open the on-screen keyboard when focused. */
export function opensKeyboard(element: Element | null): boolean {
  if (!element) return false;
  if (element instanceof HTMLTextAreaElement) return !element.readOnly && !element.disabled;
  if (element instanceof HTMLInputElement) return !NON_TEXT_INPUTS.has(element.type) && !element.readOnly && !element.disabled;
  return element instanceof HTMLElement && element.isContentEditable === true;
}

const VARIABLES = ['--dp-keyboard-inset', '--dp-keyboard-top', '--dp-visual-height'] as const;

/** Keeps a little room between a revealed field and the keyboard. */
const REVEAL_MARGIN_PX = 8;

/**
 * Prompt 2.4.1A1 (A1-06, D-A1-023): a field in the page (not in a dialog) that the keyboard covers is scrolled to the
 * middle of the visible area, through its scrolling ancestors and then the document. Chromium usually pans the visual
 * viewport to the field itself; then the field is already visible and nothing moves. Returns the distance scrolled.
 */
export function revealAboveKeyboard(element: HTMLElement, insets: KeyboardInsets, win: Window = window): number {
  const rect = element.getBoundingClientRect();
  const visibleTop = insets.top;
  const visibleBottom = insets.top + insets.visibleHeight;
  if (rect.top >= visibleTop && rect.bottom <= visibleBottom - REVEAL_MARGIN_PX) return 0;
  const wanted = rect.top + rect.height / 2 - (visibleTop + insets.visibleHeight / 2);
  let remaining = Math.round(wanted);
  const scrollBy = (node: Element) => {
    const before = node.scrollTop;
    node.scrollTop = before + remaining;
    remaining -= node.scrollTop - before;
  };
  for (let node = element.parentElement; node && remaining !== 0 && node !== win.document.body; node = node.parentElement) {
    if (/^(auto|scroll|overlay)$/.test(win.getComputedStyle(node).overflowY) && node.scrollHeight > node.clientHeight) scrollBy(node);
  }
  const page = win.document.scrollingElement;
  if (remaining !== 0 && page) scrollBy(page);
  return Math.round(wanted) - remaining;
}

/** Starts tracking; returns a function that stops it and clears the published values. */
export function installKeyboardInsets(win: Window = window): () => void {
  const viewport = win.visualViewport;
  if (!viewport) return () => {};
  const root = win.document.documentElement;
  let applied: KeyboardInsets | null = null;
  let frame = 0;

  const clear = () => {
    for (const name of VARIABLES) root.style.removeProperty(name);
    delete root.dataset.keyboardInset;
  };

  const apply = () => {
    frame = 0;
    const next = measureKeyboardInsets({
      layoutHeight: win.innerHeight,
      visualHeight: viewport.height,
      offsetTop: viewport.offsetTop,
      scale: viewport.scale,
      editableFocused: opensKeyboard(win.document.activeElement),
    });
    if (next?.bottom === applied?.bottom && next?.top === applied?.top && next?.visibleHeight === applied?.visibleHeight) return;
    const opened = !applied && next;
    applied = next;
    if (!next) { clear(); return; }
    root.style.setProperty('--dp-keyboard-inset', `${next.bottom}px`);
    root.style.setProperty('--dp-keyboard-top', `${next.top}px`);
    root.style.setProperty('--dp-visual-height', `${next.visibleHeight}px`);
    root.dataset.keyboardInset = 'true';
    // A dialog that just became shorter keeps the field being typed in on screen; a field in the page is scrolled
    // above the keyboard.
    const active = win.document.activeElement;
    if (opened && active instanceof HTMLElement) {
      if (active.closest('dialog[open]')) win.requestAnimationFrame(() => active.scrollIntoView?.({ block: 'nearest' }));
      else win.requestAnimationFrame(() => { if (applied) revealAboveKeyboard(active, applied, win); });
    }
  };

  const schedule = () => { if (!frame) frame = win.requestAnimationFrame(apply); };
  // Moving to another page field while the keyboard stays open reveals that field too.
  const focused = (event: FocusEvent) => {
    const target = event.target;
    if (applied && target instanceof HTMLElement && opensKeyboard(target) && !target.closest('dialog[open]')) {
      win.requestAnimationFrame(() => { if (applied) revealAboveKeyboard(target, applied, win); });
    }
  };
  viewport.addEventListener('resize', schedule);
  viewport.addEventListener('scroll', schedule);
  win.addEventListener('resize', schedule);
  win.document.addEventListener('focusin', schedule);
  win.document.addEventListener('focusin', focused);
  win.document.addEventListener('focusout', schedule);
  apply();

  return () => {
    viewport.removeEventListener('resize', schedule);
    viewport.removeEventListener('scroll', schedule);
    win.removeEventListener('resize', schedule);
    win.document.removeEventListener('focusin', schedule);
    win.document.removeEventListener('focusin', focused);
    win.document.removeEventListener('focusout', schedule);
    if (frame) win.cancelAnimationFrame(frame);
    applied = null;
    clear();
  };
}
