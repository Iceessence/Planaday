#!/usr/bin/env node
// Prompt 2.4.1 (Checkpoint A): writes the nested-workflow inventory used by the redesign batches.
//
//   node scripts/presentation-inventory.mjs           write docs/development-program/presentation-inventory.json
//   node scripts/presentation-inventory.mjs --check   exit 1 when the committed file is out of date
//   node scripts/presentation-inventory.mjs --summary print counts per view and kind
//
// tests/redesignCoverage241.test.ts runs the same comparison, so a new dialog, sheet, form, tab or action cannot reach
// main without appearing in the inventory (and so in its view's batch).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { nestedInventory } from './lib/nestedInventory.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const file = path.join(root, 'docs/development-program/presentation-inventory.json');
const args = new Set(process.argv.slice(2));

export function renderInventory() {
  const views = nestedInventory(root).sort((a, b) => a.view.localeCompare(b.view));
  const totals = {};
  for (const view of views) for (const piece of view.pieces) totals[piece.kind] = (totals[piece.kind] ?? 0) + 1;
  return `${JSON.stringify({ format: 'planaday-presentation-inventory', version: 1, views: views.length, totals, entries: views }, null, 1)}\n`;
}

const text = renderInventory();
if (args.has('--check')) {
  const current = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n') : '';
  if (current !== text) { console.error('presentation-inventory.json is out of date: run node scripts/presentation-inventory.mjs'); process.exit(1); }
  console.log('presentation-inventory.json is current');
} else if (args.has('--summary')) {
  const data = JSON.parse(text);
  console.log(`${data.views} views`, data.totals);
  for (const entry of data.entries) {
    const by = {};
    for (const piece of entry.pieces) by[piece.kind] = (by[piece.kind] ?? 0) + 1;
    console.log(entry.view.padEnd(16), JSON.stringify(by));
  }
} else {
  fs.writeFileSync(file, text);
  console.log(`Wrote ${path.relative(root, file)}`);
}
