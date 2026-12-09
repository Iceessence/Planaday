# Defect inventory

This is the durable record of defects found by runtime audits (Prompt 2.4.1A1, OWNER-FIX-08, OWNER-FIX-09, maintenance 2.4.1A1-M1, Prompt 2.4.1A2 and Prompt 2.4.1A3) and of
how each one was corrected. Add new audit findings here with the next free identifier. Never reuse or renumber an
identifier.

Related records:

- [Overlay and interaction policy](OVERLAY_POLICY.md)
- [Input controls](INPUT_CONTROLS.md)
- [In-app notifications](IN_APP_NOTIFICATIONS.md)
- [Alarm pins and the Time Suite bar](ALARM_PINS_AND_TIME_BAR.md)
- [Interaction coverage](INTERACTION_COVERAGE.md)

## Severity scale

| Severity | Meaning |
|---|---|
| S1 Critical | Data loss, a security problem or application corruption |
| S2 Major | A workflow that is unusable or inaccessible |
| S3 Significant | A functional or interaction regression with a workaround |
| S4 Minor | A visual or usability issue |
| S5 Cosmetic | A cosmetic improvement or future design preference |

An unresolved S1, S2 or S3 defect blocks release acceptance. "Fixed" means the correction is in the source, a
regression test covers it, and the verification named in the entry passed. Physical-device confirmation on Android 17
is the owner's step after publication. It is listed separately and never claimed.

## Summary

| ID | Defect | Module | Presentation | Severity | Status |
|---|---|---|---|---|---|
| D-A1-001 | Page decorations painted over the pinned Phone toolbar | Today | Phone | S3 | Fixed |
| D-A1-002 | Scrolled content showed in a strip above every pinned header | All with pinned headers | All with a content scroller | S3 | Fixed |
| D-A1-003 | Pinned module toolbar hid under the sticky top bar | Several | Phone, Advanced | S3 | Fixed |
| D-A1-004 | Pinned Today header covered about a sixth of a phone screen | Today | Phone | S3 | Fixed |
| D-A1-005 | Settings section heading hid under the top bar | Settings | Advanced, Computer | S3 | Fixed |
| D-A1-006 | All-in-One jump bar overlapped embedded module toolbars | All-in-One | All | S3 | Fixed |
| D-A1-007 | Game Menu hub columns pinned at a guessed offset | Game Menu hub | Game Menu | S4 | Fixed |
| D-A1-008 | Notes list was a scroll box inside the scrolling page on a phone | Notes | Phone | S3 | Fixed |
| D-A1-009 | About 300 px of blank space at the end of Calendar and Alarms | Calendar, Alarms | Phone | S4 | Fixed |
| D-A1-010 | Room for the floating button reserved twice with the bottom player | All with a floating button | Phone | S4 | Fixed |
| D-A1-011 | Android suggestion popup covered the field and the keyboard | Calendar and 18 other lists | Phone, Android | S2 | Fixed |
| D-A1-012 | Repeated completions stacked identical notifications over the list | Tasks and other completions | All | S3 | Fixed |
| D-A1-013 | A notification's Undo could revert a different, newer change | All undoable actions | All | S2 | Fixed |
| D-A1-014 | Completing a task was announced as "Updated" | Tasks, Today, Home, Chores | All | S4 | Fixed |
| D-A1-015 | Notifications covered the floating button and sheet actions | Shell | Phone | S3 | Fixed |
| D-A1-016 | A link to a setting inside a module panel did not show that setting | Settings Center | All | S4 | Fixed |
| D-A1-017 | With the bottom player, the whole shell could scroll away | Shell (seen in Clock & Alarms settings) | All with the bottom player | S3 | Fixed |
| D-A1-018 | Label and switch rows wrapped inconsistently on a phone | Time Suite settings, alarm editor | Phone | S4 | Fixed |
| D-A1-019 | The Time Suite bar could not be turned off, and nothing could be pinned to it | Shell, Alarms | All | S4 | Fixed (OWNER-FIX-04 to OWNER-FIX-07) |
| D-A1-020 | With the bottom player, a strip of scrolled content showed above pinned headers in Computer | Settings Center, All-in-One and every pinned header | Computer (and Game Menu where its panel scrolls) | S3 | Fixed |
| D-A1-021 | With the bottom player, the whole Computer shell could scroll away | Settings Center, Music | Computer, Game Menu | S3 | Fixed |
| D-A1-022 | Undo after adding a chore left behind the room it had created | Chores | All | S4 | Fixed |
| D-A1-023 | The keyboard could cover a field typed into in the page | Finance (any in-page form low on the screen) | Simple, Advanced and other presentations at phone and tablet widths | S3 | Fixed |
| D-A1-024 | "Add Review Card" with one side empty did nothing and said nothing | Learning | All | S4 | Fixed |
| D-A1-025 | View alarm from a closed planner opened the start-up view instead of the alarm | Alarms (pinned notifications, upcoming summary) | Android | S3 | Fixed |
| D-A1-026 | Scrolled form content showed in a strip under the Save and Cancel bar of a sheet | Every sheet with a footer | Phone-width layouts on Android | S4 | Fixed |
| D-M1-001 | Automatic installation on Windows did not wait for a ringing alarm or unsaved work | Settings → Software Updates (automatic installation) | Windows | S2 | Fixed |
| D-M1-002 | Software Updates rendered a third time after opening | Settings → Software Updates | All | S4 | Fixed |
| D-A2-001 | An alarm set inside the hour skipped by a daylight-saving change did not ring in the app that day | Alarms (in-app ringing check) | All | S3 | Fixed |
| D-A2-002 | The push CI of every records commit after a promotion failed its capability gate | Release policy gate (CI) | Not applicable | S4 | Fixed; takes effect when 5.1.10 is the Verified baseline |
| D-A2-003 | Automatic installation is skipped when Software Updates opens during start-up | Software Updates (Windows) | All | S3 | Fixed in 5.1.11 |
| D-A3-001 | The Windows CI job failed a scale budget when other test files loaded the runner | CI test jobs | Not applicable | S4 | Fixed in the 5.1.11 release source |
| D-A3-002 | Automatic downloads on Windows wait for Wi-Fi when the connection type is unknown | Software Updates (Windows) | All | S3 | Open; assigned to 2.4.1A4 (5.1.12) as A3-FIX-1 |
| D-A3-003 | A pinned-alarm test compared a "past" snooze with a later clock reading | Tests (alarm pins) | Not applicable | S4 | Fixed in the 5.1.11 records commit `05c6ab6` (test only); its push CI passed |

## Entries

Every entry uses the same fields. Each one reports "None" for security implications unless it says otherwise.

### D-A1-001 Page decorations painted over the pinned Phone toolbar

- **Where:** Today; Phone; every platform.
- **Reproduction:** Phone presentation, Today with page decorations, scroll down.
- **Actual:** Decorations scrolled over the pinned toolbar and covered its controls.
- **Expected:** Pinned headers stay above all scrolled content.
- **Root cause:** Decoration controls used a z-index of 15 in the same stacking context as the pinned toolbar's z-index
  of 3. Decorations also carried an unbounded per-item z-index.
