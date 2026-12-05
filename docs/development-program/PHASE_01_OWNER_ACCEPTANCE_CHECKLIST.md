# Phase 01 owner acceptance checklist (5.1.0, now 5.1.1)

These checks follow the 5.1.0 publication. Corrective release 5.1.1 (Prompt 2.0) replaced 5.1.0 on the Verified channel at sequence 7, so run them on 5.1.1 or the latest verified 5.1.x patch. Every check below still applies, and an installed 5.1.0 is offered 5.1.1 in Software Updates. Engineering verification used an Android 17 emulator, a Windows 11 portable profile, an isolated local server and the Docker release gate. It did not use your phone, your Windows profile, your production server or your TrueNAS system. Mark each line with the date and the result. Report a failure with the steps that led to it and the report from Settings → 3-Mode Sync & Storage → Storage Diagnostics → Copy Sanitized Diagnostics.

Before you start, make a full backup on each device (Settings → Backup & Export) and a server backup (step S2). Use a disposable alarm and a disposable note for every alarm and sync check, not your real alarms.

## Android 17 phone

| # | Check | Expected |
| --- | --- | --- |
| A1 | Settings → Software Updates → Check now, then install the offered release (5.1.1). Confirm Android's installer prompt. | Android asks once. Planaday reopens on 5.1.1 without onboarding. Software Updates shows 5.1.1 and "Up to date". |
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
| W1 | Settings → Software Updates → install the offered release (5.1.1). | Planaday closes, replaces its program file, reopens on 5.1.1 and keeps the previous program as `.previous`. |
| W2 | Settings → 3-Mode Sync & Storage → Storage Diagnostics. | Storage origin `http://127.0.0.1:41932` matches the expected value. The installed version (5.1.1) agrees across the header, Software Updates and diagnostics. |
| W3 | Settings → 3-Mode Sync & Storage. | Still signed in without entering the passphrase again. Pending changes reach the phone. |
| W4 | Backup & Export → full ZIP backup, then Restore → Verify on the same file. | Verification passes and lists records, attachments and any pending sync changes. Do not restore over your real profile. |
| W5 | Optional isolated restore: start a second portable copy with a separate empty profile folder and restore the backup there. | The preview lists what will be added. After restoring, alarms stay off, no server or credentials are applied, and you sign that copy in yourself. Delete the copy afterwards. |
| W6 | Music, Smart Home and Connection Manager quick look. | Playback, states and routes behave as before. |

If a restored backup contained an unsent change to an alarm, 5.1.1 holds it in Settings → 3-Mode Sync & Storage instead of sending it or saving a conflict. Choose Restore as it was, Restore switched off, Keep held or Discard. Nothing is switched on, rung or sent before you choose. (5.1.0 saved such a change as a sync conflict: KI-114-1, fixed in 5.1.1.)

If an item is damaged, 5.1.1 keeps the planner open and lists the item in Settings → 3-Mode Sync & Storage for repair or Trash, with the original kept in History. If one view still fails, only that view shows a recovery notice. If the planner window ever goes blank after an update, a restore or a sync, do not uninstall Planaday or clear its data. Note what you did just before and report it with the sanitized diagnostics. (5.1.0 could blank the window: KI-114-2, fixed in 5.1.1.)

## Server, Dockge and TrueNAS

| # | Check | Expected |
| --- | --- | --- |
| S1 | Dockge: confirm the one-time `pull_policy` change from [Software Updates](../deployment/SOFTWARE_UPDATES.md#one-time-change), then Update. | The stack runs `ghcr.io/iceessence/planaday:verified` at the digest in the latest release notes (5.1.1: `sha256:fdde73b8…`). Health reports ready. |
| S2 | Follow the [disaster recovery owner checklist](../deployment/DISASTER_RECOVERY.md#owner-acceptance-checklist): inspect, make and verify a backup, confirm an off-host copy. | The audit reports no missing or damaged files. The backup verifies. |
| S3 | Isolated recovery from that copy into a new, disposable directory, run as the stack's service user. | Recovery verifies. Nothing is written to production storage. Remove the test copy afterwards. |
| S4 | TrueNAS: snapshot schedule, retention and off-host replication for the attachment dataset. | Present and current. Change nothing. |
| S5 | Both apps after the server update. | Settings shows server 5.1.1 and both devices sync. An approved restored alarm change is sent only to a 5.1.1 or later server. |

Planaday's developers did not deploy to, inspect or change your production server or TrueNAS system. The server is updated only when you choose to.

## After the checks

Send the results (pass, fail, or not done) with the dates. Engineering records the owner results in the Phase 01 record. A failure is fixed in a higher 5.1.x version; earlier releases stay available for recovery.
