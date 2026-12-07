# Redesign directions and storyboards

**Prompt 2.4.1, Checkpoint B.** The storyboard for every routed view in each of the five live layouts, followed by that view's acceptance checks. Batches 2.4.2–2.4.8 implement these. Minimalist (2.5) and Custom (2.6) have no directions yet.

**Related records:**

- [Design system](DESIGN_SYSTEM.md): contracts and composition primitives.
- [Redesign acceptance](REDESIGN_ACCEPTANCE.md): rubric, owner checklist and gate.
- [Redesign ledger in code](../../src/core/registry/redesignCoverage.ts): statuses.
- [Presentation inventory](presentation-inventory.json): the nested dialogs, sheets, forms and tabs that each view's batch covers.

## How to read this

Each view lists:

- its batch;
- its main composition primitive (see the design system), and any piece worth keeping;
- one direction per layout;
- its acceptance checks.

The directions are about arrangement, emphasis and input. They change no records and no business logic, and no feature disappears: a feature that Simple does not show at first stays one labelled step away.

When the batch has the module's real data, it may refine a direction for a reason it records, such as a usability finding, a platform constraint or an owner decision. Those reasons belong in the phase record and the redesign ledger, never in silence.

Every view's acceptance also includes the shared checks in [Redesign acceptance](REDESIGN_ACCEPTANCE.md#4-shared-checks-for-every-route), which apply to every route without being repeated here:

- the same seeded data and actions in all five layouts;
- Back and Escape order;
- drafts kept;
- settings hidden by default;
- widths from 320 to 3840 px;
- text at 150 % and 200 %;
- focus and screen-reader order;
- touch targets;
- no unintended overflow;
- captures before and after.

## 2.4.2 Planning core

### `today`: Today

Batch 2.4.2.

**Composition:** agenda and dashboard. **Keep:** the 2.4 Phone daily spread, purpose-designed and with its review pending (evidence: `docs/audits/phase-02-prompt-2.4.1/screens/5.1.6/phone/today.jpg`).

- **Simple:** One "now and next" column.
  - The current time block comes first, then the three top tasks with large check buttons, then the rest of today's events.
  - Quick capture is one labelled button.
  - Daily notes and weather sit behind a "Show the rest of today" row.
- **Advanced:** The two-page spread on wide screens.
  - Left page: the schedule timeline. Right page: the top tasks and the daily note sections.
  - Toolbar: the date navigator, "Go to a date" and "Add to Today".
- **Phone:** Refine the 2.4 spread.
  - The status line names the next event, and the top three keep their one-tap checks.
  - The timeline is split into morning, afternoon and evening.
  - Capture floats above the navigation. The open-book view stays an option.
- **Game Menu:** A day board of four large focusable columns: Now, Top three, Schedule and Notes.
  - Previous and next buttons step through days.
  - Pressing A on a focused task completes it.
- **Computer:** A day workspace.
  - Timeline pane, task pane with keyboard completion, and an inspector for the selected item.
  - The `[` and `]` keys change the day without leaving the keyboard.
- **Acceptance:** In each layout, with the same seeded day:
  - complete a task, add an item to Today, jump to another date and open a daily note;
  - at 390 px, the current block is visible without scrolling.

### `tasks`: Tasks

Batch 2.4.2.

**Composition:** list and detail. **Keep:** the 2.4 Phone task list with sections and one-tap completion (`screens/5.1.6/phone/tasks.jpg`), and the 5.1.5 search and backlog paging.

- **Simple:** Three plain tabs: Today, Upcoming and Inbox.
  - Each task row has a large checkbox and its due date in words.
  - "New task" opens a short form that asks title, date and list, with More for the rest.
- **Advanced:**
  - A list pane with saved filters, sorting and multi-select bulk actions in the toolbar.
  - The opened task appears in a side pane with subtasks, links and history.
  - The board view stays as its own tab.
- **Phone:**
  - Refine the sectioned list: the status line counts due and overdue tasks.
  - Search stays pinned while results page.
  - Swipe-free row actions sit in the row menu. The task opens as a page with Back, and new tasks open in a form sheet.
- **Game Menu:** Large task rows grouped by Overdue, Today and Later, with group paging.
  - A completes the focused task and X opens it.
  - The new-task form is a full-height panel with big fields.
- **Computer:**
  - Dense task table with sortable columns.
  - Keyboard: arrow keys move through tasks, Space completes, Enter opens in the inspector, Ctrl+N creates a task.
  - The board and calendar open as workspace tabs.
- **Acceptance:** Create, complete, reschedule, filter and bulk-move tasks.
  - Search a 10,000-task fixture without blocking typing.
  - Open the board.
  - Check the favorite limit message in every layout.

### `calendar`: Calendar

Batch 2.4.2.

**Composition:** agenda, with a time grid. **Keep:** the flow calendar's day, week and month grids, conflict inspector and secondary time zone.

- **Simple:** An agenda first: today and the next seven days as a readable list.
  - A month overview sits behind one button. "New event" asks title, day and time.
  - Conflicts appear as plain warnings on the event.
- **Advanced:**
  - The week grid with a mini-month and calendar list beside it.
  - Filters and the view switcher (day, week, month) sit in the toolbar.
  - The conflict inspector opens as a pane.
- **Phone:**
  - A three-day or single-day timeline sized for the thumb, with the month strip collapsible above it.
  - Events open as pages, and the event form is a sheet with all-day and repeat near the top.
- **Game Menu:**
  - A week of large day columns. Up and down move through events; the paging buttons move by week.
  - The selected event's details fill a panel, and "New event" is the first item of the band.
- **Computer:**
  - Week grid, calendar list and event inspector as three panes.
  - Drag or keyboard resizing of events; shortcuts for day, week and month.
  - The secondary time zone is shown in the gutter.
- **Acceptance:** In every layout:
  - create, move and delete an event;
  - resolve a conflict in the inspector;
  - switch day, week and month;
  - 10,000-operation timing stays within the 5.1.6 baseline.

### `task_calendar`: Task Calendar

Batch 2.4.2.

**Composition:** agenda, with scheduling slots.

- **Simple:**
  - Today's open slots listed as "Free from 10:00 to 11:30".
  - Each slot offers a large "Fill this slot" button that suggests tasks that fit the time.
- **Advanced:** Unscheduled tasks on the left, a day or week slot grid on the right, and the context and estimate filters above both.
- **Phone:** A single-day slot list.
  - Tapping a free slot opens a sheet of fitting tasks, sorted by estimate and context.
  - Scheduled blocks show their task with a one-tap Done.
