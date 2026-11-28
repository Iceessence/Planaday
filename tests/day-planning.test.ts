import { beforeEach, describe, expect, it } from 'vitest';
import { availableTaskGaps, calendarDayAvailability, plannerClock, planningWindow, reserveTaskTime } from '../src/core/dayPlanning';
import { db, updateSettings } from '../src/core/db';
import { createRecord } from '../src/core/repository';
import { ensureTemporal } from '../src/core/temporal';
import type { CalendarEventPayload, LifeRecord, TaskPayload } from '../src/core/types';

const day = '2030-01-17';
const early = new Date('2030-01-17T07:00:00Z');
const scope = { workspaceId: 'ws_personal', profileId: 'all' };
type CalendarRecord = LifeRecord<CalendarEventPayload>;

function fixture(id: string, payload: Partial<CalendarEventPayload>, extra: Partial<CalendarRecord> = {}): CalendarRecord {
  return {
    id, workspaceId: 'ws_personal', type: 'event', title: id, status: 'active', rev: 1, tags: [], links: [],
    createdAt: early.toISOString(), updatedAt: early.toISOString(), deletedAt: null, deviceId: 'fixture',
    payload: {
      startDate: day, endDate: day, startTime: '09:00', endTime: '10:00',
      timeZone: 'UTC', allDay: false, floating: false, eventStatus: 'confirmed', style: 'soft', ...payload,
    },
    ...extra,
  };
}

beforeEach(async () => {
  await ensureTemporal();
  await Promise.all(db.tables.map(table => table.clear()));
  await updateSettings({ defaultTimeZone: 'UTC', preferredDailyEndTime: '18:00' });
});

describe('Planner availability and reservations', () => {
  it('accounts for overnight time, time zones, buffers and recurring overrides', () => {
    const availability = calendarDayAvailability([
      fixture('overnight', { startDate: '2030-01-16', startTime: '23:00', endTime: '08:30' }),
      fixture('travel', { startTime: '06:30', endTime: '07:30', timeZone: 'America/New_York',
        buffers: { prepMin: 15, travelMin: 30, decompressMin: 15 }, linkedActionId: 'task-1' }),
      fixture('series', { startDate: '2030-01-15', endDate: '2030-01-15', startTime: '08:00', endTime: '09:00' },
        { recurrence: { freq: 'daily', interval: 1 } }),
      fixture('override', { startTime: '14:00', endTime: '15:00', seriesMasterId: 'series', recurrenceExceptionDate: day }),
      fixture('canceled', { startTime: '08:30', endTime: '12:30', eventStatus: 'canceled' }),
    ], day, 'UTC');
    expect(availability.linkedTaskIds.has('task-1')).toBe(true);
    expect(availableTaskGaps(availability.busy, day, plannerClock(early, 'UTC'), planningWindow({ preferredDailyEndTime: '18:00' }), 30))
      .toMatchObject([{ startMin: 510, endMin: 645 }, { startMin: 765, endMin: 840 }, { startMin: 900, endMin: 1080 }]);
  });

  it('skips the past and uses the configured clock and cutoff', () => {
    const clock = plannerClock(new Date('2030-01-18T01:43:00Z'), 'America/Los_Angeles');
    expect(clock).toEqual({ date: day, minute: 1063 });
    expect(availableTaskGaps([], '2030-01-16', clock, planningWindow({}), 15)).toEqual([]);
    expect(availableTaskGaps([], day, clock, planningWindow({ preferredDailyEndTime: '18:00' }), 15))
      .toEqual([{ startMin: 1065, endMin: 1080, durationMin: 15 }]);
    expect(availableTaskGaps([], day, clock, planningWindow({ preferredDailyEndTime: '18:00' }), 16)).toEqual([]);
  });

  it('commits one of two competing reservations and preserves the task sharing scope', async () => {
    const first = await createRecord<TaskPayload>('task', 'First reservation', { subtasks: [] }, {
      ownerProfileId: 'owner_fixture', sharedWithProfileIds: ['reader_fixture'],
    });
    const second = await createRecord<TaskPayload>('task', 'Second reservation', { subtasks: [] });
    const results = await Promise.allSettled([
      reserveTaskTime(first.id, day, 540, 30, scope, early),
      reserveTaskTime(second.id, day, 540, 30, scope, early),
    ]);
    expect(results.map(result => result.status)).toEqual(['fulfilled', 'rejected']);
    const blocks = await db.records.where('[workspaceId+type]').equals([scope.workspaceId, 'event']).toArray();
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toMatchObject({ ownerProfileId: 'owner_fixture', sharedWithProfileIds: ['reader_fixture'],
      payload: { linkedActionId: first.id, startTime: '09:00', endTime: '09:30' } });
    await expect(reserveTaskTime(first.id, day, 600, 30, scope, early)).rejects.toThrow('already has a calendar block');
  });
});
