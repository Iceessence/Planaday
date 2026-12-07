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
  // The bottom player decides the scroll model (with it, <main> scrolls), so the top offsets follow every change here.
  if (topElements.top || topElements.content) refreshShellTopInsets();
  return snapshot;
}

function ensureWindowListeners(): void {
  if (windowListening || typeof window === 'undefined') return;
  windowListening = true;
  // Rotation, display scaling and safe-area changes resize the shell without resizing a registered element first.
  window.addEventListener('resize', refreshShellInsets);
  window.addEventListener('orientationchange', refreshShellInsets);
}

/** Records the element of a bottom shell part; true when it changed. Measures nothing. */
function attachShellPart(part: ShellPart, element: HTMLElement | null): boolean {
  const previous = elements[part];
  if (previous === element) return false;
  if (previous) observer?.unobserve(previous);
  elements[part] = element;
  if (element) {
    if (!observer && typeof ResizeObserver !== 'undefined') observer = new ResizeObserver(() => refreshShellInsets());
    observer?.observe(element);
    ensureWindowListeners();
  }
  return true;
}

/**
 * Registers (or with null, removes) the element that occupies a part of the bottom shell, and measures at once.
 * Components use the callback ref `ref={shellPartRef('nav')}`, which measures once after the commit instead.
 */
export function registerShellPart(part: ShellPart, element: HTMLElement | null): void {
  if (typeof document === 'undefined') return;
  if (attachShellPart(part, element)) refreshShellInsets();
}

// Prompt 2.4.1A1 (start-up): the callback refs of the shell parts run one after another in the same React commit (top
// bar, <main>, Time Suite bar, navigation, mini player). Measuring after each one forced a separate style and layout
// pass per element during the first render (about 1.5 ms of the 5.1.8 Phone start-up). The refs record the element at
// once and measure everything in one pass, in a microtask after the commit, which still runs before the frame is
// painted. Nothing in script reads these values during the commit: only the stylesheets do.
let pendingBottom = false;
let pendingTop = false;
let refreshQueued = false;

function queueShellRefresh(bottom: boolean): void {
  if (bottom) pendingBottom = true;
  else pendingTop = true;
  if (refreshQueued) return;
  refreshQueued = true;
  queueMicrotask(() => {
    refreshQueued = false;
    const bottomDue = pendingBottom;
    const topDue = pendingTop;
    pendingBottom = false;
    pendingTop = false;
    // refreshShellInsets measures the top as well whenever the top bar or <main> is registered.
    if (bottomDue) refreshShellInsets();
    if (topDue && !(bottomDue && (topElements.top || topElements.content))) refreshShellTopInsets();
  });
}

const refCache = new Map<ShellPart, (element: HTMLElement | null) => void>();

