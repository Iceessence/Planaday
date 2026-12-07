# UI/UX Redesign Ledger

**Version:** 1 (Prompt 2.4, release 5.1.5)
**Scope:** every routed view in Phone Mode: what it is for, how it is presented now, and what changed in Prompt 2.4
**Evidence:**
- Before: [`docs/audits/phase-02-prompt-2.4/screens/5.1.4-phone/`](../audits/phase-02-prompt-2.4/screens/5.1.4-phone/), captured from published 5.1.4.
- After: [`docs/audits/phase-02-prompt-2.4/screens/5.1.5-phone/`](../audits/phase-02-prompt-2.4/screens/5.1.5-phone/), captured from the 5.1.5 release source.
- Both sets were captured at 390×844 with the same built-in sample data for December 6, 2026. Each folder's `index.json` gives every view's horizontal overflow, page height and the number of controls on the first screen.

**Capture:**
```
node node_modules/tsx/dist/cli.mjs scripts/phone-capture-fixture.ts <fixture.json> 2026-12-06
node scripts/capture-phone-screens.mjs --dist <build> --fixture <fixture.json> --out <dir>
```

**Related:**
- [Presentation architecture](PRESENTATION_ARCHITECTURE.md)
- [Presentation coverage ledger](PRESENTATION_COVERAGE_LEDGER.md)
- [Layout comparison](LAYOUT_COMPARISON.md)
- [Registry inventory](REGISTRY_INVENTORY.md)

Prompt 2.4 separates three things the Phone matrix used to treat as one:

1. **Fits the phone.** The screen has no sideways scrolling at 320–480 px.
2. **Uses the shared Phone components.** The screen uses the FAB, sheets, disclosures, Back and the shared input fields.
3. **Has a purpose-designed phone interface.** The phone gets its own screen, built around what people do most in that module on a phone. The desktop arrangement is not simply squeezed.

Prompt 2.2 delivered 1 and 2 for all 62 views. The matrix's `presentation: 'dedicated'` value records exactly that and nothing more: a view has its own Phone entry. **It does not establish 3.**

A view counts as purpose-designed only when all four of these hold:
- its matrix entry is wrapped in `redesigned(...)`, with the screen it now renders;
- its module file renders a separate phone screen built from [PhoneKit](../../src/components/Common/PhoneKit.tsx);
- [`tests/phoneScreens24.test.tsx`](../../tests/phoneScreens24.test.tsx) exercises its workflows;
- its before and after captures are recorded here.

The Layout Explorer and [LAYOUT_COMPARISON.md](LAYOUT_COMPARISON.md) only describe a phone redesign where one exists. Every other module's Phone description still says what the fitted screen does.

## Five-layout ledger (Prompt 2.4.1, release 5.1.7)

From Prompt 2.4.1 the authoritative redesign ledger covers all five live layouts, not only Phone. This document keeps the Phone history of Prompt 2.4 below.

- **Ledger:** [`src/core/registry/redesignCoverage.ts`](../../src/core/registry/redesignCoverage.ts) records a status, batch (`2.4.2`–`2.4.8`) and dependencies for each of the 62 routed views in Simple, Advanced, Phone, Game Menu and Computer (310 combinations).
- **Display:** the Layout Explorer's "Redesign status" row reads the ledger. It is kept apart from whether a layout exists.
- **Standing at 5.1.7:** 0 of 310 combinations are complete. The breakdown is:

  | Status | Count |
  | --- | --- |
  | Pending (Simple, Advanced) | 124 |
  | Layout frame only (Game Menu, Computer) | 124 |
  | Fitted (Phone) | 51 |
  | Earlier design, five-layout review pending (the six 2.4 Phone screens) | 6 |
  | Partly designed (the five 2.1 Phone screens) | 5 |