- **Game Menu:**
  - Slots as a vertical rail of large cards.
  - Choosing a slot opens a panel of candidate tasks to pick with A.
  - The paging buttons change the day.
- **Computer:**
  - Backlog pane, slot grid and task inspector.
  - Keyboard: move a task with Ctrl+arrow keys; estimates editable inline.
- **Acceptance:** Schedule, unschedule and complete a task in a slot, using the context filter, in every layout. No scheduling decision differs between layouts.

### `planner`: Week / Month / Year

Batch 2.4.2.

**Composition:** dashboard, with paper spreads. **Keep:** the paper-style spreads and their period navigation.

- **Simple:**
  - The current week as seven stacked day cards.
  - Month and year sit behind one "Bigger picture" button.
  - Writing in a day card is a single field.
- **Advanced:** Real paper spreads.
  - The week opens as two facing pages and the month as a grid page.
  - The year shows twelve mini-months. A period switcher and paper options sit in the toolbar.
- **Phone:**
  - One day page at a time; swiping or tapping changes the day.
  - A week strip on top shows which days have entries.
  - Month and year are a vertically scrolling list of mini-calendars.
- **Game Menu:**
  - Week, month and year as three focusable tabs.
  - In the week, each day is a large tile; in the month, each week is a row of tiles.
  - The paging buttons move by period.
- **Computer:**
  - The spread at full width, with a navigator pane listing periods.
  - An inspector for the selected day's items. Keyboard moves between periods.
- **Acceptance:** Write in a day, navigate week to month to year and back, and confirm that period and scroll are kept on Back in every layout.

### `projects`: Projects

Batch 2.4.2.

**Composition:** master and detail. **Keep:** progress, milestones and custom record types.

- **Simple:**
  - Active projects as cards with a progress bar and the next milestone.
  - A project opens to its next steps first; custom record types sit behind More.
- **Advanced:**
  - A project list beside the project page: progress, milestones, related tasks and custom records in tabs.
  - The custom types editor is its own tab.
- **Phone:**
  - The project list shows progress rings.
  - The project page shows sections in order (Next, Milestones, Tasks, Records).
  - Adding to the project uses a sheet.
- **Game Menu:**
  - Projects as large tiles with progress.
  - The project panel has a focusable band of Next, Milestones, Tasks and Records.
- **Computer:**
  - A project tree (projects with sub-items), the project page, and an inspector for the selected milestone or record.
  - Custom types open in a workspace tab.
- **Acceptance:**
  - Create a project and add a milestone, a related task and a custom record.
  - Mark progress.
  - Edit a custom type in every layout.

### `goals`: Goals

Batch 2.4.2.

**Composition:** dashboard. **Keep:** the 2.4 Phone goals screen (`screens/5.1.6/phone/goals.jpg`).

- **Simple:** Each goal as one card that names the target, current progress in words and the next milestone, with "Log progress" as its button.
- **Advanced:**
  - A goal list with sorting beside a goal page.
  - The goal page holds a progress chart, a milestones checklist, linked habits and history.
- **Phone:**
  - Refine the 2.4 cards.
  - Logging progress is a sheet with a number pad and quick increments.
  - Milestones expand in place.
- **Game Menu:**
  - Goals as large tiles with progress rings; A logs progress and Y opens details.
  - Sorting moves to a focusable menu.
- **Computer:**
  - Goal table with columns for target, progress, deadline and pace.
  - A chart pane and inspector. Keyboard logging.
- **Acceptance:** Create a goal, log progress, complete a milestone, sort, and link a habit in every layout.

### `habits`: Habits & Routines

Batch 2.4.2.

**Composition:** list and detail, with check-ins. **Keep:** the 2.4 Phone habit check-ins (`screens/5.1.6/phone/habits.jpg`).

- **Simple:**
  - "Today's habits" as big check buttons with streak counts.
  - Routines run one step at a time with Next and Done.
- **Advanced:**
  - A habit grid of the last weeks with check-ins, plus the routine list beside it.
  - Sorting and filters in the toolbar; editing habits and routines in dialogs.
- **Phone:**
  - Refine the 2.4 check-in list, with one-tap check-ins and a seven-day dot strip per habit.
  - Routines open as a focused full-screen runner.
- **Game Menu:**
  - Today's habits as a grid of large toggle tiles.
  - A routine runs as a full-screen stage with one large step at a time.
- **Computer:**
  - Habit heatmap pane, routine editor pane and inspector.
  - Keyboard check-in by row; reordering routine steps by keyboard.
- **Acceptance:** Check in, undo, edit a habit, and run and reorder a routine in every layout; streaks match.

### `rituals`: Rituals & Contexts

Batch 2.4.2.

**Composition:** focused record workflow.

- **Simple:**
  - "Start a ritual" as large cards (morning, evening, weekly review).
  - Running one shows one step at a time.
- **Advanced:**
  - The ritual and context list beside the editor with steps and triggers.
  - Context modes appear as a switcher in the toolbar.
- **Phone:**
  - The ritual list with a Start button per ritual.
  - The runner is full-screen with large Next and Skip buttons; editing uses a sheet.
- **Game Menu:**
  - Rituals as tiles.
  - The runner is a stage that A advances; the active context appears in the band.
- **Computer:** Ritual list, step editor and run log as panes; contexts switch from the command palette.
- **Acceptance:** Start, step through, skip and finish a ritual; switch context; edit steps in every layout.

### `digital_planner`: Physical Planner

Batch 2.4.2.

**Composition:** canvas (the planner book). **Keep:** the ring-bound book look, with its pages and tabs.

- **Simple:**
  - Open the book at today's page.
  - Large Previous page and Next page buttons, with tabs listed as words on the page edge.
- **Advanced:**
  - The book as a two-page spread, with tabs on the edge and a page list beside it.
  - Writing tools sit in a toolbar.
- **Phone:**
  - One page fills the screen, with tabs as a scrollable strip.
  - Writing tools sit in a bottom bar, and the page list is a sheet.
- **Game Menu:**
  - The tabs form a focusable band, and the paging buttons turn pages.
  - Writing opens a full-screen page with big tools.
- **Computer:**
  - The spread with a page navigator pane and a tool rail.
  - Keyboard page turning and zoom.
- **Acceptance:** Turn pages, jump by tab, write on a page and find it again in every layout; ink and text are kept.

## 2.4.3 Household and kitchen

### `chores`: Chores

Batch 2.4.3.

**Composition:** list and detail, grouped by room. **Keep:**

