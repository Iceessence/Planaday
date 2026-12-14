// Prompt 2.4.1A11 (audit finding A11Y-014): Kanban's List and Table views name the column select of every card.
// Rendered with a synthetic task; the select keeps moving the card between columns.
import React, { act } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { createRoot } from 'react-dom/client';
import { db, getOrInitSettings } from '../src/core/db';
import { createRecord } from '../src/core/repository';
import { AppProvider } from '../src/core/AppContext';
import { KanbanView } from '../src/modules/studio/KanbanView';

let unmount: (() => void) | undefined;
afterEach(() => {
  act(() => unmount?.()); unmount = undefined;
  document.body.replaceChildren();
});
const wait = async (test: () => unknown, label: string) => {
  for (let n = 0; n < 150; n++) {
    if (test()) return;
    await act(async () => { await new Promise(done => setTimeout(done, 20)); });
  }
  throw new Error('Timed out waiting for ' + label);
};
const button = (label: string) => Array.from(document.querySelectorAll('button')).find(b => b.textContent?.trim() === label);

describe('Kanban List and Table column selects (A11Y-014)', () => {
  it('names the column select after its card in List and Table, and the select still moves the card', async () => {
    const base = await getOrInitSettings();
    await db.settings.put({ ...base, onboardingCompleted: true });
    const task = await createRecord('task', 'Synthetic card for labels', {});
    const root = createRoot(document.body.appendChild(document.createElement('div')));
    unmount = () => root.unmount();
    await act(async () => root.render(<AppProvider><KanbanView /></AppProvider>));
    for (const view of ['List', 'Table']) {
      await wait(() => button(view), `the ${view} switch`);
      await act(async () => { button(view)!.click(); });
      await wait(() => document.querySelector('select[aria-label="Column for Synthetic card for labels"]'), `the ${view} select`);
      expect(document.querySelectorAll('select[aria-label="Column for Synthetic card for labels"]')).toHaveLength(1);
    }
    const select = document.querySelector<HTMLSelectElement>('select[aria-label="Column for Synthetic card for labels"]')!;
    await act(async () => {
      select.value = 'done';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    for (let n = 0; n < 150 && (await db.records.get(task.id))?.status !== 'done'; n++) {
      await act(async () => { await new Promise(done => setTimeout(done, 20)); });
    }
    expect((await db.records.get(task.id))?.status).toBe('done');
  });
});
