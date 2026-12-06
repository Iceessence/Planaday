// Prompt 2.2 (S30.02 integration): each real form, rendered with the app's providers and its database, is filled
// through the shared fields the way a user would (clearing, partial values, refused values, separators) and the
// saved business record is checked, not the displayed text. Forms: chore recurrence, task, timer, finance, inventory
// (pantry and lab), recipes, music metadata (smart playlist rules) and connection ports and timeouts.
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppProvider, useApp } from '../src/core/AppContext';
import { buildServiceProfilesFromSettings } from '../src/core/connectionManager';
import { db, getOrInitSettings, updateSettings } from '../src/core/db';
import { createRecord } from '../src/core/repository';
import { stopSyncDaemon } from '../src/core/sync';
import type { LifeRecord } from '../src/core/types';
import type { CustomSmartPlaylistRecord } from '../src/core/offlineMusic';
import type { SmartPlaylistRuleGroup } from '../src/core/musicSmartPlaylists';
import { ConnectionManagerPanel } from '../src/components/Settings/ConnectionManagerPanel';
import { PantryView } from '../src/modules/kitchen/PantryView';
import { RecipesView } from '../src/modules/kitchen/RecipesView';
import { LabWorkspaceView } from '../src/modules/lab/LabWorkspaceView';
import { FinanceView } from '../src/modules/life/FinanceView';
import { SmartPlaylistBuilderModal } from '../src/modules/music/SmartPlaylistBuilderModal';
import { ChoresView } from '../src/modules/plan/ChoresView';
import { QuickGlanceView } from '../src/modules/plan/QuickGlanceView';
import { TasksView } from '../src/modules/plan/TasksView';

function ReadyGate({ children }: { children: React.ReactNode }) {
  const { ready } = useApp();
  return ready ? <>{children}</> : null;
}

const mounted: Array<{ root: ReturnType<typeof createRoot>; el: HTMLElement }> = [];

async function mount(view: React.ReactNode, ready: (el: HTMLElement) => void) {
  const el = document.body.appendChild(document.createElement('div'));
  const root = createRoot(el);
  mounted.push({ root, el });
  await act(async () => { root.render(<AppProvider><ReadyGate>{view}</ReadyGate></AppProvider>); });
  await act(async () => { await vi.waitFor(() => ready(el), { timeout: 4000 }); });
  return el;
}

function setInput(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

/** The control a visible or visually hidden <label> names. */
function field(root: ParentNode, label: string): HTMLInputElement {
  const found = [...root.querySelectorAll('label')].find(l => (l.textContent ?? '').replace(/\*/g, '').trim() === label);
  const input = found?.htmlFor ? document.getElementById(found.htmlFor) : null;
  if (!input) throw new Error(`No field labelled "${label}"`);
  return input as HTMLInputElement;
}

function byAria(root: ParentNode, label: string): HTMLInputElement {
  const input = root.querySelector(`[aria-label="${label}"]`);
  if (!input) throw new Error(`No control "${label}"`);
  return input as HTMLInputElement;
}

function button(root: ParentNode, text: string | RegExp): HTMLButtonElement {
  const found = [...root.querySelectorAll('button')].find(b => {
    const t = (b.textContent ?? '').trim();
    return typeof text === 'string' ? t === text || t.startsWith(text) : text.test(t);
  });
  if (!found) throw new Error(`No button "${text}"`);
  return found as HTMLButtonElement;
}

/** Types each step as a separate input event (clear, partial, final), then leaves the field. */
async function typeAndLeave(input: HTMLInputElement, ...steps: string[]) {
  await act(async () => { input.focus(); });
  for (const step of steps) await act(async () => { setInput(input, step); });
  await act(async () => { input.blur(); });
}

async function submit(form: HTMLFormElement | null) {
  if (!form) throw new Error('No form');
  await act(async () => { form.requestSubmit(); });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 30)); });
}

async function live<T = Record<string, unknown>>(type: string): Promise<Array<LifeRecord<T>>> {
  const all = (await db.records.toArray()) as unknown as Array<LifeRecord<T>>;
  return all.filter(r => r.type === type && !r.deletedAt);
}

const alertText = (input: HTMLInputElement) => {
  const ids = (input.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean);
  return ids.map(id => document.getElementById(id)).find(el => el?.getAttribute('role') === 'alert')?.textContent ?? null;
};

