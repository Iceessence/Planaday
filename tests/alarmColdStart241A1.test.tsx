// @vitest-environment jsdom
// Prompt 2.4.1A1 (OWNER-FIX-05): View alarm in a pinned Android notification, and the upcoming alarms summary, open the
// planner from a cold start. Android hands the route over as soon as the planner asks, usually before the stored settings
// have loaded; the start-up view (Calendar by default) then replaced the alarm on the packaged Android 17 emulator. A
// navigation made before the settings arrive must win over the start-up view, like a `#view/...` deep link.
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const nativeRoute = vi.hoisted(() => ({ value: null as string | null }));
vi.mock('../src/core/alarmAuthority', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/core/alarmAuthority')>();
  return {
    ...actual,
    // What the Android plugin returns at start-up: the route of the notification action that opened the planner.
    drainNativeAlarmRoute: vi.fn(async () => {
      const route = nativeRoute.value;
      nativeRoute.value = null;
      return route;
    }),
  };
});

import { App } from '../src/App';
import { __resetBackNavigationForTests } from '../src/core/backNavigation';
import { db, getOrInitSettings } from '../src/core/db';
import type { LifeRecord } from '../src/core/types';

if (typeof HTMLDialogElement !== 'undefined') {
  HTMLDialogElement.prototype.showModal ??= function () { this.setAttribute('open', ''); };
  HTMLDialogElement.prototype.close ??= function () { this.removeAttribute('open'); this.dispatchEvent(new Event('close')); };
}

const tick = (ms = 40) => act(async () => { await new Promise(resolve => setTimeout(resolve, ms)); });
async function until(check: () => boolean, attempts = 300) {
  for (let i = 0; i < attempts && !check(); i++) await tick();
  return check();
}

let mounted: Array<{ root: Root; container: HTMLElement }> = [];
async function mountApp() {
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  mounted.push({ root, container });
  await act(async () => { root.render(<App />); });
  return container;
}
const stage = (container: HTMLElement, view: string) => container.querySelector(`.dp-module-stage[data-view="${view}"]`);

const alarm = (id: string, title: string): LifeRecord => ({
  id, workspaceId: 'ws_default', type: 'alarm', title, status: 'active', createdAt: '2026-12-07T10:00:00.000Z',
  updatedAt: '2026-12-07T10:00:00.000Z', deletedAt: null, isSample: false, dueDate: null, doDate: null, priority: 'none',
  estimateMin: null, assigneeId: null, rev: 1, deviceId: 'dev_test',
  payload: { time: '06:30', profile: 'Workday', enabled: true, scheduleType: 'recurring', repeatDays: [0, 1, 2, 3, 4, 5, 6], scheduleDate: null,
    ringtone: 'sunrise_harp', volume: 80, vibrate: true, challenge: 'none', volumeRampSec: 0, snoozeMin: 9, maxSnoozes: 3, skipNext: false },
} as LifeRecord);

beforeEach(async () => {
  __resetBackNavigationForTests();
  window.history.replaceState(null, '', '#');
  nativeRoute.value = null;
  await db.records.clear();
  await db.settings.clear();
  // A finished first run that starts on Calendar, as stored by 5.1.7.
  await db.settings.put({ ...(await getOrInitSettings()), onboardingCompleted: true, startupView: 'calendar' });
});

afterEach(async () => {
  for (const { root, container } of mounted) {
    await act(async () => { root.unmount(); });
    container.remove();
  }
  mounted = [];
  window.history.replaceState(null, '', '#');
});

describe('Prompt 2.4.1A1 cold start from an alarm notification', () => {
  it('View alarm opens that alarm instead of the start-up view', async () => {
    const settings = await getOrInitSettings();
    await db.records.put({ ...alarm('alarm-cold-1', 'Cold start alarm'), workspaceId: settings.activeWorkspaceId });
    nativeRoute.value = 'alarms:open:alarm-cold-1';
    const container = await mountApp();
    expect(await until(() => Boolean(stage(container, 'alarms')))).toBe(true);
    await tick(300);
    expect(stage(container, 'alarms')).toBeTruthy();
    expect(stage(container, 'calendar')).toBeNull();
    // The alarm's own editor opens, holding that alarm.
    expect(await until(() => [...document.querySelectorAll('dialog[open], [role="dialog"]')]
      .some(dialog => (dialog.textContent ?? '').includes('Edit Alarm')
        && [...dialog.querySelectorAll('input')].some(input => (input as HTMLInputElement).value === 'Cold start alarm')))).toBe(true);
  }, 30_000);

  it('the upcoming alarms summary opens Alarms instead of the start-up view', async () => {
    nativeRoute.value = 'alarms:upcoming';
    const container = await mountApp();
    expect(await until(() => Boolean(stage(container, 'alarms')))).toBe(true);
    await tick(300);
    expect(stage(container, 'alarms')).toBeTruthy();
    expect(stage(container, 'calendar')).toBeNull();
  }, 30_000);

  it('still opens the start-up view when no notification opened the planner', async () => {
    await db.settings.put({ ...(await getOrInitSettings()), startupView: 'notes' });
    const container = await mountApp();
    expect(await until(() => Boolean(stage(container, 'notes')))).toBe(true);
    await tick(300);
    expect(stage(container, 'notes')).toBeTruthy();
  }, 30_000);
});
