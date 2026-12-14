// Permanent Planaday Changelog — continuously maintained with every verified release.

export interface ChangelogRelease {
  version: string;
  date: string;
  title: string;
  highlights: string[];
  bugFixes: string[];
  performanceAndSync: string[];
  mobileAndUx: string[];
  storageAndData: string[];
  knownLimitations: string[];
}

export const PLANADAY_CHANGELOG: ChangelogRelease[] = [
  {
    version: '5.1.20',
    date: '2026-12-14',
    title: 'Shared contracts and AI privacy',
    highlights: ['All-in-One → Automations & AI → Propose Suggestion now follows the AI Assistant’s privacy rules: nothing is sent while AI is off, requests go only to an HTTPS or local address, and pasted text goes to an external address only after Explicit Privacy Opt-In.'],
    bugFixes: [
      'The command palette no longer offers AI Assistant while its module is turned off in Settings → Navigation.',
      'Changing an AI Assistant setting such as the Explicit Privacy Opt-In no longer turns off the All-in-One AI helpers; only Enable Optional AI Assistant or the All-in-One helper switch itself changes them.',
      'The Chores defaults now say they apply to the whole app on this installation, and the mobile bar option Synced Across Devices is now Included in Backups, matching how those settings are stored.',
      'Help now describes Calendar’s shorter Days row and the Pin to Top Three and Log Actual controls in Simple accurately.',
      'Kanban’s List and Table views now give screen readers the card name with each column selector.',
    ],
    performanceAndSync: ['No change to sync: app settings still travel between devices only in a backup.'],
    mobileAndUx: ['A refused AI suggestion explains why and says that nothing was sent.'],
    storageAndData: ['No data or layout migration is required.'],
    knownLimitations: ['A #view address and some in-module links still open a module that is turned off in Settings → Navigation, as before; whether they should follow the switch is an open owner decision.', 'Physical-device testing of this release is pending.'],
  },
  {
    version: '5.1.19',
    date: '2026-12-13',
    title: 'Help Center',
    highlights: ['Open Guide & Help, then choose Help Center to search instructions for every module and topics for every setting and action, even offline.'],
    bugFixes: ['Corrected Guide locations, storage wording and Settings names, and removed duplicate settings controls from the Settings Center.', 'Music statistics now describe completed and qualified plays as they are counted.'],
    performanceAndSync: ['Help loads only when you open it and builds its search index on this device without contacting a server.'],
    mobileAndUx: ['Help Center works with touch, keyboard and controller, and Back returns to the Guide.', 'Layout Explorer now points to the Help Center topic for each feature.'],
    storageAndData: ['No data or layout migration is required.'],
    knownLimitations: ['Help is written in English. One Spanish troubleshooting topic is included, which is not full translation coverage.', 'Physical-device testing of this release is pending.'],
  },
  {
    version: '5.1.18',
    date: '2026-12-13',
    title: 'Offline Help preparation',
    highlights: ['This build bundles version-matched Help resources for internal verification.'],
    bugFixes: ['Corrected outdated layout and offline Music directions in Layout Explorer.'],
    performanceAndSync: ['Help search builds its index only when needed.'],
    mobileAndUx: ['Continue using Guide & Help and Layout Explorer as before.'],
    storageAndData: ['No data or layout migration is required.'],
    knownLimitations: ['The new Help Center is not yet available in the public interface.'],
  },
  {
    version: '5.1.17',
    date: '2026-12-12',
    title: 'Safer Trash actions and clearer editing feedback',
    highlights: ['Undo or redo an entire Calendar or Notes Trash selection in one step. In Pantry, one Undo restores a storage zone and its lots.'],
    bugFixes: ['Live Kanban names the underlying task or chore and asks before moving it to Trash. Calculator results keep small nonzero values visible.',
      'Offline Music uses the matching download record when a track lacks its server identifier. Individual plays from Downloads stay local.'],
    performanceAndSync: [],
    mobileAndUx: ['Required create fields give feedback and retain entered values. Dark and System change the app palette. Recovery confirmations open inside Planaday.'],
    storageAndData: ['Remove a file from a note with Undo. Other notes that reference the same file keep their attachment.'],
    knownLimitations: ['PDF page preview requires a current runtime. Owner physical-device testing remains pending.'],
  },
  {
    version: '5.1.16',
    date: '2026-12-11',
    title: 'Alarm ringing limits and missed alarms',
    highlights: ['Set a global ringing limit in Clock & Alarms settings. An individual alarm can use a different limit or ring until dismissed.'],
    bugFixes: ['A second window or a restart cannot claim the same scheduled alarm again. Alarms that could not ring on time appear in Missed.'],
    performanceAndSync: ['Missed occurrences keep their scheduled time and preserve a repeating alarm’s schedule.'],
    mobileAndUx: ['Open a missed occurrence to view its alarm. On Android, a missed-alarm notification can open it directly.'],
    storageAndData: ['Existing alarms use the default of Until dismissed. One automatic snooze after expiry is optional and off by default.'],
    knownLimitations: ['Owner physical-device testing remains pending. The cause of an overdue alarm may be unknown.'],
  },
  {
    version: '5.1.15',
    date: '2026-12-10',
    title: 'Safer startup and clearer sync status',
    highlights: ['Sync distinguishes changes saved on this device from changes confirmed by the server.'],
    bugFixes: ['Incomplete sync replies keep the last confirmed sync position. Recovery diagnostics omit private record text.'],
    performanceAndSync: [],
    mobileAndUx: [],
    storageAndData: ['Server startup keeps a failed additive database upgrade from leaving schema changes behind.'],
    knownLimitations: ['Owner physical-device testing remains pending.'],
  },
  {
    version: '5.1.14',
    date: '2026-12-10',
    title: 'Workflow checks and safer Windows update readiness',
    highlights: ['Release checks now verify that common workflows save, restore and export the intended data.'],
    bugFixes: ['A saved paused timer no longer holds a Windows automatic update. Active or uncertain timing work still holds it.'],
    performanceAndSync: [],
    mobileAndUx: [],
    storageAndData: ['The update keeps saved paused time and stopwatch laps.'],
    knownLimitations: ['Owner physical-device testing remains pending.'],
  },
  {
    version: '5.1.13',
    date: '2026-12-10',
    title: 'Design checks that protect every screen, and accessibility fixes',
    highlights: [
      'Every screen has a recorded design: its purpose, main tasks and main action. Before each update is released, every screen is checked in every layout, in light and dark, with large text, with no data and with long text: each control must have a name, work, be reachable by keyboard, and stay uncovered and on screen.',
      'Screens are compared with protected references before each update, so an unintended change in layout or appearance stops the update until it is explained.',
    ],
    bugFixes: [
      'Countdowns and Occasions: the fields of the add forms now have proper names for screen readers, including the countdown date.',
      'Digital Planner: on narrow screens, the Decor and Ink buttons sit above the title. Phones open one page at a time, and both pages remain available through the spread option.',
      'Digital Planner: keyboard focus is visible on the tab of the page you are on, and that tab is announced as the current page.',
      'Kanban: a card with a long title wraps inside its column, and its Delete button is no longer pushed under the next column.',
    ],
    performanceAndSync: [
      'The design checks run during verification and stay out of the installed app.',
    ],
    mobileAndUx: [
      'The checks cover narrow, landscape and split-screen phones, tablets, half-screen windows and ultrawide displays.',
    ],
    storageAndData: [
      'No database, sync protocol or layout format change: IndexedDB dayplana-v2 v30, the SQLite schemas, sync protocol 2 and layout format 2 are unchanged.',
    ],
    knownLimitations: [
      'Existing small touch targets, low-contrast text and clipped text found by the new checks are recorded for the update that redesigns each screen; they are not fixed in this update.',
      'The long-text checks use long text in your own items; the translation of Planaday’s own labels is not covered.',
      'Physical-device testing is pending after publication.',
    ],
  },
  {
    version: '5.1.12',
    date: '2026-12-09',
    title: 'Layouts that survive updates, and Wi-Fi-only downloads that work on Windows',
    highlights: [
      'A layout change now saves only what you changed: anything this version cannot read, such as choices made in a newer version, stays exactly as saved, and every change is checked before it is saved.',
      'Settings → Look, layouts & modules → Layout history & recovery takes you back to the layout from before a recent change (the restore can itself be undone) and shows layout data this version keeps but cannot use.',
      'Parts added by future updates never rearrange a screen you customized. By default they go into the screen’s menu; you can choose to add them yourself, keep them hidden, or let Planaday place them where there is room.',
      'Layout Explorer → Find a feature shows, for any feature and layout, whether it is there, where, whether it shows by default, and whether it can be switched on or moved.',
    ],
    bugFixes: [
      'On Windows, with “Only on Wi-Fi or Ethernet” on (the default), automatic update downloads now start on Wi-Fi or Ethernet instead of waiting forever. Planaday asks Windows for the connection only when it needs to; an unknown connection is never taken for Wi-Fi, and Download Update still works on any connection.',
      'Wi-Fi Only sync and Music’s Wi-Fi-only downloads now use the same rule, so an unknown connection is no longer treated as Wi-Fi. Sync Now still syncs.',
      'In the Computer layout a module’s widgets panel opens only when the module’s own frame is wide enough.',
    ],
    performanceAndSync: [
      'Software Updates shows the connection now, for example “Ethernet · not metered · reported by Windows”, and “Allow metered connections” follows the cost Windows reports.',
      'If Windows does not report the connection (for example while the computer is still busy after sign-in), Planaday asks again after 1 and after 5 minutes instead of waiting for the next start.',
      'Find a feature loads its data only when you open it.',
    ],
    mobileAndUx: [
      'Layouts saved by a newer version of Planaday are shown read-only, so an older version never damages them. Imported layout profiles are checked, and unsafe parts are removed and listed.',
    ],
    storageAndData: [
      'No database or sync protocol change: IndexedDB dayplana-v2 v30, the SQLite schemas and sync protocol 2 are unchanged. Stored layouts move to layout format 2 at your first layout change; 5.1.5 to 5.1.11 can still read and change them.',
    ],
    knownLimitations: [
      'Help articles for Find a feature arrive with the Help Center in a later update.',
      'In a web browser that does not report the connection type, Wi-Fi-only Music downloads and Wi-Fi Only sync wait and say why.',
      'Physical-device testing is pending after publication.',
    ],
  },
  {
    version: '5.1.11',
    date: '2026-12-08',
    title: 'Reliable automatic installation and protected feature behavior',
    highlights: [
      'Every delivered feature in the feature registry now has behavioral contracts: tests that check what it actually does, such as the due date a snooze sets or that skipping one alarm keeps the rest of the series. Deliberately broken copies of the code must make those tests fail. Nothing changes in how the app looks or works.',
      'A release that removes or weakens a feature, a setting, an action, a safeguard or one of these tests is now refused unless the change is classified and independently approved.',
    ],
    bugFixes: [
      'On Windows, with automatic installation switched on, opening Settings → Software Updates soon after start-up no longer stops a verified, downloaded update from installing. The 30-second warning, cancelling, installing at most once per version and waiting while an alarm, timer, music, unsaved text or a sync is active all work as before.',
    ],
    performanceAndSync: [
      'The contracts and preservation checks are used only when building and testing the app and are not part of the installed app.',
    ],
    mobileAndUx: [],
    storageAndData: [
      'No database, sync or storage change: IndexedDB dayplana-v2 v30, the SQLite schemas and sync protocol 2 are unchanged.',
    ],
    knownLimitations: [
      '20 features are registered so far; later updates register the remaining modules on the schedule in the feature adoption plan.',
      'Automatic installation is available on Windows only; Android always asks in its own installer.',
      'Physical-device testing is pending after publication.',
    ],
  },
  {
    version: '5.1.10',
    date: '2026-12-08',
    title: 'Feature architecture, daylight-saving alarms and a time-independent interaction audit',
    highlights: [
      'Every feature now has a permanent identity, an owner, an honest status and a plan for each layout, checked automatically on every build. Nothing changes in how the app looks or works.',
      'The automated interaction audit cleans up everything it creates, can start at a chosen time, and makes an alarm ring on purpose in each layout to check that Back keeps the ringing dialog open.',
    ],
    bugFixes: [
      'An alarm set inside the hour a spring daylight-saving change skips (for example 02:30 when the clocks jump from 01:59 to 03:00) now rings once, at the moment the clock jumps to. An alarm in the hour repeated in autumn rings once that day.',
    ],
    performanceAndSync: [
      'The feature registry is used only when building and checking the app and is not part of the installed app.',
    ],
    mobileAndUx: [],
    storageAndData: [
      'No database, sync or storage change: IndexedDB dayplana-v2 v30, the SQLite schemas and sync protocol 2 are unchanged.',
    ],
    knownLimitations: [
      '14 features are registered so far; later updates register the rest.',
      'If Planaday restarts inside the hour repeated by the autumn clock change, an alarm in that hour can ring a second time.',
      'Physical-device testing is pending after publication.',
    ],
  },
  {
    version: '5.1.9',
    date: '2026-12-07',
    title: 'AI Verified and Personally Verified in Software Updates',
    highlights: [
      'Releases reach the update channel automatically once every mandatory automated gate passes (owner amendment GOV-2026-12-07). Software Updates calls it AI Verified; earlier versions keep finding updates.',
      'Software Updates shows each release’s verification report from the signed manifest, grouped by how it was tested: automated, CI, simulated, emulator, packaged build and physical device. Physical-device testing shows as pending until you test.',
      'Mark as Personally Verified records that you tested a release yourself on this device, with optional private notes. Only your own press of the button creates or revokes a record, and it never blocks anything.',
      'Release history lists each release with its AI Verified sequence, whether it ran on this device and its Personally Verified status, with guidance on going back to an earlier version safely.',
    ],
    bugFixes: [
      'The update notification and channel description say AI Verified instead of verified.',
    ],
    performanceAndSync: [
      'On the same sample data, two interleaved benchmark runs measured no start-up difference from 5.1.8 on Phone, Advanced or Computer. Typing, scrolling, navigation, Settings and memory are unchanged within run-to-run variation. Software Updates now settles as quickly as 5.1.8’s page after a fix the benchmark found. The start-up files are 39 kB (1 %) larger.',
    ],
    mobileAndUx: [
      'On Windows, verified downloads can install automatically the next time Planaday starts: off by default, at most once per version, announced 30 seconds ahead so you can cancel it, and never while an alarm rings or is due within 15 minutes, text is unsaved, a timer, stopwatch or music runs, or Planaday is synchronizing, downloading music or applying a backup restore. Android always asks you to confirm an installation.',
      'New preferences: notify when a download is ready, prefer my own verification (nothing downloads or installs automatically), show the report before installing, and show releases that never reached the channel (advanced).',
      'Report a Problem opens a new GitHub issue with only the version, build, platform and channel filled in.',
    ],
    storageAndData: [
      'The device-local update database moves to version 2 with a table for Personally Verified records; preferences, update state and history are kept, and 5.1.8 still opens it. Personally Verified records stay on the device: never uploaded, synchronized, backed up or included in diagnostics.',
    ],
    knownLimitations: [
      'Personally Verified records do not sync between devices: a synced record type would reach 5.1.8 and older clients, which do not know it.',
      'Owner physical-device testing remains pending after publication.',
    ],
  },
  {
    version: '5.1.8',
    date: '2026-12-07',
    title: 'Pinned headers, keyboard-aware suggestions, exact Undo, alarm pins and the Time Suite bar',
    highlights: [
      'Each alarm can be pinned to notifications, to the app top bar, or both, from the alarm editor, the alarm menu or the Time Suite bar. The Alarms screen has a Pinned view.',
      'The Time Suite bar appears only when it has something to show: a ringing alarm, a running timer or stopwatch, a pinned alarm, or the next alarm (on by default, and it can be turned off). What it shows and how is set per device.',
      'Repeated actions merge into one notification ("5 tasks completed"), and its Undo reverts exactly those changes at once.',
      'Pinned module headers stay above scrolled content in every layout, and on a phone Today’s pinned header shrinks to its section tabs while you scroll.',
    ],
    bugFixes: [
      'Page decorations and a strip of scrolled content no longer show over or above pinned headers.',
      'Suggestion lists (calendar categories and 18 other lists) no longer cover the field and the on-screen keyboard; they open wherever the keyboard leaves room. Typing never creates a preset.',
      'A field in the page that the keyboard would cover scrolls into view, such as Finance’s expense amount.',
      'A notification’s Undo can no longer revert a different, newer change; it refuses when a newer, sync or access change touched the same records.',
      'Completing a task says "Task completed" instead of "Updated".',
      'Undoing a newly added chore also removes the room it created.',
      'In Learning, adding a review card with one side empty now says which side is missing instead of doing nothing.',
      'With the bottom music player, the app’s frame no longer scrolls away, and Calendar and Alarms no longer end with a large empty space.',
      'A link to a setting inside a module panel lands on that setting.',
    ],
    performanceAndSync: [
      'Typing, scrolling, Settings and memory match 5.1.7 on the same sample data. The new pinned headers now measure once after the first render instead of once per element, which recovered about half of the start-up time they added. Start-up is still about 4 ms slower on Phone and about 7 ms slower on Computer (5–8 %), and switching layouts takes a few milliseconds longer.',
    ],
    mobileAndUx: [
      'On Android, a pinned alarm shows a silent notification with its next ring, a countdown within 24 hours, its repeat pattern, and View alarm, Skip this one and Unpin. It stays through restarts, reboots and updates.',
      'On a phone, at most one routine notification and one alert show at a time, and notifications keep clear of the floating button, the keyboard and sheet actions. The Notes list scrolls with the page.',
    ],
    storageAndData: [
      'No IndexedDB or SQLite schema change. Alarm pins and Time Suite bar settings are stored on the device and are not synced or backed up. The Android alarm ledger moves to Format 4 and still reads Formats 1 to 3.',
    ],
    knownLimitations: [
      'Promotion to the Verified update channel needs approval from someone other than the developer, so Software Updates offers 5.1.8 only after that approval.',
      'Owner physical-device testing remains pending after publication.',
    ],
  },
  {
    version: '5.1.7',
    date: '2026-12-06',
    title: 'Settings placements, an always-visible recovery path, the layout design system and redesign acceptance',
    highlights: [
      'Module settings now open where you chose: inline card, header row, sticky toolbar, overflow menu, dropdown, sheet, Settings tab, start-side sidebar, collapsible end-side panel or secondary page, for every module. Individual settings can have their own container and order.',
      'The Settings Center always shows recovery and essentials links (module settings, safe layout reset, account, backups, export, diagnostics and Software Updates), and Ctrl+, (Cmd+, on a Mac) opens Settings from every layout.',
      'Search finds individual settings and names the module, category, description and where each one applies. Eleven more settings are searchable: the app title, Today weather and open-book spread, and eight calendar grid and display settings.',
      'Each layout has a recorded design contract with its own touch-target, spacing and focus sizes, and six shared arrangements are ready for the module redesigns that begin in 5.1.8.',
      'The Layout Explorer shows each module’s honest redesign status per layout. No module is counted as redesigned yet (0 of 310 module and layout combinations).',
    ],
    bugFixes: [
      'Every settings exposure other than inline (sidebar, end-side panel, toolbar, header row, menu, dropdown, Settings tab and secondary page) used to open the same sheet. Each now appears in the container you picked.',
      'The Time Suite settings entry is labelled with what it actually edits.',
    ],
    performanceAndSync: [
      'Start-up, navigation, typing, Settings and Layout Explorer timings match 5.1.6 on the same sample data, and the alarm, Room Health and calendar calculations stay within the 5.1.6 baseline.',
    ],
    mobileAndUx: [
      'In Phone and in narrow module areas, side panels fall back to a stated container without changing your stored choice. Module content stays open behind tabs and pages, and Back closes menus, dropdowns, pages and the Settings tab first.',
    ],
    storageAndData: [
      'No IndexedDB or SQLite schema change. Every stored preference keeps its value; the new placement choices are additive.',
    ],
    knownLimitations: [
      'Module screens look and work as in 5.1.6. The five-layout redesigns follow in Prompts 2.4.2 to 2.4.9 (5.1.8 onward); Minimalist and Custom layouts remain planned.',
      'Owner physical-device testing and screen-reader acceptance remain pending after publication.',
    ],
  },
  {
    version: '5.1.6',
    date: '2026-12-06',
    title: 'Rolling 12-hour upcoming alarms, per-occurrence Skip this one, stale notification fix & Chores multi-unit recurrence and snooze',
    highlights: [
      'Rolling upcoming alarms overview (configurable 1–48 hour window, defaulting to 12 hours) with a dedicated Upcoming Alarms management view inside Time Suite and silent grouped Android notifications.',
      'Individual occurrence “Skip this one” action across every upcoming alarm in the window (not only the nearest), both natively from Android notifications (including while the app is closed) and in-app, with Undo skip while the occurrence is still in the future.',
      'Chores recurrence now supports days, weeks, months, and years using true UTC calendar arithmetic (never 30-day month or 365-day year approximations), handling month-end clamping, leap years, Dec→Jan boundaries, DST transitions, and fixed anchor-day preservation (e.g. Jan 31 → Feb 28 → Mar 31).',
      'Global Chores default snooze (preserving the 2-day default) plus independent per-chore snooze overrides, dynamic quick-snooze labels (e.g. “Snooze 2 weeks”, “Snooze 1 month”), one-time custom snooze (with optional save-as-default), and “Snooze until…” exact future date picker.',
      'Centralized Chores scheduling/snooze defaults and Time Suite upcoming-alarm & pre-alarm advance-reminder settings inside the single Settings Center and shared registries.',
    ],
    bugFixes: [
      'Fixed stale upcoming/pre-alarm Android notifications (e.g. frozen “Rings in 15m” banners remaining after an alarm rang or was dismissed) by replacing the foreground-only JS 30-second status loop (slot 910004) with event-driven native PlanadayUpcomingAlarmNotifier lifecycle cleanup across fire, dismiss, snooze, skip, edit, disable, delete, and reboot.',
      'Skipping a later or future alarm occurrence never disables a repeating alarm and never stops a currently ringing alarm; skipped one-time alarms display an explicit “Skipped (one-time)” status.',
    ],
    performanceAndSync: [
      'Event-driven native Android boundary refresh (AlarmManager RTC transitions) eliminates unnecessary 30-second foreground polling for upcoming alarm notifications.',
      'Deterministic per-occurrence LWW alarm skip merging (ties favor skip) prevents late offline sync from resurrecting skipped alarm occurrences, while mixed-version Chores sync preserves 5.1.6+ unit and snooze fields when merging older client edits.',
      'Idempotent snooze request IDs prevent duplicate delivery from applying cumulative delays; Room Health calculates true calendar cycle lengths across full datasets independent of pagination.',
    ],
    mobileAndUx: [
      'Android grouped upcoming-alarm notifications stay strictly separated from active full-screen alarm alerts, respect lock-screen privacy settings, and deep-link directly to Upcoming Alarms on tap.',
      'All new Chores and Time Suite numeric fields use shared Fields.tsx controls with clearable editing and zero raw number inputs.',
    ],
    storageAndData: [
      'No IndexedDB or SQLite schema version bump: all new alarm and chore fields are strictly additive and backward-compatible. Pre-5.1.6 day-based chores stay in days (30 days stays 30 days; 365 days stays 365 days).',
      'Native Android alarm ledger upgraded to Format 3 with seamless Format 1 and Format 2 upgrade reading.',
    ],
    knownLimitations: [
      'On Windows and web browsers, OS notifications are informational while the app is open; native per-occurrence “Skip this one” notification action buttons are supported on Android only (use the in-app Upcoming Alarms view on desktop/web).',
      'Owner physical-device testing, battery endurance testing, and screen-reader acceptance remain pending after publication.',
      'Reconciled the remaining Consolidated Prompt 02 schedule into 23 active assignments ahead of Prompt 2.4.1 (5.1.7); large-scale five-mode module presentation redesigns begin in 2.4.1.',
    ],
  },
  {
    version: '5.1.5',
    date: '2026-12-06',
    title: 'Layouts per module, Game Menu and Computer, Settings Center, Layout Explorer & redesigned Phone screens',
    highlights: [
      'Two new layouts: Game Menu (a hub of large tiles you can drive with arrow keys, touch or a game controller) and Computer (a desktop workspace with a resizable sidebar, tabs, an inspector and a status bar).',
      'Choose one layout for the whole app and give any module its own. Modules follow the app-wide layout until you change them, changing the app-wide layout never overwrites a module you set, and named layout profiles save and restore whole arrangements.',
      'Today, Tasks, Chores, Goals, Habits & Routines and Shopping have new Phone screens built around what you do most on a phone. Each item opens in a focused sheet, and less-used tools are in the module menu. The other modules keep their earlier Phone layout for now.',
      'One Settings Center with 23 categories, a settings page for every module and search across every setting, module and layout option.',
      'The Layout Explorer compares the layouts for the whole app or one module, shows live previews on sample data, and lets you try a layout before keeping it.',
    ],
    bugFixes: [
      'All-in-One: the section shortcuts no longer shrink into overlapping labels, and expanding every section no longer stacks each module’s floating button in one place.',
    ],
    performanceAndSync: [
      'Settings panels, the Layout Explorer and its previews load only when opened. Previews run sealed off from your data, the network, notifications and sync.',
    ],
    mobileAndUx: [
      'Module customization: show, hide, move and reorder the sections and buttons of the redesigned Phone screens, choose a preset, choose how a module reaches its settings, and optionally add a Layout entry to a module’s menu. Essential actions can be moved but never hidden.',
    ],
    storageAndData: [
      'Layout choices are stored on this device beside your existing preferences; no database schema or sync protocol change. Data, sign-ins, settings, alarms, offline music, pending sync operations, Android package (com.dayplana.planner), permanent signing certificate and Windows storage origin (http://127.0.0.1:41932) carry over from 5.1.4.',
    ],
    knownLimitations: [
      'Owner physical-device testing follows publication and is pending, including a physical game controller in the Game Menu layout.',
      'Purpose-designed Phone screens cover Today, Tasks, Chores, Goals, Habits & Routines and Shopping; the other modules keep their 5.1.4 Phone layout until their redesign.',
      'Minimalist and Custom layouts are listed as planned and cannot be selected yet.',
    ],
  },
  {
    version: '5.1.4',
    date: '2026-12-06',
    title: 'Recovery-draft privacy, Android IME Next/Done, active-edit hardening & accessibility',
    highlights: [
      'Revoking shared-record access now purges both canonical and legacy-prefixed recovery drafts (including Book Studio, Game Dev, Projects, Lab, Studio Spaces, Thought Inbox, Presentation slides, Diary, Today, Period Planner and Physical Planner) and immediately stops mounted editors from resurrecting revoked text.',
      'Android on-screen keyboard Next and Done buttons in multi-field forms now advance to the next field or dismiss the keyboard cleanly instead of accidentally submitting an incomplete form, while single-field quick-add forms and desktop Enter-to-submit continue working.',
      'Modal dialogs and sheets now trap Tab/Shift+Tab focus cleanly and restore keyboard focus to the control that opened them.',
    ],
    bugFixes: [
      'Fixed legacy-prefixed and scope-prefixed local recovery drafts surviving when shared access to a record was revoked, and ensured newly persisted drafts store their canonical record ID.',
      'Fixed pressing Enter or Android IME Done on an invalid numeric field inside a form still allowing implicit form submission, and cleared stale validation errors when a valid external value replaces an unfocused draft.',
      'Fixed clearing or changing a Music library search leaving an earlier in-flight search request able to overwrite the cleared state.',
      'Fixed Back navigation on tablets ignoring keyboard-inset state when the Phone bottom bar is not mounted, and excluded edge-swipe margins from Now Playing artwork skip gestures.',
      'Fixed lock-screen privacy mode for alarms and medications keeping sensitive titles visible, and validated linked record visibility before opening from a chronometer notification tap.',
    ],
    performanceAndSync: [
      'Verified rapid 50-character typing, 12,000+ character document edits, large 120-chore live datasets, and concurrent remote-sync / background churn keep active drafts intact with zero per-keystroke canonical database writes.',
    ],
    mobileAndUx: [
      'Extended global reduced-motion styling to disable smooth scrolling and animations consistently, and added visible focus rings across tabs, menus, disclosures and combobox options.',
    ],
    storageAndData: [
      'Data, sign-ins, settings, alarms, offline music, pending sync operations, Android package (com.dayplana.planner), permanent signing certificate and Windows storage origin (http://127.0.0.1:41932) carry over cleanly from 5.1.3 with no database schema or sync protocol change.',
    ],
    knownLimitations: [
      'Owner physical-device testing follows publication and is pending.',
      'Tasks, Routines, Sync, Backup and Smart Home OS notification producers and per-reminder quick actions remain scheduled for Consolidated Prompt 12.',
    ],
  },
  {
    version: '5.1.3',
    date: '2026-12-05',
    title: 'Phone Mode for every module & shared input controls everywhere',
    highlights: [
      'Every module now has a dedicated Phone Mode layout: the main action as a floating button, forms as bottom sheets with sticky Cancel and Save, filters and secondary panels one tap away under collapsible sections, and list-and-detail modules that open the item as its own screen with Back.',
      'Unsaved changes are protected everywhere: edit dialogs and sheets ask before discarding on Cancel, close, Escape, swipe and Android Back.',
      'Every number field in the app uses the shared numeric controls: invalid or out-of-range values are refused with a message and hold Save, instead of being clamped, turned into 0 or snapped back to a default.',
    ],
    bugFixes: [
      'Fixed clearing or editing numbers in Finance, Pantry, Shopping, Recipes, Lab, Music, Health, Travel, Household, Calculator and other modules silently saving 0, a default or a clamped value.',
      'Fixed formula multipliers refusing zero, return quantities above the purchase being clamped, and a saved smart playlist without a song limit reopening with one.',
      'Fixed the first Android Back after a save hiding the notification instead of navigating.',
      'Fixed bottom sheets and dialogs being covered by the on-screen keyboard on Android 15 and later, which hid the field being typed in and the Save button.',
      'Fixed a validation message staying hidden behind a sheet\'s Cancel and Save on small phones, and disabled buttons looking ready to tap.',
      'Fixed the desktop top bar overflowing at 1024 px and squeezing button labels, and file pickers growing past their row at large font sizes.',
    ],
    performanceAndSync: [
      'Code Studio, spreadsheet cells, scanner text, presentation, game, book, project, Kanban, photo, whiteboard, diary and settings text fields save on pause, blur or Enter instead of on every keystroke, so typing no longer creates a database write and a sync operation per character.',
    ],
    mobileAndUx: [
      'Pasted numbers with thousands separators (1,234.56, 1.234,56 or 1 234,5) are read correctly; an ambiguous 1,234 asks for clarification instead of guessing.',
      'Icon-only buttons have accessible names and keep a reliable touch size on a phone; every view was checked from 320 to 3840 px, in landscape and at 150 % and 200 % text size.',
    ],
    storageAndData: [
      'All data, sign-ins, settings, alarms, offline music and pending sync operations carry over from 5.1.2. Android package ID, permanent signer and Windows loopback storage origin are unchanged; no database schema or sync protocol change.',
    ],
    knownLimitations: [
      'Game Menu, Computer, Custom and Minimalist presentation modes are later Prompt 2 work; this release completes Phone Mode only.',
      'Owner physical-device testing follows publication and is pending.',
    ],
  },
  {
    version: '5.1.2',
    date: '2026-12-05',
    title: 'Music reliability, Phone Mode, native Back, redesigned Alarms & shared inputs',
    highlights: [
      'Offline No-Repeat Shuffle and Continuous Shuffle now cycle cleanly across full downloaded selections without premature stops or boundary repeats, and untagged tracks no longer inherit unrelated album covers.',
      'Phone Mode joins Simple and Advanced as a per-device presentation mode with full Advanced capability, measured shell insets (no mini-player/navigation overlap), ActionSheet/ConfirmSheet/SegmentedTabs primitives, and native Android predictive Back navigation.',
      'Clock & Time Suite features Google-Clock-style alarm cards with separate switches, tap-to-edit AlarmEditorSheet with local drafts and validation, a Focus tab (Pomodoro, Soundscapes, Intervals), and per-category notification detail/privacy/action controls.',
      'Shared input controls eliminate silent numeric clamping ("1 → empty → 25" and zero) across Chores, Alarms, Calendar, Music and Settings, and Chores Location uses one searchable creatable room picker backed by canonical rooms.',
    ],
    bugFixes: [
      'Fixed mini-player and bottom-navigation overlap after keyboard close and at forced mobile widths by measuring live bottom insets with ResizeObserver.',
      'Fixed offline shuffle decks stopping early or looping small subsets across legacy deck records and Media3 queue windows; offline-only queues never stream missing files.',
      'Closed three artwork identity leak paths so untagged songs show a neutral placeholder unless the file carries its own embedded or manual cover.',
      'Fixed AlarmEditorSheet dirty drafts being lost on Back/swipe, prevented keystroke rescheduling, guarded concurrent sync edits, and disabled Save when an alarm is deleted elsewhere.',
      'Fixed numeric inputs snapping back to defaults when cleared and replaced Chores split room/select entry with one canonical CreatableCombobox.',
    ],
    performanceAndSync: [
      'Virtualized Now Playing Queue renders only visible 56px rows (tested at 20,000 tracks) with drag/keyboard reordering and shuffle-cycle totals.',
      'Canonical Chores rooms use deterministic workspace-scoped IDs so offline creations of the same room name converge on sync and room renames preserve linked chores and history in one undo step.',
    ],
    mobileAndUx: [
      'Added per-device/per-mode mini-player layouts (Compact, Standard, Expanded, Collapsed), direct Now Playing tabs, 20 customizable music info fields, and full-width ActionSheet menus.',
      'Added Phone Mode Calendar shell (compact SegmentedTabs, inset-safe FAB, focused event detail sheet) and Nested Settings (categories, live search, Back navigation, #settings/<category> deep links) while keeping Windows desktop layouts intact.',
      'Added per-category notification detail level, lock-screen privacy, supported quick actions within Android limits, and direct access to Android System Notification Settings.',
    ],
    storageAndData: [
      'All data, sign-ins, settings, alarms, offline music and pending sync operations carry over from 5.1.1. Android package ID, permanent signer and Windows loopback storage origin are unchanged; no Dexie schema version bump was required.',
    ],
    knownLimitations: [
      'Full module-wide Phone Mode and remaining legacy numeric input rollout continue in Prompt 2.2; full background notification routing for Tasks, Routines, Sync, Backup and Smart Home is deferred to Consolidated Prompt 12; merging distinct canonical room IDs is deferred to Consolidated Prompt 10.',
      'Owner physical-device testing follows publication and is pending.',
    ],
  },
  {
    version: '5.1.1',
    date: '2026-12-05',
    title: 'Safer restores and a planner that stays open',
    highlights: [
      'Alarm changes from a restored backup that had not been sent yet now wait for your decision in Settings → 3-Mode Sync & Storage. Nothing is switched on, rung or sent until you choose.',
      'A damaged item can no longer leave the planner blank. It is kept apart for repair while everything else keeps working.',
    ],
    bugFixes: [
      'For each held alarm change you can restore it as it was, restore it switched off, keep it held or discard it. A change is refused if the alarm was changed or deleted on another device since the backup.',
      'Damaged items are listed with their problem and can be repaired or moved to Trash. The damaged original is kept in History.',
      'Chores, recipes, meal plans, food logs, thoughts and the Physical Planner no longer fail when one item is missing details. Such an item is listed for repair, and once repaired it shows in every view.',
      'If one view fails, a notice replaces only that view, with links to Home, Storage Diagnostics, Backup and Export and Software Updates.',
    ],
    performanceAndSync: [
      "One queued change that the server would refuse no longer stops the rest of your changes from syncing. It is held and listed so you can send this device's copy instead or discard it.",
      'Damaged copies received from another device never replace a usable copy on this device. They are kept in History.',
    ],
    mobileAndUx: [],
    storageAndData: [
      'Your data, sign-ins, settings and pending changes carry over from 5.1.0. The Android package, its signing certificate and the Windows storage location are unchanged. No database changes.',
    ],
    knownLimitations: [
      'Approved alarm recoveries are sent once your sync server runs 5.1.1 or later; until then the approval is kept.',
      'Testing on your own phone and computer follows publication and is pending.',
    ],
  },
  {
    version: '5.1.0',
    date: '2026-12-05',
    title: 'Phase 01 milestone: data preservation, recovery and reliability',
    highlights: [
      'Planaday 5.1.0 completes the first development phase. It brings together the 5.0.x improvements to data preservation, Android signing, Windows storage, alarms and timers, synchronization, connections, music, Smart Home, backup and recovery, and software updates.',
      'Release checks cover the exact Android, Windows and server builds that are published. The release notes list each check and anything still waiting for testing on your own devices.',
    ],
    bugFixes: [
      'Included from Phase 01: deleted or disabled alarms no longer ring, and alarms are delivered on time with exact scheduling and full-screen presentation.',
      'Included from Phase 01: Android updates keep your data because every release uses the same permanent signing certificate, and the Windows app always opens the same storage.',
      'Included from Phase 01: restoring a backup keeps your current connections and sign-ins, and LAN and Tailscale addresses stay saved.',
    ],
    performanceAndSync: [],
    mobileAndUx: [],
    storageAndData: [
      'Your data, sign-ins, settings and pending changes carry over from 5.0.x. The Android package, its signing certificate and the Windows storage location are unchanged.',
    ],
    knownLimitations: [
      'Testing on your own phone, computer and TrueNAS server follows publication and is pending.',
    ],
  },
  {
    version: '5.0.33',
    date: '2026-12-04',
    title: 'Windows version reporting and release verification',
    highlights: [],
    bugFixes: ['The Windows desktop bridge reports the version of the running package.'],
    performanceAndSync: [],
    mobileAndUx: [],
    storageAndData: [],
    knownLimitations: ['Owner physical-device acceptance and production recovery acceptance are pending.'],
  },
  {
    version: '5.0.32',
    date: '2026-12-04',
    title: 'Portable pending changes, timer recovery and server disaster recovery',
    highlights: [
      'Backups now include changes that had not reached the server yet. After a restore they are sent once, without duplicates and without bringing back anything you deleted.',
      'The server can make a combined backup of its database and attachments, check it by hash, and restore it into new storage.',
    ],
    bugFixes: [
      'An interrupted restore is never reported as finished. Running it again completes it.',
      'Backup files with duplicate entries are refused before anything is restored.',
    ],
    performanceAndSync: [
      'Restored pending changes keep their order, account and workspace, never overwrite newer data, and wait for your approval before they go to a different server.',
    ],
    mobileAndUx: [
      'Stopwatches, timers and alarms keep their real elapsed time across a restore. A timer that ended in the meantime completes silently.',
    ],
    storageAndData: [
      'Combined server backups are checked before they are published and never contain key files or credentials. Recovery commands run as the wrong user stop with a clear message and change nothing.',
    ],
    knownLimitations: [
      'Owner testing on physical Android and Windows devices follows publication and is still pending.',
      'Server backup and recovery on the owner’s TrueNAS storage are documented for the owner to run and have not been performed there.',
    ],
  },
  {
    version: '5.0.31',
    date: '2026-12-04',
    title: 'Smart Home navigation and Home Assistant connection recovery',
    highlights: ['Open Smart Home from the module directory and show it in navigation in either interface mode.'],
    bugFixes: ['Testing a Home Assistant connection no longer changes the active route. Disabled endpoints stay disabled.'],
    performanceAndSync: ['Live updates reconnect after interruptions, and large entity lists can be searched and paged.'],
    mobileAndUx: ['Smart Home explains Android Local Network access and shows when displayed states are cached.'],
    storageAndData: ['Disconnecting preserves the saved Home Assistant address, dashboard, pins and encrypted token.'],
    knownLimitations: ['Embedded dashboards still depend on the Home Assistant instance’s browser and sign-in policies.'],
  },
  {
    version: '5.0.29',
    date: '2026-12-04',
    title: 'Android 17 target SDK, Local Network permission and Media3 latency recovery',
    highlights: [
      'Android now targets API 37 (Android 17) with a complete runtime Local Network permission flow for LAN sync, Navidrome, Home Assistant, local AI/GPU services and local discovery.',
      'Optimized Media3 1.11.1 audio-only playback recovers startup, seek and track-switch responsiveness while preserving the adaptive 363 ms ring buffer, DynamicsProcessing effects and gapless transitions.',
    ],
    bugFixes: [
      'Removed Media3 local-file sample preloading after interleaved trials confirmed zero startup benefit and added switch overhead; persistent HTTP stream-cache preloading remains active.',
      'Improved large-library shuffle performance with batched CSPRNG generation and an O(N) separation pass.',
    ],
    performanceAndSync: [
      'Audio-only Media3 renderer configuration restores immediate codec readiness and configures an Android 12+ 100 ms AudioTrack start threshold on top of the 4x adaptive PCM buffer, reporting both callback arrival and Media3 playout start in diagnostics.',
      'Connection Manager automatically prioritizes Tailscale and HTTPS fallback routes when Android 17 Local Network access is denied or revoked, and restores LAN priority immediately when granted.',
    ],
    mobileAndUx: [
      'Settings → Connections and Settings → Android Permissions explain Local Network access, support one-tap permission requests and Android App Settings recovery, and keep offline data and downloaded music available when denied.',
    ],
    storageAndData: [
      'Preserves Android package com.dayplana.planner, signing lineage, http://localhost and http://127.0.0.1:41932 storage origins, offline downloads, artwork cache and SQLite/IndexedDB schemas across in-place upgrades.',
    ],
    knownLimitations: [
      'Physical Android 17 hardware output latency, Bluetooth codecs, USB DAC routing, battery/thermal behavior and Wi-Fi kernel Local Network enforcement require testing on a connected phone.',
    ],
  },
  {
    version: '5.0.27',
    date: '2026-12-04',
    title: 'Android 17 SDK and Windows 11 runtime',
    highlights: ['Android moves to Media3 1.11.1. The Windows portable package moves to a supported Electron and Chromium runtime.'],
    bugFixes: ['Updated the server static-file stack and build tooling.'],
    performanceAndSync: ['Media3 can prepare a short buffer for the next downloaded track during playback. The stream cache continues to prepare network audio according to the existing settings.'],
    mobileAndUx: ['Storage Diagnostics shows the installed Android or Windows runtime components and supported build details.'],
    storageAndData: ['Existing application identities, storage origins, downloads and stream cache formats are retained.'],
    knownLimitations: ['The APK compiles with API 37 and targets API 36. Hardware output latency and fidelity need a physical-device measurement.'],
  },
  {
    version: '5.0.26',
    date: '2026-12-03',
    title: 'Player menus, cache controls and playback measurements',
    highlights: ['The mini player adds Download and an accessible More menu. Actions that do not fit move to the menu instead of being hidden.'],
    bugFixes: ['Add to Playlist opens the same panel from search results, albums, playlists, the library and the queue. Play shows Buffering at once and Playing only when audio starts.'],
    performanceAndSync: ['Playback Performance reports startup and transition medians and 95th percentiles, a stage breakdown on Android, the Android output format and gapless transition evidence.'],
    mobileAndUx: ['The layout editor accepts drag and drop by touch or pen in the live preview. Each mini player action can be placed in the More menu.'],
    storageAndData: ['The temporary audio cache offers 256 MB to 25 GB, a custom size or Unlimited with 1 GB kept free, and reports hit rate and storage use. Clearing it never removes offline downloads.'],
    knownLimitations: ['Android bit-perfect USB output is detected but not selected. Windows exclusive output is not available in the desktop app. Device, Bluetooth and DAC latency require hardware measurement.'],
  },
  {
    version: '5.0.25',
    date: '2026-12-03',
    title: 'Playback performance and custom player layouts',
    highlights: ['Android preloads original audio and can reuse streamed audio from a bounded temporary cache.'],
    bugFixes: ['Android decodes original AIFF PCM. Windows and web can convert supported AIFF PCM locally.'],
    performanceAndSync: ['Playback Performance offers separate buffer, preload and temporary storage controls and reports measured playback timing.'],
    mobileAndUx: ['Edit independent player layouts in Settings → Music. Add tracks to Navidrome or Planaday playlists directly from either player.'],
    storageAndData: ['Temporary streaming storage is separate from explicit downloads. Layout sync is optional.'],
    knownLimitations: ['Emulator timings do not measure speaker, Bluetooth or DAC output. Android preloading and the temporary stream cache are native features.'],
  },
  {
    version: '5.0.24',
    date: '2026-12-03',
    title: 'Music playback recovery and compact Now Playing',
    highlights: ['Now Playing keeps seek, playback and navigation controls within reach while the artwork adapts to the space available.'],
    bugFixes: ['Android prepares playback again when you skip away from a failed track. Playback errors show the failure category and offer a retry.'],
    performanceAndSync: ['Android loads the selected track first and prepares a limited window of nearby tracks for large queues.'],
    mobileAndUx: ['Choose Compact, Balanced, Artwork Focused or Advanced in Audio & Player Settings. Ratings, artwork editing and song statistics remain available.'],
    storageAndData: ['The saved playback queue, connections, downloads and listening history use their existing storage.'],
    knownLimitations: ['The Android visualizer requires access to real audio samples. Original AIFF playback is unavailable in the bundled Media3 engine.'],
  },
  {
    version: '5.0.23',
    date: '2026-12-03',
    title: 'Software updates and the verified release channel',
    highlights: [
      'Settings → Software Updates shows the installed version, the newest verified release, what changed, and whether it upgrades data or needs a newer server. Tap the version label in Settings to open it.',
      'The Android app downloads, checks and hands verified updates to the Android installer. Android always asks you to confirm.',
      'The portable Windows program replaces itself with Update & Restart, keeps the previous program, and restores it if the new version does not start.',
      'Docker stacks can follow ghcr.io/iceessence/planaday:verified and update when you press Update in Dockge.',
    ],
    bugFixes: [
      'Text you are still editing is saved before Planaday closes for an update, and the update screen warns while an edit is unsaved.',
    ],
    performanceAndSync: [
      'An update check is one small, signed request to GitHub that costs almost nothing when nothing changed. Release files are downloaded only when you choose, or when you turn on automatic downloads.',
      'Planaday keeps working offline or when GitHub is unavailable, and tells you why a check failed.',
    ],
    mobileAndUx: [
      'Automatic checks, check interval, quiet once-per-version notifications, Remind Me Later, Skip This Version and an update history on each device.',
      'Automatic downloads are off by default and, when turned on, wait for Wi-Fi or Ethernet, enough battery and free storage.',
    ],
    storageAndData: [
      'Release information is signed with Ed25519 and checked before Planaday trusts any download address, size or checksum. Older or replayed release information is refused.',
      'No database schema change. Update preferences and history are kept in their own local store on each device.',
    ],
    knownLimitations: [
      'This first updater-enabled version is installed manually. Later verified versions can be installed from Settings → Software Updates.',
      'The Windows program is not Authenticode-signed; updates are checked against the signed SHA-256 instead. Only the portable program updates itself.',
      'Moving a Dockge stack to the verified channel needs a one-time edit of the stack. Beta and Experimental channels are not offered.',
    ],
  },
  {
    version: '5.0.22',
    date: '2026-12-03',
    title: 'Sound settings, Pure Audio and role-weighted artist credit',
    highlights: [
      'Pure Audio plays the original file at 1x without equalizer, loudness gain, compression, limiting or crossfade. Custom Audio keeps your sound settings and restores them without restarting the song.',
      'A ten-band equalizer with preamp, ten presets and your own saved presets. Clipping protection lowers the level by as much as the boosts add.',
      'Role-Weighted Credit (2:1) gives a song\'s main artists twice the share of its featured artists in listening statistics.',
    ],
    bugFixes: [
      'In the browser and Windows app, starting, resuming or recovering a stream at a saved position no longer restarts the song from the beginning.',
      'An original file the browser cannot decode plays a labelled 320 kbps version, or stops with an explanation, instead of showing a generic error.',
      'The mini-player stays out of the way while the on-screen keyboard is open.',
    ],
    performanceAndSync: [
      'Streaming quality can differ on Wi-Fi, mobile data and Tailscale. When mobile data and Tailscale both apply, the lower setting wins. Changing networks never edits your settings.',
      'The browser and Windows app load the next song shortly before the current one ends to shorten the gap. An optional crossfade of up to 12 seconds counts the overlap only once in listening time.',
    ],
    mobileAndUx: [
      'Android 9 and later apply the equalizer, preamp, compressor, limiter and loudness gain with the system DynamicsProcessing effect; other devices use the device equalizer.',
      'What you are hearing shows the original file, how it was delivered and decoded, Planaday processing, system output and output device, and says when a detail is not reported.',
    ],
    storageAndData: [
      'Ten-band settings are saved with a five-band copy, so 5.0.20 still reads the equalizer after a rollback. Role-weighted credit is stored in a form that 5.0.20 reads as equal credit.',
    ],
    knownLimitations: [
      'Android does not crossfade; Media3 plays queued songs back to back without added silence.',
      'Browser and Windows transitions are shortened, not sample-accurate. Planaday does not claim bit-perfect output, and Windows mixes audio in shared mode.',
      'Windows does not report the output device to Planaday.',
    ],
  },
  {
    version: '5.0.20',
    date: '2026-12-03',
    title: 'Music playback and queue controls',
    highlights: [
      'The mini-player reserves space in the application and offers selectable controls, a compact layout, and a hidden mode with a Now Playing shortcut.',
      'Choose where tapping the Android music notification opens Planaday.',
    ],
    bugFixes: [
      'Dragging a player control leaves the current song selected. Optional swipe-to-skip is limited to the artwork.',
      'Pause and seek remain effective while a track source is loading. Queue operations distinguish repeated copies of a song.',
      'Play restarts a finished track from the beginning, including after closing and reopening the app.',
    ],
    performanceAndSync: [
      'Android starts loading the selected track before upcoming tracks and artwork. Artist Radio can start from available recommendations as it builds the rest of its queue.',
      'The browser no longer opens an unused next-track download. Playback diagnostics record a bounded account-local history.',
    ],
    mobileAndUx: [
      'The mini-player supports favorite, exact song rating, shuffle, repeat, progress, and direct queue access.',
    ],
    storageAndData: [
      'Existing queues gain entry identities when restored. Downloads, covers, ratings, listening history, and pending sync use the existing stores.',
    ],
    knownLimitations: [
      'Physical headphone, car, Android Auto and real mobile-network acceptance depend on the device and provider.',
    ],
  },
  {
    version: '5.0.19',
    date: '2026-12-03',
    title: 'Connection manager review fixes',
    highlights: [
      'A signed-in device now asks each Planaday server address to prove it holds this device sign-in before the address receives the token. Once a server has proved itself, an address that cannot prove it is blocked.',
      'Changing networks, or returning to the app, checks the server address again before sync, live updates or other Planaday requests use it.',
    ],
    bugFixes: [
      'A Home Assistant command, and a Navidrome playlist change or scrobble, is sent to one address only. If its response is lost, Planaday reports that it may have been applied instead of sending it again elsewhere.',
      'Testing an address in Connections & Failover no longer moves live traffic to it. A Planaday address that answers as a different server is quarantined.',
      'GPU tests through the Planaday server send the sign-in token only to an address verified as that server.',
      'Recipes, pantry, sharing and account checks now use the verified server address.',
      'Copy Redacted Diagnostics always returns the full report, and removes passwords, tokens and keys saved on this device as well as known credential patterns.',
      'Public addresses whose names begin with fc or fd are no longer treated as private.',
      'Music playback recovery after a route change keeps a seek made during recovery, leaves a newly chosen track playing, and no longer counts a damaged file against the server address.',
    ],
    performanceAndSync: [
      'While a fallback address works, an unreachable home address is retried with the short check timeout, so requests do not stall on it.',
      'Checks that lose to a faster address are cancelled without being counted as failures. Test All checks three addresses at a time.',
    ],
    mobileAndUx: [
      'Restored connection history is shown as not checked until the service is checked again.',
      'Connections & Failover explains which services follow the Planaday server, which are not used yet, and when an address sends credentials without encryption.',
    ],
    storageAndData: [
      'Connection history is kept per account on this device and is removed when that account signs out. The single shared history from 5.0.18 is discarded.',
      'No database, sync protocol or server schema change. Servers from 5.0.18 and earlier keep working with the earlier server ID check.',
    ],
    knownLimitations: [
      'Navidrome and Home Assistant cannot prove their identity, so their credentials go to the addresses you approved. Prefer Tailscale or HTTPS away from home.',
      'Real off-LAN cellular and Tailscale phone verification remains an owner acceptance check on the physical handset.',
    ],
  },
  {
    version: '5.0.18',
    date: '2026-12-03',
    title: 'Unified connection manager and automatic failover',
    highlights: [
      'Centralized Connection Manager in Settings → Connections & Failover supporting multiple endpoints (LAN IP, LAN host, Tailscale IP, MagicDNS, remote HTTPS, reverse proxy) per logical service.',
      'Automatic LAN → Tailscale → Remote HTTPS failover and safe return-to-LAN failback across Planaday Sync, Backup/Storage, Navidrome, Home Assistant, Ollama/Local AI, GPU OCR, Image Processing, and Notification Relay.',
    ],
    bugFixes: [
      'Live SSE sync stream and Home Assistant WebSocket automatically switch to the active verified failover endpoint instead of staying stuck on an unreachable LAN address.',
      'Streamed music playback recovers across endpoint transitions from the last playback position without duplicating listening sessions or interrupting offline playback.',
    ],
    performanceAndSync: [
      'Bounded probe timeouts, active healthy-route caching, exponential backoff cooldowns, and network-transition hooks prevent startup stalls and route flapping.',
    ],
    mobileAndUx: [
      'Route-aware connection status indicators (Connected locally, Connected through Tailscale, Connected remotely, Offline, Authentication required, Identity verification failure) in the TopBar and Connection Manager.',
      'Per-service endpoint CRUD (add, edit, enable/disable, reorder, promote, test, re-verify) and copyable redacted connection diagnostics.',
    ],
    storageAndData: [
      'Strict server identity verification quarantines mismatched endpoints before sending credentials; redirects on authenticated probes remain blocked and all credentials stay in encrypted device vaults.',
      'All endpoints of a Navidrome server contribute to one unified logical library fingerprint so switching between LAN and Tailscale never creates duplicate libraries.',
    ],
    knownLimitations: [
      'Real off-LAN cellular and Tailscale phone verification remains an owner acceptance check on the physical handset.',
    ],
  },
  {
    version: '5.0.17',
    date: '2026-12-03',
    title: 'Collaboration artist statistics',
    highlights: [
      'Choose all credited artists, main artist only, separate primary and guest roles, or combined artist credits.',
      'Apply full or equal-split attribution to the same listening events.',
    ],
    bugFixes: [
      'Use structured track artists and keep genuine punctuated band names together when the provider identifies them.',
    ],
    performanceAndSync: [
      'Signed-in profiles synchronize artist defaults and track corrections through the existing server connection.',
    ],
    mobileAndUx: [
      'Inspect artist tracks, review unresolved history, and undo or reset metadata corrections in Music Statistics.',
    ],
    storageAndData: [
      'Artist credit changes preserve original playback metadata, listening events and device totals.',
    ],
    knownLimitations: [
      'Ambiguous provider credits retain their original text until catalog evidence or a correction resolves them.',
    ],
  },
  {
    version: '5.0.16',
    date: '2026-12-02',
    title: 'Cross-device listening history and ratings',
    highlights: [
      'Listening history now syncs across your signed-in devices, and Statistics and Wrapped can show all devices together or any combination of them.',
      'Half-star ratings sync across your devices with a full change history, and an optional per-device rating mode keeps a separate rating on one device.',
      'Devices that reach the same Navidrome library through different addresses can be linked so they share history, ratings and manual covers.',
    ],
    bugFixes: [
      'Listens recorded before this version keep their history and are labelled as earlier history from this device or platform instead of being lost or double-counted.',
      'Device-local artwork and audio are kept out of the shared offline web cache.',
    ],
    performanceAndSync: [
      'Listens and ratings made offline upload automatically later; acknowledged, de-duplicated uploads mean retries and interrupted uploads never double-count a listen.',
      'Conflicting offline rating changes resolve to the most recent change, and both changes remain in the rating history.',
    ],
    mobileAndUx: [
      'A Cross-Device Listening History & Ratings panel shows sync status, pending uploads, conflicts resolved and the devices on your account.',
      'Now Playing shows whether a rating is this device’s own rating or the shared rating from your devices.',
    ],
    storageAndData: [
      'Backups include listening history and ratings, and restoring the same backup twice never duplicates listens.',
      'Navidrome play counts are never turned into Planaday listening time, and history recorded while signed out stays on the device until you add it to your account.',
    ],
    knownLimitations: [
      'Listening history and rating sync require Planaday server 5.0.16 or later; with an older server everything stays on this device.',
      'Deleting a listen is not synchronized to other devices, and undoing a restore does not remove merged music history.',
      'The most-recent-change rule depends on each device’s clock.',
    ],
  },
  {
    version: '5.0.15',
    date: '2026-12-02',
    title: 'Offline album artwork and synchronized manual covers',
    highlights: [
      'Downloaded music now saves album and track artwork durably in local storage so covers stay visible when offline, on airplane mode, or when Navidrome is unreachable.',
      'Existing offline downloads can recover missing covers from the library or read-only embedded audio metadata without redownloading or altering audio files.',
      'Upload custom PNG, JPEG, or WebP cover images per album or per individual track and sync them automatically across your devices.',
    ],
    bugFixes: [
      'Offline track rows, mini-player, full Now Playing screen, queue, home widget, and native media controls now read verified local artwork instead of failing on ephemeral URLs.',
      'Invalid, corrupted, or oversized image uploads are rejected cleanly before touching an existing valid cover.',
    ],
    performanceAndSync: [
      'Album-level deduplication, request coalescing, bounded concurrency, and automatic unpinned cache eviction keep large libraries fast while protecting pinned offline covers and manual overrides.',
      'Manual covers sync as immutable SHA-256 blobs with account, profile, workspace, and URL-independent logical library isolation.',
    ],
    mobileAndUx: [
      'Android Media3 notifications and lock-screen controls now receive verified local artwork bytes with live in-place cover updates and Binder-safe sizing.',
      'Offline Downloads now reports audio and cover status separately and includes a resumable Artwork Repair & Diagnostics panel.',
    ],
    storageAndData: [
      'Additive offline artwork metadata stores (planaday-offline-music-meta-v1 v6) preserve all existing downloads, audio files, planner records, and credentials with no dayplana-v2 or server schema version bump.',
      'Backup & Restore adds a dedicated Manual Music Covers category while keeping regenerable provider caches out of backups.',
    ],
    knownLimitations: [
      'Automatic online artwork repair requires connecting to your music server once; tracks without server or embedded artwork show a clean placeholder until a manual cover is added.',
      'Music ratings, listening history, and pending offline changes remain scheduled for Prompts 1.8 and 1.12.',
    ],
  },
  {
    version: '5.0.13',
    date: '2026-12-02',
    title: 'Device sign-in replacement and backup protection',
    highlights: ['Replace this device’s sign-in from Sync settings while keeping your account and other devices connected.'],
    bugFixes: ['Restoring a backup keeps your approved server addresses and workspace permissions.'],
    performanceAndSync: ['The sync notification stream uses an authorization header.'],
    mobileAndUx: ['Storage diagnostics distinguish protected sign-ins from older backup exposure.'],
    storageAndData: ['Android’s encrypted vault stays in device-only storage. Restore checks for newer edits before undo.'],
    knownLimitations: ['Older backups still contain the bytes they captured. Replace the affected sign-in and review any previous relay credentials with their provider.'],
  },
  {
    version: '5.0.12',
    date: '2026-12-02',
    title: 'Safe restore and protected credentials',
    highlights: [
      'Restore from backup opens a preview first, then restores only the categories you choose by merging, skipping existing items or replacing them, and can be undone.',
      'Restores keep this device\'s sign-in, server connection, device identity and alarm schedule. Restored alarms stay off until you turn them on.',
      'The sync sign-in and push topic now live in protected device storage. The move is verified first, so nobody is signed out.',
    ],
    bugFixes: [
      'A failed restore no longer leaves partial changes. Everything is written in one step and checked afterwards.',
      'Restored server addresses are used only after they prove they reach the same server, and no sign-in is sent to them before that.',
      'Attachments are served through a record only when that record is bound to them, and revoking one share keeps records still reachable through another.',
    ],
    performanceAndSync: [
      'Restored records are reconciled with the server at the next sync without changing the sync position or server binding.',
    ],
    mobileAndUx: [
      'A clear "Sign in again" banner appears when a device cannot read its saved sign-in, for example after moving to a new phone.',
      'Storage diagnostics show the previous app version, credential protection, alarm scheduling and recovery options without revealing credentials.',
    ],
    storageAndData: [
      'Backups are checked for unsafe paths, compressed-bomb archives, unknown record types, damaged attachments and newer formats before anything is written.',
      'Android backup and device transfer exclude the protected key storage and offline music files and keep planner data eligible.',
      'No database schema or sync protocol version change.',
    ],
    knownLimitations: [
      'Pending offline changes, native alarm schedules, music ratings and listening history are not part of backups yet (Prompts 1.8 and 1.12).',
      'A Windows profile copied to another computer or user account needs to sign in again.',
      'Going back to 5.0.11 or older asks for sign-in again, because older versions read the sign-in from the settings database. Planner data and settings are kept.',
    ],
  },
  {
    version: '5.0.11',
    date: '2026-12-02',
    title: 'Server data integrity, access hardening and offline chore sync',
    highlights: [
      'Attachments are stored immutably by verified SHA-256 content address with per-account and workspace access checks, while preserving read access to existing legacy attachments.',
      'Server-side workspace ownership, sharing permissions, record deletion rules, and device identity attribution are enforced consistently before database writes.',
      'Offline chore completion deletions now carry synchronized tombstones so deleted completions no longer reappear after multi-device edits, and conflicting offline completions of the same recurring occurrence no longer create duplicate entries.',
    ],
    bugFixes: [
      'Shared edit access permits content updates while reserving record deletion and restoration for owners.',
      'Share removal checks caller authorization first, uses targeted indexed queries, and updates shares, tombstones and sync sequence atomically.',
      'Sync batches validate payloads canonically, roll back cleanly on write errors without advancing sequence numbers, and handle out-of-order operation replays safely.',
    ],
    performanceAndSync: [
      'Share revocation queries only affected records via indexed SQL lookups instead of loading all records into memory.',
      'Invitation and pairing redemption, share changes, and sync writes execute within single SQLite transactions.',
    ],
    mobileAndUx: [
      'Conflicting offline completions for the same recurring chore occurrence surface as a sync conflict rather than silently duplicating history.',
    ],
    storageAndData: [
      'Additive SQLite tables (`workspaces`, `blob_access`) preserve existing accounts, sessions, records, and attachments with deterministic legacy workspace migration.',
    ],
    knownLimitations: [
      'Broader distributed merge semantics for concurrent offline pantry stock quantity adjustments remain scheduled for Consolidated Prompt 10.',
    ],
  },
  {
    version: '5.0.10',
    date: '2026-12-02',
    title: 'Server setup, readiness and notification reliability',
    highlights: [
      'First-owner setup uses a one-time code from the server console. Existing owners and paired devices continue using their credentials.',
      'Background ntfy deliveries support emoji and multilingual text, with owner-only delivery diagnostics.',
    ],
    bugFixes: [
      'Health reports unavailable database or attachment storage, and server shutdown drains live sync connections before closing SQLite.',
      'Delivery retries are bounded and completed notification occurrences survive restarts without repeating.',
    ],
    performanceAndSync: ['Server readiness checks use storage and database identity probes.'],
    mobileAndUx: ['Settings distinguishes the local application release and compatibility from the connected server version.'],
    storageAndData: ['SQLite adds internal setup and notification tables. Existing app and synchronization identities carry forward.'],
    knownLimitations: ['A notification with an uncertain delivery response is recorded for review. The destination may already have received it.'],
  },
  {
    version: '5.0.9',
    date: '2026-12-02',
    title: 'Chores: complete on another date, change due dates, history and reliable reminders',
    highlights: [
      'Chores now have Done on another date…, with a preview of the resulting due date. Completions can be recorded for today or any past day, before or after the due date, with an optional time, minutes, notes and supplies.',
      'Change due date… moves only this occurrence or the whole schedule, shows what happens next, and can skip an occurrence without recording it as done.',
      'History lists each completion with its scheduled and actual dates, early or late timing, minutes, notes and supplies used, plus skips and date changes. Completion dates can be corrected and entries deleted after confirmation.',
    ],
    bugFixes: [
      'Recording an older completion after a newer one no longer moves the schedule backwards. The newest completion always sets the next due date.',
      'Changing a chore\'s due date now saves the chosen date, replaces an older snooze, and stays after navigating away, reloading, restarting and synchronizing.',
      'Today and Home record a chore ticked while viewing a past day on that day, and never record a future date.',
      'Undoing a completion returns the linked supplies it used, and linked supplies are never deducted twice.',
      'Chore automations no longer run again when past work is entered.',
      'Chore reminders are cancelled when a chore is completed, moved, skipped, snoozed, paused or trashed, including reminders left from an earlier session.',
      'Room Health no longer counts paused chores.',
      'The Windows profile folder is pinned to its established location, and copied Storage Diagnostics omit server addresses and account names.',
    ],
    performanceAndSync: [
      'Synchronizing a chore changed on two devices keeps one version of a corrected completion and follows the newest completion.',
      'Large chore lists render in pages, and drag reordering saves only chores whose position changed. Calculations were tested with 10,000 chores.',
    ],
    mobileAndUx: [
      'Chore forms have visible labels and keep the name readable on narrow screens. The room is a normal text field with a separate room picker, and a first due date can be chosen.',
      'Number fields can be cleared and retyped on Android, and use the numeric keypad.',
    ],
    storageAndData: [
      'No database migration. New chore fields are optional and older chores work unchanged. Android package com.dayplana.planner, the permanent signing lineage and the Windows origin http://127.0.0.1:41932 are preserved.',
    ],
    knownLimitations: [
      'Due dates already affected by the earlier defect are not rewritten automatically; use Change due date… to correct them.',
      'If two devices change the same chore while offline, a completion deleted on one device can return when they synchronize.',
      'Android keyboard and form behaviour, overnight alarm idle and physical-phone upgrade acceptance remain open for owner confirmation.',
    ],
  },
  {
    version: '5.0.8',
    date: '2026-12-02',
    title: 'Windows storage origin protection, storage diagnostics and upgrade continuity',
    highlights: [
      'Windows desktop now strictly enforces local storage origin http://127.0.0.1:41932 and refuses to fall back to a random port when port 41932 is occupied, preventing an empty profile from hiding existing data.',
      'When port 41932 is busy, Windows desktop identifies the conflicting process when possible and shows a clear Retry / Quit recovery dialog explaining that existing data has not been deleted.',
      'Added a read-only Storage Diagnostics section under Settings → 3-Mode Sync & Storage showing expected vs. actual local storage origin, schema version, local storage size, record and outbox counts, backup timestamps, Android package/signing identity, and active remote sync server.',
    ],
    bugFixes: [
      'Desktop single-instance startup now binds the strict local storage origin before creating tray or window resources and queues opened files if a second launch occurs during startup.',
      'Build-stamped service worker updates resolve the active build manifest before cache cleanup and bypass local desktop offline-music and loopback probe routes.',
      'Legacy upgraded settings rows that already hold local records or server configuration no longer re-open first-run onboarding.',
    ],
    performanceAndSync: [
      'Storage Diagnostics run on demand with read-only IndexedDB count queries and never modify configured servers or local origins.',
    ],
    mobileAndUx: [
      'Copy Sanitized Diagnostics omits private local filesystem paths and credentials while clearly distinguishing the internal desktop loopback origin from remote Docker sync servers.',
    ],
    storageAndData: [
      'No breaking database migration. Dexie schema v3, Android package com.dayplana.planner, permanent sideload signing lineage, WebView origin http://localhost, and Windows origin http://127.0.0.1:41932 are preserved intact.',
    ],
    knownLimitations: [
      'Physical-phone upgrade and prior alarm physical-device listening checks remain open for owner acceptance. Legacy debug build 5021 uses a different signing certificate and cannot upgrade in place without a separate clean install.',
    ],
  },
  {
    version: '5.0.7',
    date: '2026-12-02',
    title: 'Quiet alarm volumes and eight peaceful sounds',
    highlights: [
      'Set each wake-up alarm from 0% through 100%. Android Alarm volume is a separate phone-wide setting.',
      'Eight original sounds work offline, with previews at the selected volume or through the full gradual ramp.',
    ],
    bugFixes: [
      'The ramp starts at zero and reaches the configured gain without exceeding it. A silent alarm still shows its controls, with vibration set separately.',
      'Alarm previews use the native Alarm stream on Android and stop when a scheduled alert starts.',
    ],
    performanceAndSync: [],
    mobileAndUx: [
      'The editor shows Android Alarm volume steps and opens Android Sound settings. The full-screen wake-up alarm routes the hardware volume buttons to Alarm.',
    ],
    storageAndData: ['Existing alarm records, sound selections and imported files carry forward.'],
    knownLimitations: ['Physical-phone listening and quiet alarm acceptance remain open.'],
  },
  {
    version: '5.0.6',
    date: '2026-12-01',
    title: 'Timer cancellation, one completion sound and alarm screen corrections',
    highlights: [
      'Countdown timers that leave the planner (Trash, deleted on another device, finished, paused or timer notifications off) no longer ring from Android, and a running timer restored from Trash rings again.',
      'A finished timer plays one completion sound whichever of Android and the open planner notices it first.',
      'Auto-repeating timers keep their interval across completion processing delays and manual wall-clock changes while the planner is open.',
    ],
    bugFixes: [
      'The full-screen alarm screen closes itself when its alarm has already stopped, and switches in place to a newer alarm that starts while it is open.',
      'The full-screen alarm screen and screen wake no longer go missing when several other Planaday notifications are showing.',
      'The full-screen alarm screen stops holding the display on after 10 minutes while the alarm keeps sounding.',
      'Notification diagnostics no longer report Granted while Android has Planaday notifications off, and now report muted reminder channels and paused notifications.',
      'Delivery timing no longer shows missing measurements as numbers, and now includes the full-screen display delay.',
    ],
    performanceAndSync: [
      'Every alarm schedule check also sends the list of running timers, so a timer deleted on another device stops on this one at the next sync.',
    ],
    mobileAndUx: [
      'Blocked notifications point to App info, where Android lets you turn them back on.',
    ],
    storageAndData: [
      'No storage format change. The Android alarm ledger stays at format 2 and 5.0.5 data is used as is.',
    ],
    knownLimitations: [
      'Timer alerts ring on the device that started, resumed or restored the timer. A timer started on another device does not ring here.',
      'If Android cannot schedule a timer exactly, the open planner rings it 2.5 seconds after it ends.',
    ],
  },
  {
    version: '5.0.5',
    date: '2026-12-01',
    title: 'Exact alarm timing, full-screen lock-screen alarms and Android permissions',
    highlights: [
      'Android wake-up alarms now declare USE_FULL_SCREEN_INTENT and launch a lightweight native full-screen alarm screen over the lock screen (with large Dismiss and Snooze controls) without waiting for the WebView.',
      'Settings → Notifications & Sound → Alarm reliability now measures and displays receiver latency, notification delay, full-screen display delay, and audio onset delay separately from gradual volume ramp, alongside OS-confirmed AlarmManager next-alarm evidence.',
      'Settings → Notifications & Sound → Android permissions now reports detailed OS states for notifications, exact alarms, full-screen alarms, camera, and foreground location, with direct Android Settings shortcuts.',
    ],
    bugFixes: [
      'Hold a bounded partial WakeLock across the Android BroadcastReceiver-to-ForegroundService handoff so Doze cannot stall audio startup.',
      'Degraded inexact fallback (when Alarms & reminders access is denied) is now clearly reported in Time Suite and Settings instead of appearing as exact scheduling; granting access automatically upgrades pending alarms to AlarmManager.setAlarmClock.',
      'Imported custom alarm sounds now cache locally so scheduled Android alarms play them offline in the background instead of falling back to the built-in tone.',
      'Countdown timers now track monotonic elapsed time (ELAPSED_REALTIME_WAKEUP on Android and performance.now() in session) so wall-clock jumps do not shift remaining duration, while still reconstructing across reboots.',
      'Prevent duplicate recurring occurrences on DST fall-back overlap days and reduce foreground alarm polling jitter from 5 seconds to 1 second.',
    ],
    performanceAndSync: [
      'Native alarm audio and full-screen lock-screen controls start offline without requiring WebView, LAN, Tailscale, or Docker sync.',
    ],
    mobileAndUx: [
      'When full-screen alarm display is restricted on Android 14+, alarms still ring on time with a supported high-priority lock-screen notification fallback and a direct shortcut to Full-screen notifications settings.',
      'Windows desktop and browser views state local alarm limitations accurately (sleep, quit, and background tab throttling).',
    ],
    storageAndData: [
      'Android alarm ledger format v2 adds per-entry scheduling API provenance, monotonic timer anchors, and sanitized timing samples while reading 5.0.4 format v1 ledgers seamlessly.',
    ],
    knownLimitations: [
      'Alarms cannot ring while the phone is powered off, force-stopped by the user, or before first unlock after a reboot.',
      'Physical-device overnight Doze and lock-screen acceptance remains for the owner’s phone.',
    ],
  },
  {
    version: '5.0.4',
    date: '2026-12-01',
    title: 'Deleted alarms stay silent',
    highlights: ['A deleted or switched-off alarm no longer rings, including from Trash, while snoozed, after a restart, or with the app closed.',
      'Settings → Notifications shows which alarms may ring on this device, with a check that repairs the schedule.'],
    bugFixes: ['The Enable switch in the alarm list now saves. Before, it returned to on and the alarm kept ringing.',
      'Deleting an alarm while it rings stops its sound. Dismissing one alarm leaves another ringing alarm alone.',
      'Snooze from the Android notification works while the app is closed.',
      'Recurring alarms register their next day on Android without opening the app, and alarms return after a phone restart.',
      'Two alarms can no longer replace each other in the Android schedule.'],
    performanceAndSync: ['A cancelled alarm is sent to your other devices promptly. A late or older edit cannot turn it back on.'],
    mobileAndUx: ['Each alarm occurrence has one Android scheduler, so it alerts once.'],
    storageAndData: ['Alarms restored from Trash or a backup stay off until you turn them on.'],
    knownLimitations: ['After updating on Android, open Planaday once so it can confirm alarms set by an earlier version.',
      'A device that is offline can still ring until it reconnects and receives the cancellation.'],
  },
  {
    version: '5.0.3',
    date: '2026-11-30',
    title: 'Server backups and device names',
    highlights: ['The server backs up SQLite locally before copying it to network storage.', 'Rename an installation from Authorized Devices.'],
    bugFixes: ['Ignore zero-byte backup attempts in the saved backup count.'],
    performanceAndSync: [],
    mobileAndUx: [],
    storageAndData: ['Verify the SQLite snapshot and the copied checksum for both manual and scheduled backups.'],
    knownLimitations: ['The backup repair and device renaming require a Planaday 5.0.3 server.'],
  },
  {
    version: '5.0.2',
    date: '2026-11-30',
    title: 'Authorized device list cleanup',
    highlights: ['Repeated sign-ins for the same installation are grouped. Revoked entries are hidden unless requested.'],
    bugFixes: ['Device actions check the server response before reporting success.', 'Connection checks display the packaged server version.'],
    performanceAndSync: [],
    mobileAndUx: ['See which sign-in you are using and when the other sign-ins were last used.'],
    storageAndData: ['Server owners can remove old sign-ins. A removed sign-in loses access and stays in the server audit history.'],
    knownLimitations: ['Removing an entry requires a 5.0.2 Planaday server. Grouping and hiding revoked entries also work with 5.0.0.'],
  },
  {
    version: '5.0.1',
    date: '2026-11-30',
    title: 'Saved connections and Android update recovery',
    highlights: ['Find Smart Home from Settings, navigation, or Global Search.'],
    bugFixes: ['Keep the legacy account cache and session when startup cannot verify the saved server.'],
    performanceAndSync: ['Probe saved addresses independently and verify the server before sending credentials to an alternate address.'],
    mobileAndUx: ['View Android permissions and APK signing details in Settings.'],
    storageAndData: ['Restore appearance and planner preferences separately from records and pending changes.'],
    knownLimitations: ['Earlier GitHub debug APKs signed with a different certificate require a verified backup and migration before changing distributions.'],
  },
  {
    version: '5.0.0',
    date: '2026-11-28',
    title: 'Tasks Inbox, lighter attachment sync, and coordinated app updates',
    highlights: [
      'Unified Calendar-as-Hub & 4-Period Spreads: Flow Calendar is now the default startup hub for new installs (existing installs preserve Today Spread), unified with Daily, Weekly, Monthly, and Yearly spreads via a shared PeriodNavToolbar and zero-duplication aggregation engine (`periodSpreads.ts`).',
      'Customizable Android & Mobile Bottom Navigation: Customize 2–5 pinned quick tabs (including Custom Tabs), custom short labels, drag/arrow ordering, live preview, Synced vs This Device Only scope, plus a permanent More drawer with pinned Settings, starred Favorites, and Recently Used views.',
      'Universal Relationships & Equal Module Polish: Shared RelatedRecordsPanel & RecordInspector wired across Calendar, Daily Spread, Notes (Period Notes tab, manual per-date order, multi-select bulk actions), Tasks (double-click guard), Chores (plain-English freshness explanation, duplication, opt-in supply deduction), Goals/Habits, Recipes, Receipts, Finance, Lab Samples, and Projects.',
      'Quick Capture sends undated tasks to Tasks Inbox. Choose Plan for today in the capture dialog, or move a task to Today from the Inbox.',
      'Complete 5.0.0 human-audit polish across all 56 modules: full Edit modals (Pantry, Groceries, Recipes, Finance Bills/Envelopes/Expenses, Medications, Goals/Habits/Routines, Life Events), scoped recurring Calendar edits & deletes, persistent Task stopwatches, monthly split-category Finance budgets, interactive Physical Planner live grids, Document Scanner & PDF Studio table-to-spreadsheet conversion, Lab Calibration pass/fail audit history, and unary % support in Calculator.',
    ],
    bugFixes: [
      'Closed MR-006..MR-014: ref-counted BoundedBlobUrlCache leases preventing LRU revocation under mounted viewers, offline canonical journal/reflection IDs + chore completion unioning + server SQLite dedupe_key conflict checks, Finance NaN guards, and dark-mode ink contrast on light Physical Planner paper.',
      'Fixed mobile Decor/Ink toolbar overlapping Planned View on Daily Spread, raised sticky topbar z-index above scrolled page tools, eliminated 390px More drawer tile label truncation, and removed redundant aria-modal from native <dialog>.',
      'New Notes stay bound to the newly created record during the transition into the editor.',
      'After planning an Inbox task, keyboard focus returns to the selected filter.',
      'Android packaging registers the Local Notifications plugin for native reminders and supports monotonic versionCode + secret-backed release APK signing in CI.',
      'Defined missing CSS tokens and classes (--dp-paper-alt, --dp-radius, .dp-badge, .dp-chip, .dp-grid-4) and fixed mobile portrait layout cascades across studios.',
      'Upgraded Toast notifications to progressive top-layer popover="manual" with accessible live-region and document-bound ariaNotify announcements, and scoped Trash strictly to the active workspace and profile.',
    ],
    performanceAndSync: [
      'Replaced global db.records.toArray() fan-out with workspace-indexed IDBIndex.getAll() queries and single-pass O(N) yearly aggregation (10,000-record year summary in ~171ms; 1,000 single-day notes sort in <1ms; 2,000-row selective date window in ~9.7ms).',
      'Task search defers filtering and sorting so the input stays responsive.',
      'Attachment sync queues keys and reads upload payloads individually. Download discovery streams matching records.',
      'Offline installation caches the PDF renderer worker with the rest of the application.',
    ],
    mobileAndUx: [
      'Android and Windows builds use the same version as the web app and sync server, with customizable 2–5 mobile bottom tabs + permanent More drawer and resizable desktop sidebar (210–340px).',
    ],
    storageAndData: ['Existing local data, backups, sync protocol 2, and server storage mounts carry forward.'],
    knownLimitations: ['An in-place sideloaded Android update still requires the signing key used by the installed app.'],
  },
  {
    version: '4.2.0',
    date: '2026-11-28',
    title: 'Integrated 108-File Upgrade Pass, Deep Performance Optimization, Security/GPU Hardening, Activity-Aware Sync, Daily Notes Archive, Note Scanner/OCR & PDF Studio',
    highlights: [
      'Intelligent Receipt Scanning, Grocery Reconciliation & Automated Inventory Management (`ReceiptsView`, `ReceiptLibraryAndAnalytics`, `receiptMoney.ts`, `receiptParser.ts`, `productCatalog.ts`, `receiptReconciliation.ts`): Added prominent Scan Receipt entry points across Grocery Shopping, Pantry Inventory, Finance, and Universal File Hub; 5-stage offline-first workflow (Capture → Process & OCR → Review & Correct → Preview Changes → Confirm & Summary) supporting smartphone camera, multi-photo long receipts, JPG/PNG/WebP/HEIC, digital & scanned PDFs, screenshots, clipboard paste, drag-and-drop, and existing Planaday files.',
      'Multi-Retailer Receipt Parsing, Learned Offline Dictionary & Centralized Product Catalog: Extracts merchant, store #, location, date/time, transaction ID, consolidated repeated lines (e.g., 4× marinara → qty 4 @ $1.99 = $7.96), combined multi-unit lines, weighted produce, multipacks, discounts/coupons/BOGO, bottle deposits, returns, taxable flags, masked payment IDs (never stores raw card numbers/CVV), and exact integer-cent reconciliation with explicit discrepancy banners. Includes offline learned product alias mappings (`product_alias`), non-destructive multi-retailer `product_catalog` records linked by canonical ingredient, and automatic non-food household supply routing (e.g., cinnamon broom / paper towels → Household Storage instead of Food Pantry).',
      'Atomic Reconciliation, Duplicate Prevention, Safe Reversal, Price Intelligence & Recipe Costing: Executes all confirmations atomically via `batchApplyChanges` with durable multi-signal deduplication (image SHA-256, transaction fingerprint, line fingerprint, existing Finished Shopping `shopping_session` reconciliation without doubling lots, and existing Finance expense linking), split-category Finance expenses summing to exact cents, FEFO lot additions with explicit expiration certainty kinds (`Manufacturer Exp`, `Best By`, `Use By`, `User Entered`, `Estimated`, `Unknown`) plus packaging date photo OCR, partial returns + safe compensating reversal preserving newer user consumption, SVG price-history charts with comparable unit prices (`$/oz`, `$/L`), explainable shopping recommendations, and unit-converted Recipe Cost + "Uses Recent Purchases" availability in Recipes & Meal Planner.',
      '108-File Consolidation & Integration Pass (Batches 1–6 + Final Core Pass): Integrated all 108 upgraded source files with byte-verified SHA-256 auditing (`PLANADAY_INTEGRATION_MANIFEST.md`), bringing transactional repository/backup writes, `viewSafety.ts` duplicate-submit/action guards & scoped queues, Map-backed `InvertedSearchIndex` memory release, coalesced `BoundedBlobUrlCache` invalidation, Studio Error Boundary, lazy `TodaySpread`, bounded Spreadsheet/Photo/File/PDF pagination, and expanded offline facts (128), stickers (269), and diary/thought prompts (58/39).',
      'Deep Performance & Cold-Boot Optimization: Split `AppProvider` into isolated `ToastProvider` + `SyncStateProvider` + memoized `AppCoreProvider` with stable per-domain record slices (0 extra renders on `useApp()` consumers during activity heartbeats & toasts); lazy-loaded `DecorCanvasOverlay` and tightened Vite `manualChunks(id)` (eliminating `appCore > 500 KB` warning and reducing cold-boot eager JS to `624.2 KB` raw / `188.4 KB` gz — −22.6% vs. pre-integration v4.2.0 and −52.9% vs. v4.1.0); added incremental dependency-graph recalculation (`IncrementalWorkbookEvaluator`) for multi-thousand-cell spreadsheets (−73% p95 single-edit latency); reused persistent PDF.js document workers across page/zoom navigation; eliminated search snippet allocations for off-page hits.',
      'Server, Sync, Desktop & GPU Security Hardening: Closed workspace-scoped token push/record-hijack bypasses in `server/index.ts` & `server/db.ts`, restricted `?token=` auth strictly to SSE `/api/sync/events`, made pairing-code redemption atomic in `server/auth.ts`, added per-IP auth brute-force rate limiting (`HTTP 429`), closed IPv4-mapped IPv6/NAT64 SSRF bypasses in `server/outboundPolicy.ts`, enforced static path-traversal containment in `desktop/main.cjs`, upgraded `gpu-service/Dockerfile` to CUDA `12.8.1` (NVIDIA Blackwell `sm_120` support), and hardened `gpu-service/app.py` (constant-time token check, image size/pixel limits, cached PaddleOCR models, non-blocking async thread offloading, bounded job pruning, real VRAM fraction enforcement).',
      '§3 True Offline-First + Activity-Aware Intelligent Sync: All local edits save immediately to IndexedDB; routine sync detects active user interaction (`keydown`, `input`, `pointerdown`, `pointermove`, `wheel`, `touchstart`) and defers automatically until ~10s of inactivity (capped at `maxDelaySec`), yields heavy background blob transfers if the user resumes typing, and supports Smart Inactivity, Manual, Scheduled, Continuous, Completely Offline, Wi-Fi Only, Charging Only, and Selective Workspace Sync modes via a live Settings Sync Dashboard.',
      '§4 Unified Daily Notes Archive (Zero Duplication): Today Spread’s Daily Notes & Margin Scratchpad saves directly to a canonical `note` record referenced identically by both Today Spread and the Notes → 📅 Daily Notes Archive tab, with month-calendar navigation, 6 daily categories, jump-to-daily-planner navigation, 1-click Task/Project/Diary/Permanent-Knowledge conversion, and automatic bidirectional backlinks.',
      '§5 Physical Note Scanning & Handwriting OCR Studio (`DocumentScannerView` + `documentScanner.ts`): Camera capture, multi-page scanning, automatic Sobel document edge detection, true 4-point projective homography warp, integral-image shadow reduction & B&W cleanup, table-to-CSV extraction, hybrid offline `tesseract.js` Web Worker + optional self-hosted GPU OCR, `<70%` low-confidence word flags with mandatory manual review confirmation before saving to Laboratory records, and original scan blob preservation.',
      '§6 Optional Self-Hosted NVIDIA GPU Acceleration (`gpu-service/` + `docker-compose.gpu.yml` + `server/gpuBridge.ts`): Optional Dockge-ready FastAPI CUDA 12.8 microservice with VRAM caps (`GPU_MEMORY_LIMIT_MB=6144`), persistent `/models` volume, priority job queue with cancellation & OOM recovery, authenticated `/api/gpu/*` routes, Settings privacy opt-in & CPU vs. GPU benchmark UI, and seamless offline on-device fallback.',
      '§7 Integrated PDF Reader, Editor & Secure Redaction Studio (`PdfStudioView` + `pdfEngine.ts`): Offline PDF reading (Single, 2-Page Spread, Continuous Scroll, zoom, bookmarks, reading progress, full-text search), highlights/underlines/strikethroughs/comments/freehand ink/stamps/signatures, AcroForm reading & filling, true structural page rotate/crop/duplicate/add/delete/reorder/merge/split/image-insert (`pdf-lib`), scanned-page OCR indexing into Global Search, and TRUE irreversible secure redaction removing underlying secret text bytes.',
      '§8 & §9 Size Audit + Android/Windows Store Readiness: Documented exact APK vs. Windows Electron size & 45-module completeness audit (`PLANADAY_SIZE_AND_COMPLETENESS_AUDIT.md`), added Android PDF/image `VIEW`/`SEND` intent filters, R8 release shrinking, optional secret-gated AAB workflow, Windows `.pdf`/`.dmtheme` file associations, multi-window support, native Print, and MSIX/NSIS packaging metadata.',
    ],
    bugFixes: [
      'Resolved 5 integration regressions & 1 native dialog violation discovered during 108-file integration: restored exact `pearsonR = 1.0` precision while keeping overflow scaling (`labStats.ts`), added cross-realm `AbortSignal` fallback (`sync.ts`, `weather.ts`), preserved `${pills} doses left` formatting with unknown-stock safety (`HouseholdHealthView.tsx`), replaced a native browser confirm dialog in large spreadsheet printing with accessible `ModalDialog` (`SpreadsheetView.tsx`), and fixed `extractPdfTextByPage` PDF.js worker cleanup leak (`pdfEngine.ts`).',
      'Eliminated 4×/second idle full-record filter scans and unrelated re-render cascades in `AppContext.tsx` by isolating Toast/Sync contexts, pre-memoizing stable per-domain slices, and gating minute-level triggers to once per minute boundary.',
      'Eliminated premature `URL.revokeObjectURL` conflicts by managing blob URL lifecycles through the concurrent-coalescing, generation-guarded LRU `blobUrlCache` and owned object URLs.',
      'Upgraded `public/sw.js` to defer cache eviction to `activate` and serve navigation/`index.html` Network-First with offline fallback while keeping hashed `/assets/*` Cache-First.',
    ],
    performanceAndSync: [
      'Cold-boot eager JS reduced to `624.2 KB` raw / `188.4 KB` gz (`index` + `vendor` + `appCore`) with `0` circular chunks and `0` lazy studio views preloaded on startup.',
      'Incremental spreadsheet dependency-graph evaluator cuts 4,200-cell single-edit p95 recalculation time by ~73% (`22.23 ms` → `6.02 ms`).',
      'Verified `InvertedSearchIndex` 100k-record search (`3.79 ms` p50 / `21.35 ms` p95), zero retained tombstones after deletion, and `100` local IndexedDB CRUD ops (`0.66 ms` p50 / `1.66 ms` p95).',
    ],
    mobileAndUx: [
      'Added Note Scanner & OCR and PDF Reader & Editor directly into Desktop Sidebar, Mobile Drawer, bottom navigation labels, Notes header, and Universal File Hub.',
      'Added Activity-Aware Sync Policy Dashboard and Self-Hosted GPU Acceleration controls in Settings → 3-Mode Sync.',
    ],
    storageAndData: [
      'Non-destructive additive Dexie v3 schema adding compound record indexes (`[workspaceId+deletedAt]`, `[workspaceId+type+updatedAt]`, `[type+updatedAt]`) and `searchIndex` table while preserving `dayplana-v2`, `/data/dayplana.sqlite`, `dayplana_db`, and `com.dayplana.app`.',
    ],
    knownLimitations: [
      'NVIDIA Blackwell (RTX 5050 / 5080) CUDA 12.8 acceleration requires deploying the optional `docker-compose.gpu.yml` overlay on a Linux Docker host with the NVIDIA Container Toolkit; without it, Planaday uses on-device `tesseract.js` OCR and Canvas enhancement automatically.',
      'On-device `tesseract.js` requires initial language model fetch (or browser cache) the first time a language is used; if completely offline with no cached traineddata, Scanner cleanly enters Manual Transcription mode beside the preserved scan image.',
      'Real-device Android APK, iOS Safari, Windows `.exe` installer, live Docker daemon build/run, and physical RTX 5050 CUDA hardware benchmarks must be confirmed on the owner’s hardware after staging.',
    ],
  },
  {
    version: '4.1.0',
    date: '2026-11-24',
    title: 'Comprehensive Integrity, Sync, Security, Mobile Layout, Calculation & Recovery Overhaul',
    highlights: [
      'Atomic Local Writes & Draft Recovery Inbox (PD-001, PD-016, PF-01, PF-55): Serialized per-record mutations inside atomic Dexie read-write transactions, fixed blurless cross-note overwrite by locking buffered editor commits to the originating record key, and added durable `db.drafts` persistence with a 1-click Draft Recovery Inbox banner in Notes.',
      'Bidirectional Verified Attachment Sync & Server Identity Recovery (PD-002, PD-003, CONT-003, CONT-004, PD-015, PF-03, PF-42, PF-51): Fixed Fastify v5 wildcard MIME upload parser (eliminating HTTP 415 on PNG/JPEG/WAV), added server & client SHA-256 verification with atomic temp-file staging, automatic missing attachment downloads on clean devices, honest failure receipts (a failed blob transfer never shows "Synced"), and automatic server identity/epoch reconciliation so ZIP restores push cleanly onto replacement servers.',
      'Server Authentication, Device Pairing & Outbound SSRF Hardening (PD-004, PD-005, PD-014, PF-04): Added optional passphrase-protected owner auth, revocable hashed device tokens, 10-minute pairing codes, workspace-scoped authorization, centralized private/loopback/metadata IP SSRF blocking for ICS/Recipe/Push relays, and migrated Code Studio execution from same-origin Web Worker to a null-origin CSP-locked sandboxed iframe (`sandbox="allow-scripts"`).',
      'Math, Spreadsheet, CSV & Export Fidelity Repairs (PD-006, PD-007, PD-008, PD-018, CONT-006, CONT-007): Upgraded CSV import to a full RFC 4180 parser (quoted commas, escaped quotes, multiline fields), fixed missing-sheet `#REF!` errors, zero-length `LEFT`/`RIGHT`, and composite formulas (`=SUM(A1:A3)+1`), upgraded root-finder to reject poles and detect tangent roots, fixed all 7 swapped studio export downloads via typed `downloadFile()`, and upgraded HTML Presentation export to embed inline base64 images, HTML tables, transforms, opacity, transitions, and speaker notes.',
      'Cross-Engine Startup, Offline Precaching, Mobile Layout & Accessibility (CONT-005, CONT-008, PD-009, PD-010, PD-011, PD-012, PD-013, PD-017, PD-019, PD-020, R-0005, R-0007): Fixed Firefox startup hang by making persistent storage non-blocking with timeout, lowered Vite target to Chrome 74 / ES2019 for Android 10 WebView compatibility, added build-generated `offline-manifest.json` precaching in `sw.js`, eliminated 320px overflow in Files/Projects/Photos/Books/Code/Presentations, added accessible labels & ≥28px targets, fixed synchronous checkbox state & added drag-to-resize on Flow Calendar events, upgraded Electron to v39 with `sandbox: true` & navigation guards, and added automated CI typecheck/test gates.',
    ],
    bugFixes: [
      'PD-001: Fixed concurrent record mutations losing disjoint fields or emitting non-monotonic revisions via per-record lock + atomic Dexie transactions.',
      'PD-016 / CONT-002: Fixed blurless cross-note switch overwriting Note Beta with Note Alpha’s buffered draft.',
      'CONT-003: Fixed HTTP 415 on PNG, JPEG, WebP, WAV, MP3, PDF, and SVG blob uploads on Fastify v5.',
      'PD-002 & CONT-004: Fixed second-device attachment byte sync and prevented `status: "synced"` when blob transfers fail.',
      'PD-003: Fixed replacement-server sync stranding ZIP-restored records/blobs when server `seq` resets.',
      'PD-006, CONT-006, CONT-007: Fixed CSV quoting/newlines, missing-sheet `#REF!`, `LEFT`/`RIGHT` length 0, and composite spreadsheet formulas.',
      'PD-007: Fixed numerical root finder pole false positive (`1/(x-0.123)`) and missed tangent root (`(x-0.123)^2`).',
      'PD-008 & PD-018: Fixed swapped filename/content across 7 studio export buttons and upgraded HTML Presentation fidelity.',
      'CONT-005 & CONT-008: Fixed Android 10 WebView syntax error and Firefox persistent-storage startup hang.',
      'PD-010, PD-011, PD-012, PD-013, PD-019: Improved large-note paste responsiveness, eliminated 320px horizontal overflow, and labeled icon buttons.',
      'R-0005 & R-0007: Fixed synchronous optimistic settings updates for Flow Calendar Adaptive Text toggle and added pointer drag-to-resize on timed calendar events.',
    ],
    performanceAndSync: [
      'Added build-time `offline-manifest.json` precaching in Service Worker so lazy studio chunks load offline on first visit after installation.',
      'Deferred large-note word/paragraph counting and skipped forced textarea `scrollHeight` reflows above 12,000 characters.',
      'Added `serverId`, `syncEpoch`, per-blob transfer receipts, and manifest SHA-256 verification on ZIP and SQLite backups.',
    ],
    mobileAndUx: [
      'Added responsive `.dp-studio-split` and `.dp-studio-split-3` layouts stacking cleanly to 1 column at phone widths down to 320px.',
      'Added Server Security & Device Pairing UI, Release/Platform Readiness diagnostics, and Attachment Transfer Receipts in Settings.',
    ],
    storageAndData: [
      'Non-destructive additive Dexie v2 schema adding `drafts` table (`key, recordId, updatedAt`) while preserving `dayplana-v2`, `/data/dayplana.sqlite`, `dayplana_db`, and `com.dayplana.app`.',
      'Upgraded ZIP backup format to v3 with SHA-256 manifest verification (100% backward-compatible with v2 backups).',
    ],
    knownLimitations: [
      'Server authentication remains opt-in (setup mode) on existing uninitialized deployments until the owner enables a passphrase in Settings → 3-Mode Sync so existing LAN setups do not break on upgrade.',
      'Physical-device testing on Android Gboard/Samsung Keyboard, Android 10 hardware, iOS Safari, and Doze lock-screen notifications requires testing on your physical devices after deploying a new build.',
      'Independent third-party audit re-verification is still pending after these v4.1.0 developer repairs.',
    ],
  },
  {
    version: '4.0.0',
    date: '2026-11-24',
    title: 'Productivity, Mathematics, Creative Studios, Visual Workspace & Universal File Hub (Sections 26–39)',
    highlights: [
      '§26 Mathematical & Analytical Workspace: Standard calculator with fractions/memory/history/saved calculations, Scientific & Analytical Lab Mode (trig/hyperbolic/log/factorial/nPr/nCr, constants, custom variables & user functions, complex numbers, 2×2 & 3×3 matrix determinants, C₁V₁=C₂V₂ dilutions, % spike recovery, replicate %RSD), 2D & 3D Surface Graphing Calculator (simultaneous equations, parametric, polar, shaded inequalities, scatter + linear regression R², numerical derivatives, Simpson integration, roots, interactive sliders, rotated 3D wireframe), Currency Converter (live ECB/Frankfurter refresh with Live vs. Cached vs. Manual indicator + FX fee), and 23-category Universal Unit Converter + custom factor.',
      '§27 Integrated Spreadsheets: Multi-workbook, multi-sheet formula engine supporting cross-sheet refs (`Sheet2!A1`), named ranges, circular-reference `#CIRC!` detection, 25+ Excel formulas (`SUM`, `AVERAGE`, `COUNTIF`, `SUMIF`, `IF`, `AND`, `OR`, `XLOOKUP`, `MEDIAN`, `STDEV`, `PMT`, `NPV`, text & math), 6 built-in templates, Live Planaday Data Pull (Tasks, Lab Inventory, Diary, Game Entities), interactive SVG Charts (Column, Bar, Line, Area, Scatter, Pie), CSV/TSV import & export, Excel-compatible SpreadsheetML `.xls` export, and named version snapshots.',
      '§28 Presentation Creator: Unlimited presentations, custom themes & aspect ratios, drag-and-drop slide canvas (Text, Shapes, Tables, Equations, Code, Stickers, Blob Images, Planaday Note excerpts), slide transitions, speaker notes, full-screen Audience & Presenter View with live presentation timer, HTML slideshow & Print/PDF export.',
      '§29 Unlimited Hierarchical Notes: Upgraded NotesView with unlimited recursive nested sub-notes (`parentId`), expandable tree sidebar, clickable breadcrumb trails, cycle-safe reparenting, full subtree duplication, favorites & archive toggles while preserving cursor-safe IME editing.',
      '§30 & §38.2 Creative Projects & Custom Record Type Builder: Unlimited projects & subprojects with 8 templates, milestones & cross-module links, plus a user-defined Custom Record Schema Builder (text/number/dropdown/checkbox/rating/date/formula fields) with Table, List, and Gallery views.',
      '§31 Game Development Workspace: Multi-game versioning, GDD & Core Loops, Systems, Characters/Enemies/Bosses/Factions, interactive SVG Skill Trees with prerequisites, Items/Loot, Worlds/Lore, Game Logic, XP Progression & Stat Balancer with SVG curve, and Dev Progress tracker.',
      '§32 Book Writing & Story Studio: Series & Book organizer, reorderable Chapters, distraction-free IME-safe Manuscript Editor with word targets, Character DB with automatic chapter-appearance counts, Plot Arcs/Foreshadowing, Worldbuilding, read-only Story Continuity Checker (flags post-death character appearances, missing POVs & unresolved threads without silently altering text), and Markdown/Word `.doc`/Print-PDF export.',
      '§33 Universal Kanban Boards: Live Planaday Tasks & Chores sync board (moves real tasks in place with zero duplication!) plus unlimited custom boards with drag-and-drop, customizable collapsible columns, optional toggleable WIP limits, subtasks, comments & Board/List/Table views.',
      '§34 Infinite Whiteboard & Visual Workspace: Pan & zoom infinite canvas (`25%–300%`), snap grid, minimap, bookmarked canvas regions, freehand Pen/Highlighter/Marker/Eraser, Sticky Notes/Frames/Equations/Code/Stickers/Live Planaday Record cards, live-attached Diagram Connector Arrows, and SVG/Print-PDF export.',
      '§35 Sandboxed Code & Testing Studio: Multi-file projects, snippet library, line-number editor with Find/Replace & themes, strict client-side isolated Web Worker sandbox for JS/TS (shadowed network/storage globals, 2,000ms infinite-loop timeout), sandboxed HTML/CSS live preview (`sandbox=""`), automated Unit Test Runner (`solve(input)`), and syntax editing for external-toolchain languages (Python, C/C++, C#, Rust, Go, Java, SQL, Lua, Verse).',
      '§36 Camera, Photo Library & Non-Destructive Photo Editor: Camera capture, multi-photo import, drag/drop & clipboard paste, deduplicated SHA-256 blob storage, Albums/Favorites/Captions, non-destructive Canvas Editor (brightness/contrast/saturation/blur/filters/crop/rotate/flip/text/stickers + Before/After preview) that always saves edited copies while preserving originals intact.',
      '§37 Universal Document & File Hub + Expanded Global Search: Unified nested folder manager across all Planaday documents with Personal vs. Professional Lab separation and expanded Global Search routing to all new studios.',
    ],
    bugFixes: [
      'Protected all recursive note reparenting against parent-child cycles via descendant traversal guards.',
      'Enforced zero `eval` in mathematical & spreadsheet formula engines (pure recursive-descent parser) and strict Web Worker sandbox termination for user code.',
    ],
    performanceAndSync: [
      'Converted all heavy creative, math, office, visual, code, laboratory, physical planner, and reports modules to `React.lazy` + `<Suspense>` on-demand code-split chunks (`mathOffice`, `creativeStudios`, `visualCodeMedia`, `lab`, `digitalPlanner`).',
    ],
    mobileAndUx: [
      'Added a dedicated "Create & Math" group across Desktop Sidebar and Mobile Navigation Drawer, plus quick bottom-bar support for Calculator, Sheets, Kanban, Whiteboard, Photos & Files.',
    ],
    storageAndData: [
      '100% additive IndexedDB & SQLite record types (`calc_saved`, `spreadsheet`, `presentation`, `project`, `custom_schema`, `custom_entity`, `game_project`, `game_entity`, `book_project`, `book_chapter`, `book_entity`, `kanban_board`, `kanban_card`, `whiteboard`, `code_project`, `code_snippet`, `photo_asset`, `file_folder`) with zero destructive migrations and zero `localStorage`.',
    ],
    knownLimitations: [
      'Code Studio executes JavaScript and lightly stripped TypeScript inside a browser Web Worker sandbox and renders HTML/CSS inside a restricted `sandbox=""` iframe. Compiled/native languages (C, C++, C#, Python, Rust, Go, Java, SQL, Lua, Verse) are syntax-edited and downloadable for local compilers — Planaday never executes untrusted server-side code.',
      'Spreadsheet `.xls` export uses Excel-compatible SpreadsheetML 2003 XML (plus standard CSV/TSV), and Presentation exports standalone HTML slideshows & printable PDF rather than binary `.xlsx`/`.pptx` OOXML archives.',
      'Currency Converter refreshes live rates via `api.frankfurter.app` when online and transparently falls back to its built-in reference rate table or manual override when offline.',
      'Physical-device testing of camera capture, mobile soft-keyboard IME editing, and Doze lock-screen notifications must still be confirmed on your physical phone.',
    ],
  },
  {
    version: '3.0.0',
    date: '2026-11-24',
    title: 'Phases 3–10 Complete — Calendar Overhaul, Task Calendar, Quick Glance, Diary 1–10, Food History, Rich Notes, Lab Workspace, Physical Digital Planner & Reports',
    highlights: [
      'Phase 3 — Flow Calendar Overhaul: 12 zoom intervals from 1 minute to 4 hours + custom intervals, customizable major/minor horizontal gridlines, adaptive event text scaling, 7 overlap policies (including optional overlap prevention), visible hours window, multi-calendar layers, and optional calendar Ink/Stickers.',
      'Phase 3 — Tasks, Chores & Dedicated Intelligent Task Calendar: Drag-and-drop custom ordering, unlimited configurable Favorites, unfinished task carry-forward preserving creation age & reschedule counts, live Start/Pause task timer, distracted vs. undistracted duration logging, learned task-type averages, Preferred Daily End Time, and unlimited scheduling Contexts.',
      'Phase 4 — Today, Quick Glance, Diary & Food History: Dedicated Quick Glance dashboard + Quick Capture Inbox; Today Upcoming Important Items, unlimited scheduled Custom Daily Note Sections & inline meals/photos; Diary upgraded to 1–10 (and custom) scales across 11 wellness metrics, optional private Bathroom Tracker, custom categories, multi-photo album & trend charts; searchable Food History synced automatically from Today & Meal Planner.',
      'Phase 5 — Rich Notes, Anchored Decor, 6+ Clock Designs & 260+ Stickers: Per-note typography/colors/alignment/paper surfaces and paginated/2-page spread presentation modes; pixel-anchored Decorations with Above/Below text layering + Shape drawing tools (Line/Box/Oval/Pencil); 6 customizable Clock designs (Traditional/Minimal Analog, Digital, Retro LED, Modern Minimal, Decorative, Flip); 50+ new stickers including Laboratory & Science.',
      'Phase 6 — Workspace Customization & Schedule Layouts: Collapsible sidebar groups, Simple/Standard/Advanced creation modes, and Schedule-Based Automatic Workspace Switching with manual override.',
      'Phase 7 — Comprehensive Laboratory Management Workspace (15 Sub-Modules): Overview Dashboard, Samples & TAT, Subcontract Tracking, Lab Inventory, Purchasing & Reorders auto-linked to Lab Budget, Client-Specific Pricing Sheets & Reusable Templates with CSV/Print export, Method Research, Email Drafting, Lab Tasks, Lab Meetings auto-creating Lab Tasks, Calibration & QC with immutable revision preservation, Wet Chemistry vs. NIR Comparison (Bias, SD/SEP, RMSE, Pearson r, OLS slope/intercept, R², Scatter/Residual/Trend SVG charts), Work Hours & Breaks, and QMS/SOP/CAPA/PT/Training.',
      'Phase 8 — Physical-Style Digital Planner: Customizable Front/Back Covers, Spiral/Ring/Book/None binding, dynamic Left/Right Side Navigation Tabs & Top Bookmarks that shift automatically as you turn pages, Zoom, Special Pages (including interactive 50-state US Travel Map, calendars, contacts, goals, habits), Ink/Stickers & optional per-page live data sync.',
      'Phase 9–10 — Advanced Reports, Automatic Summaries & Optimization: Day/Week/Month/Quarter/Year/All/Custom date reports with prior-period comparisons, distracted vs. undistracted analytics, lab KPIs, End-of-Week/Month/Year digests, code-split Vite bundles (`lab`, `digitalPlanner`), and expanded Feature Directory.',
    ],
    bugFixes: [
      'Fixed Decoration shifting bug when sections expand or collapse by introducing fixed pixel canvas anchoring (`fixedPxX`/`fixedPxY`) alongside Relative %, Section, Object, and Text anchoring modes.',
      'Removed mandatory 3-favorite task restriction across both Tasks and Today Spread (now user-configurable: Unlimited, 3, 5, or 10).',
    ],
    performanceAndSync: [
      'Added dedicated Vite code-splitting chunks (`lab`, `digitalPlanner`) so the Laboratory Workspace and Physical Planner load cleanly without bloating initial startup.',
    ],
    mobileAndUx: [
      'Added Quick Glance, Physical Planner, Task Calendar, Laboratory Management, and Reports directly into the mobile navigation drawer and customizable 4-slot phone bottom bar.',
    ],
    storageAndData: [
      '100% additive backward-compatible IndexedDB & SQLite record types (`food_log`, `quick_capture`, `planner_book`, `lab_*`); zero destructive migrations and zero localStorage usage.',
    ],
    knownLimitations: [
      'Planaday’s Laboratory Management Workspace is an operational tracking and management aid and is NOT an accredited or regulatory-validated LIMS (e.g., ISO/IEC 17025 / 21 CFR Part 11).',
      'Observational Diary trends and Wet Chemistry vs. NIR statistical summaries do not establish medical conclusions or formal analytical method validation.',
      'Physical-device validation on Android Gboard/Samsung Keyboard and Doze lock-screen notifications must still be confirmed on your physical handset.',
    ],
  },
  {
    version: '2.1.0',
    date: '2026-11-24',
    title: 'Planaday Rebrand, Phase 1 Reliability & Sync Overhaul, Phase 2 Mobile & Editing Upgrade',
    highlights: [
      'Renamed application branding from Dayplana to Planaday across web, PWA, Android APK, Windows Desktop app, notifications, and exports while preserving 100% of existing IndexedDB, SQLite, Android package ID, and Docker volume data.',
      'Added 4 user-selectable Mobile Layout Modes (Adaptive Mobile, Portrait Only, Portrait & Landscape, and Desktop Pinch-to-Zoom Layout) plus Interface Scaling (80%–130%).',
      'Added live Synchronization & Storage Dashboard showing exact on-device IndexedDB vs. Docker/TrueNAS SQLite & blob paths, queue size, sync latency, and 1-click SQLite backup to TrueNAS.',
      'Added explicit Save button, Ctrl+S shortcut, live Save vs. Sync status badges, named manual Checkpoints, and line-by-line Version Diff viewer in Notes.',
      'Added inline editing for existing Tasks and Chores, Quiet Hours & vibration controls in Notification Settings, and this permanent in-app Changelog & What’s New viewer.',
    ],
    bugFixes: [
      'Fixed Notes cursor jumping to the bottom on mobile by replacing async-controlled textareas with synchronous IME-safe local draft buffering across Notes, Diary, Thought Inbox, and Today Spread.',
      'Fixed mobile autocorrect word duplication (Gboard / Samsung Keyboard) by guarding IME composition sessions (compositionstart/compositionend) and preventing stale Dexie live-query overwrites while typing.',
      'Fixed extended note-writing lag and crashes caused by per-keystroke IndexedDB writes, per-keystroke full-note revision snapshots, unbounded outbox duplication, overlapping sync requests, and stale ObjectURL cleanup closures.',
      'Fixed mobile horizontal overflow and cramped 110px editor columns in Notes, Recipes, and Weather cards by replacing hardcoded 2-column grids with responsive stacked panes and a mobile List ↔ Editor switcher.',
    ],
    performanceAndSync: [
      'Coalesced IndexedDB sync outbox operations by recordId so editing a note 2,000 times generates 1 queued operation instead of 2,000 full-note copies (plus automatic startup compaction for existing queues).',
      'Added strict in-flight sync mutex, 50-op chunked batch uploads, 1.5s debounced post-edit auto-sync, server-side batch deduplication, and keepalive/visibility flush when backgrounding.',
      'Added throttled note revisions (manual save, named checkpoints, blur, or 60s+ snapshots) so typing no longer hammers IndexedDB or overwrites real 25-step version history.',
    ],
    mobileAndUx: [
      'Added 4 selectable mobile layout modes including Desktop Layout with pinch-to-zoom viewport switching.',
      'Made textareas auto-expand cleanly on mobile, prevented keyboard overlap with scroll padding, and ensured full-width comfortable inputs across dialogs and forms.',
      'Separated local save status (Unsaved / Saving locally / Saved locally) from server sync status (Waiting for sync / Synchronizing / Fully synchronized / Sync failed).',
    ],
    storageAndData: [
      'Added GET /api/storage/info and POST /api/storage/backup endpoints plus automated daily SQLite VACUUM INTO backups to /data/blobs/db-backups so SQLite snapshots are preserved directly on TrueNAS alongside blobs.',
      'Verified zero breaking migrations: existing IndexedDB (dayplana-v2), SQLite (dayplana.sqlite), and Android package (com.dayplana.planner) upgrade seamlessly in place.',
    ],
    knownLimitations: [
      'Android lock-screen / closed-app notifications require the installed Planaday Android APK with notification & exact-alarm permissions granted (or Docker ntfy.sh relay); mobile browser PWAs cannot reliably wake a closed browser tab.',
      'Continuous background sync while an app is force-closed is restricted by Android Doze and iOS WebKit; Planaday persists every change locally in IndexedDB, attempts keepalive flush on backgrounding, and automatically resumes syncing upon foreground/network reconnect.',
      'Physical-device testing on Samsung Keyboard / Gboard / iOS Safari must still be validated on your actual handset after installing the new APK.',
    ],
  },
  {
    version: '2.0.0',
    date: '2026-11-23',
    title: 'Edition 2 Foundation — Offline-First Planner, LAN/Tailscale Sync, Alarms, Calendar & Custom Tabs',
    highlights: [
      'Unified offline-first IndexedDB + Blob store with self-hosted Docker SQLite sync server and automatic Primary LAN → Fallback Tailscale failover.',
      'Schedulable Smart Alarms (weekdays + specific dates) with 8 synthesized offline ringtones and custom MP3/WAV upload.',
      'Flow Calendar (Timeline, Month Grid, Agenda List), universal Sort & Filter bars, 120 offline Daily Facts, live Open-Meteo Weather, 88+ Diary/Thought prompts, in-tab settings drawers, and editable Custom Tab widgets.',
    ],
    bugFixes: [
      'Fixed Android cleartext LAN/Tailscale sync permissions and Electron /api/* JSON 404 handling.',
      'Replaced AbortSignal.timeout with universal timeout handling for older WebViews.',
    ],
    performanceAndSync: [
      'Added Connection Tester with latency & record-count diagnostics.',
    ],
    mobileAndUx: [
      'Added categorized mobile navigation drawer, customizable 4-slot bottom nav, and safe-area padding.',
    ],
    storageAndData: [
      'Zero localStorage for user data; full ZIP export/import and 30-day Trash with Undo/Redo.',
    ],
    knownLimitations: [
      'Initial release wrote directly to IndexedDB per keystroke in text editors (resolved in v2.1.0).',
    ],
  },
];