- the 2.4 Phone chores screen (`screens/5.1.6/phone/chores.jpg`);
- Room Health accuracy and the room and overdue paging (5.1.5);
- the 5.1.6 recurrence, snooze and reminder features.

- **Simple:**
  - "Due now" chores as large rows with Done.
  - Rooms listed by health in words ("Kitchen needs attention").
  - Recurrence choices are plain sentences.
- **Advanced:**
  - The room list with health bars beside the chore list.
  - Filters, sorting and "Replay another date" in the toolbar; chore editing in a dialog with recurrence and reminders.
- **Phone:**
  - Refine the 2.4 list: room chips, an overdue section first and one-tap Done.
  - Snooze sits in the row menu, and the chore form sheet includes repeat and reminders.
- **Game Menu:**
  - Rooms as large tiles colored by health.
  - Choosing a room opens its chores as a list where A completes.
  - Snooze opens a focusable action panel.
- **Computer:**
  - Room tree, chore table and inspector showing recurrence, history and reminders.
  - Keyboard completion. Room Health appears as a sortable column.
- **Acceptance:**
  - Complete, snooze, edit recurrence, set a reminder, filter by room and replay a date in every layout.
  - Room Health timing stays within the 5.1.6 baseline.

### `household`: Household Fairness

Batch 2.4.3.

**Composition:** dashboard.

- **Simple:** One card per household member showing this week's share and what is theirs today.
- **Advanced:**
  - Member list, fairness chart and responsibility table side by side.
  - Adding a member uses a dialog.
- **Phone:**
  - The member list with share bars.
  - A member page shows their responsibilities, and adding a member uses a sheet.
- **Game Menu:**
  - Members as large avatar tiles.
  - A member panel shows shares and a large "Assign" action.
- **Computer:** Member table with share columns, a fairness trend pane and an assignment inspector.
- **Acceptance:** Add a member, assign a responsibility and read the fairness change in every layout.

### `people`: People & Gifts

Batch 2.4.3.

**Composition:** master and detail.

- **Simple:**
  - "Keep in touch" reminders first, then people alphabetically.
  - A person page shows only contact basics and gift ideas.
- **Advanced:** People list with search beside a person page with tabs (details, reminders, gifts, history).
- **Phone:** An alphabetical list with a pinned search.
  - The person page offers call and message actions where the platform supports them.
  - Gift ideas are added with a sheet.
- **Game Menu:**
  - People as large initial tiles, grouped by keep-in-touch status.
  - The person panel has focusable gift ideas.
- **Computer:** People table, person page and gift inspector; keyboard search and filtering.
- **Acceptance:** Add a person and a gift idea, complete a keep-in-touch reminder and search in every layout.

### `home_assets`: Home, Pets & Bins

Batch 2.4.3.

**Composition:** hierarchy and detail.

- **Simple:** "Coming up" maintenance first, then assets by kind (home, vehicles, pets, plants, bins) as plain lists.
- **Advanced:** Asset categories in a tree beside the asset page with its maintenance history and the next service.
- **Phone:**
  - Category chips.
  - The asset page has a "Log maintenance" sheet.
  - Bin days appear as a small upcoming strip.
- **Game Menu:**
  - Categories as columns, with large asset tiles.
  - Bin day is shown as a large reminder tile.
- **Computer:** Asset tree, maintenance table and inspector; keyboard logging.
- **Acceptance:** Add an asset, log maintenance, read the next due item and check a bin day in every layout.

### `pantry`: Pantry Lots

Batch 2.4.3.

**Composition:** list and detail, with locations. **Keep:** lot expiry tracking and the receipt and recipe links.

- **Simple:** "Use soon" items first with expiry in words, then locations as plain lists; "Add pantry item" asks name, amount and location.
- **Advanced:** Location and category filters beside the lot table (amount, unit, expiry, source), with lot editing in a dialog.
- **Phone:**
  - Location chips.
  - Expiry badges on rows.
  - Quick +/− amount buttons.
  - Adding uses a sheet with a barcode or expiry scan where the platform supports it.
- **Game Menu:**
  - Locations as tiles.
  - Lots as large rows with A to use one and Y to edit.
- **Computer:** A dense lot table with inline amount edits, a location tree pane and lot history in the inspector.
- **Acceptance:** Add, use, move and expire a lot, and filter by location, in every layout; amounts stay exact.

### `shopping`: Groceries

Batch 2.4.3.

**Composition:** list and detail. **Keep:** the 2.4 Phone grocery list with fast entry (`screens/5.1.6/phone/shopping.jpg`).

- **Simple:**
  - One list with large check circles.
  - Typing and pressing Enter adds an item.
  - Checked items fold away under "In the cart".
- **Advanced:**
  - List selector, items grouped by aisle or category, and a quantity column.
  - Sorting and filters in the toolbar; editing in a dialog.
- **Phone:**
  - Refine the 2.4 list.
  - The entry field stays above the keyboard.
  - Aisle groups and one-tap checks; editing uses a sheet.
- **Game Menu:**
  - Items as large toggle rows by aisle.
  - Adding opens an on-screen-keyboard-friendly panel.
- **Computer:** List pane, item table with inline quantity and an inspector showing price history from receipts.
- **Acceptance:** Add, check, uncheck, edit, sort and filter items, and switch lists, in every layout.

### `meals`: Meal Planner

Batch 2.4.3.

**Composition:** agenda.

- **Simple:** Today's meals and tomorrow's plan with large "Log what I ate" buttons.
- **Advanced:**
  - A week grid of meals by day and slot.
  - Recipe suggestions beside it, and a food log tab.
- **Phone:**
  - A day-by-day list of meal slots.
  - The log sheet keeps meal or drink, amount and time together.
- **Game Menu:**
  - The week as day columns of meal tiles.
  - Logging is a stage with large choices.
- **Computer:**
  - Week grid, recipe browser pane and nutrition inspector.
  - Drag or keyboard to plan a recipe into a slot.
- **Acceptance:** Plan a meal from a recipe, log a meal and a drink, and move a plan in every layout.

### `recipes`: Recipes

Batch 2.4.3.

**Composition:** master and detail, with a full-screen editor and a focused cooking mode. **Keep:**

- the cooking mode;
- the clipper;
- the finish flow (pantry deduction and leftovers).

- **Simple:**
  - Recipe cards with photo and time.
  - A recipe opens to Ingredients and Steps, and "Cook" runs the steps one at a time.
- **Advanced:**
  - Recipe library with filters beside the recipe page.
  - The editor and clipper open in dialogs.
