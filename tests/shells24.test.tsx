// @vitest-environment jsdom
// Prompt 2.4 (UX-24-H1–H10, UX-24-I1–I10, UX-24-C6): the Game Menu and Computer shells, live summaries, directional
// focus, controller input, tabs and pane resizing, and the rule that every registered action is really performed.
import React, { act } from 'react';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from '../src/App';
import { __resetBackNavigationForTests, handleBack } from '../src/core/backNavigation';
import { db, getDevicePrefs, getOrInitSettings, saveDevicePrefs } from '../src/core/db';
import { emptyLayoutContext, layoutContextKey } from '../src/core/layout/layoutPrefs';
import { moduleSummary, type SummaryInput } from '../src/core/layout/moduleSummaries';
import { ACTION_REGISTRY } from '../src/core/registry/actionRegistry';
import { GLOBAL_ACTION_IDS } from '../src/core/registry/globalActions';
import { isDeliveredPresentationMode, presentationModeDefinition } from '../src/core/presentationMode';
import { performMarkedAction, stageActionIds } from '../src/components/Common/ActionDispatcher';
import { resizeByKey, resetComputerLandingForTests, tabsAfterOpening } from '../src/components/Shell/ComputerShell';
import { moveFocus, ownsArrowKeys, pickInDirection } from '../src/components/Shell/spatialFocus';
import { readGamepad } from '../src/components/Shell/useGamepad';
import type { LifeRecord } from '../src/core/types';

if (typeof HTMLDialogElement !== 'undefined') {
  HTMLDialogElement.prototype.showModal ??= function () { this.setAttribute('open', ''); };
  HTMLDialogElement.prototype.close ??= function () { this.removeAttribute('open'); this.dispatchEvent(new Event('close')); };
}

