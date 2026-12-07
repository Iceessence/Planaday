# In-app notifications

Prompt 2.4.1A1 (OWNER-FIX-03), Planaday 5.1.8. This file records how in-app notifications (toasts) work and how their Undo is kept exact. It is the authority for `src/core/toastManager.ts`, `ToastStack` and `pushToast`.

## One manager

Every in-app toast goes through one manager, `ToastManager` in `src/core/toastManager.ts`. `pushToast` (from `useApp()`) is its only entry point, and the module has 762 calls. `ToastStack` only draws what the manager decides to show. There is no other toast, snackbar or banner provider.

Native Android alarm, timer, stopwatch, playback and other operating-system notifications never pass through this manager, so it cannot suppress them. In-app reminder fallbacks (the in-app copy of a reminder, and automation alerts) use priority `alert`, which routine messages cannot displace.

## Presentation policy

| Presentation | At most shown | Of which routine or undo |
| --- | --- | --- |
| Phone, or the mobile shell at 860 px or narrower | 2 | 1 |
| Other presentations | 2 | 2 |

The manager orders notifications by priority: `routine` < `action` (has Undo) < `alert` (reminders) < `critical` (errors).

- **Same notification again.** A notification with the same key replaces the one shown or waiting, instead of adding another. By default the key is its tone and text, and callers may name a key (for example `music.rating:<track>`). The repeat count is kept internally.
- **Groups.** Notifications of one group and tone merge into a summary, for example "5 tasks completed". A failure never merges with successes, because tone is part of the group.
- **Replacement.** A newer routine or undo notification replaces an older one of equal or lower priority. A routine message waits until an undo notification has been readable for 1.5 s (`TOAST_MIN_VISIBLE_MS`), then replaces it. Alerts and errors replace only lower priorities, so two reminders or two errors are both seen.
- **Bounded queue.** At most 4 notifications wait (`TOAST_QUEUE_MAX`). A routine one expires after waiting 4 s, an alert or error after 10 s.
- **Durations.** Routine 4 s, undo 7 s, alert 8 s, error 9 s. Expiry pauses while a notification is pointed at or focused (WCAG 2.2.1). Overdue notifications are cleared when the app returns from the background (`visibilitychange`).
- **Memory.** Memory is bounded: at most 2 shown, 4 waiting, 40 remembered undo entries and 20 entries per batch.

## Placement

The notification region itself takes no taps; only the notifications do (`pointer-events`). Each placement below is verified at 412 × 915 and 1280 × 800.

| Situation | Placement |
| --- | --- |
| Desktop | Bottom right, 20 px from the edges |
| Phone | Above the measured bottom navigation and mini player (`--dp-shell-bottom-inset`) |
| Phone, round floating button | Beside the button |
| Phone, labelled floating button | Above the button |
| On-screen keyboard open | 8 px above the keyboard (`--dp-keyboard-inset`) |
| Modal sheet or dialog open on a phone | At the top, so the sheet's own actions stay uncovered |

There is no animation, so reduced motion is respected.

## Exact undo

Undo must undo the action the notification reports, and nothing else.

1. **Operation identifiers.** Each write can carry an operation identifier (`SaveOptions.operationId`, `batchApplyChanges({ operationId })`), which is stored on its undo entry (`UndoEntry.operationId`). Follow-up writes of one action carry the same identifier. For example, an automation that a task completion triggers receives it through `AutomationTriggerContext.operationId`.
2. **Undo stack events.** The repository announces each new undo entry before the write returns, and the new top after every undo or redo (`subscribeUndoStack`). The manager binds a notification's Undo to its operation's entries. A call site without an operation identifier gets the newest *unclaimed* entry committed at most 5 s before the notification. A notification whose action wrote nothing gets no Undo. Before 5.1.8, such a notification's Undo reverted whatever change was newest.
3. **Visibility of Undo.** Undo shows only while the notification's own entries are on top of the undo stack. A later change, a global undo or a redo hides it.
4. **`performUndoEntries(entryIds)`.** This runs in one transaction. It refuses, and changes nothing, unless all of these hold:
   - the entries are exactly the newest on the stack;
   - every record still holds the value the batch left, with no later edit on this device, in another tab or from sync;
   - every record is still accessible and writable.

   When it proceeds, each record returns to its value before the batch's first change, and records the batch created move to Trash. Each record gets one outbox upsert, so offline changes synchronize as usual. The batch becomes one redo entry. A second press while the first runs does nothing, and a second call is refused.