- **Phone:**
  - A library list.
  - The recipe page offers serving scaling.
  - The cooking mode is full-screen and keeps the screen awake.
  - The finish flow is a sheet.
- **Game Menu:**
  - Recipes as large photo tiles.
  - Cooking is a stage that A advances, with timers as large tiles.
- **Computer:** Library table, recipe page and an editor pane with ingredients and steps side by side, plus the density reference.
- **Acceptance:**
  - Clip a recipe, edit it, scale it and cook it.
  - Finish with pantry deduction and leftovers in every layout.
  - Pantry amounts match.

## 2.4.4 Time and music

### `music`: Music

Batch 2.4.4.

**Composition:** media library and music player. **Keep:**

- the 2.1 purpose-designed player, queue, shuffle modes, downloads, ratings and diagnostics;
- the evidence in `screens/5.1.6/phone/music.jpg`.

- **Simple:**
  - "Continue listening", favorites and playlists as large shelves.
  - A calm now-playing card with play, pause and skip; the full library sits behind Browse.
- **Advanced:**
  - Library tabs (albums, artists, genres, playlists, downloads) with a transport bar.
  - Queue and lyrics as side panes.
- **Phone:**
  - Refine 2.1: the mini player above the navigation expands to the full now-playing sheet.
  - The library is a virtualized list with sticky search; downloads show their state on rows.
- **Game Menu:**
  - Shelves as horizontal carousels of large covers.
  - Now playing is a full-screen stage with focusable transport and the queue as a rail.
- **Computer:**
  - Library table with sortable columns, a docked player, and queue and details panes.
  - Media keys and shortcuts, with multi-select to queue or download.
- **Acceptance:**
  - Play, pause, skip, shuffle without repeats, queue, rate and download in every layout.
  - Playback continues across layout changes, and the queue order is kept.

### `alarms`: Clock & Alarms (Alarms)

Batch 2.4.4.

**Composition:** list and detail, with a time display. **Keep:**

- the 2.1 dedicated alarm screen;
- the editor's draft protection;
- the 5.1.6 upcoming and advance-reminder features;
- held-alarm recovery.

- **Simple:**
  - The next alarm in large type with its on/off switch.
  - Other alarms are a short list, and "New alarm" asks time, days and label.
- **Advanced:**
  - The alarm list with repeat and label columns beside the alarm editor pane.
  - Upcoming occurrences sit in a side list.
- **Phone:**
  - Refine 2.1: large times with switches, and the editor as a sheet with a wheel or keypad time picker.
  - The upcoming section is reachable from a chip.
  - This is where known issue `#view/alarms?section=upcoming` is resolved.
- **Game Menu:**
  - Alarms as large tiles. A toggles; Y opens the editor stage with large steppers.
- **Computer:** Alarm table, upcoming occurrences pane and editor inspector; keyboard toggling.
- **Acceptance:**
  - Create, edit, toggle, snooze and dismiss an alarm in every layout.
  - Dismissal is never hidden.
  - The upcoming deep link opens the right section.
  - The 500-alarm timing stays within the 5.1.6 baseline.

### `clock`: Clock & Alarms (Clock)

Batch 2.4.4.

**Composition:** time display.

- **Simple:** Local time in large type, with up to three world clocks beneath it as plain rows.
- **Advanced:** A world clock list with offsets and a day/night indicator, plus a meeting-time helper beside it.
- **Phone:**
  - A hero local clock.
  - World clocks as cards; adding a city uses a searchable sheet.
- **Game Menu:** A wall of large clock tiles readable across the room.
- **Computer:**
  - Compact clocks in a pane that can sit beside other workspace tabs.
  - City search in the toolbar.
- **Acceptance:** Add, reorder and remove a world clock in every layout; times are correct across a DST boundary fixture.

### `timers`: Clock & Alarms (Timers)

Batch 2.4.4.

**Composition:** time display, with presets. **Keep:** persistent timer notifications and running timers across layout changes.

- **Simple:**
  - One running timer in large type with Pause and Stop.
  - Presets appear as large buttons.
- **Advanced:**
  - Running timers as rows with inline controls, and presets beside them.
  - New timer in the toolbar.
- **Phone:**
  - The running timers stack with a hero readout for the latest.
  - The preset grid sits under the thumb, and the custom duration uses a keypad sheet.
- **Game Menu:** Large timer tiles with a focusable start, pause and stop. Presets form a band.
- **Computer:** Compact timer rows in a pane; keyboard start and stop.
- **Acceptance:** Start, pause, resume and finish timers; switch layouts while running; timers and notifications continue in every layout.

### `stopwatch`: Clock & Alarms (Stopwatch)

Batch 2.4.4.

**Composition:** time display, with a lap ledger. **Keep:** the lap ledger and the persistent stopwatch notification.

- **Simple:** One large readout with Start and Lap, and the last three laps below.
- **Advanced:**
  - The readout with a full lap table (split, total, best and worst).
  - Export in the toolbar.
- **Phone:** A hero readout, large Start/Stop and Lap buttons at thumb height, and the lap list beneath.
- **Game Menu:** A full-width readout; A starts and stops, X records a lap. Laps form a rail.
- **Computer:** A compact readout with a dense lap table pane; Space starts and stops, L records a lap.
- **Acceptance:** Start, lap, stop, reset and keep running across a layout switch in every layout.

## 2.4.5 Writing and occasions

### `notes`: Notes

Batch 2.4.5.

**Composition:** hierarchy, master and detail, and full-screen editor. **Keep:**

- notebooks;
- daily notes;
- the knowledge graph;
- sketch blocks;
- attachment preview.

- **Simple:**
  - Recent notes first, then notebooks as a breadcrumb path.
  - A note opens in a calm writing column with Done.
- **Advanced:**
  - Notebook tree, note list and note editor side by side.
  - The graph opens as a tab.
- **Phone:**
  - Notebooks drill in one level per page.
  - A note opens in a full-screen editor whose formatting bar sits above the keyboard.
  - Attachments preview in a sheet.
- **Game Menu:**
  - Notebooks as columns.
  - Reading a note is a large panel; editing is a stage with dictation-friendly controls.
- **Computer:**
  - Notebook tree, note list, editor, and an inspector with backlinks and tags.
  - Ctrl+S saves; the graph opens in its own tab.
- **Acceptance:**
  - Create, edit, move and link a note, add a sketch block and preview an attachment in every layout.
  - Drafts survive Back.

### `thoughts`: Thought Inbox

Batch 2.4.5.

**Composition:** list and detail, with quick capture.

- **Simple:**
  - One large capture field at the top.
  - Below it, thoughts listed newest first, with "Turn into a task" or "Keep" on each.