beforeEach(async () => {
  await Promise.all(db.tables.map(t => t.clear()));
  await updateSettings({ operatingMode: 'offline-computer' });
  HTMLDialogElement.prototype.showModal ??= function showModal(this: HTMLDialogElement) { this.setAttribute('open', ''); };
  HTMLDialogElement.prototype.close ??= function close(this: HTMLDialogElement) { this.removeAttribute('open'); };
});

afterEach(async () => {
  while (mounted.length) {
    const item = mounted.pop()!;
    await act(async () => item.root.unmount());
    item.el.remove();
  }
  stopSyncDaemon();
  vi.restoreAllMocks();
});

describe('Prompt 2.2 form integration: planning', () => {
  it('chore recurrence: 7 → cleared → 14 saves a 14-day interval; 0 is refused and creates nothing', async () => {
    const el = await mount(<ChoresView />, e => expect(e.querySelector('#dp-chore-add-form')).not.toBeNull());
    const form = el.querySelector('#dp-chore-add-form') as HTMLFormElement;
    await act(async () => { setInput(field(form, 'Chore name'), 'Water plants'); });
    const interval = field(form, 'Repeat every (days)');

    await typeAndLeave(interval, '', '0');
    expect(alertText(interval)).toBe('Enter a number from 1 to 3,650.');
    await submit(form);
    expect(await live('chore')).toHaveLength(0);

    await typeAndLeave(interval, '', '1', '14');
    expect(alertText(interval)).toBeNull();
    await submit(form);
    const chores = await live<{ intervalDays: number }>('chore');
    expect(chores).toHaveLength(1);
    expect(chores[0].title).toBe('Water plants');
    expect(chores[0].payload.intervalDays).toBe(14);
  });

  it('task: the estimate clears without snapping back, refuses 3, and saves 45 with the task', async () => {
    const el = await mount(<TasksView />, e => expect(e.querySelector('#dp-task-add-form')).not.toBeNull());
    const form = el.querySelector('#dp-task-add-form') as HTMLFormElement;
    await act(async () => { setInput(byAria(form, 'New task title'), 'Book flights'); });
    const estimate = field(form, 'Est (m):');
    const add = button(form, 'Add Task');

    await act(async () => { estimate.focus(); setInput(estimate, ''); });
    expect(estimate.value).toBe('');
    await typeAndLeave(estimate, '3');
    expect(add.disabled).toBe(true);
    expect(alertText(estimate)).toBe('Enter a number from 5 to 480.');

    await typeAndLeave(estimate, '', '4', '45');
    expect(add.disabled).toBe(false);
    await submit(form);
    const tasks = await live('task');
    expect(tasks).toHaveLength(1);
    expect((tasks[0] as unknown as { estimateMin: number }).estimateMin).toBe(45);
  });

  it('timer: Start waits for valid seconds and the running timer gets exactly 90 s', async () => {
    const el = await mount(<QuickGlanceView />, e => expect(button(e, 'Start Timer')).toBeTruthy());
    await act(async () => { button(el, 'Start Timer').click(); });
    const seconds = field(el, 'Timer seconds');
    const form = seconds.closest('form') as HTMLFormElement;
    const start = form.querySelector('button[type="submit"]') as HTMLButtonElement;

    await typeAndLeave(seconds, '', '4');
    expect(start.disabled).toBe(true);
    await typeAndLeave(seconds, '', '9', '90');
    expect(start.disabled).toBe(false);
    await submit(form);
    const timers = await live<{ durationSec: number }>('timer');
    expect(timers).toHaveLength(1);
    expect(timers[0].payload.durationSec).toBe(90);
  });
});

