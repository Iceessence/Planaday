// Prompt 2.4 (UX-24-G1–G4, UX-24-F2–F4): the dedicated Phone screens.
//
// Tasks and Chores on a phone lead with today's work, complete with one tap, open each item's full controls in a
// focused sheet and keep secondary tools in the module menu. The user's Module customization (shown and hidden
// parts, placement) changes the screen, and every customizable part in the registry is one the screen renders.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from '../src/App';
import { __resetBackNavigationForTests } from '../src/core/backNavigation';
import { db, getOrInitSettings, saveDevicePrefs } from '../src/core/db';
import { emptyLayoutContext, layoutContextKey, type ModuleCustomization } from '../src/core/layout/layoutPrefs';
import { createRecord } from '../src/core/repository';
import { MODULE_SURFACES } from '../src/core/registry/moduleSurfaces';
import { addDaysIso, computeLogicalDateIso } from '../src/core/temporal';
import type { CalendarEventPayload, ChorePayload, GoalPayload, GroceryItemPayload, HabitPayload, TaskPayload } from '../src/core/types';

const tick = () => new Promise(resolve => setTimeout(resolve, 5));
async function until(check: () => boolean, attempts = 400) {
  for (let i = 0; i < attempts && !check(); i++) await act(async () => { await tick(); });
  return check();
}

let mounted: Array<{ root: Root; container: HTMLElement }> = [];
const dialogProto = HTMLDialogElement.prototype;
const original = { showModal: dialogProto.showModal, close: dialogProto.close };

async function today() {
  const settings = await getOrInitSettings();
  return computeLogicalDateIso(Date.now(), settings.dayBoundaryHour, settings.defaultTimeZone);
}

async function mountPhone(view: string, customizations: Record<string, ModuleCustomization> = {}) {
  const settings = await getOrInitSettings();
  await saveDevicePrefs({
    presentationMode: 'phone',
    phoneModeRecommendationDismissed: true,
    layout: { version: 1, contexts: { [layoutContextKey(settings)]: { ...emptyLayoutContext(), customizations } } },
  } as Parameters<typeof saveDevicePrefs>[0]);
  window.history.replaceState(null, '', `#view/${view}`);
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  mounted.push({ root, container });
  await act(async () => { root.render(<App />); });
  return container;
}

const press = async (element: Element | null | undefined) => {
  expect(element, 'element to press').toBeTruthy();
  await act(async () => { (element as HTMLElement).click(); });
};
const buttonNamed = (root: ParentNode, name: string) => Array.from(root.querySelectorAll<HTMLButtonElement>('button'))
  .find(button => (button.getAttribute('aria-label') ?? button.textContent?.trim()) === name);
const tab = (root: ParentNode, label: string) => Array.from(root.querySelectorAll<HTMLButtonElement>('[role="tab"]'))
  .find(button => button.textContent?.replace(/\d+$/, '').trim() === label);
const type = async (input: HTMLInputElement, value: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
});

beforeEach(async () => {
  __resetBackNavigationForTests();
  dialogProto.showModal = function () { this.open = true; };
  dialogProto.close = function () { this.open = false; this.dispatchEvent(new Event('close')); };
  window.history.replaceState(null, '', '#');
  await db.records.clear();
  await db.settings.clear();
  await db.settings.put({ ...(await getOrInitSettings()), onboardingCompleted: true, operatingMode: 'offline-computer' });
});

afterEach(async () => {
  for (const { root, container } of mounted) {
    await act(async () => { root.unmount(); });
    container.remove();
  }
  mounted = [];
  dialogProto.showModal = original.showModal;
  dialogProto.close = original.close;
  window.history.replaceState(null, '', '#');
  __resetBackNavigationForTests();
});

