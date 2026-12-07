# Planaday Input Field Audit Ledger (Prompt 2.1 -> 2.4.1)

**Created in:** Prompt 2.1 (Checkpoint G)  
**Shared controls:** [`src/components/Common/Fields.tsx`](../../src/components/Common/Fields.tsx)  
**Developer guide:** [`docs/development-program/INPUT_CONTROLS.md`](INPUT_CONTROLS.md)  
**Static guards:** [`tests/inputPolicyGuard21.test.ts`](../../tests/inputPolicyGuard21.test.ts), [`tests/inputPolicyGuard22.test.ts`](../../tests/inputPolicyGuard22.test.ts)  
**Inventory:** `npm run inventory:inputs` (`-- --open`, `-- --json`, `-- --screens`)  
**Screen coverage:** [`PRESENTATION_COVERAGE_LEDGER.md`](PRESENTATION_COVERAGE_LEDGER.md)

---

## 1. Confirmed Root Causes of Reported Input Defects

### 1.1 Numeric Editing Defect ("1 -> empty -> 25" and zero clamping)
Trace: `DOM input event -> onChange handler -> numeric coercion -> state/DB write -> React controlled re-render`.

1. **Per-keystroke coercion with `|| default` fallback:** Legacy numeric inputs across modules and Settings used `<input type="number" value={n} onChange={(e) => set(Math.max(min, Number(e.target.value) || fallback))} />` (for example Music `Storage Cap (MB)` wrote `Math.max(128, Number(e.target.value) || 2048)` on every keystroke; Settings `eventLeadMinutes`, `stopwatchIntervalMin`, and `timerQuickAddSec` wrote `Number(e.target.value) || 0` or `|| 60`; Calendar buffers and range days wrote `Number(e.target.value) || 0` / `|| 7`).
   - When the field held `"1"` and the user pressed Backspace, `e.target.value` became `""`.
   - `Number("")` evaluated to `0`, which is falsy, so `0 || fallback` immediately wrote the default (`1`, `7`, `60`, or `2048`) back into React state (and in settings drawers directly into IndexedDB).
   - React immediately re-rendered `value="1"` (or `"2048"`), blocking clearing the field to type `"25"`.
2. **Silent clamping on commit in `NumberField.tsx` (Prompt 1.3A):** `parseNumberDraft` in `src/components/Common/NumberField.tsx` allowed empty drafts while typing, but on blur/Enter clamped `0` or negative values silently to `min` (`1`) instead of leaving the draft visible and refusing with an inline validation message.
3. **Fix in Prompt 2.1:** `NumericInput` / `IntegerInput` / `PercentageInput` in `src/components/Common/Fields.tsx` keep an independent raw string `draft` while focused, use `type="text"` with `inputMode="numeric"` / `"decimal"`, guard IME composition (`isComposing`), parse cleanly via `parseNumberInput`, refuse out-of-range values (`0`, negative, above `max`) with an accessible `role="alert"` message without silent clamping, and restore the committed value on `Escape`.

### 1.2 Chores Location Focus & Room Entry Defect
1. **Keystroke persistence lag in Settings Drawer:** `ChoresView.tsx` bound the Settings Drawer `Default room` input directly to `modulePrefs.defaultChoreRoom` and called `patchModulePrefs({ defaultChoreRoom: e.target.value })` on every keystroke, triggering asynchronous IndexedDB settings writes and parent re-renders while typing.
2. **Split Room Entry UI:** The Add Chore form placed a narrow `<input>` ("Room or area") beside a separate non-editable `<select>` ("Pick a room") inside `.dp-chore-form-grid`. Tapping the picker opened Android's native spinner dialog with no software keyboard and could not search or create canonical rooms.
3. **Unlinked inline room edit:** Inline chore room editing used a plain `SafeInput` without room lookup, creation, or canonical `roomId` persistence.
4. **Fix in Prompt 2.1:**
   - Replaced split Room input + `<select>` and inline room edit with one full-width `CreatableCombobox` fed by `buildRoomOptions(records)` (`src/core/choreRooms.ts`).
   - Creating/editing a chore calls `ensureRoom()` before saving the chore, storing canonical `room` + `roomId` (outbox order: room record first, chore record second).
   - Replaced Settings Drawer `Default room` with `TextInput` (`commitOnBlur`), removing per-keystroke IndexedDB writes.
   - Added Room Health card **Rename** action (`renameRoom`) preserving room ID, linked chores, legacy unlinked chores, and completion history in one undo step.
   - Android 17 emulator IME verification (`adb shell dumpsys input_method`, Android/build/WebView/IME versions) is executed and recorded in Prompt 2.1 Checkpoint H.

