# Database migrations

### Alarm lifecycle fields in 5.1.16

`ringingLimitV1` and `missedOccurrencesV1` are additive alarm payload fields. The existing IndexedDB, SQLite, update database and native ledger formats are retained. Current writers preserve alarm state omitted by an older writer and reconcile missed occurrences by scheduled identity. Local claims are bounded in existing device preferences. Android keeps lifecycle events in its existing ledger envelope. Legacy field preservation and interrupted delivery are covered by the exact candidate tests. [Runtime rules](RUNTIME_RELIABILITY.md) · [Verification](TESTING_AND_VERIFICATION.md#prompt-241a8-verification)

## Prompt 2.4.1A7 compatibility (5.1.15)

The release keeps the Android and Windows storage origins, application IndexedDB schema 30, update database schema 2, layout format 2, existing SQLite schemas and sync protocol 2. The signed update metadata records `schemaChanges: false`. SQLite adds any missing supported structures in one transaction and preserves the server ID, cursor and epoch. Existing-database validation requires an existing file, checks its identity and metadata, and fails before writing when those checks fail.

| Compatibility check | Result |
| --- | --- |
| 5.0.0-style SQLite schema and failed initialization | The injected failure rolled back the additive changes. Retrying initialized the existing fixture, retaining its identity and rows. Missing, foreign and inconsistent stores were refused. |
| Disposable 5.1.7 server data | The 2,000-record and acknowledgement fixture retained logical records, tombstones and duplicate acknowledgement behavior through 5.1.7 → 5.1.15 → 5.1.14 → 5.1.7 → 5.1.15. These runs used the matching server source. With a separate connection holding a real SQLite write lock, the migration failed safely and the same database reopened after release with its data and metadata intact. |
| Backup and recovery | Tests injected insufficient space, interrupted work and permission denial. Recovery preserved the existing copy and compared restored records and attachment hashes. |
| Android and Windows | The exact Android candidate upgraded 5.1.14 and skipped from 5.1.12. The exact Windows candidate upgraded 5.1.14, rolled back, then re-upgraded. Live channel upgrades from 5.1.14 on both platforms preserved the compared records, pending changes and application state. |
| Mixed versions | The 5.1.14 and 5.1.15 Android package web bytes each wrote and confirmed a task against the other version's source-rebuilt Node server over protocol 2 on loopback. Separate authenticated fixtures covered access controls. |

See the [integrity acceptance](DATA_INTEGRITY.md#prompt-241a7-acceptance-on-5115), [package and channel verification](TESTING_AND_VERIFICATION.md#prompt-241a7-verification) and [historical Docker coverage](RELEASE_CHECKPOINTS.md#prompt-241a7--5115).

## Prompt 2.4.1A6 compatibility (5.1.14)

Planaday 5.1.14 retains the Android and Windows storage origins, application IndexedDB schema 30, update database schema 2, layout format 2, SQLite schemas and sync protocol 2. Its Windows installer checks the existing timer, alarm and stopwatch records before restart. The signed update metadata records `schemaChanges: false`.

Exact package upgrades from 5.1.13, Windows rollback and re-upgrade, and both production-channel upgrades preserved the compared fixture data. The Windows signed disposable-channel exercise also compared the saved paused timer record and stopwatch laps across restart. The Docker records run passed on 46 historical baselines. [Packaged and live verification](TESTING_AND_VERIFICATION.md#prompt-241a6-verification)

## Prompt 2.4.1A5 compatibility (5.1.13)

Planaday 5.1.13 keeps the Android and Windows origins, IndexedDB schema 30, update database schema 2, layout format 2, SQLite schemas and sync protocol 2. The published 5.1.12 packages upgraded on disposable profiles with records, outbox entries, unknown layout fields, layout history, a remembered sign-in, attachment data, downloaded audio and paused time state. On Windows 5.1.12 reopened the upgraded profile and 5.1.13 reopened it again. The production-channel updates confirmed preservation on Android and Windows, including unknown layout fields and paused time on the second Windows profile. The release records `schemaChanges: false`. [Packaged and live verification](TESTING_AND_VERIFICATION.md#prompt-241a5-verification)

## Prompt 2.4.1A4 compatibility (5.1.12)

Planaday `5.1.12` makes **no database, storage or sync schema change**. `dayplana-v2` stays at IndexedDB v30, `planaday-software-updates` at version 2, the other device-local databases at their 5.1.11 versions, and the server SQLite schemas and sync protocol `2` are unchanged. The release input records `migration.schemaChanges: false`.

- **Layout format 2 (`src/core/layout/layoutDocument.ts`):** stored device layouts move from format 1 to format 2 at the first layout change, never at start-up. Format 2 adds optional fields (the compatibility level, the migrations applied, a quarantine of values this version cannot read and the new-parts policy) and keeps every field it does not know. 5.1.5 to 5.1.11 read it; a change made in one of them is saved by its own rules, which drop values it cannot read.
- **Layout history:** a device-only settings row, `layout-history`, written in the same IndexedDB transaction as each layout change (12 copies at most). Earlier versions ignore it, and it is never synchronized.
- **Update preferences:** the Windows connection is asked for when a decision needs it and kept in memory only; nothing new is stored.
- **Rollback:** the packaged Windows rollback ran published 5.1.11 on the profile 5.1.12 had upgraded and changed to format 2. 5.1.11 read the layout without rewriting it, its data matched, and the return to 5.1.12 found everything again. Docker rollback to 5.1.11 is a digest change covered by the 43-baseline Docker matrix.

Verified by signed Android 17 (`5.1.11 (5270) → 5.1.12 (5276)`) on a disposable emulator, the Windows 11 portable on an isolated profile created by 5.1.7, and live in-app updates through Software Updates at Verified sequence 19 (a disposable Android 17 emulator and two isolated Windows profiles, one by Update & Restart and one by automatic installation after a manual download). They preserved the storage origins, IndexedDB v30, settings, records, pending changes, a synthetic remembered sign-in, an attachment, a downloaded track, alarms, permissions, the update database and a customized layout with values 5.1.11 cannot read.

## Prompt 2.4.1A3 compatibility (5.1.11)

Planaday `5.1.11` makes **no database, storage or sync change**. `dayplana-v2` stays at IndexedDB v30, `planaday-software-updates` at version 2 with the same preferences and state format, the other device-local databases at their 5.1.10 versions, and the server SQLite schemas and sync protocol `2` are unchanged. The release input records `migration.schemaChanges: false`.

- **Automatic installation (`src/core/softwareUpdateManager.ts`):** the corrected decision order reads and writes the same stored update state as 5.1.10; it adds no field.
- **Behavioral contracts, oracles and mutation tools:** build-time and test-only files. The app does not import them and stores nothing from them.
- **Rollback:** the packaged Windows rollback ran published 5.1.10 on the profile 5.1.11 had upgraded. It read data identical to 5.1.11's except the application version, and the return to 5.1.11 found everything again. Docker rollback to 5.1.10 is a digest change covered by the 42-baseline Docker matrix.

Verified by signed Android 17 (`5.1.10 (5265) → 5.1.11 (5270)`) on two disposable emulators, the Windows 11 portable on an isolated profile created by 5.1.7, and live in-app updates through Software Updates at Verified sequence 18 on both platforms (a disposable Android 17 emulator and two isolated Windows profiles, one by Update & Restart and one by automatic installation after a manual download), preserving the storage origins, IndexedDB v30, settings, records, pending changes, a synthetic remembered sign-in, an attachment, a downloaded track, alarms, permissions and the update database. [Verification](TESTING_AND_VERIFICATION.md#prompt-241a3-verification)

## Prompt 2.4.1A2 compatibility (5.1.10)

Planaday `5.1.10` makes **no database, storage or sync change**. `dayplana-v2` stays at IndexedDB v30, `planaday-software-updates` at version 2, the other device-local databases at their 5.1.9 versions, and the server SQLite schemas and sync protocol `2` are unchanged. The release input records `migration.schemaChanges: false`.

- **Alarm timing (`src/core/alarmSchedule.ts`):** the daylight-saving correction changes when an alarm set inside a skipped hour rings. It reads and writes nothing new; stored alarms keep their fields.
- **Feature registry:** a build-time file. The app does not import it and stores nothing from it.
- **Rollback:** the packaged Windows rollback ran published 5.1.9 on the profile 5.1.10 had upgraded. It read data identical to 5.1.10's except the application version, and the return to 5.1.10 found everything again. Docker rollback to 5.1.9 is a digest change covered by the 41-baseline Docker matrix.

Verified by signed Android 17 (`5.1.9 (5261) → 5.1.10 (5265)`) on two disposable emulators, the Windows 11 portable on an isolated profile created by 5.1.7, and live in-app updates through Software Updates at Verified sequence 17 on both platforms (a disposable Android 17 emulator and two isolated Windows profiles, one by Update & Restart and one by automatic installation), preserving the storage origins, IndexedDB v30, settings, records, pending changes, a synthetic remembered sign-in, an attachment, a downloaded track, alarms, permissions and the update database. [Verification](TESTING_AND_VERIFICATION.md#prompt-241a2-verification)

## Maintenance 2.4.1A1-M1 Personally Verified records (5.1.9)

Planaday `5.1.9` changes one device-local database. `planaday-software-updates` moves from Dexie version 1 (IndexedDB v10) to
version 2 (IndexedDB v20). `dayplana-v2` stays at Dexie v3 (IndexedDB v30), and `planaday-offline-music-meta-v1` (v70),
`planaday-connection-diagnostics` (v10), the Android alarm ledger (Format 4), the server SQLite schema and sync protocol
`2` are unchanged from `5.1.8`.

- **New table `personal`** (primary key `id`; indexes `version`, `platform`, `verifiedAt`): Personally Verified records with
  version, platform, Android build, artifact SHA-256, source commit, release tag, device label, optional notes (at most
  2,000 characters), the time and, once revoked, the revocation time and note. At most 200 are read. Each row is read
  through `normalizePersonalRecord()`, so a malformed row is skipped. The `kv` and `history` tables keep their schema.
- **Additive values in `kv`:** preferences gain `automaticInstall`, `notifyDownloadReady`, `preferPersonallyVerified`,
  `showPrereleases` and `showReportBeforeInstall`, read through `normalizePreferences()` with their defaults when missing.
  The update state gains `autoInstallAttempt` and `readyNotifiedVersion`. A pending or last installation may carry the
  staged file's SHA-256.
- **Device-local:** the database stays out of synchronization, backups, restore and diagnostics, as since 5.0.23. Clearing
  the update history clears only `history`.
- **Rollback:** Dexie 4 opens a database whose installed version is higher than the one it declares, at the installed
  version. So 5.1.8 reads and writes `kv` and `history` in the upgraded database and leaves `personal` alone, and
  returning to 5.1.9 finds the records again (`tests/dualVerification241A1M1.test.tsx`, the 5.1.8 open of a version 2
  database, in fake-indexeddb). The packaged builds confirmed it on Windows 11 x64 with an isolated profile: signed 5.1.9 (native run 47999863369) upgraded the 5.1.8 profile to version 2, published 5.1.8 then opened it, read the preferences, state and history, rendered Software Updates and wrote a new history entry, with every record, setting, sign-in, attachment and downloaded music file unchanged, and 5.1.9 afterwards found the `personal` table and the 5.1.8 entry. No Personally Verified record existed during the test, because an AI developer never creates one in a packaged app, so keeping a record through a rollback is verified only in the automated test. The Windows helper's automatic restore of the previous program therefore
  stays enabled: the channel input declares `migration.schemaChanges: false`, as every channel input since 5.0.23 has,
  and explains the change in its migration notes. `true` stops that restore and is for data the previous release
  cannot read.
- **Upgrade from 5.1.8** (`tests/dualVerification241A1M1.test.tsx`): preferences, the sequence and key-set floors, the
  last installation and the history written by 5.1.8 are kept, and the new preferences take their defaults.

## Prompt 2.4.1A1 alarm pins, scoped undo and Format 4 native ledger (5.1.8)

Planaday `5.1.8` makes **no database schema change**: `dayplana-v2` stays at Dexie v3 (IndexedDB v30), and
`planaday-offline-music-meta-v1` (v70), `planaday-connection-diagnostics` (v10), `planaday-software-updates` (v10), the
server SQLite schema and sync protocol `2` are unchanged from `5.1.7`. All additions are optional fields, read through
normalizers, so a missing or malformed value falls back to the 5.1.7 behavior.

- **Device preferences (`settings` row `device-prefs`, additive):** `alarmPins` (pins per alarm record ID, each surface
  with its own time stamp) and `timeBar` (what the Time Suite bar shows on this device). Read through
  `normalizeAlarmPins()` and `normalizeTimeBarPrefs()`; malformed entries are dropped and at most a bounded number are
  read. Device-local: never synchronized, exported or backed up, like the rest of that row.
- **Undo entries (`undoStack`, `redoStack`, additive):** optional `operationId`, which binds an entry to the user action
  that wrote it. Entries written by 5.1.7 have none; a notification then claims only a fresh, unclaimed entry, and the
  menu's step-by-step Undo works as before.
- **Android native alarm ledger: Format 3 → Format 4.** Format 4 is the Format 3 body plus three bounded maps: alarms
  pinned to notifications, Unpin taps the planner has not yet seen, and pinned notifications swiped away. It still reads
  Formats 1–3; a Format 3 file from 5.1.7 reads as "nothing pinned" and is written as Format 4 from then on (`tests/native/AlarmLedgerTest.java`: 5.0.4
  Format 1, 5.1.5 Format 2, 5.1.7 Format 3).
- **Capability manifests** (`release/baselines/`) are release files, not application storage.
- **Rollback:** `5.1.7` opens the same IndexedDB stores and ignores the new optional fields. Android does not install
  a lower version code over a higher one, so a 5.1.7 app never reads a Format 4 ledger in place. Docker rollback to
  `5.1.7` is a digest change covered by the historical baseline matrix.
- **Verified:** packaged in-place upgrades from published `5.1.7` to build `5255` on an Android 17 emulator and to the
  Windows 11 portable on an isolated profile kept IndexedDB v30 with its 11 stores, settings, records, pending outbox
  entries, profiles and the native alarm ledger. Fixtures seeded under `5.1.7` were identical afterwards: a remembered
  sign-in in the platform vault, a track in the offline music store and a stored attachment. Docker candidate run
  47916666968 passed 3,200 of 3,200 assertions across 39 historical baselines, including rollback to `5.1.7`.

## Prompt 2.4.1 corrective foundation & settings placements (5.1.7)

Planaday `5.1.7` makes **zero database schema changes**: `dayplana-v2` stays at Dexie v3 (IndexedDB v30), `planaday-offline-music-meta-v1` at v70, `planaday-connection-diagnostics` at v10, `planaday-software-updates` at v10, Android native alarm ledger stays at Format 3, and the server SQLite schema (`server/`) and sync protocol (`2`) are unchanged from `5.1.6`.

- **Per-module settings placement values (`DeviceLocalPrefs.layout`, additive):** Previously reserved exposure values (`menu`, `tab`, `panel`, `header`) alongside `toolbar`, `dropdown`, `sidebar`, `page`, `inline`, and `sheet` now render through `ModuleSettingsHost` without altering any stored preference values. Stored `sidebar` / `panel` preferences are preserved intact even when Phone mode or a narrow (`< 760 px`) module area temporarily renders their fallback (`tab` / `sheet`).
- **Centralized settings registry (`113 → 124`, `+11`):** All 11 newly registered settings bind directly to existing stored fields in `app-settings` (`settingsCoverage.ts`), changing no storage keys or defaults.
- **5.1.6 alarm & chores core parity:** `alarmSchedule.ts`, `alarmAuthority.ts`, `recurrence.ts`, `choreEngine.ts`, `choreActions.ts`, `temporal.ts`, `android-native/`, and `server/alarmScheduler.ts` are byte-identical to `5.1.6`.
- **Rollback:** `5.1.6` opens the same IndexedDB stores and server database without modification. Docker rollback to `5.1.6` is a digest change covered by the 39-baseline Docker matrix.

Verified by signed Android 17 (`5.1.6 (5231) → 5.1.7 (5242)`), Windows 11 portable (`5.1.6 → 5.1.7`), and live in-app self-updates via Verified sequence `13` on both platforms preserving storage origins (`http://localhost`, `http://127.0.0.1:41932`), IndexedDB v30, saved layout profiles, per-module layout overrides, legacy 30-day & 3-month/custom-snooze chores, alarms, and pending outbox operations with zero quarantine warnings. [Verification](TESTING_AND_VERIFICATION.md#prompt-241-verification)

## Prompt 2.4-F1 additive alarm skip, chore units/snooze & Format 3 native ledger (5.1.6)

Planaday `5.1.6` makes **zero database schema changes**: `dayplana-v2` stays at Dexie v3 (IndexedDB v30), `planaday-offline-music-meta-v1` at v70, `planaday-connection-diagnostics` at v10, `planaday-software-updates` at v10, and the server SQLite schema (`server/`) and sync protocol (`2`) are unchanged from `5.1.5`.

- **Alarm occurrence skip fields (`AlarmPayload`, additive):** Optional `skippedOccurrences` and `unskippedOccurrences` arrays carrying deterministic occurrence keys, timestamps, and revision metadata merged LWW per key (`mergeAlarmSkipState`, ties favor skip, preserved across mixed-version sync in `mergeRecordsSafely`). Kept out of `alarmScheduleRevision` so skipping a future occurrence never stops a currently ringing alarm, while schedule edits advance `revision` and clear superseded skips.
- **Upcoming & advance notification preferences (`NotificationPreferences`, additive):** Optional `upcomingAlarmWindowHours` (default `12`, range `1`–`48`), `upcomingAlarmShowActions` (default `true`), `upcomingAlarmGroupMode` (default `'grouped'`), `alarmAdvanceReminderEnabled` (default `false`), and `alarmAdvanceReminderMin` (default `15`, range `1`–`120`).
- **Chores multi-unit recurrence & snooze fields (`ChorePayload` & `ModulePrefs`, additive):** Optional `intervalValue`, `intervalUnit` (`'days' | 'weeks' | 'months' | 'years'`), `recurrenceAnchorDay`, `snoozeMode` (`'default' | 'custom'`), `snoozeValue`, `snoozeUnit`, and `lastSnoozeRequestId` (duplicate-action idempotency). Global defaults `defaultChoreIntervalValue`/`Unit` and `defaultChoreSnoozeValue` (`2`)/`Unit` (`'days'`). Pre-`5.1.6` records omit `intervalUnit`/`intervalValue` and remain exact day counts (`30 days` stays `30 days`, `365 days` stays `365 days`; `legacyIntervalDaysFor` never writes 30d/365d approximations). Distinct from `LifeRecord.estimateMin` (task effort in minutes). Strict validation (`days: 1..3650`, `weeks: 1..520`, `months: 1..120`, `years: 1..10`) and safe repair via `proposeRecordRepair`.
- **Android native alarm ledger Format 3 (`PlanadayAlarmLedger.java`):** Transparent additive upgrade from Format 2 to **Format 3** storing `skippedLocals`, `armedAdvance` (`KIND_ADVANCE`), `Handle.fireAtMs`, two-phase `pendingSkips` (so app-closed notification `Skip this one` actions survive force-stop/reboot and reconcile into IndexedDB on reopen), and `UpcomingConfig`. Reads Format 1 and Format 2 ledgers seamlessly (`tests/native/AlarmLedgerTest.java`).
- **Rollback:** `5.1.5` opens the same IndexedDB stores and server database without modification and ignores the optional fields. Docker rollback to `5.1.5` is a digest change covered by the 38-baseline Docker matrix.

Verified by signed Android 17 (`5.1.5 (5227) → 5.1.6 (5231)`), Windows 11 portable (`5.1.5 → 5.1.6`), and live in-app self-updates via Verified sequence 12 on both platforms preserving storage origins (`http://localhost`, `http://127.0.0.1:41932`), IndexedDB v30, settings, module layout overrides, legacy 30-day chores without `intervalUnit` rewriting, alarms, and pending outbox operations with zero quarantine warnings. [Verification](TESTING_AND_VERIFICATION.md#prompt-24-f1-verification)

## Prompt 2.4 additive device layout state (5.1.5)

Planaday `5.1.5` makes **zero database schema changes**: `dayplana-v2` stays at Dexie v3 (IndexedDB v30), `planaday-offline-music-meta-v1` at v70, `planaday-connection-diagnostics` at v10, `planaday-software-updates` at v10, and the server SQLite schema (`server/`) and sync protocol (`2`) are unchanged from `5.1.4`.

- **Device-local layout state (`DeviceLocalPrefs.layout`):** Optional additive versioned `layout` object (`contexts[contextKey]` scoped per device and family profile) holding per-module presentation overrides (`moduleOverrides`), per-(module, mode) surface customizations (`customizations`, including visibility, predefined placements, order, presets, settings exposure, and optional `layoutShortcut`), Game Menu favorites/options, Computer sidebar width and open module tabs, and previous-layout undo state. Stored locally in the existing `settings` store (`device-prefs` row); never auto-synced across devices unless exported. Normalized and recovered automatically when malformed (`normalizeLayoutState`).
- **Named layout profiles (`AppSettings.layoutProfiles`):** Optional additive array of declarative layout profiles on `app-settings`, with versioned, validated import/export carrying no credentials or secrets.
- **Rollback:** `5.1.4` opens the same IndexedDB stores and server database without modification and ignores the optional `layout` / `layoutProfiles` fields. Docker rollback to `5.1.4` is a digest change covered by the 37-baseline Docker matrix.

Verified by signed Android 17 (`5.1.4 (5211) → 5.1.5 (5227)`), Windows 11 portable (`5.1.4 → 5.1.5`), and live in-app self-updates via Verified sequence 11 on both platforms preserving storage origins (`http://localhost`, `http://127.0.0.1:41932`), IndexedDB v30, settings, UI-created sentinel chores, and pending outbox operations with zero quarantine warnings. [Verification](TESTING_AND_VERIFICATION.md#prompt-24-verification)

## Prompt 2.3 compatibility (5.1.4)

Planaday `5.1.4` makes **zero database schema changes**: `dayplana-v2` stays at Dexie v3 (IndexedDB v30), `planaday-offline-music-meta-v1` at v70, `planaday-connection-diagnostics` at v10, `planaday-software-updates` at v10, and the server SQLite schema (`server/`) and sync protocol (`2`) are completely unchanged from `5.1.3`.

- **Recovery-draft key parsing & cleanup (`src/core/draftKeys.ts`, `src/core/sync.ts`):** Purely additive client-side parsing and revocation matching over the existing `db.drafts` store. Purges canonical `${recordId}:${field}`, all 10 legacy label-prefixed keys, and all 6 scope-prefixed keys when a shared record is revoked without migrating or disturbing locally owned drafts, `settings:*`, or `none:*` entries.
- **Rollback:** `5.1.3` opens the same IndexedDB stores and server database without modification. Docker rollback to `5.1.3` is a digest change covered by the 36-baseline Docker matrix.

Verified by signed Android 17 (`5.1.3 (5205) → 5.1.4 (5211)`), Windows 11 portable (`5.1.3 → 5.1.4`), and live in-app self-updates on both platforms preserving storage origins (`http://localhost`, `http://127.0.0.1:41932`), IndexedDB v30, settings, and seeded sentinel records. [Verification](TESTING_AND_VERIFICATION.md#prompt-23-verification)

## Prompt 2.2 compatibility (5.1.3)

Planaday `5.1.3` makes **zero database schema changes**: `dayplana-v2` stays at Dexie v3 (IndexedDB v30), `planaday-offline-music-meta-v1` at v70, `planaday-connection-diagnostics` at v10, `planaday-software-updates` at v10, and the server SQLite schema (`server/`) and sync protocol (`2`) are completely unchanged from `5.1.2`.

- **Buffered recovery drafts:** 36 additional persisted free-text fields now store temporary in-progress drafts in the existing `db.drafts` store using `${recordId}:${fieldPath}` keys (and `settings:<path>` for settings) until committed on pause, blur, Enter, or record switch. An existing cleanup gap where revoked shared-record purging matches only bare `recordId` keys (not composite or legacy prefixed keys) is tracked in [`KNOWN_ISSUES.md`](KNOWN_ISSUES.md).
- **Rollback:** `5.1.2` opens the same IndexedDB stores and server database without modification. Docker rollback to `5.1.2` is a digest change covered by the 34-baseline Docker matrix.

Verified by signed Android 17 (`5.1.2 (5186) → 5.1.3 (5205)`), Windows 11 portable (`5.1.2 → 5.1.3`), and live in-app self-updates on both platforms preserving storage origins (`http://localhost`, `http://127.0.0.1:41932`), IndexedDB v30, outbox entries, settings, and seeded sentinel records. [Verification](TESTING_AND_VERIFICATION.md#prompt-22-verification)

## Prompt 2.1 additive fields and local state (5.1.2)

Planaday `5.1.2` changes no database schema: `dayplana-v2` stays at Dexie v3 (IndexedDB v30), `planaday-offline-music-meta-v1` at v70, `planaday-connection-diagnostics` at v10, `planaday-software-updates` at v10, and the server SQLite schema and sync protocol (`2`) are unchanged. All additions are optional fields or records within existing stores:

- **Device-local presentation and mini-player layout (`DeviceLocalPrefs`):** optional `presentationMode`, `phoneModeRecommendationDismissed`, and `miniPlayerLayoutByMode` (`Partial<Record<PresentationModeId, MiniPlayerLayoutId>>`) stored per device so an Android phone can run Phone Mode and Compact mini-player while a Windows computer on the same account keeps Advanced Mode and its desktop mini-player layout.
- **Music shuffle cycles and info fields:** `MusicConfig` adds optional `continuousShuffle`, `miniPlayerLayout`, and `infoFields`; persisted No-Repeat shuffle decks in `planaday-offline-music-meta-v1` add optional non-indexed cycle fields (`version`, `cycle`, `memberKeys`, `startedKeys`, `completedKeys`, `skippedKeys`, `failedKeys`) while keeping legacy `playedTrackIds` synchronized for backward compatibility; saved player state adds optional `offlineOnly`.
- **Canonical Chores rooms:** adds `room` records in the existing `records` store (`src/core/choreRooms.ts`, deterministic normalized IDs so offline devices creating the exact same room name converge via `mergeRecordsSafely`) and optional `ChorePayload.roomId` alongside legacy `room` text so older builds still read room labels.
- **Per-category notification preferences:** `NotificationPreferences` adds optional `categoryPrefs` (deep-merged on load/save, synchronized with existing timer/stopwatch/media action preferences).
- **Rollback:** `5.1.1` ignores the new optional fields and `room` records without breaking chores or alarms. Docker rollback to `5.1.1` is a digest change covered by the 33-baseline Docker matrix.

Verified by signed Android 17 (`5.1.1 (5174) → 5.1.2 (5186)`), Windows 11 portable (`5.1.1 → 5.1.2`), and live in-app self-updates on both platforms preserving storage origins (`http://localhost`, `http://127.0.0.1:41932`) and all seeded sentinel records. [Verification](TESTING_AND_VERIFICATION.md#prompt-21-verification)

## Prompt 2.0 corrective state (5.1.1)

Planaday 5.1.1 changes no schema: `dayplana-v2` stays at v30 with the same stores and indexes, the other local databases are unchanged, and the server SQLite schema and sync protocol (2) are unchanged.

- **Held restored alarm changes.** A pending operation can carry an optional `alarmRecovery` object (the local copy kept while held, the choice, the server named at approval and the submission sent). A decision leaves a resolved row with the ID `alarm-recovery:<operation>` and an `alarmRecoveryReceipt` in the existing sync conflict store, so restoring the same backup again does not reopen it. Both are device-only and are not synced.
- **Damaged records.** Nothing is migrated or rewritten at start-up. Records that cannot be shown stay in `records` unchanged until the person repairs or trashes them; repair writes a normal revision and keeps the original in the existing History store. Damaged incoming copies are kept only in History.
- **Server.** The push route accepts an optional `restoreAlarm` marker on a single operation and the pull response advertises `alarmRecoveryVersion: 1`. Push validation moved unchanged from `server/db.ts` to `server/syncValidation.ts`.
- **Rollback.** 5.1.0 ignores the new optional fields. A change still held when a device returns to 5.1.0 would be sent the way 5.1.0 sends it (the KI-114-1 conflict path), and damaged records would again affect 5.1.0's views. Rollback was not exercised; restore a 5.1.0 backup instead if needed. Docker rollback to 5.1.0 is a digest change covered by the Docker matrix.

Verified by the signed Android 5.1.0 → 5.1.1 and Windows portable upgrades with every store compared, and the 5.1.0 backup restored into 5.1.1. [Verification](TESTING_AND_VERIFICATION.md#prompt-20-verification)

## Prompt 1.10C update state (5.0.23)

Planaday 5.0.23 changes no existing schema: `dayplana-v2` stays at v30, `planaday-offline-music-meta-v1` at v70 and `planaday-connection-diagnostics` at v10, and the server SQLite schema and sync protocol (2) are unchanged. The server code is identical to 5.0.22 apart from its version.

- **New local database.** `planaday-software-updates` (Dexie version 1, IndexedDB v10) with `kv` (preferences, check state, sequence and key-set floors, the last trusted document and a pending installation) and `history` (the last 100 update events). It is per device: not synced, not in backups, not restored. Deleting it only resets update preferences and history.
- **Update files.** Android keeps a verified APK in `no_backup/planaday_updates` and removes it after installation. Windows stages the new program in `<profile>/updates` and keeps `<program>.exe.previous` beside the program after replacement.
- **Rollback.** 5.0.22 ignores the new database. On Windows, put `<program>.exe.previous` back. Android refuses an older version code over a newer one, and uninstalling erases data, so restore from a backup instead. Docker rollback to 5.0.22 is a digest change (tested in the Docker matrix).

Verified with the published 5.0.22 → signed 5.0.23 upgrades on API 36 (5098 → 5113 in place) and an isolated Windows profile, and with test-trust updates 5.0.23 → 5.0.24. [Verification](TESTING_AND_VERIFICATION.md#prompt-110c-verification)

## Prompt 1.10B audio settings compatibility (5.0.22)

Planaday 5.0.22 changes no schema: the IndexedDB databases stay at `dayplana-v2` v30, `planaday-offline-music-meta-v1` v70 and `planaday-connection-diagnostics` v10, and the server SQLite schema and sync protocol are unchanged. New sound settings are optional fields on the existing `musicConfig`: `audioMode`, `eqBands10Db`, `eqLegacyMirror`, `eqPreampDb`, `eqCustomPresets`, `clippingProtection`, `normalizationTargetLufs`, `compressorEnabled`, `compressorStrength`, `limiterEnabled`, `streamQualityByRoute` and `originalFallback`. The existing `gaplessEnabled`, `crossfadeSec`, `replayGainMode`, `normalizeVolume`, `streamQuality` and `downloadQuality` keep their meaning. Missing fields resolve to the earlier behavior.

- **Equalizer.** Five-band settings map to ten bands when read. Every save also writes the five-band `eqBandsDb` and a copy of it (`eqLegacyMirror`). If 5.0.20 or earlier later edits the five bands, the copy no longer matches and the next 5.0.22 launch uses that edit. Rolling back keeps the new fields; 5.0.20 ignores them.
- **Role-Weighted Credit.** Synced artist credit preferences store `allocation: 'equal'` with `weighting: 'role_2_1'` across live edits, replace-mode backup restores and restore undo. The 5.0.22 server accepts the marker; 5.0.20 and 5.0.19 clients read the preference as Equal Split without losing it during unrelated syncs or settings edits.

Verified on isolated Windows profiles (direct 5.0.19 → 5.0.22 and 5.0.20 → 5.0.22 → 5.0.20 → 5.0.22) and in-place API 36 Android upgrades directly from published 5.0.19 (5083) and 5.0.20 (5094) to 5.0.22 (5098) with seeded five-band settings. [Verification](TESTING_AND_VERIFICATION.md#prompt-110b-verification)

## Prompt 1.10A playback compatibility

Queue entries gain an optional occurrence ID in the existing player queue chunks when saved. Old queues receive IDs on restore. Queue cursor restoration checks the Android session first and can recover a newer local cursor for a matching stored queue entry. The native cursor stores only scope, entry identity, position and timestamp. Existing music sync metadata stores bounded provider submission receipts. No Dexie version, SQLite schema, Android application ID or storage origin changes are needed.

Verify upgrade against a disposable copy of a profile with an existing queue, audio and artwork files, a favorite, an exact rating and pending history. Windows can reopen the isolated profile with the predecessor executable. Android distribution rollback uses a preserved emulator snapshot or a compatible forward build using the permanent signing identity. Preserve the data-bearing installation and verified backups.

## Prompt 1.10 review compatibility (5.0.19)

Planaday 5.0.19 changes no schema: `dayplana-v2` stays at Dexie v3, `planaday-offline-music-meta-v1` at v7, the server SQLite schema and sync protocol v2 are unchanged. The server adds `POST /api/auth/endpoint-proof` and advertises `endpointProof: 1` in `/api/health`; it reads the existing token verifiers and stores nothing new. The client adds one optional device-only setting, `syncEndpointProofServerIds` (servers that proved themselves on this device), which backup and restore never carry between devices. Connection history in `planaday-connection-diagnostics` is now stored under a key per account database; the single 5.0.18 entry is discarded once, because it cannot be attributed to an account. Rolling the app back to 5.0.18 ignores the new setting and starts a new history. Rolling a server back to 5.0.18 after a device has seen its proof makes that device block the server until the owner upgrades the server again or approves the address again.

## Prompt 1.10 unified connection manager compatibility

Planaday 5.0.18 keeps `dayplana-v2` at Dexie v3, `planaday-offline-music-meta-v1` at Dexie v7, the server SQLite schema unchanged, and sync protocol v2 unchanged. All multi-endpoint configuration (`AppSettings.connectionManagerConfig`, optional `endpoints[]`, `timeoutMs`, `expectedLocationName`, `expectedServerType`, `imageEndpoints`, `useSyncServerProxy`) is purely additive on the existing `app-settings` row and synchronizes bidirectionally with legacy single-URL fields (`syncServerUrl`, `syncFallbackUrl`, `syncFallbackEndpoints`, `localUrl`, `remoteUrl`, `endpoint`) so older clients and rollbacks retain full functionality.

Redacted connection diagnostics and bounded failover history persist in a separate local-only IndexedDB database (`planaday-connection-diagnostics`, Dexie v1, store `kv`) registered from [db.ts](../../src/core/db.ts). Keeping diagnostics outside `db.settings` and `window.localStorage` ensures backup/restore snapshots stay pristine and rolling back to 5.0.17 works without error. During restore, `connectionManagerConfig` is classified under `'connections'` in [restorePolicy.ts](../../src/core/restorePolicy.ts) and protected in [restore.ts](../../src/core/restore.ts) so backups never overwrite device sync addresses.

## Prompt 1.9 artist credit compatibility

The planner database stays at Dexie v3 and the existing music metadata database stays at v7. Structured track credits are optional in catalog, offline metadata, listening events, native journal entries, sync payloads and backups. Historical rows, aggregates, user ratings and download files are preserved at their original identifiers. New statistics resolve existing events against scoped metadata on read. The optional history review checkpoints its cursor and counts in the existing music metadata table, can resume after cancellation and can be discarded and recomputed.

Artist defaults and corrections are private, versioned planner records. Corrections preserve the provider source and one preceding override for undo. Resets synchronize as explicit cleared values. The newest change wins using its timestamp and a deterministic change identifier. Older servers do not receive pending artist edits from the new client. Client backups include the preference and corrections and retain optional structured listening credits. A same-account restore can merge or explicitly replace those values. Native audio files, regenerable provider metadata and caches remain device-local. Audio on a replacement device may need to be downloaded again. Existing manual covers continue to use the manual artwork backup category.

Keep the pre-upgrade snapshot and pinned 5.0.16 image for server rollback. The artist changes add no server tables or migration steps. Older clients continue to use the original artist strings and do not render the new controls. Apply the normal signed Android upgrade path. Android package downgrades require platform support, so use compatible backup/recovery procedures before trying a downgrade.

## Current data and upgrade baseline

| Store or identity | Baseline and compatibility notes |
| --- | --- |
| User records and settings | [DayplanaDB](../../src/core/db.ts) declares Dexie v1, v2, and v3 for `dayplana-v2`. v2 adds draft recovery. v3 adds compound indexes and a search index table. |
| Account selection | Legacy local/owner storage, `.guest`, and `.account.<serverId>.<userId>` namespaces share the Dexie schema. A boot selector and server-confirmed account switching choose the current database. Ambiguous legacy cached data warrants preservation and explicit verification. [Account session](../../src/core/accountSession.ts) |
| Server storage | `DATA_DIR/dayplana.sqlite` uses WAL. The server applies idempotent startup schema checks and adds owner/profile/dedupe columns as needed. Server ID, sync epoch, and cursor state participate in recovery. The deployment guide identifies the database and blob mounts. [SQLite code](../../server/db.ts) · [Deployment](../deployment/README.md) |
| Web backup | JSON `dayplana-backup-v2` and ZIP v3 with a hash manifest. The [backup implementation](../../src/core/backup.ts) omits sync and purchase tokens and verifies backup contents. Inventory coverage before relying on it for native data, vault material, outboxes, or complete device state. Restore categories and what each covers: [backup portability policy](BACKUP_PORTABILITY_POLICY.md). |
| Native and packaging | Preserve package ID `com.dayplana.planner`, compatible signing lineage, WebView origin, local storage and account selector, native preferences, downloads, the Keystore-backed vault, and playback journal SQLite database `planaday_playback_journal.db` schema v1. [Native source](../../android-native) · [Capacitor configuration](../../capacitor.config.json) |
| Compatibility metadata | Release `5.0.0`, sync protocol `2`, Dexie schema `3`, and supported baselines Android API `29` and Chrome WebView `74` as declared in [releaseInfo.ts](../../src/core/releaseInfo.ts). |

## Migration ledger

Prompt 1.4 adds SQLite tables for the initial setup verifier and notification occurrence claims, plus a delivery diagnostics metadata entry. The setup verifier is consumed when the owner is created. Notification claims expire after two days. Earlier builds leave the added metadata in storage. The 5.0.9 upgrade-and-rollback fixture kept its sign-in, server ID, epoch, existing records, new writes and attachment bytes. Mounts, IndexedDB version and sync protocol carry forward. [Verification](TESTING_AND_VERIFICATION.md#prompt-14-verification)

| Checkpoint | Change | Verification and remaining work |
| --- | --- | --- |
| Initialization | Storage inventory only. No migration introduced. | The baseline suite passed fixture cases for SQLite snapshots, ZIP v3 and replacement-server restoration, with account/sharing coverage. See [backup/restore tests](../../tests/repair-verification-v41.test.ts) and [SQLite backup tests](../../tests/phase1-reliability.test.ts). The actual installed APK in-place upgrade and production backup/restore remain to be qualified in their authorized phases. |
| Prompt 01 local candidate | Optional alternate addresses in the existing settings row. Dexie schema v3, SQLite schema, Android WebView origin, and native vault alias remain compatible. Preferences-only import uses a settings transaction. Legacy account recovery retains the cache and session when verification is unavailable. | The API 36 emulator preserved fixtures through successive APK version codes 5020, 5021, 6501 and 6502 under one disposable signer. The existing SQLite/ZIP suite and new preference/credential tests passed. Comprehensive migration transfer and actual installed signing qualification remain open. [Phase evidence](phases/01.md) |
| Prompt 01 permanent-signer candidate | Exact 5021 debug distribution to signed 5.0.1. The certificate boundary requires restoration on a fresh app installation. | Exported a fixture ZIP on the actual legacy APK and restored it on a separate Android 16 emulator. Verified six records, one attachment and restored preferences, then updated in place to hosted codes 5025 and 5026 under the permanent signer. Verified the imported note after both. The owner installation and its device-only data need their own inspected backup and approved migration. [Recovery runbook](ANDROID_UPDATE_RECOVERY.md) |
| Prompt 01 device list cleanup | Adds nullable `removed_at` to server SQLite `auth_device_tokens` at startup. Existing entries retain their original credentials and status until an owner deliberately removes one. The removal writes the revocation and removal timestamps together. Sync protocol and client schema are unchanged. | Tested an actual 5.0.0 server database on 5.0.2 and back on 5.0.0. The note and the current credential survived, and the removed sign-in stayed revoked. The older list can show removed entries as Revoked. Keep a verified SQLite backup and the previous image before upgrading. Restoring a pre-removal snapshot can restore old access and requires reconciling subsequent revocations before taking traffic. |
| Prompt 01 device names | Adds `auth_device_names`, keyed by account and installation ID. Owners can save a name without rewriting device credentials, profiles, or planner records. Existing installations display their original labels until renamed. | An older server can reopen the same database and display original labels. The custom names remain available when the newer server reopens it. Keep the verified SQLite backup and the previous image for rollback. |
| Universal initialization | None. Documentation only. | Music sync, artwork references, alarm schedule registry and restore changes planned for 1.1 and 1.6–1.12 each need their own entry here before they change persistent data. |
| Prompt 1.1 alarms | Android adds `planaday_alarm_ledger.bin` format 1 in no-backup storage. It is rebuilt from planner records and starts empty. Alarm payloads gain optional `enabledChangedAtMs`, `completedAtMs` and `restoredAtMs`. No Dexie, SQLite or sync protocol version change. | In-place emulator update over the unfixed build kept a valid alarm and cleared an orphan. A damaged file fails closed and is rebuilt. 5.0.3 does not read the ledger, so turn alarms off before rolling Android back. Server rollback needs no data step. |
| Prompt 1.2 alarms & timers | Android updates `planaday_alarm_ledger.bin` to format 2 (adding per-entry scheduling API provenance, monotonic countdown timer anchors, and a bounded ring buffer of 30 sanitized timing samples) while reading 5.0.4 format 1 files seamlessly. Imported custom alarm sounds cache locally in no-backup storage `alarm_sounds/`. No Dexie, SQLite, or sync protocol version change. | Verified format 1 → format 2 ledger upgrade in JVM tests (`AlarmLedgerTest.java`) and real API 36 emulator reboot/timing tests. Server 5.0.5 rollback to 5.0.4, 5.0.3, and 5.0.2 verified in Docker suite (169/169). |
| Prompt 1.2 alarm audio | 5.0.7 uses existing record and ledger formats. Wake-up alarm gain is recomputed from stored records when the application reconciles after upgrade. The optional configured gain is an entry parameter. Recent playback diagnostics are app-private preferences. | [5.0.7 verification](TESTING_AND_VERIFICATION.md#prompt-12-alarm-audio-correction) |
| Prompt 1.3 storage identity & upgrade continuity | 5.0.8 keeps Dexie schema v3, SQLite schema, sync protocol v2, Android package `com.dayplana.planner`, WebView origin `http://localhost`, and Windows origin `http://127.0.0.1:41932` unchanged. Adds optional local-only `lastLocalBackupAt`/`lastLocalBackupFormat` fields to `device-prefs`, removes desktop random-port fallback, stamps built `dist/sw.js` for clean cache turnover without touching IndexedDB, and prevents legacy settings rows lacking `onboardingCompleted` from reopening onboarding when data/sync state exists. | Verified in 418 automated tests, signed API 36 in-place upgrade (`5.0.7` 5042 → `5.0.8` 5044), isolated Windows portable `5.0.7` → `5.0.8` same-profile upgrade and live port-`41932` conflict test, and 325/325 Docker multi-version upgrade/rollback/restore checks. [5.0.8 verification](TESTING_AND_VERIFICATION.md#prompt-13-verification) |
| Prompt 1.3A Chores | 5.0.9 adds optional chore fields only: completion `completedTime`, `recordedAt`, `historical` and `supplyUsage`; chore `rescheduledFrom`, `rescheduleLog` (last 50) and `skippedOccurrences` (last 200). No Dexie version change (schema v3), no SQLite change, sync protocol v2 unchanged. Existing completions without the new fields keep working; dates are not rewritten. | Legacy-shaped chores are exercised in `choreEngine`, `choreActions` and `distributedSyncDedupe` tests. The signed upgrade chain is verified with chore fixtures (see [testing](TESTING_AND_VERIFICATION.md#prompt-13a-verification)). 5.0.8 code does not read the optional fields; a rollback was not separately exercised for this batch. |
| Prompt 1.5 server integrity, workspace & blob access, chore sync | 5.0.11 adds two purely additive SQLite tables (`workspaces` and `blob_access`, with indexes) initialized inside a deterministic idempotent startup transaction that preserves existing `records`, `blob_owners`, `auth_users`, `auth_device_tokens`, `resource_shares`, server ID, and sync epoch. Legacy records with `NULL` `owner_user_id` resolve deterministically to `usr_owner`, and ambiguous multi-member workspaces are never auto-assigned to unauthorized members. `blob_owners` continues to be populated (`INSERT OR IGNORE`) for 5.0.10 rollback compatibility. Chore payloads gain optional backward-compatible `deletedCompletions` (bounded to 500) and completion `occurrenceKey`; Dexie schema v3 and sync protocol v2 are unchanged. | Verified in `tests/serverDataIntegrityAndAccess.test.ts` (including legacy `NULL`-owner migration, restart persistence, and transaction rollback) and 502/502 Docker checks covering upgrade, rollback to 5.0.10 and all eight earlier images, re-upgrade, cold restore, and snapshot restore. **Rollback note:** rolling back the server container to 5.0.10 preserves all records, sessions, and blobs, but reverts Prompt 1.5 server enforcement until upgraded again; keep a verified cold backup before upgrading. [5.0.11 verification](TESTING_AND_VERIFICATION.md#prompt-15-verification) |
| Prompt 1.5 review (server, 5.0.12) | Adds two SQLite tables at startup: `blob_record_refs` (which record may serve which attachment, and who bound it) and `server_migrations` (named one-time steps). Step `p16_blob_record_refs_v1` backfills bindings from existing records once. It only inserts rows and deletes nothing. `records`, `blob_owners`, `blob_access`, server ID and sync epoch are unchanged. | Docker matrix upgrade, restart and rollback checks against 5.0.11. A 5.0.11 server reopens the database and ignores the new tables. |
| Prompt 1.6 safe restore and credentials (client, 5.0.12) | No Dexie version change (schema v3) and no sync protocol change. The settings row stops holding `syncAuthToken` and `ntfyPushUrl` once a verified vault copy exists. It gains an optional `credentialRefs` marker. Restore adds a `restore-checkpoint-v1` settings row. `localStorage` gains `planaday.release-history.v1`. Android adds backup and data-extraction rules. Windows adds the DPAPI vault file. | Fixture tests cover migration, interruption, repeat runs, vault failure, read-back mismatch and an unreadable key. Packaged in-place upgrades from 5.0.11 are in the [Prompt 1.6 record](phases/01.md#prompt-16-safe-restore-and-credential-protection). **Rollback:** 5.0.11 and older read the token from the settings row, so it would find none there and ask for sign-in again. No planner data, settings or server addresses are lost. Signing in again on the older build works. |
| Prompt 1.6.1 credential replacement (5.0.13, source `9d6019d`) | Server startup adds `auth_token_rotations` for expiring replacement verifiers. Confirmation updates `token_hash` on the existing `auth_device_tokens` row. The relay destination moves from `ntfy_push_url` to an encrypted setting when `PLANADAY_PUSH_KEY_FILE` is configured. Android vault entries move from encrypted preferences to no-backup storage on first read. Browser credentials use a separate vault database with earlier entries still readable. Dexie, SQLite schema-version and sync protocol carry forward. | Docker passed 645/645 on the application commit. Current-data rollback to 5.0.12 kept replaced sign-ins refused. An isolated pre-replacement SQLite restore demonstrated the need to revoke historical authorizations before reconnecting clients. Packaged Android and Windows upgrades passed. [Rollback restrictions](CREDENTIAL_STORAGE.md#rollback-and-server-restore-restrictions) |
| Prompt 1.7 offline artwork & manual covers (5.0.15, source `3f6b83a`) | `dayplana-v2` (Dexie v3), server SQLite schema, and sync protocol v2 are unchanged. Isolated `planaday-offline-music-meta-v1` extends additively from Dexie v5 → v6 adding `artworkAssets` and `artworkIndex` stores and optional artwork fields on `downloads`; existing downloaded tracks and audio files remain intact without redownload. Android adds app-private `files/planaday_artwork/{pinned,cache}/` (excluding `cache/` from cloud backup); Windows adds `userData/offline-artwork/{pinned,cache}/`. Manual cover overrides store as `music_artwork_override` records + 64-char SHA-256 `db.blobs` with semantic server dedupe (`server/db.ts`) and `Vary: Authorization` on `/api/blobs/:hash`. | Verified across 587 automated tests, isolated Windows `5.0.13` → `5.0.15` upgrade (IDB v50 → v60 automatic additive upgrade preserving both tracks and untouched audio bytes), signed Android API 36 `5063` → `5067` upgrade, and 844/844 Docker compatibility checks (including rollback to `5.0.13` and all prior images). **Rollback note:** rolling the server back to `5.0.13` preserves `music_artwork_override` records and SHA-256 blobs cleanly; older clients ignore `music_artwork_override` records without error. [5.0.15 verification](TESTING_AND_VERIFICATION.md#prompt-17-verification) |
| Prompt 1.8 cross-device music sync (5.0.16, source `c04c647`) | `dayplana-v2` (Dexie v3) and sync protocol v2 are unchanged. Isolated `planaday-offline-music-meta-v1` moves from Dexie v6 to v7: it adds `deviceRatings`, `musicDevices` and `musicSyncMeta` stores, adds `syncState` and `originDeviceId` indexes, and labels existing listening events (`installation`, `legacy_platform` as `legacy:<platform>`, or `imported`) and ratings with a sync state, without deleting anything. A later resumable pass backfills the play log and records per-device migration counts in `musicSyncMeta`. The server adds only the index `idx_records_ws_type_seq` at start-up and stores `music_listen`, `music_rating` and `music_library` as ordinary account-private records. Rolling back keeps them in the database (verified by re-upgrade). An older server can send them through its general pull; 5.0.16 clients skip them, and older clients keep them as inactive records. Packaged Android 5067 → 5071 and Windows 5.0.15 → 5.0.16 upgrades verified the v7 stores, preserved data and offline audio bytes. |
| Prompt 1.10 unified connection manager (5.0.18, source `37fd8ee`) | `dayplana-v2` (Dexie v3), `planaday-offline-music-meta-v1` (Dexie v7), server SQLite schema, and sync protocol v2 are unchanged. Additive optional endpoint fields on `AppSettings` sync bidirectionally with legacy fields and are protected under `'connections'` during restore. Adds separate local-only IndexedDB database `planaday-connection-diagnostics` (v1) for redacted failover diagnostics without touching `window.localStorage` or `db.settings`. Verified across 623 automated tests, signed Android API 36 `5074` → `5079` in-place upgrade, isolated Windows portable `5.0.17` → `5.0.18` → `5.0.17` rollback → `5.0.18` re-upgrade, and 1,252/1,252 Docker compatibility checks across 15 prior images. [5.0.18 verification](TESTING_AND_VERIFICATION.md#prompt-110-verification) |
| Prompt 1.10 review (5.0.19, source `f381fb7`) | No Dexie, SQLite or sync protocol change. Adds the device-only `syncEndpointProofServerIds` setting (excluded from restore) and per-account keys in `planaday-connection-diagnostics`, discarding the unscoped 5.0.18 entry. Server adds a stateless identity proof route. See [compatibility](#prompt-110-review-compatibility-5019). |

5.0.6 retains the 5.0.5 format 2 ledger and its format 1 reader. Direct signed upgrades from 5.0.4 and 5.0.5 preserved fixtures and notification permission. Dexie, SQLite and the sync protocol have no new migration. The isolated Docker suite verified upgrade, rollback and restore with data retained. [5.0.6 evidence](phases/01.md#prompt-12-corrective-audit)

## Migration architecture

Planaday has four independent stores. Each migrates on its own and none may reset another.

| Store | Mechanism | Rules |
| --- | --- | --- |
| Client IndexedDB (`dayplana-v2` and account databases) | Dexie `version(n).stores()` declarations in [db.ts](../../src/core/db.ts). Additive fields need no version. Data moves such as the credential migration run as idempotent startup steps outside the schema version. | Never delete or recreate the database because a step failed. A failed step leaves the old data readable and reports status in diagnostics. Bump the Dexie version only for index changes. |
| Device vault | Lazy, verified copy into the native backend (Android Keystore, Windows DPAPI). The legacy entry is removed only after an identical read-back. | A missing key asks for sign-in again. It never resets the app. See [credential storage](CREDENTIAL_STORAGE.md). |
| Server SQLite | Idempotent `CREATE TABLE IF NOT EXISTS` and column checks at startup. Named one-time data steps run in their own transaction and are recorded in `server_migrations`. | Additive only. An older server must still open the database. A failed step rolls back completely and runs again on the next start. |
| Android native files | Versioned binary formats (alarm ledger format 1 and 2) with readers for every older format. Kept in no-backup storage. | Rebuilt from planner records when damaged. |

The app records its current and previous release and schema in `planaday.release-history.v1`. Diagnostics show both, plus credential migration status, so an upgrade problem can be identified without a database export.

If a migration fails, the app keeps running on the old data, reports the failure in Settings > Storage diagnostics, and offers recovery actions (sign in again, undo last restore, restore selected categories). It does not return to onboarding or clear settings.
## Verification and rollback procedure

1. Record the affected stores, source and target versions, data classes, compatibility expectations, migration order, and any writes that are irreversible. Include account access, pending offline edits, attachments, settings and device-only state where affected.
2. Back up and verify the affected stores with the existing mechanisms. Rehearse migration on a disposable copy from every supported prior state relevant to the change. Compare counts, selected records, metadata, checksums, and visibility. Exercise interruption, retry, and recovery where applicable.
3. Preserve the old image/artifact and verified pre-change backup. Follow the [server rollback runbook](../deployment/README.md#roll-back) for independent restored volume and blob paths after storage has been opened by a candidate. Capture newer changes before any rollback and check reconciliation against a disposable destination. Rehearse the applicable client recovery without clearing app data or replacing the installed signing identity.
4. Log phase, migration source files, commit, versions, fixture and rollback evidence, known limits, and release or deployment authorization. Keep irreversible changes behind separate owner authorization.