describe('Prompt 2.4 Phone screen: Tasks', () => {
  it('leads with what is due, completes with one tap and opens the full task in a sheet', async () => {
    const day = await today();
    await createRecord<TaskPayload>('task', 'Water the herbs', { subtasks: [] }, { doDate: day });
    await createRecord<TaskPayload>('task', 'Renew the passport', { subtasks: [] }, { doDate: addDaysIso(day, -3), dueDate: addDaysIso(day, -1) });
    await createRecord<TaskPayload>('task', 'Book the dentist', { subtasks: [] }, { doDate: addDaysIso(day, 2) });
    await createRecord<TaskPayload>('task', 'Someday: learn the cello', { subtasks: [] }, { doDate: null });
    const container = await mountPhone('tasks');
    expect(await until(() => Boolean(container.querySelector('[data-testid="tasks-phone"]')))).toBe(true);
    const screen = container.querySelector('[data-testid="tasks-phone"]')!;
    expect(await until(() => screen.textContent!.includes('Water the herbs'))).toBe(true);

    // Today: overdue first, then today; nothing from later days or the Inbox.
    expect(container.querySelector('[data-testid="tasks-phone-summary"]')?.textContent).toMatch(/1 overdue/);
    const sections = Array.from(screen.querySelectorAll('.dp-pk-section h3')).map(h => h.textContent);
    expect(sections[0]).toMatch(/^Overdue/);
    expect(screen.textContent).toContain('Renew the passport');
    expect(screen.textContent).not.toContain('Book the dentist');
    expect(screen.textContent).not.toContain('learn the cello');
    // No desktop configuration on the main screen.
    expect(screen.textContent).not.toContain('Favorites: Unlimited');
    expect(screen.textContent).not.toContain('Carry Forward Past');

    // One tap completes.
    await press(container.querySelector('[aria-label="Mark \\"Water the herbs\\" complete"]'));
    await act(async () => {
      await expect.poll(async () => (await db.records.filter(r => r.title === 'Water the herbs').first())?.status).toBe('done');
    });

    // Upcoming and Inbox are their own lists; an Inbox task can be planned for today from its row.
    await press(tab(container, 'Upcoming'));
    expect(await until(() => screen.textContent!.includes('Book the dentist'))).toBe(true);
    await press(tab(container, 'Inbox'));
    expect(await until(() => screen.textContent!.includes('learn the cello'))).toBe(true);
    expect(container.querySelector('[aria-label="Plan Someday: learn the cello for today"]')).toBeTruthy();

    // The row opens every control of the task in a focused sheet.
    await press(container.querySelector('[aria-label="Open Someday: learn the cello"]'));
    expect(await until(() => Array.from(document.querySelectorAll('dialog[open]')).some(d => d.textContent!.includes('Edit Task Details')))).toBe(true);
    const sheet = Array.from(document.querySelectorAll('dialog[open]')).find(d => d.textContent!.includes('Edit Task Details'))!;
    expect(sheet.querySelector('[aria-label="Edit task title"]')).toBeTruthy();
    expect(sheet.textContent).toContain('Trash');
    await press(sheet.querySelector('[aria-label="Close dialog"]'));

    // Quick add puts a task on the list being looked at.
    await press(tab(container, 'Today'));
    const quick = container.querySelector<HTMLInputElement>('[data-testid="tasks-quick-add"] input')!;
    await type(quick, 'Call the plumber');
    await act(async () => { quick.form!.requestSubmit(); });
    await act(async () => {
      await expect.poll(async () => (await db.records.filter(r => r.title === 'Call the plumber').first())?.doDate).toBe(day);
    });
  });

  it('pages a long overdue backlog instead of rendering every task (UX-24-O1)', async () => {
    const day = await today();
    for (let i = 1; i <= 35; i += 1) {
      await createRecord<TaskPayload>('task', `Overdue chore ${i}`, { subtasks: [] }, { doDate: addDaysIso(day, -5), dueDate: addDaysIso(day, -2) });
    }
    await createRecord<TaskPayload>('task', 'Planned for today', { subtasks: [] }, { doDate: day });
    const container = await mountPhone('tasks');
    expect(await until(() => Boolean(container.querySelector('[data-testid="tasks-phone"]')?.textContent?.includes('Planned for today')))).toBe(true);
    const screen = container.querySelector('[data-testid="tasks-phone"]')!;
    const overdueRows = () => screen.querySelectorAll('.dp-pk-section.danger [data-testid^="phone-task-"]').length;
    expect(screen.querySelector('.dp-pk-section.danger h3')?.textContent).toMatch(/Overdue\s*35/);
    expect(overdueRows()).toBe(30);
    // Today's own work stays visible below the paged backlog.
    expect(screen.textContent).toContain('Planned for today');
    await press(buttonNamed(screen, 'Show more (5)'));
    expect(await until(() => overdueRows() === 35)).toBe(true);
    expect(buttonNamed(screen, 'Show more (5)')).toBeUndefined();
  });

  it('pages long search results with Show more so every matching task stays reachable (UX-24-O1)', async () => {
    const day = await today();
    for (let i = 1; i <= 34; i += 1) {
      await createRecord<TaskPayload>('task', `Audit needle ${i}`, { subtasks: [] }, { doDate: day });
    }
    const container = await mountPhone('tasks');
    expect(await until(() => Boolean(container.querySelector('[data-testid="tasks-phone"]')))).toBe(true);
    const screen = container.querySelector('[data-testid="tasks-phone"]')!;
    await press(buttonNamed(screen, 'Search tasks'));
    expect(await until(() => Boolean(container.querySelector('input[type="search"]')))).toBe(true);
    await type(container.querySelector<HTMLInputElement>('input[type="search"]')!, 'Audit needle');
    const resultRows = () => screen.querySelectorAll('[data-testid^="phone-task-"]').length;
    expect(await until(() => Boolean(screen.querySelector('.dp-pk-section h3')?.textContent?.includes('Search results')) && resultRows() === 30)).toBe(true);
    expect(screen.querySelector('.dp-pk-section h3')?.textContent).toMatch(/Search results\s*34/);
    await press(buttonNamed(screen, 'Show more (4)'));
    expect(await until(() => resultRows() === 34)).toBe(true);
  });

  it('keeps secondary tools in the menu and follows Module customization', async () => {
    const container = await mountPhone('tasks', {
      'tasks::phone': {
        hide: ['tasks.section.summary', 'tasks.section.quickAdd'],
        placement: { 'tasks.action.create': 'header', 'tasks.action.search': 'overflowMenu' },
        layoutShortcut: true,
      },
    });
    expect(await until(() => Boolean(container.querySelector('[data-testid="tasks-phone"]')))).toBe(true);
    expect(container.querySelector('[data-testid="tasks-phone-summary"]')).toBeNull();
    expect(container.querySelector('[data-testid="tasks-quick-add"]')).toBeNull();
    // New task moved to the toolbar, where quick actions still find it; no floating button.
    const toolbar = container.querySelector('.dp-pk-toolbar')!;
    expect(toolbar.querySelector('[data-action="tasks.create"]')).toBeTruthy();
    expect(container.querySelector('.dp-phone-fab')).toBeNull();
    expect(buttonNamed(toolbar, 'Search tasks')).toBeUndefined();

    await press(buttonNamed(container, 'More tasks options'));
    const menu = Array.from(document.querySelectorAll('dialog[open] [role="menu"]')).pop()!;
    const items = Array.from(menu.querySelectorAll('[role^="menuitem"]')).map(item => item.textContent);
    expect(items.some(text => text?.startsWith('Search tasks'))).toBe(true);
    expect(items.some(text => text?.startsWith('Sort & filter'))).toBe(true);
    expect(items.some(text => text?.startsWith('Board view'))).toBe(true);
    expect(items.some(text => text?.startsWith('Tasks settings'))).toBe(true);
    // The optional Layout entry (UX-24-J6) is there because this customization turned it on.
    expect(items.some(text => text?.startsWith('Tasks layout'))).toBe(true);
  });
});

