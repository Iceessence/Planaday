# Performance baseline

Measurements from November 30, 2026 (Pacific time) on Windows, Node `24.22.3`, Planaday `5.0.0` at `0345fd29a6dc9ec5b25ce4deff0ed1f50fad9dd2`. The focused run used one Vitest worker and synthetic fixtures. The IndexedDB tests used the test implementation. Wall-clock measurements may vary with host load and should be compared using matched environments and fixtures.

```powershell
node node_modules/vitest/vitest.mjs run tests/performance-benchmarks.test.ts tests/scaleBenchmarks.test.ts tests/dailyNotesScale.test.ts tests/musicExpandedAnalytics.test.ts tests/musicRepairsAndAnalytics.test.ts --maxWorkers 1 --reporter=dot --no-color
```

| Fixture and operation | Observed |
| --- | --- |
| Search index, 100,000 records | Build 516.5 ms, query p50 2.30 ms and p95 16.53 ms, and incremental upsert 0.14 ms. |
| IndexedDB CRUD, 100 local actions | p50 0.61 ms and p95 0.97 ms. |
| Planning, 10,000 records across 365 days | Year aggregation 9.66 ms. Month summary 9.33 ms. |
| Notes, 1,000 on one date | Sort 0.46 ms. |
| IndexedDB, 2,000 records | Full scan 8.02 ms. Selective date window 9.76 ms. |
| Music, 100,000 tracks | Combined filter/sort 3.7 ms (1,513 matches). Fisher–Yates shuffle 131.2 ms. Library health 255.8 ms. |
| Music analytics | Completion for 10,000 albums 25.9 ms. Heatmaps over 10,000 events 13.4 ms. Artist rankings 12.1 ms. |
| Web entry and modulepreloads | Generated `dist/index.html` references 10 JavaScript files totaling 2,547,220 raw bytes and 819,493 gzip bytes. Two stylesheets total 61,844 raw bytes and 12,543 gzip bytes. Gzip total is the sum of files compressed individually at level 9. |
| Offline assets | `dist/offline-manifest.json` lists 42 assets. |

These measurements cover synthetic operations and static build output. Browser startup and navigation latency, device memory, scroll frame pacing, live synchronization, and battery impact still need matched runtime measurements. The build preloads PDF/scanner-related assets and reports circular and oversized chunks. Prompt 06 owns performance profiling and regression budgets.

Keep historical metrics and their methodology available for comparison. The [prior performance audit](../../PLANADAY_PERFORMANCE_AUDIT.md) and [paired planning timings](../audits/planaday-final-music-reliability/evidence/planning-benchmark-paired.json) describe earlier revisions and fixtures.