const tick = (ms = 40) => act(async () => { await new Promise(resolve => setTimeout(resolve, ms)); });
async function until(check: () => boolean, attempts = 400) {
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

beforeEach(async () => {
  __resetBackNavigationForTests();
  resetComputerLandingForTests();
  window.history.replaceState(null, '', '#');
  await db.records.clear();
  await db.settings.clear();
  // A finished first run: the onboarding dialog would otherwise (rightly) own Escape and Back.
  await db.settings.put({ ...(await getOrInitSettings()), onboardingCompleted: true });
});

afterEach(async () => {
  for (const { root, container } of mounted) {
    await act(async () => { root.unmount(); });
    container.remove();
  }
  mounted = [];
  window.history.replaceState(null, '', '#');
  __resetBackNavigationForTests();
});

const record = (type: LifeRecord['type'], extra: Partial<LifeRecord> = {}, payload: unknown = {}): LifeRecord => ({
  id: `${type}_${Math.random().toString(36).slice(2)}`, workspaceId: 'ws_personal', type, title: type, status: 'active',
  createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z', deletedAt: null, tags: [], links: [],
  payload: payload as Record<string, unknown>, rev: 1, deviceId: 'dev', ...extra,
});

const input = (records: LifeRecord[], extra: Partial<SummaryInput> = {}): SummaryInput => ({
  records, today: '2026-12-06', now: new Date('2026-12-06T09:00:00'), runningTimers: [], nowPlaying: null, trashCount: 0, ...extra,
});

describe('Prompt 2.4 presentation modes delivered', () => {
  it('offers Game Menu and Computer with the full capability and real descriptions; Minimalist and Custom stay planned', () => {
    for (const mode of ['game_menu', 'computer'] as const) {
      expect(isDeliveredPresentationMode(mode)).toBe(true);
      expect(presentationModeDefinition(mode).capability).toBe('advanced');
      expect(presentationModeDefinition(mode).description.length).toBeGreaterThan(60);
    }
    expect(isDeliveredPresentationMode('minimalist')).toBe(false);
    expect(isDeliveredPresentationMode('custom')).toBe(false);
  });
});

describe('Prompt 2.4 live summaries', () => {
  it('says nothing for an empty planner and never invents counts', () => {
    for (const module of ['today', 'calendar', 'tasks', 'chores', 'notes', 'music', 'time_suite', 'shopping', 'trash'] as const) {
      expect(moduleSummary(module, input([])), module).toBeNull();
    }
  });

  it('counts due and overdue tasks, due chores, open shopping items and what is playing', () => {
    const records = [
      record('task', { doDate: '2026-12-06' }),
      record('task', { doDate: '2026-12-01' }),
      record('task', { doDate: '2026-12-09' }),
      record('task', { doDate: '2026-12-06', status: 'done' }),
      record('grocery_item', {}, { checked: false }),
      record('grocery_item', {}, { checked: true }),
    ];
    expect(moduleSummary('tasks', input(records))).toEqual({ text: '1 due today · 1 overdue', attention: true });
    expect(moduleSummary('shopping', input(records))?.text).toBe('1 item to buy');
    expect(moduleSummary('music', input([], { nowPlaying: { title: 'Track', artist: 'Artist', playing: true } }))?.text).toBe('Playing: Track — Artist');
    expect(moduleSummary('time_suite', input([], { runningTimers: [{ label: 'Tea', targetEndMs: Date.now() + 60_000 }] }))?.text).toBe('1 timer running');
    expect(moduleSummary('trash', input([], { trashCount: 3 }))?.text).toBe('3 items kept for 30 days');
  });
});

describe('Prompt 2.4 directional focus and controller input', () => {
  it('picks the nearest target in a direction and nothing behind', () => {
    const grid = [
      { left: 0, top: 0, width: 100, height: 100 }, { left: 120, top: 0, width: 100, height: 100 },
      { left: 0, top: 120, width: 100, height: 100 }, { left: 120, top: 120, width: 100, height: 100 },
    ];
    const [a, b, c, d] = grid;
    expect(pickInDirection(a, [b, c, d], 'right')).toBe(0);
    expect(pickInDirection(a, [b, c, d], 'down')).toBe(1);
    expect(pickInDirection(d, [a, b, c], 'up')).toBe(1);
    expect(pickInDirection(d, [a, b, c], 'left')).toBe(2);
    expect(pickInDirection(a, [b, c, d], 'left')).toBe(-1);
  });

  it('moves focus among targets and leaves text fields their arrow keys', () => {
    const root = document.body.appendChild(document.createElement('div'));
    const boxes = [[0, 0], [120, 0], [0, 120]];
    const buttons = boxes.map(([left, top], index) => {
      const button = root.appendChild(document.createElement('button'));
      button.dataset.gmFocus = '';
      button.textContent = `T${index}`;
      button.getBoundingClientRect = () => ({ left, top, width: 100, height: 100, right: left + 100, bottom: top + 100, x: left, y: top, toJSON: () => ({}) });
      button.getClientRects = () => [button.getBoundingClientRect()] as unknown as DOMRectList;
      return button;
    });
    buttons[0].focus();
    expect(moveFocus(root, 'right')).toBe(true);
    expect(document.activeElement).toBe(buttons[1]);
    expect(moveFocus(root, 'down')).toBe(true);
    expect(document.activeElement).toBe(buttons[2]);
    expect(moveFocus(root, 'down')).toBe(false);
    const field = document.createElement('input');
    expect(ownsArrowKeys(field)).toBe(true);
    expect(ownsArrowKeys(buttons[0])).toBe(false);
    root.remove();
  });

  it('reads a standard gamepad: D-pad and stick move, A opens, B goes back, shoulders change category', () => {
    const buttons = Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 }));
    const pad = (pressed: number[], axes = [0, 0]) => ({
      buttons: buttons.map((button, index) => ({ ...button, pressed: pressed.includes(index) })), axes,
    });
    expect([...readGamepad(pad([0]))]).toEqual(['activate']);
    expect([...readGamepad(pad([1, 5]))].sort()).toEqual(['back', 'nextCategory']);
    expect([...readGamepad(pad([12]))]).toEqual(['up']);
    expect([...readGamepad(pad([], [0.9, 0]))]).toEqual(['right']);
    expect([...readGamepad(pad([], [0.3, -0.2]))]).toEqual([]);
  });
});

describe('Prompt 2.4 Computer tabs and panes', () => {
  it('keeps one tab per module, remembering its last view, and caps the list', () => {
    expect(tabsAfterOpening([], 'tasks')).toEqual(['tasks']);
    expect(tabsAfterOpening(['tasks'], 'tasks')).toEqual(['tasks']);
    expect(tabsAfterOpening(['tasks', 'clock'], 'timers')).toEqual(['tasks', 'timers']);
    expect(tabsAfterOpening(['tasks'], 'custom_tab')).toEqual(['tasks']);
    expect(tabsAfterOpening(['tasks', 'notes', 'music'], 'chores', 3)).toEqual(['notes', 'music', 'chores']);
  });

  it('resizes from the keyboard within limits', () => {
    const limits = { min: 200, max: 420 };
    expect(resizeByKey('ArrowRight', false, 248, limits)).toBe(264);
    expect(resizeByKey('ArrowRight', true, 248, limits)).toBe(312);
    expect(resizeByKey('ArrowLeft', false, 248, limits, true)).toBe(264);
    expect(resizeByKey('Home', false, 248, limits)).toBe(200);
    expect(resizeByKey('End', false, 248, limits)).toBe(420);
    expect(resizeByKey('ArrowRight', false, 415, limits)).toBe(420);
    expect(resizeByKey('a', false, 248, limits)).toBeNull();
  });
});

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap(name => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? sourceFiles(full) : /\.tsx?$/.test(name) ? [full] : [];
  });
}

