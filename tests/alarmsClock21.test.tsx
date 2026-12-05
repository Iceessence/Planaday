// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db, getOrInitSettings, saveDevicePrefs } from '../src/core/db';
import { createRecord, softDeleteRecord, updateRecord } from '../src/core/repository';
import { AppProvider } from '../src/core/AppContext';
import { TimeSuiteView } from '../src/modules/time/TimeSuiteView';
import {
  createDefaultAlarmDraft,
  validateAlarmDraft,
} from '../src/modules/time/AlarmEditorSheet';
import { PHONE_MODULE_MATRIX } from '../src/core/phoneModeMatrix';
import { __resetBackNavigationForTests, handleBack } from '../src/core/backNavigation';
import * as alarmAuthority from '../src/core/alarmAuthority';

let host: HTMLDivElement | null = null;
let root: Root | null = null;

function patchDialogForJsdom() {
  if (typeof HTMLDialogElement !== 'undefined' && !HTMLDialogElement.prototype.showModal) {
    HTMLDialogElement.prototype.showModal = function showModal() {
      this.setAttribute('open', '');
    };
  }
  if (typeof HTMLDialogElement !== 'undefined' && !HTMLDialogElement.prototype.close) {
    HTMLDialogElement.prototype.close = function close() {
      this.removeAttribute('open');
      this.dispatchEvent(new Event('close'));
    };
  }
}

async function flush(ms = 80) {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
}

async function setInput(el: HTMLInputElement, value: string, blur = false) {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    setter?.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    if (blur) el.dispatchEvent(new FocusEvent('blur', { bubbles: true }));
  });
}

function findInputByLabel(container: HTMLElement, text: string): HTMLInputElement {
  const lbl = [...container.querySelectorAll('label')].find((l) => l.textContent?.trim() === text);
  if (lbl?.htmlFor) {
    const el = document.getElementById(lbl.htmlFor) as HTMLInputElement | null;
    if (el) return el;
  }
  const direct = container.querySelector<HTMLInputElement>(`[aria-label="${text}"]`);
  if (!direct) throw new Error(`Could not find input labeled "${text}"`);
  return direct;
}

beforeEach(async () => {
  patchDialogForJsdom();
  __resetBackNavigationForTests();
  await db.records.clear();
  await db.outbox.clear();
  await db.settings.clear();
  await getOrInitSettings();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  if (root) {
    await act(async () => { root!.unmount(); });
  }
  root = null;
  host?.remove();
  host = null;
  __resetBackNavigationForTests();
  vi.restoreAllMocks();
});