describe('Prompt 2.2 form integration: money and inventory', () => {
  it('finance: a pasted grouped amount keeps its cents, a third decimal is refused, and nothing is rounded', async () => {
    const el = await mount(<FinanceView />, e => expect(e.querySelector('#dp-expense-add-form')).not.toBeNull());
    const form = el.querySelector('#dp-expense-add-form') as HTMLFormElement;
    await act(async () => { setInput(byAria(form, 'Expense'), 'Groceries'); });
    const amount = field(form, 'Expense amount');

    await typeAndLeave(amount, '12.755');
    expect(alertText(amount)).toBe('Use at most 2 decimal places.');
    await submit(form);
    expect(await live('expense')).toHaveLength(0);

    await typeAndLeave(amount, '1,234.56');
    expect(amount.value).toBe('1234.56');
    await submit(form);
    const expenses = await live<{ amount: number }>('expense');
    expect(expenses).toHaveLength(1);
    expect(expenses[0].payload.amount).toBe(1234.56);
  });

  it('pantry: quantity 2.5 and a cleared optional par level are saved as entered, offline', async () => {
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const el = await mount(<PantryView />, e => expect(e.querySelector('#dp-pantry-add-form')).not.toBeNull());
    const form = el.querySelector('#dp-pantry-add-form') as HTMLFormElement;
    await act(async () => { setInput(byAria(form, 'Ingredient or food item'), 'Rice'); });
    const qty = field(form, 'Qty');
    const par = field(form, 'Par Level');

    await typeAndLeave(qty, '-1');
    expect(alertText(qty)).toBe('Enter a number that is not negative.');
    await submit(form);
    expect(await live('pantry_lot')).toHaveLength(0);

    await typeAndLeave(qty, '', '2', '2.', '2.5');
    await typeAndLeave(par, '3');
    await typeAndLeave(par, '');
    await submit(form);
    const lots = await live<{ quantity: number; parLevel?: number }>('pantry_lot');
    expect(lots).toHaveLength(1);
    expect(lots[0].payload.quantity).toBe(2.5);
    expect(lots[0].payload.parLevel).toBeUndefined();
    // Saved locally while the network is down, with one coalesced operation queued for the next sync.
    expect(navigator.onLine).toBe(false);
    const ops = await db.outbox.where('recordId').equals(lots[0].id).toArray();
    expect(ops).toHaveLength(1);
    expect((ops[0].record as LifeRecord<{ quantity: number }>).payload.quantity).toBe(2.5);
    online.mockRestore();
  });

  it('lab inventory: 12.75 units, a refused negative minimum, then minimum 2 and price 19.90', async () => {
    const el = await mount(<LabWorkspaceView />, e => expect(button(e, /^Inventory \(/)).toBeTruthy());
    await act(async () => { button(el, /^Inventory \(/).click(); });
    const name = el.querySelector('input[placeholder="Supply / reagent / consumable name *"]') as HTMLInputElement;
    const form = name.closest('form') as HTMLFormElement;
    await act(async () => { setInput(name, 'Pipette tips'); });

    await typeAndLeave(field(form, 'Qty'), '', '12.75');
    await typeAndLeave(field(form, 'Min'), '-5');
    await submit(form);
    expect(await live('lab_inventory')).toHaveLength(0);

    await typeAndLeave(field(form, 'Min'), '', '2');
    await typeAndLeave(field(form, 'Price'), '19.9');
    await submit(form);
    const items = await live<{ quantity: number; minStock: number; purchasePrice: number }>('lab_inventory');
    expect(items).toHaveLength(1);
    expect(items[0].payload).toMatchObject({ quantity: 12.75, minStock: 2, purchasePrice: 19.9 });
  });

  it('recipes: servings 1 → 25, prep cleared to 0 and a refused cook time hold Save; reopening shows the saved values', async () => {
    await createRecord('recipe', 'Lentil soup', {
      cuisine: 'Home Cooking', mealTypes: ['Dinner'], dietaryBadges: [], difficulty: 'easy',
      servings: 1, prepMin: 10, cookMin: 30, ingredients: [], steps: [],
    });
    const el = await mount(<RecipesView />, e => expect(e.textContent).toContain('Lentil soup'));
    const openEditor = async () => {
      const edit = [...el.querySelectorAll('button')].find(b => /Edit Recipe/.test(b.textContent ?? ''));
      if (!edit) {
        const card = [...el.querySelectorAll('button, [role="button"], .dp-card')].find(n => (n.textContent ?? '').includes('Lentil soup')) as HTMLElement;
        await act(async () => { card.click(); });
      }
      await act(async () => { button(el, /Edit Recipe/).click(); });
      return document.querySelector('#dp-recipe-edit-form') as HTMLFormElement;
    };
    const form = await openEditor();
    const servings = field(form, 'Servings');
    const cook = field(form, 'Cook');
    const save = document.querySelector('button[form="dp-recipe-edit-form"]') as HTMLButtonElement;

    await typeAndLeave(servings, '', '2', '25');
    await typeAndLeave(field(form, 'Prep'), '', '0');
    await typeAndLeave(cook, '10001');
    expect(save.disabled).toBe(true);
    await typeAndLeave(cook, '', '45');
    expect(save.disabled).toBe(false);
    await submit(form);

    const [recipe] = await live<{ servings: number; prepMin: number; cookMin: number }>('recipe');
    expect(recipe.payload).toMatchObject({ servings: 25, prepMin: 0, cookMin: 45 });
    const reopened = await openEditor();
    expect(field(reopened, 'Servings').value).toBe('25');
    expect(field(reopened, 'Cook').value).toBe('45');
  });
});

describe('Prompt 2.2 form integration: music metadata and connections', () => {
  it('smart playlist rules: year and half-star rating values, an invalid rating holding Save, and a cleared song limit', async () => {
    const ruleGroup: SmartPlaylistRuleGroup = {
      kind: 'group', id: 'g1', match: 'all', children: [
        { kind: 'condition', id: 'c_year', field: 'year', operator: 'gte', value: 2000 },
        { kind: 'condition', id: 'c_rating', field: 'rating', operator: 'gte', value: 8 },
      ],
    };
    const initial: CustomSmartPlaylistRecord = {
      id: 'sp_test', profileScope: 'default', name: 'Recent favorites', emoji: '✨', description: '', ruleGroup,
      sortField: 'year', sortDir: 'desc', maxTracks: 50, maxDurationMin: null, autoUpdate: true, autoDownloadOffline: false,
      materializedNavidromeId: null, materializedServerId: null, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
    } as CustomSmartPlaylistRecord;
    const onSave = vi.fn();
    await mount(
      <SmartPlaylistBuilderModal open profileScope="default" initial={initial} allTracks={[]} onClose={() => {}} onSave={onSave} />,
      () => expect(document.querySelectorAll('[aria-label="Rule value"], label').length).toBeGreaterThan(0),
    );
    const values = [...document.querySelectorAll('label')].filter(l => l.textContent?.trim() === 'Rule value')
      .map(l => document.getElementById(l.htmlFor) as HTMLInputElement);
    expect(values).toHaveLength(2);
    const [year, rating] = values;
    const form = year.closest('form') as HTMLFormElement;
    const save = (form.querySelector('button[type="submit"]') ?? document.querySelector(`button[form="${form.id}"]`)) as HTMLButtonElement;

    await typeAndLeave(year, '', '2', '20', '201', '2015');
    await typeAndLeave(rating, '7.55');
    expect(save.disabled).toBe(true);
    await typeAndLeave(rating, '', '7.5');
    expect(save.disabled).toBe(false);
    await typeAndLeave(field(form, 'Max Songs'), '');
    await submit(form);

    expect(onSave).toHaveBeenCalledTimes(1);
    const saved = onSave.mock.calls[0][0] as CustomSmartPlaylistRecord;
    const rules = (saved.ruleGroup as SmartPlaylistRuleGroup).children as Array<{ id: string; value: number }>;
    expect(rules.find(r => r.id === 'c_year')?.value).toBe(2015);
    expect(rules.find(r => r.id === 'c_rating')?.value).toBe(7.5);
    expect(saved.maxTracks).toBeNull();
  });

  it('connections: an endpoint keeps its port, an impossible port is refused, and a timeout is saved once when left', async () => {
    const el = await mount(<ConnectionManagerPanel />, e => expect(e.textContent).toMatch(/Unified Connection Manager/i));
    const url = el.querySelector('input[name="endpointUrl"]') as HTMLInputElement;
    const form = url.closest('form') as HTMLFormElement;

    await typeAndLeave(url, 'http://192.0.2.10:99999');
    expect(url.getAttribute('aria-invalid')).toBe('true');
    expect(el.textContent).toContain('Enter a valid HTTP or HTTPS server address.');

    await typeAndLeave(url, 'http://192.0.2.10:3000');
    expect(url.getAttribute('aria-invalid')).toBe('false');
    await submit(form);
    await act(async () => {
      await vi.waitFor(async () => {
        const profiles = buildServiceProfilesFromSettings(await getOrInitSettings());
        const urls = profiles.flatMap(p => p.endpoints.map(e => e.url));
        expect(urls).toContain('http://192.0.2.10:3000');
      });
    });

    const probe = field(el, 'Probe Timeout (ms)');
    const writes = vi.spyOn(db.settings, 'put');
    await act(async () => { probe.focus(); });
    for (const step of ['', '2', '25', '250', '2500']) await act(async () => { setInput(probe, step); });
    expect(writes).not.toHaveBeenCalled();
    await act(async () => { probe.blur(); });
    await act(async () => {
      await vi.waitFor(async () => {
        const profiles = buildServiceProfilesFromSettings(await getOrInitSettings());
        expect(profiles.some(p => p.probeTimeoutMs === 2500)).toBe(true);
      });
    });

    await typeAndLeave(probe, '100');
    expect(alertText(probe)).toBe('Enter a number from 500 to 15,000.');
    const profiles = buildServiceProfilesFromSettings(await getOrInitSettings());
    expect(profiles.some(p => p.probeTimeoutMs === 100)).toBe(false);
  });
});