- **Shared component:** Yes, the page decoration overlay.
- **Severity and impact:** S3. Toolbar buttons could not be reached while scrolled.
- **Data loss:** None.
- **Verification gap:** The 5.1.7 matrix rendered views at rest and never scrolled them.
- **Correction:** Overlay policy rule 4 isolates module content in its own stacking context below shell layers
  (`src/styles/layers.css`). Decoration z-index is bounded.
- **Regression tests:** `tests/overlayPolicy241A1.test.ts`; the interaction audit probe `sticky-overpainted`.
- **Evidence:** The interaction audit found 48 `sticky-overpainted` findings on 5.1.7 and 0 after the fix.
- **Status:** Fixed (commit "shared overlay and sticky policy…").

### D-A1-002 Scrolled content showed in a strip above every pinned header

- **Where:** Every module with a pinned header, wherever `<main>` is the scroll container (bottom mini player).
- **Reproduction:** Bottom mini player, scroll any module with a pinned header.
- **Actual:** A 10 px strip above the header showed content scrolling past.
- **Expected:** The header meets the top of the scroll area.
- **Root cause:** Sticky offsets were measured inside the scroll container's top padding.
- **Shared component:** Yes, the shell content area.
- **Severity and impact:** S3. Distracting, and text appeared cut through.
- **Data loss:** None.
- **Verification gap:** The 5.1.7 matrix did not scroll.
- **Correction:** Overlay policy rule 3 removes the padding from the scroll edge.
- **Regression tests:** The interaction audit probe `sticky-gap`.
- **Evidence:** 123 findings on 5.1.7, 0 after the fix.
- **Status:** Fixed.

### D-A1-003 Pinned module toolbar hid under the sticky top bar

- **Where:** Several modules; Phone and Advanced, with document scrolling.
- **Actual:** Toolbars pinned at `top: 0`, underneath the sticky application top bar.
- **Expected:** Toolbars pin directly below the top bar.
- **Root cause:** Each module guessed its own offset.
- **Shared component:** Yes. Shell insets now publish `--dp-sticky-top` (`src/core/shellInsets.ts`).
- **Severity and impact:** S3. Toolbar controls were hidden.
- **Data loss:** None.
- **Verification gap:** The 5.1.7 matrix did not scroll.
- **Correction:** Overlay policy rule 2, which sets one measured offset for every pinned header.
- **Regression tests:** `tests/overlayPolicy241A1.test.ts`; the probe `sticky-hidden`.
- **Evidence:** 21 findings on 5.1.7, 0 after the fix.
- **Status:** Fixed.

### D-A1-004 Pinned Today header covered about a sixth of a phone screen

- **Where:** Today; Phone.
- **Actual:** The status line, date navigation and segment tabs stayed pinned together (158 px) below the top bar and
  the Time Suite bar.
- **Expected:** Only the essential row stays pinned while scrolling.
- **Root cause:** The whole Phone toolbar was sticky.
- **Shared component:** Yes, `PhoneToolbar` (`usePinnedCollapse`).
- **Severity and impact:** S3. Little room was left for content.
- **Data loss:** None.
- **Verification gap:** Height budgets were not measured.
- **Correction:** The pinned part collapses to one 54 px row while scrolled.
- **Regression tests:** `tests/overlayPolicy241A1.test.ts`.
- **Evidence:** Measured 158 px before and 54 px after.
- **Status:** Fixed.

### D-A1-005 Settings section heading hid under the top bar

- **Where:** Settings; Advanced at 1280 px, Computer at 1920 px.
- **Actual:** The section subheading pinned under the top bar.
- **Expected:** It pins below the top bar.
- **Root cause:** The same guessed offset as D-A1-003.
- **Shared component:** Yes, shell insets.
- **Severity and impact:** S3.
- **Data loss:** None.
- **Verification gap:** The 5.1.7 matrix did not scroll.
- **Correction:** Overlay policy rule 2.
- **Regression tests:** The probe `sticky-hidden`.
- **Evidence:** The audit configurations `advanced@1280x800` and `computer@1920x1080` report 0 findings.
- **Status:** Fixed.

### D-A1-006 All-in-One jump bar overlapped embedded module toolbars

- **Where:** All-in-One; every presentation.
- **Actual:** The jump bar pinned at a guessed `top: 56px`. Embedded module toolbars pinned over it.
- **Expected:** The jump bar is the pinned header, and embedded toolbars pin below it.
- **Root cause:** Guessed offsets; no nested sticky context.
- **Shared component:** Yes, shell insets and the nested sticky context.
- **Severity and impact:** S3.
- **Data loss:** None.
- **Verification gap:** The 5.1.7 matrix did not scroll.
- **Correction:** A nested sticky context with a measured offset.
- **Regression tests:** The probes `sticky-overpainted` and `sticky-hidden` on `all_in_one`.
- **Evidence:** 0 findings after the fix.
- **Status:** Fixed.

### D-A1-007 Game Menu hub columns pinned at a guessed offset

- **Where:** Game Menu hub.
- **Actual:** The columns pinned at `top: 72px` whatever the real top bar height was.
- **Expected:** They pin below the measured shell top.
- **Root cause:** Guessed offset.
- **Shared component:** Yes, shell insets.
- **Severity and impact:** S4.
- **Data loss:** None.
- **Verification gap:** The hub was not part of the matrix.
- **Correction:** `calc(var(--dp-sticky-top) + 12px)`. The hub is now an audited shell surface.
- **Regression tests:** The interaction audit surface `@game_menu_hub`.
- **Evidence:** 0 findings.
- **Status:** Fixed.

### D-A1-008 Notes list was a scroll box inside the scrolling page on a phone

- **Where:** Notes; Phone.
- **Actual:** The list scrolled in a 66% box inside the page, so two scroll areas competed for one gesture.
- **Expected:** On a phone, the list scrolls with the page. It is bounded only beside a detail pane.
- **Root cause:** The split-pane bound applied at every width.
- **Shared component:** Yes, `.dp-split-list-bounded`.
- **Severity and impact:** S3.
- **Data loss:** None.
- **Verification gap:** Nested scrolling was not checked.
- **Correction:** The bound applies only beside the detail pane.
- **Regression tests:** `tests/overlayPolicy241A1.test.ts`.
- **Evidence:** Phone audit configurations report 0 findings for `notes`.
- **Status:** Fixed.

### D-A1-009 About 300 px of blank space at the end of Calendar and Alarms

- **Where:** Calendar and Alarms; Phone.
- **Actual:** About 290–305 px of empty space after the last item.
- **Expected:** Only the room the bottom bars need.
- **Root cause:** Bottom padding was added twice, by the module and by the shell.
- **Shared component:** Yes, overlay policy rule 5.
- **Severity and impact:** S4.
- **Data loss:** None.
- **Verification gap:** End-of-page space was not measured.
- **Correction:** The module padding is removed. The shell reserves the room once.
- **Regression tests:** The probe `excess-bottom-space`.
- **Evidence:** 31 findings on 5.1.7, 0 after the fix.
- **Status:** Fixed.

