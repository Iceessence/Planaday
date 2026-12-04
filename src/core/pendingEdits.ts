// Registry of open text editors with unsaved or in-flight edits (Prompt 1.10C). Software updates use it to save open
// work before Planaday restarts and to warn when edits are still pending. Leaf module: no app imports.

type Flusher = () => Promise<void>;
type DirtyProbe = () => boolean;

const editors = new Map<symbol, { flush: Flusher; dirty: DirtyProbe }>();

export function registerPendingEditor(flush: Flusher, dirty: DirtyProbe): () => void {
  const key = Symbol('editor');
  editors.set(key, { flush, dirty });
  return () => { editors.delete(key); };
}

export function hasPendingEdits(): boolean {
  for (const editor of editors.values()) {
    try { if (editor.dirty()) return true; } catch { /* ignore */ }
  }
  return false;
}

/** Saves every open editor, waiting at most `timeoutMs`. */
export async function flushPendingEdits(timeoutMs = 3000): Promise<void> {
  const work = Promise.allSettled([...editors.values()].map((editor) => editor.flush()));
  await Promise.race([work, new Promise((resolve) => setTimeout(resolve, timeoutMs))]);
}
