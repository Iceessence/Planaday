// Prompt 2.1 (NAV-02): one dispatcher for Back, used by Android system Back (predictive Back included), the mouse back
// button and Alt+Left. Each press is consumed once, by the first of:
//
//   1. the on-screen keyboard (an edited field loses focus; Android's own keyboard closes before Back reaches the app)
//   2. the topmost open layer: a dialog, sheet, menu or popover, in the order they opened. A layer may supply its own
//      Back step (Now Playing returns from Queue/Lyrics/Details/Statistics to the player first); a layer marked
//      data-back="protect" (a ringing alarm) is never dismissed by Back.
//   3. registered handlers by priority: unsaved-change protection, then an open editor, then a nested detail, then the
//      presentation shell (the Game Menu returns from a module to its menu)
//   4. the module history (the previous module, date, period and scroll position)
//   5. otherwise nothing: Android performs its normal root behavior.
//
// Android must know before a gesture starts whether the app will handle it, so the dispatcher keeps the native Back
// callback enabled only while one of 1–4 applies. With the callback disabled, the system shows its predictive
// back-to-home animation.

import { useEffect, useRef } from 'react';

// 'shell' (Prompt 2.4) is a presentation's own last step before the module history, such as the Game Menu returning
// from a module to its menu; every module step runs first.
export type BackPriority = 'unsaved' | 'editor' | 'detail' | 'shell';
const PRIORITY: Record<BackPriority, number> = { unsaved: 300, editor: 200, detail: 100, shell: 50 };

type BackStep = () => boolean | void;

interface Handler { id: number; priority: number; handle: BackStep }
interface VirtualLayer { id: number; openedAt: number; handle: BackStep; protect: boolean }

interface NavigationPlugin {
  setBackHandling(options: { enabled: boolean }): Promise<{ enabled: boolean }>;
  performSystemBack(): Promise<void>;
  addListener(event: 'backPressed', listener: () => void): Promise<{ remove: () => Promise<void> }> | { remove: () => Promise<void> };
}

let nextId = 1;
let openCounter = 0;
const handlers = new Map<number, Handler>();
const virtualLayers = new Map<number, VirtualLayer>();
const domLayerOrder = new Map<Element, number>();
const layerSteps = new WeakMap<Element, BackStep>();
let historyDepth = 0;
let historyBack: (() => void) | null = null;
let observer: MutationObserver | null = null;
let rootObserver: MutationObserver | null = null;
let installed = false;
let removeInstalledListeners: (() => void) | null = null;
let nativeEnabled: boolean | null = null;
let syncScheduled = false;
const listeners = new Set<() => void>();

/** The Android Back bridge, present only in the native app (registered by MainActivity). */
function plugin(): NavigationPlugin | null {
  if (typeof window === 'undefined') return null;
  const cap = (window as unknown as {
    Capacitor?: { isNativePlatform?: () => boolean; Plugins?: { PlanadayNavigation?: NavigationPlugin } };
  }).Capacitor;
  return cap?.isNativePlatform?.() ? cap.Plugins?.PlanadayNavigation ?? null : null;
}

function isEditable(element: Element | null): element is HTMLElement {
  if (!element || !(element instanceof HTMLElement)) return false;
  if (element.isContentEditable) return true;
  if (element.tagName === 'TEXTAREA') return true;
  if (element.tagName !== 'INPUT') return false;
  const type = (element as HTMLInputElement).type;
  return !['button', 'checkbox', 'radio', 'range', 'submit', 'reset', 'color', 'file', 'image'].includes(type);
}

function keyboardOpen(): boolean {
  if (typeof document === 'undefined') return false;
  const { dataset } = document.documentElement;
  return (dataset.keyboardOpen === 'true' || dataset.keyboardInset === 'true') && isEditable(document.activeElement);
}

function openDomLayers(): Element[] {
  if (typeof document === 'undefined') return [];
  const found: Element[] = [...document.querySelectorAll('dialog[open]')];
  try {
    // Prompt 2.2: notifications (the toast stack) sit in the top layer but are not something Back closes, so a toast
    // shown after saving never swallows the next Back press. They are marked data-back="ignore".
    found.push(...document.querySelectorAll('[popover]:popover-open:not([data-back="ignore"])'));
  } catch {
    // Older engines without :popover-open have no popovers to close.
  }
  return found;
}

