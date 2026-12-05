// Prompt 2.0 (KI-114-2): every module opens while the database holds a sparse item of every record category, such as a
// record written by an older release, an import or another device with only its identity and an empty detail object.
// An item a view cannot show is kept apart for repair instead of failing its module, and a repaired item is shown in
// every module. Found in the packaged acceptance of 5.1.1 (Thought Inbox, Recipes, Meal Planner, Physical Planner,
// Chores and Game Dev Studio). All records are synthetic fixtures.
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { db, getOrInitSettings } from '../src/core/db';
import { recordRenderIssue } from '../src/core/recordValidation';
import { repairDamagedRecord } from '../src/core/repository';
import { stopSyncDaemon } from '../src/core/sync';
import type { LifeRecord, RecordType } from '../src/core/types';

if (typeof HTMLDialogElement !== 'undefined') {
  HTMLDialogElement.prototype.showModal ??= function () { this.setAttribute('open', ''); };
  HTMLDialogElement.prototype.close ??= function () { this.removeAttribute('open'); this.dispatchEvent(new Event('close')); };
}

const TYPES: RecordType[] = [
  'task', 'chore', 'habit', 'goal', 'routine', 'event', 'timeblock', 'note', 'notebook', 'thought', 'diary', 'life_event',
  'countdown', 'alarm', 'timer', 'interval_preset', 'recipe', 'pantry_lot', 'pantry_zone', 'meal_plan', 'food_log',
  'grocery_item', 'person', 'household_member', 'medication', 'workout', 'wellness_log', 'bill', 'budget_envelope', 'expense',
  'warranty', 'wishlist_item', 'review_card', 'media_item', 'hobby_project', 'trip', 'packing_template', 'party', 'gift',
  'home_asset', 'vehicle', 'pet_plant', 'storage_item', 'custom_space', 'decor_item', 'custom_sticker', 'automation_rule',
  'spread_template', 'saved_view', 'period_reflection', 'triage_item', 'context_mode', 'quick_capture', 'planner_book',
  'planner_page', 'lab_sample', 'lab_subcontract', 'lab_inventory', 'lab_order', 'lab_budget', 'lab_price_entry',
  'lab_price_template', 'lab_research', 'lab_email_draft', 'lab_task', 'lab_meeting', 'lab_calibration', 'lab_wet_nir',
  'lab_work_hour', 'lab_qms_item', 'calc_saved', 'spreadsheet', 'presentation', 'project', 'custom_schema', 'custom_entity',
  'game_project',
];
const NOW = '2026-11-20T08:00:00.000Z';
/** Chores, events and alarms already had their checks; their sparse forms here are the smallest valid ones. */
const SPARSE: Partial<Record<RecordType, Record<string, unknown>>> = {
  chore: { nextDueDate: '2026-11-20' }, event: { startDate: '2026-11-20' }, alarm: { time: '05:30' },
};
const sparse = (type: RecordType): LifeRecord => ({
  id: `sparse_${type}`, workspaceId: 'ws_personal', type, title: `Sparse ${type}`, status: 'active', createdAt: NOW, updatedAt: NOW,
  deletedAt: null, tags: [], links: [], payload: { ...(SPARSE[type] ?? {}) }, rev: 1, deviceId: 'dev_fixture',
});
const tick = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 40)); });

/** Opens every module from the sidebar and returns the ones that failed or showed an item error. */
async function openEveryModule() {
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  await act(async () => { root.render(<App />); });
  try {
    for (let i = 0; i < 60 && !container.querySelector('.dp-sidebar .dp-nav-btn'); i++) await tick();
    const labels = Array.from(container.querySelectorAll('.dp-sidebar .dp-nav-btn'), button => button.textContent!.trim());
    const failures: string[] = [];
    for (const label of labels) {
      const button = Array.from(container.querySelectorAll<HTMLButtonElement>('.dp-sidebar .dp-nav-btn'))
        .find(candidate => candidate.textContent!.trim() === label);
      if (!button) continue;
      await act(async () => { button.click(); });
      for (let i = 0; i < 4; i++) await tick();
      if (container.querySelector('[data-testid="app-recovery"]')) return { labels, failures: [...failures, `${label}: planner failed`], banner: '' };
      if (container.querySelector('[data-testid="module-error"]')) failures.push(`${label}: module failed`);
      const itemErrors = container.querySelectorAll('[data-testid="record-error"]').length;
      if (itemErrors) failures.push(`${label}: ${itemErrors} item(s) failed`);
    }
    return { labels, failures, banner: container.querySelector('[data-testid="damaged-items-banner"]')?.textContent ?? '' };
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
}

afterEach(() => {
  stopSyncDaemon();
  vi.restoreAllMocks();
});

describe('Prompt 2.0 KI-114-2: sparse items of every category', () => {
  it('keeps every module open, sets unrenderable items apart, and shows them everywhere once repaired', async () => {
    const thrown: string[] = [];
    vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      const error = args.find(arg => arg instanceof Error);
      if (error instanceof TypeError) thrown.push(String(error.stack).split('\n').slice(0, 2).join(' '));
    });
    await Promise.all(db.tables.map(table => table.clear()));
    const settings = await getOrInitSettings();
    await db.settings.put({ ...settings, onboardingCompleted: true, operatingMode: 'offline-computer', interfaceMode: 'advanced' });
    await db.records.bulkPut(TYPES.map(sparse));
    const damaged = TYPES.filter(type => recordRenderIssue(sparse(type))).sort();
    expect(damaged).toEqual(['food_log', 'meal_plan', 'planner_book', 'recipe', 'thought']);

    const before = await openEveryModule();
    expect(before.labels.length).toBeGreaterThan(40);
    expect(before.failures).toEqual([]);
    expect(before.banner).toContain(`${damaged.length} item(s) could not be shown`);

    for (const type of damaged) {
      const repaired = await repairDamagedRecord(`sparse_${type}`, '2026-11-20');
      expect(recordRenderIssue(repaired), type).toBeUndefined();
    }
    const after = await openEveryModule();
    expect(after.failures).toEqual([]);
    expect(after.banner).toBe('');
    expect(await db.records.count()).toBe(TYPES.length);
    expect(thrown).toEqual([]);
  }, 120_000);
});