- **Advanced:** An inbox list with tags and filters, a detail pane with convert-and-organize actions, and bulk review in the toolbar.
- **Phone:**
  - Capture stays at the bottom above the keyboard, like a messaging app.
  - A review mode cycles through unsorted thoughts as cards.
- **Game Menu:** The review stage shows one thought at a time, with large Organize, Convert and Skip actions.
- **Computer:** Inbox table, a detail pane with keyboard triage (shortcuts to tag, convert and archive) and a tag tree.
- **Acceptance:** Capture, tag, convert to a task or note, and archive thoughts in every layout.

### `diary`: Diary & Mood

Batch 2.4.5.

**Composition:** full-screen editor, with trackers.

- **Simple:**
  - "How was today?" with large mood choices, then one writing field.
  - Past entries sit behind "Earlier days".
- **Advanced:**
  - The entry list by date beside the entry with mood and wellness trackers.
  - A trends tab.
- **Phone:**
  - Today's entry first: a mood row, then text in a full-screen editor.
  - A calendar strip leads to past entries.
- **Game Menu:**
  - Mood choice is a large focusable row.
  - Writing opens a stage, and the history appears as month tiles.
- **Computer:**
  - Entry list, editor, and a trackers inspector with trend charts.
  - Keyboard moves between days.
- **Acceptance:** Write an entry, set mood and trackers, browse earlier entries and read trends in every layout.

### `book_writing`: Book Studio

Batch 2.4.5.

**Composition:** full-screen editor with outline, plus hierarchy (manuscript, characters, world, arcs, continuity).

- **Simple:**
  - "Keep writing" opens the current chapter in a writing column with a word goal.
  - Characters and world sit behind More.
- **Advanced:**
  - Manuscript outline beside the chapter editor.
  - Tabs for characters, world, arcs and continuity.
- **Phone:**
  - Chapters drill in.
  - The chapter is a full-screen editor with a word count line.
  - Story bible entries are pages.
- **Game Menu:** The book structure as columns (parts, chapters, scenes). Writing is a stage.
- **Computer:** Outline, editor, and an inspector with character and continuity notes for the current scene; split view for two chapters.
- **Acceptance:**
  - Write and reorder chapters.
  - Add a character.
  - Check continuity and see the word goal in every layout.

### `learning`: Spaced Review

Batch 2.4.5.

**Composition:** focused record workflow (review session).

- **Simple:** "Review N cards now" as one large button; the session shows one card with "Show answer", then large rating buttons.
- **Advanced:**
  - The deck list with due counts, a card browser, and the session as its own tab.
  - Editing cards uses dialogs.
- **Phone:** A swipe-free session with the answer reveal and ratings at thumb height. Decks are a list and cards are added with a sheet.
- **Game Menu:** The session is a stage: A reveals, and the face buttons rate. Decks are tiles.
- **Computer:** Deck tree, card table and editor inspector. Keyboard review: Space reveals, 1–4 rate.
- **Acceptance:** Run a session, rate cards, add and edit a card, and see due counts update in every layout.

### `events`: Life Events

Batch 2.4.5.

**Composition:** agenda.

- **Simple:** "Coming up" occasions with days remaining in words; a gift idea link per occasion.
- **Advanced:**
  - The occasion list by month beside the occasion editor.
  - Countdowns sit in a sibling tab.
- **Phone:**
  - Upcoming occasions as cards with a countdown badge.
  - Editing uses a sheet, and reminders sit near the top of it.
- **Game Menu:** Occasions as month columns of large tiles. A opens the occasion panel with its person, reminder and gift ideas.
- **Computer:** Occasion table with type, date and reminder columns, plus an inspector with linked people and gifts.
- **Acceptance:** Add, edit and remind an occasion, and open its person, in every layout.

### `countdown`: Countdowns

Batch 2.4.5.

**Composition:** time display.

- **Simple:** The nearest countdown in large type, then the others as a list.
- **Advanced:** A countdown grid with progress since creation, with editing in a dialog.
- **Phone:**
  - A hero countdown.
  - Others as cards; editing uses a sheet.
- **Game Menu:** A wall of large countdown tiles, nearest first; A opens a full panel with the date, the time left and Edit.
- **Computer:** Countdown table with exact remaining time and an inspector.
- **Acceptance:** Create, edit and finish a countdown, and read the remaining time across a DST change, in every layout.

## 2.4.6 Money, health and insight

### `finance`: Finance & Bills

Batch 2.4.6.

**Composition:** dashboard, plus list and detail. **Keep:** bills, budgets (envelopes), expenses and the wishlist.

- **Simple:** "Due soon" bills with Pay marked, the money left in each envelope in words, and a big "Log expense" button.
- **Advanced:**
  - Balances and budget bars on top.
  - Tabs for bills, expenses, budgets and wishlist, with editing in dialogs.
- **Phone:**
  - The balance header.
  - The expense entry sheet has a keypad and category chips.
  - Bills appear as an upcoming list and envelopes as progress rows.
- **Game Menu:** Envelopes and bills as large tiles. Logging an expense is a stage with large amount steppers.
- **Computer:**
  - Ledger table with filters, a budget pane and a bill inspector.
  - Keyboard entry and CSV export in the toolbar.
- **Acceptance:**
  - Log, edit and categorize an expense.
  - Pay a bill and adjust an envelope in every layout.
  - Totals match to the cent.

### `receipts`: Receipts & Catalog

Batch 2.4.6.

**Composition:** focused record workflow (capture, then review lines). **Keep:**

- scanning;
- document import;
- the expiry scan;
- the safe reverse import.

- **Simple:** "Add a receipt" as one large button (scan or choose a file). The review shows lines one at a time with Accept.
- **Advanced:** The receipt list beside the line review table; the purchase catalog as a tab.
- **Phone:**
  - Camera capture first.
  - The review is a scrolling line list with inline fixes.
  - Reverse import and expiry scan sit in the row menu.
- **Game Menu:** Receipts as tiles. The review is a stage that steps line by line.
- **Computer:**
  - Receipt list, a pane with the scanned image beside the editable line table, and a catalog inspector.
  - Keyboard line editing.
- **Acceptance:**
  - Scan or import a receipt, correct lines and accept it.
  - Reverse the import safely in every layout; pantry and finance links hold.

### `lab`: Lab Management

Batch 2.4.6.

**Composition:** dashboard and master and detail.