5. **When undo is refused.** The notification loses its Undo and the manager explains why ("newer changes were made since", "these items changed since", "an item is now read-only").

### Completion wording

`src/core/completionFeedback.ts` gives every completion one wording and one binding:

- "Task completed" or "Task marked not done";
- chores keep their detail ("Completed chore … Next due …");
- completions in quick succession become "N tasks completed" or "N chores completed", with an Undo that reverts exactly those N.

A batch holds at most 20 completions, the size of the undo stack. The 21st starts a new notification, so the visible Undo always covers what its text says.

These sites use the shared wording: Tasks, Today (phone and desktop), Home, Record Inspector and Chores.

## Duplicate-write investigation

The reported stack of identical "Updated …" toasts was not caused by duplicate writes.

- One tap writes one undo entry. `toggleTaskCompletion` is guarded per task (`completingIdsRef`), and the Phone row's check calls it once. `tests/toastIntegration241A1.test.tsx` verifies this: 5 taps give 5 entries with 5 distinct operation identifiers.
- StrictMode double-invokes effects in development only, never event handlers.
- Sync pulls write without notifications.

The stacking came from the old provider. It kept 4 toasts, did not deduplicate identical text, and showed Undo only on the newest. That Undo called the global undo.

## Coverage audit

All 762 `pushToast` calls go through the manager, so deduplication, limits and expiry apply everywhere. Specific handling:

| Source | Handling |
| --- | --- |
| Task, chore and event completion (Tasks, Today, Home, Inspector, Chores) | Group with exact batch undo |
| Music rating (Now Playing) | One notification per track (`music.rating:<id>`), updated as the rating changes |
| In-app reminders, automation alerts | `alert` priority, never displaced by routine messages |
| Errors (`tone: 'danger'`) | `critical` priority, never merged with successes |
| Habits, shopping, calendar edits, settings, playlists, files, notes, deletion, batch actions, sync status, Home Assistant | Identical repeats update one notification; distinct messages replace each other within the limit; undo binds by operation or fresh entry |

## Verification

- `tests/toastManager241A1.test.ts` (21 tests):
  - stress counts of 1, 5, 20 and 100 events, plus 100 rapid completions;
  - repeated updates of one record; independent records;
  - errors mixed with successes;
  - rapid completion then undo; grouped undo;
  - duplicate-undo prevention; refused undo;
  - automation follow-up entries; the claim window;
  - queue wait and expiry; alerts; dismissal; pause and resume;
  - backgrounding; dispose.
- `tests/scopedUndo241A1.test.ts` (9 tests) runs against IndexedDB and covers:
  - operation identifiers and announcement order;
  - an exact five-completion batch with outbox and redo;
  - refusal for a newer change, a sync change or read-only access;
  - collapse of repeated updates; created records; concurrent undo;
  - an aborted nested write.
- `tests/toastIntegration241A1.test.tsx` covers Phone Tasks end to end. Five taps give one "5 tasks completed" notification with a scoped Undo that restores exactly those five, and the earlier unrelated change stays undoable.
- **Mutation check.** Disabling grouping fails 6 tests, and hiding Undo fails 3.
- **Browser check (dev server, synthetic tasks).** At 412 × 915 Phone, the browser showed one "5 tasks completed — Undo" toast above the "New task" button with the mini player visible, and Undo restored all five. The keyboard and dialog placements were measured exactly, and the desktop placement was checked at 1280 × 800. At 200% text the toast stays inside the viewport above the button, with no overflow and a 51 px tall Undo.