describe('Prompt 2.4 every registered action is performed', () => {
  it('has a marked module control or a global handler for every action a module performs', () => {
    const source = sourceFiles('src').map(file => readFileSync(file, 'utf8')).join('\n');
    const missing = ACTION_REGISTRY
      .filter(action => action.handled && !(GLOBAL_ACTION_IDS as readonly string[]).includes(action.id))
      // A marker is data-action="id", PhoneFab's action="id", or a conditional data-action={… ? 'id' : undefined}.
      .filter(action => ![`data-action="${action.id}"`, `action="${action.id}"`, `'${action.id}' : undefined}`].some(marker => source.includes(marker)))
      .map(action => action.id);
    expect(missing).toEqual([]);
  });

  it('presses the visible control, focuses a field or a form’s first field, and refuses a disabled one', () => {
    const root = document.body.appendChild(document.createElement('div'));
    let clicks = 0;
    const button = root.appendChild(document.createElement('button'));
    button.dataset.action = 'tasks.create';
    button.addEventListener('click', () => { clicks += 1; });
    expect(performMarkedAction(root, 'tasks.create')).toBe(true);
    expect(clicks).toBe(1);
    button.disabled = true;
    expect(performMarkedAction(root, 'tasks.create')).toBe(false);
    const form = root.appendChild(document.createElement('form'));
    form.dataset.action = 'chores.create';
    const field = form.appendChild(document.createElement('input'));
    expect(performMarkedAction(root, 'chores.create')).toBe(true);
    expect(document.activeElement).toBe(field);
    expect(performMarkedAction(root, 'nothing.here')).toBe(false);
    expect(performMarkedAction(root, 'bad"]selector')).toBe(false);
    expect(stageActionIds('tasks')).toContain('tasks.create');
    expect(stageActionIds('tasks')).not.toContain('chores.create');
    root.remove();
  });
});