- **Simple:** Today's lab work (samples due, quality-control checks, low inventory) as cards with one action each.
- **Advanced:** Tabs for samples, inventory, instruments, quality control and reports, with tables and detail panes.
- **Phone:**
  - A sample lookup with scanning where the platform supports it.
  - Sample pages; logging quality control uses a sheet.
- **Game Menu:** Areas as tiles; a sample panel has large status actions.
- **Computer:** Dense sample and inventory tables, an instrument status pane and a record inspector, with keyboard data entry for quality control.
- **Acceptance:** Register a sample, update status, log a quality-control result and run a report in every layout.

### `health`: Health & Meds

Batch 2.4.6.

**Composition:** agenda (doses) and dashboard (trends). **Keep:** medication schedules and their reminders.

- **Simple:** "Take now" medications with large Taken buttons; wellness logs are one question at a time.
- **Advanced:** Medication list and schedule, plus wellness, workouts and trends tabs; editing in dialogs.
- **Phone:**
  - The dose agenda for today with one-tap Taken.
  - Logging sheets; trends as compact charts.
- **Game Menu:** Doses as large tiles; workouts as a stage with large timers.
- **Computer:** Medication table, a dose history pane and a trends inspector; keyboard logging.
- **Acceptance:** Add a medication, take, skip and undo a dose, and log wellness and a workout in every layout; the reminders are unchanged.

### `reports`: Reports & Analytics

Batch 2.4.6.

**Composition:** dashboard with drill-down.

- **Simple:** Three plain-language summaries (this week, this month, compared with last) and a "See more" button.
- **Advanced:** A metric grid with period selector; clicking a metric drills into a detail chart and table.
- **Phone:**
  - Metric cards in a feed.
  - Drill-down opens a page with the chart sized for width and the table below.
- **Game Menu:** Metrics as large tiles. A drill-down panel offers period paging.
- **Computer:**
  - A board of charts with a filter pane.
  - The drill-down table appears in an inspector, with export in the toolbar.
- **Acceptance:** Change the period, drill into a metric and back, and export in every layout; the numbers match.

### `insights`: Insights & Heatmaps

Batch 2.4.6.

**Composition:** dashboard.

- **Simple:** One heatmap (activity this year) with a sentence that explains it, and other insights behind More.
- **Advanced:** A heatmap gallery with selectors for metric and period.
- **Phone:** Heatmaps scroll vertically by month, each with a summary line; tapping a day opens a sheet of its activity.
- **Game Menu:** Heatmaps as large tiles; day details appear in a panel reached with the D-pad.
- **Computer:** A large heatmap with a day inspector and metric list pane.
- **Acceptance:** Switch metric and period and open a day in every layout.

### `history`: History & Reviews

Batch 2.4.6.

**Composition:** agenda (a timeline backwards).

- **Simple:** "This week" as a readable story of what was done, and "Write a review" as one button.
- **Advanced:**
  - A timeline with filters by module and type, beside a review editor.
  - Earlier reviews sit in a tab.
- **Phone:** A vertical timeline with day labels. The review is a full-screen editor.
- **Game Menu:** History pages by week, moved with the paging buttons. Writing a review is a stage with one prompt per panel.
- **Computer:** A timeline table with module filters, a review editor pane and an inspector for the selected entry.
- **Acceptance:** Filter history, open an entry and write and reopen a review in every layout.

### `travel`: Travel & Hosting

Batch 2.4.6.

**Composition:** master and detail, with an agenda (itinerary).

- **Simple:** The next trip with its day-by-day plan and a packing checklist with large checks.
- **Advanced:** Trip list beside trip tabs (itinerary, packing, bookings, parties), with editing in dialogs.
- **Phone:** Trip cards. The trip page has an itinerary timeline and packing list; planning a trip uses a sheet.
- **Game Menu:** Trips as tiles; the itinerary shows one day per page with packing as toggles.
- **Computer:** Trip list, an itinerary pane and booking inspector, with keyboard editing of the packing list.
- **Acceptance:** Plan a trip, add itinerary items, pack and plan a party in every layout.

## 2.4.7 Connected and shared

### `smart_home`: Smart Home

Batch 2.4.7.

**Composition:** device control. **Keep:** the confirmation for sensitive security devices and the connection routes.

- **Simple:** Favorite devices and scenes as large toggles, with rooms behind More.
- **Advanced:** Rooms with devices and inline controls, plus energy and setup tabs.
- **Phone:**
  - Tap-to-toggle device tiles by room.
  - A device detail sheet opens on long press or from the row menu.
- **Game Menu:**
  - A remote-control grid driven by the D-pad.
  - Scenes form a band, and sensitive actions confirm in a large panel.
- **Computer:** A device grid with state, an energy pane and a device inspector showing history and automation links.
- **Acceptance:**
  - Toggle a light, run a scene and adjust a thermostat in every layout.
  - Confirm a sensitive action; the confirmation appears in every layout.
  - Offline routes stay usable.

### `automations`: Automations

Batch 2.4.7.

**Composition:** list and detail, with a rule editor.

- **Simple:** Rules written as sentences ("When a chore is overdue, then remind me"), each with an on/off switch.
- **Advanced:** A rule list beside a when-if-then editor pane, plus the run history.
- **Phone:** The rule list. The rule editor is a step-by-step sheet: when, then if, then then.
- **Game Menu:** Rules as toggle tiles. The editor is a stage with one step per panel.
- **Computer:** Rule table, editor pane and a run log inspector; duplicate and test from the toolbar.
- **Acceptance:** Create, test, disable and delete a rule in every layout; the rules behave identically.

### `ai_assistant`: AI Assistant

Batch 2.4.7.

**Composition:** conversation. **Keep:** the local or bring-your-own-key setup and its credential handling.

- **Simple:** A single chat with large text and a few suggested questions; setup is a guided card when nothing is configured.
- **Advanced:** The conversation list beside the chat, with model and context settings in a toolbar menu.
- **Phone:** A chat with the composer above the keyboard; conversations are a sheet.
- **Game Menu:** Chat with large suggestion tiles and voice-friendly input; history is a rail.
- **Computer:** Conversation list, chat, and a context inspector showing the attached records.
- **Acceptance:** Ask, follow up, start a new conversation and reopen an old one in every layout; credentials stay hidden.

### `shared`: Shared Family

Batch 2.4.7.

**Composition:** dashboard and list.

- **Simple:** "Shared with you" and "Waiting for you" as two plain lists.
- **Advanced:** Tabs for items, shares, family and activity, with tables and detail panes.
- **Phone:** An activity feed first; shared items as a list; inviting uses a sheet.
- **Game Menu:** Family members as tiles; shared items in a panel per member.
- **Computer:** A share table with an access column, an activity pane and an item inspector.
- **Acceptance:** Share an item, accept an invitation and read activity in every layout; permissions are rechecked on every action.

