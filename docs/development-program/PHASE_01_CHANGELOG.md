# Phase 01 cumulative changelog (5.0.1 – 5.1.0)

Consolidated Prompt 01 (critical data preservation, Android signing, recovery and connection repairs) ran as sub-prompts 1.1–1.14 with corrective batches 1.3A and 1.6.1 and owner supplements 1.10A–1.10G. This page groups every Phase 01 release by subsystem. The per-release notes stay in [CHANGELOG.md](../../CHANGELOG.md) and on each [GitHub prerelease](https://github.com/Iceessence/Planaday/releases).

**Published prereleases:** 5.0.1–5.0.13, 5.0.15–5.0.20, 5.0.22–5.0.27, 5.0.29, 5.0.31–5.0.33 and the milestone 5.1.0. **Never published:** 5.0.14 (packaged start-up check failed, fixed in 5.0.15), 5.0.21 (superseded by 5.0.22), 5.0.28 (CI still expected the earlier Android target, superseded by 5.0.29) and 5.0.30 (superseded by 5.0.31 before a GitHub prerelease; its Docker image stays in the historical upgrade baselines). No version number was reused.

## Alarms, timers and time (1.1, 1.2, 1.12)

| Release | Change |
| --- | --- |
| 5.0.4 | Deleted, switched-off and archived alarms never ring, including from Trash, while snoozed, after restart or update, or with the app closed. Android checks a durable eligibility list before any sound. The Enable switch saves. Each occurrence has one Android scheduler; earlier registrations are cleared. Recurring alarms re-arm without opening the app, after reboot and across time-zone changes. Restored alarms stay off until turned on. |
| 5.0.5 | Exact Android alarms through `setAlarmClock`, full-screen lock-screen Dismiss and Snooze, a wake-lock handoff to the audio service, native timing instrumentation, inexact-fallback warnings, offline custom sounds and countdown timers on elapsed real time. Android permission diagnostics (S01.12). |
| 5.0.6 | Timers in Trash, deleted elsewhere, finished or paused no longer ring. One completion sound. The full-screen screen closes or switches correctly and is never folded into a notification group. Diagnostics never report Granted while Android delivers nothing. |
| 5.0.7 | Per-alarm gain on the Alarm stream, gradual volume from zero, preview, and eight offline peaceful sounds. |
| 5.0.32 | Stopwatches, timers and alarm state restore by wall-clock time; expired timers complete silently and native schedules are reconciled once. |
| 5.1.0 | Integrated two-client verification: delete, disable, skip-next, offline delete with replay, ring and snooze, failover, reboot and time-zone change on the exact candidates. |

## Android platform, signing and identity (1.1, 1.6, 1.10F, 1.13)

| Release | Change |
| --- | --- |
| 5.0.1 | Permanent sideload signing certificate established for `com.dayplana.planner`. The earlier debug build uses a different signer and has a documented export/import path. |
| 5.0.12–5.0.13 | Android Keystore vault for the device sign-in, kept out of Android system backup and device transfer. |
| 5.0.27 | Compile SDK 37 and Media3 1.11.1. |
| 5.0.29 | Target SDK 37 (Android 17) with the Local Network permission, rationale, denial and revocation handling, and remote-route fallback. |
| All | Version codes only increase (5021 legacy, 5044 … 5167 for 5.1.0). The package, certificate, first-install identity and `http://localhost` storage origin were preserved through every in-place upgrade. |

## Windows desktop (1.3, 1.10F, 1.13)

| Release | Change |
| --- | --- |
| 5.0.8 | The desktop requires its established storage origin and never opens an empty profile when its port is busy; Retry / Quit recovery; Storage Diagnostics. |
| 5.0.9 | The profile folder is pinned to its established location. |
| 5.0.27 | Electron 45.6.1 with Chromium 156. |
| 5.0.33 | The desktop bridge reports the running portable version. Top-level navigation stays on the approved origin. |

## Server reliability, access and data integrity (1.4, 1.5, 1.12)

| Release | Change |
| --- | --- |
| 5.0.2–5.0.3 | Grouped and removable device sign-ins, renamable installations, packaged server version reporting, staged and verified SQLite backups. |
| 5.0.10 | Authentication required by default with a one-time first-owner code, defined client origins, health readiness, bounded shutdown, Unicode-safe notifications. |
| 5.0.11 | Immutable content-addressed attachments, workspace ownership and attachment grants, separate edit and delete rights, authorized share changes, server-derived device identity, chore completion tombstones. |
| 5.0.12 | Attachments are served only through records bound to them; damaged bytes are quarantined and repaired. |
| 5.0.32 | Combined database and attachment backups with a verified manifest, journaled restore into new storage, start-up refusal after an unfinished restore, service-user permission checks, and same-device deletion ordering. |

## Backup, restore and credentials (1.6, 1.6.1, 1.12)

| Release | Change |
| --- | --- |
| 5.0.1 | Presentation and planner preferences restore independently; ordinary exports redact legacy credentials. |
| 5.0.12 | Restore preview with categories and modes, archive safety checks, post-write verification, undo, and a restore that keeps this device's sign-in, server, identity, sync position and alarm schedule. Credentials move into protected device storage. |
| 5.0.13 | The sign-in is protected before settings commit; one device's sign-in can be replaced without losing identity or permissions. |
| 5.0.32 | Backups carry unsent sync operations with their identity, order, account, workspace and attachment dependencies. They replay once, never resurrect a deletion and wait for approval before replay to a different server. Restores keep a journal. |

## Connections and failover (1.10)

| Release | Change |
| --- | --- |
| 5.0.1 | Saved addresses and sessions stay together when switching verified addresses. |
| 5.0.18 | Connection Manager for every service with LAN, Tailscale and HTTPS endpoints, automatic failover and safe failback, identity verification and quarantine. |
| 5.0.19 | Servers prove they hold this device's sign-in before receiving it; checks repeat after network changes; commands are never repeated after an ambiguous failure; redacted diagnostics. |
| 5.0.29 | Android 17 Local Network permission integrated with failover. |

## Chores (1.3A)

5.0.9 adds completion on another date, due-date changes for one occurrence or the schedule, full history with corrections, linked supplies deducted once, and conflict-safe synchronization of corrected completions.

## Music (1.7–1.10E)

| Release | Change |
| --- | --- |
| 5.0.15 | Durable offline artwork and synchronized manual covers. |
| 5.0.16 | Cross-device listening history and ratings, offline-first and de-duplicated. |
| 5.0.17 | Collaboration artist statistics with corrections. |
| 5.0.20 | Mini-player modes, queue identity and Android notification destinations. |
| 5.0.22 | Pure Audio, ten-band equalizer, ReplayGain or normalization, compressor and limiter, quality controls, crossfade on web and Windows, Role-Weighted Credit. |
| 5.0.23–5.0.26 | Android playback recovery, large queues, compact Now Playing, playback performance, layouts, cache controls and measurements. |
| 5.0.29 | Media3 1.11.1 latency recovery. |

## Smart Home (1.11)

5.0.1 makes Home Assistant reachable from Settings, navigation and search. 5.0.31 shows Smart Home by default on new Advanced profiles, tests settings without applying them, keeps credentials on disconnect, marks cached states and resumes updates on reconnect.

## Software updates and release engineering (1.10C, 1.10G, 1.12, 1.13, 1.14)

| Release | Change |
| --- | --- |
| 5.0.23 | Settings → Software Updates, a signed Verified channel (Ed25519 DSSE, offline root), checked Android and Windows installers and the Docker `:verified` tag for Dockge. |
| 1.10G (no release) | Parallel fail-closed Docker verification against every historical image, the release controller and pinned actions. |
| 5.0.32 | Every release that passes the engineering gates is promoted to the single Verified channel. Owner device testing follows publication and is listed as pending. |
| 5.0.33 | Permanent Docker tags only after recorded acceptance of the exact Android, Windows and Docker candidates; milestone version policy. |
| 5.1.0 | Phase 01 milestone. Version policy moves to the 5.1.x series until Consolidated Prompt 02 completes at 5.2.0. |

## Data carried across Phase 01

Every in-place upgrade kept the Android package and signer, the `http://localhost` and `http://127.0.0.1:41932` storage origins, the `dayplana-v2` database (version 30), music metadata, protected sign-ins, settings and pending sync operations. Server data is compatible from 5.0.0 onward; the Docker gate upgrades from every published image.

## What Phase 01 leaves open

Owner physical-device testing, real overnight Doze and lock-screen behavior, genuine off-LAN routes, audio accessories and the TrueNAS recovery rehearsal follow the 5.1.0 publication. The independent review assigned 19 audit findings to later consolidated prompts and recorded eight as partially implemented. Two low-severity issues found in 1.14 stay open for a 5.1.x patch: a restored, unsent change to an enabled alarm becomes a sync conflict for review, and the main views have no error boundary. See the [Phase 01 acceptance record](phases/01.md#phase-01-final-acceptance) and [known issues](KNOWN_ISSUES.md).
