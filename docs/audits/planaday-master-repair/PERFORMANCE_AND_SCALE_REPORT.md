# Planaday Performance & Scale Engineering Report

**Branch:** `codex/planaday-master-repair`  
**Date:** 2026-11-29  
**Browser Engine:** `Chrome/158.0.8127.88` (Headless CDP against isolated production server)  

## 1. Key Performance Improvements Implemented

1. **Eliminated Global `db.records.toArray()` Fan-Out (`src/core/AppContext.tsx`, `src/core/queries.ts`)**:
   - Replaced full cross-workspace/Trash table scans with workspace-indexed (`db.records.where('workspaceId').equals(...)`) and active-timer-indexed Dexie queries.
   - Replaced Dexie chained `.filter().toArray()` cursor loops in `src/core/queries.ts` with single-roundtrip `IDBIndex.getAll()` (`.where(...).equals(...).toArray()` followed by in-memory filtering), cutting synthetic 2,000-row date-window queries by **48.6×** (`470.87 ms` → `9.68 ms`).
2. **Reference-Counted ObjectURL Lease Cache (`src/core/blobCache.ts`, `src/core/useBlobUrl.ts`)**:
   - Pinned mounted media consumers (`refCount > 0`) skip LRU eviction and defer revocation of invalidated blobs until the last consumer unmounts, preventing both unbounded `URL.createObjectURL` leaks and broken mid-render images.
3. **Single-Pass O(N) Yearly Aggregation (`src/core/periodSpreads.ts`)**:
   - Computes 12 month summaries + 365/366 daily activity cells in one pass without rendering 365 child spreads.
4. **Progressive Single-Day Notes Pagination (`src/modules/plan/TodaySpread.tsx`)**:
   - Unlimited independent daily notes render in 25-item progressive batches while preserving full search, category filtering, and per-date manual sorting.

## 2. Measured Chrome 158 CDP Metrics (Before vs. After)

Source files: `evidence/baseline-metrics.json` vs. `evidence/after-metrics.json`.

| Viewport | Metric | Baseline (Before) | Master Repair (After) | Delta |
| --- | --- | --- | --- | --- |
| **Desktop 1440×900** | Cold Ready (`ms`) | `1029.5 ms` | **`992.6 ms`** | **−3.6%** |
| **Desktop 1440×900** | Routes Swept / Errors / Overflows | `30 / 0 / 0` | **`30 / 0 / 0`** | Clean |
| **Desktop 1440×900** | Max DOM Nodes | `895` | **`900`** | Flat (+5 nodes) |
| **Mobile 390×844** | Cold Ready (`ms`) | `948.2 ms` | **`896.4 ms`** | **−5.5%** |
| **Mobile 390×844** | Routes Swept / Errors / Overflows | `7 / 0 / 0` | **`7 / 0 / 0`** | Clean |
| **Desktop 1920×1080** | Cold Ready / Overflows | Not captured | **`908.8 ms` / `0`** | Verified |
| **Mobile 360×800** | Cold Ready / Overflows | Not captured | **`884.0 ms` / `0`** | Verified |

## 3. Isolated Synthetic Scale Benchmarks

Source file: `evidence/scale-benchmarks.json` (`tests/scaleBenchmarks.test.ts` + `tests/performance-benchmarks.test.ts`).

| Workload | Measured Result | Notes |
| --- | --- | --- |
| 10,000-record 365-day Year Summary (`computeMonthSummariesForYear`) | **`171.42 ms`** | Single-pass O(N) over tasks, events, and notes |
| 10,000-record Monthly Summary (`computePeriodSummary`, 31 days) | **`106.81 ms`** | Strictly excludes outside-month padding cells (`278` unique March tasks) |
| 1,000 Independent Notes on 1 Single Day (`getNotesForPlannerDate`) | **`0.41 ms`** | Full deterministic manual-order sort & filter |
| IndexedDB 2,000-Row Selective Date Window (`getRecordsForDateWindow`) | **`9.68 ms`** | Returns `135` rows vs `2,000` total (`9.37 ms` full table scan; down from `470.87 ms` cursor scan) |
| 100,000-Record `InvertedSearchIndex` Query (`tests/performance-benchmarks.test.ts`) | **`p50 = 2.79 ms`, `p95 = 18.37 ms`** | Build `698.7 ms`, incremental upsert `0.20 ms` |
| 100 Local IndexedDB CRUD Writes (`tests/performance-benchmarks.test.ts`) | **`p50 = 0.60 ms`, `p95 = 1.34 ms`** | Well under 100 ms responsiveness target |

## 4. Production Client Bundle Summary (`vite build`)

- `dist/assets/index-*.css`: `40.29 kB` (`8.18 kB` gzip)
- `dist/assets/index-*.js`: `14.31 kB` (`3.90 kB` gzip)
- `dist/assets/appCore-*.js`: `315.90 kB` (`91.04 kB` gzip)
- `dist/assets/vendor-*.js`: `326.48 kB` (`102.74 kB` gzip)
- Lazy route chunks (`calendarPlan` `219.04 kB`, `todaySpread` `54.96 kB`, `receiptStudio` `185.20 kB`, `pdfEngine` `943.66 kB`) remain deferred off cold boot.
