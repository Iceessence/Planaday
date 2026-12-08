// Prompt 2.4.1A2 (interaction audit reliability supplement): the audit removes what it created, controls the clock it
// runs at, and rings an alarm on purpose. These tests run the page functions of scripts/lib/workflowProbe.mjs against
// an in-memory IndexedDB with the application's store layout, and the clock script in a separate VM context, so the
// test runner's own Date is never replaced.
import 'fake-indexeddb/auto';
import vm from 'node:vm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  auditClockScript, auditSampleState, dismissRingingAlarm, plantRingingAlarm, ringingAlarmOpen, sweepAuditSamples, waitForRingingAlarm,
// @ts-expect-error JavaScript module without type declarations.
} from '../scripts/lib/workflowProbe.mjs';
// @ts-expect-error JavaScript module without type declarations.
import { ALARM_RING_CONFIGS, AUDIT_MARKERS, WORKFLOW_CONFIGS, clockInstant } from '../scripts/interaction-audit.mjs';

const MARKERS = ['Audit sample', 'Audit ringing alarm'];
const DB = 'dayplana-v2';
const STORES: Record<string, string> = {
  records: 'id', blobs: 'hash', outbox: 'opId', undoStack: 'id', redoStack: 'id', revisions: 'id', timeLedger: 'id',
  settings: 'id', syncConflicts: 'id', drafts: 'key', searchIndex: 'recordId',
};

