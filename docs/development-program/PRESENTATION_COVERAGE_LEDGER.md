# Presentation Coverage Ledger

**Version:** 3 (status note updated at Prompt 2.4.1, release 5.1.7; baseline matrix from 5.1.3)  
**Revised schedule note (`5.1.6`):** Simple, Advanced, Phone, Game Menu, and Computer are implemented (`6` purpose-designed Phone screens, `5` dedicated 2.1 screens, `51` fitted 2.2/5.1.4 layouts — unchanged in `5.1.6`). Under the December 6, 2026 revised Prompt 02 schedule (`phases/02.md`), all 62 routed views undergo full five-mode redesign across `2.4.1`–`2.4.9` (Gate 1), Minimalist across `2.5.1`–`2.5.4` (Gate 2), Custom Mode across `2.6.1`–`2.6.6` (Gate 3), and final seven-mode integration in `2.7.1`–`2.8` (Gate 4, `5.2.0`).  
**Five-layout status (`5.1.7`):** Prompt 2.4.1 added the five-layout redesign ledger ([`redesignCoverage.ts`](../../src/core/registry/redesignCoverage.ts)), the [redesign acceptance](REDESIGN_ACCEPTANCE.md) rules and the [storyboards](REDESIGN_DIRECTIONS.md). 0 of 310 view and layout combinations are complete. The ledger records 124 pending, 124 layout frame only, 51 fitted, 6 earlier designs pending review and 5 partly designed. No module screen changed in `5.1.7`. The nested-workflow inventory ([`presentation-inventory.json`](presentation-inventory.json), 441 entries) assigns every dialog, sheet, form, tab and action to its batch.  
**Regenerate the per-screen table:** `npm run inventory:inputs -- --screens` (add `--json` for every file and count)  
**Sources:** [`scripts/lib/screenCoverage.mjs`](../../scripts/lib/screenCoverage.mjs), [`src/core/phoneModeMatrix.ts`](../../src/core/phoneModeMatrix.ts), [`src/App.tsx`](../../src/App.tsx)  
**Guards:** [`tests/phoneModeModules22.test.tsx`](../../tests/phoneModeModules22.test.tsx), [`tests/inputPolicyGuard22.test.ts`](../../tests/inputPolicyGuard22.test.ts)  
**Field-level audit:** [`INPUT_FIELD_LEDGER.md`](INPUT_FIELD_LEDGER.md)

Consolidated Prompt 02 adds presentation modes over the same features, data and services. This ledger records, for every routed screen, what can be acted on, how the screen is presented in each mode, and which controls must stay where they are. Later layout work (Game Menu, Computer, Custom, Minimalist) starts from it. Each sub-prompt that changes presentation bumps the version and regenerates section 3.

## 1. Mode status

| Mode | Status at version 1 | Notes |
| --- | --- | --- |
| Simple | Unchanged | Existing behavior; shared defects corrected only |
| Advanced | Unchanged | The full feature set every other mode exposes |
| Phone | **Implemented for all 62 routed views** (2.1 for Music and Clock, 2.2 for the rest) | Dedicated layout per view, shared sheets and Back, every Advanced capability reachable |
| Game Menu, Computer, Custom, Minimalist | Not started | Not selectable. Never shown as available until their own sub-prompt passes acceptance |

## 2. Stable identifiers

Layouts, preferences and tests refer to these IDs, never to component instances or translated labels. They are permanent: rename the label, never the ID.