describe('Prompt 2.4 Phone screen: Chores', () => {
  it('shows what is due by room and completes a chore with one tap', async () => {
    const day = await today();
    const chore = (title: string, room: string, nextDueDate: string) => createRecord<ChorePayload>('chore', title, {
      room, choreMode: 'after_completion', intervalDays: 7, usageCount: 0, difficulty: 2, checklist: [], linkedSupplies: [],
      nextDueDate, notifyEnabled: false, customReminderTime: null, completions: [],
    }, { estimateMin: 10, category: room });
    await chore('Descale the kettle', 'Kitchen', addDaysIso(day, -2));
    await chore('Scrub the shower', 'Bathroom', day);
    await chore('Defrost the freezer', 'Kitchen', addDaysIso(day, 5));
    const container = await mountPhone('chores');
    expect(await until(() => Boolean(container.querySelector('[data-testid="chores-phone"]')))).toBe(true);
    const screen = container.querySelector('[data-testid="chores-phone"]')!;
    expect(await until(() => screen.textContent!.includes('Descale the kettle'))).toBe(true);
    expect(container.querySelector('[data-testid="chores-phone-summary"]')?.textContent).toMatch(/1 overdue/);
    expect(screen.textContent).toContain('Scrub the shower');
    expect(screen.textContent).not.toContain('Defrost the freezer');
    expect(screen.textContent).not.toContain('Historical Replay Date');

    await press(container.querySelector('[aria-label="Mark \\"Descale the kettle\\" done today"]'));
    await act(async () => {
      await expect.poll(async () => {
        const record = await db.records.filter(r => r.title === 'Descale the kettle').first() as { payload: ChorePayload } | undefined;
        return record?.payload.completions?.length;
      }).toBe(1);
    });

    // Rooms: a list of rooms, then the chores of one room.
    await press(tab(container, 'Rooms'));
    expect(await until(() => Boolean(container.querySelector('[aria-label="Open Kitchen"]')))).toBe(true);
    await press(container.querySelector('[aria-label="Open Kitchen"]'));
    expect(await until(() => screen.textContent!.includes('Defrost the freezer'))).toBe(true);
    expect(screen.textContent).not.toContain('Scrub the shower');

    // The chore's full card opens in a sheet.
    await press(container.querySelector('[aria-label="Open Defrost the freezer"]'));
    expect(await until(() => Array.from(document.querySelectorAll('dialog[open]')).some(d => d.textContent!.includes('Done on another date')))).toBe(true);
  });

  it('pages overdue and due-today chores with accurate Room Health, Show more and completion (UX-24-O1)', async () => {
    const day = await today();
    const mk = (title: string, room: string, nextDueDate: string) => createRecord<ChorePayload>('chore', title, {
      room, choreMode: 'after_completion', intervalDays: 7, usageCount: 0, difficulty: 2, checklist: [], linkedSupplies: [],
      nextDueDate, notifyEnabled: false, customReminderTime: null, completions: [],
    }, { estimateMin: 5, category: room });
    for (let i = 1; i <= 105; i += 1) {
      await mk(`Overdue task ${String(i).padStart(3, '0')}`, 'Kitchen', addDaysIso(day, -3));
    }
    for (let i = 1; i <= 3; i += 1) {
      await mk(`Today task ${i}`, 'Bathroom', day);
    }
    const container = await mountPhone('chores');
    expect(await until(() => Boolean(container.querySelector('[data-testid="chores-phone"]')?.textContent?.includes('Today task 1')))).toBe(true);
    const screen = container.querySelector('[data-testid="chores-phone"]')!;
    const overdueRows = () => screen.querySelectorAll('.dp-pk-section.danger [data-testid^="phone-chore-"]');
    expect(screen.querySelector('.dp-pk-section.danger h3')?.textContent).toMatch(/Overdue\s*105/);
    expect(overdueRows().length).toBe(100);
    // Room Health computes across all 105 Kitchen chores, not only the 100 currently rendered rows.
    const kitchenChip = screen.querySelector('[data-testid="chores-room-health"] button[aria-label^="Kitchen:"]');
    expect(kitchenChip?.getAttribute('aria-label')).toContain('105 overdue');
    // Show more expands to all 105 unique overdue chores without duplicates.
    await press(buttonNamed(screen, 'Show more (5)'));
    expect(await until(() => overdueRows().length === 105)).toBe(true);
    const renderedIds = new Set(Array.from(overdueRows()).map(el => el.getAttribute('data-testid')));
    expect(renderedIds.size).toBe(105);
    expect(buttonNamed(screen, 'Show more (5)')).toBeUndefined();
    // Completing one chore updates the overdue count cleanly to 104.
    await press(screen.querySelector('[aria-label="Mark \\"Overdue task 001\\" done today"]'));
    expect(await until(() => Boolean(screen.querySelector('.dp-pk-section.danger h3')?.textContent?.match(/Overdue\s*104/)))).toBe(true);
    expect(overdueRows().length).toBe(104);
  });
});