### `files`: Universal Files

Batch 2.4.7.

**Composition:** hierarchy and media library.

- **Simple:** Recent files and a search box; folders appear as breadcrumbs.
- **Advanced:** A folder tree beside a file grid or list toggle with a preview pane.
- **Phone:**
  - Folders drill in, with a pinned search.
  - The file preview fills the screen, and actions sit in the action sheet.
- **Game Menu:** Folders as columns and files as large tiles; the preview is a stage.
- **Computer:** Tree, a sortable table with multi-select and a preview inspector, with keyboard file operations.
- **Acceptance:** Find, preview, rename, move and open a file in its module in every layout.

### `media`: Media & Hobbies

Batch 2.4.7.

**Composition:** media library.

- **Simple:** "In progress" shelves (reading, watching, playing) with a large progress update.
- **Advanced:** A cover grid by kind with filters, and an item detail pane with notes and ratings.
- **Phone:** Shelf lists. The item page has a progress stepper; adding uses a sheet with a search.
- **Game Menu:** Carousels of large covers by kind, with A to update progress.
- **Computer:** A sortable table with a cover column and an inspector.
- **Acceptance:** Add an item, update progress, rate it and move it between shelves in every layout.

## 2.4.8 Studio, overviews and system

### `game_dev`: Game Dev Studio

Batch 2.4.8.

**Composition:** master and detail, plus canvas (the logic graph). **Keep:** the game design document, balance, logic, progress and skills tabs.

- **Simple:** "Your game" overview with the design document sections as a list, and other tools behind More.
- **Advanced:** The tabbed studio: design document editor, entity tables, balance sheets and the logic graph.
- **Phone:** Sections drill in, and the logic graph uses a canvas with bottom tools. Balance tables become cards.
- **Game Menu:** Tools as tiles; the logic graph is a canvas with a tool band and controller cursor hints.
- **Computer:** The studio: entity tree, editor or canvas, and a properties inspector.
- **Acceptance:** Edit the design document, add an entity, adjust balance and connect a logic node in every layout.

### `presentations`: Presentations

Batch 2.4.8.

**Composition:** full-screen editor (slides) and a presenter stage.

- **Simple:** Decks as cards. A deck opens to slide thumbnails with "Present" as the main button; editing is one slide at a time.
- **Advanced:** A slide sorter beside the slide editor, with properties on request.
- **Phone:** Slide thumbnails in a list. Slide editing is full-screen; presenting is full-screen with tap zones.
- **Game Menu:** Presenting is native: the D-pad changes slides and decks are tiles.
- **Computer:** A slide rail, editor canvas, inspector and presenter view with notes and timer.
- **Acceptance:** Create, edit, reorder and present slides in every layout.

### `whiteboard`: Whiteboard Canvas

Batch 2.4.8.

**Composition:** canvas.

- **Simple:** The canvas with pen, sticky note and eraser; more tools on request.
- **Advanced:** A tool rail, the canvas, and a properties panel for the selected shape, note or connector.
- **Phone:**
  - The canvas fills the screen with bottom tools.
  - Two-finger pan and zoom; properties in a sheet.
- **Game Menu:** A tool band with a controller cursor and large snap targets.
- **Computer:** Studio arrangement, with a layers or objects pane and keyboard shortcuts for tools.
- **Acceptance:** Draw, add shapes, notes and connectors, pan, zoom and undo in every layout.

### `kanban`: Kanban Boards

Batch 2.4.8.

**Composition:** board, with list and detail.

- **Simple:** One column at a time ("To do", "Doing", "Done") with large Move buttons on each card.
- **Advanced:** Columns side by side with drag and drop; the card opens in a side pane.
- **Phone:**
  - A column switcher; cards move between columns from the card menu.
  - The card opens as a page.
- **Game Menu:** Columns as focusable lanes; picking up and placing a card is done with A.
- **Computer:** Board with swimlanes, keyboard moves (Ctrl+arrows) and a card inspector.
- **Acceptance:** Create, move, edit and archive cards, and add a column, in every layout; the order is kept.

### `photo_studio`: Camera & Photos

Batch 2.4.8.

**Composition:** media library and canvas (editing). **Keep:** non-destructive editing.

- **Simple:** Recent photos as a large grid; editing offers crop, rotate and brightness first.
- **Advanced:** Album list, photo grid and an editing view with tool rail and adjustments panel.
- **Phone:** Camera first. The grid and a full-screen viewer; editing tools sit in the bottom bar.
- **Game Menu:** Photo carousels; the viewer is a stage. Editing tools form a band.
- **Computer:** Library table or grid, the editor canvas, the adjustments inspector and the history pane.
- **Acceptance:** Take or import a photo, edit, revert and export it in every layout; the original is kept.

### `code_studio`: Code Sandbox

Batch 2.4.8.

**Composition:** full-screen editor with output.

- **Simple:** One file with Run and the output below; tests behind More.
- **Advanced:** A file list beside the editor, with output underneath and the tests in their own tab.
- **Phone:**
  - The editor uses the full screen with a symbol bar above the keyboard.
  - Run output appears in a sheet.
- **Game Menu:** Viewing and running are primary (large Run, output as a stage); editing is a stage with large text.
- **Computer:** File tree, editor, output and a test results pane, with shortcuts to run and test.
- **Acceptance:** Edit, run and test code and read the output in every layout.

### `spreadsheets`: Spreadsheets

Batch 2.4.8.

**Composition:** canvas (grid). **Keep:** formulas, live data and the large-sheet print warning.

- **Simple:** The sheet with larger cells, a formula field above it and a short function list.
- **Advanced:** Grid, formula bar, sheet tabs and a toolbar with formatting.
- **Phone:**
  - The grid with frozen headers and pinch zoom.
  - Cell editing opens a bottom editor; the function picker is a sheet.
- **Game Menu:** The D-pad moves the cell cursor. Editing opens a large field panel.
- **Computer:** A dense grid, formula bar, sheet tabs and an inspector for the cell format and data source, with Excel-like keys.
- **Acceptance:** Enter values and formulas, add a sheet and print a large sheet with its warning in every layout.

### `scanner`: Note Scanner & OCR

Batch 2.4.8.

**Composition:** focused record workflow (capture, review, extract).