| Kind | ID form | Where defined | Example |
| --- | --- | --- | --- |
| View | `NavView` string | [`src/core/types.ts`](../../src/core/types.ts); deep link `#view/<id>` | `chores`, `home_assets` |
| Phone presentation | the view ID's matrix entry: `layout`, `scope`, `primaryAction` | [`src/core/phoneModeMatrix.ts`](../../src/core/phoneModeMatrix.ts) | `chores` → `list`, primary action |
| Rendered screen | `data-view` and `data-phone-layout` on `.dp-module-stage` | `ModuleStage` in [`PhoneLayout.tsx`](../../src/components/Common/PhoneLayout.tsx) | `data-view="pantry"` |
| Settings category | `#settings/<category>` | Settings category list | `#settings/modules` |
| Custom tab | record ID in `settings.customTabs` | Custom tab settings | not deep-linkable (`parseViewHash` refuses it) |
| Form | `id` on the `<form>`, referenced by `DialogActions formId` | each module | `dp-occasion-edit-form` |
| Buffered field draft | `recordKey` = `${recordId}:<field path>` | each `SafeInput` / `useBufferedText` | `${taskId}:title` |
| Shared Phone pieces | component name and its `dp-phone-*` class | `PhoneLayout.tsx`, `phone.css` | `PhoneFab` → `.dp-phone-fab` |

Some older buffered fields put a label before the record ID (`gdd:`, `diary:`, `today:` and others). They work as they are; moving them to the ID-first form without losing a pending draft is tracked in [`KNOWN_ISSUES.md`](KNOWN_ISSUES.md).

## 3. Per-screen coverage

Counts are static: buttons are `<button>` elements, other click targets are remaining `onClick` handlers (cards, rows, chips), fields are every editable control the input scanner counts in the screen's files. Views that share a component (Clock tabs, Goals and Habits, Life Events, Learning and Media, Travel, People and Home assets, Spaces, Rituals and Insights, Household and Health) show the same counts; the component switches on its `mode` or `initialTab` prop.