describe('Prompt 2.4 Phone screen: Today', () => {
  const allDay = (title: string, day: string) => createRecord<CalendarEventPayload>('event', title, {
    startDate: day, endDate: day, allDay: true, floating: true, timeZone: 'UTC', style: 'soft', eventStatus: 'confirmed', importance: 'normal',
  });
  const dueChore = (title: string, day: string) => createRecord<ChorePayload>('chore', title, {
    room: 'Bathroom', choreMode: 'after_completion', intervalDays: 7, usageCount: 0, difficulty: 2, checklist: [], linkedSupplies: [],
    nextDueDate: day, notifyEnabled: false, customReminderTime: null, completions: [],
  }, { estimateMin: 10, category: 'Bathroom' });

  it('plans the day as lists, completes with one tap and opens events and tasks in focused sheets', async () => {
    const day = await today();
    await allDay('Grandma visits', day);
    await createRecord<TaskPayload>('task', 'Water the herbs', { subtasks: [] }, { doDate: day });
    await dueChore('Scrub the shower', day);
    const container = await mountPhone('today');
    expect(await until(() => Boolean(container.querySelector('[data-testid="today-phone"]')))).toBe(true);
    const screen = container.querySelector('[data-testid="today-phone"]')!;
    expect(await until(() => screen.textContent!.includes('Water the herbs') && screen.textContent!.includes('Grandma visits'))).toBe(true);

    expect(container.querySelector('[data-testid="today-phone-summary"]')?.textContent).toMatch(/1 still to come · 1 task open · 1 chore due/);
    const sections = Array.from(screen.querySelectorAll('.dp-pk-section h3')).map(h => h.textContent?.replace(/\d+$/, ''));
    expect(sections).toEqual(['Still to come', 'Priorities', 'Tasks', 'Chores']);
    // The desktop spread's configuration is not on the phone screen.
    expect(screen.querySelector('[aria-label="Daily spread layout preset"]')).toBeNull();
    expect(screen.textContent).not.toContain('Logical Today');

    // An event opens a focused sheet with its actions.
    await press(container.querySelector('[aria-label="Open Grandma visits"]'));
    expect(await until(() => Array.from(document.querySelectorAll('dialog[open]')).some(d => d.textContent!.includes('Open in Calendar')))).toBe(true);
    await press(Array.from(document.querySelectorAll('dialog[open]')).find(d => d.textContent!.includes('Open in Calendar'))!.querySelector('[aria-label="Close dialog"]'));

    // A task opens its sheet, where it becomes a priority.
    await press(container.querySelector('[aria-label="Open Water the herbs"]'));
    const taskSheet = await until(() => Array.from(document.querySelectorAll('dialog[open]')).some(d => d.textContent!.includes('Make a priority')));
    expect(taskSheet).toBe(true);
    await press(buttonNamed(Array.from(document.querySelectorAll('dialog[open]')).find(d => d.textContent!.includes('Make a priority'))!, 'Make a priority'));
    await act(async () => {
      await expect.poll(async () => ((await db.records.filter(r => r.title === 'Water the herbs').first())?.payload as TaskPayload | undefined)?.pinnedTop3Date).toBe(day);
    });
    expect(await until(() => Boolean(container.querySelector('[data-testid^="today-priority-"]')))).toBe(true);

    // One tap completes a task and a chore.
    await press(container.querySelector('[data-testid^="today-task-"] [aria-label="Mark \\"Water the herbs\\" complete"]'));
    await act(async () => {
      await expect.poll(async () => (await db.records.filter(r => r.title === 'Water the herbs').first())?.status).toBe('done');
    });
    await press(container.querySelector('[aria-label="Mark \\"Scrub the shower\\" done today"]'));
    await act(async () => {
      await expect.poll(async () => ((await db.records.filter(r => r.title === 'Scrub the shower').first())?.payload as ChorePayload | undefined)?.completions?.length).toBe(1);
    });

    // Quick add puts a task on the day.
    const quick = container.querySelector<HTMLInputElement>('[data-testid="today-quick-task"] input')!;
    await type(quick, 'Call the plumber');
    await act(async () => { quick.form!.requestSubmit(); });
    await act(async () => {
      await expect.poll(async () => (await db.records.filter(r => r.title === 'Call the plumber').first())?.doDate).toBe(day);
    });

    // Notes have their own tab; the day switcher moves a day at a time.
    await press(tab(container, 'Notes'));
    expect(await until(() => Boolean(container.querySelector('[data-testid="today-phone-notes"]')))).toBe(true);
    expect(container.querySelector('[data-testid="today-phone-notes"]')!.textContent).toContain('Daily journal');
    await press(buttonNamed(container, 'Next day'));
    expect(await until(() => container.querySelector('.dp-pk-daynav-label strong')?.textContent === 'Tomorrow')).toBe(true);
  });

  it('follows Module customization', async () => {
    const container = await mountPhone('today', {
      'today::phone': {
        hide: ['today.section.chores', 'today.section.notes', 'today.section.glance'],
        placement: { 'today.action.create': 'header', 'today.action.pickDate': 'overflowMenu' },
      },
    });
    expect(await until(() => Boolean(container.querySelector('[data-testid="today-phone"]')))).toBe(true);
    const screen = container.querySelector('[data-testid="today-phone"]')!;
    expect(Array.from(screen.querySelectorAll('.dp-pk-section h3')).some(h => h.textContent?.startsWith('Chores'))).toBe(false);
    expect(screen.querySelector('[role="tablist"]')).toBeNull();
    const toolbar = container.querySelector('.dp-pk-toolbar')!;
    expect(toolbar.querySelector('[data-action="today.quickAdd"]')).toBeTruthy();
    expect(container.querySelector('.dp-phone-fab')).toBeNull();
    await press(buttonNamed(container, 'More today options'));
    const menu = Array.from(document.querySelectorAll('dialog[open] [role="menu"]')).pop()!;
    const items = Array.from(menu.querySelectorAll('[role^="menuitem"]')).map(item => item.textContent);
    expect(items.some(text => text?.startsWith('Go to a date'))).toBe(true);
    expect(items.some(text => text?.startsWith('Open Calendar'))).toBe(true);
    expect(items.some(text => text?.startsWith('Week spread'))).toBe(true);
    expect(items.some(text => text?.startsWith('Today settings'))).toBe(true);
    // No Layout entry unless the user turns it on (UX-24-J6).
    expect(items.some(text => text?.startsWith('Today layout'))).toBe(false);
  });
});

