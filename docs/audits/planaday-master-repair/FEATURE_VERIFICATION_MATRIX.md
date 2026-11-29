# Planaday Master Repair — Feature Verification Matrix (§131 Classified)

**Branch:** `codex/planaday-master-repair`  
**Release:** `5.0.0`  
**Date:** 2026-11-29  

## Verification Taxonomy (§131)

- **Verified Automated**: Exercised by deterministic TypeScript checks, Vitest unit/integration/benchmark suites, or Python compile checks on the current build.
- **Verified Visual (Chrome 158 CDP)**: Exercised against a live isolated Planaday server + production Vite bundle in headless `Chrome/158.0.8127.88` with DOM geometry checks, zero console/page errors, and direct screenshot inspection.
- **Code-Inspected / Environment-Blocked**: Source and workflow logic verified on disk, but live execution requires hardware/services unavailable in this workstation environment (documented explicitly).

## Feature & Subsystem Matrix

| Area | Feature / Behavior | Verification Class | Evidence |
| --- | --- | --- | --- |
| **Calendar Hub** | Flow Calendar startup default for new users (`startupView: 'calendar'`), legacy backfill (`'today'`), state preservation, click-to-Day/preview, Date Context Menu | **Verified Automated + Verified Visual (Chrome 158 CDP)** | `tests/mobileNavSettings.test.ts`, `tests/ui-smoke.test.tsx`, `evidence/after/desktop-1440-00-landing.png`, `evidence/after/desktop-1440-dark-calendar.png` |
| **4-Period Spreads** | Canonical Day / Week / Month / Year aggregation (`src/core/periodSpreads.ts`), padding-cell exclusion, 365/366 leap year mosaic, shared `<PeriodNavToolbar />` | **Verified Automated + Verified Visual (Chrome 158 CDP)** | `tests/periodSpreads.test.ts`, `evidence/after/desktop-1440-02-daily.png`, `desktop-1440-planner-week.png`, `desktop-1440-planner-month.png`, `desktop-1440-planner-year.png` |
| **Unlimited Daily & Period Notes** | 100 & 1,000 independent daily notes on one date, 25-item pagination, per-date manual reorder (`reorderDailyNotesForDate`), Period Notes tab, multi-select bulk actions | **Verified Automated + Verified Visual (Chrome 158 CDP)** | `tests/dailyNotesScale.test.ts`, `tests/daily-notes-relationships.test.ts`, `evidence/after/mobile-390-02-notes.png` |
| **Tasks & Chores Polish** | Concurrent completion double-click guard, plain-English `computeChoreFreshnessAtDate` explanation, chore duplication, opt-in pantry supply deduction, idempotent same-day completion | **Verified Automated + Verified Visual (Chrome 158 CDP)** | `tests/tasksChoresRelationships.test.ts`, `tests/tasks-inbox.test.tsx`, `evidence/after/desktop-1440-05-tasks.png`, `desktop-1440-06-chores.png` |
| **Universal Relationships** | Shared `<RelatedRecordsPanel />` & `<RecordInspector />` wired into Calendar, Daily Spread, Notes, Tasks, Chores, Goals, Habits, Recipes, Receipts, Finance, Lab Samples, Projects | **Verified Automated + Verified Visual (Chrome 158 CDP)** | `tests/tasksChoresRelationships.test.ts`, `npm run typecheck`, `npm test` (27/27 files) |
| **Blob Lease Safety & HEIC** | Reference-counted `BoundedBlobUrlCache.acquire()/release()`, pinned LRU protection, deferred stale revocation, `useBlobUrl`/`useBlobUrls`, HEIC decode fallback banner | **Verified Automated** | `tests/blobCacheLeases.test.ts`, `npm run typecheck` |
| **Distributed Sync Dedupe** | Canonical journal/reflection IDs, chore completion unioning across offline devices, receipt `importKey` guard, server SQLite `dedupe_key` conflict detection | **Verified Automated** | `tests/distributedSyncDedupe.test.ts`, `tests/phase0.test.ts`, `tests/phase4.test.ts`, `tests/phase1-reliability.test.ts` |
| **Customizable Mobile Bottom Nav** | 2–5 pinned tabs incl. `custom:<id>` Custom Tabs, custom labels, live preview, drag/arrow reorder, `synced` vs `device` scope, permanent locked `More`, Favorites & Recents | **Verified Automated + Verified Visual (Chrome 158 CDP)** | `tests/mobileNavSettings.test.ts`, `evidence/after/desktop-1440-settings-mobilenav.png`, `mobile-390-00-landing.png`, `mobile-390-more-drawer.png` |
| **Responsive & Accessibility** | 360px/390px/1440px/1920px zero overflow, `Decor`/`Ink` vs `Planned View` & sticky topbar z-index fix, Dark Mode (`Midnight Studio`), skip link, coarse 44px targets, sidebar resize | **Verified Visual (Chrome 158 CDP) + Verified Automated** | `evidence/after-metrics.json` (41 routes, `totalErrors: 0`, `overflowRoutes: []`, `overlapsPlanned: false`), `evidence/after/mobile-390-05b-daily-book.png` |
| **Receipt Scanning & Finance** | Exact cent reconciliation, override reasons, in-place edits, returns/reversals, multi-currency `formatMoney()` NaN guards | **Verified Automated** | `tests/receipt-intelligence.test.tsx`, `tests/distributedSyncDedupe.test.ts` |
| **Selective Dexie Queries** | Workspace-indexed `IDBIndex.getAll()` queries replacing global `db.records.toArray()` fan-out | **Verified Automated** | `tests/scaleBenchmarks.test.ts` (`evidence/scale-benchmarks.json`) |
| **GPU Service Python Syntax** | Static bytecode compilation of `gpu-service/app.py` | **Verified Automated** | `py -m py_compile gpu-service/app.py` (exit 0) |
| **Physical Android Handset APK** | Signing & installing release APK via `adb` + lock-screen notification wake test on physical handset | **Code-Inspected / Environment-Blocked** | `adb` and Android SDK are not installed on this workstation; CI signing workflow (`build-apps.yml`) and `scripts/configure-android.mjs` updated and inspected. |
| **Live Docker / Dockge Deployment** | Building/running Docker container & inspecting live `192.168.88.31` volumes | **Code-Inspected / Environment-Blocked** | Local Docker Desktop daemon (`npipe`) is stopped; live production host `192.168.88.31` intentionally untouched per safety rules. |
| **Linux RTX 5050 CUDA Worker** | Live PaddleOCR/PyTorch inference inside CUDA 12.8 container | **Code-Inspected / Environment-Blocked** | Workstation runs Windows Python 3.9 without `torch`/`paddleocr` and Docker daemon is stopped; `gpu-service/app.py` syntax-checked cleanly. |
