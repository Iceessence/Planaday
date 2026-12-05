// Prompt 2.1 (MUSIC-21-05–08): the one canonical record of what the persistent shell occupies at the bottom of the
// screen. The bottom navigation and the bottom mini player register their elements here, their actual rendered
// heights are measured (safe-area padding, font scaling, wrapped labels and a second navigation row included), and
// every bottom offset in the stylesheets reads the result instead of estimating it:
//
//   --dp-shell-nav-height     height of the fixed bottom navigation, 0 when it is not shown (keyboard open, desktop)
//   --dp-shell-player-height  height of the bottom mini player, 0 when it is not shown
//   --dp-shell-bottom-inset   both together: where floating buttons and toasts must stay above
//
// An element is registered through a callback ref, so a navigation bar that unmounts while the keyboard is open and
// mounts again afterwards is measured again. (5.1.1 kept observing the removed element and reserved no space, which
// left the mini player underneath the navigation.)

import { useSyncExternalStore } from 'react';

export type ShellPart = 'nav' | 'player';

export interface ShellInsets {
  navHeight: number;
  playerHeight: number;
  bottomInset: number;
}

const elements: Record<ShellPart, HTMLElement | null> = { nav: null, player: null };
let snapshot: ShellInsets = { navHeight: 0, playerHeight: 0, bottomInset: 0 };
let observer: ResizeObserver | null = null;
let windowListening = false;
const listeners = new Set<() => void>();

function measure(element: HTMLElement | null): number {
  if (!element || !element.isConnected) return 0;
  // Only display: none removes a part. Now Playing hides the shell with visibility, which keeps its space and fires no
  // resize when it returns.
  if (window.getComputedStyle(element).display === 'none') return 0;
  return Math.max(0, Math.round(element.getBoundingClientRect().height * 10) / 10);
}

function writeVariables(next: ShellInsets): void {
  const root = document.documentElement;
  root.style.setProperty('--dp-shell-nav-height', `${next.navHeight}px`);
  root.style.setProperty('--dp-shell-player-height', `${next.playerHeight}px`);
  root.style.setProperty('--dp-shell-bottom-inset', `${next.bottomInset}px`);
  root.dataset.shellPlayer = next.playerHeight > 0 ? 'bottom' : 'none';
}

/** Measures the registered elements again and publishes the result when it changed. */
export function refreshShellInsets(): ShellInsets {
  if (typeof document === 'undefined') return snapshot;
  const navHeight = measure(elements.nav);
  const playerHeight = measure(elements.player);
  const next = { navHeight, playerHeight, bottomInset: Math.round((navHeight + playerHeight) * 10) / 10 };
  if (next.navHeight !== snapshot.navHeight || next.playerHeight !== snapshot.playerHeight) {
    snapshot = next;
    writeVariables(next);
    for (const listener of listeners) listener();
  } else if (!document.documentElement.style.getPropertyValue('--dp-shell-bottom-inset')) {
    writeVariables(next);
  }
  return snapshot;
}

function ensureWindowListeners(): void {
  if (windowListening || typeof window === 'undefined') return;
  windowListening = true;
  // Rotation, display scaling and safe-area changes resize the shell without resizing a registered element first.
  window.addEventListener('resize', refreshShellInsets);
  window.addEventListener('orientationchange', refreshShellInsets);
}

/**
 * Registers (or with null, removes) the element that occupies a part of the bottom shell. Use it as a callback ref:
 * `ref={shellPartRef('nav')}`.
 */
export function registerShellPart(part: ShellPart, element: HTMLElement | null): void {
  if (typeof document === 'undefined') return;
  const previous = elements[part];
  if (previous === element) return;
  if (previous) observer?.unobserve(previous);
  elements[part] = element;
  if (element) {
    if (!observer && typeof ResizeObserver !== 'undefined') observer = new ResizeObserver(() => refreshShellInsets());
    observer?.observe(element);
    ensureWindowListeners();
  }
  refreshShellInsets();
}

const refCache = new Map<ShellPart, (element: HTMLElement | null) => void>();

/** A stable callback ref for a shell part, so React does not detach and reattach it on every render. */
export function shellPartRef(part: ShellPart): (element: HTMLElement | null) => void {
  let ref = refCache.get(part);
  if (!ref) {
    ref = (element: HTMLElement | null) => registerShellPart(part, element);
    refCache.set(part, ref);
  }
  return ref;
}

export function getShellInsets(): ShellInsets {
  return snapshot;
}

export function subscribeShellInsets(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The measured bottom shell, for components that must position themselves in script rather than in CSS. */
export function useShellInsets(): ShellInsets {
  return useSyncExternalStore(subscribeShellInsets, getShellInsets, getShellInsets);
}

export function __resetShellInsetsForTests(): void {
  observer?.disconnect();
  observer = null;
  elements.nav = null;
  elements.player = null;
  snapshot = { navHeight: 0, playerHeight: 0, bottomInset: 0 };
  if (typeof document !== 'undefined') {
    const root = document.documentElement;
    root.style.removeProperty('--dp-shell-nav-height');
    root.style.removeProperty('--dp-shell-player-height');
    root.style.removeProperty('--dp-shell-bottom-inset');
    delete root.dataset.shellPlayer;
  }
}
