import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { QuickCaptureDialog } from '../src/components/Common/QuickCaptureDialog';
import { AppProvider, useApp } from '../src/core/AppContext';
import { db, updateSettings } from '../src/core/db';
import { createRecord } from '../src/core/repository';
import { stopSyncDaemon } from '../src/core/sync';
import type { TaskPayload } from '../src/core/types';
import { TasksView } from '../src/modules/plan/TasksView';

function PlannerUnderTest() {
  const { ready, logicalToday, setQuickCaptureOpen } = useApp();
  if (!ready) return null;
  return (
    <>
      <button type="button" onClick={() => setQuickCaptureOpen(true)}>Open capture</button>
      <time data-test-today={logicalToday} />
      <QuickCaptureDialog />
      <TasksView />
    </>
  );
}

it('captures an undated task to the Inbox and plans it for today without changing its deadline', async () => {
  await Promise.all(db.tables.map(table => table.clear()));
  await updateSettings({ operatingMode: 'offline-computer' });
  await createRecord<TaskPayload>('task', 'Draft proposal', { subtasks: [] }, { dueDate: '2030-04-03' });
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  const button = (label: string) => Array.from(document.querySelectorAll('button'))
    .find(element => element.textContent?.trim() === label);
  const waitFor = async (check: () => unknown) => act(async () => {
    await vi.waitFor(() => expect(check()).toBeTruthy());
  });
  const dialog = HTMLDialogElement.prototype;
  const { showModal, close } = dialog;
  dialog.showModal = function () { this.open = true; };
  dialog.close = function () { this.open = false; };

  try {
    await act(async () => root.render(<AppProvider><PlannerUnderTest /></AppProvider>));
    await waitFor(() => button('Open capture'));
    await act(async () => button('Open capture')!.click());
    const input = document.querySelector<HTMLInputElement>('[aria-label="Quick capture text"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 't: Book the venue');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(document.querySelector('select option[value="inbox"]')?.textContent).toBe('Tasks Inbox');
    await act(async () => {
      button('Save Capture')!.click();
      await vi.waitFor(async () => {
        const captured = await db.records.filter(record => record.title === 'Book the venue').first();
        expect(captured?.doDate).toBeNull();
      });
    });
    await waitFor(() => button('Inbox (2)'));
    await act(async () => button('Inbox (2)')!.click());
    const today = container.querySelector('time')!.getAttribute('data-test-today');
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[aria-label="Plan Draft proposal for today"]')!.click();
      await vi.waitFor(async () => {
        const planned = await db.records.filter(record => record.title === 'Draft proposal').first();
        expect(planned?.doDate).toBe(today);
        expect(planned?.dueDate).toBe('2030-04-03');
      });
    });
    await waitFor(() => button('Inbox (1)'));
  } finally {
    await act(async () => root.unmount());
    container.remove();
    Object.assign(dialog, { showModal, close });
    stopSyncDaemon();
  }
});
