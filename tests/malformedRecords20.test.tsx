// Prompt 2.0 (KI-114-2): a malformed stored record must never blank the planner. It is kept apart (not deleted),
// reported without its contents, and repaired only by an explicit action. Covers validation, the full app shell, the
// Chores view, restore, a restart, the root recovery screen and per-item isolation. All values are synthetic fixtures.
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { AppProvider, useApp } from '../src/core/AppContext';
import { __resetAlarmAuthorityForTests, alarmIneligibility, reconcileAlarms, startAlarmAuthority } from '../src/core/alarmAuthority';
import { exportFullJsonBackup } from '../src/core/backup';
import { logicalTodayFor } from '../src/core/choreActions';
import { db, getOrInitSettings } from '../src/core/db';
import { partitionRenderableRecords, pendingOperationIssue, proposeRecordRepair, recordRenderIssue } from '../src/core/recordValidation';
import { createRecord, moveDamagedRecordToTrash, repairDamagedRecord, REPAIR_REVISION_LABEL } from '../src/core/repository';
import { restoreBackupFile } from '../src/core/restore';
import { stopSyncDaemon } from '../src/core/sync';
import type { ChorePayload, LifeRecord } from '../src/core/types';
import { AppRecoveryBoundary, IsolatedItem, sanitizeErrorDiagnostics } from '../src/components/Common/ErrorBoundaries';
import { ChoresView } from '../src/modules/plan/ChoresView';
import { FakeAndroidAlarms } from './helpers/fakeAndroidAlarms';

if (typeof HTMLDialogElement !== 'undefined') {
  HTMLDialogElement.prototype.showModal ??= function () { this.setAttribute('open', ''); };
  HTMLDialogElement.prototype.close ??= function () { this.removeAttribute('open'); this.dispatchEvent(new Event('close')); };
}

const NOW = '2026-11-20T08:00:00.000Z';
const choreBody = (extra: Partial<ChorePayload> = {}): ChorePayload => ({
  room: 'Kitchen', choreMode: 'after_completion', intervalDays: 7, difficulty: 2, checklist: [], linkedSupplies: [],
  nextDueDate: '2026-11-25', completions: [], ...extra,
} as ChorePayload);

function stored(id: string, type: string, payload: unknown, extra: Partial<LifeRecord> = {}): LifeRecord {
  return {
    id, workspaceId: 'ws_personal', type: type as LifeRecord['type'], title: `Item ${id}`, status: 'active', createdAt: NOW,
    updatedAt: NOW, deletedAt: null, tags: [], links: [], payload: payload as Record<string, unknown>, rev: 1, deviceId: 'dev_fixture',
    ...extra,
  };
}

/** The KI-114-2 trigger: a chore stored without its due date (as written by an older import). */
function choreWithoutDueDate(id = 'chore_broken'): LifeRecord {
  const payload = choreBody() as unknown as Record<string, unknown>;
  delete payload.nextDueDate;
  return stored(id, 'chore', payload, { title: 'Private chore title' });
}

const tick = (ms = 50) => act(async () => { await new Promise(resolve => setTimeout(resolve, ms)); });
async function until(container: HTMLElement, check: () => boolean, attempts = 80) {
  for (let i = 0; i < attempts && !check(); i++) await tick();
  return check();
}
const buttonByText = (root: ParentNode, text: string) =>
  Array.from(root.querySelectorAll('button')).find(button => button.textContent?.trim() === text) as HTMLButtonElement | undefined;

let roots: Array<{ root: Root; container: HTMLElement }> = [];
async function mount(node: React.ReactNode) {
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  roots.push({ root, container });
  await act(async () => { root.render(node); });
  return { container, unmount: async () => { await act(async () => root.unmount()); container.remove(); roots = roots.filter(item => item.root !== root); } };
}

beforeEach(async () => {
  await Promise.all(db.tables.map(table => table.clear()));
  const settings = await getOrInitSettings();
  await db.settings.put({ ...settings, onboardingCompleted: true, operatingMode: 'offline-computer' });
});