---

## 2. Metrics: 5.1.2 Baseline and Prompt 2.2 Result

Measured with the shared scanner in [`scripts/lib/inputInventory.mjs`](../../scripts/lib/inputInventory.mjs) (`npm run inventory:inputs`; `-- --open` lists open findings, `-- --json` prints every row). The scanner covers every `.tsx` file under `src/`. The baseline column is the same scanner run over the 5.1.2 release source, so both columns count the same things. [`tests/inputPolicyGuard22.test.ts`](../../tests/inputPolicyGuard22.test.ts) runs the scanner over the repository in CI and fails on any open finding.

| Metric | 5.1.2 (after Prompt 2.1) | After Prompt 2.2 | 5.1.6 (after Prompt 2.4-F1) | Target |
| --- | ---: | ---: | ---: | ---: |
| Source files scanned | 121 | 122 | **148** | All of `src/` |
| Files with editable fields | 97 | 97 | **111** | — |
| Files with an open finding | 44 | **0** | **0** | 0 |
| Shared `Fields.tsx` control instances | 54 | **209** | **243** (`+5` vs `5.1.5`) | Every numeric and structured field |
| Buffered text editors (`SafeInput`, `SafeTextarea` tags) | 31 | **67** | **67** | Every persisted free-text field |
| Raw `<input type="number">` (including a computed type that can become `number`) | 155 | **0** | **0** | 0 |
| Keystroke numeric coercions (`Number(e.target.value) \|\| fallback`) | 95 | **0** | **0** | 0 |
| Text or number fields that write a record or setting on every keystroke (directly or through a same-file helper) | 63 | **0** | **0** | 0 |
| Plain text inputs / textareas (local state, search, filters, dialog drafts) | 461 / 28 | 433 / 22 | Checked by CI guard | — |
| Documented exceptions (see section 6): selects / pickers / toggles / range sliders / file pickers | 348 / 97 / 254 / 56 / 58 | 348 / 98 / 254 / 56 / 58 | Counted, never flagged | Counted, never flagged |
| Static guard allowlist entries | 29 files | **0** | **0** | 0 |

Earlier 2.1 estimates (about 195 raw number inputs and 130 coercions at 5.1.1) came from a narrower line-based count over `src/modules` and `src/components`. The table above supersedes them.

---


## 3. Prompt 2.1 Migrated & Audited Fields