type Row = Record<string, unknown>;
const open = () => new Promise<IDBDatabase>((resolve, reject) => {
  const request = indexedDB.open(DB, 1);
  request.onupgradeneeded = () => { for (const [name, keyPath] of Object.entries(STORES)) request.result.createObjectStore(name, { keyPath }); };
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
async function put(store: string, rows: Row[]) {
  const db = await open();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([store], 'readwrite');
    for (const row of rows) tx.objectStore(store).put(row);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}
async function all(store: string): Promise<Row[]> {
  const db = await open();
  const rows = await new Promise<Row[]>((resolve, reject) => {
    const request = db.transaction([store], 'readonly').objectStore(store).getAll();
    request.onsuccess = () => resolve(request.result as Row[]);
    request.onerror = () => reject(request.error);
  });
  db.close();
  return rows;
}
const deleteDb = () => new Promise<void>(resolve => { const r = indexedDB.deleteDatabase(DB); r.onsuccess = () => resolve(); r.onerror = () => resolve(); r.onblocked = () => resolve(); });

const record = (id: string, type: string, title: string, extra: Row = {}): Row => ({
  id, type, title, workspaceId: 'w', status: 'active', createdAt: '2026-12-08T06:00:00.000Z', updatedAt: '2026-12-08T06:00:00.000Z',
  deletedAt: null, tags: [], links: [], payload: {}, rev: 1, ...extra,
});
const diaryOriginal = record('diary-today', 'diary', 'Tuesday', { payload: { text: 'Walked to the market.' } });
const fixtureAlarm = record('alarm-wake', 'alarm', 'Wake up', { payload: { time: '11:00', enabled: true, scheduleType: 'recurring', repeatDays: [0, 1, 2, 3, 4, 5, 6], challenge: 'math', volumeRampSec: 30 } });

describe('interaction audit fixture cleanup (2.4.1A2)', () => {
  beforeEach(async () => {
    await deleteDb();
    localStorage.clear();
    sessionStorage.clear();
    await put('records', [
      diaryOriginal, fixtureAlarm, record('task-1', 'task', 'Water the plants'),
      record('sample-alarm', 'alarm', 'Audit sample alarms', { payload: { time: '19:03', enabled: true } }),
      record('sample-timer', 'timer', 'Audit sample timers', { payload: { durationSec: 1500, targetEndMs: Date.now() + 1_500_000 } }),
      record('sample-card', 'kanban_card', 'Audit sample kanban'),
      record('undone-task', 'task', 'Audit sample tasks', { deletedAt: '2026-12-08T06:01:00.000Z' }),
    ]);
  });
  afterEach(async () => { await deleteDb(); });

  it('finds the sample alarm, the running sample timer and the other records the audit could not undo', async () => {
    // The audit updated the fixture's diary entry for the day (Diary saves into it) and left a draft behind.
    await put('records', [{ ...diaryOriginal, payload: { text: 'Walked to the market. Audit sample diary' } }]);
    await put('drafts', [{ key: 'draft:new:kanban', recordId: null, text: 'Audit sample kanban' }]);
    const state = await auditSampleState({ markers: MARKERS });
    expect(state.records.map((r: Row) => `${r.type}:${r.title}`).sort()).toEqual(['alarm:Audit sample alarms', 'diary:Tuesday', 'kanban_card:Audit sample kanban', 'timer:Audit sample timers']);
    expect(state.drafts).toBe(1);
    expect(state.settings).toEqual([]);
    expect(state.storage).toEqual([]);
  });

  it('removes them, restores the fixture version of an updated record and removes the entries that refer to them', async () => {
    await put('records', [{ ...diaryOriginal, payload: { text: 'Walked to the market. Audit sample diary' } }]);
    await put('outbox', [{ opId: 'op-1', recordId: 'sample-alarm' }, { opId: 'op-2', recordId: 'task-1' }]);
    await put('searchIndex', [{ recordId: 'sample-timer', tokens: ['audit', 'sample', 'timers'] }, { recordId: 'task-1', tokens: ['water'] }]);
    await put('timeLedger', [{ id: 'ledger-1', linkedRecordId: 'sample-timer' }]);
    await put('undoStack', [{ id: 'u-1', label: 'Created "Audit sample tasks"' }]);
    await put('drafts', [{ key: 'draft:new:kanban', recordId: null, text: 'Audit sample kanban' }]);

    const swept = await sweepAuditSamples({ markers: MARKERS, originals: [diaryOriginal] });
    expect(swept.removed.sort()).toEqual(['alarm:Audit sample alarms', 'kanban_card:Audit sample kanban', 'task:Audit sample tasks', 'timer:Audit sample timers']);
    expect(swept.restored).toEqual(['diary:Tuesday']);
    expect(swept.related).toEqual({ outbox: 1, undoStack: 1, timeLedger: 1, drafts: 1, searchIndex: 1 });

    const after = await auditSampleState({ markers: MARKERS });
    expect(after).toEqual({ records: [], drafts: 0, settings: [], storage: [], visible: null });
    const records = await all('records');
    expect(records.map(r => r.id).sort()).toEqual(['alarm-wake', 'diary-today', 'task-1']);
    expect(records.find(r => r.id === 'diary-today')).toEqual(diaryOriginal);
    expect((await all('outbox')).map(r => r.opId)).toEqual(['op-2']);
    expect((await all('searchIndex')).map(r => r.recordId)).toEqual(['task-1']);
  });

  it('reports what it may not touch: settings and local storage that carry a marker stay and count as left behind', async () => {
    await put('settings', [{ id: 'app-settings', quickNote: 'Audit sample quick_glance' }]);
    localStorage.setItem('planaday.recent', '["Audit sample spaces"]');
    const swept = await sweepAuditSamples({ markers: MARKERS });
    expect(swept.related.settings).toBeUndefined();
    const after = await auditSampleState({ markers: MARKERS });
    expect(after.settings).toEqual(['app-settings']);
    expect(after.storage).toEqual(['planaday.recent']);
  });

  it('finds visible sample text only when asked', async () => {
    document.body.innerHTML = '<p>Started timer: Audit sample timers (25m)</p>';
    expect((await auditSampleState({ markers: MARKERS })).visible).toBeNull();
    expect((await auditSampleState({ markers: MARKERS, visible: true })).visible).toBe('Audit sample');
    document.body.innerHTML = '';
  });
});

describe('interaction audit controlled clock (2.4.1A2)', () => {
  const context = (stored: string | null) => vm.createContext({ sessionStorage: { getItem: () => stored } });

  it('runs Date from the chosen instant at the real rate and leaves explicit dates alone', () => {
    const offset = Date.UTC(2027, 2, 14, 9, 59, 30) - Date.now();
    const page = context(null);
    vm.runInContext(auditClockScript(offset), page);
    const now = vm.runInContext('Date.now()', page) as number;
    expect(Math.abs(now - Date.UTC(2027, 2, 14, 9, 59, 30))).toBeLessThan(1000);
    expect(Math.abs((vm.runInContext('new Date().getTime()', page) as number) - now)).toBeLessThan(1000);
    expect(vm.runInContext('new Date(0).toISOString()', page)).toBe('1970-01-01T00:00:00.000Z');
    expect(vm.runInContext('new Date(2027, 0, 2, 3, 4).getMinutes()', page)).toBe(4);
    expect(vm.runInContext('new Date() instanceof Date && typeof Date() === "string"', page)).toBe(true);
    expect(vm.runInContext('Date.UTC(2027, 0, 1) === 1798761600000 && Date.parse("2027-01-01T00:00:00Z") === 1798761600000', page)).toBe(true);
    expect(vm.runInContext('Date.__auditClock.base', page)).toBe(offset);
  });

  it('takes the tab\'s own offset when the ringing stage stored one, and installs once', () => {
    const page = context('60000');
    vm.runInContext(auditClockScript(5_000_000), page);
    vm.runInContext(auditClockScript(9_000_000), page);
    expect(vm.runInContext('Date.__auditClock.offset', page)).toBe(60_000);
    expect(Math.abs((vm.runInContext('Date.now()', page) as number) - (Date.now() + 60_000))).toBeLessThan(1000);
  });
});

describe('interaction audit --clock instant (2.4.1A2)', () => {
  it('reads an instant with a zone as given and a wall-clock time in the audit\'s time zone', () => {
    expect(new Date(clockInstant('2026-12-08T14:59:30Z')).toISOString()).toBe('2026-12-08T14:59:30.000Z');
    expect(new Date(clockInstant('2026-12-08T06:59:30-08:00')).toISOString()).toBe('2026-12-08T14:59:30.000Z');
    expect(new Date(clockInstant('2026-12-08T06:59:30', 'America/Los_Angeles')).toISOString()).toBe('2026-12-08T14:59:30.000Z');
    expect(new Date(clockInstant('2026-12-08T23:59:30', 'Europe/Berlin')).toISOString()).toBe('2026-12-08T22:59:30.000Z');
    expect(new Date(clockInstant('2026-12-08T06:59', 'UTC')).toISOString()).toBe('2026-12-08T06:59:00.000Z');
  });

  it('resolves daylight-saving gaps forward and repeated hours to the first, as the application\'s Date does', () => {
    expect(new Date(clockInstant('2027-03-14T02:30:00', 'America/Los_Angeles')).toISOString()).toBe('2027-03-14T10:30:00.000Z');
    expect(new Date(clockInstant('2026-11-01T01:30:00', 'America/Los_Angeles')).toISOString()).toBe('2026-11-01T08:30:00.000Z');
    expect(new Date(clockInstant('2027-03-14T01:59:30', 'America/Los_Angeles')).toISOString()).toBe('2027-03-14T09:59:30.000Z');
  });

  it('refuses anything else', () => {
    expect(() => clockInstant('tomorrow morning')).toThrow(/--clock/);
    expect(() => clockInstant('2026-13-45T99:00:00Z')).toThrow(/--clock/);
  });
});

describe('interaction audit coverage of the ringing stage (2.4.1A2)', () => {
  it('rings an alarm in one workflow configuration of each delivered presentation mode', () => {
    expect(ALARM_RING_CONFIGS.every((label: string) => WORKFLOW_CONFIGS.includes(label))).toBe(true);
    expect(new Set(ALARM_RING_CONFIGS.map((label: string) => label.split('@')[0]))).toEqual(new Set(['phone', 'simple', 'advanced', 'game_menu', 'computer']));
    expect(AUDIT_MARKERS).toEqual(MARKERS);
  });
});

describe('interaction audit ringing alarm (2.4.1A2)', () => {
  const box = { width: 300, height: 200, top: 10, left: 10, right: 310, bottom: 210, x: 10, y: 10, toJSON() { return this; } };
  const original = Element.prototype.getBoundingClientRect;
  beforeEach(async () => {
    await deleteDb();
    sessionStorage.clear();
    await put('records', [fixtureAlarm]);
    Element.prototype.getBoundingClientRect = () => box as DOMRect;
  });
  afterEach(async () => {
    Element.prototype.getBoundingClientRect = original;
    vi.useRealTimers();
    document.body.innerHTML = '';
    await deleteDb();
  });

  it('plants an alarm for the next whole minute and moves the clock to just before it', async () => {
    vi.useFakeTimers({ now: new Date(2026, 11, 8, 6, 59, 30), toFake: ['Date'] });
    const planted = await plantRingingAlarm({ id: 'audit-ringing-alarm', title: 'Audit ringing alarm', leadMs: 12_000 });
    // 06:59:30 + 13 s rounds up to 07:00; the clock moves 18 s forward, to 06:59:48.
    expect(planted.time).toBe('07:00');
    expect(planted.target).toBe(new Date(2026, 11, 8, 7, 0, 0).getTime());
    expect(planted.jumpMs).toBe(18_000);
    expect(sessionStorage.getItem('planaday-audit-clock-offset')).toBe('18000');
    const alarm = (await all('records')).find(r => r.id === 'audit-ringing-alarm') as Row & { payload: Row };
    expect(alarm).toMatchObject({ type: 'alarm', title: 'Audit ringing alarm', status: 'active', deletedAt: null, workspaceId: 'w' });
    expect(alarm.payload).toMatchObject({ time: '07:00', enabled: true, scheduleType: 'recurring', challenge: 'none', volumeRampSec: 0, skipNext: false });
  });

  it('never moves the clock backwards, even a second before a minute', async () => {
    vi.useFakeTimers({ now: new Date(2026, 11, 8, 23, 59, 59), toFake: ['Date'] });
    const planted = await plantRingingAlarm({ id: 'audit-ringing-alarm', title: 'Audit ringing alarm', leadMs: 12_000 });
    expect(planted.time).toBe('00:01');
    expect(planted.jumpMs).toBeGreaterThan(0);
  });

  it('sees the ringing dialog, keeps it through Back, and closes it with Dismiss', async () => {
    document.body.innerHTML = '<div role="dialog" aria-modal="true"><h3>⏰ Audit ringing alarm</h3><button>😴 Snooze +9m</button><button>Dismiss &amp; Open Today</button></div>';
    document.querySelectorAll('button')[1].addEventListener('click', () => { document.body.innerHTML = ''; location.hash = '#view/today'; });
    const seen = await waitForRingingAlarm({ title: 'Audit ringing alarm', timeoutMs: 500 });
    expect(seen).toMatchObject({ rang: true, heading: '⏰ Audit ringing alarm', role: 'dialog', buttons: ['😴 Snooze +9m', 'Dismiss & Open Today'] });
    expect(ringingAlarmOpen({ title: 'Audit ringing alarm' })).toBe(true);
    const dismissed = await dismissRingingAlarm({ title: 'Audit ringing alarm', settleMs: 5 });
    expect(dismissed).toMatchObject({ clicked: true, label: 'Dismiss & Open Today', stillOpen: false, hash: '#view/today' });
  });

  it('negative control: reports an alarm that never rang', async () => {
    const seen = await waitForRingingAlarm({ title: 'Audit ringing alarm', timeoutMs: 300 });
    expect(seen.rang).toBe(false);
    expect((await dismissRingingAlarm({ title: 'Audit ringing alarm', settleMs: 5 })).clicked).toBe(false);
  });
});