| View ID | Component | Files | Buttons | Other click targets | Forms | Fields (shared / buffered) | Phone layout | Phone pieces |
| --- | --- | ---: | ---: | ---: | ---: | --- | --- | --- |
| `all_in_one` | `AllInOneView` | 1 | 5 | 0 | 0 | 0 (0 / 0) | dedicated dashboard + primary action (2.2) | — |
| `guide` | `GuideView` | 1 | 8 | 0 | 0 | 1 (0 / 0) | dedicated reader (2.2) | — |
| `custom_tab` | `CustomTabView tabId={activeCustomTabId}` | 1 | 38 | 0 | 2 | 32 (4 / 6) | dedicated list (2.2) | — |
| `settings` | `SettingsView` | 10 | 185 | 0 | 5 | 142 (8 / 2) | dedicated settings (2.2) | — |
| `trash` | `TrashView` | 1 | 9 | 0 | 0 | 2 (0 / 0) | dedicated list (2.2) | — |
| `home` | `HomeDashboard` | 2 | 53 | 0 | 1 | 13 (1 / 0) | dedicated dashboard (2.2) | — |
| `quick_glance` | `QuickGlanceView` | 1 | 17 | 0 | 2 | 10 (1 / 0) | dedicated dashboard (2.2) | — |
| `today` | `TodaySpread renderDecorOverlay={(k) =` | 2 | 100 | 2 | 2 | 65 (5 / 6) | dedicated dashboard + primary action (2.2) | PhoneFab 1, PhoneFormSheet 1, ProtectedDialog 2, PhoneDisclosure 1 |
| `digital_planner` | `DigitalPlannerView` | 1 | 18 | 2 | 0 | 21 (1 / 3) | dedicated tool (2.2) | — |
| `calendar` | `FlowCalendarView` | 1 | 58 | 8 | 1 | 71 (9 / 0) | dedicated calendar + primary action (2.2) | ConfirmSheet 1, SegmentedTabs 1 |
| `task_calendar` | `TaskCalendarView` | 1 | 14 | 0 | 2 | 12 (1 / 0) | dedicated tool (2.2) | — |
| `planner` | `PeriodPlannerView` | 1 | 23 | 0 | 1 | 11 (0 / 2) | dedicated tool (2.2) | — |
| `tasks` | `TasksView` | 1 | 29 | 0 | 1 | 41 (5 / 3) | dedicated list + primary action (2.2) | PhoneFab 1, PhoneFormSheet 1, PhoneDisclosure 1 |
| `chores` | `ChoresView` | 2 | 54 | 0 | 1 | 55 (15 / 2) | dedicated list + primary action (2.2) | PhoneFab 1, PhoneFormSheet 5, PhoneDisclosure 2 |
| `history` | `HistoryView` | 1 | 8 | 0 | 0 | 2 (0 / 0) | dedicated list (2.2) | — |
| `reports` | `ReportsView` | 1 | 4 | 0 | 0 | 4 (0 / 0) | dedicated dashboard (2.2) | PhoneDisclosure 2 |
| `lab` | `LabWorkspaceView` | 2 | 57 | 0 | 14 | 119 (13 / 3) | dedicated tool (2.2) | — |
| `calculator` | `CalculatorView` | 1 | 38 | 3 | 0 | 51 (21 / 0) | dedicated tool (2.2) | — |
| `spreadsheets` | `SpreadsheetView` | 1 | 32 | 1 | 0 | 15 (0 / 0) | dedicated tool (2.2) | — |
| `presentations` | `PresentationView` | 1 | 28 | 0 | 0 | 16 (4 / 4) | dedicated tool (2.2) | — |
| `projects` | `ProjectsView` | 1 | 22 | 2 | 0 | 21 (1 / 3) | dedicated list (2.2) | — |
| `game_dev` | `GameDevView` | 1 | 7 | 0 | 0 | 23 (7 / 5) | dedicated tool (2.2) | — |
| `book_writing` | `BookStudioView` | 1 | 17 | 1 | 0 | 17 (2 / 6) | dedicated editor (2.2) | — |
| `kanban` | `KanbanView` | 1 | 16 | 1 | 0 | 15 (0 / 2) | dedicated board (2.2) | — |
| `whiteboard` | `WhiteboardView` | 1 | 27 | 2 | 0 | 9 (2 / 1) | dedicated tool (2.2) | — |
| `code_studio` | `CodeStudioView` | 1 | 13 | 2 | 0 | 11 (1 / 0) | dedicated tool (2.2) | — |
| `photo_studio` | `PhotoStudioView` | 1 | 15 | 1 | 0 | 14 (0 / 3) | dedicated tool (2.2) | — |
| `scanner` | `DocumentScannerView` | 1 | 19 | 0 | 0 | 11 (0 / 1) | dedicated tool (2.2) | — |
| `pdf_studio` | `PdfStudioView` | 1 | 40 | 0 | 0 | 13 (0 / 0) | dedicated tool (2.2) | — |
| `files` | `FileManagerView` | 1 | 14 | 0 | 0 | 4 (0 / 0) | dedicated list (2.2) | — |
| `goals` | `GoalsHabitsView mode="goals"` | 1 | 20 | 0 | 6 | 20 (4 / 0) | dedicated list + primary action (2.2) | PhoneFab 2, PhoneFormSheet 2, ProtectedDialog 3, DialogActions 5, PhoneDisclosure 3 |
| `habits` | `GoalsHabitsView mode="habits"` | 1 | 20 | 0 | 6 | 20 (4 / 0) | dedicated list + primary action (2.2) | PhoneFab 2, PhoneFormSheet 2, ProtectedDialog 3, DialogActions 5, PhoneDisclosure 3 |
| `notes` | `NotesView` | 1 | 78 | 3 | 1 | 29 (0 / 0) | dedicated editor (2.2) | — |
| `thoughts` | `ThoughtInboxView` | 1 | 16 | 0 | 0 | 7 (0 / 1) | dedicated list (2.2) | PhoneDisclosure 2 |
| `diary` | `DiaryView` | 1 | 33 | 0 | 0 | 30 (4 / 6) | dedicated editor (2.2) | — |
| `events` | `LifeEventsView initialTab="occasions"` | 1 | 10 | 0 | 4 | 18 (6 / 0) | dedicated list (2.2) | ProtectedDialog 2, DialogActions 2 |
| `countdown` | `LifeEventsView initialTab="countdowns"` | 1 | 10 | 0 | 4 | 18 (6 / 0) | dedicated list (2.2) | ProtectedDialog 2, DialogActions 2 |
| `clock` | `TimeSuiteView initialTab="clock"` | 2 | 65 | 0 | 2 | 59 (17 / 0) | dedicated clock (2.1) | ConfirmSheet 1, ActionSheet 1, SegmentedTabs 1 |
| `alarms` | `TimeSuiteView initialTab="alarms"` | 2 | 65 | 0 | 2 | 59 (17 / 0) | dedicated clock + primary action (2.1) | ConfirmSheet 1, ActionSheet 1, SegmentedTabs 1 |
| `timers` | `TimeSuiteView initialTab="timers"` | 2 | 65 | 0 | 2 | 59 (17 / 0) | dedicated clock (2.1) | ConfirmSheet 1, ActionSheet 1, SegmentedTabs 1 |
| `stopwatch` | `TimeSuiteView initialTab="stopwatch"` | 2 | 65 | 0 | 2 | 59 (17 / 0) | dedicated clock (2.1) | ConfirmSheet 1, ActionSheet 1, SegmentedTabs 1 |
| `recipes` | `RecipesView` | 1 | 30 | 1 | 1 | 19 (6 / 0) | dedicated list + primary action (2.2) | PhoneFab 1, ProtectedDialog 2, DialogActions 1, PhoneDisclosure 1 |
| `pantry` | `PantryView` | 1 | 13 | 0 | 2 | 17 (4 / 0) | dedicated list + primary action (2.2) | PhoneFab 1, PhoneFormSheet 1, ProtectedDialog 1, DialogActions 2, PhoneDisclosure 1 |
| `meals` | `MealsView` | 1 | 19 | 0 | 1 | 15 (1 / 0) | dedicated list + primary action (2.2) | PhoneFab 1, PhoneFormSheet 1, DialogActions 1, PhoneDisclosure 2 |
| `shopping` | `GroceryView` | 1 | 11 | 0 | 2 | 13 (3 / 0) | dedicated list + primary action (2.2) | PhoneFab 1, PhoneFormSheet 1, ProtectedDialog 1, DialogActions 2, PhoneDisclosure 1 |
| `receipts` | `ReceiptsView` | 2 | 71 | 0 | 2 | 74 (9 / 0) | dedicated list (2.2) | — |
| `household` | `HouseholdHealthView mode="household"` | 1 | 14 | 0 | 4 | 32 (11 / 0) | dedicated list + primary action (2.2) | PhoneFab 2, PhoneFormSheet 2, ProtectedDialog 1, DialogActions 3, PhoneDisclosure 1 |
| `health` | `HouseholdHealthView mode="health"` | 1 | 14 | 0 | 4 | 32 (11 / 0) | dedicated dashboard + primary action (2.2) | PhoneFab 2, PhoneFormSheet 2, ProtectedDialog 1, DialogActions 3, PhoneDisclosure 1 |
| `finance` | `FinanceView` | 1 | 23 | 0 | 8 | 35 (7 / 0) | dedicated dashboard + primary action (2.2) | PhoneFab 1, PhoneFormSheet 1, ProtectedDialog 3, DialogActions 4, PhoneDisclosure 1 |
| `learning` | `LearningMediaView mode="learning"` | 1 | 17 | 0 | 3 | 9 (1 / 0) | dedicated list (2.2) | — |
| `media` | `LearningMediaView mode="media"` | 1 | 17 | 0 | 3 | 9 (1 / 0) | dedicated list (2.2) | — |
| `travel` | `TravelPeopleHomeView mode="travel"` | 1 | 27 | 0 | 8 | 29 (7 / 0) | dedicated list + primary action (2.2) | PhoneFab 2, PhoneFormSheet 2, DialogActions 2 |
| `people` | `TravelPeopleHomeView mode="people"` | 1 | 27 | 0 | 8 | 29 (7 / 0) | dedicated list + primary action (2.2) | PhoneFab 2, PhoneFormSheet 2, DialogActions 2 |
| `home_assets` | `TravelPeopleHomeView mode="home_assets"` | 1 | 27 | 0 | 8 | 29 (7 / 0) | dedicated list (2.2) | PhoneFab 2, PhoneFormSheet 2, DialogActions 2 |
| `spaces` | `StudioExtrasView mode="spaces"` | 1 | 15 | 0 | 2 | 15 (1 / 3) | dedicated list + primary action (2.2) | PhoneFab 1, PhoneFormSheet 1, DialogActions 1, PhoneDisclosure 2 |
| `rituals` | `StudioExtrasView mode="rituals"` | 1 | 15 | 0 | 2 | 15 (1 / 3) | dedicated list (2.2) | PhoneFab 1, PhoneFormSheet 1, DialogActions 1, PhoneDisclosure 2 |
| `insights` | `StudioExtrasView mode="insights"` | 1 | 15 | 0 | 2 | 15 (1 / 3) | dedicated dashboard (2.2) | PhoneFab 1, PhoneFormSheet 1, DialogActions 1, PhoneDisclosure 2 |
| `automations` | `AutomationsView` | 1 | 8 | 0 | 1 | 13 (2 / 0) | dedicated list + primary action (2.2) | PhoneFab 1, PhoneFormSheet 1, DialogActions 1, PhoneDisclosure 2 |
| `shared` | `SharedHubView` | 1 | 16 | 0 | 5 | 21 (0 / 0) | dedicated list (2.2) | — |
| `smart_home` | `SmartHomeView` | 1 | 34 | 0 | 1 | 12 (0 / 0) | dedicated dashboard (2.2) | — |
| `ai_assistant` | `AiAssistantView` | 1 | 9 | 0 | 1 | 12 (0 / 4) | dedicated reader (2.2) | — |
| `music` | `MusicView` | 11 | 197 | 2 | 4 | 148 (18 / 0) | dedicated music (2.1) | ConfirmSheet 2 |

