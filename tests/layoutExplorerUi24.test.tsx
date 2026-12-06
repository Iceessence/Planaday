// @vitest-environment jsdom
// Prompt 2.4 (UX-24-L1–L15): the Layout Explorer in the running app: overview of all seven layouts, comparisons,
// the module matrix, offline questions, applying with the exact scope shown first, trying a layout, keeping it and
// restoring the previous one.
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from '../src/App';
import { __resetBackNavigationForTests } from '../src/core/backNavigation';
import { db, getDevicePrefs, getOrInitSettings, saveDevicePrefs } from '../src/core/db';
import { exitLayoutPreview } from '../src/core/layout/layoutPreview';
import { ASPECTS } from '../src/core/registry/presentationRegistry';

if (typeof HTMLDialogElement !== 'undefined') {
  HTMLDialogElement.prototype.showModal ??= function () { this.setAttribute('open', ''); };
  HTMLDialogElement.prototype.close ??= function () { this.removeAttribute('open'); this.dispatchEvent(new Event('close')); };
}

const tick = (ms = 40) => act(async () => { await new Promise(resolve => setTimeout(resolve, ms)); });
async function until(check: () => boolean, attempts = 300) {
  for (let i = 0; i < attempts && !check(); i++) await tick();
  return check();
}
const click = async (element: Element | null | undefined) => {
  if (!element) throw new Error('element not found');
  await act(async () => { (element as HTMLElement).click(); });
};
const button = (root: ParentNode, text: string | RegExp) => Array.from(root.querySelectorAll<HTMLButtonElement>('button'))
  .find(item => typeof text === 'string' ? item.textContent?.trim() === text : text.test(item.textContent ?? ''));
