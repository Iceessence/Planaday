// Prompt 2.0 (KI-114-2): a module that throws while rendering is contained to its own view. Navigation, Settings,
// Backup and Export, Software Updates and the other modules stay usable, Retry is bounded and the diagnostics carry no
// record contents. The Tasks view is replaced by a failing stand-in for this file only.
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { db, getOrInitSettings } from '../src/core/db';
import { stopSyncDaemon } from '../src/core/sync';

vi.mock('../src/modules/plan/TasksView', () => ({
  TasksView: () => {
    throw new Error('Tasks failed while reading "Private task title"');
  },
}));

if (typeof HTMLDialogElement !== 'undefined') {
  HTMLDialogElement.prototype.showModal ??= function () { this.setAttribute('open', ''); };
  HTMLDialogElement.prototype.close ??= function () { this.removeAttribute('open'); this.dispatchEvent(new Event('close')); };
}

const tick = (ms = 50) => act(async () => { await new Promise(resolve => setTimeout(resolve, ms)); });
async function until(check: () => boolean, attempts = 80) {
  for (let i = 0; i < attempts && !check(); i++) await tick();
  return check();
}
const buttonByText = (root: ParentNode, text: string) =>
  Array.from(root.querySelectorAll('button')).find(button => button.textContent?.trim() === text) as HTMLButtonElement | undefined;
const navButton = (root: ParentNode, label: string) =>
  Array.from(root.querySelectorAll('.dp-sidebar .dp-nav-btn')).find(button => button.textContent?.includes(label)) as HTMLButtonElement | undefined;

describe('Prompt 2.0 KI-114-2: module error isolation in the full app', () => {
  let container: HTMLDivElement;

  beforeEach(async () => {
    await Promise.all(db.tables.map(table => table.clear()));
    const settings = await getOrInitSettings();
    await db.settings.put({ ...settings, onboardingCompleted: true, operatingMode: 'offline-computer' });
    container = document.body.appendChild(document.createElement('div'));
  });

  afterEach(() => {
    stopSyncDaemon();
    container.remove();
    vi.restoreAllMocks();
  });

  it('keeps navigation, Settings, Backup and Export, Software Updates and other modules available', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const root = createRoot(container);
    await act(async () => { root.render(<App />); });
    try {
      expect(await until(() => Boolean(navButton(container, 'Tasks')))).toBe(true);
      await act(async () => { navButton(container, 'Tasks')!.click(); });
      expect(await until(() => Boolean(container.querySelector('[data-testid="module-error"]')))).toBe(true);
      const card = container.querySelector('[data-testid="module-error"]')!;
      expect(card.textContent).toContain('Tasks could not be shown');
      expect(card.textContent).toContain('Your data was not changed or deleted');
      expect(container.querySelector('.dp-sidebar')).toBeTruthy();
      expect(container.querySelector('[data-testid="app-recovery"]')).toBeNull();
      expect(errors.mock.calls.some(call => String(call[0]).includes('View: tasks failed and was isolated'))).toBe(true);
      const details = card.querySelector('pre')!.textContent!;
      expect(details).toContain('Area: View: tasks');
      expect(details).not.toContain('Private task title');

      // Retry is bounded.
      for (let attempt = 0; attempt < 3; attempt++) {
        const retry = buttonByText(container.querySelector('[data-testid="module-error"]')!, 'Try again');
        expect(retry?.disabled).toBe(false);
        await act(async () => { retry!.click(); });
        await until(() => Boolean(container.querySelector('[data-testid="module-error"]')));
      }
      expect(buttonByText(container.querySelector('[data-testid="module-error"]')!, 'Try again (stopped after 3 attempts)')?.disabled).toBe(true);

      // Backup and Export from the failed view.
      await act(async () => { buttonByText(container.querySelector('[data-testid="module-error"]')!, 'Backup & Export')!.click(); });
      expect(await until(() => Boolean(container.textContent?.includes('Portable Export Center')))).toBe(true);
      expect(container.querySelector('[data-testid="module-error"]')).toBeNull();

      // Back to the failing module, then Software Updates and Storage Diagnostics.
      await act(async () => { navButton(container, 'Tasks')!.click(); });
      expect(await until(() => Boolean(container.querySelector('[data-testid="module-error"]')))).toBe(true);
      await act(async () => { buttonByText(container.querySelector('[data-testid="module-error"]')!, 'Software Updates')!.click(); });
      expect(await until(() => Boolean(container.querySelector('#software-updates-heading')))).toBe(true);
      await act(async () => { navButton(container, 'Tasks')!.click(); });
      expect(await until(() => Boolean(container.querySelector('[data-testid="module-error"]')))).toBe(true);
      await act(async () => { buttonByText(container.querySelector('[data-testid="module-error"]')!, 'Storage Diagnostics & repair')!.click(); });
      expect(await until(() => Boolean(container.querySelector('[data-testid="record-repair-panel"]')))).toBe(true);

      // Another module still opens from the sidebar.
      await act(async () => { navButton(container, 'Chores')!.click(); });
      expect(await until(() => !container.querySelector('[data-testid="module-error"]') && !container.querySelector('[data-testid="record-repair-panel"]'))).toBe(true);
      expect(container.querySelector('[data-testid="module-error"]')).toBeNull();
    } finally {
      await act(async () => root.unmount());
    }
  });
});
