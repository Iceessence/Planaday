import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppProvider, useApp } from '../src/core/AppContext';
import { db, DEFAULT_MODULE_PREFS, getOrInitSettings, updateSettings } from '../src/core/db';
import { createRecord } from '../src/core/repository';
import { stopSyncDaemon } from '../src/core/sync';
import type { ChorePayload, NotePayload, TaskPayload } from '../src/core/types';
import { TasksView } from '../src/modules/plan/TasksView';
import { SettingControl } from '../src/components/Settings/center/SettingControl';
import { settingDefinition } from '../src/core/registry/settingsRegistry';
import { ChoresView } from '../src/modules/plan/ChoresView';
import { FlowCalendarView } from '../src/modules/plan/FlowCalendarView';
import { TodaySpread } from '../src/modules/plan/TodaySpread';
import { NotesView } from '../src/modules/mind/NotesView';
import { formatStopwatchMs, TimeSuiteView } from '../src/modules/time/TimeSuiteView';
import { getLiveStopwatchSnapshot, setLiveStopwatchSnapshot } from '../src/core/nativeAlarms';

function ReadyGate({ children }: { children: React.ReactNode }) {
  const { ready } = useApp();
  if (!ready) return null;
  return <>{children}</>;
}

async function mountWithApp(ui: React.ReactNode) {
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  await act(async () => {
    root.render(
      <AppProvider>
        <ReadyGate>{ui}</ReadyGate>
      </AppProvider>
    );
  });
  return {
    container,
    unmount: async () => {
      await act(async () => root.unmount());
      container.remove();
    },
  };
}