### D-A1-010 Room for the floating button reserved twice with the bottom player

- **Where:** Modules with a floating button; Phone with the bottom mini player.
- **Actual:** Both `<main>` (4.75 rem) and the module stage (72 px) reserved space for the button.
- **Expected:** The space is reserved once.
- **Root cause:** Two independent rules.
- **Shared component:** Yes, overlay policy rule 5.
- **Severity and impact:** S4.
- **Data loss:** None.
- **Verification gap:** End-of-page space was not measured.
- **Correction:** One reservation.
- **Regression tests:** The probes `excess-bottom-space` and `bottom-obstructed`.
- **Evidence:** 0 findings.
- **Status:** Fixed.

### D-A1-011 Android suggestion popup covered the field and the keyboard

- **Where:** New Calendar Event category and 18 other suggestion lists (33 fields); Phone on Android.
- **Reproduction:** On Android, open New Calendar Event and type in Category.
- **Actual:** The system suggestion popup for the HTML `datalist` covered the field and the keyboard. The user could
  not see what they typed.
- **Expected:** Suggestions appear above or below the field within the space the keyboard leaves.
- **Root cause:** Native `datalist` popups are drawn by the WebView without regard to the keyboard.
- **Shared component:** Yes. `SuggestInput` and `listboxPlacement.ts` replace every `datalist`.
- **Severity and impact:** S2. Text entry in these fields was impractical on a phone.
- **Data loss:** None. Typing never creates a preset.
- **Verification gap:** Browser resizing cannot show the Android keyboard or native popups.
- **Correction:** Suggestion lists placed in the visual viewport (at most 5.5 rows and 45% of the visible area).
- **Regression tests:** `tests/keyboardSelectors241A1.test.tsx`, including a guard that no `datalist` remains.
- **Evidence:** 19 lists replaced; the targeted audit reports 0 findings.
- **Status:** Fixed. Confirmation on a physical Android 17 device is pending with the owner.

### D-A1-012 Repeated completions stacked identical notifications over the list

- **Where:** Tasks and other completions; every presentation.
- **Reproduction:** On a phone, complete five tasks quickly.
- **Actual:** Up to four identical "Updated …" notifications stacked over the list, with Undo only on the last.
- **Expected:** One "5 tasks completed" notification with Undo.
- **Root cause:** No identity or grouping in the notification stack.
- **Shared component:** Yes, `src/core/toastManager.ts`.
- **Severity and impact:** S3.
- **Data loss:** None.
- **Verification gap:** Rapid repeated actions were not tested.
- **Correction:** Identity, grouping and priority, with one routine and one alert at a time on a phone.
- **Regression tests:**
  - `tests/toastManager241A1.test.ts`
  - `tests/toastIntegration241A1.test.tsx`
- **Evidence:** In the integration test, five taps give one notification.
- **Status:** Fixed.

### D-A1-013 A notification's Undo could revert a different, newer change

- **Where:** Every undoable action; every presentation.
- **Reproduction:** Complete a task, make another change, then tap Undo on the first notification.
- **Actual:** Undo reverted the newest change, not the notification's own.
- **Expected:** Undo reverts exactly the action the notification describes, or says it can no longer do so.
- **Root cause:** Undo called the global undo of the newest entry.
- **Shared component:** Yes, the repository undo stack. Changes carry an operation ID, and `performUndoEntries`
  undoes exactly the listed entries.
- **Severity and impact:** S2. An unrelated change could be reverted without the user noticing.
- **Data loss:** An unintended revert, which Redo can recover.
- **Verification gap:** Undo was tested only right after its own action.
- **Correction:** Undo is bound to the notification's operation, with exact batch undo.
- **Regression tests:**
  - `tests/scopedUndo241A1.test.ts`
  - `tests/toastIntegration241A1.test.tsx`
- **Evidence:** Mutation check: removing the binding fails these tests.
- **Status:** Fixed.

### D-A1-014 Completing a task was announced as "Updated"

- **Where:** Tasks, Today, Home, the record inspector and Chores.
- **Actual:** Completing a task said "Updated …".
- **Expected:** "Task completed", or "N tasks completed".
- **Root cause:** A generic save message.
- **Shared component:** Yes, `src/core/completionFeedback.ts`.
- **Severity and impact:** S4.
- **Data loss:** None.
- **Verification gap:** Wording was not checked.
- **Correction:** Shared completion feedback.
- **Regression tests:** `tests/toastIntegration241A1.test.tsx`.
- **Evidence:** Test output.
- **Status:** Fixed.

### D-A1-015 Notifications covered the floating button and sheet actions

- **Where:** Shell; Phone.
- **Actual:**
  - Notifications covered the floating button and the action buttons of open sheets.
  - They ignored the on-screen keyboard.
  - The empty gaps between notifications blocked taps.
- **Expected:** Notifications sit above the bottom shell, the floating button and the keyboard, and only the
  notifications themselves take taps.
- **Root cause:** A fixed position with no inset awareness, and a notification region that took pointer events.
- **Shared component:** Yes, the notification region (`src/styles/shell.css`).
- **Severity and impact:** S3.
- **Data loss:** None.
- **Verification gap:** Overlay combinations were not tested.
- **Correction:** Inset-aware placement, with pointer events only on the notifications.
- **Regression tests:** `tests/toastManager241A1.test.ts`.
- **Evidence:** Browser verification at 412×915.
- **Status:** Fixed.

### D-A1-016 A link to a setting inside a module panel did not show that setting

- **Where:** Settings Center module pages; every presentation.
- **Reproduction:** Open `#settings/module/time_suite/time_suite.bar`, or Time Suite bar › Bar settings.
- **Actual:** The page opened at the top, and the setting stayed far below.
- **Expected:** The page opens at that setting.
- **Root cause:** Settings inside a module panel load on demand. Only list rows scrolled themselves into view.
- **Shared component:** Yes, `ModuleSettingsPage` (`src/components/Settings/center/CenterPanels.tsx`).
- **Severity and impact:** S4.
- **Data loss:** None.
- **Verification gap:** Deep links were checked by route, not by what is on screen.
- **Correction:** The page waits for the panel (a mutation observer, no polling) and brings the setting into view once.
- **Regression tests:** `tests/alarmPins241A1.test.tsx` ("Bar settings" opens the Time Suite bar section). The test
  fails without the correction.
- **Evidence:** Browser at 412×915. The section lands at the top of the content area.
- **Status:** Fixed.

### D-A1-017 With the bottom player, the whole shell could scroll away

- **Where:** Any screen with the bottom mini player whose content includes absolutely positioned elements, such as
  screen-reader-only labels. Seen in Clock & Alarms settings. Every platform.
- **Reproduction:** Phone with the bottom mini player, then open Clock & Alarms settings and scroll.
- **Actual:** The document was 1,726 px tall in a 915 px window. Scrolling could move the whole shell, top bar
  included, and scrolling to a setting moved the document instead of the content.