describe('Prompt 2.4 Phone screens: Goals and Habits', () => {
  it('leads Goals with progress and opens a goal with its milestones', async () => {
    const day = await today();
    await createRecord<GoalPayload>('goal', 'Run a half marathon', {
      targetDate: addDaysIso(day, 20),
      milestones: [{ id: 'ms_a', title: 'Run 10 km', done: true }, { id: 'ms_b', title: 'Run 15 km', done: false }],
    });
    await createRecord<GoalPayload>('goal', 'Read twelve books', { targetDate: addDaysIso(day, 200), milestones: [{ id: 'ms_c', title: 'Book one', done: true }] });
    const container = await mountPhone('goals');
    expect(await until(() => Boolean(container.querySelector('[data-testid="goals-phone"]')))).toBe(true);
    const screen = container.querySelector('[data-testid="goals-phone"]')!;
    expect(await until(() => screen.textContent!.includes('Run a half marathon'))).toBe(true);
    expect(container.querySelector('[data-testid="goals-phone-summary"]')?.textContent).toMatch(/1 in progress · 1 reached · 75% average/);
    expect(Array.from(screen.querySelectorAll('.dp-pk-section h3')).map(h => h.textContent?.replace(/\d+$/, ''))).toEqual(['In progress', 'Reached']);
    expect(screen.textContent).toContain('20 days left');
    expect(screen.textContent).toContain('Next: Run 15 km');
    expect(screen.querySelector('[aria-label="50% complete"]')).toBeTruthy();

    await press(container.querySelector('[aria-label="Open Run a half marathon"]'));
    const sheet = () => Array.from(document.querySelectorAll('dialog[open]')).find(d => d.textContent!.includes('Milestones'));
    expect(await until(() => Boolean(sheet()))).toBe(true);
    await press(sheet()!.querySelector('[aria-label="Mark milestone \\"Run 15 km\\" done"]'));
    await act(async () => {
      await expect.poll(async () => ((await db.records.filter(r => r.title === 'Run a half marathon').first())?.payload as GoalPayload).milestones.every(m => m.done)).toBe(true);
    });
    const input = sheet()!.querySelector<HTMLInputElement>('[aria-label="New milestone for Run a half marathon"]')!;
    await type(input, 'Race day');
    await act(async () => { input.form!.requestSubmit(); });
    await act(async () => {
      await expect.poll(async () => ((await db.records.filter(r => r.title === 'Run a half marathon').first())?.payload as GoalPayload).milestones.map(m => m.title)).toContain('Race day');
    });
    expect(buttonNamed(sheet()!, 'Edit goal')).toBeTruthy();
  });

  it('checks in today’s habits with one tap, taps days in Week and runs routines in order', async () => {
    const day = await today();
    await createRecord<HabitPayload>('habit', 'Stretch', { scheduleType: 'daily', unit: 'times', targetQuantity: 1, logs: { [addDaysIso(day, -1)]: { value: 1 } } });
    await createRecord<HabitPayload>('habit', 'Drink water', { scheduleType: 'daily', unit: 'cups', targetQuantity: 8, logs: {} });
    await createRecord('routine', 'Morning reset', { steps: [{ name: 'Drink water', minutes: 2 }, { name: 'Stretch', minutes: 5 }] });
    const container = await mountPhone('habits');
    expect(await until(() => Boolean(container.querySelector('[data-testid="habits-phone"]')))).toBe(true);
    const screen = container.querySelector('[data-testid="habits-phone"]')!;
    expect(await until(() => screen.textContent!.includes('Stretch'))).toBe(true);
    expect(container.querySelector('[data-testid="habits-phone-summary"]')?.textContent).toMatch(/0 of 2 done today · best streak 1 day$/);
    expect(screen.textContent).toContain('1-day streak');
    expect(screen.textContent).toContain('0/8 cups');

    await press(container.querySelector('[aria-label="Check in Stretch today"]'));
    await act(async () => {
      await expect.poll(async () => ((await db.records.filter(r => r.title === 'Stretch').first())?.payload as HabitPayload).logs[day]?.value).toBe(1);
    });
    await press(container.querySelector('[aria-label="Add 1 cups to Drink water"]'));
    await act(async () => {
      await expect.poll(async () => ((await db.records.filter(r => r.title === 'Drink water').first())?.payload as HabitPayload).logs[day]?.value).toBe(1);
    });

    // Week: seven days per habit; a past day toggles with one tap.
    await press(tab(container, 'Week'));
    expect(await until(() => Boolean(container.querySelector('[aria-label="Drink water, Yesterday: not done"]')))).toBe(true);
    await press(container.querySelector('[aria-label="Drink water, Yesterday: not done"]'));
    await act(async () => {
      await expect.poll(async () => ((await db.records.filter(r => r.title === 'Drink water').first())?.payload as HabitPayload).logs[addDaysIso(day, -1)]?.value).toBe(8);
    });

    // Routines: run from the row; the routine opens with its steps in order.
    await press(tab(container, 'Routines'));
    expect(await until(() => Boolean(container.querySelector('[aria-label="Run Morning reset"]')))).toBe(true);
    await press(container.querySelector('[aria-label="Open Morning reset"]'));
    const sheet = () => Array.from(document.querySelectorAll('dialog[open]')).find(d => d.querySelector('.dp-pk-steps'));
    expect(await until(() => Boolean(sheet()))).toBe(true);
    expect(Array.from(sheet()!.querySelectorAll('.dp-pk-steps li span')).map(s => s.textContent)).toEqual(['Drink water', 'Stretch']);
    expect(sheet()!.textContent).toContain('Run all 2 steps (7 min)');
  });
});