| Module | Form / Component / Path | Field | Type | Constraints | Commit policy | Persistence | Mode | Status | Tests |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Shared | `src/components/Common/Fields.tsx` | All 15 shared controls (`NumericInput`, `IntegerInput`, `DecimalInput`, `CurrencyInput`, `PercentageInput`, `QuantityInput`, `DurationInput`, `TextInput`, `TextArea`, `SearchInput`, `SelectInput`, `MultiSelect`, `Combobox`, `CreatableCombobox`, `FieldWrapper`) | Shared primitives | Explicit min/max/precision/allowEmpty, no silent clamping, IME-safe | Blur/Enter or form submit; Search live | Caller-owned | All modes + Phone | **Delivered (2.1 G)** | `tests/fieldsInput21.test.tsx` |
| Chores | `src/modules/plan/ChoresView.tsx` (Add Chore) | Room / Location | `CreatableCombobox` | Canonical room lookup + explicit Create + submit `ensureRoom` | Form submit / explicit Create | `room` record + `chore.payload.roomId` + `room` | All + Phone | **Delivered (2.1 G)** | `tests/choreRooms21.test.ts`, `tests/choresUi.test.tsx` |
| Chores | `src/modules/plan/ChoresView.tsx` (Add Chore, Quick Templates, Inline Edit) | Interval (days), Estimate (min), Fixed days, Snooze/Defer days | `IntegerInput` | `min=1..max=365` / `min=1..max=480`, integer, no clamping | Form submit / blur / Enter | `chore` record | All + Phone | **Delivered (2.1 G)** | `tests/choresUi.test.tsx`, `tests/fieldsInput21.test.tsx` |
| Chores | `src/modules/plan/ChoresView.tsx` (Inline Edit) | Chore room | `CreatableCombobox` | Canonical room lookup + creation | Explicit Save | `room` + `chore` record | All + Phone | **Delivered (2.1 G)** | `tests/choreRooms21.test.ts` |
| Chores | `src/modules/plan/ChoresView.tsx` (Settings Drawer) | Default room | `TextInput` | Non-empty optional text | Blur / Enter (`commitOnBlur`) | `settings.modulePrefs` | All + Phone | **Delivered (2.1 G)** | `tests/choresUi.test.tsx` |
| Chores | `src/modules/plan/ChoreActionPanels.tsx` | Defer / postpone days | `IntegerInput` | `min=1`, `max=365`, integer | Explicit action / blur | `chore` record | All + Phone | **Delivered (2.1 G)** | `tests/choresUi.test.tsx` |
| Music | `src/modules/music/MusicView.tsx` | Offline Storage Cap (MB) | `IntegerInput` | `min=128`, `max=65536`, unit `MB` | Blur / Enter | `settings.musicConfig` | All + Phone | **Delivered (2.1 G)** | `tests/fieldsInput21.test.tsx` |
| Music | `src/modules/music/MusicView.tsx` | Album year range (`yearFrom`, `yearTo`) | `IntegerInput` | `min=1900`, `max=2100`, integer | Blur / Enter / Apply | Local filter state | All + Phone | **Delivered (2.1 G)** | `tests/inputPolicyGuard21.test.ts` |
| Music | `src/modules/music/MusicView.tsx` | Radio exclude recently played (days), Qualified Play Min Sec, Completed Min Coverage (%) | `IntegerInput`, `PercentageInput` | `0..180`, `5..240`, `50..100` | Blur / Enter | `settings.musicConfig` | All + Phone | **Delivered (2.1 G)** | `tests/inputPolicyGuard21.test.ts` |
| Music | `src/modules/music/NowPlayingQueue.tsx` | Save Queue as Playlist name | `TextInput` | Non-empty trimmed name | Form submit | Playlist record / Navidrome | All + Phone | **Delivered (2.1 G)** | `tests/musicQueue21.test.tsx` |
| Settings | `src/components/Settings/SettingsView.tsx` | Settings search | `SearchInput` | Free text filter | Live (ephemeral) | Component state | All + Phone | **Delivered (2.1 G)** | `tests/calendarSettingsShell21.test.tsx` |
| Settings | `src/components/Settings/SettingsView.tsx` | Event lead minutes, Stopwatch milestone interval, Timer quick-add seconds | `IntegerInput` | `0..180`, `0..240`, `5..3600` | Blur / Enter | `settings.notificationPrefs` | All + Phone | **Delivered (2.1 G)** | `tests/fieldsInput21.test.tsx` |
| Calendar | `src/components/Common/PeriodNavToolbar.tsx` | Jump to year | `IntegerInput` | `1970..2150` | Blur / Enter | `activeDate` | All + Phone | **Delivered (2.1 G)** | `tests/calendarSettingsShell21.test.tsx` |
| Calendar | `src/modules/plan/FlowCalendarView.tsx` | Custom interval (m), Visible start/end hours, Custom range days, Prep/Travel/Decompress buffers, Recurrence interval, Custom event volume (%) | `IntegerInput`, `PercentageInput` | `1..240`, `0..23`, `1..24`, `1..62`, `0..180`, `1..99`, `0..100` nullable | Blur / Enter / Save Event | `calendarPrefs` / `event` record | All + Phone | **Delivered (2.1 G)** | `tests/calendarSettingsShell21.test.tsx` |
| Time Suite / Alarms | `src/modules/time/AlarmEditorSheet.tsx`, `src/modules/time/TimeSuiteView.tsx` | Alarm label, Volume (%), Custom ramp seconds, Snooze minutes, Max snoozes, Default snooze/ramp, Stopwatch milestone, Timer H/M/S & volume override, Pomodoro Focus/Short/Long | `TextInput`, `PercentageInput`, `IntegerInput` | `0..100%`, `0..3600s`, `1..60m`, `0..20`, `0..23h`, `0..599m`, `0..59s` | Explicit Save in `AlarmEditorSheet` (local draft, zero keystroke rescheduling); blur/Enter in drawer/timers | `alarm` record + native scheduler / `settings` | All + Phone | **Delivered (2.1 E)** | `tests/alarmsClock21.test.tsx`, `tests/alarmAuthority.test.tsx` |