- **What counts as complete:** [Redesign acceptance](REDESIGN_ACCEPTANCE.md#2-evidence-needed-to-set-verified) defines the statuses and the evidence. That evidence is before and after captures, a workflow test, the shared checks, a rubric score and performance against 5.1.6. A registry entry, shell frame or fitted screen never counts.
- **Directions:** [Redesign directions](REDESIGN_DIRECTIONS.md) give each route's storyboard per layout, and the [design system](DESIGN_SYSTEM.md) holds the per-layout contracts and the shared arrangements.
- **Before captures:** [`docs/audits/phase-02-prompt-2.4.1/screens/5.1.6/`](../audits/phase-02-prompt-2.4.1/screens/5.1.6/) holds 722 captures of published 5.1.6 in all five layouts (main, create, detail and settings), from the synthetic fixture. Never overwrite them.
- **Gate:** `npm run redesign:gate` fails until every combination is complete or recorded as `blocked`. Prompt 2.4.9 must pass it.

Prompt 2.4.1 redesigned no module screen. The six purpose-designed Phone screens of 2.4 are `prior_unreviewed` until their batch reviews them in all five layouts.

## 1. Status at 5.1.5 / 5.1.6 (`2.4-F1`)

*(Unchanged in `5.1.6` / Prompt `2.4-F1`, which intentionally delivered immediate functional Alarm & Chores improvements without starting the revised 5-mode visual redesign batches `2.4.1`–`2.4.9`. All 62 routed views map once across `2.4.2`–`2.4.8` in [`phases/02.md`](phases/02.md#consolidated-prompt-02-sub-prompts).)*

| Status | Views | Meaning |
| --- | --- | --- |
| **Purpose-designed in 2.4** | 6: Today, Tasks, Chores, Goals, Habits (with Routines), Shopping | A separate phone screen built from PhoneKit, with its own toolbar, lists, focused detail sheets, menu, module customization and Settings entry. The desktop screen is unchanged. |
| **Dedicated since 2.1** | 5: Music, Alarms, Clock, Timers, Stopwatch | Phone-specific interfaces from Prompt 2.1: the Music mini player, Now Playing and queue, and the Clock tabs with alarm cards. Not reworked in 2.4. The 2.4 Music and Time Suite goals are pending (statistics, discovery, ratings and smart playlists for Music). |
| **Fitted (2.2), redesign pending** | 51: every other routed view | The Advanced screen fitted to the phone with the shared Phone components: one column, sheets, disclosures and Back, with no sideways scrolling. No purpose-designed phone screen yet. |

All 62 views had **0 px** horizontal overflow both before and after.

**Requirement groups:**

| Group | Status | Notes |
| --- | --- | --- |
| UX-24-G1 Planning | Partial | Today, Tasks, Goals, Habits and Routines are redesigned. Calendar, Task Calendar, Projects and the planner views are pending. |
| UX-24-G2 Home | Partial | Chores is redesigned, including Room Health as room shortcuts with each room's chores. Household, People and Home Assets are pending. |
| UX-24-G3 Time Suite | Pending | Still the 2.1 interfaces. |
| UX-24-G4 Music | Pending | Still the 2.1 interfaces. |
| UX-24-G6 Kitchen and money | Partial | Shopping is redesigned. The rest of the group is pending. |
| UX-24-G5, G7, G8, G9, G10 | Pending | — |

## 2. Shared phone design (PhoneKit)

Every purpose-designed screen is built from the same small set of parts in [`PhoneKit.tsx`](../../src/components/Common/PhoneKit.tsx) and [`phoneKit.css`](../../src/styles/phoneKit.css). The layouts themselves are each module's own: Goals, Habits and Routines do not share a dashboard, and Shopping is not a task list.

| Part | Purpose |
| --- | --- |
| `PhoneToolbar` | The module's own status line (for example "3 today · 0 upcoming", or "1 to buy · 1 in the cart · $3.00"), its most-used tools and one overflow menu named after the module ("More tasks options"). |
| `PhoneSection` / `PhoneItemRow` | Grouped rows with a one-tap check or Done control, short facts and an Open button. The control's accessible name says what it does ("Check in Drink water today", "Mark "Water plants" done today"). |
| `PhoneDetailSheet` | The focused sheet for one record. It holds everything the desktop card showed, so nothing is lost when the row stays short. |
| `useModuleSurface` / `menuEntriesFor` | The module's customization: which sections and actions show, and where (header, FAB or menu). These are read from [`moduleSurfaces.ts`](../../src/core/registry/moduleSurfaces.ts) for the current module, presentation and device. |
| `useModuleSettingsEntry` | One Settings entry per module. Persistent configuration lives in the Settings Center module page, not on the module screen. |
| `SurfaceActionProxy` | Keeps registered actions (`data-action`) dispatchable when their button sits in the menu or is hidden. Shortcuts, Game Menu quick actions and controllers keep working. |

## 3. Purpose-designed modules

Interaction counts are taps from the module's first screen, counted on the 390×844 builds of 5.1.4 and 5.1.5 with the sample data. Typing counts as one step. "Controls on the first screen" and page height come from each capture folder's `index.json`.

### Today (`TodaySpread.tsx`, `renderPhoneToday`)

- **Purpose:** what is left of the day, and what to do next.
- **Before (5.1.4):**
  - one page of the open-book spread with a 4,399 px page, and the timeline, top tasks, quick capture, notes, journal and widgets stacked in one column;
  - settings came from a drawer.
- **After (5.1.5):**
  - The page is 1,384 px.
  - A status line reads "N still to come · N tasks open · N chores due".
  - A day switcher offers Previous, a date sheet, Next and Today.
  - Three tabs:
    - **Plan:** still to come with times, earlier events to review, a load meter, free time, priorities, tasks with quick add, and the chores due with Done;
    - **Notes:** daily notes and the journal;
    - **At a glance:** widgets.
  - Events and tasks open focused sheets:
    - event: open in Calendar, log the actual time, review;
    - task: complete, prioritize, find time, rename, all details, Trash.
  - The menu holds the week, month and year spreads, rollover, calm mode and settings.
- **Workflows:**
  - Add a task for today: FAB, title, Add (3) → type in quick add, Enter (2).
  - Mark a chore done from Today: 1 → 1, but before it sat below the timeline, top tasks, notes and journal on a 4,399 px page; now it is in the Plan tab after the tasks.
  - See tomorrow: 1 → 1 (Next day).
- **Customization elements (10):** quick add (essential), date picker, summary, priorities, free time (detailed), chores, notes, at a glance, Calendar, planned and actual times (detailed).

### Tasks (`TasksView.tsx`, `renderPhoneTasks`)

- **Purpose:** decide what to do next and tick it off.
- **Before:**
  - a header block with Task Calendar, Carry Forward Past, a favorites limit, List/Board, display settings, then Sort & filter;
  - task cards with 8–10 buttons each;
  - 28 controls on the first screen.
- **After:**
  - 18 controls on the first screen, with no page scroll needed for the sample day.
  - A status line ("3 today · 0 upcoming").
  - Tabs: Today (overdue, earlier days, today), Upcoming by day, Inbox, Projects, All and Done.
  - A quick add that files a new task into the list in view, plus "Move to today" for earlier days.
  - Each task row has a check and short facts.
  - The task sheet holds timers, Log Done, favorite, scheduling, edit, subtasks and details.
  - The menu holds the board (one column at a time), Task Calendar, carry-forward, Sort & filter and settings.
- **Workflows:**
  - Add a task for today: New task, title, date, Add (4) → quick add, Enter (2).
  - See upcoming tasks: Sort & filter, choose a range (2+) → Upcoming (1).
  - Complete: 1 → 1.
- **Customization elements:** 8.

### Chores (`ChoresView.tsx`, `renderPhoneChores`)

- **Purpose:** what needs doing now, and in which room.
- **Before:**
  - a 1,628 px page with 19 controls on the first screen;
  - room health and Sort & filter as disclosures above the chore cards.
- **After:**
  - one screen (844 px) with 13 controls;
  - Due (overdue, then today), Upcoming by day, Rooms and All, with a Done button on every chore;
  - room health as room shortcuts, each room with its chores and Rename;
  - the chore's full card (another date, reschedule, history, checklist) in a focused sheet;
  - replay, export, Sort & filter and settings in the menu.
- **Workflows:**
  - Mark a due chore done: 1 → 1.
  - See one room's chores: open Room Health, choose a room (2) → Rooms, the room (2), with that room's chores listed.
  - Reschedule: open the card's controls (2) → the row, Reschedule (2).
- **Customization elements:** 7.

### Goals (`GoalsHabitsView.tsx`, `renderPhoneGoals`)

- **Purpose:** progress toward each target.
- **Before:**
  - one card per goal with every milestone, Block Time and delete button and the related-records panel inline;
  - 18 controls on the first screen for one goal.
- **After:**
  - 4 controls;
  - a status line ("N in progress · N reached · N% average");
  - In progress and Reached sections, each goal with its percentage, a progress bar, time left (or Reached) and the next milestone;
  - the goal sheet holds the milestones (tick, add, time-block, delete), links and calendar, Edit and Trash;
  - search and sort in the toolbar.
- **Workflows:**
  - See the next step of every goal: scroll each card (n) → visible in each row (0).
  - Tick a milestone: 1 → open the goal, tick (2), a deliberate trade for a short list.
  - Add a milestone: 2 → 3.
- **Customization elements:** 5.

### Habits and Routines (`GoalsHabitsView.tsx`, `renderPhoneHabits`)

- **Purpose:** daily check-ins, the week's rhythm and routines to run.
- **Before:**
  - habit cards with a 28-day grid each;
  - the routine builder and Sort & filter in disclosures on the same page;
  - 15 controls on the first screen.
- **After:**
  - Today, Week and Routines tabs:
    - **Today:** to do, done and not scheduled, each with one-tap check-in, +1 for counted habits, its streak and the last 28 days;
    - **Week:** seven tappable days per habit, with rest and travel days;
    - **Routines:** each routine run in order from a focused sheet ("Run all N steps (M min)");
  - excuse mode in the menu.
- **Workflows:**
  - Check in: 1 → 1.
  - Fix yesterday's check-in: find the day in the card's grid (1, small target) → Week, the day (2, full-size target).
  - Run a routine: open the routine builder, Run (2) → Routines, Run (2).
- **Customization elements:** 7.

### Shopping (`GroceryView.tsx`, `renderPhoneShopping`)

- **Purpose:** buy what is needed, store by store, aisle by aisle.
- **Before:**
  - stores in a scrolling row, Sort & filter, then item cards with quantity and price fields inline;
  - 12 controls on the first screen.
- **After:**
  - 10 controls;
  - a status line ("N to buy · N in the cart · $X");
  - store chips with what is left at each;
  - a quick add that files each item in its aisle;
  - needed items grouped by aisle with a one-tap check into the cart;
  - the cart at the bottom with Finish shopping into the pantry;
  - the item sheet holds the quantity stepper, price, expiry, Put in the cart, Edit and Remove;
  - receipts, par drops, Finance and Sort & filter in the menu.
- **Workflows:**
  - Add an item: Add item, name, Add (3) → quick add, Enter (2).
  - Put an item in the cart: 1 → 1.
  - Finish shopping: 1 → 1 (unchanged; still confirms).
- **Customization elements:** 7.

In every redesigned module, the desktop (Simple and Advanced) screen is unchanged and no functionality was removed. Each capability on the desktop screen is reachable from the phone screen, its sheets or its menu. [`tests/phoneScreens24.test.tsx`](../../tests/phoneScreens24.test.tsx) runs those workflows against the phone screens.

## 4. Settings moved out of module screens (UX-24-E1)

Persistent configuration that used to sit on module screens now lives in Settings → Modules → *module* in the [Settings Center](../../src/components/Settings/center/). Every module screen reaches it through one Settings entry (the gear in the header, or the module menu on a redesigned phone screen). The value is the same one the Settings Center edits; see [REGISTRY_INVENTORY.md](REGISTRY_INVENTORY.md).

The settings drawers of Today, Calendar, Task Calendar, the Time Suite, Diary and Quick Glance were replaced by module settings panels. Operational controls (filters, the Sort & filter bar, view switches, timers) stay in their modules (UX-24-E2).

**Responsive defects fixed in 2.4 outside the six redesigns:**
- All-in-One's section shortcuts had shrunk to 22 px buttons with overlapping labels (5.1.4). They now keep their full labels in a scrolling row.
- Expanding All-in-One stacked every embedded module's floating button in one spot, so only the last could be tapped (since 2.2). Embedded sections now show their primary action in place at the end of the section, and only Today's Add to Today floats.

## 5. Every routed view

**Legend:**
- **Status:** **P** purpose-designed in 2.4 · **D** dedicated since 2.1 · **F** fitted in 2.2, redesign pending.
- **Height** and **controls** are the page height and the number of controls on the first screen, before (5.1.4) → after (5.1.5).
- **Registered:** settings / actions / widgets / customization elements for the view's module.
- **Changes in views that were not redesigned:**
  - Settings now opens the Settings Center.
  - All-in-One is shorter because its Today section renders the phone Today screen.
  - History shows a review prompt once the capture time passes a sample event.
  - Custom Tab renders its configured view (Calendar in the sample).
  - Every other view is within 100 px of its 5.1.4 height with the same number of first-screen controls.

| View | Module | Status | Phone pattern | Height (px) | Controls | Registered | Phone presentation (P: now; D, F: proposed) | Screens |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `music` | music | D | music | 6,467 → 6,467 | 20 → 20 | 1 / 5 / 1 / 0 | Now Playing first with the queue one swipe away; library, statistics, discovery and smart playlists as tabs | [before](../audits/phase-02-prompt-2.4/screens/5.1.4-phone/music.jpg) · [after](../audits/phase-02-prompt-2.4/screens/5.1.5-phone/music.jpg) |
| `alarms` | time_suite | D | clock | 1,337 → 1,337 | 23 → 23 | 9 / 3 / 3 / 0 | Next alarm first; alarm cards with one-tap on/off; the editor as a sheet | [before](../audits/phase-02-prompt-2.4/screens/5.1.4-phone/alarms.jpg) · [after](../audits/phase-02-prompt-2.4/screens/5.1.5-phone/alarms.jpg) |
| `clock` | time_suite | D | clock | 1,438 → 1,438 | 22 → 22 | 9 / 3 / 3 / 0 | Clock tabs as today; world clocks as rows; the 2.4 Time Suite redesign is pending | [before](../audits/phase-02-prompt-2.4/screens/5.1.4-phone/clock.jpg) · [after](../audits/phase-02-prompt-2.4/screens/5.1.5-phone/clock.jpg) |
| `timers` | time_suite | D | clock | 920 → 920 | 25 → 25 | 9 / 3 / 3 / 0 | Running timers first with large controls; presets as one-tap rows | [before](../audits/phase-02-prompt-2.4/screens/5.1.4-phone/timers.jpg) · [after](../audits/phase-02-prompt-2.4/screens/5.1.5-phone/timers.jpg) |
| `stopwatch` | time_suite | D | clock | 933 → 933 | 14 → 14 | 9 / 3 / 3 / 0 | Large time and Lap/Stop controls in thumb reach; laps as a list | [before](../audits/phase-02-prompt-2.4/screens/5.1.4-phone/stopwatch.jpg) · [after](../audits/phase-02-prompt-2.4/screens/5.1.5-phone/stopwatch.jpg) |
| `chores` | chores | **P** | list | 1,628 → 844 | 19 → 13 | 8 / 2 / 2 / 7 | Due, Upcoming, Rooms and All; a Done button on every chore; the chore card in a sheet | [before](../audits/phase-02-prompt-2.4/screens/5.1.4-phone/chores.jpg) · [after](../audits/phase-02-prompt-2.4/screens/5.1.5-phone/chores.jpg) |
| `calendar` | calendar | F | calendar | 3,336 → 3,340 | 32 → 32 | 13 / 2 / 1 / 0 | Agenda for the phone by default; a day strip; the month as a compact picker; events in sheets | [before](../audits/phase-02-prompt-2.4/screens/5.1.4-phone/calendar.jpg) · [after](../audits/phase-02-prompt-2.4/screens/5.1.5-phone/calendar.jpg) |
| `settings` | settings | F | settings | 1,333 → 1,836 | 10 → 11 | 0 / 1 / 0 / 0 | Settings Center: categories first, one page at a time with Back | [before](../audits/phase-02-prompt-2.4/screens/5.1.4-phone/settings.jpg) · [after](../audits/phase-02-prompt-2.4/screens/5.1.5-phone/settings.jpg) |
| `all_in_one` | all_in_one | F | dashboard | 7,243 → 4,229 | 57 → 56 | 0 / 0 / 0 / 0 | Section shortcuts, then each module section; only Today’s primary action floats | [before](../audits/phase-02-prompt-2.4/screens/5.1.4-phone/all_in_one.jpg) · [after](../audits/phase-02-prompt-2.4/screens/5.1.5-phone/all_in_one.jpg) |
| `quick_glance` | quick_glance | F | dashboard | 1,881 → 1,881 | 16 → 16 | 2 / 0 / 0 / 0 | Widgets as a single column of glanceable cards; quick actions in reach | [before](../audits/phase-02-prompt-2.4/screens/5.1.4-phone/quick_glance.jpg) · [after](../audits/phase-02-prompt-2.4/screens/5.1.5-phone/quick_glance.jpg) |
| `home` | home | F | dashboard | 2,321 → 2,241 | 19 → 19 | 0 / 0 / 3 / 0 | Today’s summary, then module shortcuts; dashboard cards one per row | [before](../audits/phase-02-prompt-2.4/screens/5.1.4-phone/home.jpg) · [after](../audits/phase-02-prompt-2.4/screens/5.1.5-phone/home.jpg) |
| `today` | today | **P** | dashboard | 4,399 → 1,384 | 24 → 21 | 14 / 1 / 2 / 10 | Day switcher; Plan, Notes and At a glance tabs; events and tasks in sheets | [before](../audits/phase-02-prompt-2.4/screens/5.1.4-phone/today.jpg) · [after](../audits/phase-02-prompt-2.4/screens/5.1.5-phone/today.jpg) |
| `digital_planner` | digital_planner | F | tool | 2,118 → 2,116 | 30 → 30 | 0 / 0 / 0 / 0 | One planner page at a time with page tabs as a scrolling row; drawing tools in a sheet | [before](../audits/phase-02-prompt-2.4/screens/5.1.4-phone/digital_planner.jpg) · [after](../audits/phase-02-prompt-2.4/screens/5.1.5-phone/digital_planner.jpg) |
| `planner` | planner | F | tool | 1,865 → 1,861 | 28 → 28 | 0 / 0 / 0 / 0 | One period at a time (week, month, year) with swipe between periods | [before](../audits/phase-02-prompt-2.4/screens/5.1.4-phone/planner.jpg) · [after](../audits/phase-02-prompt-2.4/screens/5.1.5-phone/planner.jpg) |
| `task_calendar` | task_calendar | F | tool | 1,719 → 1,710 | 20 → 20 | 3 / 1 / 0 / 0 | Unscheduled tasks as a list; Schedule as a sheet with estimate and context | [before](../audits/phase-02-prompt-2.4/screens/5.1.4-phone/task_calendar.jpg) · [after](../audits/phase-02-prompt-2.4/screens/5.1.5-phone/task_calendar.jpg) |
| `tasks` | tasks | **P** | list | 1,234 → 844 | 28 → 18 | 8 / 2 / 3 / 8 | Today, Upcoming, Inbox, Projects, All and Done; quick add; the task in a sheet | [before](../audits/phase-02-prompt-2.4/screens/5.1.4-phone/tasks.jpg) · [after](../audits/phase-02-prompt-2.4/screens/5.1.5-phone/tasks.jpg) |
| `history` | history | F | list | 1,107 → 1,386 | 7 → 8 | 0 / 0 / 0 / 0 | Filters as chips, then a dated list; summary tiles behind a Summary tab | [before](../audits/phase-02-prompt-2.4/screens/5.1.4-phone/history.jpg) · [after](../audits/phase-02-prompt-2.4/screens/5.1.5-phone/history.jpg) |
| `reports` | reports | F | dashboard | 1,291 → 1,287 | 11 → 11 | 0 / 1 / 0 / 0 | One report at a time with the period as chips; details in sheets | [before](../audits/phase-02-prompt-2.4/screens/5.1.4-phone/reports.jpg) · [after](../audits/phase-02-prompt-2.4/screens/5.1.5-phone/reports.jpg) |
| `events` | events | F | list | 844 → 844 | 21 → 21 | 0 / 1 / 0 / 0 | Upcoming occasions as a list with days to go; add and edit in sheets | [before](../audits/phase-02-prompt-2.4/screens/5.1.4-phone/events.jpg) · [after](../audits/phase-02-prompt-2.4/screens/5.1.5-phone/events.jpg) |
| `notes` | notes | F | editor | 1,115 → 1,115 | 25 → 25 | 6 / 1 / 0 / 0 | Note list with search and folders as chips; the editor full screen | [before](../audits/phase-02-prompt-2.4/screens/5.1.4-phone/notes.jpg) · [after](../audits/phase-02-prompt-2.4/screens/5.1.5-phone/notes.jpg) |
| `thoughts` | thoughts | F | list | 997 → 993 | 12 → 12 | 0 / 1 / 0 / 0 | Capture box first; inbox as a list; triage actions in a sheet | [before](../audits/phase-02-prompt-2.4/screens/5.1.4-phone/thoughts.jpg) · [after](../audits/phase-02-prompt-2.4/screens/5.1.5-phone/thoughts.jpg) |
| `diary` | diary | F | editor | 4,889 → 4,889 | 26 → 26 | 1 / 1 / 0 / 0 | Today’s entry first; mood and trackers as quick taps; history as a calendar strip | [before](../audits/phase-02-prompt-2.4/screens/5.1.4-phone/diary.jpg) · [after](../audits/phase-02-prompt-2.4/screens/5.1.5-phone/diary.jpg) |
| `learning` | learning | F | list | 844 → 844 | 5 → 5 | 0 / 1 / 0 / 0 | Today’s review deck first with large answer buttons; the shelf as a tab | [before](../audits/phase-02-prompt-2.4/screens/5.1.4-phone/learning.jpg) · [after](../audits/phase-02-prompt-2.4/screens/5.1.5-phone/learning.jpg) |
| `countdown` | countdown | F | list | 844 → 844 | 5 → 5 | 0 / 1 / 1 / 0 | Countdowns as a list ordered by days left; editor as a sheet | [before](../audits/phase-02-prompt-2.4/screens/5.1.4-phone/countdown.jpg) · [after](../audits/phase-02-prompt-2.4/screens/5.1.5-phone/countdown.jpg) |
| `recipes` | recipes | F | list | 844 → 844 | 5 → 5 | 0 / 1 / 0 / 0 | Recipe list with search; the recipe card and Cooking Mode full screen | [before](../audits/phase-02-prompt-2.4/screens/5.1.4-phone/recipes.jpg) · [after](../audits/phase-02-prompt-2.4/screens/5.1.5-phone/recipes.jpg) |
| `pantry` | pantry | F | list | 1,059 → 1,055 | 28 → 28 | 0 / 1 / 1 / 0 | Expiring soon first; zones as chips; one-tap use and restock | [before](../audits/phase-02-prompt-2.4/screens/5.1.4-phone/pantry.jpg) · [after](../audits/phase-02-prompt-2.4/screens/5.1.5-phone/pantry.jpg) |
| `meals` | meals | F | list | 2,678 → 2,674 | 19 → 19 | 0 / 1 / 1 / 0 | This week as days; tap a slot to log or plan; insights as a tab | [before](../audits/phase-02-prompt-2.4/screens/5.1.4-phone/meals.jpg) · [after](../audits/phase-02-prompt-2.4/screens/5.1.5-phone/meals.jpg) |
| `shopping` | shopping | **P** | list | 844 → 844 | 12 → 10 | 0 / 1 / 0 / 7 | Store chips, quick add, aisles with one-tap check into the cart, Finish shopping | [before](../audits/phase-02-prompt-2.4/screens/5.1.4-phone/shopping.jpg) · [after](../audits/phase-02-prompt-2.4/screens/5.1.5-phone/shopping.jpg) |
| `receipts` | receipts | F | list | 1,003 → 999 | 16 → 16 | 0 / 1 / 0 / 0 | Scan first; recent receipts as a list; review stages one at a time | [before](../audits/phase-02-prompt-2.4/screens/5.1.4-phone/receipts.jpg) · [after](../audits/phase-02-prompt-2.4/screens/5.1.5-phone/receipts.jpg) |
| `goals` | goals | **P** | list | 993 → 844 | 18 → 4 | 0 / 1 / 1 / 5 | In progress and Reached with percentage and next milestone; the goal in a sheet | [before](../audits/phase-02-prompt-2.4/screens/5.1.4-phone/goals.jpg) · [after](../audits/phase-02-prompt-2.4/screens/5.1.5-phone/goals.jpg) |
| `habits` | habits | **P** | list | 895 → 844 | 15 → 9 | 0 / 1 / 0 / 7 | Today, Week and Routines tabs; one-tap check-in; routines run in order | [before](../audits/phase-02-prompt-2.4/screens/5.1.4-phone/habits.jpg) · [after](../audits/phase-02-prompt-2.4/screens/5.1.5-phone/habits.jpg) |
| `household` | household | F | list | 844 → 844 | 4 → 4 | 0 / 1 / 0 / 0 | Members with their share of the load; the fairness detail in a sheet | [before](../audits/phase-02-prompt-2.4/screens/5.1.4-phone/household.jpg) · [after](../audits/phase-02-prompt-2.4/screens/5.1.5-phone/household.jpg) |
| `people` | people | F | list | 844 → 844 | 5 → 5 | 0 / 1 / 0 / 0 | People to contact soon first; gifts and reminders in the person’s sheet | [before](../audits/phase-02-prompt-2.4/screens/5.1.4-phone/people.jpg) · [after](../audits/phase-02-prompt-2.4/screens/5.1.5-phone/people.jpg) |
| `health` | health | F | dashboard | 970 → 966 | 9 → 9 | 0 / 1 / 0 / 0 | Today’s medications and measurements first; history as a tab | [before](../audits/phase-02-prompt-2.4/screens/5.1.4-phone/health.jpg) · [after](../audits/phase-02-prompt-2.4/screens/5.1.5-phone/health.jpg) |
| `finance` | finance | F | dashboard | 1,317 → 1,317 | 19 → 19 | 1 / 1 / 0 / 0 | Bills due and balance first; transactions as a list; budgets as a tab | [before](../audits/phase-02-prompt-2.4/screens/5.1.4-phone/finance.jpg) · [after](../audits/phase-02-prompt-2.4/screens/5.1.5-phone/finance.jpg) |
| `media` | media | F | list | 844 → 844 | 12 → 12 | 0 / 0 / 0 / 0 | Currently reading, watching and playing first; the shelf as a list | [before](../audits/phase-02-prompt-2.4/screens/5.1.4-phone/media.jpg) · [after](../audits/phase-02-prompt-2.4/screens/5.1.5-phone/media.jpg) |
| `travel` | travel | F | list | 844 → 844 | 5 → 5 | 0 / 1 / 0 / 0 | Next trip first with its itinerary; packing as a checklist | [before](../audits/phase-02-prompt-2.4/screens/5.1.4-phone/travel.jpg) · [after](../audits/phase-02-prompt-2.4/screens/5.1.5-phone/travel.jpg) |
| `home_assets` | home_assets | F | list | 844 → 844 | 12 → 12 | 0 / 1 / 0 / 0 | Maintenance due first; asset groups as chips; care logs in sheets | [before](../audits/phase-02-prompt-2.4/screens/5.1.4-phone/home_assets.jpg) · [after](../audits/phase-02-prompt-2.4/screens/5.1.5-phone/home_assets.jpg) |
| `lab` | lab | F | tool | 864 → 860 | 19 → 19 | 0 / 1 / 0 / 0 | Today’s runs and inventory alerts first; protocols as a list | [before](../audits/phase-02-prompt-2.4/screens/5.1.4-phone/lab.jpg) · [after](../audits/phase-02-prompt-2.4/screens/5.1.5-phone/lab.jpg) |
| `calculator` | calculator | F | tool | 1,415 → 1,415 | 34 → 34 | 0 / 1 / 0 / 0 | Calculator full screen; history and graph as tabs | [before](../audits/phase-02-prompt-2.4/screens/5.1.4-phone/calculator.jpg) · [after](../audits/phase-02-prompt-2.4/screens/5.1.5-phone/calculator.jpg) |
| `spreadsheets` | spreadsheets | F | tool | 974 → 974 | 10 → 10 | 0 / 1 / 0 / 0 | Sheet list; one sheet full screen with a cell editor bar | [before](../audits/phase-02-prompt-2.4/screens/5.1.4-phone/spreadsheets.jpg) · [after](../audits/phase-02-prompt-2.4/screens/5.1.5-phone/spreadsheets.jpg) |
| `presentations` | presentations | F | tool | 844 → 844 | 2 → 2 | 0 / 1 / 0 / 0 | Deck list; slide-by-slide editor; present full screen | [before](../audits/phase-02-prompt-2.4/screens/5.1.4-phone/presentations.jpg) · [after](../audits/phase-02-prompt-2.4/screens/5.1.5-phone/presentations.jpg) |
| `projects` | projects | F | list | 844 → 844 | 7 → 7 | 0 / 1 / 0 / 0 | Project list with progress; the project full screen with milestones and links | [before](../audits/phase-02-prompt-2.4/screens/5.1.4-phone/projects.jpg) · [after](../audits/phase-02-prompt-2.4/screens/5.1.5-phone/projects.jpg) |
| `game_dev` | game_dev | F | tool | 844 → 844 | 3 → 3 | 0 / 0 / 0 / 0 | Project list; one tool at a time full screen | [before](../audits/phase-02-prompt-2.4/screens/5.1.4-phone/game_dev.jpg) · [after](../audits/phase-02-prompt-2.4/screens/5.1.5-phone/game_dev.jpg) |
| `book_writing` | book_writing | F | editor | 844 → 844 | 4 → 4 | 0 / 1 / 0 / 0 | Chapters list; the chapter editor full screen | [before](../audits/phase-02-prompt-2.4/screens/5.1.4-phone/book_writing.jpg) · [after](../audits/phase-02-prompt-2.4/screens/5.1.5-phone/book_writing.jpg) |
| `kanban` | kanban | F | board | 1,133 → 1,133 | 23 → 23 | 0 / 1 / 0 / 0 | One column at a time with swipe; cards in sheets; move as an action | [before](../audits/phase-02-prompt-2.4/screens/5.1.4-phone/kanban.jpg) · [after](../audits/phase-02-prompt-2.4/screens/5.1.5-phone/kanban.jpg) |
| `whiteboard` | whiteboard | F | tool | 844 → 844 | 2 → 2 | 0 / 1 / 0 / 0 | Canvas full screen with a compact tool bar | [before](../audits/phase-02-prompt-2.4/screens/5.1.4-phone/whiteboard.jpg) · [after](../audits/phase-02-prompt-2.4/screens/5.1.5-phone/whiteboard.jpg) |
| `code_studio` | code_studio | F | tool | 844 → 844 | 2 → 2 | 0 / 1 / 0 / 0 | File list; the editor full screen with a run bar | [before](../audits/phase-02-prompt-2.4/screens/5.1.4-phone/code_studio.jpg) · [after](../audits/phase-02-prompt-2.4/screens/5.1.5-phone/code_studio.jpg) |
| `photo_studio` | photo_studio | F | tool | 867 → 867 | 7 → 7 | 0 / 0 / 0 / 0 | Photo grid; the editor full screen with tools in a sheet | [before](../audits/phase-02-prompt-2.4/screens/5.1.4-phone/photo_studio.jpg) · [after](../audits/phase-02-prompt-2.4/screens/5.1.5-phone/photo_studio.jpg) |
| `scanner` | scanner | F | tool | 844 → 844 | 4 → 4 | 0 / 1 / 0 / 0 | Camera first; scanned pages as a strip; export in a sheet | [before](../audits/phase-02-prompt-2.4/screens/5.1.4-phone/scanner.jpg) · [after](../audits/phase-02-prompt-2.4/screens/5.1.5-phone/scanner.jpg) |
| `pdf_studio` | pdf_studio | F | tool | 844 → 844 | 4 → 4 | 0 / 0 / 0 / 0 | Document list; one page at a time with tools in a sheet | [before](../audits/phase-02-prompt-2.4/screens/5.1.4-phone/pdf_studio.jpg) · [after](../audits/phase-02-prompt-2.4/screens/5.1.5-phone/pdf_studio.jpg) |
| `files` | files | F | list | 1,884 → 1,884 | 15 → 15 | 0 / 1 / 0 / 0 | Recent files first; folders as a list; actions in a sheet | [before](../audits/phase-02-prompt-2.4/screens/5.1.4-phone/files.jpg) · [after](../audits/phase-02-prompt-2.4/screens/5.1.5-phone/files.jpg) |
| `spaces` | spaces | F | list | 844 → 844 | 1 → 1 | 0 / 0 / 0 / 0 | Spaces as cards; a space full screen | [before](../audits/phase-02-prompt-2.4/screens/5.1.4-phone/spaces.jpg) · [after](../audits/phase-02-prompt-2.4/screens/5.1.5-phone/spaces.jpg) |
| `custom_tab` | custom_tab | F | list | 3,336 → 3,340 | 32 → 32 | 0 / 0 / 0 / 0 | Renders its configured view with that view’s phone presentation | [before](../audits/phase-02-prompt-2.4/screens/5.1.4-phone/custom_tab.jpg) · [after](../audits/phase-02-prompt-2.4/screens/5.1.5-phone/custom_tab.jpg) |
| `insights` | insights | F | dashboard | 844 → 844 | 4 → 4 | 0 / 0 / 0 / 0 | One insight at a time; heatmaps fitted to the width | [before](../audits/phase-02-prompt-2.4/screens/5.1.4-phone/insights.jpg) · [after](../audits/phase-02-prompt-2.4/screens/5.1.5-phone/insights.jpg) |
| `rituals` | rituals | F | list | 844 → 844 | 10 → 10 | 0 / 0 / 0 / 0 | Rituals as a list with Start; context modes as chips | [before](../audits/phase-02-prompt-2.4/screens/5.1.4-phone/rituals.jpg) · [after](../audits/phase-02-prompt-2.4/screens/5.1.5-phone/rituals.jpg) |
| `automations` | automations | F | list | 844 → 844 | 3 → 3 | 0 / 1 / 0 / 0 | Automations as a list with on/off; the editor as a sheet | [before](../audits/phase-02-prompt-2.4/screens/5.1.4-phone/automations.jpg) · [after](../audits/phase-02-prompt-2.4/screens/5.1.5-phone/automations.jpg) |
| `shared` | shared | F | list | 844 → 844 | 12 → 12 | 0 / 1 / 0 / 0 | Shared items as a list grouped by person; actions in a sheet | [before](../audits/phase-02-prompt-2.4/screens/5.1.4-phone/shared.jpg) · [after](../audits/phase-02-prompt-2.4/screens/5.1.5-phone/shared.jpg) |
| `smart_home` | smart_home | F | dashboard | 1,143 → 1,139 | 13 → 13 | 1 / 1 / 0 / 0 | Favorites and rooms first; device controls as large toggles; scenes as chips | [before](../audits/phase-02-prompt-2.4/screens/5.1.4-phone/smart_home.jpg) · [after](../audits/phase-02-prompt-2.4/screens/5.1.5-phone/smart_home.jpg) |
| `ai_assistant` | ai_assistant | F | reader | 1,149 → 1,145 | 9 → 9 | 1 / 1 / 0 / 0 | Conversation full screen with the composer at the bottom | [before](../audits/phase-02-prompt-2.4/screens/5.1.4-phone/ai_assistant.jpg) · [after](../audits/phase-02-prompt-2.4/screens/5.1.5-phone/ai_assistant.jpg) |
| `guide` | guide | F | reader | 10,618 → 10,614 | 6 → 6 | 0 / 1 / 0 / 0 | Search first; topics as a list; one article at a time | [before](../audits/phase-02-prompt-2.4/screens/5.1.4-phone/guide.jpg) · [after](../audits/phase-02-prompt-2.4/screens/5.1.5-phone/guide.jpg) |
| `trash` | trash | F | list | 844 → 844 | 3 → 3 | 0 / 1 / 0 / 0 | Deleted items as a list; restore and delete in a sheet with confirmation | [before](../audits/phase-02-prompt-2.4/screens/5.1.4-phone/trash.jpg) · [after](../audits/phase-02-prompt-2.4/screens/5.1.5-phone/trash.jpg) |

## 6. Redesigning the next module

Each redesign so far followed the same steps. Keep the desktop screen as it is and add the phone screen beside it.

1. **Share what both layouts need.** Move the shared parts into constants in the module: add forms, the Sort & filter bar and edit dialogs. The desktop JSX and the phone screen both render them, so their behavior and validation stay identical.
2. **Add `renderPhone<Module>()` and return it early.** Add `if (isPhone) return renderPhone<Module>();` after every hook. Build the screen from PhoneKit around what the module is for on a phone:
   - a status line, the most-used tools, the lists in the order people need them and focused detail sheets;
   - one overflow menu with everything else, and the module Settings entry.
3. **Register the module's surface elements.** Add them in [`moduleSurfaces.ts`](../../src/core/registry/moduleSurfaces.ts) with `modes: PHONE`, its tier and its placements. Mark the primary workflow `essential`. Read them with `useModuleSurface` so module customization can show, hide and move them.
4. **Update the matrix.** Wrap the module's entry in [`phoneModeMatrix.ts`](../../src/core/phoneModeMatrix.ts) as `redesigned(done(...), '<what the phone screen renders>', '<one-line headline>')`. Then regenerate [LAYOUT_COMPARISON.md](LAYOUT_COMPARISON.md) with `UPDATE_LAYOUT_LEDGER=1`.
5. **Test the workflows.** Add the module file to `SCREENS` in [`tests/phoneScreens24.test.tsx`](../../tests/phoneScreens24.test.tsx), with tests for:
   - its main workflows;
   - its customization elements;
   - the absence of unregistered settings on the phone screen.
6. **Check it in a browser.** Use 320, 390 and 480 px wide, with the sample data, at 150% and 200% text. Record the before and after captures and the workflow counts here.
7. **Check it with many records.** Page every long list with Show more (30 tasks or 100 chores per section), as Tasks and Chores do, including overdue and earlier sections. Format dates with `formatDateLocalized` or `phoneDayLabel`, never `toLocaleString` per row, since each such call builds a new formatter. Compare the module's navigation time with the published build using `node scripts/bench-presentation.mjs --scale 1` (about 4,700 records; see [PERFORMANCE_BASELINE.md](PERFORMANCE_BASELINE.md)).

**Splice-script pitfalls:**
- In JavaScript, `String.replace` treats `$$`, `$&` and `$'` in the replacement as patterns. Insert code with `split`/`join` instead.
- Keep each file's line endings. Some module files are CRLF in the working tree.

**Suggested order for the pending modules.** Use, then how far the fitted screen is from a phone workflow:
1. Calendar
2. Notes and Thought Inbox
3. Music (the 2.4 additions)
4. the Time Suite
5. Pantry and Meals
6. Finance
7. People and Household
8. Projects and Kanban
9. Diary
10. Smart Home
11. Recipes and Receipts
12. the Studio tools