62 routed views, 62 with a dedicated Phone presentation.

## 4. Reusable widget candidates

Candidates for in-app widgets, the Custom layout and Minimalist mode. Each must bind to the existing records and services named here, never to a copy. Nothing here is built yet; this is the starting list.

| Candidate | Source view | Binding (existing) | Notes |
| --- | --- | --- | --- |
| Today summary | `today`, `home` | Today records, tasks due, chores due | Already composed on Home and All-in-One |
| Next tasks / quick complete | `tasks` | task records, complete action | Context-bound action per row (section 5) |
| Chores due and Room Health | `chores` | chore records, room records, `ensureRoom` | Completion and defer stay context-bound |
| Habit check-in | `habits` | habit records, check-in action | |
| Water, sleep and focus counters | `today`, `diary` | Today and diary records | |
| Quick timer and stopwatch | `timers`, `stopwatch`, `quick_glance` | Time Suite timer state | Native timer service semantics unchanged |
| Next alarm | `alarms` | alarm records (read only in a widget) | Editing stays in the alarm sheet (section 6) |
| Now playing | `music` | existing player and queue | Mini player already shared across views |
| Agenda | `calendar`, `task_calendar` | event and task records | |
| Countdowns and occasions | `countdown`, `events` | life event records | |
| Budget left and recent spending | `finance` | finance records | Money stays on `CurrencyInput` precision |
| Low stock and shopping list | `pantry`, `shopping` | pantry and grocery records | |
| Smart Home tiles | `smart_home` | `SmartHomeWidget` (existing) | Device commands are safety-sensitive (section 6) |
| Quick capture | shell | Quick Capture | Already global; Phone views with a primary action hide it |
| Notes pinned / recent | `notes` | note records | |
| Learning review due | `learning` | review cards and daily limit | |