---

## 4. Prompt 2.2 Migrated Fields (S25.04–S25.06)

Every file that had an open finding at 5.1.2 (44 files) is listed. Unless a row says otherwise:

- **Numeric fields** use `IntegerInput`, `DecimalInput` or `CurrencyInput` from `Fields.tsx`. The field keeps the raw draft while focused and commits on blur or Enter. An invalid draft (empty where required, out of range, too many decimals, not a number) shows an inline message, stays visible, is never clamped and is never written. In a form it disables Save or Add until it is valid. Escape restores the committed value.
- **Live** fields (`commitOnChange`) report each valid value while typing. They are used only where nothing is persisted per keystroke (calculator inputs, filters, previews).
- **Persistence** is the module's existing record or setting. The business rules (recurrence, money precision, inventory, ratings) are unchanged.
- **Phone layout** is the view's dedicated presentation in [`PRESENTATION_COVERAGE_LEDGER.md`](PRESENTATION_COVERAGE_LEDGER.md).

Tests: every shared field type runs the S30.02 matrix in [`tests/numericRegression22.test.tsx`](../../tests/numericRegression22.test.tsx). Forms marked **F** have a rendered-view integration test in [`tests/formIntegration22.test.tsx`](../../tests/formIntegration22.test.tsx). Every file is guarded by [`tests/inputPolicyGuard22.test.ts`](../../tests/inputPolicyGuard22.test.ts). Browser checks at 390 px are recorded in [`phases/02.md`](phases/02.md).

