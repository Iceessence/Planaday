# Changelog (`CHANGELOG.md`)

All notable releases of **Planaday** (formerly Dayplana) are recorded permanently below and mirrored in `src/data/changelog.ts`.

---

## [5.1.20] — December 14, 2026 — Shared contracts and AI privacy (Prompt 2.4.1A11)

- Propose Suggestion in All-in-One follows the AI Assistant’s privacy rules: nothing is sent while AI is off, only HTTPS or local addresses are used, and pasted text goes to an external address only after Explicit Privacy Opt-In.
- The command palette no longer offers a turned-off AI Assistant. Changing an AI Assistant setting such as the Explicit Privacy Opt-In no longer turns off the All-in-One AI helpers; only Enable Optional AI Assistant or the All-in-One helper switch itself changes them.
- Corrected the Chores defaults and mobile bar labels to match how those settings are stored, and corrected Help for Calendar and Today in Simple. Kanban’s List and Table column selectors now name their card for screen readers.
- Recorded the shared architecture contracts (scopes, identifiers, navigation, actions, AI requests, presentations). Physical-device testing is pending.

## [5.1.19] — December 13, 2026 — Help Center (Prompt 2.4.1A10)

- Guide & Help now opens the offline Help Center, with instructions for every module and topics for every setting and action.
- Corrected Guide locations, storage wording and Settings names, and removed duplicate Settings controls.
- Layout Explorer points to Help Center topics. Physical-device testing is pending.

## [5.1.18] — December 13, 2026 — Offline Help preparation (Prompt 2.4.1A9)

- Bundled a version-matched reference and on-demand search index for internal verification.
- The public Guide, Layout Explorer, settings, layouts and stored data remain in place.
- The new Help Center is not yet publicly activated.

## [5.1.17] — December 12, 2026 — Safer Trash actions and clearer editing feedback (Prompt 2.4.1A8-F1)

- Calendar and Notes selections move to Trash as one action. One Undo restores the entire selection. Pantry keeps its inventory and restores the zone and its assigned lots together.
- Live Kanban asks before moving the underlying task or chore to Trash. Notes can detach an attachment and restore it with Undo. Other references to the file are preserved.
- The Calculator displays small nonzero results accurately. Dark and System switch the app palette while your saved theme colors remain available.
- Required create fields show feedback. Recovery, address approval and Music confirmations use Planaday dialogs. New Music server forms start with empty addresses.
- PDF page preview explains its runtime requirement and saved PDFs can still be exported. Owner physical-device testing remains pending.
- Offline Music keeps individual plays local and can recover a missing server identifier from a matching download record.

## [5.1.16] — December 11, 2026 — Alarm ringing limits and missed alarms (Prompt 2.4.1A8)

- Clock & Alarms settings has a maximum ringing duration, and each alarm can inherit or override it. Until dismissed remains the default. Optional automatic snooze allows one additional ring after the original occurrence expires.
- The Missed view shows the alarm, its scheduled time and the known outcome. A missed occurrence keeps the next repeating occurrence and consumes an eligible one-time alarm.
- Runtime verification checks occurrence recovery, duplicate delivery and application footprint alongside the existing release protections.

## [5.1.15] — December 10, 2026 — Safer startup and clearer sync status (Prompt 2.4.1A7)

- Planaday distinguishes changes saved on this device from changes confirmed by the server. An incomplete server reply leaves the last confirmed sync position intact.
- Server startup applies the existing additive sync schema changes together. It refuses an unrelated database in the Planaday storage location.
- Recovery diagnostics include the affected area and error type while keeping private record text out of the report.
- The database formats, app identities and sync protocol carry forward. Owner physical-device testing remains pending.

---

## [5.1.14] — December 10, 2026 — Workflow checks and safer Windows update readiness (Prompt 2.4.1A6)

- Release checks verify that common workflows save, restore and export the intended data across supported layouts.
- Windows can install an automatic update when timers and stopwatches are safely paused and saved. Active or uncertain timing work still holds automatic installation.
- The layout, database and synchronization formats remain compatible with 5.1.13. Owner physical-device testing remains pending.

---

## [5.1.13] — December 10, 2026 — Design checks and accessibility fixes (Prompt 2.4.1A5)

Prompt 2.4.1A5 lays the foundation for the screen redesigns: a recorded design for every screen, checks that every control works and stays usable in every layout, and protected references that stop an unintended visual change from being released.

- **Design checks before every update:**
  - Every screen has a recorded design contract: its purpose, users, main and secondary tasks, layout and main action ([design integrity](docs/development-program/DESIGN_INTEGRITY.md)).
  - Before each update, every screen is checked in 18 configurations (phones, tablets, half-screen and split-screen windows, desktops and ultrawide displays; light and dark; 150 % and 200 % text; no data; long text). Each control must have a name, work, be reachable by keyboard, show its focus, and stay uncovered and on screen.
  - Screens are compared with protected references of their structure and appearance. An unintended change stops the update until it is recorded with its reason; a material change in design needs the owner's approval.
