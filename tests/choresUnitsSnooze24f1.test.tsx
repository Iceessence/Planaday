// Prompt 2.4-F1: Comprehensive regression suite for Chores multi-unit calendar recurrence
// (days, weeks, months, years), global & per-chore snooze defaults/overrides, one-time & exact-date
// snooze, idempotency, Room Health real cycle length, migration safety, mixed-version sync,
// centralized settings registry, and paginated large-dataset accuracy.
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  addCalendarIntervalIso,
  computeChoreFreshnessAtDate,
  computeNextChoreDueDate,
  computeRoomHealthSummary,
  formatChoreCadence,
  formatChoreDuration,
  formatChoreQuickSnoozeLabel,
  legacyIntervalDaysFor,
  normalizeChoreInterval,
  resolveEffectiveChoreSnooze,
  resolveGlobalChoreDefaultInterval,
  resolveGlobalChoreSnooze,
} from '../src/core/recurrence';
import { planChoreCompletion, planChoreSnooze } from '../src/core/choreEngine';
import { completeChore, snoozeChore } from '../src/core/choreActions';
import { db, DEFAULT_MODULE_PREFS, getOrInitSettings, updateSettings } from '../src/core/db';
import { createRecord } from '../src/core/repository';
import { mergeRecordsSafely, stopSyncDaemon } from '../src/core/sync';
import { proposeRecordRepair, recordRenderIssue } from '../src/core/recordValidation';
import { validateIncomingSyncPayload } from '../server/syncValidation';
import { settingDefinition } from '../src/core/registry/settingsRegistry';
import { AppProvider, useApp } from '../src/core/AppContext';
import { ChoresView } from '../src/modules/plan/ChoresView';
import type { ChorePayload, LifeRecord } from '../src/core/types';

function ReadyGate({ children }: { children: React.ReactNode }) {
  const { ready } = useApp();
  return ready ? <>{children}</> : null;
}

async function mountChores() {
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  await act(async () => {
    root.render(<AppProvider><ReadyGate><ChoresView /></ReadyGate></AppProvider>);
  });
  return {
    container,
    unmount: async () => {
      await act(async () => { root.unmount(); });
      container.remove();
    },
  };
}

function chorePayload(overrides: Partial<ChorePayload> = {}): ChorePayload {
  return {
    room: 'Kitchen',
    choreMode: 'after_completion',
    intervalDays: 7,
    difficulty: 2,
    checklist: [],
    linkedSupplies: [],
    nextDueDate: '2026-12-06',
    completions: [],
    ...overrides,
  };
}

function choreRecord(id: string, title: string, payload: Partial<ChorePayload>, extra: Partial<LifeRecord> = {}): LifeRecord<ChorePayload> {
  return {
    id,
    workspaceId: 'ws_personal',
    type: 'chore',
    title,
    status: 'active',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-06T00:00:00.000Z',
    deletedAt: null,
    tags: [],
    links: [],
    payload: chorePayload(payload),
    rev: 1,
    deviceId: 'dev_a',
    ...extra,
  };
}

