// Prompt 2.4.1 (Checkpoint D): the five-mode completion gate that Prompt 2.4.9 must pass before Minimalist (2.5) starts.
//
//   npm run redesign:gate             fail (exit 1) while any routed view is not complete in all five live layouts
//   npm run redesign:gate -- --report print the same report and exit 0 (for records and batch planning)
//   npm run redesign:gate -- --batch 2.4.2   only that batch's views
//
// Complete means `verified` or `prior_reviewed` in src/core/registry/redesignCoverage.ts, which in turn requires
// captures, workflow tests and review evidence recorded by the batch. The gate never reads screenshots or registry
// entries as proof on their own.
import { PHONE_MODULE_MATRIX } from '../src/core/phoneModeMatrix';
import {
  fiveModeGaps, LIVE_MODES, REDESIGN_BATCHES, REDESIGN_STATUSES, type RedesignBatchId, type RedesignStatus,
} from '../src/core/registry/redesignCoverage';
import type { NavView } from '../src/core/types';

const args = process.argv.slice(2);
const report = args.includes('--report');
const batchArg = args.includes('--batch') ? args[args.indexOf('--batch') + 1] as RedesignBatchId : undefined;
if (batchArg && !REDESIGN_BATCHES[batchArg]) {
  console.error(`Unknown batch ${batchArg}. Batches: ${Object.keys(REDESIGN_BATCHES).join(', ')}`);
  process.exit(2);
}
const views = (batchArg ? [...REDESIGN_BATCHES[batchArg].views] : Object.keys(PHONE_MODULE_MATRIX)) as NavView[];
const gaps = fiveModeGaps(views);
const total = views.length * LIVE_MODES.length;

console.log(`Five-mode gate${batchArg ? ` (batch ${batchArg})` : ''}: ${total - gaps.length} of ${total} view × layout combinations complete.`);
const byStatus = new Map<RedesignStatus, number>();
for (const gap of gaps) byStatus.set(gap.status, (byStatus.get(gap.status) ?? 0) + 1);
for (const [status, count] of byStatus) console.log(`  ${String(count).padStart(4)}  ${REDESIGN_STATUSES[status].label}`);
for (const [batch, entry] of Object.entries(REDESIGN_BATCHES) as Array<[RedesignBatchId, (typeof REDESIGN_BATCHES)[RedesignBatchId]]>) {
  if (batchArg && batch !== batchArg) continue;
  const open = gaps.filter(gap => entry.views.includes(gap.view));
  if (!open.length) { console.log(`\n${batch} (${entry.version}) ${entry.title}: complete`); continue; }
  console.log(`\n${batch} (${entry.version}) ${entry.title}: ${open.length} open`);
  for (const view of entry.views) {
    const row = LIVE_MODES.map(mode => {
      const gap = open.find(item => item.view === view && item.mode === mode);
      return `${mode}=${gap ? gap.status : 'complete'}`;
    });
    console.log(`  ${view.padEnd(16)} ${row.join('  ')}`);
  }
}
if (gaps.length && !report) {
  console.error(`\nGate not passed: ${gaps.length} combinations are not complete. Minimalist (2.5) may not start.`);
  process.exit(1);
}