| Batch | Module | File | Fields (control, limits) | Commit policy | Tests |
| --- | --- | --- | --- | --- | --- |
| C11 | Task time slot | `src/components/Common/TaskTimeSlotDialog.tsx` | Minutes to block (Integer 15–1440, live) | Schedule button, held while invalid | regression |
| C9 | Connections | `src/components/Settings/ConnectionManagerPanel.tsx` | Probe timeout ms (Integer 500–15000), request timeout ms (Integer 2000–30000), failback cooldown s (Integer 5–600); route URLs with ports stay URL text fields | Blur / Enter; route Save | **F** |
| C10 | Settings | `src/components/Settings/SettingsView.tsx` | 2.1 integer fields kept; planner title and mobile navigation labels buffered | Buffered: pause, blur, leave | guard, `calendarSettingsShell21` |
| C9 | AI assistant | `src/modules/ai/AiAssistantView.tsx` | Endpoint and three model names buffered (were written per keystroke) | Buffered | guard |
| C9 | Automations | `src/modules/automations/AutomationsView.tsx` | Threshold "IF ≤" (Decimal ±1e9, optional, negative allowed), delay s (Integer 0–300) | Rule sheet Save | regression |
| C11 | Book Studio | `src/modules/creative/BookStudioView.tsx` | Word goal (Integer 1000–10,000,000), death chapter (Integer 1–100,000, optional); title, series, chapter title, POV and summary buffered | Blur / Enter; buffered | regression |
| C11 | Game Dev | `src/modules/creative/GameDevView.tsx` | Entity stats (Decimal ±1e9), base XP (Integer ≥1), XP growth (Decimal 0.01–100), max level (Integer 5–40), base HP, HP per level; version, engine, genre and core loop buffered | Blur / Enter; buffered | regression |
| C3 | Projects | `src/modules/creative/ProjectsView.tsx` | Custom number field (Decimal ±1e12, 6 places, optional), rating field (Decimal 1–10, 1 place, optional); text field buffered | Blur / Enter; buffered | regression |
| C6 | Shopping | `src/modules/kitchen/GroceryView.tsx` | Quantity (Decimal 0.25–100,000) in add and edit, price (Currency 0–1,000,000, optional) | Sheet Add / Save | regression |
| C6 | Meals | `src/modules/kitchen/MealsView.tsx` | Portion (Decimal 0.25–10,000) | Sheet Add | regression |
| C6 | Pantry | `src/modules/kitchen/PantryView.tsx` | Quantity (Decimal 0–100,000), par level (Decimal, optional) in add and edit | Sheet Add / Save | **F** |
| C4/C5 | Receipts | `src/modules/kitchen/ReceiptLibraryAndAnalytics.tsx` | Return quantity (Decimal 0–purchased), package size (Decimal, 3 places, optional), minimum level (optional), preferred buy quantity (Integer, optional) | Action buttons, held while invalid | regression |
| C4/C5 | Receipts | `src/modules/kitchen/ReceiptsView.tsx` | Printed total (Currency ±1e6, optional), sales tax, line quantity (Decimal 3 places), package size (optional), extended total (Currency ±1e6) | Review step Save | regression |
| C6 | Recipes | `src/modules/kitchen/RecipesView.tsx` | Custom servings (Decimal 0.5–1000, live scaling), servings (Integer 1–1000), prep and cook minutes (Integer 0–10,000), leftover portions (0–24), eat-by days (1–180) | Recipe sheet Save | **F** |
| C10 | Lab | `src/modules/lab/LabWorkspaceView.tsx` | 7 money fields (Currency 0–1e7, limit to 1e8), quantity and minimum (Decimal 0–1e7), order quantity (Decimal 0.01–1e7), maintenance interval days (Integer 1–730), break minutes (0–1440), scheduled hours (Decimal 0–24); three notes buffered | Section Add / Save, held while invalid | **F** |
| C10 | Custom tabs | `src/modules/life/CustomTabView.tsx` | Max items (Integer 1–30), timer minutes (0–600) and seconds (0–59), counter target (Decimal, optional); tab and widget text buffered | Widget Add held while invalid; buffered | regression |
| C4/C5 | Finance | `src/modules/life/FinanceView.tsx` | Amounts, limits, expense and price (Currency 0–max money), adjustment amount (Currency, negative allowed) | Sheet Save | **F** |
| C7 | Household and Health | `src/modules/life/HouseholdHealthView.tsx` | Load weight (Decimal 0.2–2), difficulty and energy multipliers (Decimal 0–5, live), medication supply, alert, days-before and refill (Integer), rest timer s (5–3600), steps (0–200,000) | Sheet Save; live multipliers preview only | regression |
| C11 | Learning | `src/modules/life/LearningMediaView.tsx` | Daily review limit (Integer 1–100) | Blur / Enter | regression |
| C3 | Spaces and Rituals | `src/modules/life/StudioExtrasView.tsx` | Threshold (Integer 0–100,000); AI endpoint, model and space notes buffered | Blur / Enter; buffered | regression |
| C7 | Travel, People, Home | `src/modules/life/TravelPeopleHomeView.tsx` | Trip days (1–60), travelers (1–12), guests (2–200), keep-in-touch days (1–365), budget (Currency), mileage and service mileage (Integer 0–2,000,000, service optional) | Sheet Save | regression |
| C11 | Diary | `src/modules/mind/DiaryView.tsx` | Sleep hours (Decimal 0–24), exercise minutes (0–600), water cups (0–40), number trackers (Decimal ±1e9) — all optional; text trackers buffered | Blur / Enter; buffered | regression |
| C11 | Life Events | `src/modules/mind/LifeEventsView.tsx` | Month (1–12), day (1–31), birth year (optional, up to this year) in add and edit; edit dialogs protected | Dialog Save held while invalid | regression |
| C2 | Notes | `src/modules/mind/NotesView.tsx` | Coercion removed from a preference control | Unchanged | guard |
| C8 | Music discovery | `src/modules/music/MusicDiscoveryView.tsx` | Minimum plays (0–100), days since played (1–1000) | Blur / Enter (were per keystroke) | regression |
| C8 | Music library | `src/modules/music/MusicLibraryView.tsx` | Year range (1000–9999), minimum duration, not played in days, completion % and skip % (Decimal 0–100, 1 place) — all optional filters | Live filter, nothing persisted | regression |
| C8 | Music performance | `src/modules/music/MusicPerformanceSettings.tsx` | Custom cache size MiB (1–25,600), buffer sizes | Blur / Enter | regression |
| C8 | Rating queue | `src/modules/music/MusicRatingQueueView.tsx` | Day windows (1–36,500) | Blur / Enter | regression |
| C8 | Music stats | `src/modules/music/MusicStatsView.tsx` | Goal target (1–10,000), milestone target (1–10,000,000) | Add held while invalid | regression |
| C8 | Smart playlists | `src/modules/music/SmartPlaylistBuilderModal.tsx` | Rule value and upper value (Decimal; ratings in half stars), maximum songs and minutes (optional); unsaved rules protected on Back, Cancel and close | Builder Save held while invalid | **F** |
| C3 | Goals and Habits | `src/modules/plan/GoalsHabitsView.tsx` | Times per week (1–7), goal (1–100,000) in add and edit | Sheet Save | regression |
| C2 | Quick Glance | `src/modules/plan/QuickGlanceView.tsx` | Timer seconds (Integer 5–7200) | Start held while invalid | **F** |
| C2 | Task calendar | `src/modules/plan/TaskCalendarView.tsx` | Estimate minutes (5–360) | Add held while invalid | regression |
| C2 | Tasks | `src/modules/plan/TasksView.tsx` | Estimate (1–480, quick add 5–480), actual time (1–720), breaks (0–240), distraction (0–360); title, notes and tags buffered | Add / Log held while invalid | **F** |
| C2 | Today | `src/modules/plan/TodaySpread.tsx` | Duration (5–480), timer minutes (0–720) and seconds (0–59), sleep hours (Decimal 0–24, optional); notes buffered | Sheet Add / Start; buffered | regression |
| C11 | Digital planner | `src/modules/planner/DigitalPlannerView.tsx` | Rings (Integer 2–24); page title and body buffered | Blur / Enter; buffered | regression |
| C11 | Calculator | `src/modules/studio/CalculatorView.tsx` | 21 live Decimal / Integer fields (precision 10, ±1e15; decimals 0–12, significant figures 1–12, fee % 0–100) | Live calculation, nothing persisted | regression |
| C11 / 2.2 | Code Studio | `src/modules/studio/CodeStudioView.tsx` | Font size (Integer 11–22 px, live); editor text through `useBufferedText` keyed by project and file | Buffered; Replace All, snippets and Tab insert save at once | browser |
| 2.2 | Document scanner | `src/modules/studio/DocumentScannerView.tsx` | Page OCR text buffered | Buffered | guard |
| C11 / 2.2 | Kanban | `src/modules/studio/KanbanView.tsx` | Card title and notes buffered | Buffered | guard |
| C11 / 2.2 | Photo studio | `src/modules/studio/PhotoStudioView.tsx` | Title, caption and album buffered | Buffered | guard |
| C11 / 2.2 | Presentations | `src/modules/studio/PresentationView.tsx` | Element W and H % (5–100), font px (10–72), rotation (−180–180); deck, slide and element text buffered | Blur / Enter; buffered | regression |
| 2.2 | Spreadsheets | `src/modules/studio/SpreadsheetView.tsx` | Grid cells and formula bar edit a local cell draft | Enter or leaving the cell commits once; Escape cancels | browser |
| C11 / 2.2 | Whiteboard | `src/modules/studio/WhiteboardView.tsx` | Board W and H (Integer 10–10,000); node text buffered | Blur / Enter; buffered | regression |

