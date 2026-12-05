# Planaday Input Field Audit Ledger & Baseline (Prompt 2.1 -> 2.3)

**Created in:** Prompt 2.1 (Checkpoint G)  
**Shared controls:** [`src/components/Common/Fields.tsx`](../../src/components/Common/Fields.tsx)  
**Developer guide:** [`docs/development-program/INPUT_CONTROLS.md`](INPUT_CONTROLS.md)  
**Static guard:** [`tests/inputPolicyGuard21.test.ts`](../../tests/inputPolicyGuard21.test.ts)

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

## 2. Baseline Metrics (For Prompt 2.2 Rollout & Prompt 2.3 Verification)

Measured across `src/modules/` and `src/components/` (`120` source files scanned):

| Metric | Pre-2.1 (at 5.1.1) | After 2.1 Checkpoint G (+E planned) | Target (2.2 / 2.3) |
| --- | ---: | ---: | ---: |
| Files using `Fields.tsx` shared controls | 0 | 8 (+`TimeSuiteView.tsx` in E) | All form modules |
| Migrated shared control instances | 0 | 55+ (Chores, Calendar, MusicView, Queue, Settings, PeriodNav; +Alarms in E) | 100% |
| Remaining raw `<input type="number">` across codebase | ~195 | 168 (154 after E migrates TimeSuite alarms) | 0 (except documented exceptions) |
| Remaining keystroke numeric fallback anti-patterns (`Number(e.target.value) \|\|` etc.) | ~130 | 109 (99 after E) | 0 |
| Static regression guard coverage | None | Active (`tests/inputPolicyGuard21.test.ts`) | Zero allowlist entries |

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

## 4. Remaining Codebase Inventory (Scheduled for Prompt 2.2 Full Rollout & 2.3 Verification)

Every file below was audited in Prompt 2.1 and is explicitly tracked in the Prompt 2.2 allowlist in `tests/inputPolicyGuard21.test.ts`:

| Module | Component / Path | Raw `type="number"` | Anti-pattern handlers | Target Prompt | Notes |
| --- | --- | ---: | ---: | --- | --- |
| Common | `src/components/Common/TaskTimeSlotDialog.tsx` | 1 | 0 | 2.2 | Task slot duration minutes |
| Settings | `src/components/Settings/ConnectionManagerPanel.tsx` | 3 | 3 | 2.2 | Failover timeout, retry interval, health check ms |
| Automations | `src/modules/automations/AutomationsView.tsx` | 2 | 1 | 2.2 | Trigger delay / threshold numbers |
| Book Studio | `src/modules/creative/BookStudioView.tsx` | 2 | 1 | 2.2 | Word-count targets |
| Game Dev | `src/modules/creative/GameDevView.tsx` | 7 | 0 | 2.2 | Balance / entity numeric fields |
| Kitchen | `src/modules/kitchen/GroceryView.tsx` | 3 | 2 | 2.2 | Quantity & price (`QuantityInput`, `CurrencyInput`) |
| Kitchen | `src/modules/kitchen/MealsView.tsx` | 1 | 1 | 2.2 | Servings count |
| Kitchen | `src/modules/kitchen/PantryView.tsx` | 4 | 4 | 2.2 | Quantity, min stock, restock amount |
| Kitchen | `src/modules/kitchen/ReceiptLibraryAndAnalytics.tsx` | 4 | 1 | 2.2 | Filter totals & tax ranges |
| Kitchen | `src/modules/kitchen/ReceiptsView.tsx` | 5 | 1 | 2.2 | Line-item quantity, unit price, tax, tip |
| Kitchen | `src/modules/kitchen/RecipesView.tsx` | 6 | 6 | 2.2 | Prep/cook time, servings, ingredient quantity |
| Laboratory | `src/modules/lab/LabWorkspaceView.tsx` | 13 | 13 | 2.2 | Protocol concentrations, volumes, timers, runs |
| Custom Tabs | `src/modules/life/CustomTabView.tsx` | 4 | 3 | 2.2 | Custom record numeric fields |
| Finance | `src/modules/life/FinanceView.tsx` | 7 | 7 | 2.2 | Amounts, budgets, bill recurring day (`CurrencyInput`, `IntegerInput`) |
| Household & Health | `src/modules/life/HouseholdHealthView.tsx` | 11 | 11 | 2.2 | Dosages, weight/reps/duration, effort weights |
| Learning & Media | `src/modules/life/LearningMediaView.tsx` | 1 | 1 | 2.2 | Progress / episode count |
| Studio Extras | `src/modules/life/StudioExtrasView.tsx` | 1 | 1 | 2.2 | Ritual duration |
| Travel, People & Home | `src/modules/life/TravelPeopleHomeView.tsx` | 7 | 6 | 2.2 | Budgets, cadence days, mileage/maintenance intervals |
| Diary | `src/modules/mind/DiaryView.tsx` | 4 | 4 | 2.2 | Mood/energy/sleep numeric trackers |
| Life Events | `src/modules/mind/LifeEventsView.tsx` | 6 | 4 | 2.2 | Lead days, budget, recurring years |
| Notes | `src/modules/mind/NotesView.tsx` | 0 | 2 | 2.2 | Font/padding numeric prefs |
| Music Subviews | `src/modules/music/MusicDiscoveryView.tsx`, `MusicLibraryView.tsx`, `MusicPerformanceSettings.tsx`, `MusicRatingQueueView.tsx`, `MusicStatsView.tsx`, `SmartPlaylistBuilderModal.tsx` | 17 | 6 | 2.2 | Smart playlist rules, rating queue, cache/prefetch thresholds |
| Goals & Habits | `src/modules/plan/GoalsHabitsView.tsx` | 4 | 4 | 2.2 | Target value, current progress, weekly frequency |
| Quick Glance | `src/modules/plan/QuickGlanceView.tsx` | 1 | 1 | 2.2 | Lookahead window days |
| Task Calendar | `src/modules/plan/TaskCalendarView.tsx` | 1 | 1 | 2.2 | Default duration minutes |
| Tasks | `src/modules/plan/TasksView.tsx` | 5 | 6 | 2.2 | Estimate minutes, recurrence interval, snooze days |
| Today Spread | `src/modules/plan/TodaySpread.tsx` | 4 | 5 | 2.2 | Quick task/chore estimates and water/focus counts |
| Digital Planner | `src/modules/planner/DigitalPlannerView.tsx` | 1 | 1 | 2.2 | Grid/page zoom numeric value |
| Studio | `src/modules/studio/CalculatorView.tsx`, `CodeStudioView.tsx`, `PresentationView.tsx`, `WhiteboardView.tsx` | 28 | 2 | 2.2 | Scientific/lab converter inputs, slide timing, canvas sizes |
| Time Suite | `src/modules/time/TimeSuiteView.tsx`, `src/modules/time/AlarmEditorSheet.tsx` | 0 | 0 | **Completed 2.1 E** | Fully migrated to `Fields.tsx` and guarded by `tests/inputPolicyGuard21.test.ts` |
