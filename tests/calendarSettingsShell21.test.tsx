// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react';
import {
  SETTINGS_CATEGORIES,
  buildSettingsHash,
  parseSettingsHash,
  resolveSettingsCategory,
  searchSettingsCategories,
} from '../src/core/settingsCategories';
import { handleBack, __resetBackNavigationForTests } from '../src/core/backNavigation';
import { db, getOrInitSettings, saveDevicePrefs } from '../src/core/db';
import { createRecord } from '../src/core/repository';
import { AppProvider } from '../src/core/AppContext';
import { SettingsView } from '../src/components/Settings/SettingsView';
import { FlowCalendarView } from '../src/modules/plan/FlowCalendarView';
import type { CalendarEventPayload } from '../src/core/types';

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

async function flush(ms = 60) {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
}

async function setInput(el: HTMLInputElement, value: string) {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    setter?.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

beforeEach(async () => {
  patchDialogForJsdom();
  __resetBackNavigationForTests();
  window.history.replaceState(null, '', '#');
  await db.records.clear();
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
  window.history.replaceState(null, '', '#');
  __resetBackNavigationForTests();
  vi.restoreAllMocks();
});

describe('Prompt 2.1 Checkpoint G — Nested Settings categories, search, deep links & Back', () => {
  it('resolves every required #settings/<category> deep link and searches across sections', () => {
    const requiredSlugs = [
      'updates',
      'backups',
      'diagnostics',
      'recovery',
      'connections',
      'integrations',
      'appearance',
      'accounts',
      'workspaces',
      'security',
      'music',
      'notifications',
      'alarms',
    ];
    for (const slug of requiredSlugs) {
      const parsed = parseSettingsHash(`#settings/${slug}`);
      expect(parsed.isSettings).toBe(true);
      expect(parsed.category, `slug ${slug} must resolve`).not.toBeNull();
      expect(resolveSettingsCategory(slug)).toEqual(parsed.category);
    }

    expect(buildSettingsHash('security')).toBe('#settings/security');
    expect(buildSettingsHash(null)).toBe('#settings');
    expect(SETTINGS_CATEGORIES.length).toBeGreaterThanOrEqual(12);
    expect(searchSettingsCategories('pairing').some((c) => c.id === 'security')).toBe(true);
    expect(searchSettingsCategories('backup').some((c) => c.id === 'backups')).toBe(true);
    expect(searchSettingsCategories('exact alarm').some((c) => c.id === 'notifications')).toBe(true);
    expect(searchSettingsCategories('nonexistent-xyz-999')).toEqual([]);
  });

  it('renders nested Settings root in Phone Mode, drills into a category, updates hash and handles Back', async () => {
    await saveDevicePrefs({ presentationMode: 'phone' });

    await act(async () => {
      root!.render(
        <AppProvider>
          <SettingsView />
        </AppProvider>,
      );
    });
    await flush(120);

    // Phone Mode opens on the nested category list root, not a flat wall of tabs.
    expect(host!.querySelector('[data-testid="settings-phone-root"]')).not.toBeNull();
    expect(host!.querySelector('[data-testid="settings-phone-detail"]')).toBeNull();

    // Filter with SearchInput
    const search = host!.querySelector<HTMLInputElement>('input[type="search"]');
    expect(search).not.toBeNull();
    await setInput(search!, 'backup');
    await flush(40);
    const openBackups = host!.querySelector<HTMLButtonElement>('button[aria-label="Open Backups, Restore & Export"]');
    expect(openBackups).not.toBeNull();

    // Drill into Backups category -> detail view + #settings/backups deep link
    await act(async () => { openBackups!.click(); });
    await flush(80);
    expect(host!.querySelector('[data-testid="settings-phone-detail"]')).not.toBeNull();
    expect(window.location.hash).toBe('#settings/backups');

    // System Back returns cleanly to Settings root instead of leaving Settings
    await act(async () => {
      expect(handleBack()).toBe(true);
    });
    await flush(60);
    expect(host!.querySelector('[data-testid="settings-phone-root"]')).not.toBeNull();
    expect(window.location.hash).toBe('#settings');
  });

  it('opens directly to a #settings/<category> deep link in Phone Mode and preserves Windows tab bar in Advanced mode', async () => {
    await saveDevicePrefs({ presentationMode: 'phone' });
    window.history.replaceState(null, '', '#settings/updates');

    await act(async () => {
      root!.render(
        <AppProvider>
          <SettingsView />
        </AppProvider>,
      );
    });
    await flush(120);
    expect(host!.querySelector('[data-testid="settings-phone-detail"]')?.textContent).toContain('Software Updates');

    // Desktop / Windows Advanced mode keeps the horizontal tab strip
    await act(async () => { root!.unmount(); });
    root = createRoot(host!);
    await saveDevicePrefs({ presentationMode: 'advanced' });
    window.history.replaceState(null, '', '#settings/appearance');

    await act(async () => {
      root!.render(
        <AppProvider>
          <SettingsView />
        </AppProvider>,
      );
    });
    await flush(120);
    expect(host!.querySelector('[data-testid="settings-phone-root"]')).toBeNull();
    expect(host!.textContent).toContain('Theme & Style');
    expect(host!.textContent).toContain('Software Updates');
  });
});

describe('Prompt 2.1 Checkpoint G — Calendar Phone Mode shell foundation', () => {
  it('renders compact SegmentedTabs, FAB and focused event detail sheet in Phone Mode without losing event editing', async () => {
    await saveDevicePrefs({ presentationMode: 'phone' });
    const todayIso = new Date().toISOString().slice(0, 10);
    await createRecord<CalendarEventPayload>('event', 'Dentist Checkup', {
      startDate: todayIso,
      endDate: todayIso,
      startTime: '14:00',
      endTime: '15:00',
      allDay: false,
      floating: false,
      timeZone: 'UTC',
      style: 'soft',
      emoji: '🏥',
      eventStatus: 'confirmed',
      importance: 'normal',
      location: 'Downtown Clinic',
      notes: 'Bring insurance card',
      remindersMin: [15],
    });

    await act(async () => {
      root!.render(
        <AppProvider>
          <FlowCalendarView />
        </AppProvider>,
      );
    });
    await flush(140);

    // Compact Phone Mode SegmentedTabs for Day/Week/Month/Year and Timeline/Month/Agenda
    const tablists = [...host!.querySelectorAll('[role="tablist"]')];
    expect(tablists.length).toBeGreaterThanOrEqual(2);

    // Phone Mode FAB is present (CSS offsets it above --dp-shell-bottom-inset)
    const fab = host!.querySelector<HTMLButtonElement>('[data-testid="calendar-phone-fab"]');
    expect(fab).not.toBeNull();

    // Switch to Agenda via SegmentedTabs and tap the event -> focused Event Details sheet
    const agendaTab = host!.querySelector<HTMLButtonElement>('[role="tab"][data-tab="agenda"]');
    expect(agendaTab).not.toBeNull();
    await act(async () => { agendaTab!.click(); });
    await flush(80);

    const card = host!.querySelector<HTMLElement>('[data-testid^="calendar-agenda-item-"]');
    expect(card).toBeTruthy();
    await act(async () => { card!.click(); });
    await flush(80);

    const detailSheet = host!.querySelector('[data-testid="calendar-event-detail-sheet"]');
    expect(detailSheet).not.toBeNull();
    expect(detailSheet!.textContent).toContain('Downtown Clinic');
    expect(detailSheet!.textContent).toContain('Bring insurance card');

    // Tapping Edit Event transitions cleanly into the Event Editor sheet with sticky Save Event button
    const editBtn = [...host!.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Edit Event');
    expect(editBtn).toBeTruthy();
    await act(async () => { editBtn!.click(); });
    await flush(80);
    expect(host!.querySelector('dialog.sheet')).not.toBeNull();
    expect(host!.textContent).toContain('Edit Calendar Event');
    expect(host!.textContent).toContain('Save Event');
  });
});
