// Prompt 2.4 (UX-24-O1): React.lazy with a preload step.
//
// Once React has shown a Suspense fallback it keeps it on screen for about 300 ms, even when the code arrives a moment
// later. Settings Center pages are lazy, so every first visit showed "Loading…" for that long although their code was
// usually already loaded. A component made here renders directly when its code has been loaded (by `preload()` or an
// earlier visit) and falls back to React.lazy otherwise. The choice is fixed for each mount, so content never remounts
// when the code finishes loading.

import React, { lazy, useState } from 'react';

export type PreloadableComponent<P extends object> = React.FC<P> & { preload: () => Promise<void> };

export function lazyWithPreload<P extends object>(factory: () => Promise<{ default: React.ComponentType<P> }>): PreloadableComponent<P> {
  let loaded: React.ComponentType<P> | null = null;
  let pending: Promise<{ default: React.ComponentType<P> }> | null = null;
  const load = () => {
    pending ??= factory().then(
      module => { loaded = module.default; return module; },
      error => { pending = null; throw error; },
    );
    return pending;
  };
  const Lazy = lazy(load);
  const Preloadable = ((props: P) => {
    const [Loaded] = useState<React.ComponentType<P> | null>(() => loaded);
    return Loaded ? <Loaded {...props} /> : <Lazy {...props} />;
  }) as PreloadableComponent<P>;
  Preloadable.displayName = 'Preloadable';
  Preloadable.preload = () => load().then(() => undefined, () => undefined);
  return Preloadable;
}

type IdleWindow = Window & { requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number; cancelIdleCallback?: (id: number) => void };

/** Runs a preload when the main thread is idle (or after a short delay). Returns a cancel function for effects. */
export function runWhenIdle(callback: () => void, timeoutMs = 1500): () => void {
  if (typeof window === 'undefined') return () => undefined;
  const idle = window as IdleWindow;
  if (idle.requestIdleCallback) {
    const id = idle.requestIdleCallback(callback, { timeout: timeoutMs });
    return () => idle.cancelIdleCallback?.(id);
  }
  const timer = window.setTimeout(callback, 300);
  return () => window.clearTimeout(timer);
}
