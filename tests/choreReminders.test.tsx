// Prompt 1.3A: chore reminders follow the chore. Completing, rescheduling or pausing a chore cancels its pending
// native reminder, leftovers from an earlier app session are cancelled, and unrelated reminders are left alone.
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const scheduled: string[] = [];
const cancelled: string[] = [];
vi.mock('../src/core/nativeAlarms', async importOriginal => ({
  ...(await importOriginal<typeof import('../src/core/nativeAlarms')>()),
  scheduleNativeNotification: vi.fn(async (id: string) => {
    scheduled.push(id);
    return true;
  }),
  cancelNativeNotification: vi.fn(async (id: string) => {
    cancelled.push(id);
  }),
}));

import { AppProvider, useApp } from '../src/core/AppContext';
import { completeChore, logicalTodayFor, rescheduleChore } from '../src/core/choreActions';
import { db, getOrInitSettings, updateSettings } from '../src/core/db';
import { createRecord, updateRecord } from '../src/core/repository';
import { stopSyncDaemon } from '../src/core/sync';
import { addDaysIso } from '../src/core/temporal';
import type { ChorePayload } from '../src/core/types';

function ReadyGate({ children }: { children: React.ReactNode }) {
  const { ready } = useApp();
  return ready ? <>{children}</> : null;
}

async function mountApp() {
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  await act(async () => {
    root.render(
      <AppProvider>
        <ReadyGate>
          <span>ready</span>
        </ReadyGate>
      </AppProvider>
    );
  });
  await act(async () => {
    await vi.waitFor(() => expect(container.textContent).toContain('ready'));
  });
  return async () => {
    await act(async () => root.unmount());
    container.remove();
  };
}

/** Lets React flush between checks, so effects that follow a database change get to run. */
async function settle(check: () => void) {
  await vi.waitFor(async () => {
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 20));
    });
    check();
  }, { timeout: 4000 });
}

let today = '';
const choreData = (extra: Partial<ChorePayload> = {}): ChorePayload => ({
  room: 'Kitchen', choreMode: 'after_completion', intervalDays: 7, difficulty: 2, checklist: [], linkedSupplies: [],
  nextDueDate: '', completions: [], notifyEnabled: true, customReminderTime: '23:58', ...extra,
});

describe('Prompt 1.3A: chore reminders', () => {
  beforeEach(async () => {
    await Promise.all(db.tables.map(t => t.clear()));
    const settings = await getOrInitSettings();
    today = logicalTodayFor(settings);
    // Fix the clock early in the logical day so a 23:58 reminder is always still ahead.
    const [y, m, d] = today.split('-').map(Number);
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(y, m - 1, d, 8, 0, 0), shouldAdvanceTime: true });
    await updateSettings({
      operatingMode: 'offline-computer',
      notificationsEnabled: true,
      notificationPrefs: { ...settings.notificationPrefs, enabled: true, notifyChores: true, choreReminderTime: '23:59' },
    });
    scheduled.length = 0;
    cancelled.length = 0;
  });

  afterEach(() => {
    stopSyncDaemon();
    vi.useRealTimers();
  });

  it('schedules a due chore reminder and cancels it once the chore is completed or moved', async () => {
    const done = await createRecord<ChorePayload>('chore', 'Dishes', choreData({ nextDueDate: today }));
    const moved = await createRecord<ChorePayload>('chore', 'Laundry', choreData({ nextDueDate: today }));
    const paused = await createRecord<ChorePayload>('chore', 'Windows', choreData({ nextDueDate: today }));
    const unrelated = await createRecord<ChorePayload>('chore', 'Plants', choreData({ nextDueDate: today }));
    const unmount = await mountApp();
    try {
      const idFor = (id: string) => `chore-${id}-${today}`;
      await act(async () => {
        await vi.waitFor(() => expect(scheduled).toEqual(expect.arrayContaining([idFor(done.id), idFor(moved.id), idFor(paused.id), idFor(unrelated.id)])));
      });

      expect(await completeChore(done.id, { completedDate: today })).toMatchObject({ ok: true });
      await settle(() => expect(cancelled).toContain(idFor(done.id)));
      expect(await rescheduleChore(moved.id, addDaysIso(today, 3), 'series')).toMatchObject({ ok: true });
      await settle(() => expect(cancelled).toContain(idFor(moved.id)));
      await updateRecord<ChorePayload>(paused.id, cur => ({ ...cur, payload: { ...cur.payload, paused: true } }));
      await settle(() => expect(cancelled).toContain(idFor(paused.id)));
      expect(cancelled).not.toContain(idFor(unrelated.id));
    } finally {
      await unmount();
    }
  });

  it('cancels a reminder left over from an earlier session for a chore that is no longer due', async () => {
    const rec = await createRecord<ChorePayload>('chore', 'Bathroom', choreData({ nextDueDate: addDaysIso(today, 6), lastCompletedDate: addDaysIso(today, -1) }));
    const due = await createRecord<ChorePayload>('chore', 'Floors', choreData({ nextDueDate: today }));
    const unmount = await mountApp();
    try {
      await act(async () => {
        await vi.waitFor(() => expect(cancelled).toContain(`chore-${rec.id}-${today}`));
      });
      expect(cancelled).not.toContain(`chore-${due.id}-${today}`);
      expect(scheduled).toContain(`chore-${due.id}-${today}`);
    } finally {
      await unmount();
    }
  });
});
