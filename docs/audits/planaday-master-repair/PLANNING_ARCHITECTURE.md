# Planaday Unified Planning Architecture (`PLANNING_ARCHITECTURE.md`)

## 1. Calendar-as-Hub & Canonical Zero-Duplication Model

Planaday 5.0.0 unifies its core planning experience around **one canonical record layer** in IndexedDB (`dayplana-v2` Dexie schema v3 — zero breaking schema migration) synced via Sync Protocol 2 to SQLite (`/data/dayplana.sqlite`):

- **Default Hub**: New installations land on **Flow Calendar** (`startupView: 'calendar'`). Existing installations upgrading from earlier versions without `startupView` automatically backfill `startupView: 'today'` and keep their saved `mobilePrimaryTabs`, preserving muscle memory while letting users opt into Flow Calendar anytime in **Settings → Tabs & Modules → Planning Hub & Startup Preferences**.
- **Shared Navigation Shell**: `<PeriodNavToolbar />` (`src/components/Common/PeriodNavToolbar.tsx`) connects **Calendar**, **Day (Today Spread)**, **Week**, **Month**, and **Year** with persistent active date synchronization, browser/in-app Back history (`navHistory` + `goBack()`), and calendar scroll/view preservation (`calendarUiState`).
- **Single Source of Truth Aggregation (`src/core/periodSpreads.ts`)**:
  - `computeDaySnapshot(dateIso, records)` computes events, do/due/completed tasks, due/completed chores, scheduled/completed habits, canonical journal, unlimited independent notes, meals, diary, expenses, bills, active goals, and planned minutes for any date.
  - `computePeriodSummary(datesInScope, records)` de-duplicates multi-day/recurring events (`uniqueEventsCount` vs `scheduledEventOccurrences`) and accepts `monthDates` (strictly excluding neighboring-month padding cells from Monthly KPIs).
  - `computeMonthSummariesForYear(year, records)` computes all 12 Month summaries and all 365/366 daily activity/mood cells in a single O(N) pass without mounting 365 Daily Spread instances.

## 2. Canonical Singletons & Offline Distributed Deduplication

To prevent duplicate records when two offline devices edit concurrently before syncing:
- **Daily Journals**: Deterministic IDs via `canonicalDailyJournalId(workspaceId, ownerProfileId, dateIso)` (`journal_<ws>_<scope>_<YYYY-MM-DD>`).
- **Period Reflections**: Deterministic IDs via `canonicalPeriodReflectionId(workspaceId, ownerProfileId, periodKey)` (`prefl_<ws>_<scope>_<periodKey>`).
- **Receipts**: Durable `importKey` / `idempotencyKey` checked locally and enforced server-side.
- **Chores**: Same-day idempotent `completionId` guard (`<choreId>:<YYYY-MM-DD>`) in `completeActionAtomically()` plus set-union merging in `mergeRecordsSafely()`.
- **Server SQLite Guard (`server/db.ts`)**: Additive `owner_profile_id` and `dedupe_key` columns with `idx_records_dedupe` return structured conflicts instead of accepting duplicate singletons from separate offline devices.

## 3. Universal Relationships & Inspection

- `<RelatedRecordsPanel />` (`src/components/Common/RelatedRecordsPanel.tsx`) renders live forward links + automatic backlinks (`getRelatedRecords`), 1-click Schedule on Calendar, Create Linked Note, Create Follow-up Task, and direct record jumps across Calendar, Daily Spread, Notes, Tasks, Chores, Goals, Recipes, Receipts, and Projects.
- `<RecordInspector />` (`src/components/Common/RecordInspector.tsx`) mounts globally in `src/App.tsx` and opens from Inspect icons across modules (including Habits, Finance Bills/Expenses, and Lab Samples) for cross-module inspection without losing scroll position.

## 4. Device-Local Preferences Without `localStorage`

Device-scoped UI settings (resizable sidebar width `210–340px`, device-local mobile bottom tabs, and device-local tab short labels) are stored in Dexie's existing `db.settings` table under key `'device-prefs'` (`getDevicePrefs()` / `saveDevicePrefs()`), keeping zero `localStorage` data writes and zero Dexie schema version bumps.
