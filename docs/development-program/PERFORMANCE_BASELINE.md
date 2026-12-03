# Performance baseline

## Prompt 1.9 collaboration credit benchmark

On 50,000 synthetic historical events referencing 5,000 tracks, the local focused run built legacy artist rankings in 215.6 ms and equal-split rankings in 210.6 ms. In the concurrent full local suite the same fixture took 514.8 ms and 535.9 ms respectively. Verify-only CI measured 655.5 ms and 517.9 ms. Both policies allocated 12,000,000 seconds in that fixture. These measurements describe host-side fixtures. Mobile latency remains unmeasured.

In the 100,000-catalog-track/10,000-event regression, the 5.0.16 post-release CI run ranked 40 artists with listening history in 37.9 ms. The 5.0.17 publish run took 833.3 ms and ranked 1,000 artists, including those with catalog tracks and no plays. That cold ranking has more work, including distinct track memberships and rating counts for catalog-only artists. At 1,250 events the publish run took 22.0 ms for the device-filtered report, compared with 41.3 ms in the 5.0.16 post-release run. These runs use separate CI runners. The signed emulator and portable-app fixtures verified playback while keeping the mobile performance measurement open.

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

## Prompt 01 candidate rerun

On November 30, 2026 (Pacific time), the application candidate at `979432b1f7ed3bb12f3f5549e9b6a23dcee9bea5` passed the same one-worker suite with **24 tests in 5 files**. Search over 100,000 records measured 16.19 ms p95 and local CRUD measured 1.33 ms p95. The 10,000-record planning fixture ran year aggregation in 12.38 ms and month aggregation in 4.74 ms. The covered 100,000-track filter/sort and shuffle took 3.7 ms and 126.3 ms respectively. These are single local runs with the existing fixtures. The preferred endpoint probe yields to a verified alternate after 250 ms when the preferred address stalls, as exercised in the fixture test.

Keep historical metrics and their methodology available for comparison. The [prior performance audit](../../PLANADAY_PERFORMANCE_AUDIT.md) and [paired planning timings](../audits/planaday-final-music-reliability/evidence/planning-benchmark-paired.json) describe earlier revisions and fixtures.

## Prompt 1.7 offline artwork scale benchmark (5.0.15)

Measured December 2, 2026 on Windows (Node `24.17.0`, Vitest `3.2.7`, synthetic PNG fixtures in `tests/musicArtworkPrompt17.test.tsx`):

- **1,000 tracks across 100 albums concurrent artwork resolution:** **384 ms** total wall time, coalesced to bounded unique album/coverArt fetches with maximum in-flight provider concurrency `<= 3` (verified via `AsyncSemaphore(3)` and `inFlightProviderFetch`).
- **Memory & disk bounds:** Bounded lazy ObjectURL cache capped at `96` entries with automatic `URL.revokeObjectURL` eviction; unpinned disk cache capped at `96 MiB` / `1,200` entries with LRU eviction strictly sparing pinned offline covers and manual overrides.
- **Production bundle verification (`5.0.15`):** `dist/` built cleanly (`2,011` modules in `5.44 s`) and mounted `#root` (`77,794` bytes) in headless Edge/Chromium with `0` uncaught runtime exceptions.

## Prompt 1.8 music sync benchmark (5.0.16)

Measured December 2, 2026 with the synthetic fixtures in `tests/musicSyncPrompt18.test.ts` against a disposable local server (Windows, Node `24.17.0`), and again in GitHub Actions:

| Measure | Local | CI |
| --- | --- | --- |
| Record one listen (local write, no network) | ≈0.29 ms | 0.33 ms |
| Upload 1,250 listens (bounded batches) | ≈630 ms, 7 pushes | 601 ms, 7 pushes |
| Upload size | ≈1,210 bytes per listen | 1,210 bytes per listen |
| Paged pull of 1,250 listens on a new device | ≈205 ms | 136 ms |
| Device-filtered listening report | ≈12 ms | 19 ms |

Uploads are batched and acknowledged, pulls are paged by sequence number using `idx_records_ws_type_seq`, and analytics run on demand rather than per listen. Sync runs within the existing cadence and Sync Now. There is no extra polling.