- **Simple:** One "Scan" button, then the page with "Use this text".
- **Advanced:** The scan list beside the page image with the extracted text and fixes.
- **Phone:** Camera capture, then edge adjust, then the extracted text; each step is full-screen.
- **Game Menu:** Capture, adjust and extract as stage steps with large Next and Back, then a large "Save to a note" choice.
- **Computer:** Scan list, an image pane, and a text pane side by side for correction.
- **Acceptance:** Scan, correct the text and save it to a note in every layout.

### `pdf_studio`: PDF Reader & Editor

Batch 2.4.8.

**Composition:** canvas (pages).

- **Simple:** Read with large page buttons; highlight and note are the only tools shown at first.
- **Advanced:** Page thumbnails, the reader and an annotation toolbar.
- **Phone:** Pages scroll vertically, annotation tools sit in a bottom bar, and the outline is a sheet.
- **Game Menu:** The paging buttons turn pages; annotation is a tool band.
- **Computer:** Thumbnails, the reader, an annotations list inspector and keyboard page navigation.
- **Acceptance:** Open, annotate, search and save a PDF in every layout.

### `calculator`: Calculator & Graph

Batch 2.4.8.

**Composition:** focused tool, with modes (standard, scientific, units, currency, graph types).

- **Simple:** The standard keypad, large, with the history line; other calculators sit behind More.
- **Advanced:** Mode tabs, the keypad and history, with the graph plotting beside it.
- **Phone:** The keypad at thumb height and modes as chips; the graph is full width with pinch zoom.
- **Game Menu:** The keypad as a focusable grid for the D-pad, with modes as a band.
- **Computer:** Keyboard entry first, with a history pane and graph pane side by side.
- **Acceptance:** Calculate, convert units and currency, and plot each graph type in every layout; results match.

### `home`: Home

Batch 2.4.8.

**Composition:** dashboard.

- **Simple:** Three essential cards (now, next task, next event) and Show more.
- **Advanced:** A widget grid that the user arranges, from the shared widget registry.
- **Phone:** A feed of widgets in priority order, with the first screen answering "what now?"
- **Game Menu:** The hub's home as large widget tiles with their actions.
- **Computer:** A board with sized widgets and keyboard focus between them.
- **Acceptance:** Run each widget's action and rearrange widgets in every layout; widget data matches its module.

### `quick_glance`: Quick Glance

Batch 2.4.8.

**Composition:** dashboard, compact.

- **Simple:** One screen of plain sentences: next event, tasks due, weather and alarms.
- **Advanced:** A compact summary in several columns, each item with its quick action beside it.
- **Phone:** A single-screen glance with quick actions at thumb height.
- **Game Menu:** A wall of glanceable tiles readable across the room, with the quick actions as a focusable band.
- **Computer:** A narrow summary pane that can be docked beside other work.
- **Acceptance:** Read every glance item and run each quick action in every layout.

### `all_in_one`: All-in-One Scroll

Batch 2.4.8.

**Composition:** dashboard, as a sectioned scroll.

- **Simple:** The chosen surfaces stacked with clear headings and a jump list at the top.
- **Advanced:** Sections in two columns on wide screens, with a section navigator.
- **Phone:** One long scroll with sticky section labels and a jump sheet.
- **Game Menu:** Each chosen section is a full page; the paging buttons move between them and the band lists them by name.
- **Computer:** Sections as resizable panels with a navigator pane.
- **Acceptance:** Reach each chosen section and act in it in every layout.

### `spaces`: Custom Spaces

Batch 2.4.8.

**Composition:** master and detail.

- **Simple:** Spaces as large cards; a space opens to its notes and checklists in one column.
- **Advanced:** A space list beside the space page with its notes and checklists side by side.
- **Phone:** A space list; the space page has sections, and adding uses a sheet.
- **Game Menu:** Spaces as tiles; the space panel holds focusable checklists.
- **Computer:** Space list, space page and an inspector for the selected item.
- **Acceptance:** Create a space, add a note and a checklist, and check items in every layout.

### `custom_tab`: Custom Tabs

Batch 2.4.8.

**Composition:** dashboard (user-built).

- **Simple:** The tab's widgets in one column, in the order the user chose.
- **Advanced:** A widget grid, with an Edit mode for adding, removing and resizing widgets in place.
- **Phone:** One column of widgets; editing the tab uses a sheet with reorder.
- **Game Menu:** Widgets as large tiles in the chosen order, each tile running its own action with A.
- **Computer:** A board where each widget keeps its size, with keyboard reordering and an inspector for the selected widget.
- **Acceptance:** Build a tab, add and reorder widgets and run their actions in every layout.

### `settings`: Settings

Batch 2.4.8.

**Composition:** hierarchy and master and detail. **Keep:**

- the 2.4 Settings Center;
- the 2.4.1 recovery and essentials links and scoped search.

- **Simple:**
  - The stacked category list with the recovery links at the top.
  - Plain descriptions; advanced administration is labelled as such.
- **Advanced:** Categories beside the detail pane, with search in the sidebar.
- **Phone:** A searchable category list, then category pages with Back, and the recovery links first.
- **Game Menu:** Category tiles and the recovery tiles first; every control is focusable.
- **Computer:** Category pane, detail pane and the Layout Explorer as a workspace tab.
- **Acceptance:**
  - Search reaches an individual setting.
  - Each recovery link opens its page.
  - A setting changes and reads back the same value in the module in every layout.

### `guide`: Guide & Help

Batch 2.4.8.

**Composition:** hierarchy, for reading.

- **Simple:** "Start here" topics as large cards, with a search box.
- **Advanced:** A topic tree beside the article, with search above the tree.
- **Phone:** Topics drill in, and the article is a readable page.
- **Game Menu:** Topics as columns; articles are a large reading panel.
- **Computer:** A topic tree, the article and a "jump to the feature" inspector.
- **Acceptance:** Find a topic by search, read it and open the feature it describes in every layout.

### `trash`: Trash

Batch 2.4.8.

**Composition:** list and detail. **Keep:** the 30-day retention and the permanent-deletion confirmation.

- **Simple:** Deleted items with "Restore" first and the days left in words.
- **Advanced:** A table with type and deleted-on columns, multi-select restore, and permanent deletion behind confirmation.
- **Phone:**
  - The list grouped by type with Restore on each row.
  - Delete forever is in the row menu, with a confirmation sheet.
- **Game Menu:** Items as rows; A restores, and deletion needs a separate confirmation panel.
- **Computer:** A table with keyboard selection, an inspector previewing the item, and bulk restore.
- **Acceptance:**
  - Restore an item and permanently delete another.
  - Each layout asks before any permanent deletion.
  - The restored item returns to its module.