describe('Prompt 2.1 Checkpoint E — Alarms & Clock redesign', () => {
  it('renders SegmentedTabs for Alarms, Clock, Timers, Stopwatch, Focus with no Bedtime tab', async () => {
    expect(PHONE_MODULE_MATRIX.clock.scope.toLowerCase()).not.toContain('bedtime');

    await act(async () => {
      root!.render(
        <AppProvider>
          <TimeSuiteView initialTab="alarms" />
        </AppProvider>,
      );
    });
    await flush(140);

    const tabs = [...host!.querySelectorAll<HTMLButtonElement>('[role="tab"]')].map((b) => b.dataset.tab);
    expect(tabs).toEqual(['alarms', 'clock', 'timers', 'stopwatch', 'focus']);
    expect(host!.textContent?.toLowerCase()).not.toContain('bedtime');

    // Focus tab holds Pomodoro Studio, Ambient Soundscapes & Interval Builder
    const focusTab = host!.querySelector<HTMLButtonElement>('[role="tab"][data-tab="focus"]')!;
    await act(async () => { focusTab.click(); });
    await flush(80);
    expect(host!.querySelector('[data-testid="focus-tab-panel"]')?.textContent).toContain('Pomodoro Studio');
    expect(host!.querySelector('[data-testid="focus-tab-panel"]')?.textContent).toContain('Offline Ambient Soundscapes Mixer');
    expect(host!.querySelector('[data-testid="focus-tab-panel"]')?.textContent).toContain('Multi-Step Interval Builder');
  });

  it('toggles an alarm switch without opening AlarmEditorSheet', async () => {
    const alarm = await createRecord('alarm', 'Weekday Wake', {
      time: '06:45',
      profile: 'Workday',
      enabled: true,
      scheduleType: 'recurring',
      repeatDays: [1, 2, 3, 4, 5],
      challenge: 'none',
      volumeRampSec: 15,
      snoozeMin: 9,
      maxSnoozes: 3,
    });

    await act(async () => {
      root!.render(
        <AppProvider>
          <TimeSuiteView initialTab="alarms" />
        </AppProvider>,
      );
    });
    await flush(140);

    const toggle = host!.querySelector<HTMLButtonElement>('button[role="switch"][aria-label="Enable Weekday Wake"]')!;
    expect(toggle).not.toBeNull();
    expect(toggle.getAttribute('aria-checked')).toBe('true');

    await act(async () => { toggle.click(); });
    await flush(120);

    expect(host!.querySelector('dialog[open]')).toBeNull();
    expect((await db.records.get(alarm.id))?.payload).toMatchObject({ enabled: false });
    expect(host!.querySelector(`[data-testid="alarm-card-${alarm.id}"]`)?.textContent).toContain('Paused');
  });

  it('edits local draft without keystroke writes, validates recurrence & past dates, and replaces schedule once on Save', async () => {
    // Pure validation checks
    const recurringEmpty = createDefaultAlarmDraft({
      logicalToday: '2026-12-06',
      defaultRingtone: 'sunrise_harp',
      defaultRampSec: 15,
      defaultSnoozeMin: 9,
    });
    recurringEmpty.repeatDays = [];
    expect(validateAlarmDraft(recurringEmpty, new Date('2026-12-06T10:00:00'))).toContain('at least one day');

    const pastOnce = createDefaultAlarmDraft({
      logicalToday: '2026-12-06',
      defaultRingtone: 'sunrise_harp',
      defaultRampSec: 15,
      defaultSnoozeMin: 9,
    });
    pastOnce.scheduleType = 'once';
    pastOnce.scheduleDate = '2026-12-05';
    pastOnce.time = '08:00';
    expect(validateAlarmDraft(pastOnce, new Date('2026-12-06T10:00:00'))).toContain('future date and time');

    const alarm = await createRecord('alarm', 'Morning Run', {
      time: '07:00',
      profile: 'Workday',
      enabled: true,
      scheduleType: 'recurring',
      repeatDays: [1, 3, 5],
      challenge: 'none',
      volumeRampSec: 15,
      snoozeMin: 9,
      maxSnoozes: 3,
    });

    await act(async () => {
      root!.render(
        <AppProvider>
          <TimeSuiteView initialTab="alarms" />
        </AppProvider>,
      );
    });
    await flush(160);

    // Count DB updates during draft editing
    const reconcileSpy = vi.spyOn(alarmAuthority, 'reconcileAlarms');
    const cardBtn = host!.querySelector<HTMLButtonElement>(`[data-testid="alarm-card-${alarm.id}"] .dp-alarm-card-main`)!;
    await act(async () => { cardBtn.click(); });
    await flush(80);
    expect(host!.querySelector('dialog[open]')).not.toBeNull();

    // Edit label and time in local draft -> MUST NOT write to DB or reschedule yet
    const beforeUpdatedAt = (await db.records.get(alarm.id))?.updatedAt;
    reconcileSpy.mockClear();
    await setInput(findInputByLabel(host!, 'Alarm label'), 'Sunrise Run');
    await setInput(findInputByLabel(host!, 'Alarm time'), '06:30');
    await flush(80);
    expect((await db.records.get(alarm.id))?.title).toBe('Morning Run');
    expect((await db.records.get(alarm.id))?.updatedAt).toBe(beforeUpdatedAt);
    expect(reconcileSpy).not.toHaveBeenCalled();

    // Unselect all days -> Save must be refused with validation error
    for (const day of ['Mon', 'Wed', 'Fri']) {
      const btn = [...host!.querySelectorAll<HTMLButtonElement>('[aria-label="Repeat weekdays"] button')].find(
        (b) => b.textContent?.trim() === day,
      )!;
      await act(async () => { btn.click(); });
    }
    await act(async () => { host!.querySelector<HTMLButtonElement>('[data-testid="alarm-editor-save"]')!.click(); });
    await flush(80);
    expect(host!.querySelector('[data-testid="alarm-editor-error"]')?.textContent).toContain('at least one day');
    expect((await db.records.get(alarm.id))?.title).toBe('Morning Run');

    // Re-select Mon & Thu and save once
    const monBtn = [...host!.querySelectorAll<HTMLButtonElement>('[aria-label="Repeat weekdays"] button')].find(
      (b) => b.textContent?.trim() === 'Mon',
    )!;
    const thuBtn = [...host!.querySelectorAll<HTMLButtonElement>('[aria-label="Repeat weekdays"] button')].find(
      (b) => b.textContent?.trim() === 'Thu',
    )!;
    await act(async () => { monBtn.click(); thuBtn.click(); });
    await act(async () => { host!.querySelector<HTMLButtonElement>('[data-testid="alarm-editor-save"]')!.click(); });
    await flush(180);

    expect(host!.querySelector('dialog[open]')).toBeNull();
    const updated = await db.records.get(alarm.id);
    expect(updated?.title).toBe('Sunrise Run');
    expect(updated?.payload).toMatchObject({ time: '06:30', repeatDays: [1, 4], enabled: true });
    // Exactly one alarm record (no duplicate)
    expect(await db.records.where('type').equals('alarm').count()).toBe(1);
    expect(reconcileSpy.mock.calls.length).toBeLessThanOrEqual(1);
  });

  it('protects dirty drafts on Back/Cancel with ConfirmSheet, and discards on confirm', async () => {
    const alarm = await createRecord('alarm', 'Guard Me', {
      time: '08:00',
      profile: 'Workday',
      enabled: true,
      scheduleType: 'recurring',
      repeatDays: [1, 2, 3, 4, 5],
      challenge: 'none',
      volumeRampSec: 15,
      snoozeMin: 9,
      maxSnoozes: 3,
    });

    await act(async () => {
      root!.render(
        <AppProvider>
          <TimeSuiteView initialTab="alarms" />
        </AppProvider>,
      );
    });
    await flush(140);

    await act(async () => {
      host!.querySelector<HTMLButtonElement>(`[data-testid="alarm-card-${alarm.id}"] .dp-alarm-card-main`)!.click();
    });
    await flush(80);
    await setInput(findInputByLabel(host!, 'Alarm label'), 'Edited Unsaved');
    await flush(40);

    // Pressing Back while dirty opens ConfirmSheet instead of losing edits
    await act(async () => { expect(handleBack()).toBe(true); });
    await flush(80);
    expect(host!.textContent).toContain('Discard alarm changes?');

    // Keep Editing returns to editor with unsaved draft intact
    const keepBtn = [...host!.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === 'Keep Editing')!;
    await act(async () => { keepBtn.click(); });
    await flush(60);
    expect(findInputByLabel(host!, 'Alarm label').value).toBe('Edited Unsaved');

    // Cancel -> Discard closes without writing
    const cancelBtn = [...host!.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === 'Cancel')!;
    await act(async () => { cancelBtn.click(); });
    await flush(60);
    const discardBtn = [...host!.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === 'Discard')!;
    await act(async () => { discardBtn.click(); });
    await flush(80);

    expect(host!.querySelector('dialog[open]')).toBeNull();
    expect((await db.records.get(alarm.id))?.title).toBe('Guard Me');
  });

  it('warns on concurrent sync updates without overwriting draft, and disables Save when deleted elsewhere (no resurrection)', async () => {
    const alarm = await createRecord('alarm', 'Synced Alarm', {
      time: '07:15',
      profile: 'Workday',
      enabled: true,
      scheduleType: 'recurring',
      repeatDays: [1, 2, 3, 4, 5],
      challenge: 'none',
      volumeRampSec: 15,
      snoozeMin: 9,
      maxSnoozes: 3,
    });

    await act(async () => {
      root!.render(
        <AppProvider>
          <TimeSuiteView initialTab="alarms" />
        </AppProvider>,
      );
    });
    await flush(140);

    await act(async () => {
      host!.querySelector<HTMLButtonElement>(`[data-testid="alarm-card-${alarm.id}"] .dp-alarm-card-main`)!.click();
    });
    await flush(80);
    await setInput(findInputByLabel(host!, 'Alarm label'), 'Local Draft Title');
    await flush(40);

    // Simulate concurrent remote sync update
    await act(async () => {
      await updateRecord(alarm.id, (c) => ({ ...c, title: 'Remote Updated Title', payload: { ...c.payload, time: '07:45' } }));
    });
    await flush(140);

    // Local draft stays intact AND warning banner appears
    expect(findInputByLabel(host!, 'Alarm label').value).toBe('Local Draft Title');
    expect(host!.querySelector('[data-testid="alarm-sync-conflict-banner"]')).not.toBeNull();

    // Now simulate external deletion (softDelete via sync) -> Save disabled, no resurrection
    await act(async () => {
      await softDeleteRecord(alarm.id);
    });
    await flush(140);
    expect(host!.querySelector('[data-testid="alarm-deleted-elsewhere-banner"]')).not.toBeNull();
    expect(host!.querySelector<HTMLButtonElement>('[data-testid="alarm-editor-save"]')!.disabled).toBe(true);
    expect((await db.records.get(alarm.id))?.deletedAt).toBeTruthy();
  });

  it('deletes via More ActionSheet without resurrection, collapses Delivery by default, and preserves held-restore outbox', async () => {
    await saveDevicePrefs({ presentationMode: 'phone' });
    const alarm = await createRecord('alarm', 'Action Sheet Alarm', {
      time: '09:00',
      profile: 'Weekend',
      enabled: true,
      scheduleType: 'recurring',
      repeatDays: [0, 6],
      challenge: 'none',
      volumeRampSec: 10,
      snoozeMin: 9,
      maxSnoozes: 3,
    });

    // Seed a Prompt 2.0 held-restore alarm outbox entry and confirm TimeSuiteView leaves it untouched
    await db.outbox.put({
      opId: 'op_held_alarm_21',
      recordId: alarm.id,
      operation: 'upsert',
      record: alarm,
      baseRev: alarm.rev,
      createdAt: new Date().toISOString(),
      attempts: 0,
      alarmRecovery: { localSnapshot: alarm, importedLocally: true },
    });

    await act(async () => {
      root!.render(
        <AppProvider>
          <TimeSuiteView initialTab="alarms" />
        </AppProvider>,
      );
    });
    await flush(160);

    // Delivery section is collapsed by default when exact alarms are not degraded
    const deliveryDetails = host!.querySelector<HTMLDetailsElement>('[data-testid="alarm-delivery-collapsible"]');
    expect(deliveryDetails).not.toBeNull();
    expect(deliveryDetails!.open).toBe(false);

    // Phone Mode FAB is present
    expect(host!.querySelector('[data-testid="add-alarm-fab"]')).not.toBeNull();

    // Open More ActionSheet and move to Trash
    const moreBtn = host!.querySelector<HTMLButtonElement>('button[aria-label="More actions for Action Sheet Alarm"]')!;
    await act(async () => { moreBtn.click(); });
    await flush(80);
    const trashItem = [...host!.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) =>
      b.textContent?.includes('Move to Trash'),
    )!;
    expect(trashItem).toBeTruthy();
    await act(async () => { trashItem.click(); });
    await flush(120);

    expect((await db.records.get(alarm.id))?.deletedAt).toBeTruthy();
    // Held-restore outbox item was preserved untouched
    const held = await db.outbox.get('op_held_alarm_21');
    expect(held?.alarmRecovery?.importedLocally).toBe(true);
  });
});