afterEach(async () => {
  for (const { root, container } of roots) {
    await act(async () => root.unmount());
    container.remove();
  }
  roots = [];
  stopSyncDaemon();
  vi.restoreAllMocks();
});

describe('Prompt 2.0 KI-114-2: validation', () => {
  it('finds a missing or invalid chore date and an invalid recurrence, and accepts valid and legacy forms', () => {
    expect(recordRenderIssue(choreWithoutDueDate())).toMatch(/due date/);
    expect(recordRenderIssue(stored('c2', 'chore', choreBody({ nextDueDate: '2026-02-31' })))).toMatch(/due date/);
    expect(recordRenderIssue(stored('c3', 'chore', choreBody({ lastCompletedDate: 'yesterday' } as Partial<ChorePayload>)))).toMatch(/chore date/);
    expect(recordRenderIssue(stored('c4', 'chore', choreBody(), { recurrence: { freq: 'hourly', interval: 1 } as unknown as LifeRecord['recurrence'] }))).toMatch(/recurrence/);
    expect(recordRenderIssue(stored('c5', 'chore', choreBody(), { recurrence: { freq: 'weekly', interval: 0 } as unknown as LifeRecord['recurrence'] }))).toMatch(/interval/);
    expect(recordRenderIssue(stored('e1', 'event', { startDate: 'not a date' }))).toMatch(/calendar date/);
    expect(recordRenderIssue(stored('t1', 'task', 'not an object'))).toMatch(/details/);
    expect(recordRenderIssue({ ...stored('t2', 'task', {}), updatedAt: 'never' })).toMatch(/timestamp/);
    expect(recordRenderIssue(null)).toBeTruthy();

    expect(recordRenderIssue(stored('ok1', 'chore', choreBody()))).toBeUndefined();
    // Legacy forms that older releases wrote are still accepted.
    expect(recordRenderIssue(stored('ok2', 'chore', choreBody({ lastCompletedDate: '', customReminderTime: '7:05' } as Partial<ChorePayload>)))).toBeUndefined();
    expect(recordRenderIssue(stored('ok3', 'event', { startDate: '2026-11-25', startTime: '9:00', endTime: '24:00' }))).toBeUndefined();
    expect(recordRenderIssue(stored('ok4', 'alarm', { time: '06:00', repeatDays: [1, 2] }))).toBeUndefined();
    // Trash only needs identity: a deleted damaged chore stays listable.
    expect(recordRenderIssue({ ...choreWithoutDueDate(), deletedAt: NOW })).toBeUndefined();
  });

  it('keeps every valid record, in order, and returns the same list when nothing is damaged', () => {
    const valid = [stored('a', 'task', {}), stored('b', 'chore', choreBody())];
    expect(partitionRenderableRecords(valid).usable).toBe(valid);
    const mixed = [valid[0], choreWithoutDueDate(), valid[1]];
    const { usable, quarantined } = partitionRenderableRecords(mixed);
    expect(usable.map(record => record.id)).toEqual(['a', 'b']);
    expect(quarantined).toEqual([{ record: mixed[1], issue: 'Missing or invalid chore due date.' }]);
  });

  it('proposes a repair that changes only the damaged fields, and refuses one that would need a person', () => {
    const broken = { ...choreWithoutDueDate(), payload: { ...choreWithoutDueDate().payload, snoozedUntil: 'soon', room: 'Hall' } };
    const repaired = proposeRecordRepair(broken, '2026-11-20', NOW)!;
    expect(repaired.payload).toMatchObject({ nextDueDate: '2026-11-20', room: 'Hall', intervalDays: 7 });
    expect(repaired.payload).not.toHaveProperty('snoozedUntil');
    expect(repaired.title).toBe('Private chore title');
    expect(recordRenderIssue(repaired)).toBeUndefined();
    expect(proposeRecordRepair({ ...broken, workspaceId: 'bad workspace!' }, '2026-11-20', NOW)).toBeNull();
    expect(proposeRecordRepair({ ...broken, id: '' }, '2026-11-20', NOW)).toBeNull();
  });

  it('reports errors without record contents, addresses, e-mail addresses or paths', () => {
    const error = new Error('Cannot read "Private chore title" for user owner@example.com at C:\\Users\\someone\\file.json via https://203.0.113.9:3000/api?token=abc123');
    const text = sanitizeErrorDiagnostics(error, 'View: chores', '\n    at ChoreCard (http://localhost/assets/x.js:1:1)\n    at ChoresView');
    expect(text).toContain('Area: View: chores');
    expect(text).toContain('Components: ChoreCard < ChoresView');
    for (const secret of ['Private chore title', 'owner@example.com', 'C:\\Users', 'abc123', '203.0.113.9']) expect(text).not.toContain(secret);
  });

  it('keeps arbitrary private record values out of copied diagnostics', () => {
    const error = new TypeError('Fictional case file violet notebook');
    error.name = 'SyntheticPrivateSurname';
    error.stack = 'Fictional case file violet notebook';
    const report = sanitizeErrorDiagnostics(error, 'Chores', 'at ChoreCard');
    expect(report).toMatch(/Area: Chores\nPlanaday [\d.]+\nError: Error\nComponents: ChoreCard/);
    expect(report).not.toContain('violet notebook');
    expect(report).not.toContain('SyntheticPrivateSurname');
    expect(sanitizeErrorDiagnostics(new RangeError('violet notebook'), 'Chores')).toContain('Error: RangeError');
  });
});