describe('Prompt 2.4 Phone screen: Shopping', () => {
  const item = (title: string, aisle: string, store: string, checked = false, price?: number) => createRecord<GroceryItemPayload>('grocery_item', title, {
    canonicalName: title.toLowerCase(), quantity: 2, unit: 'item', aisle, store, checked, boughtQty: 2, targetZone: 'Dry Pantry', ...(price ? { price } : {}),
  });

  it('lists what is still needed by aisle, puts items in the cart with one tap and keeps the cart at the bottom', async () => {
    await item('Apples', 'Produce', 'Local Market');
    await item('Oat milk', 'Dairy & Eggs', 'Costco');
    await item('Rice', 'Pantry', 'Local Market', true, 3);
    const container = await mountPhone('shopping');
    expect(await until(() => Boolean(container.querySelector('[data-testid="shopping-phone"]')))).toBe(true);
    const screen = container.querySelector('[data-testid="shopping-phone"]')!;
    expect(await until(() => screen.textContent!.includes('Apples'))).toBe(true);
    expect(container.querySelector('[data-testid="shopping-phone-summary"]')?.textContent).toMatch(/^2 to buy · 1 in the cart · \$3\.00$/);
    const headings = () => Array.from(screen.querySelectorAll('.dp-pk-section h3')).map(h => h.textContent?.replace(/\d+$/, ''));
    expect(headings()).toEqual(['Dairy & Eggs', 'Produce', 'In the cart']);

    await press(container.querySelector('[aria-label="Put Apples in the cart"]'));
    await act(async () => {
      await expect.poll(async () => ((await db.records.filter(r => r.title === 'Apples').first())?.payload as GroceryItemPayload).checked).toBe(true);
    });
    expect(await until(() => headings().join() === 'Dairy & Eggs,In the cart')).toBe(true);

    // A store shortcut narrows the list; quick add files the item in its aisle at that store.
    await press(Array.from(container.querySelectorAll('.dp-pk-chip')).find(chip => chip.textContent?.startsWith('Costco')));
    expect(await until(() => !screen.textContent!.includes('Rice'))).toBe(true);
    const quick = container.querySelector<HTMLInputElement>('[data-testid="shopping-quick-add"] input')!;
    await type(quick, 'Bananas');
    await act(async () => { quick.form!.requestSubmit(); });
    await act(async () => {
      await expect.poll(async () => ((await db.records.filter(r => r.title === 'Bananas').first())?.payload as GroceryItemPayload | undefined)?.store).toBe('Costco');
    });

    // The item sheet changes the quantity.
    await press(container.querySelector('[aria-label="Open Oat milk"]'));
    const sheet = () => Array.from(document.querySelectorAll('dialog[open]')).find(d => d.querySelector('.dp-pk-stepper'));
    expect(await until(() => Boolean(sheet()))).toBe(true);
    await press(sheet()!.querySelector('[aria-label="Increase quantity for Oat milk"]'));
    await act(async () => {
      await expect.poll(async () => ((await db.records.filter(r => r.title === 'Oat milk').first())?.payload as GroceryItemPayload).quantity).toBe(3);
    });
  });
});

describe('Prompt 2.4 Module customization only offers what a screen renders', () => {
  it('names each customizable part in the source of the screen that renders it', () => {
    const SCREENS: Record<string, string> = {
      tasks: 'src/modules/plan/TasksView.tsx',
      chores: 'src/modules/plan/ChoresView.tsx',
      today: 'src/modules/plan/TodaySpread.tsx',
      goals: 'src/modules/plan/GoalsHabitsView.tsx',
      habits: 'src/modules/plan/GoalsHabitsView.tsx',
      shopping: 'src/modules/kitchen/GroceryView.tsx',
    };
    for (const element of MODULE_SURFACES) {
      expect(element.modes.length, element.id).toBeGreaterThan(0);
      const file = SCREENS[element.module];
      expect(file, `${element.id}: no screen renders this module's customizable parts`).toBeTruthy();
      const source = readFileSync(path.join(__dirname, '..', file), 'utf8');
      expect(source.includes(`'${element.id}'`), `${element.id} is not read by ${file}`).toBe(true);
    }
  });
});