/** A stable callback ref for a shell part, so React does not detach and reattach it on every render. */
export function shellPartRef(part: ShellPart): (element: HTMLElement | null) => void {
  let ref = refCache.get(part);
  if (!ref) {
    ref = (element: HTMLElement | null) => {
      if (typeof document !== 'undefined' && attachShellPart(part, element)) queueShellRefresh(true);
    };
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

// Prompt 2.4.1A1 (OWNER-FIX-01, OWNER-FIX-10): the top of the shell, measured the same way.
//
// Planaday has two scroll models. With the bottom mini player (and in the Computer and Game Menu shells) the module
// content `<main>` is the scroll container and the shell above it stays put; otherwise the document scrolls and only
// the sticky top bar stays put. A module's own sticky header must stick just below whatever stays put, so every
// module-level sticky offset reads `--dp-sticky-top` instead of assuming one model:
//
//   --dp-shell-top-height  height of the top bar while it is pinned (sticky or fixed), 0 otherwise
//   --dp-sticky-top        where module sticky headers stick: 0 when <main> scrolls, the pinned top bar's height when
//                          the document scrolls
//
// (5.1.7 used `top: 0` in Phone Today, so with the document scrolling the header slid under the top bar, and with
// <main> scrolling a fixed 56 px offset in other headers left a strip of scrolled content showing above them.)

// Prompt 2.4.1A1 (OWNER-FIX-06): the Time Suite bar below the top bar is measured here too. It is in the normal flow
// (never pinned), so it adds nothing to --dp-sticky-top; when it has nothing to show it is removed, and
//   --dp-shell-timebar-height  its rendered height, 0 when it is not shown (html[data-shell-timebar] says which)
// falls to 0 in the same pass, so no module keeps space for it.
export type ShellTopPart = 'top' | 'content' | 'timebar';

export interface ShellTopInsets {
  topHeight: number;
  stickyTop: number;
  scroll: 'content' | 'document';
  timebarHeight: number;
}

const topElements: Record<ShellTopPart, HTMLElement | null> = { top: null, content: null, timebar: null };
let topSnapshot: ShellTopInsets = { topHeight: 0, stickyTop: 0, scroll: 'document', timebarHeight: 0 };
const topListeners = new Set<() => void>();

function contentScrolls(element: HTMLElement | null): boolean {
  if (!element || !element.isConnected) return false;
  // <main> itself, or a shell panel around it: with the bottom mini player the Computer shell scrolls .dp-cs-panel and
  // the Game Menu shell scrolls .dp-gm-module, so <main> does not scroll but the shell above it still stays put
  // (D-A1-020: the top bar's height was published as the sticky offset there, leaving a strip above every pinned
  // header).
  // A panel counts only while it actually overflows: in a phone-sized Game Menu the panel grows with its content and
  // the document scrolls instead. A panel that starts to overflow later resizes <main>, which measures again.
  if (/^(auto|scroll|overlay)$/.test(window.getComputedStyle(element).overflowY)) return true;
  for (let node = element.parentElement; node && node !== document.body && node !== document.documentElement; node = node.parentElement) {
    if (/^(auto|scroll|overlay)$/.test(window.getComputedStyle(node).overflowY) && node.scrollHeight > node.clientHeight + 1) return true;
  }
  return false;
}

function pinnedTopHeight(element: HTMLElement | null): number {
  if (!element || !element.isConnected) return 0;
  const style = window.getComputedStyle(element);
  if (style.display === 'none' || (style.position !== 'sticky' && style.position !== 'fixed')) return 0;
  return Math.max(0, Math.round(element.getBoundingClientRect().height * 10) / 10);
}

/** Measures the top bar and the scroll model again and publishes the result when it changed. */
export function refreshShellTopInsets(): ShellTopInsets {
  if (typeof document === 'undefined') return topSnapshot;
  const scroll: ShellTopInsets['scroll'] = contentScrolls(topElements.content) ? 'content' : 'document';
  // When <main> scrolls, the top bar sits above the scroll container, not over it.
  const topHeight = pinnedTopHeight(topElements.top);
  const timebarHeight = measure(topElements.timebar);
  const next: ShellTopInsets = { topHeight, stickyTop: scroll === 'content' ? 0 : topHeight, scroll, timebarHeight };
  const root = document.documentElement;
  const unwritten = !root.style.getPropertyValue('--dp-sticky-top');
  if (unwritten || next.topHeight !== topSnapshot.topHeight || next.stickyTop !== topSnapshot.stickyTop || next.scroll !== topSnapshot.scroll
    || next.timebarHeight !== topSnapshot.timebarHeight) {
    const changed = !unwritten || next.stickyTop !== topSnapshot.stickyTop || next.scroll !== topSnapshot.scroll
      || next.timebarHeight !== topSnapshot.timebarHeight;
    topSnapshot = next;
    root.style.setProperty('--dp-shell-top-height', `${next.topHeight}px`);
    root.style.setProperty('--dp-sticky-top', `${next.stickyTop}px`);
    root.style.setProperty('--dp-shell-timebar-height', `${next.timebarHeight}px`);
    root.dataset.shellScroll = next.scroll;
    root.dataset.shellTimebar = next.timebarHeight > 0 ? 'shown' : 'none';
    if (changed) for (const listener of topListeners) listener();
  }
  return topSnapshot;
}

let topObserver: ResizeObserver | null = null;

/** Records the element of a top shell part; true when it changed. Measures nothing. */
function attachShellTopPart(part: ShellTopPart, element: HTMLElement | null): boolean {
  const previous = topElements[part];
  if (previous === element) return false;
  if (previous) topObserver?.unobserve(previous);
  topElements[part] = element;
  if (element) {
    if (!topObserver && typeof ResizeObserver !== 'undefined') topObserver = new ResizeObserver(() => refreshShellTopInsets());
    topObserver?.observe(element);
    ensureWindowListeners();
  }
  return true;
}

/**
 * Registers (or with null, removes) the top bar, the module content element or the Time Suite bar, and measures at
 * once. Components use the callback ref `shellTopPartRef`, which measures once after the commit instead.
 */
export function registerShellTopPart(part: ShellTopPart, element: HTMLElement | null): void {
  if (typeof document === 'undefined') return;
  if (attachShellTopPart(part, element)) refreshShellTopInsets();
}

const topRefCache = new Map<ShellTopPart, (element: HTMLElement | null) => void>();

/** A stable callback ref for the top bar, the module content element or the Time Suite bar. */
export function shellTopPartRef(part: ShellTopPart): (element: HTMLElement | null) => void {
  let ref = topRefCache.get(part);
  if (!ref) {
    ref = (element: HTMLElement | null) => {
      if (typeof document !== 'undefined' && attachShellTopPart(part, element)) queueShellRefresh(false);
    };
    topRefCache.set(part, ref);
  }
  return ref;
}

export function getShellTopInsets(): ShellTopInsets {
  return topSnapshot;
}

export function subscribeShellTopInsets(listener: () => void): () => void {
  topListeners.add(listener);
  return () => topListeners.delete(listener);
}

/** The measured top of the shell and the current scroll model. */
export function useShellTopInsets(): ShellTopInsets {
  return useSyncExternalStore(subscribeShellTopInsets, getShellTopInsets, getShellTopInsets);
}

export function __resetShellInsetsForTests(): void {
  pendingBottom = false;
  pendingTop = false;
  observer?.disconnect();
  observer = null;
  topObserver?.disconnect();
  topObserver = null;
  topElements.top = null;
  topElements.content = null;
  topElements.timebar = null;
  topSnapshot = { topHeight: 0, stickyTop: 0, scroll: 'document', timebarHeight: 0 };
  if (typeof document !== 'undefined') {
    const root = document.documentElement;
    root.style.removeProperty('--dp-shell-top-height');
    root.style.removeProperty('--dp-sticky-top');
    root.style.removeProperty('--dp-shell-timebar-height');
    delete root.dataset.shellScroll;
    delete root.dataset.shellTimebar;
  }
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