/** Records open layers in the order they opened, so Back closes the one on top. */
function refreshLayers(): void {
  const open = new Set(openDomLayers());
  for (const element of [...domLayerOrder.keys()]) if (!open.has(element)) domLayerOrder.delete(element);
  for (const element of open) if (!domLayerOrder.has(element)) domLayerOrder.set(element, ++openCounter);
  scheduleNativeSync();
}

type TopLayer = { kind: 'dom'; element: Element } | { kind: 'virtual'; layer: VirtualLayer };

function topLayer(): TopLayer | null {
  refreshLayers();
  let best: TopLayer | null = null;
  let bestAt = -1;
  for (const [element, at] of domLayerOrder) if (at > bestAt) { best = { kind: 'dom', element }; bestAt = at; }
  for (const layer of virtualLayers.values()) if (layer.openedAt > bestAt) { best = { kind: 'virtual', layer }; bestAt = layer.openedAt; }
  return best;
}

function closeDomLayer(element: Element): void {
  if (element.getAttribute('data-back') === 'protect') return;
  const step = layerSteps.get(element);
  if (step && step() !== false) return;
  if (element instanceof HTMLDialogElement || element.tagName === 'DIALOG') {
    // The dialog's own cancel handling runs, including its dismissibility and unsaved-change rules.
    const cancel = new Event('cancel', { cancelable: true });
    element.dispatchEvent(cancel);
    if (!cancel.defaultPrevented && (element as HTMLDialogElement).open) (element as HTMLDialogElement).close();
    return;
  }
  (element as HTMLElement & { hidePopover?: () => void }).hidePopover?.();
}

/** Whether a Back press now has something in Planaday to go back from. */
export function canGoBack(): boolean {
  refreshLayersQuietly();
  return keyboardOpen() || domLayerOrder.size > 0 || virtualLayers.size > 0 || handlers.size > 0 || historyDepth > 0;
}

function refreshLayersQuietly(): void {
  const open = new Set(openDomLayers());
  for (const element of [...domLayerOrder.keys()]) if (!open.has(element)) domLayerOrder.delete(element);
  for (const element of open) if (!domLayerOrder.has(element)) domLayerOrder.set(element, ++openCounter);
}

/**
 * Performs one Back step. Returns false when Planaday had nothing to go back from, so the platform should do its
 * normal root behavior.
 */
export function handleBack(): boolean {
  if (keyboardOpen()) {
    (document.activeElement as HTMLElement).blur();
    document.documentElement.dataset.keyboardOpen = 'false';
    notify();
    return true;
  }
  const top = topLayer();
  if (top?.kind === 'dom') {
    closeDomLayer(top.element);
    notify();
    return true;
  }
  if (top?.kind === 'virtual') {
    if (!top.layer.protect) top.layer.handle();
    notify();
    return true;
  }
  const ordered = [...handlers.values()].sort((a, b) => b.priority - a.priority || b.id - a.id);
  for (const handler of ordered) {
    if (handler.handle() !== false) {
      notify();
      return true;
    }
  }
  if (historyDepth > 0 && historyBack) {
    historyBack();
    notify();
    return true;
  }
  return false;
}

function notify(): void {
  scheduleNativeSync();
  for (const listener of listeners) listener();
}

function scheduleNativeSync(): void {
  if (syncScheduled || !installed) return;
  syncScheduled = true;
  queueMicrotask(() => {
    syncScheduled = false;
    const native = plugin();
    if (!native) return;
    const enabled = canGoBack();
    if (enabled === nativeEnabled) return;
    nativeEnabled = enabled;
    void native.setBackHandling({ enabled }).catch(() => { nativeEnabled = null; });
  });
}

/** Registers an in-page Back step (unsaved changes, an editor, a nested detail). Returns its removal. */
export function registerBackHandler(priority: BackPriority, handle: BackStep): () => void {
  const id = nextId++;
  handlers.set(id, { id, priority: PRIORITY[priority], handle });
  notify();
  return () => {
    handlers.delete(id);
    notify();
  };
}

