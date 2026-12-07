import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import { ToastStack } from '../src/components/Common/ToastStack';
import { AppProvider, useApp } from '../src/core/AppContext';
import { parseQuickCapture } from '../src/core/capture';
import { db, updateSettings } from '../src/core/db';
import { saveScanToPlanadayTarget } from '../src/core/documentScanner';
import { evaluateMathExpression } from '../src/core/mathEngine';
import { applyRecurringEventDelete, applyRecurringEventEdit } from '../src/core/planActions';
import { computeChoreFreshnessAtDate } from '../src/core/recurrence';
import { createRecord, softDeleteRecord } from '../src/core/repository';
import { stopSyncDaemon } from '../src/core/sync';
import { getZonedClockParts, shiftCalendarMonth } from '../src/core/temporal';
import type {
  CalendarEventPayload,
  ChorePayload,
  LifeRecord,
  ScannedDocPayload,
  TaskPayload,
} from '../src/core/types';

async function resetDb() {
  await Promise.all(db.tables.map((t) => t.clear()));
  await updateSettings({ operatingMode: 'offline-computer' });
}

describe('Planaday 5.0.0 Human-Audit Regression Suite', () => {
  it('parses Quick Capture timer override durations and person prefixes accurately', () => {
    const timerParsed = parseQuickCapture('Steep Tea 45s', '2026-11-28', 'timer');
    expect(timerParsed.targetType).toBe('timer');
    expect(timerParsed.durationSec).toBe(45);
    expect(timerParsed.title).toBe('Steep Tea');

    const personParsed = parseQuickCapture('p: Alex Rivera', '2026-11-28', 'auto');
    expect(personParsed.targetType).toBe('person');
    expect(personParsed.title).toBe('Alex Rivera');
  });

  it('evaluates unary percentages without breaking binary modulo in mathEngine', () => {
    expect(evaluateMathExpression('50%')).toBeCloseTo(0.5, 8);
    expect(evaluateMathExpression('200 * 10%')).toBeCloseTo(20, 8);
    expect(evaluateMathExpression('100 + 25%')).toBeCloseTo(100.25, 8);
    expect(evaluateMathExpression('(50%) + 0.25')).toBeCloseTo(0.75, 8);
    expect(evaluateMathExpression('10 % 3')).toBe(1);
    expect(evaluateMathExpression('17 % (5)')).toBe(2);
  });

  it('shifts calendar months cleanly across uneven month ends and leap years', () => {
    expect(shiftCalendarMonth('2026-01-31', 1)).toBe('2026-02-28');
    expect(shiftCalendarMonth('2024-01-31', 1)).toBe('2024-02-29');
    expect(shiftCalendarMonth('2026-03-31', -1)).toBe('2026-02-28');
    expect(shiftCalendarMonth('2026-12-15', 1)).toBe('2027-01-15');

    const utcParts = getZonedClockParts(new Date('2026-06-15T14:30:00.000Z'), 'UTC');
    expect(utcParts.hour).toBe(14);
    expect(utcParts.minute).toBe(30);
    expect(utcParts.minutesOfDay).toBe(870);
  });

  it('triggers due_today for usage_counter chores once usageCount reaches usageTarget', () => {
    const chore: ChorePayload = {
      room: 'Kitchen',
      choreMode: 'usage_counter',
      intervalDays: 14,
      nextDueDate: '2026-12-10',
      usageCount: 5,
      usageTarget: 5,
      difficulty: 2,
      checklist: [],
      linkedSupplies: [],
      completions: [],
    };
    const freshness = computeChoreFreshnessAtDate(chore, '2026-11-28');
    expect(freshness.status).toBe('due_today');
    expect(freshness.freshnessPct).toBe(15);

    const belowTarget = computeChoreFreshnessAtDate({ ...chore, usageCount: 2 }, '2026-11-28');
    expect(belowTarget.status).not.toBe('due_today');
  });

  it('preserves full patch fields on recurring event edits and supports scoped recurring deletes', async () => {
    await resetDb();
    const master = await createRecord<CalendarEventPayload>(
      'event',
      'Weekly Standup',
      {
        startDate: '2026-11-02',
        endDate: '2026-11-02',
        startTime: '09:00',
        endTime: '09:30',
        allDay: false,
        floating: false,
        timeZone: 'America/Los_Angeles',
        style: 'soft',
        eventStatus: 'confirmed',
        calendarId: 'cal_personal',
      },
      {
        color: '#3b6ea5',
        category: 'Work',
        recurrence: { freq: 'weekly', interval: 1 },
      }
    );

    // Edit entire series with new color, category, and calendar layer
    await applyRecurringEventEdit(master.id, '2026-11-09', 'series', {
      title: 'Team Sync',
      color: '#4f7a65',
      category: 'Lab',
      calendarId: 'cal_work',
    });
    const edited = (await db.records.get(master.id)) as LifeRecord<CalendarEventPayload>;
    expect(edited.title).toBe('Team Sync');
    expect(edited.color).toBe('#4f7a65');
    expect(edited.category).toBe('Lab');
    expect(edited.payload.calendarId).toBe('cal_work');

    // Delete single occurrence -> adds exception date
    await applyRecurringEventDelete(master.id, '2026-11-09', 'this');
    const afterThis = (await db.records.get(master.id)) as LifeRecord<CalendarEventPayload>;
    expect(afterThis.recurrence?.exceptions).toContain('2026-11-09');
    expect(afterThis.deletedAt).toBeNull();

    // Delete following -> sets until to day before
    await applyRecurringEventDelete(master.id, '2026-11-16', 'following');
    const afterFollowing = (await db.records.get(master.id)) as LifeRecord<CalendarEventPayload>;
    expect(afterFollowing.recurrence?.until).toBe('2026-11-15');
    expect(afterFollowing.deletedAt).toBeNull();

    // Delete entire series -> soft-deletes master
    await applyRecurringEventDelete(master.id, '2026-11-02', 'series');
    const afterSeries = (await db.records.get(master.id)) as LifeRecord<CalendarEventPayload>;
    expect(afterSeries.deletedAt).not.toBeNull();
  });

  it('saves scanned tables to valid WorkbookPayload spreadsheets and sets lab_research validationStatus', async () => {
    await resetDb();
    const scanRec = await createRecord<ScannedDocPayload>('scanned_doc', 'Lab Sheet Scan', {
      pages: [],
      combinedText: 'Sample | Moisture | Protein\nS-01 | 11.2 | 14.5\nS-02 | 10.8 | 15.1',
      engineUsed: 'tesseract-local',
      language: 'eng',
      avgConfidence: 94,
      requiresManualReview: false,
      manualReviewConfirmed: true,
      savedTargets: [],
    });

    const sheetRes = await saveScanToPlanadayTarget(scanRec, 'spreadsheet', {
      editedText: 'Sample | Moisture | Protein\nS-01 | 11.2 | 14.5\nS-02 | 10.8 | 15.1',
      logicalToday: '2026-11-28',
    });
    const wb = sheetRes.created.payload as { sheets?: Array<{ id: string; cells: Record<string, { raw: string }> }>; activeSheetId?: string };
    expect(Array.isArray(wb.sheets)).toBe(true);
    expect(wb.sheets?.length).toBe(1);
    expect(wb.activeSheetId).toBe(wb.sheets![0].id);
    expect(wb.sheets![0].cells['A1']?.raw).toBe('Sample');
    expect(wb.sheets![0].cells['B2']?.raw).toBe('11.2');

    const labRes = await saveScanToPlanadayTarget(scanRec, 'lab_research', {
      editedText: 'Verified bench calibration notes',
      logicalToday: '2026-11-28',
    });
    expect((labRes.created.payload as { validationStatus?: string }).validationStatus).toBe('draft');
  });

  it('isolates Trash strictly to the active workspace and renders accessible ToastStack with Undo', async () => {
    await resetDb();
    await updateSettings({
      operatingMode: 'offline-computer',
      workspaces: [
        { id: 'ws_personal', name: 'Personal', emoji: '📒', color: '#4f7a65' },
        { id: 'ws_lab', name: 'Lab', emoji: '🧪', color: '#3b6ea5' },
      ],
      activeWorkspaceId: 'ws_personal',
    });

    const personalTask = await createRecord<TaskPayload>('task', 'Personal Trash Task', { subtasks: [] }, { workspaceId: 'ws_personal' });
    const labTask = await createRecord<TaskPayload>('task', 'Lab Secret Trash Task', { subtasks: [] }, { workspaceId: 'ws_lab' });
    await softDeleteRecord(personalTask.id);
    await softDeleteRecord(labTask.id);

    let capturedTrashTitles: string[] = [];
    function Inspector() {
      const { ready, trashedRecords, pushToast } = useApp();
      if (!ready) return null;
      capturedTrashTitles = trashedRecords.map((r) => r.title);
      return (
        <>
          {/* Prompt 2.4.1A1 (OWNER-FIX-03): Undo is offered only for a change that was actually written. */}
          <button type="button" onClick={async () => {
            await createRecord<TaskPayload>('task', 'Toast subject', { subtasks: [] }, { workspaceId: 'ws_personal' });
            pushToast('Saved test toast', { canUndo: true, tone: 'ok' });
          }}>
            Fire Toast
          </button>
          <ToastStack />
        </>
      );
    }

    const container = document.body.appendChild(document.createElement('div'));
    const root = createRoot(container);
    const previousNotify = Object.getOwnPropertyDescriptor(document, 'ariaNotify');
    const announce = vi.fn(function (this: Document) {
      if (this !== document) throw new TypeError('Illegal invocation');
    });
    Object.defineProperty(document, 'ariaNotify', { configurable: true, value: announce });
    try {
      await act(async () => root.render(<AppProvider><Inspector /></AppProvider>));
      await act(async () => {
        await vi.waitFor(() => expect(container.querySelector('button')?.textContent).toBe('Fire Toast'));
      });
      // Workspace isolation check: ONLY personal trashed task appears in ws_personal!
      expect(capturedTrashTitles).toContain('Personal Trash Task');
      expect(capturedTrashTitles).not.toContain('Lab Secret Trash Task');

      // Toast region & Undo check
      await act(async () => {
        container.querySelector<HTMLButtonElement>('button')!.click();
      });
      const region = container.querySelector('[role="region"][aria-label="Notifications"]');
      expect(region).not.toBeNull();
      await act(async () => {
        await vi.waitFor(() => expect(region?.textContent).toContain('Saved test toast'));
      });
      expect(region?.querySelector('button[aria-label="Undo: Saved test toast"]')?.textContent).toBe('Undo');
      expect(announce).toHaveBeenCalledWith('Saved test toast. Undo available.');
      expect(announce.mock.contexts).toContain(document);
    } finally {
      await act(async () => root.unmount());
      if (previousNotify) Object.defineProperty(document, 'ariaNotify', previousNotify);
      else Reflect.deleteProperty(document, 'ariaNotify');
      container.remove();
      stopSyncDaemon();
    }
  });
});