describe('Prompt 2.0 KI-114-2: the planner stays usable', () => {
  it('opens the full app with a malformed chore, survives a restart, and repairs it from Settings', async () => {
    const valid = await createRecord<ChorePayload>('chore', 'Water plants', choreBody());
    await db.records.put(choreWithoutDueDate());
    await db.records.put(stored('event_bad', 'event', { startDate: '31/12/2026' }));
    const today = logicalTodayFor(await getOrInitSettings());

    let app = await mount(<App />);
    expect(await until(app.container, () => Boolean(app.container.querySelector('[data-testid="damaged-items-banner"]')))).toBe(true);
    expect(app.container.querySelector('.dp-sidebar')).toBeTruthy();
    expect(app.container.querySelector('[data-testid="app-recovery"]')).toBeNull();
    expect(app.container.querySelector('[data-testid="damaged-items-banner"]')!.textContent).toContain('2 item(s)');

    // Restart with the malformed records still stored.
    await app.unmount();
    app = await mount(<App />);
    expect(await until(app.container, () => Boolean(app.container.querySelector('[data-testid="damaged-items-banner"]')))).toBe(true);

    // Recovery navigation: the banner opens the repair list in Settings.
    await act(async () => { buttonByText(app.container.querySelector('[data-testid="damaged-items-banner"]')!, 'Review')!.click(); });
    expect(await until(app.container, () => app.container.querySelectorAll('[data-testid="damaged-record"]').length === 2)).toBe(true);
    const panel = app.container.querySelector('[data-testid="record-repair-panel"]')!;
    expect(panel.textContent).toContain('Missing or invalid chore due date.');
    expect(panel.textContent).not.toContain('Private chore title');

    const choreRow = Array.from(panel.querySelectorAll('[data-testid="damaged-record"]')).find(row => row.textContent?.includes('chore_broken'))!;
    await act(async () => { buttonByText(choreRow, 'Repair')!.click(); });
    expect(await until(app.container, () => app.container.querySelectorAll('[data-testid="damaged-record"]').length === 1)).toBe(true);
    const repaired = await db.records.get('chore_broken');
    expect((repaired?.payload as ChorePayload).nextDueDate).toBe(today);
    expect(repaired?.rev).toBe(2);
    const kept = await db.revisions.where('recordId').equals('chore_broken').toArray();
    expect(kept.some(rev => rev.label === REPAIR_REVISION_LABEL && rev.content.includes('Private chore title'))).toBe(true);
    expect((await db.outbox.where('recordId').equals('chore_broken').toArray()).every(op => !pendingOperationIssue(op))).toBe(true);
    expect(await db.records.get(valid.id)).toBeTruthy();
  });

  it('shows the valid chores and leaves out a malformed one in the Chores view, then shows it once corrected', async () => {
    await createRecord<ChorePayload>('chore', 'Water plants', choreBody());
    await db.records.put(choreWithoutDueDate());
    function ReadyGate({ children }: { children: React.ReactNode }) {
      const { ready } = useApp();
      return ready ? <>{children}</> : null;
    }
    const view = await mount(<AppProvider><ReadyGate><ChoresView /></ReadyGate></AppProvider>);
    expect(await until(view.container, () => Boolean(view.container.textContent?.includes('Water plants')))).toBe(true);
    expect(view.container.textContent).not.toContain('Private chore title');

    await repairDamagedRecord('chore_broken', '2026-11-20');
    expect(await until(view.container, () => Boolean(view.container.textContent?.includes('Private chore title')))).toBe(true);
    expect(view.container.textContent).toContain('Water plants');
  });

  it('repairs a minimal chore into one the Advanced Chores view shows, and shows a chore without a schedule type', async () => {
    // Found in the packaged 5.1.1 acceptance: a chore holding only a room and an interval was repaired to a valid due
    // date, but its card still failed in Advanced mode because the schedule type was missing.
    const settings = await getOrInitSettings();
    await db.settings.put({ ...settings, interfaceMode: 'advanced' });
    await db.records.put(stored('chore_minimal', 'chore', { room: 'Hall', intervalDays: 7 }, { title: 'Minimal chore' }));
    const legacy = choreBody() as unknown as Record<string, unknown>;
    delete legacy.choreMode;
    delete legacy.room;
    await db.records.put(stored('chore_legacy', 'chore', legacy, { title: 'Legacy chore' }));
    expect(recordRenderIssue(stored('chore_mode', 'chore', choreBody({ choreMode: 5 as never })))).toBe('Invalid chore schedule type.');
    function ReadyGate({ children }: { children: React.ReactNode }) {
      const { ready } = useApp();
      return ready ? <>{children}</> : null;
    }
    const view = await mount(<AppProvider><ReadyGate><ChoresView /></ReadyGate></AppProvider>);
    expect(await until(view.container, () => Boolean(view.container.textContent?.includes('Legacy chore')))).toBe(true);
    expect(view.container.textContent).not.toContain('Minimal chore');
    expect(view.container.querySelector('[data-testid="record-error"]')).toBeNull();

    await repairDamagedRecord('chore_minimal', '2026-11-20');
    expect(await until(view.container, () => Boolean(view.container.textContent?.includes('Minimal chore')))).toBe(true);
    expect(view.container.querySelector('[data-testid="record-error"]')).toBeNull();
    expect((await db.records.get('chore_minimal'))?.payload).toMatchObject({
      room: 'Hall', intervalDays: 7, nextDueDate: '2026-11-20', choreMode: 'after_completion', checklist: [], linkedSupplies: [], completions: [],
    });
  });

  it('moves a damaged item to Trash only on request, in a form other devices accept', async () => {
    await db.records.put(choreWithoutDueDate());
    const trashed = await moveDamagedRecordToTrash('chore_broken', '2026-11-20');
    expect(trashed?.deletedAt).toBeTruthy();
    expect(recordRenderIssue(trashed)).toBeUndefined();
    const [op] = await db.outbox.where('recordId').equals('chore_broken').toArray();
    expect(pendingOperationIssue(op)).toBeUndefined();
    expect((await db.revisions.where('recordId').equals('chore_broken').toArray()).some(rev => rev.label === REPAIR_REVISION_LABEL)).toBe(true);
  });

  it('a restored backup reports a malformed record, leaves it out and restores the rest', async () => {
    await createRecord<ChorePayload>('chore', 'Water plants', choreBody());
    const backup = JSON.parse(await exportFullJsonBackup()) as { records: LifeRecord[] };
    backup.records.push(choreWithoutDueDate());
    await Promise.all(db.tables.filter(table => table.name !== 'settings').map(table => table.clear()));
    const { report } = await restoreBackupFile(new Blob([JSON.stringify(backup)]), { categories: ['records'] });
    expect(report.invalidEntries).toEqual(expect.arrayContaining([{ kind: 'record', ref: 'chore_broken', reason: 'Missing or invalid chore due date.' }]));
    expect(await db.records.get('chore_broken')).toBeUndefined();
    expect((await db.records.toArray()).map(record => record.title)).toContain('Water plants');
  });

  it('a damaged alarm stays quiet and does not stop the other alarms from being scheduled', async () => {
    const android = new FakeAndroidAlarms();
    android.install();
    __resetAlarmAuthorityForTests();
    startAlarmAuthority();
    try {
      const settings = await getOrInitSettings();
      await db.settings.put({ ...settings, notificationsEnabled: true, notificationPrefs: { ...settings.notificationPrefs, enabled: true, notifyAlarms: true } });
      const good = await createRecord('alarm', 'Good', { time: '06:00', enabled: true, scheduleType: 'recurring', repeatDays: [0, 1, 2, 3, 4, 5, 6], snoozeMin: 9 });
      await db.records.put(stored('alarm_bad', 'alarm', 'damaged'));
      await reconcileAlarms();
      expect(alarmIneligibility(await db.records.get('alarm_bad'), await getOrInitSettings())).toBe('damaged');
      expect(android.isArmed(good.id)).toBe(true);
      expect(android.wouldAlert('alarm_bad')).toBe(false);
    } finally {
      android.uninstall();
      __resetAlarmAuthorityForTests();
    }
  });
});