/** A layer that is not a <dialog> or popover, such as a drawer menu. It is topmost from the moment it opens. */
export function registerBackLayer(handle: BackStep, options: { protect?: boolean } = {}): () => void {
  const id = nextId++;
  // Dialogs already open are older than this layer, even if the observer has not reported them yet.
  refreshLayersQuietly();
  virtualLayers.set(id, { id, openedAt: ++openCounter, handle, protect: Boolean(options.protect) });
  notify();
  return () => {
    virtualLayers.delete(id);
    notify();
  };
}

/**
 * Supplies the Back step for a dialog element before it is cancelled. Return false to let the dialog close normally.
 * Now Playing uses it to return from a nested destination to the player.
 */
export function setLayerBackStep(element: Element, step: BackStep | null): void {
  if (step) layerSteps.set(element, step);
  else layerSteps.delete(element);
}

/** The module history: how many steps it holds and how to take one. */
export function setBackHistory(depth: number, back: (() => void) | null): void {
  historyDepth = Math.max(0, depth);
  historyBack = back;
  notify();
}

export function subscribeBackNavigation(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Installs the listeners once: dialog tracking, the Android Back callback, the mouse back button and Alt+Left. */
export function installBackNavigation(): void {
  if (installed || typeof document === 'undefined') return;
  installed = true;
  observer = typeof MutationObserver === 'undefined' ? null : new MutationObserver(refreshLayers);
  observer?.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['open', 'popover'] });
  rootObserver = typeof MutationObserver === 'undefined' ? null : new MutationObserver(scheduleNativeSync);
  rootObserver?.observe(document.documentElement, { attributes: true, attributeFilter: ['data-keyboard-open', 'data-keyboard-inset'] });
  const onMouseUp = (event: MouseEvent) => {
    if (event.button !== 3) return;
    if (handleBack()) event.preventDefault();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (!event.altKey || event.key !== 'ArrowLeft' || isEditable(document.activeElement)) return;
    if (handleBack()) event.preventDefault();
  };
  document.addEventListener('toggle', refreshLayers, true);
  document.addEventListener('focusin', scheduleNativeSync);
  document.addEventListener('focusout', scheduleNativeSync);
  window.addEventListener('mouseup', onMouseUp);
  window.addEventListener('keydown', onKeyDown);
  let removeNative: (() => void) | null = null;
  const native = plugin();
  if (native) {
    void Promise.resolve(native.addListener('backPressed', () => {
      // A press can only arrive while the callback is enabled; if the state changed in between, hand it back to the
      // system so Back is never swallowed.
      if (!handleBack()) {
        nativeEnabled = false;
        void native.setBackHandling({ enabled: false }).then(() => native.performSystemBack()).catch(() => undefined);
      }
    })).then((handle) => { removeNative = () => void handle.remove(); }).catch(() => undefined);
  }
  removeInstalledListeners = () => {
    document.removeEventListener('toggle', refreshLayers, true);
    document.removeEventListener('focusin', scheduleNativeSync);
    document.removeEventListener('focusout', scheduleNativeSync);
    window.removeEventListener('mouseup', onMouseUp);
    window.removeEventListener('keydown', onKeyDown);
    removeNative?.();
  };
  scheduleNativeSync();
}

/** React: registers an in-page Back step while `active` is true. */
export function useBackHandler(active: boolean, priority: BackPriority, handle: BackStep): void {
  const ref = useRef(handle);
  ref.current = handle;
  useEffect(() => {
    if (!active) return;
    return registerBackHandler(priority, () => ref.current());
  }, [active, priority]);
}

/** React: registers a non-dialog layer (a menu or drawer) while it is open. */
export function useBackLayer(open: boolean, close: () => void, options: { protect?: boolean } = {}): void {
  const ref = useRef(close);
  ref.current = close;
  useEffect(() => {
    if (!open) return;
    return registerBackLayer(() => ref.current(), options);
    // options.protect is read once per opening.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
}

export function __resetBackNavigationForTests(): void {
  handlers.clear();
  virtualLayers.clear();
  domLayerOrder.clear();
  historyDepth = 0;
  historyBack = null;
  observer?.disconnect();
  observer = null;
  rootObserver?.disconnect();
  rootObserver = null;
  removeInstalledListeners?.();
  removeInstalledListeners = null;
  installed = false;
  nativeEnabled = null;
  syncScheduled = false;
  listeners.clear();
}