async function choose(select: HTMLSelectElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, value);
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
}
async function type(input: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

let mounted: Array<{ root: Root; container: HTMLElement }> = [];
async function openExplorer(hash = '#settings/layout_explorer') {
  window.history.replaceState(null, '', hash);
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  mounted.push({ root, container });
  await act(async () => { root.render(<App />); });
  expect(await until(() => Boolean(container.querySelector('[data-testid="layout-explorer"]')))).toBe(true);
  return container;
}
const explorer = (container: HTMLElement) => container.querySelector<HTMLElement>('[data-testid="layout-explorer"]')!;
const tab = async (container: HTMLElement, id: string) => {
  await click(container.querySelector(`#lx-tab-${id}`));
  expect(container.querySelector(`#lx-tab-${id}`)!.getAttribute('aria-selected')).toBe('true');
};
const overrides = async () => {
  const prefs = await getDevicePrefs();
  return Object.values(prefs.layout?.contexts ?? {})[0]?.moduleOverrides ?? {};
};

beforeEach(async () => {
  __resetBackNavigationForTests();
  exitLayoutPreview();
  await db.records.clear();
  await db.settings.clear();
  await db.settings.put({ ...(await getOrInitSettings()), onboardingCompleted: true });
  await saveDevicePrefs({ presentationMode: 'advanced' });
});

afterEach(async () => {
  for (const { root, container } of mounted) {
    await act(async () => { root.unmount(); });
    container.remove();
  }
  mounted = [];
  exitLayoutPreview();
  window.history.replaceState(null, '', '#');
});

describe('Prompt 2.4 Layout Explorer', () => {
  it('describes all seven layouts and keeps the planned ones unavailable', async () => {
    const container = await openExplorer();
    const cards = Array.from(container.querySelectorAll<HTMLElement>('.dp-lx-mode'));
    expect(cards.map(card => card.dataset.mode)).toEqual(['simple', 'advanced', 'phone', 'game_menu', 'computer', 'minimalist', 'custom']);
    const advanced = cards.find(card => card.dataset.mode === 'advanced')!;
    expect(advanced.textContent).toContain('In use');
    expect(button(advanced, 'Use…')).toBeUndefined();
    for (const [mode, prompt] of [['minimalist', '2.5'], ['custom', '2.6']] as const) {
      const card = cards.find(item => item.dataset.mode === mode)!;
      expect(card.textContent).toContain(`Planned for Prompt ${prompt}`);
      expect(card.textContent).toContain('Not available yet');
      expect(card.querySelectorAll('button')).toHaveLength(0);
    }
    for (const card of cards) {
      expect(card.textContent).toMatch(/Strengths/);
      expect(card.textContent).toMatch(/Tradeoffs/);
      expect(card.querySelectorAll('dt').length).toBe(6);
    }
    expect(container.querySelector('[aria-label="Layout recommendations"]')).toBeTruthy();
  }, 30_000);

  it('compares one module across layouts, filters by area and shows differences only', async () => {
    const container = await openExplorer();
    await tab(container, 'compare');
    await click(button(explorer(container), 'One module'));
    await choose(container.querySelector<HTMLSelectElement>('[data-testid="layout-compare"] select')!, 'music');
    const columns = () => Array.from(container.querySelectorAll<HTMLElement>('.dp-lx-column'));
    expect(columns().map(column => column.querySelector('h3')!.textContent)).toEqual(['Advanced', 'Simple']);
    expect(columns()[0].querySelectorAll('dt')).toHaveLength(ASPECTS.length);
    expect(columns()[0].textContent).toContain('queue');

    // Show differences only drops the rows both layouts describe the same way.
    const all = columns()[0].querySelectorAll('dt').length;
    await click(container.querySelector('[data-testid="layout-compare"] [role="switch"], [data-testid="layout-compare"] input[type="checkbox"]'));
    expect(columns()[0].querySelectorAll('dt').length).toBeLessThanOrEqual(all);

    // Filters narrow the comparison to one area.
    await click(button(container.querySelector('[aria-label="Compare by"]')!, 'Navigation'));
    const labels = Array.from(columns()[0].querySelectorAll('dt')).map(item => item.textContent);
    expect(labels).toContain('Navigation');
    expect(labels).not.toContain('Widgets and information panels');
    expect(container.querySelector('.dp-lx-filters summary')!.textContent).toContain('navigation');

    // Planned layouts can be compared, but never tried or applied.
    await click(button(container.querySelector('[aria-label="Layouts to compare"]')!, 'Minimalist (planned)'));
    const planned = columns().find(column => column.querySelector('h3')!.textContent === 'Minimalist')!;
    expect(planned.textContent).toContain('Planned');
    expect(button(planned, /Try it|Use…/)).toBeUndefined();
  }, 30_000);

  it('opens any module in any layout from the matrix and answers questions offline', async () => {
    const container = await openExplorer();
    await tab(container, 'matrix');
    const rows = container.querySelectorAll('.dp-lx-matrix tbody tr');
    expect(rows.length).toBeGreaterThan(50);
    const chores = container.querySelector('.dp-lx-matrix tr[data-module="chores"]')!;
    expect(chores.querySelectorAll('td')).toHaveLength(7);
    await click(chores.querySelectorAll('td button')[2]);
    const details = container.querySelector('[data-testid="layout-matrix-details"]')!;
    expect(details.textContent).toContain('Chores in Phone');
    expect(details.querySelectorAll('dt')).toHaveLength(ASPECTS.length);

    await tab(container, 'ask');
    await type(container.querySelector<HTMLInputElement>('[data-testid="layout-ask"] input')!, 'Which Music layout has a visible queue?');
    const hits = Array.from(container.querySelectorAll('.dp-lx-hits li'));
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.every(hit => hit.textContent!.startsWith('Music'))).toBe(true);
    await click(button(hits[0], 'Compare'));
    expect(container.querySelector('#lx-tab-compare')!.getAttribute('aria-selected')).toBe('true');
  }, 30_000);

  it('shows exactly what changes before applying, applies to one module, and restores the previous layout', async () => {
    const container = await openExplorer('#settings/layout_explorer/notes');
    // Opened for a module, the Explorer compares that module.
    expect(await until(() => Boolean(container.querySelector('[data-testid="layout-compare"]')))).toBe(true);
    await click(button(container.querySelector('[aria-label="Layouts to compare"]')!, 'Computer'));
    const computer = Array.from(container.querySelectorAll<HTMLElement>('.dp-lx-column')).find(column => column.querySelector('h3')!.textContent === 'Computer')!;
    await click(button(computer, 'Use…'));
    const panel = container.querySelector<HTMLElement>('[data-testid="layout-apply-panel"]')!;
    expect(document.activeElement).toBe(panel);
    const onlyNotes = Array.from(panel.querySelectorAll('label')).find(label => label.textContent?.includes('Only Notes'))!;
    expect(onlyNotes.querySelector('input')!.checked).toBe(true);
    expect(panel.querySelector('[data-testid="layout-apply-plan"]')!.textContent).toContain('1 module changes layout: Notes.');
    expect(await overrides()).toEqual({});

    // The whole-app reset says how many module layouts it removes before anything happens.
    await click(Array.from(panel.querySelectorAll('label')).find(label => label.textContent?.includes('every module'))!.querySelector('input'));
    expect(panel.querySelector('[data-testid="layout-apply-plan"]')!.textContent).toMatch(/What changes/);
    await click(onlyNotes.querySelector('input'));

    await click(panel.querySelector('[data-testid="layout-apply-confirm"]'));
    expect(await until(() => Boolean(container.querySelector('[data-testid="layout-apply-done"]')))).toBe(true);
    expect(await overrides()).toEqual({ notes: 'computer' });

    await click(button(container.querySelector('[data-testid="layout-apply-panel"]')!, 'Restore previous layout…'));
    expect(container.querySelector('[data-testid="layout-apply-panel"]')!.textContent).toContain('Go back to the layout from before');
    await click(button(container.querySelector('[data-testid="layout-apply-panel"]')!, 'Restore'));
    expect(await until(() => container.querySelector('[data-testid="layout-apply-done"]')?.textContent === 'The previous layout is back.')).toBe(true);
    expect(await overrides()).toEqual({});
  }, 30_000);

  it('saves a layout as a profile without changing the current layout', async () => {
    const container = await openExplorer();
    const phone = Array.from(container.querySelectorAll<HTMLElement>('.dp-lx-mode')).find(card => card.dataset.mode === 'phone')!;
    await click(button(phone, 'Use…'));
    const panel = container.querySelector<HTMLElement>('[data-testid="layout-apply-panel"]')!;
    await click(Array.from(panel.querySelectorAll('label')).find(label => label.textContent?.includes('layout profile'))!.querySelector('input'));
    await type(panel.querySelector<HTMLInputElement>('input[type="text"]')!, 'Phone evenings');
    await click(panel.querySelector('[data-testid="layout-apply-confirm"]'));
    expect(await until(() => Boolean(container.querySelector('[data-testid="layout-apply-done"]')))).toBe(true);
    const settings = await getOrInitSettings();
    expect(settings.layoutProfiles?.map(profile => profile.name)).toContain('Phone evenings');
    expect(settings.layoutProfiles?.find(profile => profile.name === 'Phone evenings')?.defaultMode).toBe('phone');
    expect((await getDevicePrefs()).presentationMode).toBe('advanced');
  }, 30_000);

  it('tries a layout without saving it, then keeps it from the banner', async () => {
    const container = await openExplorer('#settings/layout_explorer/notes');
    expect(await until(() => Boolean(container.querySelector('[data-testid="layout-compare"]')))).toBe(true);
    await click(button(container.querySelector('[aria-label="Layouts to compare"]')!, 'Game Menu'));
    const gameMenu = Array.from(container.querySelectorAll<HTMLElement>('.dp-lx-column')).find(column => column.querySelector('h3')!.textContent === 'Game Menu')!;
    await click(button(gameMenu, /Try it/));
    expect(await until(() => Boolean(container.querySelector('[data-testid="layout-trial-banner"]')))).toBe(true);
    expect(await until(() => Boolean(container.querySelector('.dp-module-stage[data-view="notes"] [data-testid="module-menu-band"]')))).toBe(true);
    expect(container.querySelector('[data-testid="layout-trial-banner"]')!.textContent).toContain('Trying Notes in Game Menu');
    // Quick actions are paused while trying, and nothing is saved yet.
    expect(button(container.querySelector('[data-testid="module-menu-band"]')!, 'New note')!.disabled).toBe(true);
    expect(await overrides()).toEqual({});

    await click(button(container.querySelector('[data-testid="layout-trial-banner"]')!, 'Keep this layout'));
    expect(await until(() => !container.querySelector('[data-testid="layout-trial-banner"]'))).toBe(true);
    expect(await overrides()).toEqual({ notes: 'game_menu' });
    expect(container.querySelector('[data-testid="module-menu-band"]')).toBeTruthy();
  }, 30_000);

  it('leaves a tried layout without saving anything', async () => {
    const container = await openExplorer();
    const computer = Array.from(container.querySelectorAll<HTMLElement>('.dp-lx-mode')).find(card => card.dataset.mode === 'computer')!;
    await click(button(computer, /Try it in the app/));
    expect(await until(() => Boolean(container.querySelector('[data-shell="computer"]')))).toBe(true);
    await click(button(container.querySelector('[data-testid="layout-trial-banner"]')!, 'Exit preview'));
    expect(await until(() => !container.querySelector('[data-shell="computer"]'))).toBe(true);
    expect((await getDevicePrefs()).presentationMode).toBe('advanced');
  }, 30_000);
});