describe('Prompt 2.0 KI-114-2: error boundaries', () => {
  it('contains one failing list item and keeps the others', async () => {
    const Boom = () => { throw new Error('item render failure'); };
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const view = await mount(
      <ul>
        {['one', 'two', 'three'].map(name => (
          <IsolatedItem key={name} area="Test item" label={name} render={() => (name === 'two' ? <Boom /> : <li>{name} item</li>)} />
        ))}
      </ul>,
    );
    expect(view.container.textContent).toContain('one item');
    expect(view.container.textContent).toContain('three item');
    expect(view.container.querySelectorAll('[data-testid="record-error"]')).toHaveLength(1);
    expect(view.container.textContent).toContain('two could not be shown');
  });

  it('shows the recovery screen with a backup and a damaged-item check when the whole app fails', async () => {
    await db.records.put(choreWithoutDueDate());
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    let fail = true;
    const Fragile = () => {
      if (fail) throw new Error('start-up failure in "Private chore title"');
      return <span>recovered</span>;
    };
    const view = await mount(<AppRecoveryBoundary><Fragile /></AppRecoveryBoundary>);
    const screen = view.container.querySelector('[data-testid="app-recovery"]')!;
    expect(screen).toBeTruthy();
    expect(screen.textContent).not.toContain('Private chore title');
    expect(buttonByText(screen, 'Download full backup')).toBeTruthy();
    expect(errors).toHaveBeenCalled();

    await act(async () => { buttonByText(screen, 'Check for damaged items')!.click(); });
    expect(await until(view.container, () => Boolean(view.container.textContent?.includes('1 damaged')))).toBe(true);
    expect(view.container.textContent).toContain('chore: Missing or invalid chore due date.');

    fail = false;
    await act(async () => { buttonByText(view.container, 'Try again')!.click(); });
    expect(view.container.textContent).toContain('recovered');
  });
});