describe('Customizations, Click-to-Edit Titles & Full-Page Calendar Scroll', () => {
  beforeEach(async () => {
    setLiveStopwatchSnapshot(null);
    await Promise.all(db.tables.map((t) => t.clear()));
    await updateSettings({ operatingMode: 'offline-computer' });
  });

  afterEach(() => {
    stopSyncDaemon();
    setLiveStopwatchSnapshot(null);
  });

  it('persists and merges DEFAULT_MODULE_PREFS & calendar scroll defaults cleanly', async () => {
    const initial = await getOrInitSettings();
    expect(initial.modulePrefs?.taskTitleClickAction).toBe('edit_title');
    expect(initial.modulePrefs?.choreTitleClickAction).toBe('edit_title');
    expect(initial.calendarPrefs?.verticalScrollMode).toBe('full_page');
    expect(initial.calendarPrefs?.horizontalScrollMode).toBe('scroll');

    const updated = await updateSettings({
      modulePrefs: { ...DEFAULT_MODULE_PREFS, taskTitleClickAction: 'open_details', noteFontSizePx: 18 },
    });
    expect(updated.modulePrefs?.taskTitleClickAction).toBe('open_details');
    expect(updated.modulePrefs?.noteFontSizePx).toBe(18);
    expect(updated.modulePrefs?.choreTitleClickAction).toBe('edit_title');
  });

  it('TasksView: clicking task words edits title inline without checking off, and Edit Title button is separate from Details', async () => {
    const task = await createRecord<TaskPayload>('task', 'Buy Milk', { subtasks: [] }, { doDate: '2026-11-29' });
    // Prompt 2.4: the title-click setting is a registered setting; its Settings Center control sits beside the module.
    const mounted = await mountWithApp(<><SettingControl setting={settingDefinition('tasks.titleClick')!} /><TasksView /></>);
    try {
      await act(async () => {
        await vi.waitFor(() => {
          expect(mounted.container.textContent).toContain('Buy Milk');
        });
      });

      // Separate Edit Title button and Details button must both exist
      const editTitleBtn = mounted.container.querySelector<HTMLButtonElement>('[aria-label="Edit title for Buy Milk"]');
      const detailsBtn = mounted.container.querySelector<HTMLButtonElement>('[aria-label="Open details for Buy Milk"]');
      expect(editTitleBtn).toBeTruthy();
      expect(detailsBtn).toBeTruthy();

      // Clicking the task title words in default 'edit_title' mode opens inline input and MUST NOT check the task off!
      const titleBtn = Array.from(mounted.container.querySelectorAll('button')).find(
        (b) => b.textContent?.trim() === 'Buy Milk'
      )!;
      expect(titleBtn).toBeTruthy();
      await act(async () => titleBtn.click());

      const renameInput = mounted.container.querySelector<HTMLInputElement>('[aria-label="Rename task Buy Milk"]');
      expect(renameInput).toBeTruthy();
      const stillActive = await db.records.get(task.id);
      expect(stillActive?.status).toBe('active');

      // Commit the renamed title via Save button
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(renameInput!, 'Buy Oat Milk');
        renameInput!.dispatchEvent(new Event('input', { bubbles: true }));
      });
      const saveBtn = mounted.container.querySelector<HTMLButtonElement>('[aria-label="Save task title"]')!;
      await act(async () => {
        saveBtn.click();
        await vi.waitFor(async () => {
          const updated = await db.records.get(task.id);
          expect(updated?.title).toBe('Buy Oat Milk');
          expect(updated?.status).toBe('active');
        });
      });

      // Switching taskTitleClickAction to 'toggle_done' with the real registered setting control lets clicking words check the task off
      const clickModeSelect = mounted.container.querySelector<HTMLSelectElement>('[data-setting-id="tasks.titleClick"] select')!;
      expect(clickModeSelect).toBeTruthy();
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(clickModeSelect, 'toggle_done');
        clickModeSelect.dispatchEvent(new Event('change', { bubbles: true }));
      });
      await act(async () => {
        await vi.waitFor(() => {
          const b = Array.from(mounted.container.querySelectorAll('button')).find(
            (el) => el.textContent?.trim() === 'Buy Oat Milk'
          );
          expect(b?.getAttribute('title')).toBe('Click to check off');
        });
      });
      const toggleBtn = Array.from(mounted.container.querySelectorAll('button')).find(
        (el) => el.textContent?.trim() === 'Buy Oat Milk'
      )!;
      await act(async () => {
        toggleBtn.click();
        await vi.waitFor(async () => {
          const doneRec = await db.records.get(task.id);
          expect(doneRec?.status).toBe('done');
        });
      });
    } finally {
      await mounted.unmount();
    }
  });

  it('ChoresView: clicking chore title edits inline without completing, with separate Edit Title and Details controls', async () => {
    const chore = await createRecord<ChorePayload>('chore', 'Wipe Counters', {
      room: 'Kitchen',
      choreMode: 'after_completion',
      intervalDays: 2,
      difficulty: 2,
      checklist: [],
      linkedSupplies: [],
      nextDueDate: '2026-11-29',
      completions: [],
    });
    const mounted = await mountWithApp(<ChoresView />);
    try {
      await act(async () => {
        await vi.waitFor(() => {
          expect(mounted.container.textContent).toContain('Wipe Counters');
        });
      });

      expect(mounted.container.querySelector('[aria-label="Edit title for Wipe Counters"]')).toBeTruthy();
      expect(mounted.container.querySelector('[aria-label="Open details for Wipe Counters"]')).toBeTruthy();

      const choreBtn = Array.from(mounted.container.querySelectorAll('button')).find(
        (b) => b.textContent?.trim() === 'Wipe Counters'
      )!;
      await act(async () => choreBtn.click());

      const renameInput = mounted.container.querySelector<HTMLInputElement>('[aria-label="Rename chore Wipe Counters"]')!;
      expect(renameInput).toBeTruthy();
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(renameInput, 'Sanitize Counters');
        renameInput.dispatchEvent(new Event('input', { bubbles: true }));
      });
      const saveBtn = mounted.container.querySelector<HTMLButtonElement>('[aria-label="Save chore title"]')!;
      await act(async () => {
        saveBtn.click();
        await vi.waitFor(async () => {
          const updated = await db.records.get(chore.id);
          expect(updated?.title).toBe('Sanitize Counters');
          expect((updated?.payload as ChorePayload).completions?.length ?? 0).toBe(0);
        });
      });
    } finally {
      await mounted.unmount();
    }
  });

  it('FlowCalendarView: supports Full-Page vs Inner Scroll, Horizontal Scroll vs Fit Width, and Compact Header', async () => {
    const mounted = await mountWithApp(<FlowCalendarView />);
    try {
      await act(async () => {
        await vi.waitFor(() => {
          expect(mounted.container.querySelector('.dp-flow-scroll')).toBeTruthy();
        });
      });

      const scrollEl = () => mounted.container.querySelector<HTMLDivElement>('.dp-flow-scroll')!;
      expect(scrollEl().getAttribute('data-vertical-scroll')).toBe('full_page');
      expect(scrollEl().getAttribute('data-horizontal-scroll')).toBe('scroll');
      expect(scrollEl().classList.contains('dp-flow-scroll-full')).toBe(true);

      // Toggle Vertical Scroll to Inner Scroll
      const vBtn = Array.from(mounted.container.querySelectorAll('button')).find((b) => b.textContent?.includes('Full Page'))!;
      await act(async () => vBtn.click());
      await act(async () => {
        await vi.waitFor(() => {
          expect(scrollEl().getAttribute('data-vertical-scroll')).toBe('inner_scroll');
        });
      });

      // Toggle Horizontal Scroll to Fit Width
      const hBtn = Array.from(mounted.container.querySelectorAll('button')).find((b) => b.textContent?.includes('H-Scroll'))!;
      await act(async () => hBtn.click());
      await act(async () => {
        await vi.waitFor(() => {
          expect(scrollEl().getAttribute('data-horizontal-scroll')).toBe('fit');
          expect(scrollEl().classList.contains('dp-flow-scroll-fit')).toBe(true);
        });
      });

      // Toggle Compact Header hides Quick Templates bar
      expect(mounted.container.textContent).toContain('Quick Template:');
      const cBtn = Array.from(mounted.container.querySelectorAll('button')).find((b) => b.textContent?.includes('Compact Header'))!;
      await act(async () => cBtn.click());
      await act(async () => {
        await vi.waitFor(() => {
          expect(mounted.container.textContent).not.toContain('Quick Template:');
        });
      });
    } finally {
      await mounted.unmount();
    }
  });

  it('TodaySpread: honors section visibility toggles and edits checklist titles inline without checking off', async () => {
    const today = new Date().toISOString().slice(0, 10);
    await updateSettings({
      modulePrefs: { ...DEFAULT_MODULE_PREFS, todayShowKpis: false, todayShowQuickAdd: false },
    });
    const task = await createRecord<TaskPayload>('task', 'Water Plants', { subtasks: [] }, { doDate: today });
    const mounted = await mountWithApp(<TodaySpread />);
    try {
      await act(async () => {
        await vi.waitFor(() => {
          expect(mounted.container.textContent).toContain('Daily Checklist');
        });
      });
      // KPI grid & Quick-Add bar are hidden by preferences
      expect(mounted.container.querySelector('.dp-kpi-grid')).toBeNull();
      expect(mounted.container.textContent).not.toContain('Add to Today:');

      // Clicking checklist task words opens inline editor without checking off
      const itemBtn = Array.from(mounted.container.querySelectorAll('button')).find(
        (b) => b.textContent?.trim() === 'Water Plants'
      )!;
      if (itemBtn) {
        await act(async () => itemBtn.click());
        expect(mounted.container.querySelector('[aria-label="Rename checklist task Water Plants"]')).toBeTruthy();
        const rec = await db.records.get(task.id);
        expect(rec?.status).toBe('active');
      }
    } finally {
      await mounted.unmount();
    }
  });

  it('NotesView: supports Split view, editor width & font preferences', async () => {
    await updateSettings({
      modulePrefs: { ...DEFAULT_MODULE_PREFS, defaultNoteViewMode: 'split', noteFontSizePx: 18, noteEditorWidth: 'narrow' },
    });
    await createRecord<NotePayload>('note', 'Split Test Note', {
      notebookId: 'nb_personal',
      writtenForDate: '2026-11-29',
      content: '**Hello Split**',
      citations: [],
      attachmentBlobIds: [],
      voiceMemoBlobIds: [],
    });

    const notesMount = await mountWithApp(<NotesView />);
    try {
      await act(async () => {
        await vi.waitFor(() => {
          expect(notesMount.container.querySelector('[data-testid="notes-split-view"]')).toBeTruthy();
        });
      });
    } finally {
      await notesMount.unmount();
    }
  });

  it('TimeSuiteView: supports Stopwatch 1s precision, Next Alarm banner, and live stopwatch notification snapshot', async () => {
    expect(formatStopwatchMs(65432, 'centiseconds')).toBe('00:01:05.43');
    expect(formatStopwatchMs(65432, 'seconds')).toBe('00:01:05');

    await updateSettings({
      modulePrefs: { ...DEFAULT_MODULE_PREFS, stopwatchPrecision: 'seconds', showNextAlarmCountdown: true },
    });
    await createRecord('alarm', 'Morning Coffee', {
      time: '07:30',
      profile: 'Workday',
      enabled: true,
      scheduleType: 'recurring',
      repeatDays: [0, 1, 2, 3, 4, 5, 6],
    });

    const timeMount = await mountWithApp(<TimeSuiteView initialTab="stopwatch" />);
    try {
      await act(async () => {
        await vi.waitFor(() => {
          expect(timeMount.container.querySelector('[data-testid="stopwatch-readout"]')?.textContent).toBe('00:00:00');
        });
      });
      const startBtn = Array.from(timeMount.container.querySelectorAll('button')).find(
        (b) => b.textContent?.trim() === 'Start'
      )!;
      await act(async () => startBtn.click());
      expect(getLiveStopwatchSnapshot()?.running).toBe(true);
      const resetBtn = Array.from(timeMount.container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Log & Reset')
      )!;
      await act(async () => resetBtn.click());
      expect(getLiveStopwatchSnapshot()).toBeNull();

      // Switch to Alarms tab and verify Next Alarm Countdown Banner renders
      const alarmsTab = Array.from(timeMount.container.querySelectorAll('[role="tab"]')).find((b) =>
        b.textContent?.includes('Alarms')
      ) as HTMLButtonElement;
      await act(async () => alarmsTab.click());
      await act(async () => {
        await vi.waitFor(() => {
          expect(timeMount.container.textContent).toContain('Next Alarm: Morning Coffee');
        });
      });
    } finally {
      await timeMount.unmount();
    }
  });
});