describe('Prompt 2.4-F1 — Chores multi-unit recurrence & global/per-chore snooze', () => {
  beforeEach(async () => {
    await db.records.clear();
    await db.outbox.clear();
    await db.settings.clear();
  });

  afterEach(() => {
    stopSyncDaemon();
  });

  it('uses exact UTC calendar arithmetic for days, weeks, months, and years (never 30d/365d approximations) [contract:chores.recurrence.calendarArithmetic]', () => {
    // Days & weeks
    expect(addCalendarIntervalIso('2026-01-10', 1, 'days')).toBe('2026-01-11');
    expect(addCalendarIntervalIso('2026-01-10', 10, 'days')).toBe('2026-01-20');
    expect(addCalendarIntervalIso('2026-01-10', 1, 'weeks')).toBe('2026-01-17');
    expect(addCalendarIntervalIso('2026-01-10', 3, 'weeks')).toBe('2026-01-31');

    // True calendar months (NOT +30 days!)
    expect(addCalendarIntervalIso('2026-01-15', 1, 'months')).toBe('2026-02-15'); // 31 days
    expect(addCalendarIntervalIso('2026-02-15', 1, 'months')).toBe('2026-03-15'); // 28 days
    expect(addCalendarIntervalIso('2024-02-15', 1, 'months')).toBe('2024-03-15'); // 29 days (leap year)
    expect(addCalendarIntervalIso('2026-01-31', 1, 'months')).toBe('2026-02-28'); // month-end clamping
    expect(addCalendarIntervalIso('2024-01-31', 1, 'months')).toBe('2024-02-29'); // leap month-end clamping
    expect(addCalendarIntervalIso('2026-03-31', 1, 'months')).toBe('2026-04-30');
    expect(addCalendarIntervalIso('2026-12-15', 1, 'months')).toBe('2027-01-15'); // Dec -> Jan year rollover
    expect(addCalendarIntervalIso('2026-08-31', 6, 'months')).toBe('2027-02-28');

    // True calendar years (NOT +365 days!)
    expect(addCalendarIntervalIso('2024-02-29', 1, 'years')).toBe('2025-02-28');
    expect(addCalendarIntervalIso('2024-02-29', 4, 'years')).toBe('2028-02-29');
    expect(addCalendarIntervalIso('2024-01-10', 1, 'years')).toBe('2025-01-10'); // 366 days spanned!

    // DST transition week (US spring forward Mar 8, 2026 / fall back Nov 1, 2026) stays exact calendar date
    expect(addCalendarIntervalIso('2026-03-07', 2, 'days')).toBe('2026-03-09');
    expect(addCalendarIntervalIso('2026-10-31', 1, 'weeks')).toBe('2026-11-07');

    // legacyIntervalDaysFor NEVER emits 30*N or 365*N approximations
    expect(legacyIntervalDaysFor(2, 'weeks')).toBe(14);
    expect(legacyIntervalDaysFor(1, 'months')).toBe(0);
    expect(legacyIntervalDaysFor(1, 'months', 30)).toBe(30);
    expect(legacyIntervalDaysFor(1, 'years')).toBe(0);
  });

  it('preserves fixed anchor day (Jan 31 -> Feb 28 -> Mar 31) and completion-based anchoring [contract:chores.recurrence.calendarArithmetic]', () => {
    const fixedMonthly = chorePayload({
      choreMode: 'fixed',
      nextDueDate: '2026-01-31',
      intervalDays: 0,
      intervalValue: 1,
      intervalUnit: 'months',
      recurrenceAnchorDay: 31,
    });
    const febDue = computeNextChoreDueDate(fixedMonthly, '2026-01-31');
    expect(febDue).toBe('2026-02-28');
    const marDue = computeNextChoreDueDate({ ...fixedMonthly, nextDueDate: febDue }, '2026-02-28');
    expect(marDue).toBe('2026-03-31'); // Anchor preserved — no permanent drift to the 28th!
    // Multi-month late completion jumps cleanly to Mar 31
    expect(computeNextChoreDueDate(fixedMonthly, '2026-03-10')).toBe('2026-03-31');

    // Completion-based recalculates from actual completion date
    const afterMonthly = chorePayload({
      choreMode: 'after_completion',
      nextDueDate: '2026-01-10',
      intervalDays: 0,
      intervalValue: 2,
      intervalUnit: 'months',
    });
    expect(computeNextChoreDueDate(afterMonthly, '2026-01-20')).toBe('2026-03-20');
  });

  it('keeps legacy pre-5.1.6 day-based chores in days (30 days stays 30 days, 365 days stays 365 days) [contract:chores.recurrence.calendarArithmetic:migration]', () => {
    expect(normalizeChoreInterval({ intervalDays: 30 })).toEqual({ value: 30, unit: 'days', configured: true });
    expect(normalizeChoreInterval({ intervalDays: 365 })).toEqual({ value: 365, unit: 'days', configured: true });
    expect(formatChoreCadence({ intervalDays: 30 })).toBe('every 30 days');
    expect(formatChoreCadence({ intervalDays: 365 })).toBe('every 365 days');
    // Singular vs plural formatting across all 4 units
    expect(formatChoreDuration(1, 'days')).toBe('1 day');
    expect(formatChoreDuration(2, 'days')).toBe('2 days');
    expect(formatChoreDuration(1, 'weeks')).toBe('1 week');
    expect(formatChoreDuration(2, 'weeks')).toBe('2 weeks');
    expect(formatChoreDuration(1, 'months')).toBe('1 month');
    expect(formatChoreDuration(6, 'months')).toBe('6 months');
    expect(formatChoreDuration(1, 'years')).toBe('1 year');
    expect(formatChoreDuration(2, 'years')).toBe('2 years');
    expect(formatChoreQuickSnoozeLabel(1, 'days')).toBe('Snooze 1 day');
    expect(formatChoreQuickSnoozeLabel(2, 'weeks')).toBe('Snooze 2 weeks');
    expect(formatChoreQuickSnoozeLabel(1, 'months')).toBe('Snooze 1 month');
    expect(formatChoreQuickSnoozeLabel(1, 'years')).toBe('Snooze 1 year');
  });

  it('handles global 2-day default, custom per-chore overrides, one-time custom snooze, exact date, idempotency, and permanent recurrence isolation [contract:chores.snooze.dueDate]', () => {
    expect(DEFAULT_MODULE_PREFS.defaultChoreSnoozeValue).toBe(2);
    expect(DEFAULT_MODULE_PREFS.defaultChoreSnoozeUnit).toBe('days');
    expect(resolveGlobalChoreSnooze(undefined)).toEqual({ value: 2, unit: 'days' });

    const cGlobal = chorePayload({ nextDueDate: '2026-12-06', intervalValue: 1, intervalUnit: 'months', intervalDays: 0 });
    const cCustom = chorePayload({ nextDueDate: '2026-12-06', snoozeMode: 'custom', snoozeValue: 2, snoozeUnit: 'weeks' });
    const customGlobal = { defaultChoreSnoozeValue: 5, defaultChoreSnoozeUnit: 'days' as const };

    expect(resolveEffectiveChoreSnooze(cGlobal, customGlobal)).toEqual({ value: 5, unit: 'days', source: 'global' });
    expect(resolveEffectiveChoreSnooze(cCustom, customGlobal)).toEqual({ value: 2, unit: 'weeks', source: 'custom' });

    // Quick snooze with global default
    const sn1 = planChoreSnooze(cGlobal, { mode: 'default', today: '2026-12-06', globalPrefs: customGlobal, requestId: 'req-1' });
    expect(sn1.ok).toBe(true);
    if (!sn1.ok) return;
    expect(sn1.snoozedUntil).toBe('2026-12-11');
    // Permanent recurrence strictly untouched!
    expect(sn1.payload.nextDueDate).toBe('2026-12-06');
    expect(sn1.payload.intervalValue).toBe(1);
    expect(sn1.payload.intervalUnit).toBe('months');

    // Duplicate delivery with same requestId is a deduplicated no-op (no cumulative delay!)
    const dup = planChoreSnooze(sn1.payload, { mode: 'default', today: '2026-12-06', globalPrefs: customGlobal, requestId: 'req-1' });
    expect(dup.ok && dup.deduplicated).toBe(true);
    if (dup.ok) expect(dup.snoozedUntil).toBe('2026-12-11');

    // Intentional second snooze advances cleanly from active snoozedUntil
    const sn2 = planChoreSnooze(sn1.payload, { mode: 'default', today: '2026-12-06', globalPrefs: customGlobal, requestId: 'req-2' });
    expect(sn2.ok && !sn2.deduplicated).toBe(true);
    if (sn2.ok) expect(sn2.snoozedUntil).toBe('2026-12-16');

    // Overdue chore snoozes from `today`, not stale past due date
    const overdue = chorePayload({ nextDueDate: '2026-11-20' });
    const snOver = planChoreSnooze(overdue, { mode: 'default', today: '2026-12-06' });
    expect(snOver.ok && snOver.snoozedUntil).toBe('2026-12-08');

    // One-time custom snooze WITHOUT saving as default
    const onceCustom = planChoreSnooze(cGlobal, { mode: 'custom', today: '2026-12-06', value: 1, unit: 'months', saveAsDefault: false });
    expect(onceCustom.ok && onceCustom.snoozedUntil).toBe('2027-01-06');
    if (onceCustom.ok) expect(onceCustom.payload.snoozeMode).toBeUndefined();

    // One-time custom snooze WITH saveAsDefault = true
    const savedCustom = planChoreSnooze(cGlobal, { mode: 'custom', today: '2026-12-06', value: 3, unit: 'weeks', saveAsDefault: true });
    expect(savedCustom.ok).toBe(true);
    if (savedCustom.ok) {
      expect(savedCustom.payload.snoozeMode).toBe('custom');
      expect(savedCustom.payload.snoozeValue).toBe(3);
      expect(savedCustom.payload.snoozeUnit).toBe('weeks');
    }

    // Exact date "Snooze until..." accepts today/future and rejects past/invalid
    expect(planChoreSnooze(cGlobal, { mode: 'until', today: '2026-12-06', untilDate: '2026-12-05' })).toEqual({ ok: false, reason: 'past_date' });
    expect(planChoreSnooze(cGlobal, { mode: 'until', today: '2026-12-06', untilDate: '2026-02-30' })).toEqual({ ok: false, reason: 'invalid_date' });
    const until = planChoreSnooze(cGlobal, { mode: 'until', today: '2026-12-06', untilDate: '2027-03-15' });
    expect(until.ok && until.snoozedUntil).toBe('2027-03-15');

    // Completing a snoozed chore clears snoozedUntil and uses unchanged permanent recurrence
    if (until.ok) {
      const done = planChoreCompletion(until.payload, {
        choreId: 'c1', entryId: 'e1', completedDate: '2026-12-06', today: '2026-12-06', nowIso: '2026-12-06T12:00:00Z',
      });
      expect(done.ok).toBe(true);
      if (done.ok) {
        expect(done.payload.snoozedUntil).toBeNull();
        expect(done.payload.nextDueDate).toBe('2027-01-06');
      }
    }
  });

  it('rejects malformed units/values in recordValidation & server syncValidation and repairs safely [contract:chores.recurrence.calendarArithmetic:validation,sync]', () => {
    const badUnit = choreRecord('c_bad1', 'Bad Unit', { intervalUnit: 'fortnights' as ChorePayload['intervalUnit'], intervalValue: 2 });
    expect(recordRenderIssue(badUnit)).toBeTruthy();
    const repaired = proposeRecordRepair(badUnit, '2026-12-06', '2026-12-06T12:00:00.000Z');
    expect(repaired).not.toBeNull();
    expect(recordRenderIssue(repaired!)).toBeUndefined();

    const badVal = choreRecord('c_bad2', 'Bad Year', { intervalUnit: 'years', intervalValue: 99 });
    expect(recordRenderIssue(badVal)).toBeTruthy();

    const badSnooze = choreRecord('c_bad3', 'Bad Snooze', { snoozeMode: 'custom', snoozeValue: null, snoozeUnit: 'days' });
    expect(recordRenderIssue(badSnooze)).toBeTruthy();

    const serverReject = validateIncomingSyncPayload({
      deviceId: 'dev_a',
      operations: [{ opId: 'op1', recordId: 'c_bad1', operation: 'upsert', baseRev: 0, record: badUnit }],
    });
    expect(serverReject.ok).toBe(false);
  });

  it('preserves 5.1.6 intervalUnit & snoozeMode when merging against an older pre-5.1.6 client update [contract:chores.recurrence.calendarArithmetic:sync] [contract:chores.snooze.dueDate:sync]', () => {
    const local516 = choreRecord('c_mix', 'Filter', {
      intervalDays: 0,
      intervalValue: 3,
      intervalUnit: 'months',
      recurrenceAnchorDay: 15,
      snoozeMode: 'custom',
      snoozeValue: 1,
      snoozeUnit: 'weeks',
    }, { updatedAt: '2026-12-06T10:00:00.000Z', rev: 2 });
    const remote515 = choreRecord('c_mix', 'Air Filter', {
      intervalDays: 0,
      room: 'Hallway',
    }, { updatedAt: '2026-12-06T11:00:00.000Z', rev: 3, deviceId: 'dev_b' });

    const { merged } = mergeRecordsSafely(local516, remote515);
    const mp = merged.payload as ChorePayload;
    expect(mp.intervalUnit).toBe('months');
    expect(mp.intervalValue).toBe(3);
    expect(mp.recurrenceAnchorDay).toBe(15);
    expect(mp.snoozeMode).toBe('custom');
    expect(mp.snoozeValue).toBe(1);
    expect(mp.snoozeUnit).toBe('weeks');
  });

  it('computes Room Health from real calendar cycle lengths and full 105-chore datasets', () => {
    // 14 days left before Mar 15 (28-day Feb cycle) = 50% fresh!
    const febMonthly = chorePayload({ nextDueDate: '2026-03-15', intervalDays: 0, intervalValue: 1, intervalUnit: 'months' });
    const fFeb = computeChoreFreshnessAtDate(febMonthly, '2026-03-01');
    expect(fFeb.freshnessPct).toBe(50);
    expect(fFeb.explanation).toContain('every 1 month');

    // 105 chores across 1 room (exceeding 100-row page size) all accounted for in Room Health
    const bulk = Array.from({ length: 105 }, (_, i) =>
      choreRecord(`ch_${i}`, `Chore ${i}`, {
        room: 'Garage',
        nextDueDate: i < 5 ? '2026-12-01' : '2027-01-06',
        intervalDays: 0,
        intervalValue: 1,
        intervalUnit: 'months',
      })
    );
    const summary = computeRoomHealthSummary(bulk, '2026-12-06');
    expect(summary).toHaveLength(1);
    expect(summary[0].total).toBe(105);
    expect(summary[0].overdueCount).toBe(5);
  });

  it('wires centralized Settings Center entries, atomic snoozeChore action, and dynamic ChoresView UI [contract:chores.snooze.dueDate:persistence,presentation] [contract:chores.snooze.defaultSetting:presentation]', async () => {
    const settings = await getOrInitSettings();
    expect(resolveGlobalChoreDefaultInterval(settings.modulePrefs)).toEqual({ value: 7, unit: 'days' });
    const recUnitDef = settingDefinition('chores.defaults.recurrenceUnit')!;
    const snzValDef = settingDefinition('chores.defaults.snoozeValue')!;
    const snzUnitDef = settingDefinition('chores.defaults.snoozeUnit')!;
    expect(recUnitDef.read?.(settings, {} as never)).toBe('days');
    expect(snzValDef.read?.(settings, {} as never)).toBe(2);
    expect(snzUnitDef.read?.(settings, {} as never)).toBe('days');

    // Update global snooze default to 1 week
    await updateSettings({
      modulePrefs: { ...DEFAULT_MODULE_PREFS, defaultChoreSnoozeValue: 1, defaultChoreSnoozeUnit: 'weeks' },
    });

    const inherited = await createRecord<ChorePayload>('chore', 'Mop Floor', chorePayload({
      room: 'Kitchen', intervalDays: 14, intervalValue: 2, intervalUnit: 'weeks', nextDueDate: '2026-12-06',
    }));
    const overridden = await createRecord<ChorePayload>('chore', 'Change Filter', chorePayload({
      room: 'Utility', intervalDays: 0, intervalValue: 3, intervalUnit: 'months', nextDueDate: '2026-12-06',
      snoozeMode: 'custom', snoozeValue: 1, snoozeUnit: 'months',
    }));

    // Atomic snoozeChore + completeChore clears snooze
    const r1 = await snoozeChore(inherited.id, { mode: 'default', requestId: 'op-same' });
    expect(r1.ok && !r1.deduplicated).toBe(true);
    const r2 = await snoozeChore(inherited.id, { mode: 'default', requestId: 'op-same' });
    expect(r2.ok && r2.deduplicated).toBe(true);
    const cleared = await completeChore(inherited.id, { completedDate: '2026-12-06' });
    expect(cleared.ok).toBe(true);
    expect((await db.records.get(inherited.id))?.payload.snoozedUntil).toBeNull();

    // Render ChoresView & check dynamic quick-snooze labels + custom snooze panel
    const m = await mountChores();
    try {
      await vi.waitFor(() => expect(m.container.querySelector(`[data-testid="chore-quick-snooze-${inherited.id}"]`)).not.toBeNull());
      const q1 = m.container.querySelector(`[data-testid="chore-quick-snooze-${inherited.id}"]`)!;
      const q2 = m.container.querySelector(`[data-testid="chore-quick-snooze-${overridden.id}"]`)!;
      expect(q1.textContent?.trim()).toBe('Snooze 1 week');
      expect(q2.textContent?.trim()).toBe('Snooze 1 month');
      expect(m.container.querySelector(`[data-testid="chore-cadence-${overridden.id}"]`)?.textContent?.trim()).toBe('every 3 months');

      // Open Custom snooze panel and verify both tabs exist
      await act(async () => {
        (m.container.querySelector(`[data-testid="chore-custom-snooze-${inherited.id}"]`) as HTMLButtonElement).click();
      });
      await vi.waitFor(() => expect(m.container.querySelector(`[data-testid="chore-snooze-panel-${inherited.id}"]`)).not.toBeNull());
      const panel = m.container.querySelector(`[data-testid="chore-snooze-panel-${inherited.id}"]`)!;
      expect(panel.textContent).toContain('Custom duration');
      expect(panel.textContent).toContain('Snooze until');
    } finally {
      await m.unmount();
    }
  });
});