Chores (2.1), the calendar event editor (2.1 plus the 2.2 protected sheet) and the Clock suite (2.1) keep their section 3 entries. Chore recurrence is also covered by a **F** test.

---

## 5. Buffered Text Fields

`SafeInput`, `SafeTextarea` and `useBufferedText` ([`SafeTextEditor.tsx`](../../src/components/Common/SafeTextEditor.tsx)) keep the text locally and save it after a pause (550–650 ms), on blur, when the record changes, when the app is hidden or when the editor unmounts. The draft is stored durably under `recordKey` until it is saved, so a crash or reload does not lose it. Prompt 2.2 moved 36 more fields to this pattern (31 → 67 tags, plus the Code Studio editor through the hook). Rules:

- `recordKey` is `${recordId}:<field path>`. Keys that start with `none:` are not persisted (no record yet).
- A view whose editor has its own actions (find and replace, snippet insert, Tab insertion) uses `useBufferedText` and calls `flushNow` after a programmatic change, so the action is saved at once.
- A grid with many cells keeps one local cell draft (`{ recordId, cell, raw }`) instead of one buffered field per cell. Enter or leaving the cell commits once; Escape cancels.

---

## 6. Documented Exceptions

The scanner counts these but never flags them. They are not free-text entry, or the platform control is the right one.

