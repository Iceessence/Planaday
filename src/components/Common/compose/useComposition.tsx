// Prompt 2.4.1 (Checkpoint B): what every composition primitive shares. The arrangement comes from the design contract
// (src/core/layout/designContract.ts) for the module's own presentation and the width of the primitive's area, so a
// Computer-presented module in a narrow window stacks its panes and says so instead of crowding them.
import React, { useEffect, useRef } from 'react';
import { compositionArrangement, liveModeFor, type CompositionId } from '../../../core/layout/designContract';
import { usePresentationHere } from '../../../core/layout/modulePresentation';
import type { LiveMode } from '../../../core/registry/redesignCoverage';
import { useAreaWidth } from '../useAreaWidth';
import '../../../styles/compose.css';

export interface CompositionState<T extends HTMLElement> {
  ref: React.RefObject<T | null>;
  mode: LiveMode;
  arrangement: string;
  narrowFallback: boolean;
}

export function useComposition<T extends HTMLElement = HTMLDivElement>(id: CompositionId): CompositionState<T> {
  const ref = useRef<T | null>(null);
  const mode = liveModeFor(usePresentationHere());
  const width = useAreaWidth(ref);
  const { arrangement, narrowFallback } = compositionArrangement(id, mode, width);
  return { ref, mode, arrangement, narrowFallback };
}

/** The visible statement that side-by-side panes are stacked because the area is narrow; the layout choice is kept. */
export const NarrowNote: React.FC<{ show: boolean }> = ({ show }) => (show
  ? <p className="dp-cmp-note" data-testid="composition-narrow-note">This area is narrow, so its panes are shown one at a time. Your layout choice is kept.</p>
  : null);

/** Fields, editors and open dialogs keep their own Escape and shortcut keys. */
export function keyBelongsToField(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target.closest('dialog, [role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]')) return true;
  if (target instanceof HTMLElement && target.isContentEditable) return true;
  return ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
}

/**
 * Moves focus into `target` when `active` becomes true and returns it to where it was when `active` ends, so a detail
 * or panel opened from a row gives focus back to that row.
 */
export function useFocusHandoff(active: boolean, target: React.RefObject<HTMLElement | null>, enabled = true): void {
  const returnTo = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!enabled) return undefined;
    if (active) {
      returnTo.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      target.current?.focus({ preventScroll: true });
      return undefined;
    }
    const back = returnTo.current;
    returnTo.current = null;
    if (back && back.isConnected) back.focus({ preventScroll: true });
    return undefined;
  }, [active, enabled, target]);
}
