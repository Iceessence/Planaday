// Prompt 2.4 (UX-24-H5, UX-24-H6): directional focus for the Game Menu (arrow keys, D-pad and stick).
//
// Arrow keys move focus to the nearest focus target in that direction, across the category list, the tiles, the
// details panel and the quick actions alike. Tab keeps its normal order, so there is never a keyboard trap, and text
// fields keep their arrow keys.

export type Direction = 'up' | 'down' | 'left' | 'right';

export interface Box { left: number; top: number; width: number; height: number }

/** Picks the index of the best candidate in `direction` from `from`, or -1. Pure, for tests. */
export function pickInDirection(from: Box, candidates: readonly Box[], direction: Direction): number {
  const cx = from.left + from.width / 2;
  const cy = from.top + from.height / 2;
  let best = -1;
  let bestScore = Number.POSITIVE_INFINITY;
  candidates.forEach((box, index) => {
    const x = box.left + box.width / 2;
    const y = box.top + box.height / 2;
    const dx = x - cx;
    const dy = y - cy;
    let primary: number;
    let secondary: number;
    switch (direction) {
      case 'right': primary = box.left - (from.left + from.width) >= -from.width / 2 ? dx : -1; secondary = Math.abs(dy); break;
      case 'left': primary = (from.left) - (box.left + box.width) >= -from.width / 2 ? -dx : -1; secondary = Math.abs(dy); break;
      case 'down': primary = box.top - (from.top + from.height) >= -from.height / 2 ? dy : -1; secondary = Math.abs(dx); break;
      case 'up': default: primary = from.top - (box.top + box.height) >= -from.height / 2 ? -dy : -1; secondary = Math.abs(dx); break;
    }
    if (primary <= 0) return;
    const score = primary + secondary * 2;
    if (score < bestScore) {
      bestScore = score;
      best = index;
    }
  });
  return best;
}

const TEXT_INPUT_TYPES = new Set(['text', 'search', 'email', 'url', 'tel', 'password', 'number', 'date', 'time', 'datetime-local', 'month', 'week']);

/** Elements whose own keys must never be taken: text entry, selects, sliders and editable content. */
export function ownsArrowKeys(element: Element | null): boolean {
  if (!element || !(element instanceof HTMLElement)) return false;
  if (element.isContentEditable) return true;
  const tag = element.tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag === 'INPUT') {
    const type = (element as HTMLInputElement).type;
    return TEXT_INPUT_TYPES.has(type) || type === 'range';
  }
  const role = element.getAttribute('role');
  return role === 'slider' || role === 'spinbutton' || role === 'textbox' || role === 'combobox' || role === 'listbox' || role === 'menu' || role === 'grid' || role === 'tablist' || role === 'radiogroup';
}

/** A modal dialog is open on top of the shell: it owns the keyboard. */
export function dialogIsOpen(doc: Document = document): boolean {
  return Boolean(doc.querySelector('dialog[open], [role="dialog"][aria-modal="true"], [role="alertdialog"]'));
}

/** Moves focus among `[data-gm-focus]` targets inside `root`. Returns true when focus moved. */
export function moveFocus(root: HTMLElement, direction: Direction): boolean {
  const targets = Array.from(root.querySelectorAll<HTMLElement>('[data-gm-focus]'))
    .filter(element => !element.hasAttribute('disabled') && element.getClientRects().length > 0);
  if (!targets.length) return false;
  const current = document.activeElement instanceof HTMLElement ? document.activeElement.closest<HTMLElement>('[data-gm-focus]') : null;
  if (!current || !root.contains(current)) {
    targets[0].focus();
    return true;
  }
  const box = (element: HTMLElement): Box => {
    const rect = element.getBoundingClientRect();
    return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
  };
  const others = targets.filter(element => element !== current);
  const index = pickInDirection(box(current), others.map(box), direction);
  if (index < 0) return false;
  others[index].focus();
  others[index].scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  return true;
}

export const ARROW_DIRECTIONS: Record<string, Direction> = {
  ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
};
