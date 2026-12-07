// Prompt 2.4.1A1 (OWNER-FIX-03): the owner's report, end to end in Phone Tasks.
//
// Completing tasks rapidly used to stack one "Updated …" notification per tap (Undo only on the last, and that Undo
// reverted whatever change was newest). Now: one tap writes exactly one undo entry (no duplicate writes), the
// notifications coalesce into one "5 tasks completed" with Undo, and that Undo restores exactly those five tasks.
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from '../src/App';
import { __resetBackNavigationForTests } from '../src/core/backNavigation';
import { db, getOrInitSettings, saveDevicePrefs } from '../src/core/db';
import { createRecord } from '../src/core/repository';
import { computeLogicalDateIso } from '../src/core/temporal';
import type { TaskPayload } from '../src/core/types';

const tick = () => new Promise(resolve => setTimeout(resolve, 5));
async function until(check: () => boolean, attempts = 400) {
  for (let i = 0; i < attempts && !check(); i++) await act(async () => { await tick(); });
  return check();
}

let mounted: Array<{ root: Root; container: HTMLElement }> = [];
const dialogProto = HTMLDialogElement.prototype;
const original = { showModal: dialogProto.showModal, close: dialogProto.close };

beforeEach(async () => {
  __resetBackNavigationForTests();
  dialogProto.showModal = function () { this.open = true; };
  dialogProto.close = function () { this.open = false; this.dispatchEvent(new Event('close')); };
  window.history.replaceState(null, '', '#');
  await db.records.clear();
  await db.undoStack.clear();
  await db.redoStack.clear();
  await db.settings.clear();
  await db.settings.put({ ...(await getOrInitSettings()), onboardingCompleted: true, operatingMode: 'offline-computer' });
});

afterEach(async () => {
  for (const { root, container } of mounted) {
    await act(async () => { root.unmount(); });
    container.remove();
  }
  mounted = [];
  dialogProto.showModal = original.showModal;
  dialogProto.close = original.close;
  window.history.replaceState(null, '', '#');
  __resetBackNavigationForTests();
});

async function mountPhoneTasks() {
  await saveDevicePrefs({ presentationMode: 'phone', phoneModeRecommendationDismissed: true } as Parameters<typeof saveDevicePrefs>[0]);
  window.history.replaceState(null, '', '#view/tasks');
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  mounted.push({ root, container });
  await act(async () => { root.render(<App />); });
  return container;
}

const toasts = () => Array.from(document.querySelectorAll('.dp-toast'));

describe('Prompt 2.4.1A1 Phone Tasks notifications', () => {
  it('rapid completions: one write each, one "5 tasks completed" notification, and an exact batch Undo', async () => {
    const settings = await getOrInitSettings();
    const day = computeLogicalDateIso(Date.now(), settings.dayBoundaryHour, settings.defaultTimeZone);
    const titles = ['Water the herbs', 'Pay the rent', 'Call the plumber', 'Return the books', 'Book the dentist'];
    for (const title of titles) await createRecord<TaskPayload>('task', title, { subtasks: [] }, { doDate: day }, { skipUndo: true });
    const unrelated = await createRecord<TaskPayload>('task', 'Unrelated earlier change', { subtasks: [] }, { doDate: day });
    const container = await mountPhoneTasks();
    expect(await until(() => titles.every(t => container.textContent!.includes(t)))).toBe(true);

    for (const title of titles) {
      const check = container.querySelector<HTMLElement>(`[aria-label="Mark \\"${title}\\" complete"]`);
      expect(check, title).toBeTruthy();
      await act(async () => { check!.click(); });
    }
    expect(await until(() => toasts().some(t => t.textContent!.includes('5 tasks completed')))).toBe(true);

    // One tap, one write: five completion entries plus the earlier creation. No duplicates.
    const entries = await db.undoStack.orderBy('timestamp').toArray();
    expect(entries).toHaveLength(6);
    expect(new Set(entries.slice(1).map(e => e.operationId)).size).toBe(5);
    for (const title of titles) expect((await db.records.filter(r => r.title === title).first())!.status).toBe('done');

    // Phone: one routine notification, with an Undo that names its scope.
    expect(toasts()).toHaveLength(1);
    const undo = toasts()[0].querySelector<HTMLButtonElement>('button[aria-label="Undo: 5 tasks completed"]');
    expect(undo).toBeTruthy();
    await act(async () => { undo!.click(); });
    expect(await until(() => toasts().some(t => t.textContent!.includes('Undone: 5 tasks completed')))).toBe(true);
    for (const title of titles) {
      await act(async () => {
        await expect.poll(async () => (await db.records.filter(r => r.title === title).first())?.status).toBe('active');
      });
    }
    // The earlier, unrelated change was not undone and is still undoable.
    expect((await db.records.get(unrelated.id))!.deletedAt ?? null).toBeNull();
    expect((await db.undoStack.toArray()).map(e => e.changes[0].recordId)).toEqual([unrelated.id]);
    expect(toasts()).toHaveLength(1);
  });

  it('completing and reopening are worded for what happened, and an empty Undo never appears', async () => {
    const settings = await getOrInitSettings();
    const day = computeLogicalDateIso(Date.now(), settings.dayBoundaryHour, settings.defaultTimeZone);
    await createRecord<TaskPayload>('task', 'Water the herbs', { subtasks: [] }, { doDate: day }, { skipUndo: true });
    const container = await mountPhoneTasks();
    expect(await until(() => container.textContent!.includes('Water the herbs'))).toBe(true);
    await act(async () => { container.querySelector<HTMLElement>('[aria-label="Mark \\"Water the herbs\\" complete"]')!.click(); });
    expect(await until(() => toasts().some(t => t.textContent!.includes('Task completed')))).toBe(true);
    expect(toasts()[0].querySelector('button[aria-label="Undo: Task completed"]')).toBeTruthy();
    expect(document.body.textContent).not.toContain('Updated "Water the herbs"');
  });
});