describe('Prompt 2.4 Game Menu shell', () => {
  it('opens on the menu hub, opens a module from a tile, returns with Escape and Back, and keeps favorites', async () => {
    await saveDevicePrefs({ presentationMode: 'game_menu' });
    const container = await mountApp();
    expect(await until(() => Boolean(container.querySelector('[data-testid="game-menu-hub"]')))).toBe(true);
    expect(container.querySelector('.dp-sidebar')).toBeNull();
    expect(container.querySelector('[data-shell="game_menu"]')).toBeTruthy();

    // Tiles for the visible modules, with categories and the details panel.
    const tasksTile = await until(() => Boolean(container.querySelector('[data-gm-tile="tasks"]')))
      ? container.querySelector<HTMLButtonElement>('[data-gm-tile="tasks"]')! : null;
    expect(tasksTile).toBeTruthy();
    expect(container.querySelectorAll('[data-gm-section]').length).toBeGreaterThan(3);
    await act(async () => { tasksTile!.focus(); });
    expect(container.querySelector('[data-testid="game-menu-details"]')!.textContent).toContain('Tasks');

    // Favorites persist per device.
    const favorite = Array.from(container.querySelectorAll<HTMLButtonElement>('[data-testid="game-menu-details"] button'))
      .find(button => button.getAttribute('aria-pressed') !== null)!;
    const wasFavorite = favorite.getAttribute('aria-pressed') === 'true';
    await act(async () => { favorite.click(); });
    expect(await until(() => {
      const prefs = container.querySelector('[data-testid="game-menu-details"] button[aria-pressed]');
      return prefs?.getAttribute('aria-pressed') === String(!wasFavorite);
    })).toBe(true);
    const stored = await getDevicePrefs();
    const contexts = Object.values((stored.layout as { contexts: Record<string, { gameMenu: { favorites: string[] } }> }).contexts);
    expect(contexts.some(context => context.gameMenu.favorites.includes('tasks') === !wasFavorite)).toBe(true);

    // Opening a tile shows the module under the menu bar; the hub is gone.
    // (Removing Tasks from Favorites removes its tile there, so open its own category.)
    await act(async () => { container.querySelector<HTMLButtonElement>('[data-gm-section="planning"]')!.click(); });
    expect(await until(() => Boolean(container.querySelector('[data-gm-tile="tasks"]')))).toBe(true);
    await act(async () => { container.querySelector<HTMLButtonElement>('[data-gm-tile="tasks"]')!.click(); });
    expect(await until(() => !container.querySelector('[data-testid="game-menu-hub"]'))).toBe(true);
    expect(container.querySelector('.dp-gm-module-bar')!.textContent).toContain('Tasks');
    expect(await until(() => Boolean(container.querySelector('[data-view="tasks"]')))).toBe(true);

    // Escape returns to the menu; the module stays mounted behind it (drafts are kept).
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    expect(await until(() => Boolean(container.querySelector('[data-testid="game-menu-hub"]')))).toBe(true);
    expect(container.querySelector('[data-view="tasks"]')).toBeTruthy();
    await act(async () => { container.querySelector<HTMLButtonElement>('[data-testid="game-menu-resume"]')!.click(); });
    expect(await until(() => !container.querySelector('[data-testid="game-menu-hub"]'))).toBe(true);

    // System Back from a module goes to the menu after the module's own steps.
    let handled = false;
    await act(async () => { handled = handleBack(); });
    expect(handled).toBe(true);
    expect(await until(() => Boolean(container.querySelector('[data-testid="game-menu-hub"]')))).toBe(true);
  }, 30_000);

  it('does not take Escape from a text field', async () => {
    await saveDevicePrefs({ presentationMode: 'game_menu' });
    window.history.replaceState(null, '', '#view/notes');
    const container = await mountApp();
    expect(await until(() => Boolean(container.querySelector('.dp-gm-module-bar')) && !container.querySelector('[data-testid="game-menu-hub"]'))).toBe(true);
    const field = document.body.appendChild(document.createElement('input'));
    field.type = 'text';
    field.focus();
    await act(async () => { field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    await tick();
    expect(container.querySelector('[data-testid="game-menu-hub"]')).toBeNull();
    field.remove();
  });
});

describe('Prompt 2.4 module frames for one module', () => {
  async function overrideNotes(mode: string, shell: string) {
    const settings = await getOrInitSettings();
    await saveDevicePrefs({
      presentationMode: shell,
      layout: { version: 1, contexts: { [layoutContextKey(settings)]: { ...emptyLayoutContext(), moduleOverrides: { notes: mode } } } },
    } as Parameters<typeof saveDevicePrefs>[0]);
    window.history.replaceState(null, '', '#view/notes');
    return mountApp();
  }

  it('gives a module set to Game Menu its menu band of action tiles inside another layout', async () => {
    const container = await overrideNotes('game_menu', 'advanced');
    expect(await until(() => Boolean(container.querySelector('[data-testid="module-menu-band"]')))).toBe(true);
    const stage = container.querySelector('.dp-module-stage[data-view="notes"]')!;
    expect(stage.getAttribute('data-module-frame')).toBe('game_menu');
    const tiles = Array.from(container.querySelectorAll<HTMLButtonElement>('[data-testid="module-menu-band"] .dp-mmb-tile'));
    expect(tiles.map(tile => tile.textContent?.trim())).toEqual(expect.arrayContaining(['New note', 'Layout and settings']));
    // Arrow keys move between the tiles (jsdom has no layout, so the tiles get a row of boxes).
    tiles.forEach((tile, index) => {
      const rect = { left: index * 120, top: 0, width: 110, height: 80, right: index * 120 + 110, bottom: 80, x: index * 120, y: 0, toJSON: () => ({}) };
      tile.getBoundingClientRect = () => rect as DOMRect;
      tile.getClientRects = () => [rect] as unknown as DOMRectList;
    });
    tiles[0].focus();
    await act(async () => { tiles[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })); });
    expect(document.activeElement).toBe(tiles[1]);
    // Other modules keep the app's own layout.
    expect(container.querySelector('[data-testid="module-workspace"]')).toBeNull();
  }, 30_000);

  it('gives a module set to Computer its toolbar and widgets panel', async () => {
    const container = await overrideNotes('computer', 'advanced');
    expect(await until(() => Boolean(container.querySelector('[data-testid="module-workspace"]')))).toBe(true);
    const toolbar = container.querySelector('[data-testid="module-workspace"] [role="toolbar"]')!;
    expect(toolbar.textContent).toContain('New note');
    const toggle = toolbar.querySelector<HTMLButtonElement>('button[aria-pressed]')!;
    const open = toggle.getAttribute('aria-pressed') === 'true';
    await act(async () => { toggle.click(); });
    expect(container.querySelector('[data-testid="module-workspace"]')!.getAttribute('data-panel')).toBe(open ? 'closed' : 'open');
    expect(container.querySelector('[data-testid="module-menu-band"]')).toBeNull();
  }, 30_000);

  it('draws no extra frame when the whole app already uses that layout', async () => {
    const container = await overrideNotes('game_menu', 'game_menu');
    expect(await until(() => Boolean(container.querySelector('.dp-module-stage[data-view="notes"]')))).toBe(true);
    await tick(200);
    expect(container.querySelector('[data-testid="module-menu-band"]')).toBeNull();
    expect(container.querySelector('.dp-module-stage[data-view="notes"]')!.hasAttribute('data-module-frame')).toBe(false);
  }, 30_000);
});

