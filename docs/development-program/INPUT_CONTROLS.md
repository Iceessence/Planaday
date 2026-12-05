# Planaday Shared Input Controls — Developer Guide

**Canonical module:** [`src/components/Common/Fields.tsx`](../../src/components/Common/Fields.tsx)  
**Shared stylesheet:** [`src/styles/fields.css`](../../src/styles/fields.css)  
**Audit ledger:** [`docs/development-program/INPUT_FIELD_LEDGER.md`](INPUT_FIELD_LEDGER.md)  
**Static policy test:** [`tests/inputPolicyGuard21.test.ts`](../../tests/inputPolicyGuard21.test.ts)

All new forms, settings, dialogs, and migrated modules in Planaday must use the shared controls from `Fields.tsx` rather than ad-hoc `<input type="number">` or keystroke-persisted text inputs.

---

## 1. Core Principles

### 1.1 Separate raw draft text from committed model state
Never convert a user's in-progress text into a number or persist it to IndexedDB/settings on every keystroke.

- **Prohibited pattern:**
  ```tsx
  // DO NOT WRITE THIS
  <input
    type="number"
    min={1}
    value={intervalDays}
    onChange={(e) => update({ intervalDays: Math.max(1, Number(e.target.value) || 1) })}
  />
  ```
  Why this fails: clearing `"1"` produces `""`; `Number("")` is `0`; `0 || 1` immediately writes `1` back into state and re-renders `"1"`, making `"1 -> empty -> 25"` impossible to type cleanly on Android and Windows.
- **Required pattern:**
  ```tsx
  <IntegerInput
    label="Repeat every"
    min={1}
    max={365}
    unit="days"
    value={intervalDays}
    onCommit={(next) => { if (next !== null) setIntervalDays(next); }}
  />
  ```

### 1.2 Never silently clamp invalid values
When a user enters an out-of-range value (for example `0` or `-5` in a field with `min={1}`):
- Keep the user's typed text in the field while invalid so they can see and edit it.
- Display a clear inline validation message (`role="alert"`) stating the allowed range.
- Mark the input `aria-invalid="true"`.
- Restore the last valid committed value when the user presses `Escape`.

### 1.3 Protect in-progress typing from parent re-renders and IME composition
- `NumericInput` and `TextInput` track focus (`editing`) and `isComposing` (`onCompositionStart` / `onCompositionEnd`).
- While focused or composing via an IME (Gboard, Samsung Keyboard, CJK/accented IMEs), background sync updates or parent re-renders must never overwrite the active draft or jump the caret.
- `Enter` commits only when `!isComposing`.
- `NumericInput` renders `<input type="text">` with `inputMode="numeric"` (integers) or `inputMode="decimal"` (decimals) so mobile browsers open the numeric keypad without browser-specific `<input type="number">` quirks (scroll-wheel mutations, dropped trailing decimals, unselectable blank states).

### 1.4 Explicit commit boundaries
- **Modal / sheet editors (Alarms, Events, Chores add/edit):** edit local draft state; commit once on explicit Save/Submit; Discard on Cancel; protect dirty drafts on Back/swipe.
- **Standalone settings fields:** commit on `blur` or `Enter` (`commitOnBlur`), never per keystroke to IndexedDB (`patchSettings` / `updateRecord`).
- **Search / filter boxes (`SearchInput`):** update ephemeral local filter state immediately while respecting IME composition and exposing an explicit clear button.

### 1.5 Combobox and entity creation policy (`Combobox` / `CreatableCombobox`)
- Never split one entity field into a free-text input beside an unsearchable `<select>`.
- Use a single full-width `CreatableCombobox` backed by canonical entity options (for example `buildRoomOptions(records)` in `src/core/choreRooms.ts`).
- `CreatableCombobox` supports:
  - Immediate keyboard entry on focus without stealing or losing IME focus.
  - Live case-insensitive filtering while typing.
  - Explicit **Create "…"** action in the listbox AND `onTextChange` so submitting the parent form can also ensure/create the canonical entity once via `ensureRoom()` before saving the dependent record.
  - Exact case-insensitive match selection on blur when the user types an existing option name.
  - Preserving typed text (never silently blanking) when `onCreate` is configured.
  - Full ARIA combobox keyboard navigation (`ArrowDown`, `ArrowUp`, `Enter`, `Escape`, `aria-activedescendant`) plus a separate browse button.

---

## 2. Shared Control Reference (`src/components/Common/Fields.tsx`)

| Control | Purpose | Default `inputMode` / element |
| --- | --- | --- |
| `NumericInput` | Base numeric field (raw draft, `parseNumberInput`, no silent clamping) | `type="text"`, `inputMode="decimal"` / `"numeric"` |
| `IntegerInput` | Whole numbers (`precision: 0`), optional `min`/`max`/`unit`/`allowEmpty` | `type="text"`, `inputMode="numeric"` |
| `DecimalInput` | Floating-point values (`precision: 2` default) | `type="text"`, `inputMode="decimal"` |
| `CurrencyInput` | Monetary values with symbol prefix and 2-decimal formatting | `type="text"`, `inputMode="decimal"` |
| `PercentageInput` | Percentages (`min={0}`, `max={100}`, `%` suffix by default) | `type="text"`, `inputMode="numeric"` |
| `QuantityInput` | Counts and measurements (`min={0}`, optional unit and `−`/`+` steppers) | `type="text"`, `inputMode="decimal"` |
| `DurationInput` | Time durations with unit suffix (`s`, `min`, `hr`) | `type="text"`, `inputMode="numeric"` |
| `TextInput` | Single-line text with IME protection and blur/Enter or live commit | `type="text"` |
| `TextArea` | Multi-line text with IME protection | `<textarea>` |
| `SearchInput` | Filter/search input with leading icon and clear button | `type="search"` |
| `SelectInput` | Labeled native select with helper/error layout | `<select>` |
| `MultiSelect` | Multi-choice chip/checkbox picker | Button/checkbox group |
| `Combobox` | Searchable single-select dropdown with ARIA listbox | `role="combobox"` + `role="listbox"` |
| `CreatableCombobox` | Searchable combobox supporting explicit creation of new canonical items | `role="combobox"` + `role="listbox"` |
| `FieldWrapper` | Shared accessible label/hint/unit/error wrapper for custom or native date/time inputs | `<label>` + `aria-describedby` |

---

## 3. Documented Exceptions

1. **`<input type="range">` sliders:** Continuous scrub sliders (for example audio loudness, equalizer gain, theme grid opacity) commit on gesture end (`CommitRange` in `SettingsView.tsx`) or directly adjust live audio preview; they are not text-entry numeric fields.
2. **Closed-set `<select>` dropdowns with numeric option values:** Elements such as `Week Starts On` (`0`/`1`), `Default Event Lead Time`, or `Minimum Rating` select from a fixed discrete list and cannot enter an empty string.
3. **Legacy `NumberField` (`src/components/Common/NumberField.tsx`):** Retained only for backwards compatibility with existing unit tests (`parseNumberDraft`) while modules complete migration to `Fields.tsx` during Prompt 2.2. Do not add new usages of `NumberField`.
4. **Prompt 2.2 migration queue:** Unmigrated legacy modules are tracked in `INPUT_FIELD_LEDGER.md` and explicitly allowlisted in `tests/inputPolicyGuard21.test.ts`. No new file and no already-migrated file may introduce raw `Number(e.target.value) ||` / `parseInt(e.target.value) ||` / `parseFloat(e.target.value) ||` numeric clamping.
