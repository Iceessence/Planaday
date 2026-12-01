# Database migrations

## Current data and upgrade baseline

| Store or identity | Baseline and compatibility notes |
| --- | --- |
| User records and settings | [DayplanaDB](../../src/core/db.ts) declares Dexie v1, v2, and v3 for `dayplana-v2`. v2 adds draft recovery. v3 adds compound indexes and a search index table. |
| Account selection | Legacy local/owner storage, `.guest`, and `.account.<serverId>.<userId>` namespaces share the Dexie schema. A boot selector and server-confirmed account switching choose the current database. Ambiguous legacy cached data warrants preservation and explicit verification. [Account session](../../src/core/accountSession.ts) |
| Server storage | `DATA_DIR/dayplana.sqlite` uses WAL. The server applies idempotent startup schema checks and adds owner/profile/dedupe columns as needed. Server ID, sync epoch, and cursor state participate in recovery. The deployment guide identifies the database and blob mounts. [SQLite code](../../server/db.ts) · [Deployment](../deployment/README.md) |
| Web backup | JSON `dayplana-backup-v2` and ZIP v3 with a hash manifest. The [backup implementation](../../src/core/backup.ts) omits sync and purchase tokens and verifies backup contents. Inventory coverage before relying on it for native data, vault material, outboxes, or complete device state. |
| Native and packaging | Preserve package ID `com.dayplana.planner`, compatible signing lineage, WebView origin, local storage and account selector, native preferences, downloads, the Keystore-backed vault, and playback journal SQLite database `planaday_playback_journal.db` schema v1. [Native source](../../android-native) · [Capacitor configuration](../../capacitor.config.json) |
| Compatibility metadata | Release `5.0.0`, sync protocol `2`, Dexie schema `3`, and supported baselines Android API `29` and Chrome WebView `74` as declared in [releaseInfo.ts](../../src/core/releaseInfo.ts). |

## Migration ledger

| Checkpoint | Change | Verification and remaining work |
| --- | --- | --- |
| Initialization | Storage inventory only. No migration introduced. | The baseline suite passed fixture cases for SQLite snapshots, ZIP v3 and replacement-server restoration, with account/sharing coverage. See [backup/restore tests](../../tests/repair-verification-v41.test.ts) and [SQLite backup tests](../../tests/phase1-reliability.test.ts). The actual installed APK in-place upgrade and production backup/restore remain to be qualified in their authorized phases. |
| Prompt 01 local candidate | Optional alternate addresses in the existing settings row. Dexie schema v3, SQLite schema, Android WebView origin, and native vault alias remain compatible. Preferences-only import uses a settings transaction. Legacy account recovery retains the cache and session when verification is unavailable. | The API 36 emulator preserved fixtures through successive APK version codes 5020, 5021, 6501 and 6502 under one disposable signer. The existing SQLite/ZIP suite and new preference/credential tests passed. Comprehensive migration transfer and actual installed signing qualification remain open. [Phase evidence](phases/01.md) |
| Prompt 01 permanent-signer candidate | Exact 5021 debug distribution to signed 5.0.1. The certificate boundary requires restoration on a fresh app installation. | Exported a fixture ZIP on the actual legacy APK and restored it on a separate Android 16 emulator. Verified six records, one attachment and restored preferences, then updated in place to hosted codes 5025 and 5026 under the permanent signer. Verified the imported note after both. The owner installation and its device-only data need their own inspected backup and approved migration. [Recovery runbook](ANDROID_UPDATE_RECOVERY.md) |

## Verification and rollback procedure

1. Record the affected stores, source and target versions, data classes, compatibility expectations, migration order, and any writes that are irreversible. Include account access, pending offline edits, attachments, settings and device-only state where affected.
2. Back up and verify the affected stores with the existing mechanisms. Rehearse migration on a disposable copy from every supported prior state relevant to the change. Compare counts, selected records, metadata, checksums, and visibility. Exercise interruption, retry, and recovery where applicable.
3. Preserve the old image/artifact and verified pre-change backup. Follow the [server rollback runbook](../deployment/README.md#roll-back) for independent restored volume and blob paths after storage has been opened by a candidate. Capture newer changes before any rollback and check reconciliation against a disposable destination. Rehearse the applicable client recovery without clearing app data or replacing the installed signing identity.
4. Log phase, migration source files, commit, versions, fixture and rollback evidence, known limits, and release or deployment authorization. Keep irreversible changes behind separate owner authorization.