## 5. Contextual action bindings

Commands that act on one selected record. In any layout they must receive that record's ID and run the existing action; a widget or menu may show them only where the record context is unambiguous.

| View | Record | Commands | Existing action owner |
| --- | --- | --- | --- |
| `chores` | chore | complete, skip, defer/postpone, reschedule, edit, rename room, history | `ChoresView`, `ChoreActionPanels`, `choreRooms` |
| `tasks`, `task_calendar` | task | complete, start timer, log time, schedule slot, edit, delete with undo | `TasksView`, `TaskTimeSlotDialog` |
| `calendar` | event | open, edit, duplicate, delete, recurrence edit | `FlowCalendarView` event sheet |
| `alarms` | alarm | enable switch, edit, delete, held-restore review | `TimeSuiteView`, `AlarmEditorSheet` |
| `music` | track, album, playlist | play, queue, rate (half stars), download, playlist edit, artwork | Music views and action sheet |
| `receipts` | receipt and line | edit lines, match to pantry, return, revoke match | `ReceiptsView`, `ReceiptLibraryAndAnalytics` |
| `pantry`, `shopping`, `meals`, `recipes` | item, meal, recipe | adjust quantity, restock, add to list, cook, scale servings | kitchen views |
| `finance` | transaction, budget, bill | edit, categorize, mark paid | `FinanceView` |
| `goals`, `habits` | goal, habit | check in, progress, edit | `GoalsHabitsView` |
| `notes`, `diary`, `book_writing`, `code_studio`, `spreadsheets`, `presentations`, `whiteboard`, `kanban` | document | edit (buffered), version, export | each editor |

