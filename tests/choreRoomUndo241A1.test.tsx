// Prompt 2.4.1A1 (OWNER-FIX-09, D-A1-022): Undo after adding a chore removes the room the chore implicitly created.
//
// Adding a chore to a room that does not exist yet writes two records: the room and the chore. The "Chore created"
// notification bound its Undo to the newest entry only, so Undo removed the chore and left the new room behind (found
// by the interaction audit's save-and-undo workflow). Both writes now carry one operation identifier.
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from '../src/App';
import { __resetBackNavigationForTests } from '../src/core/backNavigation';
import { db, getOrInitSettings, saveDevicePrefs } from '../src/core/db';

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

function type(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  setter.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

const active = async (type: string) => (await db.records.where('type').equals(type).toArray()).filter(record => !record.deletedAt);

describe('Chores: Undo after adding a chore (D-A1-022)', () => {
  it('removes both the chore and the room it created', async () => {
    await saveDevicePrefs({ presentationMode: 'advanced', phoneModeRecommendationDismissed: true } as Parameters<typeof saveDevicePrefs>[0]);
    window.history.replaceState(null, '', '#view/chores');
    const container = document.body.appendChild(document.createElement('div'));
    const root = createRoot(container);
    mounted.push({ root, container });
    await act(async () => { root.render(<App />); });

    const form = () => document.querySelector<HTMLFormElement>('#dp-chore-add-form');
    if (!await until(() => Boolean(form()), 60)) {
      const opener = Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find(button => /^new chore$/i.test((button.getAttribute('aria-label') || button.textContent || '').trim()));
      expect(opener).toBeTruthy();
      await act(async () => { opener!.click(); });
    }
    expect(await until(() => Boolean(form()))).toBe(true);
    expect(await active('room')).toHaveLength(0);

    const name = form()!.querySelector<HTMLInputElement>('input[aria-label="Chore name"], input[placeholder="e.g. Wash bedsheets"]')
      ?? Array.from(form()!.querySelectorAll<HTMLInputElement>('input')).find(input => input.labels?.[0]?.textContent?.includes('Chore name'));
    expect(name).toBeTruthy();
    await act(async () => { type(name!, 'Descale the kettle'); });
    const submit = document.querySelector<HTMLButtonElement>('#dp-chore-add-form button[type="submit"], button[type="submit"][form="dp-chore-add-form"]');
    expect(submit).toBeTruthy();
    await act(async () => { submit!.click(); });

    expect(await until(() => Array.from(document.querySelectorAll('.dp-toast')).some(toast => toast.textContent!.includes('Chore created')))).toBe(true);
    expect(await active('chore')).toHaveLength(1);
    expect(await active('room')).toHaveLength(1);

    const undo = () => document.querySelector<HTMLButtonElement>('.dp-toast button[aria-label^="Undo"]');
    expect(await until(() => Boolean(undo()))).toBe(true);
    await act(async () => { undo()!.click(); });
    expect(await until(() => Array.from(document.querySelectorAll('.dp-toast')).some(toast => /Undone/.test(toast.textContent!)))).toBe(true);

    expect(await active('chore')).toHaveLength(0);
    expect(await active('room')).toHaveLength(0);
  });
});