- **Expected:** Only the content area scrolls, and the shell stays put.
- **Root cause:** The content scroll area was not a containing block. Absolutely positioned content inside it was
  placed against the document and extended it.
- **Shared component:** Yes, the shell content scroll area (`src/styles/music.css`).
- **Severity and impact:** S3.
- **Data loss:** None.
- **Verification gap:** The audit measured the content scroll area but not whether the document scrolled as well.
- **Correction:** The content scroll area is the containing block for its content.
- **Regression tests:** the interaction audit probe `document-scroll-leak` (every configuration whose content area or
  shell panel is the scroll container).
- **Evidence:** After the fix, the document height equals the window height (915 px), and the probe reports no leak in
  any Phone, Simple or Advanced configuration with the bottom player. The same probe then found D-A1-021.
- **Status:** Fixed.

### D-A1-018 Label and switch rows wrapped inconsistently on a phone

- **Where:** Alarm editor pin switches and Time Suite bar settings; Phone.
- **Actual:** A switch with a longer description dropped below its text, while neighboring switches stayed beside
  theirs.
- **Expected:** Every switch sits beside its label, and the text wraps.
- **Root cause:** Phone presentation makes every `.dp-between` row wrap.
- **Shared component:** Yes, the new `.dp-switch-row` (`src/styles/shell.css`).
- **Severity and impact:** S4.
- **Data loss:** None.
- **Verification gap:** Alignment was not measured.
- **Correction:** `.dp-switch-row`, applied to the new rows.
- **Regression tests:** the interaction audit probe `switch-wrapped`, on every routed view and, in four
  configurations, on all 59 Settings Center module pages.
- **Evidence:** Browser at 412×915. All five Time Suite bar switches and both pin switches are aligned. The probe
  reports no wrapped switch anywhere else: the other label and switch rows (`SettingControl`, `LayoutPanels`,
  `ShellOptionsPanels`) use `.dp-setting-row` or `ListRow`, which never wrapped.
- **Status:** Fixed.

### D-A1-019 The Time Suite bar could not be turned off, and nothing could be pinned to it

- **Where:** Shell and Alarms; every presentation.
- **Actual:** With any alarm switched on, the bar always showed the next alarm. There was no setting, and alarms
  could not be pinned to the bar or to notifications.
- **Expected:** The bar shows only what the user chose, and it is removed when it is empty (OWNER-FIX-04 to
  OWNER-FIX-07).
- **Root cause:** A fixed design.
- **Shared component:** Yes, `MiniBar`.
- **Severity and impact:** S4.
- **Data loss:** None.
- **Verification gap:** Not applicable. This was a missing capability.
- **Correction:** See [Alarm pins and the Time Suite bar](ALARM_PINS_AND_TIME_BAR.md).
- **Regression tests:**
  - `tests/alarmPins241A1.test.tsx`
  - the pin cases in `tests/native/AlarmLedgerTest.java`
- **Evidence:** Browser at 412×915 and 1280×800: the bar is absent, shown and removed as specified.
- **Status:** Fixed. Pinned notifications on a physical Android 17 device are pending with the owner.

### D-A1-020 With the bottom player, a strip of scrolled content showed above pinned headers in Computer

- **Where:** Computer with the bottom mini player: the Settings Center sidebar, All-in-One section headers and every
  other pinned module header. Also Game Menu wherever its module panel is the scroll container. Every platform.
- **Reproduction:** Computer presentation at 1280×800 with the bottom player, open any Settings Center module page
  and scroll.
- **Actual:** The pinned sidebar stopped 91 px below the top of the scroll area, and scrolled content showed in the
  strip above it.
- **Expected:** Pinned headers meet the top of the scroll area.
- **Root cause:** With the bottom player, the Computer shell scrolls `.dp-cs-panel` around `<main>`, not `<main>`
  itself. The shell measurement looked only at `<main>`, so it decided the document scrolls and published the top
  bar's height as the sticky offset.
- **Shared component:** Yes, `refreshShellTopInsets` (`src/core/shellInsets.ts`).
- **Severity and impact:** S3. Every pinned header in Computer with the bottom player.
- **Data loss:** None.
- **Verification gap:** The interaction audit judged the scroll model from `<main>` and the document only. In Computer
  with the bottom player neither scrolls, so 91 of its 120 view runs scrolled nothing and passed with no checks (since
  5.1.7). The probe now uses a shell panel that scrolls around `<main>` and names any other scroller when a view
  cannot be scrolled (`otherScrollers` in the report).
- **Correction:** The content counts as scrolling when `<main>` or a shell panel around it is the scroll container
  and actually overflows. A panel that grows with its content (Game Menu on a phone) does not count, so the document
  model stays correct there.
- **Regression tests:** `tests/overlayPolicy241A1.test.ts` (a panel that scrolls around the content; a panel that
  grows with it). The first fails without the correction. The interaction audit probe `sticky-gap` in
  `computer@1280x800:bottom`, `computer@2560x1440:bottom` and `computer@3440x1440:bottom`.
- **Evidence:** Before: 15 `sticky-gap` findings in `computer@1280x800:bottom` once the probe could scroll the panel.
  After: none.
- **Status:** Fixed.

### D-A1-021 With the bottom player, the whole Computer shell could scroll away

- **Where:** Computer with the bottom mini player: Settings Center module pages (Tasks, Chores, Clock & Alarms, Notes,
  Music) and the Music view. Every platform.
- **Reproduction:** Computer at 1280×800 with the bottom player, open Settings › Chores and scroll.
- **Actual:** The document scrolled up to 705 px as well as the panel, so the top bar and the panel could move.
- **Expected:** Only the panel scrolls; the shell stays put.
- **Root cause:** D-A1-017 again, in the Computer and Game Menu shells. Their scroll panels (`.dp-cs-panel`,
  `.dp-gm-module`, `.dp-gm-hub`) were not containing blocks, so absolutely positioned content inside them (visually
  hidden labels) was placed against the document and extended it.
- **Shared component:** Yes, the shell scroll panels (`src/styles/presentation.css`).
- **Severity and impact:** S3.
- **Data loss:** None.
- **Verification gap:** Found only once the audit could scroll the Computer panel (see D-A1-020).
- **Correction:** Each shell scroll panel is the containing block for its content, as `<main>` is since D-A1-017.
- **Regression tests:** The interaction audit probe `document-scroll-leak`, which now also covers shell panels.
- **Evidence:** Before: `document-scroll-leak` in five Settings pages and the Music view in
  `computer@1280x800:bottom`. After: none.
- **Status:** Fixed.

### D-A1-022 Undo after adding a chore left behind the room it had created

- **Where:** Chores (the New chore form, and choosing "Create room" for an existing chore); every presentation and
  platform.
- **Reproduction:** With no room called "General" yet, add a chore without choosing a room, then press Undo on "Chore
  created".
- **Actual:** The chore was removed, but the room the form had created for it stayed.
- **Expected:** Undo removes everything the action created.
- **Root cause:** Adding the chore wrote two undo entries (the room, then the chore), but the notification bound its
  Undo to the newest entry only. The action passed no operation identifier, so the notification manager fell back to
  that rule (OWNER-FIX-03).