## 6. Context-bound and safety-sensitive controls

These must stay inside their owning form or screen in every mode. Moving one to a widget, menu or another form would change what it means or what it protects.

| Control | Location | Why it stays |
| --- | --- | --- |
| Server, sync and pairing credentials | Settings sync and connections, `SettingsView`, `ConnectionManagerPanel` | Secure storage; route failover and permissions depend on the full form |
| Music server password | `MusicView` server form | Tested against the server before it is stored encrypted |
| AI endpoint key and models | `AiAssistantView`, Settings | Credential; buffered and saved only on commit |
| Shared hub passphrases | `SharedHubView` | Credential; account and workspace permissions |
| Push relay credential | `TimeSuiteView` delivery settings | Credential for alarm delivery |
| Smart Home token and device commands | `SmartHomeView`, `SmartHomeWidget`, `AutomationsView` | Real device effects; no production configuration writes |
| Alarm edit and Save | `AlarmEditorSheet` | Local draft; Save replaces the native schedule once |
| Held alarm restore review | Settings alarm reliability, `TimeSuiteView` | Explicit review before any restored alarm is armed |
| Backup restore and recovery | `RestorePanel`, `RecoveryPanels` | Replaces data; needs its own confirmation flow |
| Record repair and quarantine | `RecoveryPanels`, error boundaries | Repairs are recorded in History |
| Trash empty / permanent delete | `TrashView` | Irreversible |
| Device authorization and revocation | `AuthorizedDevices` | Revoked tokens are never reused |
| Software updates | `SoftwareUpdatesPanel`, top bar | Signed verified channel only |
| Android reliability settings | `AndroidReliabilityPanel`, `AlarmReliabilityPanel` | Opens system settings for exact alarms and battery |
| Destructive record actions (delete workbook, project, game, list) | each module | Confirm or undo stays with the record |

## 7. Shared Phone pieces

| Piece | Purpose |
| --- | --- |
| `ModuleStage` | Wraps every routed view; carries `data-view` and `data-phone-layout` and applies the layout pattern in Phone Mode only |
| `PhoneFab` | The view's primary action in Phone Mode; the shell's Quick Capture button steps aside on views with one |
| `PhoneFormSheet` | A form as a bottom sheet in Phone Mode and inline elsewhere |
| `ProtectedDialog` | Dialog or sheet that asks before discarding a changed draft (Cancel, Back, swipe, Escape) |
| `DialogActions` | Sticky Cancel / Save row bound to a form ID; Save disabled while a field is invalid |
| `PhoneDisclosure` | Collapses secondary sections (filters, settings, history) |
| `ConfirmSheet`, `ActionSheet`, `SegmentedTabs` | Shared confirmation, per-record menus and tab bars from 2.1 |
| `.dp-phone-chip-scroll`, `.dp-phone-kpi-grid` | Tab and chip rows scroll sideways; summary tiles two across |
