# Phase 01 owner acceptance checklist (5.1.0)

These checks follow the 5.1.0 publication. Engineering verification used an Android 17 emulator, a Windows 11 portable profile, an isolated local server and the Docker release gate. It did not use your phone, your Windows profile, your production server or your TrueNAS system. Mark each line with the date and the result. Report a failure with the steps that led to it and the report from Settings → 3-Mode Sync & Storage → Storage Diagnostics → Copy Sanitized Diagnostics.

Before you start, make a full backup on each device (Settings → Backup & Export) and a server backup (step S2). Use a disposable alarm and a disposable note for every alarm and sync check, not your real alarms.

## Android 17 phone

| # | Check | Expected |
| --- | --- | --- |
| A1 | Settings → Software Updates → Check now, then Install 5.1.0. Confirm Android's installer prompt. | Android asks once. Planaday reopens on 5.1.0 without onboarding. Software Updates shows 5.1.0 and "Up to date". |
| A2 | Open your existing notes, tasks, chores, recipes, pantry and diary. | Everything is present. Theme, navigation and module choices are unchanged. |
| A3 | Settings → 3-Mode Sync & Storage. | Still signed in as the same device name. Sync Now succeeds. Pending changes made before the update reach your Windows PC. |
| A4 | Music: play a downloaded track in airplane mode, then a streamed track on Wi-Fi. Check a rating and listening history. | Downloads and artwork play offline. Ratings and history are intact and sync. |
| A5 | Settings → Notifications & Sound → Android permissions and reliability. | Notifications, Alarms & reminders, Full-screen alarms and Local Network show their real state, with shortcuts to Android Settings. |
| A6 | Create a disposable one-time alarm two minutes ahead. Lock the phone and leave it. | It rings on time over the lock screen with Dismiss and Snooze. Snooze rings again after the snooze time. |
| A7 | Create a disposable alarm, then trash it on Windows. Leave the phone locked past its time. | It does not ring. Repeat with disable and with Skip Next on a repeating alarm. |
| A8 | Put the phone in airplane mode, trash a disposable alarm on Windows, then reconnect before its time. | It does not ring and does not come back. |
| A9 | Restart the phone without opening Planaday, with a disposable alarm set for after the restart. | It rings on time. |
| A10 | Overnight: one disposable alarm for the morning, phone idle and charging or not. | It rings on time after Android's overnight idle (Doze). |
| A11 | Start a timer and a stopwatch, close Planaday, reopen it. | Both continue from the correct time. The timer rings once when due. |
| A12 | Leave home Wi-Fi (mobile data with Tailscale or HTTPS), then return. | Sync keeps working away from home and returns to the home address. |
| A13 | Smart Home: open it and check a state without changing any device. | States load. Nothing is controlled unless you choose to. |

## Windows 11

| # | Check | Expected |
| --- | --- | --- |
| W1 | Settings → Software Updates → Install 5.1.0. | Planaday closes, replaces its program file, reopens on 5.1.0 and keeps the previous program as `.previous`. |
| W2 | Settings → 3-Mode Sync & Storage → Storage Diagnostics. | Storage origin `http://127.0.0.1:41932` matches the expected value. Version 5.1.0 agrees across the header, Software Updates and diagnostics. |
| W3 | Settings → 3-Mode Sync & Storage. | Still signed in without entering the passphrase again. Pending changes reach the phone. |
| W4 | Backup & Export → full ZIP backup, then Restore → Verify on the same file. | Verification passes and lists records, attachments and any pending sync changes. Do not restore over your real profile. |
| W5 | Optional isolated restore: start a second portable copy with a separate empty profile folder and restore the backup there. | The preview lists what will be added. After restoring, alarms stay off, no server or credentials are applied, and you sign that copy in yourself. Delete the copy afterwards. |
| W6 | Music, Smart Home and Connection Manager quick look. | Playback, states and routes behave as before. |

If a restored backup contained an unsent change to an enabled alarm, the restore saves it as a conflict in Settings → 3-Mode Sync & Storage (Sync Conflicts) instead of sending it. Choose Keep This Device to send it (switched off). This is a known limitation of 5.1.0.

If the planner window ever goes blank after an update, a restore or a sync, do not uninstall Planaday or clear its data. Note what you did just before and report it. The data is kept on the device, and a missing error boundary around the main views is a known 5.1.0 gap.

## Server, Dockge and TrueNAS

| # | Check | Expected |
| --- | --- | --- |
| S1 | Dockge: confirm the one-time `pull_policy` change from [Software Updates](../deployment/SOFTWARE_UPDATES.md#one-time-change), then Update. | The stack runs `ghcr.io/iceessence/planaday:verified` at the 5.1.0 digest in the release notes. Health reports ready. |
| S2 | Follow the [disaster recovery owner checklist](../deployment/DISASTER_RECOVERY.md#owner-acceptance-checklist): inspect, make and verify a backup, confirm an off-host copy. | The audit reports no missing or damaged files. The backup verifies. |
| S3 | Isolated recovery from that copy into a new, disposable directory, run as the stack's service user. | Recovery verifies. Nothing is written to production storage. Remove the test copy afterwards. |
| S4 | TrueNAS: snapshot schedule, retention and off-host replication for the attachment dataset. | Present and current. Change nothing. |
| S5 | Both apps after the server update. | Settings shows server 5.1.0 and both devices sync. |

Planaday's developers did not deploy to, inspect or change your production server or TrueNAS system. The server is updated only when you choose to.

## After the checks

Send the results (pass, fail, or not done) with the dates. Engineering records the owner results in the Phase 01 record. A failure is fixed in a higher 5.1.x version; earlier releases stay available for recovery.