- **Fixes:**
  - Countdowns and Occasions: the add-form fields have proper names for screen readers, including the countdown date ([D-A5-001](docs/development-program/DEFECT_INVENTORY.md#d-a5-001-countdown-and-occasion-fields-had-no-accessible-name-or-only-a-placeholder)).
  - Digital Planner: narrow pages give the title and the Decor and Ink buttons separate space. On phones, the planner opens one page at a time. The spread option keeps both pages available ([D-A5-002 and D-A5-010](docs/development-program/DEFECT_INVENTORY.md#d-a5-010-narrow-digital-planner-pages-left-no-usable-width-for-their-titles)).
  - Digital Planner: keyboard focus is visible on the tab of the current page, which is announced as the current page ([D-A5-003](docs/development-program/DEFECT_INVENTORY.md#d-a5-003-keyboard-focus-was-invisible-on-the-digital-planner-tab-of-the-current-page)).
  - Kanban: a long card title wraps inside its column instead of pushing Delete under the next column ([D-A5-004](docs/development-program/DEFECT_INVENTORY.md#d-a5-004-a-long-card-title-pushed-its-delete-button-under-the-next-kanban-column)).
- **Platform notes & limits:**
  - No database, sync protocol or layout format change: IndexedDB `dayplana-v2` v30, the SQLite schemas, sync protocol 2 and layout format 2 are unchanged.
  - Existing small touch targets, low-contrast text and clipped text are recorded for the batch that redesigns each screen, not fixed here. The long-text checks use record text; translating Planaday's own labels is not covered.
  - Physical-device testing remains pending.

---

## [5.1.12] — December 9, 2026 — Layouts that survive updates, and Wi-Fi-only downloads that work on Windows (Prompt 2.4.1A4)

Prompt 2.4.1A4 makes sure an update can never silently reset or damage the layouts a person has arranged, and fixes automatic update downloads on Windows, which waited for Wi-Fi forever even on Wi-Fi or Ethernet.

- **Software Updates, sync and Music (Wi-Fi-only rules):**
  - On Windows, with "Only on Wi-Fi or Ethernet" on (the default), automatic update downloads now start on Wi-Fi or Ethernet instead of waiting indefinitely ([D-A3-002](docs/development-program/DEFECT_INVENTORY.md#d-a3-002-automatic-downloads-on-windows-wait-for-wi-fi-when-the-connection-type-is-unknown)). Planaday asks Windows itself for the connection type and cost, only when a decision needs it; nothing polls.
  - An unknown connection is never taken for Wi-Fi: the download waits and says why, and Download Update still works on any connection. A waiting download decides again when the connection changes. If Windows does not answer (for example while the computer is still busy after sign-in), Planaday asks again after 1 and after 5 minutes, and no more until the connection changes.
  - Software Updates shows the connection now, for example "Ethernet · not metered · reported by Windows".
  - "Allow metered connections" now follows the cost Windows reports; a metered Windows connection waits unless it is allowed.
  - Wi-Fi Only sync and Music's Wi-Fi-only downloads use the same rule. In a web browser that does not report the connection type they now wait and say why instead of proceeding; Sync Now still syncs. Android is unchanged.
- **Layouts that survive updates:**
  - A layout change now saves only what you changed. Anything this version cannot read (choices made in a newer version, modules it does not have) stays exactly as saved, and every change is checked before it is saved.
  - Settings → Look, layouts & modules → **Layout history & recovery**: go back to the layout from before any recent change (the restore can itself be undone), see layout data this version keeps but cannot use, and download it.
  - Layouts saved by a newer version of Planaday are shown read-only, so an older version never damages them.
  - Imported layout profiles are checked: permission, workspace and script fields are removed and listed, and oversized or incompatible files are refused with a reason.
  - Parts added by future updates never rearrange a screen you customized. By default they go into the screen's menu; Settings → Look, layouts & modules → Module layouts & customization lets you choose to add them yourself, keep them hidden, or place them where Planaday recommends when there is room.
  - Layout Explorer → **Find a feature**: for any feature and layout, see whether it is there, where, whether it shows by default, whether it can be switched on or moved, and on which platforms.
  - In the Computer layout a module's widgets panel opens only when the module's own frame is wide enough, not just the window.
- **Platform notes & limits:**
  - No database or sync protocol change: IndexedDB `dayplana-v2` v30, the SQLite schemas and sync protocol 2 are unchanged. Stored layouts move to layout format 2 at the first layout change (not at start-up); 5.1.5–5.1.11 can still read and change them.
  - Help articles for Find a feature arrive with the Help Center (Prompts 2.4.1A9 and 2.4.1A10). The Custom Layout Editor that will use the new reconciliation arrives with Prompt 2.6.
  - Physical-device testing remains pending.

---

## [5.1.11] — December 8, 2026 — Reliable automatic installation and protected feature behavior (Prompt 2.4.1A3)

Prompt 2.4.1A3 fixes automatic installation when Software Updates is opened early, and protects what features actually do, not just their names, so a later release cannot quietly lose a behavior, a safeguard or the tests that prove it.

- **Software Updates (Windows, opt-in):**
  - Opening Settings → Software Updates soon after start-up no longer stops a verified, downloaded update from installing automatically ([D-A2-003](docs/development-program/DEFECT_INVENTORY.md#d-a2-003-automatic-installation-is-skipped-when-software-updates-opens-during-start-up)). The decision is made once per start, as soon as the saved update state is loaded and the app is ready, in whichever order they happen. No delay was added.
  - Unchanged: at most one attempt per version, the 30-second warning, Cancel (final until the next start), verified downloads only, the second check when the warning ends, the opt-in, and waiting for alarms, timers, stopwatches, music, unsaved text, synchronization, offline downloads, a backup restore and data-upgrading releases. Turning the preference off during the warning now stops it at once.
- **Behavior preservation (for developers; nothing changes in the app):**
  - Every delivered feature in the feature registry has behavioral contracts: what it must keep doing, with tagged tests whose expected values come from independent calculations, never from the code under test. 21 contracts cover 20 features, among them snooze due dates, calendar-month recurrence, alarm skips that keep the series, offline music, setting effects, independent layout overrides and saved layout placements.
  - 43 deliberately broken copies of the code (controlled mutants) must each make a tagged test fail; CI runs them all.
  - The release gate now also fails a release that keeps every ID but loses a platform, a layout, offline or sync ability, a stored field, a confirmation or permission, a setting's range or choices, an accepted file type, a notification action, or contract tests and their assertions, and it refuses newly skipped, focused or conditional tests and a narrowed test configuration. These rules judge releases from 5.1.12 on, once 5.1.11 is the Verified release.
  - A removal, degradation or replacement needs a classified record approved by someone other than its implementer; a less capable replacement is never accepted as equivalent.
  - Six more features are registered, and every remaining module has an assigned stage in the [feature adoption plan](docs/development-program/FEATURE_ADOPTION_PLAN.md).
- **Platform notes & limits:**
  - No database, sync or storage change. IndexedDB `dayplana-v2` v30, the SQLite schemas and sync protocol 2 are unchanged.
  - 45 actions, 103 settings and 15 widgets are not yet part of a registered feature; they are protected by ID until their stage adopts them. Mutation testing shows that the listed faults are caught, not every fault ([limitations](docs/development-program/BEHAVIOR_PRESERVATION.md#limitations)).
  - Performance, measured in headless Chrome on the development PC: no start-up difference from 5.1.10 or 5.1.9 in any layout; JavaScript +2,779 B. Computer still starts a few milliseconds later than 5.1.7, a gap earlier releases already had. Physical devices were not measured ([performance record](docs/development-program/PERFORMANCE_BASELINE.md#prompt-241a3-comparison-with-5110-519-and-517-5111)).
  - An alarm still rings until it is dismissed or snoozed. A configurable maximum ringing time with missed-alarm handling is planned for Prompt 2.4.1A8 (5.1.16).
  - Physical-device testing remains pending.

---

## [5.1.10] — December 8, 2026 — Feature architecture, daylight-saving alarms and a time-independent interaction audit (Prompt 2.4.1A2)

Prompt 2.4.1A2 gives every feature a permanent identity and a plan for each layout, makes alarms ring correctly on the day the clocks change, and makes the automated interaction audit independent of the time of day.

- **Alarms:**
  - An alarm set inside the hour that a spring daylight-saving change skips (for example 02:30 on the night the clocks go from 01:59 to 03:00) now rings once, at the moment the clock jumps to. Before, the in-app check never matched that day; the native schedule was already right.
  - An alarm inside the hour repeated by the autumn change rings once per date.
  - A skipped occurrence on a change date stays skipped.
- **Feature architecture (for developers; nothing changes in the app):**
  - A build-time feature registry gives each feature a stable ID, an owner, an honest status, its dependencies and a plan for all seven layouts. Minimalist and Custom stay reserved.
  - It references the existing action, setting, widget and layout registries by ID and copies nothing. The app does not load it.
  - `npm run features` validates the registry and refuses duplicate IDs, missing handlers, invalid placements, inconsistent setting bindings, dependency cycles and a new feature without a plan for every layout. It reports which features, layouts, tests and documents a change affects, generates the feature registry and settings reference documents, and scaffolds new features as visibly incomplete placeholders. CI fails when the generated documents are stale.
- **Interaction audit:**
  - After every workflow, the audit removes the sample records it created, including a running 25-minute sample timer, and checks that they are gone.
  - It can start the pages' clock at a chosen moment (`--clock`).
  - It makes an alarm ring on purpose in each of the five layouts and checks that Back keeps the ringing dialog open and Dismiss closes it.
- **Release checks:** the capability gate accepts the records of an already published release, but only when they match the manifest regenerated from that release's own tag. Every historical baseline stays protected.
- **Platform notes & limits:**
  - No database, sync or storage change. IndexedDB `dayplana-v2` v30, the SQLite schemas and sync protocol 2 are unchanged.
  - 14 features are registered so far; later batches register the rest.
  - The audit's controlled clock moves `Date` only; a complete virtual clock is a recorded future dependency.
  - Performance, measured in headless Chrome on the development PC: no start-up difference from 5.1.9 in any layout. Computer and Advanced start about 7–17 ms later than 5.1.7, a gap 5.1.9 already had. Physical devices were not measured ([performance record](docs/development-program/PERFORMANCE_BASELINE.md#prompt-241a2-comparison-with-519-and-517-5110)).
  - An alarm still rings until it is dismissed or snoozed. A configurable maximum ringing time with missed-alarm handling is planned for Prompt 2.4.1A8 (5.1.16).
  - Physical-device testing remains pending.

---

## [5.1.9] — December 7, 2026 — AI Verified and Personally Verified in Software Updates (maintenance 2.4.1A1-M1)

Owner amendment GOV-2026-12-07 replaced the mandatory independent approval added in 5.1.8. A release now reaches the update channel automatically once every mandatory automated gate passes. Software Updates calls that channel **AI Verified**. The owner's own testing can be recorded in the app as **Personally Verified**, which is optional and never blocks anything.

- **AI Verified:**
  - The update channel is named AI Verified everywhere in the app. Its address and signed manifest are unchanged, so every earlier version keeps finding updates. 5.1.8 reached it at sequence 15 without a human approval.
  - For a release that carries one, Software Updates shows its verification report from the signed manifest. The report is grouped by how each part was tested: automated, CI, simulated, emulator, packaged build and physical device.
  - Physical-device testing shows as pending until the owner tests. A report that claims more than the release records is not shown.
  - What was added, improved and fixed, and the known issues, show separately. So do an evidence summary, the size, the Android build, the source commit and the SHA-256 of the offered file.
- **Personally Verified (optional):**
  - Mark as Personally Verified, in Software Updates and in Release history, records that you tested a release yourself on this device: version, build, platform, the file's SHA-256 where known, the time and optional private notes.
  - Only your own press of the button creates or revokes a record; a script cannot. A revoked record stays in the list.
  - A record applies only to the device and platform where you made it; Android never counts as Windows. It never blocks a check, download or installation, and it works offline.
  - Records stay on this device. They are never uploaded, synchronized, backed up, included in diagnostics or put in a release.
- **Release history:** every release with whether it reached the AI Verified channel and at which sequence, whether it ran on this device, and its Personally Verified status. Releases that never reached the channel show when you ask for them. Guidance on going back to an earlier version safely, with Create Full ZIP Backup.
- **Update preferences:**
  - On Windows, install verified downloads automatically the next time Planaday starts. It is off by default and runs at most once per version. It announces itself 30 seconds ahead so you can cancel it, and it waits while an alarm rings or is due within 15 minutes, while text is unsaved, while a timer, stopwatch or music runs, while Planaday is synchronizing, downloading music or applying a backup restore, and for releases that upgrade stored data. Android always asks you to confirm an installation.
  - Notify me when a download is ready; prefer my own verification (nothing downloads or installs automatically); show the verification report before installing; show releases that never reached the channel (advanced).
  - Report a Problem opens a new GitHub issue with only the version, build, platform and channel filled in.
- **Platform notes & limits:**
  - The device-local update database (`planaday-software-updates`) moves to version 2 with a table for Personally Verified records. Preferences, the update state and the update history are kept. 5.1.8 still opens the upgraded database.
  - Personally Verified records do not sync between devices. A synced record type would reach 5.1.8 and older clients, which do not know it.
  - On the same sample data, two interleaved benchmark runs measured no start-up difference from 5.1.8 on Phone, Advanced or Computer. Typing, scrolling, navigation, Settings and memory are unchanged within run-to-run variation. Software Updates now settles as quickly as 5.1.8's page after a fix the benchmark found. The start-up files are 39 kB (1 %) larger.
  - Physical-device testing remains pending.

---

## [5.1.8] — December 7, 2026 — Pinned headers, keyboard-aware suggestions, exact Undo, alarm pins, the Time Suite bar and release protection (Prompt 2.4.1A1)

- **Pinned headers and scrolling:**
  - Pinned module headers stay above scrolled content in every layout. Page decorations and a strip of scrolled content no longer show over or above them.
  - On a phone, Today's pinned header shrinks to its section tabs while you scroll (about 54 px instead of 158 px). All-in-One pins its section chips, with each module's own toolbar below them.
  - The Notes list on a phone scrolls with the page, and Calendar and Alarms no longer end with a large empty space.
  - With the bottom music player, the app's frame no longer scrolls away.
- **Typing and suggestions:**
  - Suggestion lists (calendar categories and 18 other lists) open above or below the field, wherever the on-screen keyboard leaves room, instead of covering the field and the keyboard. Typing never creates a preset.
  - A field in the page that the keyboard would cover scrolls into view, such as Finance's expense amount.
  - In Learning, adding a review card with one side empty now says which side is missing instead of doing nothing.
- **Notifications and Undo:**
  - Repeated actions merge into one notification ("5 tasks completed") instead of stacking. On a phone, at most one routine notification and one alert show at a time.
  - Undo in a notification reverts exactly that notification's changes at once. It refuses when a newer change, a sync change or an access change touched the same records.
  - Completing a task says "Task completed". Notifications no longer cover the floating button, the keyboard or sheet actions.
  - Undoing a newly added chore also removes the room it created.
- **Alarm pins and the Time Suite bar:**
  - Each alarm has two separate switches, Pin to notifications and Pin to app top bar, in the alarm editor, the alarm menu and the Time Suite bar.
  - On Android, a pinned alarm shows a silent notification with its next ring, a countdown within 24 hours, its repeat pattern, and View alarm, Skip this one and Unpin. It stays through restarts, reboots and updates.
  - The Time Suite bar appears only when it has something to show: a ringing alarm, a running timer or stopwatch, a pinned alarm, or the next alarm (on by default, and it can be turned off). What it shows and how is set per device.
  - The Alarms screen has a Pinned view.
- **Release protection:**
  - Each release includes a capability manifest. Publishing stops if a module, view, action, setting, widget or Android permission disappeared since an earlier release without a recorded retirement.
  - Promotion to the Verified update channel needs approval from someone other than the developer.
- **Platform notes & limits:**
  - No database change. Alarm pins and Time Suite bar settings stay on the device and are not synced or backed up.
  - Start-up on the same sample data is about 4 ms slower than 5.1.7 on Phone and about 7 ms slower on Computer (5–8 %). Typing, scrolling, Settings and memory are unchanged.
  - Physical-device testing remains pending.

---

## [5.1.7] — December 6, 2026 — Settings placements, recovery path, design system and redesign acceptance foundation (Prompt 2.4.1)

This release lays the foundation for the five-layout redesign that begins in 5.1.8. Existing module screens look and work as in 5.1.6; no module is claimed as redesigned.

- **Module settings where you choose them:**
  - Every settings exposure you can pick now works as described for every module: inline card, header row, sticky toolbar, overflow menu, dropdown, sheet, Settings tab, start-side sidebar, collapsible end-side panel and secondary page. In 5.1.6 every choice other than inline opened the same sheet.
  - Individual settings can have their own container and order. Side columns fall back to a stated container in Phone and in narrow module areas without changing your stored choice.
  - Module content stays open behind tabs and pages, and Back closes menus, dropdowns, pages and the Settings tab first.
- **Settings Center:**
  - Every stored preference is either a registered setting or recorded with its reason, and eleven more individual settings are searchable (app title, Today weather and open-book spread, and eight calendar grid and display settings). Stored values are unchanged.
  - Search results name the module, category, description and where the setting applies.
  - The Settings Center always shows recovery and essentials links: module settings, safe layout reset, account, backups, export, diagnostics and Software Updates. They cannot be hidden.
  - **Ctrl+,** (Cmd+, on a Mac) opens Settings from every layout.
- **Design system and redesign acceptance:**
  - Each layout (Simple, Advanced, Phone, Game Menu, Computer) has a recorded design contract and its own touch-target, spacing and focus tokens.
  - Six shared arrangements (list and detail, agenda, dashboard, full-screen editor, canvas and hierarchy) are ready for the coming redesigns. Each arranges a module's own content differently per layout and protects unsaved drafts.
  - The Layout Explorer shows each module's honest redesign status per layout, separate from whether the layout exists. 0 of 310 module and layout combinations are counted as redesigned yet.
- **Platform notes & limits:** Module redesigns follow in 5.1.8 onward (Prompts 2.4.2–2.4.9). Minimalist and Custom layouts remain planned. Physical-device testing remains pending.

---

## [5.1.6] — December 6, 2026 — Rolling 12-hour upcoming alarms, per-occurrence Skip this one, stale notification cleanup & Chores recurrence/snooze (Prompt 2.4-F1)

- **Rolling upcoming alarms overview & dedicated management view:**
  - Configurable 1–48 hour rolling window (defaulting to **12 hours**), chronologically listing enabled one-time, repeating, identical-time, after-midnight, and snoozed occurrences while excluding deleted, disabled, archived, completed, dismissed, invalid, duplicate, and skipped entries.
  - Silent grouped Android notifications (summary + up to 20 independently actionable child notifications on `planaday_status`, separated from `ACTIVE_ALERT_GROUP`, respecting lock-screen privacy and never playing alarm sound) deep-linking directly to the in-app **Upcoming Alarms** view.
  - Independent optional pre-alarm advance reminder (`alarmAdvanceReminderEnabled` / `alarmAdvanceReminderMin`, default 15 min) separated from the rolling overview.
- **Individual occurrence `Skip this one` & Undo skip:**
  - Every upcoming occurrence inside the window is independently skippable (not only the nearest) via native Android notification actions (including while the app is closed) and in-app buttons.
  - Repeating alarms remain enabled with their next occurrence armed automatically; skipped one-time alarms display `Skipped (one-time)`. Undo skip restores future occurrences and refuses expired ones.
  - Durable Format 3 native Android alarm ledger (`PlanadayAlarmLedger.java`, backward-compatible with Format 1 & Format 2) persists `skippedLocals` and `pendingSkips` across process death, reboot, and timezone shifts; deterministic LWW-per-key sync merge prevents late sync from resurrecting skipped occurrences.
- **Stale upcoming alarm notification fix:**
  - Replaced foreground-only JS 30-second polling (`LocalNotifications` slot `910004`, which froze at static `"Rings in 15m"` text when the app was closed) with event-driven native `PlanadayUpcomingAlarmNotifier` reconciliation that immediately cancels legacy slot `910004`, pre-alarm reminders, and obsolete child notifications on fire, dismiss, snooze, skip, edit, disable, delete, and reboot.
- **Chores multi-unit calendar recurrence & snooze customization:**
  - Supports `days`, `weeks`, `months`, and `years` with true UTC calendar arithmetic (no 30-day month or 365-day year approximations), month-end clamping (`Jan 31 + 1m → Feb 28/29`, `Mar 31 + 1m → Apr 30`), leap years (`Feb 29 + 1y → Feb 28`, `+ 4y → Feb 29`), Dec→Jan rollover, DST safety, and fixed anchor-day preservation (`Jan 31 → Feb 28 → Mar 31`).
  - Existing day-based chores remain in `days` without silent conversion (`30 days` stays `30 days`; `365 days` stays `365 days`).
  - Centralized global default snooze (preserving `2 days`), independent per-chore snooze overrides (`Follow global default` vs custom value + unit), dynamic quick-snooze labels (`Snooze 1 day`, `Snooze 2 weeks`, `Snooze 1 month`), one-time custom snooze with optional save-as-default, and `Snooze until…` exact future date picker. Idempotent `requestId` prevents duplicate-action cumulative delays; snoozing never alters permanent recurrence.
  - Room Health computes true calendar cycle lengths across full datasets independent of pagination; mixed-version sync preserves 5.1.6+ unit and snooze fields when merging older client edits.
- **Centralized settings, shared controls & schedule reconciliation:**
  - New Chores and Time Suite defaults live in the single Settings Center (`settingsRegistry.ts` & `actionRegistry.ts`) using shared `Fields.tsx` controls (`0` raw number inputs).
  - Reconciled the revised 23-assignment Consolidated Prompt 02 schedule (`2.4-F1` at `5.1.6` ahead of `2.4.1` at `5.1.7` through `2.8` at `5.2.0`).
- **Platform notes & limits:**
  - Native per-occurrence `Skip this one` OS notification action buttons are supported on Android; on Windows and web browsers, manage and skip occurrences from the in-app Upcoming Alarms view. Physical-device testing remains pending.

---

## [5.1.5] — December 6, 2026 — Layouts per module, Game Menu and Computer, Settings Center, Layout Explorer & redesigned Phone screens (Prompt 2.4)

- **Game Menu and Computer layouts:**
  - Game Menu is a hub of large category and module tiles with live summaries, favorites and quick actions. It works with arrow keys, touch, mouse or a standard game controller, and text fields keep their own keys.
  - Computer is a desktop workspace with a resizable sidebar, one tab per module, an inspector with widgets, a status bar, context menus and keyboard resizing.
  - Both keep a recovery route to Settings, backups, updates and layout selection.
  - Minimalist and Custom are listed as planned and cannot be selected.
- **Layouts per module:**
  - Choose an app-wide layout and give any module its own.
  - Modules follow the app-wide layout until changed, and the source of each module's layout is shown. Changing the app-wide layout never overwrites a module's own layout unless you choose to reset them, with the count shown first.
  - Named layout profiles can be created, applied, duplicated, exported and imported, with the previous layout restorable. Layout choices stay on the device unless exported.
- **Purpose-designed Phone screens** for Today, Tasks, Chores, Goals, Habits & Routines and Shopping:
  - Each has its own status line, the lists people need first and one-tap completion.
  - Each item opens a focused sheet, and less-used tools sit in one module menu.
  - The desktop screens are unchanged, and nothing was removed.
  - The other modules keep their 5.1.4 Phone layout until their redesign. [UI/UX redesign ledger](docs/development-program/UI_REDESIGN_LEDGER.md)
- **Settings Center:**
  - 23 categories, a settings page for every module, and search across settings, modules and layout options with deep links.
  - The module settings drawers of Today, Calendar, Task Calendar, the Time Suite, Diary and Quick Glance moved there.
  - Each setting has one stored value, whether it is changed in the Settings Center or in its module.
- **Module customization:**
  - Show, hide, move and reorder the sections and buttons of the redesigned Phone screens, and pick a preset (Clean to Power User).
  - Choose how a module reaches its settings: a shortcut, a sheet, inline, or hidden.
  - Optionally add a Layout entry to a module's menu.
  - Essential actions can be moved but never hidden.
- **Layout Explorer:**
  - Compare layouts for the whole app or one module across 16 aspects, filter, and show differences only.
  - Ask questions offline.
  - Watch live previews on sample data in a sealed frame: no access to your data, the network, notifications or sync.
  - Try a layout with Keep, Exit or Restore previous.
- **Registries:** actions, widgets, settings and customizable screen parts have stable IDs. Shortcuts, Game Menu tiles and the Computer toolbar run actions through the owning module, with its own validation, confirmation and permissions, and never on load or in a preview. [Registry inventory](docs/development-program/REGISTRY_INVENTORY.md)
- **All-in-One:**
  - The section shortcuts keep readable labels.
  - Expanded sections show each module's primary action in place instead of stacking floating buttons.
- **Compatibility:**
  - Layout choices are stored on this device beside existing preferences. No database schema or sync protocol change.
  - Data, sign-ins, settings, alarms, offline music, pending sync operations, the Android package (`com.dayplana.planner`), the permanent signing certificate and the Windows storage origin (`http://127.0.0.1:41932`) carry over from 5.1.4.
  - Owner physical-device testing follows publication and is pending.

## [5.1.4] — December 6, 2026 — Recovery-draft privacy, Android IME Next/Done, active-edit hardening & accessibility (Prompt 2.3)

- **Recovery-draft privacy on shared-record revocation:** Added unified draft-key parsing and revocation purging (`src/core/draftKeys.ts`) covering canonical `${recordId}:${field}` keys, all 10 legacy label-prefixed keys (`book-chap`, `gdd`, `project-title`, `project-desc`, `lab_res`, `lab_email`, `lab_mt`, `space-notes`, `thought`, `slide-notes`), and all 6 scope-prefixed keys (`digipg`, `digibook`, `diary`, `today`, `priorities`, `reflection`, including colon-containing period keys and orphaned canonical IDs). Locally owned non-shared records, `settings:*`, `none:*`, and prefix-colliding IDs (`rec-10` vs `rec-1`) are strictly protected. Live `useBufferedText` editors subscribe to revocation broadcasts so blur, typing, switching, or unmounting can never resurrect a revoked draft.
- **Android IME `Next`/`Done` and Enter handling:** Shared `TextInput`, `NumericInput` (and all numeric variants), and `Combobox`/`CreatableCombobox` compute context-aware `enterKeyHint` (`next` before remaining editable fields in multi-field forms, `done` on the last field). In Phone Mode / touch contexts, `Next` advances focus to the next editable field and `Done` commits and dismisses the keyboard instead of accidentally submitting the whole multi-field form; explicit Save buttons submit. Invalid numeric values always prevent Enter submission on both desktop and mobile. Single-field quick-add forms and desktop hardware-keyboard Enter submission on valid forms are preserved.
- **Native Back and gesture polish:** `backNavigation.ts` now tracks both `data-keyboard-open` and `data-keyboard-inset` (keeping Android `OnBackPressedCallback` synchronized across Phone and Tablet modes), and `NowPlayingOverlay` ignores horizontal artwork swipe starts within 28 px of screen edges so Android system Back edge swipes never skip tracks.
- **Input performance, active-edit protection and search safety (`S25.07`, `S29.08`):** Cleared stale validation errors on `NumericInput` when a valid external update arrives while unfocused, aborted in-flight Music search requests when the query clears or changes, and added automated stress tests covering rapid 50-character typing, 12,000+ character edits, 120-chore live Dexie remote updates (`local 25` survives `remote 7`), and offline draft recovery.
- **Notifications (`NOTIFY-02`) and accessibility:** Hardened `ModalDialog` with explicit `Tab`/`Shift+Tab` focus trapping, initial focus entry, and focus restoration to the opening control; extended global `prefers-reduced-motion` to disable smooth scrolling and widened `:focus-visible` coverage; redacted sensitive alarm/medication titles under lock-screen privacy mode; and scoped chronometer notification `open` taps to existing visible workspace/profile records.
- **Compatibility:** Data, sign-ins, settings, alarms, offline music, pending sync operations, Android package (`com.dayplana.planner`), permanent signing certificate, and Windows storage origin (`http://127.0.0.1:41932`) carry over from 5.1.3. No database schema or sync protocol change. Owner physical-device testing follows publication and is pending.

## [5.1.3] — December 5, 2026 — Phone Mode for every module & shared input controls everywhere (Prompt 2.2)

- **Phone Mode across all 62 views:** Every routed view now has a dedicated Phone presentation (list, dashboard, editor, reader, tool, board, calendar, clock, music or settings pattern) built from shared pieces in `PhoneLayout.tsx`: `ModuleStage`, `PhoneFab` (the module's primary action replaces the shell Quick Capture button), `PhoneFormSheet`, `PhoneDisclosure` (filters, analytics and display settings one tap away, nothing removed), `ProtectedDialog` and `DialogActions` (sticky Cancel and Save). List-and-detail modules (Notes, Thought Inbox, Projects, Recipes) open the item as its own screen with Back. Stable `#view/<id>` deep links open only real views.
- **Unsaved changes are protected:** Edit dialogs and sheets in every presentation keep their draft until saved or the discard is confirmed, on Cancel, close, Escape, swipe and Android Back. A notification toast no longer swallows the first Back after a save.
- **Sheets stay above the on-screen keyboard:** On Android 15 and later the app is drawn edge to edge, so the keyboard covered bottom sheets and dialogs, hiding the field being typed in and Save. Dialogs now stay in the visible area while the keyboard is open (`src/core/keyboardInsets.ts`). A validation message that appears while its field has focus scrolls into view instead of staying behind the sheet's Cancel and Save, and a held Save now looks disabled.
- **Shared numeric fields everywhere:** Every remaining raw number field (about 155) moved to `IntegerInput`, `DecimalInput` or `CurrencyInput` with business-rule limits. Invalid, partial or out-of-range drafts are refused with a message and hold Save instead of being clamped, coerced to 0 or snapped back to a default. Clearing an optional field stores "none", money keeps two decimals, pasted grouped numbers (`1,234.56`, `1.234,56`, `1 234,5`) are read correctly, an ambiguous `1,234` is refused, and values beyond 2^53 are refused.
- **No more writes on every keystroke:** Persisted free text (Code Studio, spreadsheet cells and formula bar, scanner text, presentation, game, book, project, Kanban, photo, whiteboard, diary, custom tab and settings fields) is buffered and saved on pause, blur, Enter or record switch. Spreadsheet cells commit on Enter and cancel on Escape. Settings and connection timeouts are saved once when the field is left.
- **Accessibility and responsive layout:** 57 icon-only buttons gained accessible names, icon buttons keep at least 32 px on a phone, the desktop top bar wraps instead of overflowing between 861 and about 1300 px, and file pickers fit their row at large system font sizes. All views were checked from 320 to 3840 px, in landscape and at 150 % and 200 % text.
- **Guards:** Repository tests now fail on any raw number field, keystroke coercion, keystroke write, unnamed icon-only button or view without a Phone presentation. The 2.1 migration allowlist is empty.
- **Compatibility:** Data, sign-ins, settings, alarms, offline music, pending sync operations, Android package (`com.dayplana.planner`), permanent signing certificate and Windows storage origin (`http://127.0.0.1:41932`) carry over from 5.1.2. No database schema or sync protocol change. Owner physical-device testing follows publication and is pending.

## [5.1.2] — December 5, 2026 — Music reliability, Phone Mode, native Back, Alarms, notifications & shared inputs (Prompt 2.1)

- **Music reliability & interfaces:** Fixed offline No-Repeat Shuffle and Continuous Shuffle cycles across complete selections (including two 32-track Media3 cycles), kept offline-only queues strictly offline, closed untagged-track artwork sharing paths, added 20 customizable track information fields, per-device/per-mode mini-player layouts (`Compact`, `Standard`, `Expanded`, `Collapsed`), direct Now Playing tabs, virtualized Queue (tested at 20,000 songs) with drag/keyboard reorder, full-label `ActionSheet` overflow, and separate download health counts with confirmations.
- **Measured shell insets, Phone Mode & Android Back:** Replaced hard-coded bottom offsets with live `ResizeObserver`-measured `--dp-shell-nav-height`, `--dp-shell-player-height` and `--dp-shell-bottom-inset`. Delivered Phone Mode per device with full Advanced capability, shared mobile components (`ActionSheet`, `ConfirmSheet`, `SegmentedTabs`, `ListRow`, `ToggleSwitch`, `StateMessage`, `EditorActionBar`), and unified Android predictive Back (`PlanadayNavigationPlugin.java`, `src/core/backNavigation.ts`, Alt+Left and mouse back).
- **Alarms, Clock & Notifications:** Redesigned Clock & Time Suite with `Alarms / Clock / Timers / Stopwatch / Focus` `SegmentedTabs` (no fabricated Bedtime tab), Google-Clock-style alarm cards with separate switches and More `ActionSheet`, tap-to-edit `AlarmEditorSheet` (local draft, recurrence and future-date validation, dirty Back/swipe protection, concurrent sync warning, external-deletion no-resurrection guard), collapsible Delivery/Relay card, complete 14-producer notification audit, and shared per-category detail/privacy/action settings with Android System Notification Settings link.
- **Shared inputs, canonical Chores rooms, Calendar shell & Nested Settings:** Delivered 15 shared input controls (`Fields.tsx`), documented root causes (`INPUT_FIELD_LEDGER.md`), permanent guidance (`INPUT_CONTROLS.md`), static regression guard, canonical `room` records (`choreRooms.ts`) with single full-width `CreatableCombobox` and Room Health rename, Phone Mode Calendar shell (compact `SegmentedTabs`, inset-safe FAB, focused event sheet), and Nested Settings with categories, search, Back navigation, and `#settings/<category>` deep links while keeping Windows desktop layouts intact.
- **Compatibility:** Data, sign-ins, settings, alarms, offline music, pending sync operations, Android package (`com.dayplana.planner`), permanent signing certificate, and Windows storage origin (`http://127.0.0.1:41932`) carry over from 5.1.1. Owner physical-device testing follows publication and is pending.

## [5.1.1] — December 5, 2026 — Corrective hardening (Prompt 2.0)

- Restored alarm changes that had not been sent yet are held for your decision in Settings → 3-Mode Sync & Storage: restore as it was, restore switched off, keep held or discard. Nothing is switched on, rung or sent before you choose, and an approved change is never applied over a newer, deleted or moved alarm.
- A damaged stored item no longer blanks the planner. It is kept apart without being deleted and listed for repair, and navigation, Settings, Software Updates, Storage Diagnostics, Backup and Export and the other views keep working. A view that fails shows a recovery notice instead. Chores, recipes, meal plans, food logs, thoughts and the Physical Planner also cope with items missing details, and a repaired item shows in every view.
- A single queued change the server would refuse no longer stops everything else from syncing. It is held and listed with a choice to send this device's copy instead or discard it; both keep a copy in History.
- Approved alarm recoveries are sent only to a 5.1.1 or later sync server. Data, sign-ins, settings, pending changes, the Android package and signer and the Windows storage origin carry over from 5.1.0. Owner physical-device testing follows publication and is pending.

## [5.1.0] — December 5, 2026 — Phase 01 milestone

- Completes Consolidated Prompt 01 (Phase 01 sub-prompts 1.1–1.14). The [Phase 01 changelog](docs/development-program/PHASE_01_CHANGELOG.md) summarizes every 5.0.x release by subsystem.
- The release notes list the integrated checks of the exact signed Android, Windows and server candidates.
- Data, sign-ins, settings, pending changes, the Android package and signer and the Windows storage origin carry over from 5.0.x.
- Owner physical-device and TrueNAS acceptance follow publication and are pending.

## [5.0.33] — December 4, 2026 — Windows version reporting and release verification

- The Windows desktop bridge reports the version of the running portable package.
- Docker release tags are published only after recorded packaged-client and applicable integration acceptance of the exact candidates.
- The release controller reserves milestone versions for completed consolidated prompts and checks numerical version ordering.

## [5.0.32] — December 4, 2026 — Portable pending changes and server disaster recovery

- Device backups include sync operations that have not reached the server, with their ids, order, account, workspace and attachment dependencies. After a restore they replay once, never bring back a deletion or overwrite newer data, and wait for approval before replay to a different server.
- Stopwatches, timers and alarm state are restored by wall-clock time. Expired timers complete silently, and native schedules are reconciled once.
- Backup verification rejects duplicate ZIP entries. Restores keep a journal, so an interrupted restore finishes on the next run and is never shown as a success.
- The server image makes combined backups of the SQLite database and every referenced attachment, with a verified manifest and atomic publication. It verifies them and restores them into new storage under a journal, and the server refuses to start after an unfinished restore. Owner-only endpoints and the in-image `dist-server/disasterRecoveryCli.js` are documented in `docs/deployment/DISASTER_RECOVERY.md`.
- The server always honours deletions from the same device, and an older copy from that device cannot overwrite newer server data.
- A recovery command run as a user without access to the storage stops with `PERMISSION_DENIED` and writes nothing. The Docker release gate runs the full disaster recovery scenario as the stack's service user and requires all of it.
- Release policy: every release that passes the engineering, security, packaged and integration gates is promoted to the Verified update channel. Owner physical-device testing follows publication and is listed as pending.

## [5.0.31] — December 4, 2026 — Smart Home navigation and connection recovery

- Smart Home is visible by default on new Advanced profiles. Existing profiles can show it in navigation from Smart Home, Settings Integrations, or the module directory. The Android bottom bar keeps its saved order and defaults.
- Test Home Assistant settings without applying them, keep saved credentials when disconnecting, and manage LAN, Tailscale, and HTTPS endpoints in Connection Manager.
- Home Assistant marks cached states after disconnect, resumes updates on reconnect, and shows supported controls and paged search results.

## [5.0.29] — December 4, 2026 — Android 17 target SDK, Local Network permission and Media3 latency recovery

- Supersedes unpublished candidate `5.0.28` (`0e20bc2`, whose CI APK verification still expected `targetSdkVersion:'36'`); updates native and promotion workflow checks to `targetSdkVersion:'37'`, `ACCESS_LOCAL_NETWORK`, and Build Tools `37.0.0`.
- Android targets API 37 (Android 17) alongside compile SDK 37 and declares `ACCESS_LOCAL_NETWORK` with runtime permission checks, rationale, denial and revocation handling, Android Settings recovery, offline continuity, and automatic remote Tailscale/HTTPS fallback in Connection Manager and Android Permissions settings.
- Media3 1.11.1 now uses an audio-only `RenderersFactory`, restores adaptive 4x `DefaultAudioTrackBufferSizeProvider` PCM buffering (363 ms on the API 37 test device instead of 500 ms), sets an Android 12+ 100 ms `AudioTrack` start threshold for non-offloaded linear PCM, restores audio-only `MediaCodecRenderer.isReadyForDecoding()` readiness, avoids redundant pause/audio-focus cycling on autoplay queue changes, and removes ineffective Media3 local-file sample preloading while retaining persistent HTTP stream-cache preloading.
- Native playback diagnostics report both `firstAudioMs` (callback arrival) and `playoutStartMs` (Media3 `playoutStartSystemTimeMs`) alongside `bufferMs` and `startThresholdMs`.
- Large-library shuffle (`src/core/musicShuffle.ts`) uses batched Web Crypto CSPRNG fills and an O(N) separation pass.
- Preserves package identity (`com.dayplana.planner`), storage origins (`http://localhost`, `http://127.0.0.1:41932`), offline music/artwork, accounts and Docker sync protocol compatibility.

## [5.0.27] — December 4, 2026 — Android 17 SDK and Windows 11 runtime

- Android compiles with API 37 and upgrades to Media3 1.11.1. The target stays at API 36 while the Android 17 local-network permission flow is validated.
- Media3 can prepare a short buffer for the next downloaded track. Network audio continues to use the persistent stream cache and its existing bandwidth and storage settings.
- Windows moves to Electron 45.6.1 with Chromium 156. Storage Diagnostics shows the installed runtime components.
- The companion server updates static-file delivery and pins its supported Node 24 LTS image. The application identities, storage origins and data formats are retained.

## [5.0.26] — December 3, 2026 — Player menus, cache controls and playback measurements

- The mini player adds Download and a keyboard-accessible More menu. Each action can be shown, hidden or placed in the menu, and actions that do not fit a narrow window move to the menu.
- Add to Playlist opens the shared playlist panel from search results, albums, playlists, the library and the queue. Multi-select album and artist additions keep the full playlist manager.
- Play shows Buffering immediately and Playing only after the platform reports audio.
- Playback Performance reports startup and transition medians and 95th percentiles on every platform. Android adds a stage breakdown, the AudioTrack output format, the mixer rate, bit-perfect USB availability and gapless transition counters.
- The temporary audio cache offers preset sizes from 256 MB to 25 GB, a custom size, or Unlimited with 1 GB kept free. It reports hit rate, transferred and reused data and storage use. Clearing the cache or unpinned artwork never removes offline downloads.
- The layout editor accepts touch and pen drag in the live preview, with move buttons as the keyboard alternative.
- Client-only changes. The existing Docker deployment and sync protocol remain compatible.

## [5.0.25] — December 3, 2026 — Playback performance and custom player layouts

- Android keeps its playback session ready for track changes and can preload original audio into an account-scoped temporary cache. Buffer policy, preload limits and cache retention have their own settings.
- Android plays original AIFF PCM directly. Windows and web can convert supported AIFF PCM to WAV locally at the original sample rate and sample depth. Lossy fallback requires the saved fallback option.
- Player Customization adds independent mini, phone, tablet, landscape and desktop layouts, with editable presets and optional Planaday sync.
- Both players can open Add to Playlist during playback. The panel supports Navidrome and Planaday playlists, cached membership, multiple selections and offline edits.
- Playback diagnostics report decoder, buffer, startup, transitions, seeks and cache measurements on supported platforms. Hardware mixer and DAC fidelity and device output latency require hardware measurement.

## [5.0.24] — December 3, 2026 — Music playback recovery and compact Now Playing

- Android loads a bounded playback window for a large library queue and prepares Media3 again when moving away from a failed item.
- Now Playing adapts the artwork to the available space and keeps the transport visible. Player settings include four layouts and controls for artwork, ratings, track labels, volume and time display.
- Details & Stats shows playback diagnostics, audio format and artwork data and retains cover editing. The visualizer uses real browser audio samples when available.
- Client-only changes. The existing Docker deployment and sync protocol remain compatible.

## [5.0.23] — December 3, 2026 — Phase 01 prerelease, software updates and the verified channel

- **Settings → Software Updates:** Shows the installed version and platform, the connected server, the newest verified release with its summary, limitations, data-upgrade and backup notes, and the last and next check. Check, download, install, cancel, retry, remind later, skip, manual download, preferences and per-device update history.
- **Signed release information:** One channel document on the `update-channel` branch describes Android, Windows and Docker for the verified release. It is signed with Ed25519 (DSSE) by a release key that an offline root key authorizes, expires after 30 days, and is refused when older, replayed, for another channel, or signed by a revoked key. See `docs/development-program/UPDATE_SYSTEM_ARCHITECTURE.md`.
- **Android:** Downloads into app storage, checks size, SHA-256, package `com.dayplana.planner`, version code and signing certificate, then opens the Android installer. Android always asks. Data, sign-in and storage origin are kept.
- **Windows:** The portable program downloads and checks the new program, replaces itself after closing, keeps `<program>.exe.previous`, and restores it if the new version does not confirm start-up (unless the release upgrades data). No administrator rights. Profile and storage origin are kept.
- **Docker and Dockge:** `ghcr.io/iceessence/planaday:verified` points at the newest verified image by digest. With the Planaday service's `pull_policy` removed once, Dockge's Update button moves the stack to it, verified in an isolated Dockge 1.5.0. Start and Restart do not pull, and locally built GPU services are left alone. See `docs/deployment/SOFTWARE_UPDATES.md`.
- **Release automation:** `promote-verified.yml` checks the published release, assets, checksums, APK identity, workflow runs and image digest before signing and promoting, refuses to move the channel backward, and refreshes the signature weekly.
- **Fixes:** Text being edited is saved before an update restarts Planaday.

## [5.0.22] — December 3, 2026 — Phase 01 prerelease, sound settings and role-weighted credit

- **Pure Audio and Custom Audio:** Pure Audio requests the original file and plays it at 1x without equalizer, ReplayGain, normalization, preamp, compressor, limiter or crossfade, while keeping gapless playback. Custom Audio keeps its settings and restores them without reloading the song. Planaday makes no bit-perfect claim.
- **Equalizer:** Ten bands from 31 Hz to 16 kHz with preamp, ten built-in presets and saved, renamed, updated and deleted custom presets. Clipping protection lowers the level by the largest boost, and changes are smoothed.
- **Loudness and dynamics:** ReplayGain uses track or album values with a documented fallback, or normalization to a chosen target, never both. An optional compressor and limiter follow the equalizer. The processing order is documented in `src/core/musicAudioProcessing.ts`.
- **Quality:** Streaming quality can be set for Wi-Fi, mobile data and Tailscale. An original the device cannot decode either plays a labelled 320 kbps transcode or stops with an explanation. A six-layer quality view separates measured, metadata and unavailable details.
- **Transitions:** The browser and Windows app preload the next song for shorter gaps and offer a crossfade of up to 12 seconds whose overlap is counted once. Android uses Media3 gapless playback and does not crossfade.
- **Role-Weighted Credit (2:1):** Main artists receive twice the share of featured artists. 5.0.20 reads the stored preference as equal credit.
- **Fixes:** Start, resume and failover positions survive a source change in the browser and Windows app, and the mini-player hides for the on-screen keyboard.

## [5.0.20] — December 3, 2026 — Phase 01 prerelease, playback and queue controls

- The mini-player reserves application space and offers compact, expanded, collapsed, and hidden modes. Optional controls include artwork, seek and elapsed time, favorites, exact song rating, shuffle, repeat, and the queue.
- Seek, volume, rating, and scrolling no longer share the artwork swipe-to-skip action. Artwork swipes are opt-in.
- Android resolves the selected track before queue and artwork hydration. Queue entries retain their own identity, including repeated copies of the same song.
- Added Android notification destinations and bounded playback diagnostics. The browser skips an unused next-track preload, and artist radio can begin with available recommendations.
- Existing downloads and music data retain their storage format. Audio source preference can favor downloads or streaming.

## [5.0.19] — December 3, 2026 — Phase 01 prerelease, connection manager review fixes

- **Server identity proof:** A signed-in device asks each Planaday server address to prove that it holds this device sign-in before the address receives the token. Once a server has proved itself, an address that cannot prove it is blocked. Servers from 5.0.18 and earlier keep the earlier server ID check.
- **Network changes:** Changing networks or returning to the app checks the server address again before sync, live updates, recipes, pantry, sharing or account checks use it.
- **Commands are not repeated:** Home Assistant commands and Navidrome playlist changes and scrobbles go to one address. If the response is lost, Planaday reports that the change may have been applied instead of sending it again.
- **Connections & Failover:** Testing an address no longer moves live traffic to it, a Planaday address that answers as a different server is quarantined, GPU tests never send the token to an unverified address, and Test All checks three addresses at a time.
- **Diagnostics:** Copy Redacted Diagnostics always returns the full report and removes credentials saved on this device. Connection history is kept per account and removed at sign-out.
- **Failover timing:** While a fallback works, an unreachable home address is retried with the short check timeout. Cancelled checks are not counted as failures. Music recovery keeps a seek made during recovery, leaves a newly chosen track playing, and does not count a damaged file against the server address.

## [5.0.18] — December 3, 2026 — Phase 01 prerelease, unified connection manager and automatic failover

- **Centralized Connection Manager:** Manage multiple endpoints (LAN IP, LAN hostname, Tailscale IP, MagicDNS, remote HTTPS, and reverse proxy) per logical service from **Settings → Connections & Failover** across Planaday Sync, Planaday Storage/Backup, Navidrome, Home Assistant, Ollama/Local AI, GPU OCR, Image Processing, Notifications/ntfy relay, Metadata & Fingerprinting, and custom services.
- **Automatic failover and safe failback:** Prefer fast local LAN at home, switch automatically to verified Tailscale or HTTPS routes when away, and return safely to preferred local endpoints when they recover using bounded probe timeouts, exponential retry backoff, cooldowns, and network-transition listeners.
- **Strict identity verification & quarantine:** Verify service identity before sending credentials, block redirects on authenticated probes, quarantine mismatched endpoints with clear alerts, and keep all tokens, passwords, API keys, and private notification URLs strictly out of plaintext settings and redacted diagnostics.
- **Media & integration continuity:** Streamed music playback recovers across route changes without duplicating listening sessions or interrupting offline playback; all endpoints of a Navidrome server resolve to one unified logical library; live sync SSE, Home Assistant WebSocket, Ollama AI, and GPU OCR all follow the active verified route.

## [5.0.17] — December 3, 2026 — Phase 01 prerelease, collaboration artist statistics

- Choose full-credit or equal-split artist statistics, lead-only credit, separate primary and featured roles, or the familiar combined credit.
- Artist attribution recalculates existing measured listening history and follows the selected filters. Overall listening time, track plays, and device totals stay the same.
- Review unresolved credits and correct individual tracks with undo and reset. Signed-in profiles synchronize their default and corrections through a compatible Planaday server.
- Structured performer credits carry through offline metadata, the Android playback journal, and listening-history backups.

## [5.0.16] — December 2, 2026 — Phase 01 prerelease, cross-device listening history and ratings

- **Listening history syncs across devices:** Every qualified listen is recorded once with the device that played it and uploads to your Planaday server. Statistics and Wrapped can show all your devices together or any combination of them, with a Listening by Device breakdown.
- **Ratings sync across devices:** Exact Planaday ratings in half steps up to 10 (for example 8.5/10) now follow you to your other signed-in devices with a full change history. When two devices change the same rating while offline, the most recent change wins and both changes stay in the history. An optional per-device rating mode lets a device keep its own rating while still showing the shared one.
- **Offline first:** Listens and ratings made without a connection are kept on the device and upload automatically later. Uploads are acknowledged and de-duplicated, so retries, interrupted uploads and server restarts never double-count a listen.
- **Same library, different addresses:** Devices that reach the same Navidrome library through different addresses can be linked, so history, ratings and manual covers are shared between them.
- **Existing history is kept:** Listens recorded before this version are kept and labelled as earlier history from this device or platform. Imported history stays marked as imported. Navidrome play counts are never turned into Planaday listening time. History recorded while signed out stays on the device until you choose to add it to your account.
- **Backup & Restore:** Backups now include listening history and ratings, and restoring the same backup twice never duplicates listens.
- **Production start-up check:** Every build is now opened in a real browser before release to confirm the app starts and every on-demand screen loads.
- **Offline cache handling:** Device-local artwork and audio are kept out of the shared offline web cache.
- **Server update required for music sync:** Listening history and rating sync need Planaday server 5.0.16 or later. With an older server everything stays on the device and nothing is lost.

## [5.0.15] — December 2, 2026 — Phase 01 prerelease, offline artwork and synchronized manual cover management

- **Durable offline artwork:** Downloaded songs now persist validated album and track artwork locally alongside offline audio so covers continue displaying offline, in airplane mode, or when the music server is unavailable.
- **Non-destructive offline cover repair:** Existing downloaded libraries can backfill missing covers from the configured music server or read-only embedded tags (ID3v2, FLAC, MP4/M4A, Ogg/Opus) without redownloading, moving, or modifying audio files.
- **Synchronized manual cover overrides:** Choose custom PNG, JPEG, or WebP cover art for an album or individual track with EXIF metadata stripping, dimension/pixel-bomb validation, album-vs-track precedence, reset-to-provider support, and automatic cross-device sync via immutable SHA-256 blobs.
- **Unified playback & native media artwork:** Mini-player, full Now Playing overlay, queue, library grids/lists, home widget, Windows MediaSession, and Android Media3 notifications/lock-screen controls share one precedence resolver with verified local bytes and live in-place updates.
- **Backup & Diagnostics:** Restore from backup adds a dedicated **Manual Music Covers** category while excluding regenerable provider artwork caches; Music Diagnostics and Offline Downloads add independent audio/cover status indicators and privacy-safe artwork diagnostics.
- **Preserved compatibility:** No `dayplana-v2` IndexedDB or server SQLite schema version bump; isolated offline music metadata extends additively (`planaday-offline-music-meta-v1` v5 → v6).

## [5.0.13] — December 2, 2026 — Phase 01 prerelease, device credential and backup protection

- Device sign-ins are saved to protected storage before settings are committed. Sync keeps the credential out of new live event URLs.
- Sync settings can replace one device’s sign-in while keeping its account, device identity and workspace permissions.
- Android uses no-backup storage for the encrypted vault. Restore keeps approved sync addresses and checks for changes before undo.

## [5.0.12] — December 2, 2026 — Phase 01 prerelease, safe restore and protected credentials

- **Restore from backup** now opens a preview first. It shows what the file contains, what is new, newer or older than this device, what failed validation and how much space is needed, and changes nothing until you choose.
- Choose categories (planner records, attachments, appearance, preferences, modules, workspaces, profiles, and opt-in notification, integration and server address settings) and a mode: merge, skip existing, or replace selected.
- A restore keeps this device's sign-in, server connection, device identity, sync position and native alarm schedule. Restored server addresses are used only after they prove they reach the same server. Restored alarms stay off until turned on.
- Each restore is checked after it is written, reports what changed without showing any secret, and can be undone from Backup & Export. A failed restore leaves your data as it was.
- Backups are checked for unsafe paths, oversized or compressed-bomb archives, unknown record types, damaged attachments and newer backup formats before anything is written.
- The sync sign-in and push topic move from the settings database into protected device storage (Android Keystore, Windows user encryption, or the browser's protected key). The move is verified before the old copy is removed, so nobody is signed out.
- If a restored or transferred device cannot read its saved sign-in, Planaday asks you to sign in again and keeps all planner data and settings.
- Android system backup and device transfer leave out the protected key storage and offline music files, and keep everything else eligible.
- Storage diagnostics show the previous app version, credential protection status, the bound server, alarm scheduling state and recovery options, with no credentials included.
- Server: attachments are served through a record only when that record is bound to them. Damaged stored attachment bytes are quarantined and repaired by a verified upload, and revoking one share keeps records still reachable through another share.

## [5.0.11] — December 2, 2026 — Phase 01 prerelease, server data integrity and access hardening

- Enforced immutable 64-character SHA-256 content-addressed attachment uploads with atomic concurrent write handling, per-account and workspace access isolation, and read-only preservation of existing legacy attachment identifiers.
- Added authoritative server-side workspace ownership records (`workspaces`) and per-user/workspace attachment grants (`blob_access`) with deterministic legacy migration, ensuring device workspace restrictions strictly narrow user permissions across sync and attachment routes.
- Separated read, edit, delete, and ownership capabilities on shared records so editors can update content without deleting, restoring, moving workspaces, or modifying ownership metadata.
- Hardened share creation and revocation to authorize callers before querying records, replace full-table scans with targeted indexed queries, and execute share updates, revocation tombstones, and sync sequence advancement transactionally.
- Derived authoritative sync and event-stream device identity from the authenticated server principal, enforced canonical backward-compatible sync payload validation, and closed transactional gaps across sync batches, share changes, pairing redemption, and family invitation redemption.
- Added synchronized deletion tombstones (`deletedCompletions`) and occurrence-level conflict detection (`occurrenceKey`) for offline chore merges so deleted completions no longer resurrect and concurrent completions of the same recurring occurrence no longer duplicate, while preserving linked-supply consistency and legitimate separate history.

## [5.0.10] — December 2, 2026 — Phase 01 prerelease, server reliability

- New servers require authentication by default. First-owner setup uses a one-time code from the authorized server console.
- Android, Windows, same-origin web clients, and explicitly allowed websites have defined access to the Docker API. Settings identifies the local client separately from the connected server.
- Health reports database and attachment readiness. The server drains sync connections and pending work during a bounded shutdown, and supports a strict existing-database check for established deployments.
- Background notifications carry Unicode and emoji through the ntfy JSON API. Owner diagnostics show delivery outcomes and bounded retries with redacted destinations.

## [5.0.9] — December 2, 2026 — Phase 01 candidate, Chores repair and Prompt 1.3 verification

- **Done on another date…** records a chore for today or any past day, before or after its due date, with an optional time, minutes, notes and linked supplies, and previews the resulting due date. Future dates and a second completion on the same date are refused with an explanation.
- **Change due date…** moves only this occurrence or the whole schedule, previews what follows, replaces an older snooze, and can skip an occurrence without recording it as done.
- **History** shows each completion's scheduled and actual dates, timing, minutes, notes and supplies used, plus skips and date changes. Dates can be corrected and entries deleted after confirmation.
- Recording an older completion no longer moves the schedule backwards. The newest completion sets the next due date, and older ones fill history without affecting the on-time rate.
- Today and Home record a chore ticked while viewing a past day on that day, and never record a future date.
- Linked supplies are deducted once and returned by undo or deletion. Chore automations run only for work done today. Chore reminders are cancelled when they no longer apply. Room Health excludes paused chores.
- Synchronizing a chore changed on two devices keeps one version of a corrected completion and follows the newest completion.
- Chore forms have visible labels, keep the name readable on narrow screens, use a normal room field with a separate picker, and let number fields be cleared and retyped on Android. Long chore lists render in pages.
- Prompt 1.3 verification: the Windows profile folder is pinned to its established location, and copied Storage Diagnostics omit server addresses and account names.
- No database migration. New chore fields are optional.

## [5.0.8] — December 2, 2026 — Phase 01 candidate, Windows storage identity and upgrade reliability

- Removed the Windows desktop random-port fallback (`server.listen(0)`) so Planaday Desktop strictly requires its established local storage origin (`http://127.0.0.1:41932`) and never opens a separate empty profile when port `41932` is busy.
- Added non-privileged conflicting-process inspection and a Retry / Quit recovery dialog when port `41932` is occupied, clearly reassuring users that existing data has not been deleted.
- Hardened desktop single-instance lock startup order (establishing the strict origin before tray/window creation and preserving files passed to a second launch during startup) and exposed read-only desktop storage identity over sandboxed IPC.
- Added a read-only **Storage Diagnostics** panel in **Settings → 3-Mode Sync & Storage** (also linked from **Backup & Export**) reporting expected vs. actual local storage origin, desktop profile directory (local-only and redacted in copied output), schema version, estimated local storage usage, record and pending outbox counts, local/server backup timestamps, storage health, Android package/signing identity, and active remote sync server while clearly distinguishing internal loopback/WebView origins from remote Docker sync servers.
- Hardened Android and Desktop in-place upgrade continuity by stamping build IDs into the built Service Worker (`dist/sw.js`), resolving the build manifest before old cache cleanup, bypassing `/offline-music/` and loopback probe routes in the Service Worker, and preventing legacy upgraded settings rows with existing data from re-opening first-run onboarding.
- Preserved all previous alarm reliability, timing, timer cancellation, volume gain, gradual ramp, full-screen delivery, and offline peaceful sound improvements from 5.0.4–5.0.7, with no breaking Dexie or SQLite schema changes.

## [5.0.7] — December 2, 2026 — Phase 01 candidate, alarm volume and sound library

- Wake-up alarms apply the individual 0–100% gain on the Android Alarm stream. The editor shows Android volume steps, offers presets and opens Android Sound settings.
- Gradual volume starts at zero and increases to the selected gain over the configured duration. Silent alarms keep their screen and controls, with vibration independently configurable.
- Preview the selected volume or the full ramp. Scheduled alarms take priority over previews.
- The offline library adds Morning Dew, First Light, Forest Awakening, Ocean Sunrise, Bamboo Garden, Celestial Drift, Gentle Rain and Mountain Morning.
- Alarm reliability diagnostics show applied gain, route, source and observed system volume steps.

## [5.0.6] — December 1, 2026 — Phase 01 candidate, timer and alarm screen corrections

- Countdown timers that are moved to Trash, deleted on another device, finished, paused or have timer notifications turned off no longer ring from Android's own schedule. A running timer restored from Trash is scheduled again.
- A finished timer plays one completion sound. When Android rings it, the open planner no longer adds its own chime; auto-repeat and automations still run.
- Auto-repeating timers keep their interval across completion processing delays and manual wall-clock changes while the planner is open.
- The full-screen alarm screen closes itself when its alarm has already stopped, switches in place to a newer alarm that starts while it is open, and stops holding the screen on after 10 minutes. The alarm keeps sounding until dismissed.
- The full-screen alarm screen and screen wake no longer go missing when several other Planaday notifications are showing. Android had been folding the sounding alert into the app's automatic notification group, which skips the full-screen launch.
- Notification diagnostics never show Granted while Android delivers nothing. They report the runtime permission separately, a muted reminder channel and notifications paused by Android, and send blocked notifications to App info.
- Delivery timing shows "not measured" instead of a number when a stage was not measured, adds the full-screen display delay, and says when nothing has rung yet. A full-screen delay is recorded only against the newest delivery.

## [5.0.5] — December 1, 2026 — Phase 01 candidate, exact alarm timing, full-screen delivery and Android permissions

- Added `USE_FULL_SCREEN_INTENT` and a dedicated native `PlanadayAlarmActivity` so authorized Android wake-up alarms wake the screen and display full-screen lock-screen Dismiss and Snooze controls directly without waiting for the WebView.
- Added bounded WakeLock handoff protection between `PlanadayAlarmReceiver` and `PlanadayAlarmAudioService` so Doze cannot stall audio startup, and switched gradual volume ramp to monotonic elapsed time.
- Added native timing instrumentation recording scheduled epoch, scheduling API (`setAlarmClock`, `setExactAndAllowWhileIdle`, `setAndAllowWhileIdle`), signed receiver latency, notification delay, full-screen delay, audio startup delay, power/Doze/Battery Saver/lock state, and sound source—surfaced in Settings → Notifications & Sound → Alarm reliability with sanitized diagnostics copy and OS `AlarmManager.getNextAlarmClock()` evidence.
- Surfaced degraded inexact scheduling warnings in Time Suite and Settings when exact-alarm access is unavailable; granting exact-alarm access automatically re-arms schedules via `setAlarmClock`.
- Cached imported custom alarm sounds locally on Android so scheduled background alarms play custom audio offline (with automatic synthesized fallback if unavailable).
- Routed Android countdown timers through `ELAPSED_REALTIME_WAKEUP` in the same durable ledger with monotonic in-session tracking and reboot reconstruction, preventing wall-clock shifts from altering countdown duration.
- Upgraded Android permission diagnostics (`S01.12`) with per-permission OS states (notifications, exact alarms, full-screen alarms, camera, approximate and precise foreground location), channel/volume/Battery Saver indicators, and direct Android Settings shortcuts without requesting background location or broad storage permissions.
- Fixed recurring alarm DST fall-back overlap deduplication and reduced foreground polling interval to 1 second when alarms are active; clarified Windows desktop and browser alarm limitations.

## [5.0.4] — December 1, 2026 — Phase 01 candidate, deleted alarms

- Deleted, switched-off and archived alarms no longer ring, including from Trash, while snoozed, after a restart or update, or with the app closed. Android checks a durable list before any sound.
- The Enable switch in the alarm list now saves. Before, it returned to on and the alarm kept ringing.
- Deleting an alarm while it rings stops its sound. Dismissing one alarm leaves another ringing alarm alone.
- Android registers the next day of a recurring alarm without opening the app, restores alarms after a phone restart, and follows time zone changes. Snooze works from the notification while the app is closed.
- Each occurrence has one Android scheduler. Registrations left by earlier versions are cleared when the app opens.
- Alarms restored from Trash or a backup stay off until turned on. A late or older edit cannot turn a cancelled alarm back on.
- Settings → Notifications lists which alarms may ring on this device, recent activity, and a check that repairs the schedule.
- After updating on Android, open Planaday once to confirm alarms set by an earlier version. A device that is offline can still ring until it receives the cancellation.

## [5.0.3] — November 30, 2026 — Server backup repair and device names

- Stage manual and scheduled SQLite backups locally before copying them to TrueNAS. Verify the SQLite snapshot and the copied checksum before reporting success.
- Exclude zero-byte backup attempts from the saved backup count. App-managed retention preserves recovery files created outside the app.
- Rename an installation from Authorized Devices. Existing and future sign-ins for the same account and installation share the saved name.

## [5.0.2] — November 30, 2026 — Phase 01 candidate

- Group repeated sign-ins for the same account and installation. Show the current sign-in, creation time, and last activity. Hide revoked sign-ins by default.
- Let owners remove individual old sign-ins with confirmation on a 5.0.2 server. Removal revokes the selected sign-in, protects the current session, and records an audit event.
- Grouping and hiding revoked entries also work with the previous 5.0.0 and 5.0.1 servers.
- Report the packaged server version in connection checks and server storage diagnostics.

## [5.0.1] — November 30, 2026 — Phase 01 candidate

- Keep saved Planaday addresses and sessions together when switching between verified addresses. Retain the legacy cache if startup account verification is unavailable.
- Find Home Assistant from Settings, navigation, or Global Search. View Android permission and signing diagnostics in Settings.
- Restore presentation and planner preferences independently of notes, attachments and pending changes. Ordinary exports redact legacy credentials.
- Establish the permanent Android sideload signing distribution. The earlier GitHub debug APK uses a different certificate and requires a separately verified migration. [Android update and recovery](docs/development-program/ANDROID_UPDATE_RECOVERY.md)

## [5.0.0] — November 28, 2026

### Master repair checkpoint

- Corrected the receipt parser so balance and payment summaries stay out of merchandise and receipt totals reconcile in integer cents.
- Added preview and save-time receipt discrepancy checks, recorded override reasons, and scoped receipt imports, returns and reversals to visible records.
- Fixed a Chromium crash after saving by invoking the accessibility announcement on the document.
- **Unified Planning Hub & 4-Period Spreads (`periodSpreads.ts`, `PeriodNavToolbar`, `FlowCalendarView`, `TodaySpread`, `PeriodPlannerView`):** Set Flow Calendar as the new-user startup hub (preserving `today` backfill for existing installs), unified Day/Week/Month/Year spreads on one canonical zero-duplication aggregation engine excluding outside-month padding cells, added 365/366 leap-year mosaics, progressive 25-item single-day note pagination, and per-date manual note ordering (`reorderDailyNotesForDate`).
- **Equal Module Polish & Universal Relationships (`RelatedRecordsPanel`, `RecordInspector`):** Added bidirectional related-records & quick-action panels and global Inspect drawers across Calendar, Daily Spread, Notes (Period Notes tab, manual sort, bulk Pin/Archive/Trash), Tasks (concurrent completion double-click guard), Chores (plain-English freshness explanations, duplication, opt-in supply deduction, same-day idempotent completion), Goals/Habits, Recipes, Receipts, Finance (finite `formatMoney` guards), Lab Samples, Digital Planner (dark-mode contrasting ink on light paper), and Projects.
- **Customizable Android Bottom Navigation & Modern Web Polish (`MobileNav`, `SettingsView`, `Sidebar`):** Added 2–5 customizable pinned bottom tabs (including Custom Tabs `custom:<id>`), custom short labels, live preview, drag/arrow reorder, `Synced` vs `This Device Only` scope (stored in Dexie `'device-prefs'` with zero `localStorage`), permanent locked `More` menu with pinned Settings, starred Favorites & Recently Used, draggable desktop sidebar width (`210–340px`), Modern Web Guidance accessibility & dialog compliance, and fixed mobile `Decor`/`Ink` overlap and sticky topbar z-index layering.
- **Reliability, Scale & CI/CD Hardening (`blobCache.ts`, `queries.ts`, `sync.ts`, `server/db.ts`, `.github/workflows/`):** Rewrote `BoundedBlobUrlCache` with ref-counted `acquire()/release()` leases and deferred stale revocation; added offline canonical singleton IDs, chore completion unioning, and SQLite `dedupe_key` conflict detection; replaced global `db.records.toArray()` fan-out with indexed `IDBIndex.getAll()` queries; upgraded Android CI for secret-backed permanently signed release APKs with monotonic `ANDROID_VERSION_CODE` and Docker CI for semver + OCI labels + immutable `@sha256:...` digest summaries.

### Added

- Undated tasks from Quick Capture land in the Tasks Inbox. Choose **Plan for today** while capturing, or select **Plan today** in the Inbox. Hard due dates stay independent of planned dates.
- The [deployment and update guide](docs/deployment/README.md) covers Dockge, Android signing, Windows packaging, backups, and device pairing.

- Tasks and Today share a calendar time picker. It offers openings that fit the requested duration and checks the workspace calendar again when the user confirms.
- Search now supports arrow-key navigation and opens matching tasks, calendar events and projects directly. Quick Capture can save and open a new task, event or note in one step.
- Today Spread has three Daily Notes modes: one journal, independent notes, or both. The setting is shared with Settings, and Today opens and edits the same records as Notes and the date-filtered archive.
- Notes can link to another planner day, move independent notes, and duplicate a saved note while retaining references to its attachments and its sharing scope.
- Projects supports searchable record linking and Notes backlinks. The backlink opens the exact project, and unlinking preserves both records.
- **Complete 5.0.0 Human-Audit UX & Feature Completion Pass:**
  - **App-Wide Styling, Top-Layer Toasts & Shell:** Defined missing CSS tokens & classes (`--dp-surface`, `--dp-paper-alt`, `--dp-radius`, `.dp-badge`, `.dp-chip`, `.dp-grid-4`, `.dp-presenter-split`, `.dp-pdf-spread`, `.dp-month-weekdays`, `.dp-mobile-tile-grid`), fixed mobile portrait cascade rules, upgraded `ToastStack` to progressive top-layer `popover="manual"` with `document.ariaNotify()` and pre-mounted live region fallback, scoped Trash strictly to active workspace & profile with bulk Restore/Empty actions, persisted Task stopwatches in IndexedDB `runningTimers`, and completed Command Palette & Mobile Navigation coverage for all 56 views + Custom Tabs.
  - **Core Planning, Mind & Time:** Full recurring event editing (color/category/recurrence/calendar layer) & scoped recurring deletes (`this`/`following`/`series`), live timezone-aware Flow Calendar now-line & exact month shifting, 366-day leap-year Pixels grid, mobile tap-friendly Excuse Rest/Travel Days + Goal/Habit/Routine editors, Chore `usage_counter` triggers & checklists, inline Markdown preview + safe `[[WikiLink]]` insertion in Notes, Diary date picker & audio playback, Thought Inbox 1-tap filing, Life Events editors, persistent Stopwatch/World Clock/Soundscape state, and real calendar/habit live templates in Physical Digital Planner.
  - **Kitchen, Finance, Life, Lab & Studios:** Full Edit modals for Pantry lots, Grocery items (with subtotal & check-all), Recipes, Bills (with 1-tap Paid), Envelopes (with month selector & split-category receipt apportionment), Expenses, and Medications; editable Trips/Parties/Vehicle service logs; persistent Daily Rituals & Custom Space checklists; valid `WorkbookPayload` generation for Document Scanner & PDF Studio table exports; removable pending PDF annotations/redactions & accurate revision page-count restore; Lab Calibration Pass/Fail/Out-of-Service logging with immutable revision history + Email Draft split-pane; Calculator unary `%` percentages, Redo/Backspace, discontinuity-aware 2D graphs, and Currency Swap; Spreadsheet chart fixes (negative values, single-slice pie, dark-mode contrast); Kanban card editor & column-delete migration; Whiteboard stale-closure fixes, edge labels, dark-mode minimap, & linked-record opening; Custom Tab 1-tap Habit/Alarm toggles; and Settings currency/timezone selectors & debounced sync policy sliders.

### Fixed

- Task search defers list filtering while you type. Attachment sync streams record discovery and uploads one payload at a time.
- New Notes open on the newly saved record and focus its title. Moving a task out of the Inbox returns focus to the selected filter.
- The offline installation caches the PDF rendering worker so the reader can open during a disconnected session.
- Local and GitHub Android builds share configuration that validates Local Notifications registration.

- Long task lists render one page at a time. Search opens the page containing the selected task, Board reordering uses the correct lane neighbor, and completed tasks have a Done lane.
- Search, Quick Capture and Command Palette put focus on their inputs when opened. Search indexes full record text on demand, while browsing recent records reads only the snippets on the visible page.
- Opening a journal preserves legacy diary text and serializes first creation in IndexedDB. Additional notes stay distinct from the journal, with no six-item display cap.
- Note body commits detect a newer saved body. The conflicting draft stays available for recovery in its workspace and profile. Note conversion carries forward the source sharing rules.
- GPU diagnostics distinguish driver inventory, available runtime, CPU enhancement and measured CUDA execution. The CPU/GPU benchmark now compares the same warmed matrix operation.

See the [refinement report](docs/audits/planaday-4.2-refinement/REFINEMENT_REPORT.md) for verified workflows and remaining scope.

## [4.2.0] — 2026-11-28 (Intelligent Receipt Scanning & Automated Inventory Reconciliation + 108-File Integration, Deep Performance Optimization & Security/GPU Hardening)
- **Intelligent Receipt Scanning, Grocery Reconciliation & Automated Inventory Management (`receiptMoney.ts`, `receiptParser.ts`, `productCatalog.ts`, `receiptReconciliation.ts`, `ReceiptsView.tsx`, `ReceiptLibraryAndAnalytics.tsx`):**
  - Added prominent **Scan Receipt** buttons across **Grocery Shopping**, **Pantry Inventory**, **Finance**, and **Universal File Hub**, plus **Receipts & Catalog** in Sidebar, Mobile Navigation, and Global Search (`InvertedSearchIndex`).
  - Built a 5-stage offline-first workflow (**Capture → Process & OCR → Review & Correct → Preview Changes → Confirm & Summary**) supporting camera capture, multi-photo long receipts, JPG/PNG/WebP/HEIC, digital & scanned PDF receipts (with pure-JS `pdf-lib` + `fflate` fallback in `pdfEngine.ts`), screenshots, clipboard paste, drag-and-drop, and existing Planaday files, reusing Sobel edge detection, 4-point homography perspective warp, bilateral noise reduction, shadow removal, and optional self-hosted RTX 5050 GPU preprocessing/OCR.
  - Built multi-retailer structured receipt parsing with privacy-safe payment card/CVV masking, integer-cent monetary arithmetic, repeated-line consolidation, weighted/multipack/discount/coupon/deposit/return/taxable parsing, confidence scoring, and transparent discrepancy detection (never silently alters printed totals).
  - Built an offline learned product abbreviation dictionary (`product_alias`), centralized non-destructive multi-retailer `product_catalog` linked by `canonicalIngredient`, automatic non-food household routing (`storage_item` instead of food pantry), and explicit expiration certainty tags (`manufacturer_exp`, `best_by`, `use_by`, `user_entered`, `estimated`, `unknown`) + packaging date photo OCR.
  - Built atomic `batchApplyChanges` confirmation with multi-signal duplicate prevention, Finished Shopping `shopping_session` reconciliation (preventing double inventory/expenses), partial/full Grocery List reconciliation, single Finance expense creation with exact split-category cent allocation (or linking to an existing expense), partial returns + refunds, and safe compensating reversal that respects newer consumption/edits.
  - Added Receipt Library (thumbnails, full-text OCR search, filters, CSV/JSON/Print export, audit history), Price Intelligence (SVG price-history charts, comparable unit prices `$/oz` & `$/L`, cross-store comparison, monthly/annual/category spend), explainable Shopping Recommendations, and upgraded Recipes ("What Can I Make?" with recently purchased highlights & strictly unit-converted cost estimates) and Weekly Meal Planner suggestions.
  - Isolated all receipt modules into a dedicated lazy `receiptStudio` Vite chunk (`165.9 KB` raw / `47.5 KB` gz, `0` circular chunks).
- **108-File Upgrade Package Integration (`PLANADAY_INTEGRATION_MANIFEST.md`):** Verified SHA-256 checksums for `108/108` candidate files from `Planaday_Final_Upgrade_Package.zip` (`90` applied byte-exact, `18` merged with post-integration compatibility fixes and/or deep performance optimizations, `0` skipped, `0` features removed). Resolved 5 integration regressions + 1 native dialog violation (`labStats.ts` exact `pearsonR = 1.0` precision, `sync.ts`/`weather.ts` cross-realm `AbortSignal` fallback, `HouseholdHealthView.tsx` `${pills} doses left` formatting, `SpreadsheetView.tsx` accessible `ModalDialog`, unified `4.2.0` changelog version) and passed all `219/219` validation runner assertions.
- **Deep Performance & Cold-Boot Optimization (`PLANADAY_PERFORMANCE_AUDIT.md`):**
  - Split `AppProvider` into isolated `ToastProvider` + `SyncStateProvider` + memoized `AppCoreProvider` with stable per-domain record slices and `React.memo` shell components (`TopBar`, `Sidebar`, `MiniBar`, `ToastStack`) — proven `0` extra renders on `useApp()` consumers during activity heartbeats & toasts.
  - Lazy-loaded `DecorCanvasOverlay` in `App.tsx` and tightened Vite function-based `manualChunks(id)` to isolate the exact 30-file cold-boot graph in `appCore` (`284.5 KB`), splitting `todaySpread`, `decor`, and `studioShared` with `0` circular chunks — cutting cold-boot eager JS to **`624.2 KB` raw / `187.8 KB` gz** (`−22.6%` raw vs. pre-integration `f3f57d3`, **`−52.9%` raw vs. `v4.1.0`**) and eliminating Rollup's `>500 kB` warning on `appCore`.
  - Added incremental dependency-graph recalculation (`IncrementalWorkbookEvaluator` in `spreadsheetEngine.ts` + `SpreadsheetView.tsx`) cutting 4,200-cell single-edit `p95` recalculation by **`−72.9%`** (`22.23 ms` → `6.02 ms`).
  - Optimized `InvertedSearchIndex` (zero off-page `SearchHit`/snippet allocations, lexicographical ISO timestamp sort, Map-backed zero-tombstone deletion release: `p95` `6.34 ms` → `0.57 ms` at 1k, `2.65 ms` → `0.79 ms` at 10k, `15.50 ms` at 100k).
  - Kept PDF.js document workers alive across page flips/zooms in `PdfStudioView.tsx`, fixed `extractPdfTextByPage` worker leak in `pdfEngine.ts`, and upgraded `public/sw.js` to defer cache eviction to `activate` and serve navigation Network-First with offline fallback.
- **Server, Sync, Desktop & GPU Security Hardening:**
  - Closed workspace-scoped token push/record-hijack bypasses in `server/index.ts` & `server/db.ts`, restricted `?token=` auth strictly to SSE `/api/sync/events`, made pairing-code redemption atomic in `server/auth.ts`, added per-IP auth brute-force rate limiting (`HTTP 429`), caught malformed `x-blob-name` decoding, and cleaned up SSE timers on server shutdown.
  - Closed IPv4-mapped IPv6 (`::ffff:7f00:1`), expanded loopback (`0:0:0:0:0:0:0:1`), NAT64, and RFC 6666 SSRF bypasses in `server/outboundPolicy.ts`, and enforced `path.resolve` static root containment in `desktop/main.cjs`.
  - Upgraded `gpu-service/Dockerfile` to `nvidia/cuda:12.8.1-runtime-ubuntu22.04` (Blackwell `sm_120` support), hardened `gpu-service/app.py` (constant-time `hmac.compare_digest` auth, 25 MiB / 40M-pixel image caps, thread-safe cached `PaddleOCR`, `asyncio.to_thread` non-blocking offload, bounded job pruning, real `torch` VRAM fraction cap), and hardened `server/gpuBridge.ts` scheme & `401/403` token-mismatch diagnostics.
- **Verification:** `npm.cmd run typecheck` PASS (`0` errors); `4` validation runners **`219/219` PASS**; `15/15` Vitest suites **`191/191` tests PASS**; `py -B -m py_compile gpu-service/app.py` PASS; `docker compose config` PASS; `npm.cmd run build` PASS (`29` files, `0` circular chunks, `0` Chrome 74 `?.`/`??` hits, `0` `localStorage`, `0` native dialogs, `0` `eval`).

### [4.2.0] Initial Baseline — 2026-11-27 (Performance Overhaul, Activity-Aware Offline-First Sync, Daily Notes Archive, Physical Note Scanner/OCR, Integrated PDF Studio & Optional RTX 5050 GPU Service)
- **§2 Comprehensive Performance Overhaul (`PLANADAY_PERFORMANCE_AUDIT.md`):** Lazy-loaded all 28+ non-initial views in `App.tsx` and `AllInOneView.tsx` and switched `vite.config.ts` to function-based `manualChunks(id)` isolating `appCore`, `vendor`, `pdfEngine`, `ocrEngine`, `pdfStudio`, `scannerStudio`, and all studio chunks — reducing cold-boot eager JS by **−39.1% raw / −34.0% gzip** (`1.32 MB` → `806.1 KB` raw / `249.8 KB` gz) with zero lazy chunks preloaded on boot. Added non-destructive Dexie v3 compound indexes + `searchIndex` table, incremental inverted trigram FTS engine (`InvertedSearchIndex`: **100,000 records searched in `2.01 ms` p50 / `14.32 ms` p95**, `0.19 ms` incremental upsert), bounded LRU ObjectURL cache (`blobCache.ts`), `VirtualList`, ~60× fewer idle notification scans in `AppContext.tsx`, and SQLite composite indexes + 16 MB page cache PRAGMAs.
- **§3 True Offline-First + Activity-Aware Intelligent Sync:** Upgraded `src/core/sync.ts` so all edits save locally first (`0.62 ms` p50 / `1.43 ms` p95 CRUD) while background sync detects active interaction and defers automatically until ~10s of inactivity (capped at `120s` max postponement), yields multi-blob transfers if the user resumes typing, and supports `smart`, `manual`, `scheduled`, `continuous`, `offline`, `wifiOnly`, `chargingOnly`, and `selectiveWorkspaceIds` policies via a live Settings Sync Dashboard.
- **§4 Unified Daily Notes Archive (Zero Duplication):** Created `src/core/dailyNotes.ts` and unified Today Spread's Daily Notes & Margin Scratchpad with the new **Notes → 📅 Daily Notes** tab referencing the exact same canonical `note` record, complete with month-calendar navigation, 6 daily categories, jump-to-daily-planner navigation, 1-click Task/Project/Diary/Permanent-Knowledge conversion, and automatic bidirectional backlinks.
- **§5 Physical Note Scanner & Handwriting OCR Studio:** Added `src/core/documentScanner.ts` and `src/modules/studio/DocumentScannerView.tsx` with camera capture, multi-page scan queues, automatic Sobel edge detection, 4-point projective homography warp, integral-image shadow reduction, crisp B&W mode, table-to-CSV extraction, hybrid offline `tesseract.js` Web Worker + optional RTX 5050 GPU OCR, `<70%` low-confidence word flags with mandatory manual review confirmation before saving to Laboratory records, and original scan preservation.
- **§6 Optional Self-Hosted NVIDIA RTX 5050 GPU Acceleration:** Added optional Dockerized FastAPI+CUDA microservice (`gpu-service/`), Dockge-ready `docker-compose.gpu.yml` overlay (`GPU_MEMORY_LIMIT_MB=6144`, persistent `/models` volume), authenticated `server/gpuBridge.ts` + `/api/gpu/*` routes, Settings GPU Acceleration & Privacy Opt-In Dashboard, and automatic offline on-device fallback.
- **§7 Integrated PDF Reader, Editor & Secure Redaction Studio:** Added `src/core/pdfEngine.ts` and `src/modules/studio/PdfStudioView.tsx` (`pdfjs-dist` + `pdf-lib`) supporting offline reading (single/spread/continuous, zoom, bookmarks, reading progress, full-text search), highlights/ink/comments/stamps/signatures, AcroForm reading & filling, true structural page rotate/crop/duplicate/add/delete/reorder/merge/split/image-insert, scanned-page OCR indexing into Global Search, and **true irreversible secure redaction** removing underlying secret text bytes.
- **§8 & §9 Size Audit & Store Distribution Readiness:** Published `PLANADAY_SIZE_AND_COMPLETENESS_AUDIT.md` (explaining APK vs. Electron size delta and verifying all 45 modules / `33,235` lines / 0 stubs) and `docs/STORE_DISTRIBUTION.md`; hardened Windows Electron packaging (`.pdf`/`.dmtheme` file associations, multi-window, native print, NSIS/MSIX metadata) and Android CI (`versionCode 420` / `4.2.0`, R8 shrinking, PDF/image `VIEW`/`SEND` intent filters, optional secret-gated AAB workflow).
- **Verification:** `14/14` Vitest suites, **`186/186` tests PASS**; `0` TypeScript errors; `0` Chrome 74 syntax issues; `0` `localStorage`; `0` native dialogs; `0` `eval`.

## [4.1.0] — 2026-11-24 (Developer-Verified Repair & Hardening Release — Pending Independent Verification)
- **Canonical Project Ledger:** Added `PLANADAY_MASTER.md`, `PLANADAY_DEVELOPMENT_ROADMAP.md`, `PLANADAY_WORKING.md`, `PLANADAY_FEATURE_MATRIX.csv` (652 rows with 29 shifted cells repaired), `PLANADAY_ISSUES.md` (28 tracked issues), `PLANADAY_EXPANSION_CATALOG.md` (56 packages `PF-01`–`PF-56`), `PLANADAY_TEST_RESULTS.md`, and `PLANADAY_RELEASE_CHECKLIST.md`.
- **P0 Data Integrity & Recovery (`PD-001`, `PD-016`, `PF-01`, `PF-55`):** Serialized per-record mutations inside atomic Dexie read-write transactions (verified across 1,000 overlapping concurrent updates); locked buffered editor commits strictly to the originating record key (eliminating blurless cross-note overwrite); added non-destructive Dexie v2 `db.drafts` table and a 1-click **Draft Recovery Inbox** banner in `NotesView`.
- **P0/P1 Security Hardening (`PD-004`, `PD-005`, `PD-014`, `PF-04`):** Added server-side owner passphrase setup, revocable SHA-256 hashed Bearer device tokens, 10-minute pairing codes, workspace-scoped authorization, and Settings device-pairing UI; replaced same-origin Code Studio Worker with an opaque null-origin CSP-locked `<iframe sandbox="allow-scripts">`; added centralized SSRF outbound URL/IP/redirect/size policy (`server/outboundPolicy.ts`).
- **Sync, Verified Attachments & Replacement-Server Recovery (`PD-002`, `PD-003`, `PD-015`, `CONT-003`, `CONT-004`, `PF-02`, `PF-03`, `PF-42`, `PF-51`):** Fixed Fastify v5 wildcard MIME upload parser (eliminating HTTP 415 on PNG/JPEG/WebP/WAV/PDF/SVG); added server & client SHA-256 verification with atomic temp-file staging and safe download headers (`nosniff`, SVG CSP `sandbox`); added automatic missing attachment downloads on clean devices; added `BlobTransferReceipt` tracking so failed blob transfers strictly report `error` instead of `synced`; fixed cross-realm Dexie `db.blobs.put()` data preservation; added SQLite `server_id`/`sync_epoch`, ZIP v3 SHA-256 backup manifests, SQLite backup companion `.manifest.json`, and automatic replacement-server reconciliation.
- **Math, Spreadsheet, CSV & Export Fidelity (`PD-006`, `PD-007`, `PD-008`, `PD-018`, `CONT-006`, `CONT-007`, `PF-08`):** Achieved `117/117` audit reference assertions (pole rejection + golden-section tangent root detection, missing-sheet `#REF!`, zero-length `LEFT`/`RIGHT`, composite embedded formulas like `=SUM(A1:A3)+1`); implemented RFC 4180 CSV state-machine parser; fixed all 7 swapped studio export downloads via typed `downloadFile()`; upgraded HTML Presentation export (`buildPresentationHtmlDeck()`) to embed inline base64 images, HTML tables, rotation, opacity, transitions, and speaker notes.
- **Cross-Engine Compatibility, Offline Precaching, Mobile Layout, Calendar & Packaging (`CONT-005`, `CONT-008`, `PD-009`, `PD-010`, `PD-011`, `PD-012`, `PD-013`, `PD-017`, `PD-019`, `PD-020`, `R-0005`, `R-0007`, `PF-05`, `PF-06`, `PF-07`, `PF-52`):** Deferred `requestPersistentStorage()` with 2500ms timeout after UI mount (fixing Firefox hang); lowered Vite build target to Chrome 74 / ES2019 (verified `0` `?.`/`??` across all 13 built JS files); added build-generated `dist/offline-manifest.json` (19 assets) precached in `public/sw.js`; added responsive `.dp-studio-split`/`.dp-studio-split-3` classes and accessible labels/targets; optimized large-note paste handling; fixed synchronous optimistic Flow Calendar `Adaptive Text` toggle and added smooth vertical drag-to-resize on timed events; upgraded Electron to `39.2.7` with `sandbox: true` & navigation guards; synced release version `4.1.0` and added CI `typecheck && test` gates.
- **Verification:** `12/12` Vitest suites, `178/178` tests passing (`47` existing + `117` audit references + `14` v4.1 repair tests); zero `localStorage`, zero native alert/confirm/prompt, zero `eval`. Live multi-browser, physical device, and owner-authorized production cutover (`CONT-001`, `CONT-009`) remain pending.

## [4.0.0] — 2026-11-24 (`d82bdc7`)
- Added Sections 26–39 expansion: Calculator/Math/Lab/2D-3D Graph/Currency/Unit Converter, Integrated Spreadsheets, Presentation Creator, Unlimited Hierarchical Notes, Projects & Custom Record Builder, Game Dev Studio, Book Writing & Continuity Studio, Universal Kanban Boards, Infinite Whiteboard, Code Studio, Camera/Photo Library & Non-Destructive Editor, Universal File Hub, and lazy Vite code-splitting.
- **Historical Independent Audit Findings (`docs/audits/`):** Identified 4 P0 issues (`PD-001`, `PD-016`, `PD-004`, `PD-005`), 17 P1 issues, and 7 P2 issues; 26 of 28 repaired and developer-verified in `4.1.0`.

## [3.0.0] — 2026-11-24 (`81cd031`)
- Completed Phases 3–10: Flow Calendar 1m–4h zoom, Intelligent Task Calendar, Quick Glance, Today overhaul, Diary 1–10 + bathroom logs, unified Food History, Rich Notes, pixel-anchored Decor, 6+ Clocks, 260+ Stickers, Workspace Schedules, 15-tab Laboratory Management + Wet Chem vs. NIR stats, Physical-Style Digital Planner, and Reports/Digests.

## [2.1.0] — 2026-11-24 (`9bf90dc`)
- Rebranded user-facing UI from Dayplana to Planaday while preserving internal IndexedDB, SQLite, Docker volume, and Android package identifiers; added 4 Mobile Layout Modes, UI scaling, IME-safe `SafeTextEditor`, sync outbox coalescing, and automated SQLite backups.
