import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { getNotesForPlannerDate } from '../src/core/dailyNotes';
import { db } from '../src/core/db';
import { computeMonthSummariesForYear, computePeriodSummary, getYearStructure } from '../src/core/periodSpreads';
import { getRecordsForDateWindow } from '../src/core/queries';
import type { CalendarEventPayload, LifeRecord, NotePayload, TaskPayload } from '../src/core/types';

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()));
});

describe('Planaday Scale & Selective Query Benchmarks (Synthetic Isolated)', () => {
  it('aggregates 10,000 records across 365 days, sorts 1,000 single-day notes, and queries Dexie window selectively', async () => {
    const records10k: LifeRecord[] = [];
    for (let i = 0; i < 10_000; i++) {
      const m = String((Math.floor(i / 3) % 12) + 1).padStart(2, '0');
      const d = String((Math.floor(i / 3) % 28) + 1).padStart(2, '0');
      const dateIso = `2026-${m}-${d}`;
      const base = {
        id: `bench_${i}`,
        workspaceId: i % 5 === 0 ? 'ws_work' : 'ws_personal',
        ownerProfileId: null,
        sharedWithAll: true,
        sharedWithProfileIds: [] as string[],
        tags: [] as string[],
        links: [],
        title: `Benchmark Item ${i}`,
        status: i % 4 === 0 ? ('done' as const) : ('active' as const),
        createdAt: `${dateIso}T09:00:00.000Z`,
        updatedAt: `${dateIso}T09:00:00.000Z`,
        deletedAt: null,
        rev: 1,
        deviceId: 'bench_dev',
      };
      if (i % 3 === 0) {
        records10k.push({
          ...base,
          type: 'task',
          doDate: dateIso,
          estimateMin: 25,
          payload: { subtasks: [] } satisfies TaskPayload,
        });
      } else if (i % 3 === 1) {
        records10k.push({
          ...base,
          type: 'event',
          payload: {
            startDate: dateIso,
            endDate: dateIso,
            startTime: '10:00',
            endTime: '10:45',
            allDay: false,
            floating: true,
            timeZone: 'UTC',
            style: 'soft',
            eventStatus: 'confirmed',
          } satisfies CalendarEventPayload,
        });
      } else {
        records10k.push({
          ...base,
          type: 'note',
          payload: {
            notebookId: 'nb_personal',
            content: 'Sample bench note',
            isDailyNote: true,
            dailyRole: 'independent',
            sourcePlannerDate: dateIso,
            writtenForDate: dateIso,
            touchedDates: [dateIso],
          } satisfies NotePayload,
        });
      }
    }

    // 1. Yearly single-pass aggregation over 10,000 records
    const tYear0 = performance.now();
    const yearSummary = computeMonthSummariesForYear(2026, records10k);
    const yearSummaryMs = Math.round((performance.now() - tYear0) * 100) / 100;
    expect(yearSummary.months).toHaveLength(12);

    // 2. Full 31-day month summary over 10,000 records
    const march = getYearStructure(2026).months[2];
    const marchDates = Array.from({ length: march.daysInMonth }, (_, k) => `2026-03-${String(k + 1).padStart(2, '0')}`);
    const tMonth0 = performance.now();
    const monthStats = computePeriodSummary(marchDates, records10k, { logicalToday: '2026-03-15' });
    const monthSummaryMs = Math.round((performance.now() - tMonth0) * 100) / 100;
    expect(monthStats.uniqueTasksCount).toBeGreaterThan(200);

    // 3. Sorting/filtering 1,000 notes attached to 1 single date
    const singleDate = '2026-07-04';
    const notes1k: LifeRecord<NotePayload>[] = Array.from({ length: 1000 }, (_, i) => ({
      ...(records10k[2] as LifeRecord<NotePayload>),
      id: `dn_${i}`,
      title: `Daily Note ${i}`,
      payload: {
        notebookId: 'nb_personal',
        content: `Paragraph ${i}`,
        isDailyNote: true,
        dailyRole: 'independent',
        sourcePlannerDate: singleDate,
        writtenForDate: singleDate,
        touchedDates: [singleDate],
        dailySortOrderByDate: { [singleDate]: 999 - i },
      },
    }));
    const tNotes0 = performance.now();
    const ordered = getNotesForPlannerDate(notes1k, singleDate);
    const dailyNotes1kMs = Math.round((performance.now() - tNotes0) * 100) / 100;
    expect(ordered).toHaveLength(1000);

    // 4. Selective indexed Dexie date-window query vs global full scan on 2,000 IndexedDB records
    const subset2k = records10k.slice(0, 2000);
    await db.records.bulkPut(subset2k);
    const tFull0 = performance.now();
    const fullScan = await db.records.toArray();
    const fullScan2kMs = Math.round((performance.now() - tFull0) * 100) / 100;

    const tSel0 = performance.now();
    const windowed = await getRecordsForDateWindow('ws_personal', '2026-03-01', '2026-03-31');
    const selectiveWindow2kMs = Math.round((performance.now() - tSel0) * 100) / 100;

    expect(fullScan).toHaveLength(2000);
    expect(windowed.length).toBeLessThan(fullScan.length);

    const outPath = path.resolve(process.cwd(), 'docs', 'audits', 'planaday-master-repair', 'evidence', 'scale-benchmarks.json');
    mkdirSync(path.dirname(outPath), { recursive: true });
    writeFileSync(
      outPath,
      JSON.stringify(
        {
          recordedAt: new Date().toISOString(),
          environment: 'vitest-synthetic-node',
          benchmarks: {
            year10kAggregationMs: yearSummaryMs,
            monthSummaryFrom10kMs: monthSummaryMs,
            dailyNotes1kSingleDateSortMs: dailyNotes1kMs,
            indexedDbFullScan2kMs: fullScan2kMs,
            indexedDbSelectiveWindow2kMs: selectiveWindow2kMs,
          },
          counts: {
            totalSyntheticRecords: records10k.length,
            indexedDbRows: fullScan.length,
            selectiveWindowRows: windowed.length,
            marchUniqueTasks: monthStats.uniqueTasksCount,
          },
        },
        null,
        2,
      ) + '\n',
    );
  });
});
