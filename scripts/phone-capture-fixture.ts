// Prompt 2.4 (Checkpoint A, Q): sample data for before-and-after screen captures.
//
// Writes the application's own sample records (the same ones "Load sample data" and the Layout Explorer previews use)
// and default settings to a JSON file, so scripts/capture-phone-screens.mjs can give two builds identical data.
// Contains only built-in sample content; never reads a real database.
// Usage: node node_modules/tsx/dist/cli.mjs scripts/phone-capture-fixture.ts <out.json> [YYYY-MM-DD]

import 'fake-indexeddb/auto';
import { writeFileSync } from 'node:fs';

async function main() {
  const [out, day] = process.argv.slice(2);
  if (!out) throw new Error('Usage: phone-capture-fixture.ts <out.json> [YYYY-MM-DD]');
  const { db, getOrInitSettings } = await import('../src/core/db');
  const { seedSampleData } = await import('../src/data/sampleData');
  const { PHONE_MODULE_MATRIX } = await import('../src/core/phoneModeMatrix');
  const today = day ?? new Date().toISOString().slice(0, 10);
  const settings = await getOrInitSettings();
  await db.settings.put({ ...settings, onboardingCompleted: true, weatherEnabled: false });
  await seedSampleData(today);
  const records = await db.records.toArray();
  const storedSettings = await db.settings.get('app-settings');
  writeFileSync(out, JSON.stringify({ today, views: Object.keys(PHONE_MODULE_MATRIX), settings: storedSettings, records }, null, 1));
  console.log(`Wrote ${records.length} sample records for ${today} to ${out}`);
}

void main().catch(error => { console.error(error); process.exit(1); });