- **Shared component:** `ensureRoom` (`src/core/choreRooms.ts`) now takes the action's operation identifier. Both
  Chores call sites that create a room for a chore pass one.
- **Severity and impact:** S4. A stray empty room was left in the room list.
- **Data loss:** None. The undo was incomplete, not destructive.
- **Verification gap:** Undo was tested for single-write actions. The interaction audit had no create-and-undo step.
- **Correction:** One operation identifier for the room, the chore and the notification.
- **Regression tests:** `tests/choreRoomUndo241A1.test.tsx`, which fails without the correction; the interaction
  audit's save-and-undo step (`undo-incomplete`).
- **Evidence:** Before: `undo-incomplete` (1 of 2 records left) in the audit's Chores workflow. After: none.
- **Status:** Fixed.

### D-A1-023 The keyboard could cover a field typed into in the page

- **Where:** Any form in the page rather than in a dialog, found in the Finance expense form ("Expense amount, + Log")
  in Simple at 412 × 915 and Advanced at 768 × 1024; Android with the on-screen keyboard, where Planaday is drawn
  edge to edge and the keyboard overlays the WebView.
- **Reproduction:** Open Finance in Simple on a phone-sized screen, then tap the expense amount field, which sits in
  the lower half of the screen.
- **Actual:** In the audit, the field stayed under the keyboard (536–579 px against a visible area of 0–531 px; at
  768 × 1024, 833–876 px against 0–594 px).
- **Expected:** The field being typed in is always visible above the keyboard.
- **Root cause:** `installKeyboardInsets` (`src/core/keyboardInsets.ts`) published the covered area and kept fields
  in dialogs visible, but left fields in the page to the browser. Chromium normally pans to the focused field. That
  behavior was never verified for Planaday's nested content scroller, and the audit's emulated keyboard showed that
  nothing in Planaday guaranteed it. A second cause appeared once fields in the page were revealed: the content area
  keeps its full height under the keyboard, and the expense form is near its end, so the scroller had no room left
  to move the field up. Hiding the bottom bar for typing made the content area taller and moved the field further
  down (scroll position 667 clamped to 538).
- **Shared component:** `revealAboveKeyboard` scrolls a covered field to the middle of the visible area through
  its scrolling ancestors and then the document. It runs when the keyboard opens and when focus moves to another
  field while the keyboard is open. When the field is already visible it does nothing, so a browser that pans
  first is unaffected. While the keyboard is open, `shell.css` gives the content area (`main#dp-main-content`) the
  keyboard's height plus 34 px as bottom room, so every field in the page can reach the visible area.
- **Severity and impact:** S3. Users typed without seeing the field and had to scroll by hand.
- **Data loss:** None.
- **Verification gap:** The workflow audit exercised editors in dialogs only. Its inline-form and direct-creation
  steps were added in A1-06 and found this defect.
- **Correction:** Reveal fields in the page as well as in dialogs, and give the content area room to scroll above
  the keyboard.
- **Regression tests:** `tests/keyboardReveal241A1.test.ts`. Its keyboard-open test fails without the reveal, and
  its stylesheet test fails without the keyboard room. The audit's inline keyboard step (`keyboard-field-hidden`)
  covers both: with the reveal alone, both findings remained.
