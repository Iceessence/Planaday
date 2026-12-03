# Backup portability policy

Prompt 1.6 (`AUDIT-019`, `S01.04`). This policy says what a Planaday backup carries, what stays on the device and why, and how a restore treats each category. Prompt 1.12 completes the portable outbox, native state and full server restore. Prompts 1.7 and 1.8 own music artwork and music data transfer.

## Category rules

| # | Category | In the JSON/ZIP backup | Restore default | Reason and recovery path |
| ---: | --- | --- | --- | --- |
| 1 | Planner records, revisions and time ledger | Yes | Selected, merge | The user's own data. Merge keeps the newer copy by revision, then by edit time. |
| 2 | User preferences (appearance, planner preferences, modules and navigation) | Yes | Selected | Harmless to apply. Can be undone. |
| 3 | Workspaces and family profiles | Yes | Selected, union by ID | Existing workspaces and profiles are kept. The current active workspace and profile stay active when still valid. |
| 4 | Integration configuration (Home Assistant, Navidrome, AI and GPU addresses and options) | Yes, without secrets | Not selected | Restoring addresses can redirect a working integration. Passwords and tokens stay in the device vault, so the user reconnects after opting in. |
| 5 | Device-only settings (device ID, sync position, onboarding, cached weather, recent views, `device-prefs`) | Device identity, sync state, weather cache and `device-prefs` are left out. Some device fields are in the exported settings row. | Never applied | They describe this installation. Applying them would make two devices claim one identity or skip changes. |
| 6 | Local attachments | ZIP only, with SHA-256 digests | Selected | Digest and size are verified. Active content (HTML, SVG, scripts, executables) is stored as an opaque download. |
| 7 | Pending sync operations (outbox) | No | Never applied | The device keeps its own queue. Restored records are reconciled with the server at the next sync. Portable outbox: Prompt 1.12. |
| 8 | Native scheduled operations (Android alarm ledger, timers, notification channels) | No | Never applied | Rebuilt on the device from planner records. The ledger lives in no-backup storage. Portable native schedule metadata: Prompt 1.12. |
| 9 | Native media metadata (offline downloads, catalog, player and queue state) | No | n/a | Device-local cache in `planaday-offline-music-meta-v1` and app files, rebuilt from the music server. Offline audio files are excluded from Android cloud backup. |
| 10 | Credentials and other secrets | Never | Never | Device-bound. See [credential storage](CREDENTIAL_STORAGE.md). The restore keeps this device's sign-in. Where a secret cannot move, the configuration is kept and the user is asked to reconnect. |
| 11 | Music ratings, rating history, device ratings, listening history with device attribution, and music migration state | Yes, from 5.0.16 (`musicData` section, schema 1) | Selected by default (`music_data` category) | Added in Prompt 1.8 (`MUSIC-SYNC-001`). Every row is validated. Rows for another account are skipped and reported. Library IDs are remapped through aliases. Listens insert idempotently; ratings merge by newest change; migration state restores only where absent. Restored account rows queue for upload, and the server marks unverifiable origins `restored`. Undo does not remove merged music data. Pending sync operations rebuild from row state rather than being copied. |
| 11a | Manual music cover overrides (`music_artwork_override` records and referenced SHA-256 artwork blobs) | Yes (ZIP carries records + SHA-256 blobs; JSON carries records) | Selected (`music_artwork` category) | Added in Prompt 1.7 (`5.0.15`, `MUSIC-ARTWORK-001`). User-selected album/track manual covers restore with preview, atomic transaction, checkpoint, undo, and account/workspace authorization guards while never overwriting credentials or server connections. Regenerable provider artwork caches (`planaday_artwork/cache/`, `offline-artwork/cache/`, `artworkIndex`) are never included in backups and rebuild on demand. |
| 12 | Alarm deletion and disable state | Yes, as part of alarm records and their tombstones | Selected, merge | A newer local deletion wins over an older backup copy. Every restored alarm is written disabled with `restoredAtMs`, so historical or deleted alarms never ring again on their own (`ALARM-CANCEL-001`). |

Server addresses (primary, LAN, Tailscale and fallback) are their own opt-in **connections** category. From 5.0.13 a restore never applies restored addresses: it keeps the addresses and sign-in already saved on this device and only restores the sync policy. The owner adds a recognized address directly in Sync settings. (5.0.12 applied restored addresses after a credential-free identity probe.) No Authorization header is sent to a restored address, and the current token is never replaced by a restore.

From 5.0.13, when this device is signed in, restore also skips the workspaces category and any record outside the account's workspaces, shared with this account, or owned by another account. Those records are counted as not permitted in the report. A restore stops if the signed-in account changed after the preview.

## Restore flow

1. **Read and validate** without writing anything. The preview reports the format, platform, integrity, counts per category, new or newer or older records, invalid entries, broken links, attachments that are missing or fail their check, account mismatch, and an estimate of the space needed. Credential fields in the file are listed by label only.
2. **Choose** categories and a mode: merge (default), skip existing, or replace selected.
3. **Check** account binding, available storage and connection identity before any write.
4. **Apply** in one IndexedDB transaction across records, revisions, time ledger, settings, outbox and attachments. A failure rolls back the whole transaction, so the current data stays as it was.
5. **Checkpoint and verify.** The previous version of every replaced record and settings key is saved as a restore checkpoint. Then the result is read back. The report lists counts and warnings, never values.
6. **Undo.** "Undo last restore" reverts records that were not edited after the restore and moves added records to Trash. Nothing is hard-deleted. From 5.0.13 undo compares each record with a fingerprint of what the restore wrote, so an edit that arrived by sync without a revision change is also kept.

The default is never a whole-database replacement. Replace mode only affects the categories the user selected.

## Validation

- ZIP entries are limited to `dayplana-data.json`, `manifest.json` and `blobs/<hex digest>`. Path traversal, absolute paths and other names are ignored and reported.
- Limits: 1 GB archive, 1 GB expanded, 200,000 entries, 512 MB per entry, compression ratio 250, 250,000 records, 4 MB per record.
- JSON is parsed with prototype keys (`__proto__`, `constructor`, `prototype`) removed.
- Records, revisions and ledger entries are checked with the same rules the server uses. Unknown record types are reported and skipped. Unknown fields on known types are kept.
- Settings are restricted to known keys with matching types.
- The ZIP manifest data digest must match.

## Forward compatibility

- Backup format 3 (ZIP) and `dayplana-backup-v2` (JSON) are read. Older JSON backups without a manifest are read and marked unverified.
- A manifest with a format version above 3 is refused before anything is read. Install the newer Planaday to restore it.
- Unknown record fields are preserved so a newer backup does not lose data when an older version restores it.
- Restores never raise the Dexie schema, sync protocol or backup format version.

## Not covered and why

- Android system backup and device transfer follow the rules in [credential storage](CREDENTIAL_STORAGE.md#android-backup-rules). API 36 LocalTransport backups and restores passed with both an upgraded 5.0.13 profile and a fresh installation. The active credentials were absent from both archives and the planner opened before reauthentication. Historical archives keep their original bytes. The historical fixture credential was rejected by the server after replacement.
- Server SQLite and attachment backups are a separate server-side mechanism. See the [deployment guide](../deployment/README.md). Comprehensive server restoration is assigned to Prompt 1.12.
- Encrypted credential export is not offered.
