// Prompt 2.4.1A1 (OWNER-FIX-03): one wording and one undo binding for completing things, wherever it happens.
//
// Each completion gets its own operation identifier. The writes (and any automation the completion triggers) carry it,
// so the notification's Undo reverts exactly that completion. Completions in quick succession merge into one
// notification ("5 tasks completed — Undo") whose Undo reverts exactly those five, in one transaction.

import { createId } from './db';
import type { ToastOptions } from './toastManager';

export type CompletionKind = 'task' | 'chore' | 'event' | 'habit' | 'item';

const NOUNS: Record<CompletionKind, [one: string, many: string]> = {
  task: ['Task', 'tasks'],
  chore: ['Chore', 'chores'],
  event: ['Event', 'events'],
  habit: ['Habit', 'habits'],
  item: ['Item', 'items'],
};

/** A new identifier for one user action; pass it to the action's writes (SaveOptions.operationId). */
export function newOperationId(): string {
  return createId('op');
}

export function completionKindOf(type: string | undefined): CompletionKind {
  return type === 'chore' || type === 'event' || type === 'habit' ? type : type === 'grocery_item' ? 'item' : 'task';
}

/**
 * The notification for one completion (or reopening). `detail` replaces the single-item text (for example a chore's
 * next due date); the merged summary always counts.
 */
export function completionToast(
  kind: CompletionKind,
  completed: boolean,
  operationId: string,
  detail?: string,
): { message: string; options: ToastOptions } {
  const [one, many] = NOUNS[kind];
  const verb = completed ? 'completed' : 'marked not done';
  return {
    message: detail ?? `${one} ${verb}`,
    options: {
      canUndo: true,
      group: `${kind}.${completed ? 'complete' : 'reopen'}`,
      summary: count => `${count} ${many} ${verb}`,
      operationId,
    },
  };
}