- **Evidence:** Before: 2 `keyboard-field-hidden` findings in the full audit. After: see
  [Interaction coverage](INTERACTION_COVERAGE.md#results).
- **Physical device:** Confirmation on Android 17 is pending (the owner's step).
- **Status:** Fixed.

### D-A1-024 "Add Review Card" with one side empty did nothing and said nothing

- **Where:** Learning, the spaced-repetition review card form; every presentation and platform.
- **Reproduction:** Type a question, leave the answer empty, then press Add Review Card.
- **Actual:** Nothing happened: no card, no message, and the question stayed in the field. It looked as if the press
  had been missed.
- **Expected:** The form says what is missing.
- **Root cause:** The submit handler returned early when either side was empty, without telling the user.
- **Shared component:** None; the form's own handler (`src/modules/life/LearningMediaView.tsx`).
- **Severity and impact:** S4. A card could seem saved when it was not.
- **Data loss:** None. The typed question stayed in the field.
- **Verification gap:** The workflow audit did not use create forms that a create control focuses in the page.
  V-A1-09 added that step and found this defect.
- **Correction:** A message under the form ("Enter an answer too.", "Enter a question too." or both), announced as an
  alert, with the empty field marked invalid. Typing clears it.
- **Regression tests:** `tests/learningCardMessage241A1.test.tsx`, which fails without the correction; the audit's
  in-page save step (`save-no-effect`).
- **Evidence:** Before: `save-no-effect` in the Learning workflow in all 4 configurations of a targeted run. After: the
  final full run shows the message, fills the answer it asks for, and saves the card in 12 of 12 workflow
  configurations with 0 findings ([Interaction coverage](INTERACTION_COVERAGE.md#results)).
- **Status:** Fixed.

### D-A1-025 View alarm from a closed planner opened the start-up view instead of the alarm

- **Where:** Alarms; View alarm in a pinned alarm notification (OWNER-FIX-05) and the upcoming alarms summary
  (Prompt 2.4-F1); Android, when the planner process is not running.
- **Reproduction:** Pin an alarm, close the planner so its process ends, then tap View alarm in the pinned
  notification.
- **Actual:** In packaged acceptance of build 5253 on the Android 17 emulator, the planner started on Calendar, its
  stored start-up view. With the planner already running, View alarm worked.
- **Expected:** Alarms opens with that alarm's editor, whatever the start-up view.
- **Root cause:** Android hands the route over as soon as the planner asks for it, before the stored settings have
  loaded. The alarm view was set, then replaced by the stored start-up view (`startupView`), which deferred only to
  `#view/...` and `#settings/...` deep links. The upcoming summary route had the same race since 5.1.6.
- **Shared component:** `src/core/AppContext.tsx`. Any navigation made before the settings arrive now wins over the
  start-up view. Without one, the start-up view opens as before.
- **Severity and impact:** S3. The notification action did not do what it says; the user had to find the alarm by
  hand.
- **Data loss:** None.
- **Verification gap:** The unit tests delivered the route after the settings had loaded. The interaction audit runs
  in a browser, without native routes.
- **Correction:** Commit `a126b27`.
- **Regression tests:** `tests/alarmColdStart241A1.test.tsx` mounts the app with Calendar as the start-up view and the
  route returned at once. Its View alarm and upcoming summary cases fail without the correction; its third case keeps
  the start-up view when there is no route.
- **Evidence:** Build 5254 on the Android 17 emulator, with the planner process ended: View alarm in the pinned
  notification opened Alarms with the Edit Alarm sheet for that alarm.
- **Physical device:** Confirmation on Android 17 is pending (the owner's step).
- **Status:** Fixed.

### D-A1-026 Scrolled form content showed in a strip under the Save and Cancel bar of a sheet

- **Where:** Every bottom sheet with a footer (`ModalDialog` with `sheet` and `footer`), for example the alarm editor
  and the new task sheet, in the phone-width layouts on Android, where Planaday is drawn edge to edge and the
  navigation bar has a bottom inset (48 px on the emulator's three-button navigation).
- **Reproduction:** Open the alarm editor on Android and leave the form scrolled to the top.
- **Actual:** The Save and Cancel bar stopped 48 px above the bottom edge. Form content scrolled through the strip
  under it, behind the navigation bar, and the buttons sat 96 px above the edge instead of 48 px.
- **Expected:** The footer reaches the bottom edge and only its own background shows under the buttons.
- **Root cause:** The sheet padded itself for the navigation bar (`padding-bottom: env(safe-area-inset-bottom)`) and
  so did its footer. Sticky offsets are measured inside the scroller's padding (the cause of D-A1-002 at the top), so
  the sticky footer stuck one inset above the edge. Present since Prompt 2.1, including 5.1.7.
- **Shared component:** `src/styles/shell.css`. A sheet with a footer leaves the room to the footer, which keeps its
  own padding for the inset. A sheet without a footer keeps its padding.
- **Severity and impact:** S4. A visual defect; the buttons stayed usable.
- **Data loss:** None.
- **Verification gap:** The interaction audit's desktop browser has no safe-area inset, so the strip had no height
  there. Found in packaged acceptance of build 5254 on the Android 17 emulator.
- **Correction:** `47213b6` (Prompt 2.4.1A1, sheet footer), the 5.1.8 release source.
- **Regression tests:** `tests/overlayPolicy241A1.test.ts` ("leaves the navigation bar room under a sheet to its
  footer"), which fails without the correction.
- **Evidence:** Before, on build 5254: in the alarm editor, the new alarm sheet and the new task sheet, the footer
  ended at 866 px of 914 px and the point 10 px above the bottom edge belonged to the form. The same rule injected for
  diagnosis put the footer at 809–914 px, the buttons' bottom at 866 px and that point inside the footer. Final
  build: see the phase record.
- **Physical device:** Confirmation on Android 17 is pending (the owner's step).
- **Status:** Fixed.

### D-M1-001 Automatic installation on Windows did not wait for a ringing alarm or unsaved work

- **Where:** Settings → Software Updates, the new preference "Install verified downloads automatically the next time
  Planaday starts" (Windows only), during development of 5.1.9. Never in a candidate or a published release.
- **Reproduction:** Turn on automatic downloads and automatic installation, let a verified update download, and start
  Planaday while an alarm is ringing, an alarm is due within minutes, text is unsaved, or music or a timer runs.
- **Actual:** Five seconds after the update manager started, Planaday closed and installed the update. The manual
  installation's checks (a ringing alarm blocks; an imminent alarm, unsaved text, playing music and running timers
  are shown first) were skipped, because the automatic path called the installer directly. The countdown was visible
  only inside Settings → Software Updates.
- **Expected:** An automatic installation starts only when a manual one would need nothing from the person, apart
  from the backup and sync reminders, and the person can see it coming and cancel it from anywhere in the app.
- **Root cause:** The update manager has no access to alarms, editors or music, and the automatic path had no other
  source for them.
- **Shared component:** `automaticInstallBlocker()` in `src/core/softwareUpdate.ts` applies the manual installation's
  checks. `SoftwareUpdateBootstrap.tsx` registers it with the app's live state before the manager starts. Without a
  registered check, automatic installation never starts. The manager checks again when the countdown ends, records no
  attempt while waiting, and says why it waits. The countdown is 30 seconds and is announced by an alert notification
  that names Cancel Automatic Installation. A follow-up review added three more reasons to wait, which the manual
  confirmation also shows: a synchronization pass in progress (records, attachments or the music library), offline
  music downloads (they are kept in memory and would not resume) and a backup restore or its undo
  (`src/core/updateActivities.ts`, `src/core/restoreActivity.ts`).
- **Severity and impact:** S2 had it shipped: an alarm could have been cut off by a restart.
- **Data loss:** None. It was found in review before any candidate was built.
- **Correction:** `7f4f2cf` (maintenance 2.4.1A1-M1), the 5.1.9 release source.
- **Regression tests:** `tests/dualVerification241A1M1.test.tsx` ("automatic installation waits for alarms, unsaved
  text and running work, and never starts without that check"; "names what automatic installation waits for"; "knows
  when a backup restore is running"), which fail without the correction.
- **Physical device:** The packaged Windows program has no newer AI Verified release to install automatically yet;
  the first real run follows the next promoted release with the preference turned on. That run took place in Prompt
  2.4.1A2 on an isolated copy of a Windows profile (5.1.9 to 5.1.10): an alarm due within 15 minutes and a stopwatch
  started during the countdown both made it wait, Cancel stopped it, and it then installed. It also found D-A2-003.
- **Status:** Fixed.

### D-M1-002 Software Updates rendered a third time after opening

- **Where:** Settings → Software Updates, during development of 5.1.9. Never in a candidate or a published release.
- **Reproduction:** Open Settings → Software Updates and record when the page stops changing.
- **Actual:** About 6–7 ms later than 5.1.8 in Advanced and Computer and about 5 ms in Phone (interleaved benchmark). Mark as Personally Verified appeared in a third render, after an IndexedDB read of the versions that ran on the device.
- **Expected:** The page settles as quickly as 5.1.8's, with no control appearing after the first paint.
- **Root cause:** The page read that list from IndexedDB after it rendered, then re-rendered with the result.
- **Shared component:** The update manager reads the list when it starts and keeps it (`cachedVersionsRunHere()`). The page renders from it at once and re-renders only when it changes.
- **Severity and impact:** S4: a late-appearing button and a few milliseconds on one Settings page.
- **Data loss:** None.
- **Correction:** `7f4f2cf` (maintenance 2.4.1A1-M1), the 5.1.9 release source.
- **Regression test:** `tests/dualVerification241A1M1.test.tsx` ("renders the Mark control in its first render once the manager has started"), which fails without the correction. The benchmark probe is recorded in the [performance baseline](PERFORMANCE_BASELINE.md).
- **Status:** Fixed.


### D-A2-001 An alarm set inside the hour skipped by a daylight-saving change did not ring in the app that day

- **Where:** The in-app alarm check, `doesAlarmMatchMoment` in `src/core/alarmSchedule.ts`. `AppContext` calls it
  every minute to open the ringing dialog on every platform. Found by the new deterministic time tests
  (Prompt 2.4.1A2). Present since the check was introduced (`5a7022f`).
- **Reproduction:** Set the device's time zone to one with daylight saving (`America/Los_Angeles`). Create a
  repeating alarm for 02:30 on every day. On the spring-forward date (2027-03-14 there), the clock jumps from 01:59 to
  03:00.
- **Actual:** The check compares the alarm's time with the clock's hour and minute. 02:30 never appears on that date,
  so the in-app check matched no minute of the day, and no ringing dialog opened. The next-fire time that native
  scheduling and the Upcoming list use (`computeNextAlarmTrigger`, `computeUpcomingAlarmOccurrences`) already
  gave 03:30, the moment the local clock reaches 02:30's place. So the two paths disagreed.
- **Expected:** An alarm whose time does not exist on a date rings once, at the moment that time maps to (03:30
  there). A time repeated by the autumn change (01:30) rings once per date, not twice.
- **Root cause:** The check compared wall-clock text without resolving the time on that date.
- **Correction:** `localAlarmTimeOn(dateIso, time)` resolves the alarm's time on the date with the platform's own
  date rules, the same way the next-fire computation does, and the check matches either form. A skipped occurrence
  keeps its original key (`2027-03-14T02:30`). Negative control: over every minute of 2027-03-14 in Los Angeles, the
  old check matched the 02:30 alarm 0 times and the corrected one once, at 03:30.
- **Severity and impact:** S3. One alarm, once a year, only for times inside the skipped hour, only in zones with
  daylight saving, and only where the in-app check is what rings. The native notification path was already correct;
  A2 did not exercise it on a device.
- **Data loss:** None.
- **Correction commit:** the 5.1.10 release source (Prompt 2.4.1A2).
- **Regression tests:** `tests/timeDeterminism241A2.test.ts` (spring forward in Los Angeles and in Europe, autumn
  repeat, a skipped occurrence on the change date), which fail without the correction.
- **Physical device:** Not tested on a device: it needs the device clock at a daylight-saving change. Owner testing
  pending.
- **Status:** Fixed.

### D-A2-002 The push CI of every records commit after a promotion failed its capability gate

- **Where:** `verifyBaselineIndex` in `scripts/policy/capability-gate.mjs`, run by the `capability-gate` job of
  `build-apps.yml` on every push. Release infrastructure, not the application.
- **Reproduction:** Promote a release, then push the records commit that records its capability baseline (release
  procedure step 11). That commit still carries the promoted version.
- **Actual:** The gate refused it: "a release never records its own baseline". Without the baseline, the gate refused
  it for having no baseline of the Verified release. It happened at `c7b8c8c` (5.1.8) and `dd2bf9d` (5.1.9).
- **Expected:** A records commit of the Verified release may record that release's own baseline. A release candidate
  still never records its own baseline, and every historical baseline stays protected.
- **Root cause:** The rule could not tell a candidate from the records of a release that had already been published.
- **Correction:** `isPublishedOwnBaseline` accepts the candidate's own baseline only when all of these hold:
  - the candidate keeps the version of the Verified release;
  - the entry names that release's tag and source commit;
  - its SHA-256 equals the manifest that the policy gate regenerates from the Verified tag itself.

  A later version, another tag, commit or hash, a missing published reference, removed entries and changed hashes of
  earlier baselines are refused as before. There is no records-only bypass. Because the gate runs its trusted code from
  the Verified tag, the correction applies from the first records commit after 5.1.10 becomes the Verified release.
- **Severity and impact:** S4. A false CI failure on records commits; no release was affected.
- **Data loss:** None.
- **Correction commit:** the 5.1.10 release source (Prompt 2.4.1A2).
- **Regression tests:** `tests/policyGate241A1.test.ts`, "post-release records commit (2.4.1A2)" (3 tests: accepted
  with the published manifest; refused without it or with another version, tag, commit or hash; a later version and
  the earlier hash and removal checks still refused). A replay of the `dd2bf9d` records against the 5.1.9 manifest
  regenerated from `v5.1.9-rc.1` (`4f947a04…`): the uncorrected gate refuses it, the corrected gate accepts it, and
  altered manifest bytes are refused.
- **Related gate change in the same source:** the new `features` category is required in a candidate whenever the
  baseline has it, and the generator omits it for a source without the registry, so 5.1.7–5.1.9 still regenerate byte
  for byte (`baseline.mjs verify --regenerate`). Test: "compares features once a baseline has them, and fails a
  candidate without its feature registry".
- **Status:** Fixed and verified. The push CI of the 5.1.10 records commit `6b1ae23` ([native 48155099448](https://github.com/Iceessence/Planaday/actions/runs/48155099448)) passed its `capability-gate` job with the trusted 5.1.10 code: 0 removed, 0 changed, 0 added, and the commit's own baseline accepted only as the manifest regenerated from `v5.1.10-rc.1` (`53bbef4b…`). All 10 native jobs and [Docker 48155099582](https://github.com/Iceessence/Planaday/actions/runs/48155099582) (3,434 of 3,434 across 42 baselines) passed. Local negative controls, run with the same trusted 5.1.10 code on unpushed commit objects built from `6b1ae23`: the records commit itself was accepted, and a candidate recording its own 5.1.11 baseline, a tampered 5.1.10 manifest, a forged 5.1.10 baseline with a matching hash, a fabricated 5.1.9 baseline and a removed registered action (`calendar.goToday`) were each refused.

### D-A2-003 Automatic installation is skipped when Software Updates opens during start-up

- **Where:** Settings → Software Updates on Windows, with "Install verified downloads automatically the next time
  Planaday starts" turned on. Present in 5.1.9 and 5.1.10; the update code is identical in both.
- **Found:** Packaged Windows acceptance of automatic installation (Prompt 2.4.1A2, A2-SUP-6), on an isolated copy of a
  profile running published 5.1.9 with the AI Verified 5.1.10 downloaded and verified.
- **Reproduction:** Start Planaday and open Software Updates within about 8 seconds, or start it while that page is the
  open view.
- **Actual:** No countdown, no notice and no installation for that start. Observed for 75 seconds; nothing was
  recorded. Started again without opening the page, the same installation announced its 30-second countdown.
- **Expected:** Automatic installation is scheduled, or the page says why it waits, however soon the page opens.
- **Root cause:** The page starts the update manager as soon as it mounts. `SoftwareUpdateBootstrap.tsx` registers the
  automatic-installation check with the app's live state only 8 seconds after start-up (`UPDATE_START_DELAY_MS`).
  `maybeScheduleAutoInstall()` runs only inside `start()`. Without a registered check it does nothing, as designed for
  D-M1-001, and the later registration does not ask again.
- **Severity and impact:** S3. Automatic installation does not happen at that start and the page does not say so.
  The verified download stays, Update & Restart works, and the next start without the page open installs it.
- **Data loss:** None.
- **Correction:** Prompt 2.4.1A3 (5.1.11), requirement A2-FIX-1. `softwareUpdateManager.ts` now decides about
  automatic installation once per start, as soon as both the stored update state is restored and the readiness check is
  registered, whichever comes last. Registering the check decides at once, so the order no longer matters, and no delay
  was added. `start()` is idempotent: concurrent and repeated calls restore once, subscribe once and schedule at most
  one countdown. A cancelled countdown stays cancelled until the next start. Removing the check stops a running
  countdown, because nothing may install without it. Turning the preference off, or preferring one's own verification,
  stops a countdown at once. `SoftwareUpdateBootstrap.tsx` registers the check when the app is ready, whether or not
  Software Updates is open. Unchanged: at most once per version, the 30-second warning, verified downloads only, the
  second check when the warning ends, the opt-in, and waiting for alarms, timers, stopwatches, music, unsaved text,
  synchronization, offline downloads, a backup restore and data-upgrading releases.
- **Regression test:** `tests/autoInstallLifecycle241A3.test.tsx` (contracts `updates.autoInstall.lifecycle` and
  `updates.autoInstall.safety`) covers both opening orders and the other scenarios of the assignment. The controlled
  mutant `autoInstall.guardNotReevaluated` restores the 5.1.10 behavior, and those tests fail against it.
  Run against the actual 5.1.10 sources of both files, 11 of its 21 tests fail and 10 pass:
  - **7 failures come from the D-A2-003 order:** the check was registered after the start, so no countdown followed.
  - **1 failure:** three concurrent `start()` calls restored the state three times.
  - **3 failures test behavior added in 5.1.11:** turning the preference off, closing Planaday, or removing the check stops a countdown at once.
  - **The 10 passing tests** cover behavior that is unchanged: the opening order without the race, restoring during registration, re-evaluation, downloads, a missing or failing check, an activity during the countdown, once per version, and the 30-second warning and opt-in.

  The fixed sources pass all 21.
- **Status:** Fixed in 5.1.11. Packaged Windows acceptance on isolated profiles is recorded in
  [testing](TESTING_AND_VERIFICATION.md#prompt-241a3-verification).

### D-A3-001 The Windows CI job failed a scale budget when other test files loaded the runner

- **Where:** CI, `windows-tests` job of `build-apps.yml`; test `tests/chorePerformance.test.ts` (10,000 chores, 6 s
  wall-clock budget). The application is not affected.
- **Found:** Push CI of the 5.1.11 source commit `00ca845`
  ([run 48213698389](https://github.com/Iceessence/Planaday/actions/runs/48213698389)): the timed section measured
  6,133.6 ms. The other 9 jobs passed.
- **Evidence:**
  - None of the code under test changed. Locally the same case takes 1.8–2.3 s.
  - In the 11 earlier Windows runs, the whole case (generation and timed section) took 2,200–7,542 ms.
  - In this run every unchanged file took a median of 1.42 times as long as in the 5.1.10 run. The suite now has five more files.
  - None of the new A3 tests ran at the same time: the last finished 40 seconds before the chore test started. Other jsdom files did run beside it.
- **Root cause:** The budget measures wall-clock time while Vitest runs other test files in parallel on a shared
  4-processor runner, so the result depends on the runner's load as much as on the code.
- **Severity and impact:** S4. The release candidate failed a required job; nothing was published.
- **Correction:** Prompt 2.4.1A3. CI now runs the complete suite in two parts
  ([`scripts/ci/run-test-suite.mjs`](../../scripts/ci/run-test-suite.mjs)):
  - every file except the six scale budgets, in parallel;
  - then those six alone, one file at a time.

  Together they are exactly the suite of `npm test`. No budget, assertion, timeout or Vitest setting changed. The job was not rerun to get a pass.
- **Regression test:** `tests/ciSuiteSplit241A3.test.ts` checks that both CI test jobs use the runner. It also checks that part 1 excludes exactly the listed files, part 2 runs exactly them, and each file measures a wall-clock budget. The release preflight refuses a test job that no longer runs the complete suite, with a negative control in `tests/releaseEngineering110g.test.ts`.
- **Status:** Fixed in the 5.1.11 release source.

### D-A3-002 Automatic downloads on Windows wait for Wi-Fi when the connection type is unknown

- **Where:** Settings → Software Updates on Windows, with "Download new versions automatically" on and "Only on Wi-Fi
  or Ethernet" on, its default. Present in every release with automatic downloads (since Prompt 1.10C); 5.1.11 is
  unchanged.
- **Found:** Prompt 2.4.1A3 live update acceptance, on an isolated profile running published 5.1.10 with automatic
  download and automatic installation on. The app found AI Verified 5.1.11 at sequence 18 at start-up and then showed
  "Automatic download waiting: Waiting for Wi-Fi." on a working connection.
- **Reproduction:** On Windows, turn on automatic downloads and leave "Only on Wi-Fi or Ethernet" on. Start Planaday
  while a newer verified release is available.
- **Actual:** No automatic download. The page says it is waiting for Wi-Fi, whatever the connection.
- **Expected:** An automatic download on a working, unmetered connection, or a waiting reason that is true.
- **Root cause:** The Windows app takes the connection type from the browser's `navigator.connection.type`
  (`browserEnvironment()` in `src/core/softwareUpdatePlatforms.ts`). Desktop Chromium does not report it, so the type
  is `unknown`. `automaticDownloadBlocker()` in `src/core/softwareUpdate.ts` accepts only `wifi` or `ethernet`
  while the preference is on.
- **Severity and impact:** S3. With the default preferences, a Windows app never downloads an update by itself, so
  automatic installation happens only after a manual Download Update. Manual download, Update & Restart, automatic
  installation of a verified download and every other platform are not affected. Earlier packaged checks of automatic
  installation (A2-SUP-6 and this assignment) started from a manual download, which is why they did not show it.
- **Data loss:** None.
- **Workaround:** Press Download Update in Software Updates. Planaday then installs the verified download automatically
  at the next start. Turning off "Only on Wi-Fi or Ethernet" also lets the automatic download run.
- **Correction:** Not in 5.1.11, whose candidates were accepted and published before it was found. Requirement
  A3-FIX-1, assigned to the next release, Prompt 2.4.1A4 (5.1.12), unless the owner authorizes an earlier maintenance
  release. A correction needs the connection type from a source that knows it, or a documented rule for an unknown
  type, plus a regression test and packaged acceptance.
- **Status:** Open.

### D-A3-003 A pinned-alarm test compared a "past" snooze with a later clock reading

- **Where:** `tests/alarmPins241A1.test.tsx`, "a snooze that rings first is what the pin shows". The application is not
  affected.
- **Found:** Push CI of the channel-input commit `17bb243`: the test job of the Docker workflow
  ([run 48238714061](https://github.com/Iceessence/Planaday/actions/runs/48238714061)) failed this one test (1 of
  1,696). The native run of the same commit passed it, and the commit changed only two JSON records.
- **Root cause:** The test reads `now` once, then builds the snooze that should already be past from a second reading,
  `Date.now() - 1`. When 2 ms or more pass between the two readings on a loaded runner, that snooze lies after `now`,
  and `describePinnedAlarms()` correctly treats it as pending.
- **Severity and impact:** S4. A false failure of a required test job; nothing was published from that commit.
- **Correction:** The 5.1.11 records commit builds the past snooze from the same reading (`now.getTime() - 1`). The
  assertion and its expected value are unchanged. The job was not rerun to get a pass.
- **Status:** Fixed (test only; no application change) in `05c6ab6`. Both push runs of that commit passed, including the Docker test job ([Docker 48241630717](https://github.com/Iceessence/Planaday/actions/runs/48241630717)).
