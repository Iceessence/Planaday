// Prompt 2.4 (UX-24-L5): "Try this layout". A preview lives in memory only: it is never written to storage, it ends
// when the user exits it or the app restarts, and it never runs an action, schedules a notification or writes a record.

import { useSyncExternalStore } from 'react';
import type { LayoutPreview } from './layoutPrefs';

let current: LayoutPreview | null = null;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

export function getLayoutPreview(): LayoutPreview | null {
  return current;
}

export function startLayoutPreview(preview: Omit<LayoutPreview, 'startedAt'>): void {
  current = { ...preview, startedAt: new Date().toISOString() };
  emit();
}

export function exitLayoutPreview(): void {
  if (!current) return;
  current = null;
  emit();
}

export function subscribeLayoutPreview(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useLayoutPreview(): LayoutPreview | null {
  return useSyncExternalStore(subscribeLayoutPreview, getLayoutPreview, getLayoutPreview);
}
