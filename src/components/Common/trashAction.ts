import { createId } from '../../core/db';
import { softDeleteRecord } from '../../core/repository';
import type { ToastOptions } from '../../core/toastManager';

/** Direct single-item Trash controls share error feedback and an Undo bound to this write. */
export async function trashWithFeedback(id: string, report: (message: string, options: ToastOptions) => void) {
  const operationId = createId('trash');
  try {
    const { trashed } = await softDeleteRecord(id, {}, operationId);
    if (!trashed) {
      report('This item is unavailable or read-only.', { tone: 'warn' });
      return;
    }
    report(`Moved "${trashed.title}" to Trash`, { canUndo: true, operationId });
  } catch {
    report('Could not move the item to Trash. Review it and try again.', { tone: 'warn' });
  }
}
