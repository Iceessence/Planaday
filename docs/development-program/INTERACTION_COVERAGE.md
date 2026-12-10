# Interaction coverage

This record states what the application-wide runtime usability audit of Prompt 2.4.1A1 (OWNER-FIX-08) exercised and
what it did not. Defects it found are in the [defect inventory](DEFECT_INVENTORY.md). The audit is risk-based: it does
not run every combination of presentation, size, bar and state. This record lists the combinations that actually ran,
the categories each part covers, and the limits that remain. A clean audit does not mean the application has no
remaining defects.

Related records:

- [Defect inventory](DEFECT_INVENTORY.md)
- [Overlay and interaction policy](OVERLAY_POLICY.md)
- [Testing and verification](TESTING_AND_VERIFICATION.md)
- [Presentation coverage ledger](PRESENTATION_COVERAGE_LEDGER.md)

## Prompt 2.4.1A5 preservation (5.1.13)

The exact source `bb95c77` ran the protected interaction audit across 26 configurations. It completed 2,658 view runs and 14,809 checks with zero findings, including the `@notifications` workflow in all seven established configurations. A5 added three separate design-audit shards and did not change the protected interaction inventory, executable, notification coverage, or exclusions. [Native candidate 48567527388](https://github.com/Iceessence/Planaday/actions/runs/48567527388)

## Inventory, verified for 5.1.8

The owner's reference counts were historical. These are the counts of the 5.1.8 source.

| Item | Reference | 5.1.8 | Source |
|---|---|---|---|
| Routed views | 62 | 62 | `presentation-inventory.json` (`views`) |
| Layout modules | 59 | 59 | `src/core/layout/layoutModules.ts` |
| Nested workflow pieces | 441 | 445 (140 forms, 130 tabs, 62 actions, 57 sheets, 44 dialogs, 7 confirmations, 5 menus) | `presentation-inventory.json` (`totals`) |
| Presentations | 5 | 5 (Simple, Advanced, Phone, Game Menu, Computer) | `src/core/presentationMode.ts` |
| Settings placement containers | 10 | 10 | `src/core/layout/settingsPlacement.ts` |
| Registered settings | 124 | 125 (`time_suite.bar` added in 5.1.8) | [Registry inventory](REGISTRY_INVENTORY.md) |

The audit opens 61 of the 62 routed views. `custom_tab` shows a tab the user built, so it has no content until one
exists; its shell and Phone behavior are covered by `tests/shells24.test.tsx` and
`tests/phoneModeModules22.test.tsx`. Minimalist and Custom Mode are future assignments and are not
audited.

## The interaction audit

`npm run audit:interaction` ([script](../../scripts/interaction-audit.mjs)) serves a production build in headless
Chrome or Edge. Each configuration runs in its own browser context with disposable synthetic data, so nothing touches
a real database or server. CI runs it on every push to `main`, as three disjoint parallel shards that together run
the full set (`interaction-audit` in `build-apps.yml`). It fails on any finding. `--timezone <IANA zone>` runs the pages and
generates the fixture in that zone instead of the computer's; CI runners use UTC.

### Synthetic data

`scripts/interaction-audit-fixture.ts` writes the application's own built-in sample records, plus ten alarms (eight
switched on, two off, set hours away so none rings during a run). The sample alarm the workflow saves is set 12 hours
ahead for the same reason. Each record is copied twelve times, for 314
records. The copies make every list long enough to scroll. The alarms make the Alarms list long and make the Time
Suite bar show the next alarm. Modules without sample records show their empty states. From 5.1.12 every
time-sensitive record is placed relative to the audit's clock, so none of their notifications comes due during a run
([time-independent sample data](#time-independent-sample-data-and-notifications-5112-prompt-241a4)).

### Page probes (every routed view, every configuration)

[`interactionProbe.mjs`](../../scripts/lib/interactionProbe.mjs) scrolls each view through six positions and checks
by hit testing, which tests the element actually on top at a point:

| Probe | Finds |
|---|---|
| `sticky-gap` | A strip of scrolled content above a pinned header |
| `sticky-overpainted` | Content painting over a pinned header |
| `sticky-hidden` | A pinned row hidden under the shell |
| `bottom-obstructed`, `bottom-unreachable` | The last content or control covered by a floating button or shell bar, or beyond the end of the scroll |
| `excess-bottom-space` | Blank space at the end of a page |
| `horizontal-overflow` | A page wider than the window |
| `document-scroll-leak` | The document scrolling while `<main>` or a shell panel is the scroll container |
| `switch-wrapped` | A switch wrapped below its label |
| `runtime-exception` | An uncaught exception while the view loads, scrolls or runs its workflow |

The probe finds the real scroll container: the document, `<main>`, or a shell panel around `<main>` (Computer and Game
Menu). When a view cannot scroll, the report names any other scroller (`otherScrollers`), so a view the probe could
not exercise is visible rather than passing silently. Console errors are recorded per view for review. They are not
findings, because some report expected offline states.

### Interaction workflow (every routed view, in 12 configurations)

[`workflowProbe.mjs`](../../scripts/lib/workflowProbe.mjs) runs a workflow in each view:

1. **Create.** It finds the view's create control: a registered create action (`data-action`), then a New, Add or
   Create button. It counts the records first. If the control opened no editor, there are two other cases. A control
   that created a record at once (such as New Book) has its Undo checked (`undo-incomplete`). A control that is a form
   in the page (Finance's expense form), or that puts the focus in a text field in the page (a quick-add row, the
   Thoughts capture box, a field that is itself the control), gets steps 3 and 5 on that form, without the overlay
   checks. A form without a save button is submitted with Enter. A form that updates an existing record (Diary's
   entry for the day) creates nothing, so a new notification also counts as an effect.
2. **Editor.** It checks the editor that opens. The dialog must be inside the window or scroll itself, have an
   accessible name and take focus. No button of it may be covered by a shell bar, the floating button or a
   notification.
3. **Keyboard** (configurations up to 1024 px wide). It focuses the editor's first text field and emulates the
   on-screen keyboard over 42 % of the window. The field must stay in the visible area, and a modal dialog must fit
   above the keyboard.
4. **Back.** It presses Back. The editor must close, and the view must stay.
5. **Save and Undo.** It opens the editor again (or uses the form in the page), types a title and presses its save
   button, then counts records in the database. If the editor closed with nothing saved, that is `save-lost`. If it stayed open with nothing saved and
   no message, that is `save-no-effect`. If a form in the page answers with a message and marks another field that
   is still empty (Learning's answer), the audit fills that field and saves once more, as a person would. Where the
   notification offers Undo, it presses Undo, and every created record must be gone (`undo-incomplete`).
6. **Search.** Where the view has a search field, it searches for text that matches nothing, then clears the search.
   The full content must come back (`search-stale`). A combobox that searches its own suggestions, and any field of
   the create form, is a form field, not the view's search.

The keyboard is emulated through `window.visualViewport`. That is the signal Chromium gives on Android 15 and later,
where the keyboard overlays the WebView. Back is the same in-page step (`handleBack`) that Android's Back button
calls. **Neither establishes native keyboard, IME or Android lifecycle behavior.** That remains with the packaged
Android 17 acceptance and the owner's physical-device testing.

### Configurations

| Configuration | Presentation | Window | Mini player | Time Suite bar | Text | Settings pages | Workflow |
|---|---|---|---|---|---|---|---|
| `phone@412x915:bottom` | Phone | 412×915 | Shown | Shown | 100 % | Yes | Yes |
| `phone@412x915:topbar` | Phone | 412×915 | Hidden | Shown | 100 % | | |
| `phone@360x740:bottom` | Phone | 360×740 | Shown | Shown | 100 % | Yes | Yes |
| `phone@412x915:bottom:200` | Phone | 412×915 | Shown | Shown | 200 % | | |
| `advanced@412x915:bottom` | Advanced | 412×915 | Shown | Shown | 100 % | | |
| `advanced@1280x800:bottom` | Advanced | 1280×800 | Shown | Shown | 100 % | Yes | Yes |
| `advanced@1280x800:topbar` | Advanced | 1280×800 | Hidden | Shown | 100 % | | |
| `simple@412x915:bottom` | Simple | 412×915 | Shown | Shown | 100 % | | Yes |
| `game_menu@412x915:bottom` | Game Menu | 412×915 | Shown | Shown | 100 % | | |
| `game_menu@1280x800:bottom` | Game Menu | 1280×800 | Shown | Shown | 100 % | | Yes |
| `computer@1280x800:bottom` | Computer | 1280×800 | Shown | Shown | 100 % | Yes | |
| `computer@1920x1080:topbar` | Computer | 1920×1080 | Hidden | Shown | 100 % | | Yes |
| `phone@915x412:bottom` | Phone, landscape | 915×412 | Shown | Shown | 100 % | | Yes |
| `phone@320x640:bottom` | Phone | 320×640 | Shown | Shown | 100 % | | Yes |
| `phone@390x844:topbar:150` | Phone | 390×844 | Hidden | Shown | 150 % | | Yes |
| `phone@412x915:bottom:nobar` | Phone | 412×915 | Shown | Hidden | 100 % | | Yes |
| `advanced@768x1024:bottom` | Advanced, tablet portrait | 768×1024 | Shown | Shown | 100 % | | Yes |
| `advanced@1024x768:topbar` | Advanced, tablet landscape | 1024×768 | Hidden | Shown | 100 % | | |
| `computer@2560x1440:bottom` | Computer | 2560×1440 | Shown | Shown | 100 % | | |
| `computer@3840x2160:topbar` | Computer | 3840×2160 | Hidden | Shown | 100 % | | |
| `phone@412x915:bottom:mixed` | Phone shell; Calendar, Tasks and Time Suite in Advanced, Notes in Simple | 412×915 | Shown | Shown | 100 % | | Yes |
| `advanced@1280x800:bottom:mixed` | Advanced shell; Today, Chores and Time Suite in Phone, Tasks in Simple | 1280×800 | Shown | Shown | 100 % | | |
| `phone@430x932:bottom` | Phone | 430×932 | Shown | Shown | 100 % | | |
| `phone@480x1040:topbar` | Phone | 480×1040 | Hidden | Shown | 100 % | | |
| `computer@3440x1440:bottom` | Computer, ultrawide | 3440×1440 | Shown | Shown | 100 % | | |
| `phone@360x740:topbar:nobar` | Phone | 360×740 | Hidden | Hidden | 100 % | | |

`tests/interactionAuditMatrix241A1.test.ts` fails if any owner-listed width, text scale, landscape or tablet size,
presentation, mixed presentation, bar combination or CI shard goes missing.

### Owner-listed states

| State | How it is exercised | Limit |
|---|---|---|
| 320, 360, 390, 412, 430 and 480 px | Phone configurations above | Browser emulation, not a device |
| Tablet portrait and landscape, 768 and 1024 px | `advanced@768x1024`, `advanced@1024x768` | |
| 1280, 1920, 2560, 3440 and 3840 px | Advanced and Computer configurations | |
| Phone landscape | `phone@915x412:bottom` | |
| 150 % and 200 % text | `phone@390x844:topbar:150`, `phone@412x915:bottom:200` | Root font scaling. Android's own font scale is checked on the device. |
| Keyboard visible | Workflow step 3 in every workflow configuration up to 1024 px | Emulated visual viewport, not a native keyboard or IME |
| Native Back | Workflow step 4; `tests/phoneModeBack21.test.tsx` (order of Back steps, Android callback) | The Android bridge itself is checked on the device |
| Time Suite bar shown and hidden | All configurations show it, except the two `nobar` ones | |
| Mini player shown and hidden | `bottom` and `topbar` configurations | |
| Both persistent bars | Every `bottom` configuration without `nobar` | |
| Long content | 314 records; 130 alarms; long Settings pages | |
| Empty content | Modules without sample records; the no-match search in workflow step 6 | Not every module's empty state |
| Multiple overlays | `tests/phoneModeBack21.test.tsx` (topmost layer first, protected layers, unsaved changes), `tests/toastIntegration241A1.test.tsx` (notifications over sheets) | Not in the browser audit |

## Interaction categories

| Category | Browser audit | Automated tests |
|---|---|---|
| Navigation | Every view in turn in one session, including mixed presentations; Back in every workflow | `phoneModeBack21`, `calendarSettingsShell21`, `chronometerAndMobileNav`, `shells24` |
| Scrolling | Six scroll positions per view; pinned headers; nested scrollers | `overlayPolicy241A1`, `shellInsets21` |
| Header behavior | `sticky-gap`, `sticky-overpainted`, `sticky-hidden` | `overlayPolicy241A1` (Phone toolbar collapse) |
| Bottom navigation | `bottom-obstructed`, `bottom-unreachable`, `excess-bottom-space`; mini player shown and hidden | `shellInsets21`, `overlayPolicy241A1` |
| Forms | Editor placement, keyboard and save in every workflow | `formIntegration22`, `fieldsInput21`, `fieldErrorVisibility22`, `numericRegression22`, `imeEnterNav23` |
| Dropdowns | Not opened in the browser audit | `keyboardSelectors241A1` (search, filtering, custom input, keyboard fit) |
| Dialogs | Name, focus, placement, actions not covered, Back dismissal | `phoneModeBack21`, `designSystem241`, `draftPrivacy23` |
| Sheets | Height, keyboard and Back in Phone workflows | `keyboardInsets22`, `phoneModeBack21` |
| Popovers | Not opened in the browser audit | `keyboardSelectors241A1` (listbox placement) |
| Notifications | Save and Undo in every workflow; actions not covered by notifications | `toastManager241A1`, `toastIntegration241A1`, `notifications21`, `accessibilityNotifications23` |
| Buttons | Create and save in every view; duplicate writes counted by the record check | `toastIntegration241A1` (one write per tap), `formIntegration22` |
| Floating controls | `bottom-obstructed` against the floating button | `overlayPolicy241A1` (room reserved once) |
| Lists | Dense data in every list | `performance-benchmarks`, `scaleBenchmarks`, `dailyNotesScale`, `chorePerformance`, `musicPerformance110e` |
| Settings | All 59 module pages in four configurations | `settingsCoverage241`, `settingsPlacement241`, `settingsRecovery241`, `registry24` |
| Search | Workflow step 6 in every view with a search field | `human-audit-v5`, `v42-features` |
| Editing | Not edited in the browser audit | `draftPrivacy23`, `formIntegration22`, `distributedSyncDedupe`, `syncBatchIsolation20` |
| Deletion | Undo of a creation in every workflow | `scopedUndo241A1`, `restoreRecoveryUi`, `choreTombstoneRetention`, `alarmCancellationRegression` |
| Offline behavior | The whole audit runs with no server | `outboxNativeRecovery112`, `navidromeAndOfflineMusic`, `upgradeAndConnectionRecovery`, `alarmRecovery20` |
| Integrations | Not connected in the browser audit | `homeAssistantAndAutomations`, `smartHome111`, `connectionManagerPrompt110`, `integrationStreaming`, `aiAssistant` |
| Accessibility | Dialog names and focus; 150 % and 200 % text | `accessibilityNotifications23`, `designSystem241`, `keyboardSelectors241A1` |
| Performance | Runtime exceptions only | `inputPerformance23`, `performance-benchmarks`, `scaleBenchmarks`; the 5.1.8 performance comparison |
| Native behavior | Emulated keyboard and in-page Back only | `nativeAlarms`, `nativeAlarmLedger`, `alarmRecoveryDevice20`, `tests/native/*.java` in CI; packaged Android 17 acceptance; the owner's device testing |
| Visual consistency | `switch-wrapped`, `horizontal-overflow` | `designSystem241`, `redesignCoverage241`, `layoutComparisonLedger24` |

## Audit gaps found and corrected in A1-06

These were gaps in the verification, not application defects. Each one let a configuration pass without being
exercised.

| ID | Gap | Correction |
|---|---|---|
| V-A1-01 | In Computer with the bottom player, the content scrolls in a shell panel. The probe only looked at `<main>` and the document, so 91 of 120 view runs scrolled nothing and passed with no checks. This has been true since 5.1.7. | The probe uses the shell panel and names other scrollers. That exposed D-A1-020 and D-A1-021. |
| V-A1-02 | The fixture had no alarms. The Alarms list was empty and the Time Suite bar never appeared in any configuration. | Ten alarms in the fixture. The report counts the views where each bar was shown. |
| V-A1-03 | Only page geometry was checked; no view was interacted with. | The workflow above, in 12 configurations. That exposed D-A1-022. |
| V-A1-04 | A summary inside a closed `<details>` was treated as visible when it belonged to a nested `<details>`, a false `bottom-unreachable`. | Only a closed details' own summary is visible. |
| V-A1-05 | 430 px, 480 px, 3440 px, tablet sizes, 2560 and 3840 px, mixed presentations, the Time Suite bar hidden and neither bar were not in the matrix. | Added (see Configurations). |
| V-A1-06 | The recipes workflow measured before the editor handed off to its full editor, a false `save-lost` in 7 configurations. | The probe follows the hand-off before it measures. |
| V-A1-07 | A view whose create control opened no editor ended the workflow after Create, so forms in the page and direct creations were never saved, undone or tested with the keyboard. | The form and direct-creation steps in step 1. That exposed D-A1-023. |
| V-A1-08 | The search step took a suggestion combobox (such as "Search or create a room") for the view's search. | Comboboxes and fields of the create form are excluded. |
| V-A1-09 | In 16 views (and 3 more in some configurations) the create control only put the focus in a field in the page, or was itself a field, so nothing was saved, undone or tested with the keyboard. | Such a field and its form are used as the create form. That exposed D-A1-024. A form that asks for another empty field gets it filled and is saved again, so Learning's two-sided card is saved. |

## Software Updates in every configuration (5.1.9, maintenance 2.4.1A1-M1)

From 5.1.9 the audit also opens Settings → Software Updates (`#settings/updates`) in all 26 configurations: the Phone, Simple, Advanced, Game Menu, Computer and mixed-presentation shells, from 320 px phones to 3840 px desktops, at normal text size and at 150 % and 200 %, with touch emulation in configurations narrower than 700 px or lower than 500 px. It probes the page twice (`SETTINGS_CENTER_PAGES` in `scripts/interaction-audit.mjs`):

- `@settings-page:updates`: the page as it opens, with its status, the Personally Verified card and its buttons.
- `@settings-page:updates:sections`: the same page with its secondary sections open. These are update preferences (with "Show releases that never reached the AI Verified channel" turned on, so the release history lists every release, 46 at 5.1.9), the release history, the update history and the Mark as Personally Verified form with its notes field. A section that cannot be found is a `missing-control` finding. The audit then presses I Tested This Release Myself from a script. That press must be refused with "Only you can mark a release as Personally Verified", and the status must still read "not personally verified". Anything else is a `personal-verification-negative-control` finding.

Both probes apply the same checks as every other view: reachability of the lowest content and control, nothing hidden under the shell or mini player, pinned headers, horizontal overflow and touch-target rules. Before probing, the audit waits up to 10 s until nothing in the stage reports `aria-busy`. From 5.1.9 the Software Updates page reports itself busy while it checks, downloads or installs, so the audit judges the settled page. A page still busy after 10 s is probed as it is.

Why the wait was added: the first two-configuration trial run reported `bottom-unreachable` on `@settings-page:updates` in both configurations. Each configuration starts with an empty profile, so the page runs its first channel check when it opens, and the status card grew about 380 px when the signed channel arrived. That growth came after the probe had measured the scroll range. In the browser the page scrolls to its end once the check has finished. The finding came from measuring a page that was still changing, not from a layout fault, and the same layout with the check finished passed in the same run (`:sections`). The probe's checks are unchanged.

What the audit does not cover:
- The audit runs the browser build against the live signed channel. It shows the real 5.1.8 AI Verified report and notes when GitHub answers. Without network access the check fails and the page shows why, and that state is probed instead.
- The report of an offered update and the before-installing confirmation need a newer release than the build, which only the packaged in-app update tests reach.
- A person's real press of I Tested This Release Myself is never automated: the AI developer never creates a Personally Verified record.

These parts are covered by `tests/dualVerification241A1M1.test.tsx` (simple and advanced layouts, the report, trusted marking and revoking, the busy state) and by packaged acceptance.

**Results (5.1.9 source, local production build, 2026-12-07, concurrency 8, 11.4 minutes):** 26 configurations, 2,608 view runs, 11,687 checks and 1 finding. The 732 workflow runs in 12 configurations and 288 Settings page runs include `@settings-page:updates` in all 26 configurations (80 checks) and `:sections` in all 26 (139 checks).

The one finding was in `simple@412x915:bottom @settings-page:updates:sections`: `missing-control`, the option "Show releases that never reached the AI Verified channel" was not found. That option is Advanced-only by design: the page labels it "(advanced)" and does not show it in the Simple layout, where details stay hidden. The probe specification had required it everywhere. It now requires it in every presentation except Simple. In Simple the release history is probed with the AI Verified releases only (15 rows). The other checks are unchanged. Re-run of `simple@412x915:bottom` with the corrected specification: 124 view runs, 418 checks, 0 findings. A two-configuration run (`computer@1280x800:bottom`, `phone@320x640:bottom`) confirmed that the long history is exercised: the option ticked, all 46 releases listed, 0 findings. Every scripted confirmation was refused, with no record created, in all 26 configurations.

The 5.1.8 run had 2,556 view runs. The 52 more are the two Software Updates probes in each of the 26 configurations. The CI run of the release commit, in three shards, is the gate.

**CI gate (release commit `7f4f2cf`, [native run 47999863369](https://github.com/Iceessence/Planaday/actions/runs/47999863369), three shards):** 26 configurations, 2,608 view runs, 11,680 checks and 0 findings. Software Updates was probed in all 26 configurations as it opens (80 checks) and with its sections open (139 checks), with 46 release rows where the option exists and 15 in Simple, and the scripted confirmation was refused in all 26. The 7 fewer checks than the local run follow page heights, which differ between the Linux runner and Windows (fonts); view runs and findings per configuration are equal.

**Time-of-day dependence (found on the records commit `dd2bf9d`, [native run 48006546244](https://github.com/Iceessence/Planaday/actions/runs/48006546244)):** the Alarms workflow saves "Audit sample alarms" at the new-alarm default of 07:00, and alarm creation offers no Undo, so it stays in the configuration's profile. That run crossed 07:00 UTC, the alarm rang, and the two workflows probed at that moment (`simple@412x915:bottom` Quick Glance, `game_menu@1280x800:bottom` Calendar) measured the ringing-alarm dialog, which Back must not close, and reported `back-did-not-close`. Shard 3 also crossed 07:00 with no dialog probe in progress and reported 0 findings. The three shards ran 2,608 view runs and 11,660 checks. The application code was identical to `7f4f2cf`. Until the correction below, a run that crossed 07:00 in the runner's time zone could report these findings, and the views it probed after 07:00 in such a configuration ran with the alarm dialog open.

**Correction (December 8, 2026, owner-approved, test infrastructure only):** `fillAndSave` (`scripts/lib/workflowProbe.mjs`) now sets an editor's "Alarm time" 12 hours from now before saving, as the fixture's alarms are hours away, and reports whether the editor took the value. If it did not, the audit reports `audit-sample-alarm-time`. The Back check and every other check are unchanged. The audit also accepts `--timezone <IANA zone>`: it sets the pages' time zone (`Emulation.setTimezoneOverride`) and generates the fixture in that zone, so a local run can reproduce a CI run's time zone, and the report records the zone (`timeZone`). Verification:
- **Reproduced before the correction:** the audit with only `--timezone` added, in `America/Phoenix` across 07:00 there (14:00 UTC), three configurations. `game_menu@1280x800:bottom` reported `back-did-not-close` in All-in-One at 14:00:03 UTC, with the overlay "⏰ Audit sample alarms"; every configuration had saved its sample alarm "for 07:00".
- **After the correction, across 07:00 again:** the same three configurations in `America/Los_Angeles` across 07:00 there (15:00 UTC), from 14:57:30 to 15:04:05 UTC. All three were running at 15:00:00 (they finished at 15:02:01, 15:02:14 and 15:04:04). 384 view runs, 2,278 checks, 0 findings. Each sample alarm took a time 12 hours ahead (18:58, 18:58 and 19:00, `applied: true`), not 07:00.
- **Full audit with the correction, in UTC:** 26 configurations, 2,608 view runs, 11,710 checks, 0 findings. In all 12 workflow configurations the editor took the sample time, 12 hours ahead.
- `tests/interactionAuditSampleAlarm.test.ts` (3 tests): the time, a negative control for an editor that keeps its own time, and other editors' time fields left unchanged.

## Cleanup, controlled clock and deliberate ringing (5.1.10, Prompt 2.4.1A2)

### Cleanup

Every record the audit creates carries a marker: "Audit sample" for the interaction workflow, and "Audit ringing
alarm" for the ringing stage. After every workflow, the audit checks the profile for records and drafts with a marker.
This runs after a successful workflow, a failed one and an exception. If it finds any, it:

1. leaves the app for a page without it, so no screen holds the database open;
2. deletes each marked record (`sweepAuditSamples` in `scripts/lib/workflowProbe.mjs`), and puts back the fixture's
   own copy where a workflow edited a fixture record (the diary entry of the day);
3. removes the outbox, undo, search and other entries that refer to it;
4. restarts the app and checks again.

The temporary records the review found are covered: the sample alarm, the 25-minute sample timer (a running timer,
removed with its record, so it cannot expire during a later workflow), sample tasks, kanban cards, projects with their
tasks, and trips. Settings and local storage are reported, not changed. Anything left is an `audit-cleanup-incomplete`
finding. When the configuration is complete, an `@cleanup` result checks the whole profile once more.

The removed state is verified by reading the database again after the restart (`remaining` must be empty). This is
not an assumption that the deletion worked. `tests/interactionAuditCleanup241A2.test.ts` (19 tests) covers detection,
the sweep with its related stores, restoring an edited fixture record, and leaving settings alone, against the app's
store layout in fake IndexedDB.

### Controlled clock

`--clock <ISO instant>` shifts `Date` in every page and in the fixture generator. Without an offset, the time is
resolved in the `--timezone` zone, with daylight-saving gaps and repeats handled. A run can then start at a chosen
moment and run at the real rate. For example, `--clock 2026-12-08T06:58:30 --timezone America/Los_Angeles` crosses
07:00 on purpose. The report records `clock: { offsetMs, startedAt }`. From 5.1.12, without `--clock` the pages start
at 14:00 on the run day (`--clock now` keeps the real time), and the fixture is made for that start.

The shift covers `Date` only (see [known issues](KNOWN_ISSUES.md)). The unit tests in
`tests/timeDeterminism241A2.test.ts` (11 tests) cover these cases with a pinned time zone and no wall clock:

- the 07:00 boundary;
- midnight and the weekday change;
- a time-zone change;
- daylight-saving spring forward and autumn repeat in America and Europe;
- timer expiry and auto-repeat;
- recurring dates across daylight saving and the year end.

### Deliberate ringing (`@alarm-ring`)

The interaction workflow keeps its sample alarm 12 hours away, so it cannot ring by accident. Ringing is tested on
purpose instead, in one configuration of each live mode:

- `phone@412x915:bottom`
- `simple@412x915:bottom`
- `advanced@768x1024:bottom`
- `game_menu@1280x800:bottom`
- `computer@1920x1080:topbar`

In each one, the stage:

1. plants "Audit ringing alarm" at the next whole minute, at least 13 seconds ahead;
2. shifts the page clock so that the minute arrives within the wait, and restarts the app on Tasks;
3. waits for the ringing dialog;
4. presses Back and requires the dialog to stay open on the same view, because a ringing alarm is protected from Back;
5. dismisses the alarm and requires the dialog to close;
6. removes the alarm and checks that it is gone.

Each step has its own finding:

- `alarm-did-not-ring`
- `ringing-alarm-closed-by-back`
- `back-left-view`
- `ringing-alarm-no-dismiss`
- `ringing-alarm-not-dismissed`
- `audit-cleanup-incomplete`

These are not alarms set far in the future. The alarm actually rings, and the protected dialog is checked.

### Verification

On a quick run with the controlled clock at 06:58:30 in Los Angeles, Phone and Simple, the views Alarms, Timers, Diary,
Kanban, Quick Glance, Tasks, Projects and Travel:

- **Totals:** 99 view runs, 433 checks, 0 findings.
- **Cleanup:** every workflow's cleanup found and removed its records. This included the sample alarm (with its outbox
  and undo entries) and the running sample timer. Cleanup restored the edited diary entry, removed the sample project
  together with its sample task, and left `remaining` empty. `@cleanup` found nothing left.
- **Ringing:** the planted alarm rang at 07:00 (Simple) and 07:02 (Phone), 222 and 237 ms after the minute began. In
  both, Back left the dialog open on `#view/tasks`, Dismiss closed it, and the alarm was removed.

**Full local run of the 5.1.10 source** (production build, 26 configurations, concurrency 8, `--timezone UTC`,
2026-12-08 15:28–15:41 UTC; one run, nothing rerun or merged):

- **Totals:** 26 configurations, 2,625 view runs, 12,489 checks, 0 findings.
- **Cleanup:** 732 workflow runs in 12 workflow configurations were each followed by a cleanup check. 146 needed one,
  in 13 views (Alarms, Timers, Quick Glance, Task Calendar, Diary, Learning, Meals, People, Travel, Home Assets,
  Projects, Kanban, Spaces). They removed 311 records of 23 types with their outbox and undo entries, including all 12
  sample alarms and all 12 running sample timers, and restored the edited diary entry 12 times. `remaining` was empty
  after every one, and `@cleanup` found nothing left in all 12 configurations.
- **Ringing:** `@alarm-ring` passed in all five configurations. Each planted alarm rang 200–473 ms after its minute
  began, after a wait of about 10.5 s. Back left the dialog open on `#view/tasks`, Dismiss closed it, and the alarm
  was removed.

The CI run of the release commit is recorded in the [phase record](phases/02.md).

## Behavioral feature preservation (5.1.11, Prompt 2.4.1A3)

Prompt 2.4.1A3 changed no screen. The audit is unchanged. It still reaches every routed view that the behavioral
contracts name, and the contracts' tagged tests check what those views do. Reachability that a contract declares for a
presentation comes from the registries and is not discovered by the audit ([behavior preservation](BEHAVIOR_PRESERVATION.md)).

**Full local run of the 5.1.11 source** (production build, 26 configurations, `--timezone UTC`, 2026-12-09
02:01–02:29 UTC; one run, nothing rerun or merged): **2,625 view runs, 12,482 checks, 0 findings**. A cleanup that left
anything, a failed `@cleanup` and a failed `@alarm-ring` are findings, so none occurred. This run wrote no detailed
report, so the per-workflow cleanup counts are in the CI report of the release commit, recorded in the
[phase record](phases/02.md).

**CI gate (release commit `aa61b6a`, [native run 48215843068](https://github.com/Iceessence/Planaday/actions/runs/48215843068), three shards):** 26 configurations,
2,625 view runs, 12,438 checks and 0 findings. Each of 732 workflow runs was followed by a cleanup check; 146 needed one
and removed 311 records of 23 types, with 12 fixture restorations and nothing left. `@cleanup` was empty in all 12
workflow configurations, and `@alarm-ring` rang a planted alarm in all five layouts 252–589 ms after its minute. The
view runs and findings match the local run. The check total is 44 lower: as in earlier releases, check counts differ
slightly between the Linux runner and the development computer. Per-configuration counts were not compared.

## Time-independent sample data and notifications (5.1.12, Prompt 2.4.1A4)

**Owner authorization.** On December 9, 2026 the owner authorized a narrow correction of the protected audit
infrastructure for [D-A4-001](DEFECT_INVENTORY.md#d-a4-001-the-interaction-audits-result-depended-on-the-time-of-day-sample-reminders-came-due-during-the-run).
The authorization covers the test-environment defect and stronger notification checks only. It does not allow
weakening the audit, an obstruction check, a release gate, capability protection, a behavioral contract, a test or a
notification requirement. Nothing was weakened:

- Toasts are not ignored anywhere, and notifications stay on.
- No control, configuration, view or shard was removed or skipped.
- No threshold or timeout was changed.
- Every obstruction, clearance and ringing-alarm check is unchanged.

### Audit test time and quiet window

- **Test time.** The pages start at **14:00 on the run day** in the `--timezone` zone (`AUDIT_TEST_TIME`, on the
  controlled clock above). `--clock <instant>` chooses another start, and `--clock now` keeps the real time. A run gives
  the same result whatever the hour it is started at.
- **Placement relative to the clock.** The fixture generator places the time-sensitive sample records relative to the
  clock ([`scripts/lib/auditSchedule.ts`](../../scripts/lib/auditSchedule.ts)). It replays the application's per-minute
  notification check for every record: event reminders (recurring events included), the chore digest, chore reminders,
  alarms, medications, timers and automations.
  - The timed events move as one block, and the digest and each chore reminder time move, by the nearest quarter-hour
    that keeps every event on its day.
  - Nothing then comes due from 2 minutes before the start to 3 hours after (the quiet window). A shard takes about
    10 minutes.
  - At 14:00 nothing moves.
- **Refusals.** The generator refuses to write a fixture with anything still due in the window, and names the record.
  The fixture records its window. The audit refuses a fixture without one (made before 5.1.12), or one made for a
  start outside it.
- **The report.** It records `fixtureClock`: the window, what moved and by how much, and the nearest sample
  notification before and after the run.

**Time-dependent fixture records** (inventory, December 9, 2026):

| Source | Times in the fixture | How it is kept out of a run |
|---|---|---|
| Calendar events (sample and copies) | 08:30, 10:00 and 45-minute steps; some on other days | Moved as one block by quarter-hours; reminders replayed per minute |
| Chore digest | 09:00 (settings) | Moved by quarter-hours |
| Chore reminder times | none in the sample set | Moved one by one when present |
| Alarms | 4 to 20 hours after the start (`fixtureAlarms`) | Placed from the clock; verified |
| Medications, timers, automations | none in the sample set | Refused when due in the window |
| Workflow samples (alarm, timer) | 12 hours ahead; 25-minute timer | Created during the run; removed by cleanup |
| Deliberate ringing and notification stages | the next whole minute | Planted on purpose; removed and verified |

**Convention for new sample records.** A sample record that can show a notification must be scheduled through the
generator, never at a fixed time of day without placement. Add its notification rule to
`fixtureNotificationsBetween()` when it is a new kind. `tests/interactionAuditSchedule241A4.test.ts` fails when any
sample record is due in the quiet window at one of 18 instants, which include reminder times, 07:00, midnight and four
daylight-saving cases.

### Notification ledger

Every page records each in-app notification it shows, and each change of its text, in session storage
(`NOTIFICATION_RECORDER` in [`scripts/lib/notificationProbe.mjs`](../../scripts/lib/notificationProbe.mjs)). The audit
reads the ledger after each step:

- After start-up, every view, shell surface, Settings page and section, and module settings page: **any** notification
  is an `unexpected-notification` finding. The sample data produces none during a run, so whatever shows is either a
  fixture that came due or a defect.
- After each interaction workflow: a timed notification (a reminder, alarm, chore or timer, marked 🔔 or 🌙) is an
  `unexpected-notification` finding. The workflow's own results (saved, undone, deleted) are expected. The audit then
  dismisses what is left with each notification's own ✕, as a person would, and requires none to remain
  (`notification-not-dismissible`, `notification-cleanup-incomplete`).
- During `@alarm-ring`: only the planted alarm's own notification is expected.

### Notification stage (Prompt 2.4.1A4)

`@notifications` creates every kind of in-app notification on purpose and checks each one where people meet it. It
runs in seven configurations that cover the five presentations at phone, tablet and desktop widths:

- `phone@412x915:bottom`
- `phone@360x740:topbar:nobar`
- `simple@412x915:bottom`
- `advanced@768x1024:bottom`
- `advanced@1024x768:topbar`
- `game_menu@1280x800:bottom`
- `computer@1920x1080:topbar`

Every probe (`probeNotifications`) checks:

| Check | Finding |
|---|---|
| At most 1 routine and 1 alert notification on Phone; at most 2 elsewhere | `notifications-unbounded` |
| Announced by a status or alert region; danger by an alert | `notification-not-announced` |
| A labelled dismiss button | `notification-no-dismiss` |
| On screen | `notification-offscreen` |
| Each of its own buttons can be pressed | `notification-control-covered` |
| It covers no pinned control: the floating button, navigation, mini player, Time Suite bar, top bar | `notification-covers-control` |
| It covers no action of an open dialog or sheet (Save, Cancel, Dismiss, Snooze) | `notification-covers-dialog-action` |
| It does not cover the field being typed in | `notification-covers-input` |

Content scrolled under a notification is reported as temporary, not as a finding: a notification leaves by itself
within 9 seconds and can be dismissed at once.

The stage:

1. **Plants** an alarm, an event reminder, a chore reminder and a running timer, all due at the next whole minute
   (marked "Audit notification"). It also plants an event whose reminder comes a minute later. Each event starts 15
   minutes after its reminder, on the next day when that is after midnight, as a person's would. If the audit's clock
   is in the hour the clocks repeat, the minute moves past it, so every planted time names one instant. Then the stage
   sets the page clock just before that minute and restarts the app on Tasks.
2. **Ringing alarm.** Checks that the ringing dialog's Dismiss and Snooze are not covered by the notifications above
   it, probes, and dismisses the alarm.
3. **Event, chore and timer notifications.** Each must be an alert. Each is probed and dismissed with its own ✕.
4. **Completions in quick succession**, in Tasks and then in Today. The stage opens each view by its address and checks
   by the page title that it shows; the app changes views without changing the address, and dismissing the alarm opens
   Today. It completes three tasks 150 ms apart. There must be one notification with the count, and its Undo must
   reopen exactly those three. The notification must leave by itself within 11 seconds.
5. **An error.** Imports a file that is not a layout profile: a critical danger notification, probed. Importing it
   again must update that notification, not add a second (`notification-repeated`).
6. **Negative controls** (the checks must still fail):
   - the notification is placed over the lowest pinned control, and the probe must report it;
   - it is made to cover the window, and the bottom-obstruction check must report the notification by name.
7. **The editor.** Opens the task editor with the on-screen keyboard emulated, and waits there for the second reminder.
   The probe checks the focused field and the sheet actions, and the overlay check checks the sheet's actions.
8. **Cleanup.** Resets the clock, removes every planted record, and dismisses every notification. Nothing may remain.

Missing steps are findings too (`notification-stage-incomplete`, `notification-not-shown`, `notification-no-undo`,
`notification-undo-incomplete`, `notification-not-coalesced`, `notification-did-not-expire`,
`notification-negative-control`, `notification-repeated`).

The stage found four application defects, all fixed in 5.1.12:

- [D-A4-003](DEFECT_INVENTORY.md#d-a4-003-a-notification-shown-over-an-open-dialog-or-sheet-could-not-be-dismissed-or-undone):
  a notification over an open dialog could not be dismissed or undone;
- [D-A4-004](DEFECT_INVENTORY.md#d-a4-004-with-the-on-screen-keyboard-open-a-notification-could-cover-the-field-being-typed-in):
  with the keyboard open, a notification could cover the field being typed in;
- [D-A4-005](DEFECT_INVENTORY.md#d-a4-005-some-completion-controls-completed-silently-and-broke-the-merged-undo-of-the-completions-around-them):
  some completion controls completed silently and broke the merged Undo of the completions around them;
- [D-A4-006](DEFECT_INVENTORY.md#d-a4-006-event-and-chore-reminders-due-at-the-first-minute-of-a-day-never-came-and-event-reminders-around-midnight-and-clock-changes-were-missed):
  run with its clock at 23:59, reminders due at 00:00 never came.

### Verification

- **Unit tests.** `tests/interactionAuditSchedule241A4.test.ts` (24) covers the schedule, the quiet window and the
  refusals at 18 instants. `tests/notificationUsability241A4.test.tsx` (9) covers D-A4-003 to D-A4-005, the ledger
  and the cleanup. `tests/eventReminders241A4.test.ts` (9) covers D-A4-006.
- **Before and after.** At the six reminder times from 08:14:40 to 11:59:40 UTC, the audit before the correction failed
  every run and the corrected audit passed every run. It also passed at 06:59:30, at 00:00:30 and on both clock-change
  days. At 23:59 it found D-A4-006. The table is in
  [D-A4-001](DEFECT_INVENTORY.md#d-a4-001-the-interaction-audits-result-depended-on-the-time-of-day-sample-reminders-came-due-during-the-run).
- **The stage on the 5.1.12 source.** The seven notification configurations, with `--views tasks`, passed with 0
  findings (110 view runs, 1,966–1,968 checks each) at:
  - 14:00 UTC;
  - 23:58:30 and 23:59:00 UTC (reminders at 23:59 for an event after midnight, and at 00:00);
  - Los Angeles 01:20 in the repeated hour (the stage moved its minute to 02:00);
  - Berlin 01:59:30 across the skipped hour.

  In each: the alarm rang; the event, chore and timer notifications came and were dismissed. Three completions gave
  "3 tasks completed" in Tasks and in Today, and Undo reopened exactly those three. The repeated error showed once.
  Both negative controls fired. The editor reminder came with the keyboard up, and cleanup left nothing.
- **Negative controls.** A fixture made the old way with a forged quiet window failed with 13 findings. The pre-fix
  build failed the stage with 25. Each is described in D-A4-001.

**CI gate (release commit `cdb2cc9`, [native run 48363599135](https://github.com/Iceessence/Planaday/actions/runs/48363599135), three shards):** 26 configurations,
2,658 view runs, 14,810 checks and 0 findings at the fixed audit time of 14:00, with the fixture's quiet window 13:58–17:00.
Each of 732 workflow runs was followed by a cleanup check; 146 needed one and removed 311 records, with 12 fixture
restorations and nothing left. `@alarm-ring` passed in all five layouts and `@notifications` in all seven
configurations, each removing its five records. The local run of the release tree had 14,814 checks; as in earlier
releases, check counts differ slightly between the Linux runner and the development computer.

## Not exercised

- Native Android keyboard, IME composition, predictive Back animation, notification permissions and app lifecycle
  (pause, resume, process death). These are covered by the native tests in CI, the packaged Android 17 acceptance and
  the owner's physical-device testing, which is pending after publication.
- Windows-specific window chrome, high-contrast themes and system text scaling.
- Opening every dropdown, popover and menu in the browser. These are covered by unit tests only. A create control that
  opens a menu (Home, Media, and Today and All-in-One in some layouts) is found but not followed.
- Creation that needs a camera or file picker (Receipts, Scanner), a template list (Spreadsheets), or that starts a
  timer or stopwatch (state, not a record). The audit reports these views without a save step.
- Editing an existing record, and deleting one through its own control, in every module. These are covered by unit
  tests for the shared repository and for the modules listed above, not for every module.
- Integrations with a live service. The audit runs offline.
- Every combination of presentation, size, bar and state. The matrix is risk-based and Phone-first.
- A warning-tone notification generated in the browser. A warning is a routine notification with a status role; only
  its colour differs. It uses the same stack, limit and placement as the routine notifications the stage generates and
  probes ("Alarm dismissed…", "Undone: …"). No warning can be triggered reliably offline. A toast manager test checks
  that a warning is not merged into a success count.
- Medication reminders and scheduled automations in the stage. The sample data has none; the schedule tests refuse a
  fixture with one due during a run, and D-A4-006 covers their day as of the check.
- Operating-system notifications drawn by Android or Windows. They cannot cover the page; the Time Suite bar, their
  in-app counterpart, is protected in the stage. Physical-device testing is pending.

## Results

Final local run of the 5.1.8 source, 2026-12-07: production build, 26 configurations, concurrency 8, about 11 minutes. Every result below is from this one run; nothing was rerun or merged. The CI run of the release commit, in three shards, is the gate.

| Measure | Result |
| --- | --- |
| Configurations | 26 |
| View runs (page probes, Settings pages, workflows, Game Menu hub) | 2556 |
| Checks | 11495 |
| Findings | 0 |
| Workflow configurations | 12 (732 workflow runs over 61 views) |
| Workflow runs by create kind | 147 editor overlays, 188 forms in the page, 89 direct creations, 111 with a create control the audit cannot follow (see Not exercised), 197 with no create control |
| Settings Center page runs | 236 |

The gate is the CI run of the release commit `47213b6` ([run 47916666723](https://github.com/Iceessence/Planaday/actions/runs/47916666723), three shards): 26 configurations, 2,556 view runs, 11,453 checks and 0 findings. Each configuration has the same view runs and findings as the local run. The checks differ by a few in most configurations (from −21 to +22) because the Linux runner draws pages at slightly different heights. The superseded candidate `a126b27` had the same totals in CI.

Defects found by this audit and fixed before the run: D-A1-018 (remaining switch rows), D-A1-020, D-A1-021, D-A1-022, D-A1-023 and D-A1-024 ([defect inventory](DEFECT_INVENTORY.md)). Four earlier full runs are superseded by this one. The first had 2 findings (`keyboard-field-hidden` in Finance at Simple 412 × 915 and Advanced 768 × 1024). The first attempt at the fix revealed the field but left both findings, because the content area had no room to scroll; the second part of the fix gives it that room. The second run had 0 findings, but in 16 views the create control only focused a field in the page, so nothing was saved there (V-A1-09). With that step added, a targeted run found D-A1-024 in Learning and two misreads by the probe: it did not recognize the Capture Entry button in Thoughts, and Save Diary updates the day's entry instead of creating one. Both misreads were corrected in the probe, not by relaxing a check. A third full run had 0 findings, but Learning saved nothing, because the probe filled only the question and the form then asked for the answer. The probe now completes a field the form marks as empty and saves again. A fourth full run then had 0 findings with every workflow completing. The start-up fix (shell insets and the Phone toolbar collapse measured once after each render, [performance](PERFORMANCE_BASELINE.md)) changed when the shell measures, so the audit ran again on the final source, and this run is the result. Its per-view results equal the fourth run's. Check counts differ between runs only in Phone 390 × 844 at 150 % text (666, 669 and 656 in the last three runs). There the pages are slightly taller or shorter from run to run (Tasks scrolled 607 px, then 576 px), and the number of scroll positions checked follows the page height. The fixture is generated for the day of the run, and the Time Suite bar shows the current countdowns.

### Workflow results per view

Counts are out of the 12 workflow configurations. **Create** names the action the audit used. **Editor** counts runs where it opened an editor overlay, **Form** runs where the create control was a form in the page, and **Direct** runs where the control created a record at once. **Keyboard** counts runs where the editor or form had a text field and the emulated keyboard kept it visible (the keyboard step runs at widths up to 1024 px). **Back** counts runs where Back closed the editor and stayed on the view. **Saved** counts saves that added a record. **Undo** counts creations whose notification offered Undo; every Undo the audit pressed removed all it created. A dash means the step does not apply. A missing Undo is not a finding: alarms, people and meals do not offer Undo for creation, and each creation is still reversible by deletion.

| View | Create | Editor | Form | Direct | Keyboard | Back | Saved | Undo | Search | Findings |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| ai_assistant | — | — | — | — | — | — | — | — | — | 0 |
| alarms | 12/12 `time.createAlarm` | 12 | — | — | 9/9 | 12/12 | 12/12 | 0/12 | 12/12 | 0 |
| all_in_one | 12/12 `today.quickAdd, name` | 7 | — | — | 7/7 | 7/7 | 7/7 | 7/7 | 4/4 | 0 |
| automations | 7/12 `name` | 7 | — | — | 7/7 | 7/7 | 7/7 | 7/7 | — | 0 |
| book_writing | 12/12 `name` | — | — | 12 | — | — | — | 0/12 | — | 0 |
| calculator | — | — | — | — | — | — | — | — | — | 0 |
| calendar | 12/12 `calendar.createEvent` | 12 | — | — | 9/9 | 12/12 | 12/12 | 12/12 | 4/4 | 0 |
| chores | 12/12 `chores.create` | 7 | 5 | — | 9/9 | 7/7 | 12/12 | 12/12 | 5/5 | 0 |
| clock | — | — | — | — | — | — | — | — | — | 0 |
| code_studio | 12/12 `code_studio.create` | — | — | 12 | — | — | — | 0/12 | — | 0 |
| countdown | 12/12 `countdown.create` | — | 12 | — | 9/9 | — | 12/12 | 12/12 | — | 0 |
| diary | 12/12 `diary.write` | — | 12 | — | 9/9 | — | 0/12 | — | 12/12 | 0 |
| digital_planner | — | — | — | — | — | — | — | — | — | 0 |
| events | 12/12 `events.create` | — | 12 | — | 9/9 | — | 12/12 | 12/12 | — | 0 |
| files | 12/12 `name` | — | — | — | — | — | — | — | — | 0 |
| finance | 12/12 `finance.createExpense` | 7 | 5 | — | 9/9 | 7/7 | 12/12 | 12/12 | 0/12 | 0 |
| game_dev | 12/12 `name` | — | — | 12 | — | — | — | 0/12 | — | 0 |
| goals | 12/12 `goals.create` | 7 | 5 | — | 9/9 | 7/7 | 12/12 | 12/12 | 5/5 | 0 |
| guide | — | — | — | — | — | — | — | — | 12/12 | 0 |
| habits | 12/12 `habits.create` | 7 | 5 | — | 9/9 | 7/7 | 12/12 | 12/12 | 5/5 | 0 |
| health | 12/12 `health.addMedication` | 7 | 5 | — | 9/9 | 7/7 | 12/12 | 12/12 | 0/5 | 0 |
| history | — | — | — | — | — | — | — | — | 12/12 | 0 |
| home | 12/12 `name` | — | — | — | — | — | — | — | — | 0 |
| home_assets | 12/12 `home_assets.create` | — | 12 | — | 9/9 | — | 12/12 | 0/12 | — | 0 |
| household | 12/12 `household.addMember` | 7 | 5 | — | 9/9 | 7/7 | 12/12 | 12/12 | — | 0 |
| insights | — | — | — | — | — | — | — | — | — | 0 |
| kanban | 12/12 `kanban.createCard` | — | 12 | — | 9/9 | — | 12/12 | 0/12 | — | 0 |
| lab | — | — | — | — | — | — | — | — | — | 0 |
| learning | 12/12 `learning.createCard` | — | 12 | — | 9/9 | — | 12/12 | 0/12 | — | 0 |
| meals | 12/12 `meals.log, name` | 7 | — | 5 | 7/7 | 7/7 | 7/7 | 5/12 | — | 0 |
| media | 12/12 `name` | — | — | — | — | — | — | — | — | 0 |
| music | — | — | — | — | — | — | — | — | 0/12 | 0 |
| notes | 12/12 `notes.create` | — | — | 12 | — | — | — | 12/12 | 12/12 | 0 |
| pantry | 12/12 `pantry.add` | 7 | 5 | — | 9/9 | 7/7 | 12/12 | 12/12 | 5/5 | 0 |
| pdf_studio | 12/12 `name` | — | — | 12 | — | — | — | 0/12 | — | 0 |
| people | 12/12 `people.create` | 7 | 5 | — | 9/9 | 7/7 | 12/12 | 0/12 | — | 0 |
| photo_studio | — | — | — | — | — | — | — | — | — | 0 |
| planner | 12/12 `name` | — | — | — | — | — | — | — | — | 0 |
| presentations | 12/12 `presentations.create` | — | — | 12 | — | — | — | 0/12 | — | 0 |
| projects | 12/12 `projects.create` | — | 12 | — | 9/9 | — | 12/12 | 0/12 | 12/12 | 0 |
| quick_glance | 12/12 `name` | — | 12 | — | 9/9 | — | 12/12 | 0/12 | — | 0 |
| receipts | 12/12 `receipts.create` | — | — | — | — | — | — | — | — | 0 |
| recipes | 12/12 `recipes.create` | 12 | — | — | 9/9 | 12/12 | 7/12 | 7/7 | 5/5 | 0 |
| reports | — | — | — | — | — | — | — | — | — | 0 |
| rituals | — | — | — | — | — | — | — | — | — | 0 |
| scanner | 12/12 `scanner.scan` | — | — | — | — | — | — | — | — | 0 |
| settings | — | — | — | — | — | — | — | — | 12/12 | 0 |
| shared | — | — | — | — | — | — | — | — | — | 0 |
| shopping | 12/12 `shopping.add` | 7 | 5 | — | 9/9 | 7/7 | 12/12 | 12/12 | 0/5 | 0 |
| smart_home | — | — | — | — | — | — | — | — | — | 0 |
| spaces | 12/12 `name` | 7 | — | — | 7/7 | 7/7 | 7/7 | 0/7 | — | 0 |
| spreadsheets | 12/12 `spreadsheets.create` | — | — | — | — | — | — | — | — | 0 |
| stopwatch | 12/12 `name` | — | — | — | — | — | — | — | — | 0 |
| task_calendar | 12/12 `task_calendar.scheduleTask` | — | 12 | — | 9/9 | — | 12/12 | 0/12 | — | 0 |
| tasks | 12/12 `tasks.create` | 6 | 6 | — | 9/9 | 6/6 | 12/12 | 12/12 | 6/6 | 0 |
| thoughts | 12/12 `thoughts.capture` | — | 12 | — | 9/9 | — | 12/12 | 12/12 | 5/5 | 0 |
| timers | 12/12 `time.startTimer` | — | 12 | — | 9/9 | — | 12/12 | 0/12 | — | 0 |
| today | 12/12 `today.quickAdd, name` | 7 | — | — | 7/7 | 7/7 | 7/7 | 7/7 | 4/4 | 0 |
| trash | — | — | — | — | — | — | — | — | 12/12 | 0 |
| travel | 12/12 `travel.createTrip` | 7 | 5 | — | 9/9 | 7/7 | 12/12 | 0/12 | — | 0 |
| whiteboard | 12/12 `whiteboard.create` | — | — | 12 | — | — | — | 0/12 | — | 0 |