| Control | Count | Why it is not migrated |
| --- | ---: | --- |
| `<select>` closed-set dropdowns | 348 | The value is always one of the options; it cannot be empty or partial. Coercing the chosen option with `Number()` is safe. Long lists that need typing use `Combobox` / `CreatableCombobox` |
| Native date, time and month pickers | 98 | The platform picker returns a complete value and gives the right Android and Windows keyboard or dial |
| Checkboxes, radios and switches | 254 | Discrete toggles; they commit on change by design |
| Range sliders | 56 | Continuous controls (volume, zoom, weight). Each slider writes on release or through the module's throttled path; numeric entry, where needed, is a shared field beside it |
| File and color pickers | 58 | Platform pickers |
| Local-state text inputs | 433 | Search boxes, filters and dialog drafts that save only through a form button. They never write per keystroke (guarded) |

Legitimate calculations that use `Number()`, `parseFloat()` or `Math.min/max` on stored values (formulas, unit conversion, statistics) were reviewed and left alone; the guard only targets keystroke handlers.

---

## 7. Prompt 2.3 Completion & Remaining Work

- **Inventory re-verified in `5.1.4`:** `npm run inventory:inputs -- --open` confirms **0 open findings** across all **122** scanned `.tsx` files (`209` shared `Fields.tsx` instances, `67` buffered text tags + `useBufferedText`, `0` raw `<input type="number">`, `0` keystroke coercions, `0` keystroke writes, `0` allowlist entries).
- **Mobile IME `Next`/`Done` resolved (`a52a390`, `006b081`):** `Fields.tsx` now resolves `enterKeyHint="next"` / `"done"` dynamically and prevents premature multi-field form submission on Phone/touch while preserving single-field quick-add and desktop Enter-to-submit (`tests/imeEnterNav23.test.tsx`).
- **Recovery-draft privacy resolved (`d02e270`, `1adbf23`):** All 69 `recordKey` sites across `src/` were audited; `src/core/draftKeys.ts` + `src/core/sync.ts` + `SafeTextEditor.tsx` purge canonical, all 10 legacy label-prefixed, and all 6 scope-prefixed keys on shared-record revocation without resurrecting drafts from mounted editors (`tests/draftPrivacy23.test.tsx`).
- **Live Android 17 keyboard matrix (`S30.03`):** Executed all 23 original Android keyboard checks live on signed Android 17 build `5211` (`LatinIME`): **checks 1–22 passed** (portrait `411×914` and landscape `914×411`), and **check #23** (remote artwork search input) is truthfully recorded as deferred to Consolidated Prompt 13 (`ArtworkEditorModal.tsx` supports local upload only). See [`TESTING_AND_VERIFICATION.md`](TESTING_AND_VERIFICATION.md#prompt-23-verification).
- **Pending:** Owner physical-device acceptance of `5.1.4` forms on real Android 17 (Gboard/Samsung Keyboard) and Windows 11 hardware (pending under the current release policy); final integrated Prompt 02 acceptance in Prompt 2.8.

---

## 8. Prompt 2.4-F1 (`5.1.6`) & Prompt 2.4.1 (`5.1.7`) Re-verification

- **Prompt `2.4-F1` (`5.1.6`):** `npm run inventory:inputs -- --open` confirmed **0 open findings** across `148` scanned files (`111` with fields, `243` shared instances, `67` buffered tags, `0` raw `<input type="number">`, `0` anti-patterns, `0` keystroke writes).
- **Prompt `2.4.1` (`5.1.7`, source `3b1353c`):** `npm run inventory:inputs -- --open` confirmed **0 open findings** across **`156` scanned files** (`111` with fields, **`244` shared instances**, **`67` buffered tags**, `440` text, `22` textarea, `347` select, **`0` raw number**, `102` picker, `254` toggle, `54` range, `59` file, **`0` anti-patterns**, **`0` keystroke writes**). Live Android 17 build `5242` re-verified real numeric IME (`0x4002`, `mInputShown true → false`), invalid `0` inline alert blocking submit, and dirty discard confirmation on `KEYCODE_BACK`.
