// Prompt 2.4.1 (Checkpoint A and D): synthetic data for populated presentation captures.
//
// Writes the application's built-in sample records (the ones "Load sample data" and Layout Explorer previews use) plus a
// small set of synthetic records for modules the samples leave empty (alarms, a timer, people, a project, a routine,
// expenses, groceries, meals and a food log), with default settings, to one JSON file. scripts/capture-presentations.mjs
// gives every build and every presentation mode exactly this data, so captures compare like with like.
// Every record is created through the application's own createRecord, so it carries the same defaults and validation as
// records made in the app. Nothing here reads or writes a real database: it runs on fake-indexeddb in Node.
// Usage: node node_modules/tsx/dist/cli.mjs scripts/presentation-fixture.ts <out.json> [YYYY-MM-DD] [--samples-only]

import 'fake-indexeddb/auto';
import { writeFileSync } from 'node:fs';
import type { ExpensePayload, FoodLogPayload, GroceryItemPayload, MealPlanPayload } from '../src/core/types';

async function main() {
  const args = process.argv.slice(2);
  const samplesOnly = args.includes('--samples-only');
  const [out, day] = args.filter(arg => !arg.startsWith('--'));
  if (!out) throw new Error('Usage: presentation-fixture.ts <out.json> [YYYY-MM-DD] [--samples-only]');
  const { db, getOrInitSettings } = await import('../src/core/db');
  const { seedSampleData } = await import('../src/data/sampleData');
  const { createRecord } = await import('../src/core/repository');
  const { PHONE_MODULE_MATRIX } = await import('../src/core/phoneModeMatrix');
  const { addDaysIso } = await import('../src/core/temporal');
  const today = day ?? new Date().toISOString().slice(0, 10);
  const settings = await getOrInitSettings();
  await db.settings.put({ ...settings, onboardingCompleted: true, weatherEnabled: false });
  await seedSampleData(today);

  if (!samplesOnly) {
    const synthetic = { isSample: true } as const;
    // Time Suite: two alarms (one recurring on weekdays, one for a single day) and a paused timer.
    const alarm = (time: string, label: string, extra: Record<string, unknown> = {}) => createRecord('alarm', label, {
      time, profile: 'Workday', enabled: true, scheduleType: 'recurring', repeatDays: [1, 2, 3, 4, 5], scheduleDate: null,
      ringtone: 'sunrise_harp', volume: 70, vibrate: true, challenge: 'none', volumeRampSec: 30, snoozeMin: 9, maxSnoozes: 3,
      skipNext: false, ...extra,
    }, synthetic);
    await alarm('06:45', 'Weekday wake-up');
    await alarm('09:30', 'Saturday market', { profile: 'Weekend', scheduleType: 'once', repeatDays: [], scheduleDate: addDaysIso(today, 2) });
    await createRecord('timer', 'Tea steeping', { durationSec: 240, targetEndMs: null, remainingSecWhenPaused: 150 }, synthetic);

    // People and a birthday.
    const sam = await createRecord('person', 'Sam Rivera', { keepInTouchDays: 14, relationship: 'Friend' }, synthetic);
    await createRecord('person', 'Jordan Lee', { keepInTouchDays: 30, relationship: 'Colleague' }, synthetic);
    await createRecord('life_event', "Sam's birthday", { month: 5, day: 12, personId: sam.id }, {
      ...synthetic, category: 'Birthday', links: [{ targetId: sam.id, targetType: 'person', relation: 'person' }],
    });

    // A project, a routine and one more habit.
    await createRecord('project', 'Garden refresh', { status: 'active', linkedRecordIds: [] }, synthetic);
    await createRecord('routine', 'Evening wind-down', { steps: [{ name: 'Tidy the kitchen', minutes: 10 }, { name: 'Lay out clothes', minutes: 5 }, { name: 'Read', minutes: 20 }] }, synthetic);

    // Kitchen: groceries in two aisles, two planned meals and a logged lunch.
    const grocery = (name: string, aisle: string, quantity: number, unit: string, checked = false) => createRecord<GroceryItemPayload>(
      'grocery_item', name, { canonicalName: name.toLowerCase(), quantity, unit, aisle, store: 'Corner Market', checked }, synthetic);
    await grocery('Apples', 'Produce', 6, 'pcs');
    await grocery('Spinach', 'Produce', 1, 'bag');
    await grocery('Greek yogurt', 'Dairy', 2, 'tubs');
    await grocery('Coffee beans', 'Pantry', 1, 'bag', true);
    await createRecord<MealPlanPayload>('meal_plan', 'Lentil soup', { date: today, slot: 'dinner', entryType: 'text', servings: 4, notes: 'Double batch for lunches' }, synthetic);
    await createRecord<MealPlanPayload>('meal_plan', 'Leftover soup', { date: addDaysIso(today, 1), slot: 'lunch', entryType: 'text', servings: 2 }, synthetic);
    await createRecord<FoodLogPayload>('food_log', 'Chicken salad', { date: today, time: '12:30', mealCategory: 'lunch', foodName: 'Chicken salad', rating: 4 }, synthetic);

    // Finance: three expenses this week.
    const expense = (title: string, cents: number, category: string, merchant: string, offset: number) => createRecord<ExpensePayload>('expense', title, {
      amount: cents / 100, amountCents: cents, currency: 'USD', date: addDaysIso(today, offset), category, merchant,
    }, synthetic);
    await expense('Groceries', 4870, 'Food', 'Corner Market', -1);
    await expense('Bus pass', 3000, 'Transport', 'City Transit', -2);
    await expense('Paperback', 1499, 'Books', 'Harbor Books', -4);
  }

  const records = await db.records.toArray();
  const storedSettings = await db.settings.get('app-settings');
  writeFileSync(out, JSON.stringify({ today, views: Object.keys(PHONE_MODULE_MATRIX), settings: storedSettings, records }, null, 1));
  console.log(`Wrote ${records.length} records (${samplesOnly ? 'samples only' : 'samples and synthetic'}) for ${today} to ${out}`);
}

main().then(() => process.exit(0), error => { console.error(error); process.exit(1); });