describe('Prompt 2.4 deep links at start-up', () => {
  it('opens the linked view rather than the start-up view', async () => {
    await db.settings.put({ ...(await getOrInitSettings()), startupView: 'calendar' });
    window.history.replaceState(null, '', '#view/notes');
    const container = await mountApp();
    expect(await until(() => Boolean(container.querySelector('.dp-module-stage[data-view="notes"]')))).toBe(true);
    await tick(200);
    expect(container.querySelector('.dp-module-stage[data-view="notes"]')).toBeTruthy();
    expect(container.querySelector('.dp-module-stage[data-view="calendar"]')).toBeNull();
  }, 30_000);

  it('still opens the start-up view without a link', async () => {
    await db.settings.put({ ...(await getOrInitSettings()), startupView: 'notes' });
    const container = await mountApp();
    expect(await until(() => Boolean(container.querySelector('.dp-module-stage[data-view="notes"]')))).toBe(true);
  }, 30_000);
});

describe('Prompt 2.4 Computer shell', () => {
  it('shows the sidebar, tabs, inspector toggle and status bar, and persists tabs and pane widths', async () => {
    await saveDevicePrefs({ presentationMode: 'computer' });
    const container = await mountApp();
    expect(await until(() => Boolean(container.querySelector('[data-testid="computer-sidebar"]')))).toBe(true);
    expect(container.querySelector('.dp-sidebar')).toBeNull();
    expect(container.querySelector('[data-testid="computer-status-bar"]')).toBeTruthy();

    // Opening a module from the sidebar adds a tab, stored per device.
    const notes = Array.from(container.querySelectorAll<HTMLButtonElement>('.dp-cs-nav-item')).find(button => button.textContent?.trim() === 'Notes')!;
    await act(async () => { notes.click(); });
    expect(await until(() => Boolean(container.querySelector('#dp-cs-tab-notes[aria-selected="true"]')))).toBe(true);
    expect(await until(() => {
      void getDevicePrefs().then(prefs => { (globalThis as { __prefs?: unknown }).__prefs = prefs; });
      const prefs = (globalThis as { __prefs?: { layout?: { contexts: Record<string, { computer: { openTabs: string[] } }> } } }).__prefs;
      return Boolean(prefs?.layout && Object.values(prefs.layout.contexts).some(context => context.computer.openTabs.includes('notes')));
    })).toBe(true);

    // The sidebar separator resizes from the keyboard and the width is kept.
    const separator = container.querySelector<HTMLElement>('[role="separator"][aria-label="Resize the sidebar"]')!;
    const before = Number(separator.getAttribute('aria-valuenow'));
    await act(async () => { separator.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })); });
    expect(await until(() => Number(container.querySelector('[role="separator"][aria-label="Resize the sidebar"]')!.getAttribute('aria-valuenow')) === before + 16)).toBe(true);

    // The inspector opens with a registered widget.
    const inspectorToggle = container.querySelector<HTMLButtonElement>('button[aria-label="Show the inspector"]')!;
    await act(async () => { inspectorToggle.click(); });
    expect(await until(() => Boolean(container.querySelector('[data-testid="computer-inspector"] [data-widget]')))).toBe(true);

    // A context menu opens from the keyboard (Shift+F10) on a module and closes with Escape.
    await act(async () => { notes.focus(); notes.dispatchEvent(new KeyboardEvent('keydown', { key: 'F10', shiftKey: true, bubbles: true })); });
    expect(await until(() => Boolean(document.querySelector('[data-testid="context-menu"]')))).toBe(true);
    const menu = document.querySelector<HTMLElement>('[data-testid="context-menu"]')!;
    await act(async () => { menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    expect(await until(() => !document.querySelector('[data-testid="context-menu"]'))).toBe(true);

    // Only one module stage is mounted: two editors never write the same record.
    expect(container.querySelectorAll('.dp-module-stage').length).toBe(1);
  }, 30_000);
});
