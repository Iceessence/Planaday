// Prompt 1.3A: the Chores screen itself. Completing on another date, changing the due date, correcting history and
// clearing numeric fields are driven through the real view and checked against what is stored.
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppProvider, useApp } from '../src/core/AppContext';
import { logicalTodayFor } from '../src/core/choreActions';
import { db, getOrInitSettings, updateSettings } from '../src/core/db';
import { createRecord } from '../src/core/repository';
import { stopSyncDaemon } from '../src/core/sync';
import { addDaysIso } from '../src/core/temporal';
import type { ChorePayload, LifeRecord } from '../src/core/types';
import { ChoresView } from '../src/modules/plan/ChoresView';
import { parseNumberDraft } from '../src/components/Common/NumberField';

function ReadyGate({ children }: { children: React.ReactNode }) {
  const { ready } = useApp();
  return ready ? <>{children}</> : null;
}

async function mount() {
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  await act(async () => {
    root.render(
      <AppProvider>
        <ReadyGate>
          <ChoresView />
        </ReadyGate>
      </AppProvider>
    );
  });
  return {
    container,
    unmount: async () => {
      await act(async () => root.unmount());
      container.remove();
    },
  };
}

function setInput(el: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

function buttonByText(root: HTMLElement, text: string): HTMLButtonElement {
  const btn = Array.from(root.querySelectorAll('button')).find(b => b.textContent?.trim().startsWith(text));
  if (!btn) throw new Error(`No button "${text}"`);
  return btn as HTMLButtonElement;
}

async function stored(id: string): Promise<ChorePayload> {
  return ((await db.records.get(id)) as unknown as LifeRecord<ChorePayload>).payload;
}

let today = '';
const ago = (n: number) => addDaysIso(today, -n);

function chore(extra: Partial<ChorePayload> = {}): ChorePayload {
  return { room: 'Kitchen', choreMode: 'after_completion', intervalDays: 7, difficulty: 2, checklist: [], linkedSupplies: [], nextDueDate: ago(5), completions: [], ...extra };
}

describe('Prompt 1.3A: Chores screen', () => {
  beforeEach(async () => {
    await Promise.all(db.tables.map(t => t.clear()));
    await updateSettings({ operatingMode: 'offline-computer' });
    today = logicalTodayFor(await getOrInitSettings());
  });

  afterEach(() => {
    stopSyncDaemon();
  });

  it('records a completion on another date, previewing the next due date first', async () => {
    const rec = await createRecord<ChorePayload>('chore', 'Clean kitchen', chore());
    const m = await mount();
    try {
      await act(async () => {
        await vi.waitFor(() => expect(m.container.textContent).toContain('Clean kitchen'));
      });
      await act(async () => buttonByText(m.container, 'Done on another date').click());
      const panel = m.container.querySelector<HTMLElement>('[aria-label="Complete Clean kitchen on another date"]')!;
      expect(panel).toBeTruthy();
      const dateInput = panel.querySelector<HTMLInputElement>('input[type="date"]')!;
      expect(dateInput.max).toBe(today);

      // A future date is explained and cannot be saved.
      await act(async () => setInput(dateInput, addDaysIso(today, 1)));
      expect(panel.querySelector('[role="status"]')!.textContent).toContain('in the future');
      expect(buttonByText(panel, 'Save completion').disabled).toBe(true);

      await act(async () => setInput(dateInput, ago(3)));
      expect(buttonByText(panel, 'Save completion').disabled).toBe(false);
      expect(panel.querySelector('[role="status"]')!.textContent).toContain('2 days late');

      await act(async () => {
        buttonByText(panel, 'Save completion').click();
        await vi.waitFor(async () => expect((await stored(rec.id)).completions).toHaveLength(1));
      });
      const p = await stored(rec.id);
      expect(p.completions[0]).toMatchObject({ completedDate: ago(3), scheduledDueDate: ago(5), daysDelta: 2 });
      expect(p.lastCompletedDate).toBe(ago(3));
      expect(p.nextDueDate).toBe(addDaysIso(ago(3), 7));
      await act(async () => {
        await vi.waitFor(() => expect(m.container.querySelector('[aria-label="Complete Clean kitchen on another date"]')).toBeNull());
      });
    } finally {
      await m.unmount();
    }
  });

  it('changes the due date through the panel, and the new date is shown after a reload', async () => {
    const rec = await createRecord<ChorePayload>('chore', 'Vacuum', chore({ nextDueDate: today, snoozedUntil: addDaysIso(today, 9) }));
    const target = addDaysIso(today, 3);
    let m = await mount();
    try {
      await act(async () => {
        await vi.waitFor(() => expect(m.container.textContent).toContain('Vacuum'));
      });
      await act(async () => buttonByText(m.container, 'Change due date').click());
      const panel = m.container.querySelector<HTMLElement>('[aria-label="Change due date for Vacuum"]')!;
      expect(panel.textContent).toContain('snoozed to');
      const dateInput = panel.querySelector<HTMLInputElement>('input[type="date"]')!;
      // Typing a partial date must not save anything.
      await act(async () => setInput(dateInput, ''));
      expect(buttonByText(panel, 'Save due date').disabled).toBe(true);
      expect((await stored(rec.id)).nextDueDate).toBe(today);
      await act(async () => setInput(dateInput, target));
      await act(async () => {
        buttonByText(panel, 'Save due date').click();
        await vi.waitFor(async () => expect((await stored(rec.id)).nextDueDate).toBe(target));
      });
      expect((await stored(rec.id)).snoozedUntil).toBeNull();
    } finally {
      await m.unmount();
    }
    // A fresh mount reads everything back from IndexedDB (reopening the database itself is covered in choreActions.test.ts).
    m = await mount();
    try {
      await act(async () => {
        await vi.waitFor(() => expect(m.container.textContent).toContain('Vacuum'));
      });
      const [y, mo, d] = target.split('-').map(Number);
      const label = new Date(y, mo - 1, d, 12).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
      expect(m.container.textContent).toContain(`Due ${label}`);
      expect(m.container.textContent).not.toContain('(snoozed)');
    } finally {
      await m.unmount();
    }
  });

  it('skips an occurrence only after confirmation and without recording a completion', async () => {
    const rec = await createRecord<ChorePayload>('chore', 'Fridge', chore({ choreMode: 'fixed', nextDueDate: today }));
    const m = await mount();
    try {
      await act(async () => {
        await vi.waitFor(() => expect(m.container.textContent).toContain('Fridge'));
      });
      await act(async () => buttonByText(m.container, 'Change due date').click());
      const panel = m.container.querySelector<HTMLElement>('[aria-label="Change due date for Fridge"]')!;
      expect(panel.textContent).toContain('Only this occurrence');
      await act(async () => buttonByText(panel, 'Skip this occurrence').click());
      expect((await stored(rec.id)).nextDueDate).toBe(today);
      await act(async () => {
        buttonByText(panel, 'Skip').click();
        await vi.waitFor(async () => expect((await stored(rec.id)).nextDueDate).toBe(addDaysIso(today, 7)));
      });
      const p = await stored(rec.id);
      expect(p.completions).toHaveLength(0);
      expect(p.skippedOccurrences).toHaveLength(1);
    } finally {
      await m.unmount();
    }
  });

  it('corrects and deletes completions from History', async () => {
    const rec = await createRecord<ChorePayload>('chore', 'Mop', chore({
      lastCompletedDate: ago(2),
      nextDueDate: addDaysIso(ago(2), 7),
      completions: [{ id: 'c1', completedAt: `${ago(2)}T12:00:00.000Z`, completedDate: ago(2), scheduledDueDate: ago(4), daysDelta: 2, wasOnTime: false }],
    }));
    const m = await mount();
    try {
      await act(async () => {
        await vi.waitFor(() => expect(m.container.textContent).toContain('Mop'));
      });
      await act(async () => buttonByText(m.container, 'History').click());
      const panel = m.container.querySelector<HTMLElement>('[aria-label="History for Mop"]')!;
      expect(panel.textContent).toContain('2 days late');

      await act(async () => panel.querySelector<HTMLButtonElement>(`[aria-label="Correct the date of the completion on ${ago(2)}"]`)!.click());
      const edit = panel.querySelector<HTMLInputElement>('input[type="date"]')!;
      await act(async () => setInput(edit, ago(4)));
      await act(async () => {
        buttonByText(panel, 'Save correction').click();
        await vi.waitFor(async () => expect((await stored(rec.id)).lastCompletedDate).toBe(ago(4)));
      });
      expect((await stored(rec.id)).nextDueDate).toBe(addDaysIso(ago(4), 7));
      expect((await stored(rec.id)).completions[0]).toMatchObject({ daysDelta: 0, wasOnTime: true });

      await act(async () => panel.querySelector<HTMLButtonElement>(`[aria-label="Delete the completion on ${ago(4)}"]`)!.click());
      expect((await stored(rec.id)).completions).toHaveLength(1);
      await act(async () => {
        buttonByText(panel, 'Delete').click();
        await vi.waitFor(async () => expect((await stored(rec.id)).completions).toHaveLength(0));
      });
      expect((await stored(rec.id)).nextDueDate).toBe(ago(4));
    } finally {
      await m.unmount();
    }
  });

  it('create form has visible labels, a plain editable room field, a first due date and a clearable number', async () => {
    const m = await mount();
    try {
      await act(async () => {
        await vi.waitFor(() => expect(m.container.textContent).toContain('Chore name'));
      });
      const field = (label: string) => {
        const lbl = Array.from(m.container.querySelectorAll('label')).find(l => l.textContent?.trim() === label || l.querySelector('span')?.textContent === label)!;
        const forId = lbl.getAttribute('for');
        return (forId ? document.getElementById(forId) : lbl.querySelector('input')) as HTMLInputElement;
      };
      const name = field('Chore name');
      const room = field('Room or area');
      const every = field('Repeat every (days)');
      const due = field('First due date');
      expect(room.getAttribute('list')).toBeNull();
      expect(every.getAttribute('inputmode')).toBe('numeric');

      await act(async () => setInput(name, 'Wash bedsheets'));
      await act(async () => setInput(room, 'Guest room'));
      await act(async () => every.focus());
      await act(async () => setInput(every, ''));
      expect(every.value).toBe('');
      await act(async () => setInput(every, '14'));
      await act(async () => every.blur());
      await act(async () => setInput(due, addDaysIso(today, 2)));
      await act(async () => {
        buttonByText(m.container, 'Add chore').click();
        await vi.waitFor(async () => expect(await db.records.where('type').equals('chore').count()).toBe(1));
      });
      const created = (await db.records.where('type').equals('chore').first()) as unknown as LifeRecord<ChorePayload>;
      expect(created.title).toBe('Wash bedsheets');
      expect(created.payload).toMatchObject({ room: 'Guest room', intervalDays: 14, nextDueDate: addDaysIso(today, 2) });
    } finally {
      await m.unmount();
    }
  });
});

describe('Prompt 1.3A: Chores screen at scale', () => {
  beforeEach(async () => {
    await Promise.all(db.tables.map(t => t.clear()));
    await updateSettings({ operatingMode: 'offline-computer' });
    today = logicalTodayFor(await getOrInitSettings());
  });

  afterEach(() => {
    stopSyncDaemon();
  });

  it('renders 1,000 chores in pages instead of all at once', async () => {
    const now = new Date().toISOString();
    await db.records.bulkPut(Array.from({ length: 1000 }, (_, i) => ({
      id: `bulk_${i}`, workspaceId: 'ws_personal', ownerProfileId: null, sharedWithAll: true, sharedWithProfileIds: [], tags: [], links: [],
      type: 'chore' as const, title: `Bulk chore ${i}`, status: 'active' as const, createdAt: now, updatedAt: now, deletedAt: null, rev: 1, deviceId: 'test',
      payload: chore({ nextDueDate: addDaysIso(today, i % 10) }) as unknown as LifeRecord['payload'],
    })));
    const started = performance.now();
    const m = await mount();
    try {
      await act(async () => {
        await vi.waitFor(() => expect(m.container.textContent).toContain('Show more chores'));
      });
      expect(m.container.querySelectorAll('[aria-label^="Open details for Bulk chore"]').length).toBe(100);
      expect(performance.now() - started).toBeLessThan(15_000);
      await act(async () => buttonByText(m.container, 'Show more chores').click());
      expect(m.container.querySelectorAll('[aria-label^="Open details for Bulk chore"]').length).toBe(300);
    } finally {
      await m.unmount();
    }
  });
});

describe('Prompt 1.3A: number drafts', () => {
  it('parses, clamps and rejects drafts', () => {
    expect(parseNumberDraft('', 1, 10)).toBeNull();
    expect(parseNumberDraft('abc', 1, 10)).toBeNull();
    expect(parseNumberDraft('0', 1, 10)).toBe(1);
    expect(parseNumberDraft('99', 1, 10)).toBe(10);
    expect(parseNumberDraft(' 7 ', 1, 10)).toBe(7);
    expect(parseNumberDraft('2.6', 1, 10)).toBe(3);
    expect(parseNumberDraft('2,5', 0, 10, true)).toBe(2.5);
  });
});
