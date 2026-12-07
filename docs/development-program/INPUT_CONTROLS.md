# Planaday Shared Input Controls — Developer Guide

**Canonical module:** [`src/components/Common/Fields.tsx`](../../src/components/Common/Fields.tsx)  
**Shared stylesheet:** [`src/styles/fields.css`](../../src/styles/fields.css)  
**Audit ledger:** [`docs/development-program/INPUT_FIELD_LEDGER.md`](INPUT_FIELD_LEDGER.md)  
**Static policy tests:** [`tests/inputPolicyGuard21.test.ts`](../../tests/inputPolicyGuard21.test.ts), [`tests/inputPolicyGuard22.test.ts`](../../tests/inputPolicyGuard22.test.ts)  
**Regression matrix:** [`tests/numericRegression22.test.tsx`](../../tests/numericRegression22.test.tsx), [`tests/formIntegration22.test.tsx`](../../tests/formIntegration22.test.tsx)  
**Phone pieces:** [`src/components/Common/PhoneLayout.tsx`](../../src/components/Common/PhoneLayout.tsx), [`PRESENTATION_COVERAGE_LEDGER.md`](PRESENTATION_COVERAGE_LEDGER.md)

All new forms, settings, dialogs, and migrated modules in Planaday must use the shared controls from `Fields.tsx` rather than ad-hoc `<input type="number">` or keystroke-persisted text inputs. As of `5.1.7` (Prompt `2.4.1`), all new settings placement and composition files adhere to the shared input policy (`244` shared instances and `67` buffered text tags across `156` scanned files, `111` with fields, `0` raw number inputs, `0` anti-patterns, `0` keystroke writes).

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

### 1.6 Suggestion lists and the on-screen keyboard (Prompt 2.4.1A1, OWNER-FIX-02)

Android draws Planaday edge to edge, so the on-screen keyboard overlays the WebView and only the visual viewport shrinks. A native `<datalist>` popup is sized from the layout viewport, so in 5.1.7 typing a custom category in New Calendar Event covered the field with a tall list that ran under the keyboard.

- **No native datalists:** `<datalist>` and `<input list>` are not used. All 19 datalists (33 fields) were replaced:
  - calendar categories;
  - task types;
  - grocery units and stores;
  - pantry units and zones;
  - meal categories;
  - budget categories and currencies;
  - household roles;
  - medication doses, frequencies and instructions;
  - media kinds;
  - occasion categories;
  - thought tags;
  - habit units;
  - Today and Custom Tab rooms.

  [`tests/keyboardSelectors241A1.test.tsx`](../../tests/keyboardSelectors241A1.test.tsx) fails if any returns.
- **Placement:** every suggestion list (`SuggestInput`, `Combobox`, `CreatableCombobox` and `MultiSelect`) is placed by `src/core/listboxPlacement.ts`. It measures the visible area (the visual viewport, which excludes the keyboard) and the field, and opens on the side with room. It holds at most about five and a half rows and never more than 45% of the visible area, and it scrolls. If the keyboard hides the field when the list opens, the field is scrolled back into view. While the person scrolls the field away, the list hides instead of fighting the scroll.
- **`SuggestInput` behavior:**
  - The list renders in the platform top layer (`popover="manual"`), so a dialog or a pinned header cannot clip it.
  - It opens while typing, with the down arrow or with a second tap on the focused field. The first tap only brings up the keyboard.
  - Enter picks a suggestion only when one is highlighted; otherwise the field keeps its own Enter behavior.
  - Escape closes the list without closing the dialog.
  - Choosing a suggestion fires the field's `onChange` exactly like typing.
  - Typing never creates a preset or an entity. The text is simply the value; a preset is saved only through an explicit action such as "Save New Preset".
- **Other lists:**
  - Search dialogs and the command palette are modal dialogs, which already stay inside the visible area while the keyboard is open (section 4.5).
  - Native `<select>` uses the system picker.
  - Menus, action sheets and context menus have no text entry.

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
| `SuggestInput` | Free text with keyboard-aware suggestions; replaces `<input list>` + `<datalist>`. A drop-in for `<input>` (`SafeInput` takes `suggestions` too) | `role="combobox"` + `role="listbox"` popover |
| `FieldWrapper` | Shared accessible label/hint/unit/error wrapper for custom or native date/time inputs | `<label>` + `aria-describedby` |

---

## 3. Documented Exceptions

1. **`<input type="range">` sliders:** Continuous scrub sliders (for example audio loudness, equalizer gain, theme grid opacity) commit on gesture end (`CommitRange` in `SettingsView.tsx`) or directly adjust live audio preview; they are not text-entry numeric fields.
2. **Closed-set `<select>` dropdowns with numeric option values:** Elements such as `Week Starts On` (`0`/`1`), `Default Event Lead Time`, or `Minimum Rating` select from a fixed discrete list and cannot enter an empty string.
3. **Legacy `NumberField` (`src/components/Common/NumberField.tsx`):** No view uses it after Prompt 2.2. It stays only for the `parseNumberDraft` unit tests that pin its old contract. Do not add new usages.
4. **Native date, time, color and file pickers, checkboxes and switches:** platform controls that return complete values; they are counted by the inventory and never flagged.
5. **Plain text inputs held in local state** (search boxes, filters, dialog drafts saved by a form button): allowed, as long as `onChange` never writes a record or setting. The guard follows same-file helpers to check this.

The [field ledger](INPUT_FIELD_LEDGER.md#6-documented-exceptions) keeps the counts.

---

## 4. Prompt 2.2 Patterns

### 4.1 Numeric fields in forms

```tsx
const [numInvalid, setNumInvalid] = useState<Record<string, boolean>>({});
const markNum = (key: string) => (ok: boolean) =>
  setNumInvalid(prev => (prev[key] === !ok ? prev : { ...prev, [key]: !ok }));
const formInvalid = (prefix: string) =>
  Object.entries(numInvalid).some(([key, bad]) => bad && key.startsWith(`${prefix}:`));

<DecimalInput label="Qty" min={0} max={100000} value={qty}
  onCommit={next => { if (next !== null) setQty(next); }} onValidityChange={markNum('add:qty')} />
<button type="submit" disabled={formInvalid('add')}>Add</button>
// and in onSubmit: if (formInvalid('add')) return;
```

- Pick the variant by meaning: `IntegerInput` for counts, days, minutes and ports; `DecimalInput` with an explicit `precision` for measurements and ratings (half stars: `precision={1}`); `CurrencyInput` for money (two decimals, never rounded: a third decimal is refused).
- Give every field `min` and `max` from the business rule, not an arbitrary limit. Very large values beyond 2^53 are refused by the parser.
- Optional fields use `allowEmpty`; the owner stores the absence (`null` or `undefined`), never `0`, unless 0 already meant "none" (then map `null` to that value in `onCommit`).
- Commas and points are both accepted as decimal separators, and pasted grouped numbers (`1,234.56`, `1.234,56`, `1 234,5`) are read correctly. A lone `1,234` is refused as ambiguous.
- A field that leaves the form (a section collapses, the dialog closes) reports itself valid on unmount, so it never holds Save.

### 4.2 Live fields (`commitOnChange`)

Use `commitOnChange` only where each valid value should take effect while typing and nothing is persisted per keystroke: calculators, converters, previews and filters. Partial drafts (`-`, `3.`) are not committed and the draft is never rewritten while focused.

### 4.3 Layout

- The shared field renders its own `<label>` inside `div.dp-field`. Never wrap it in another `<label>` (nested labels break the label association and the click target).
- Compact rows: `className="dp-field-inline dp-field-xs"` (short numbers), `dp-field-compact` (money), `dp-field-inline` (label beside the input). Use `hideLabel` only where the row already names the value; the label stays for assistive technology.
- Tab and chip rows on a phone: `dp-phone-chip-scroll` (one sideways-scrolling row, items never wrap). Summary tiles: add `dp-phone-kpi-grid` to the grid (two across on a phone).

### 4.4 Buffered free text

Persisted free text uses `SafeInput` / `SafeTextarea` ([`SafeTextEditor.tsx`](../../src/components/Common/SafeTextEditor.tsx)):

```tsx
<SafeInput recordKey={`${record.id}:title`} externalValue={record.title}
  onCommit={title => updateRecord(record.id, c => ({ ...c, title }))} aria-label="Title" />
```

- `recordKey` starts with the record ID (`${recordId}:<field path>`); settings use `settings:<path>`. Keys that start with `none:` are not stored.
- An editor with its own actions (find and replace, insert snippet, Tab indentation) uses `useBufferedText` and calls `flushNow(true)` after a programmatic change so the action is saved at once.
- A grid with many cells keeps one local cell draft and commits on Enter or when the cell is left; Escape cancels (see `SpreadsheetView.tsx`).

### 4.5 Forms on a phone

- `PhoneFormSheet` turns an existing form into a bottom sheet in Phone Mode and leaves it inline elsewhere; pass `dirty` so Cancel, Back, swipe and Escape ask before discarding.
- Edit dialogs use `ProtectedDialog` in every presentation, with `DialogActions` (sticky Cancel and Save bound to the form `id`, `saveDisabled` while a field is invalid).
- `PhoneFab` is the view's primary action; set `primaryAction` in its `phoneModeMatrix.ts` entry so the shell's Quick Capture button steps aside.
- Secondary blocks (filters, analytics, display settings) go under `PhoneDisclosure`; nothing is removed.
- **Keyboard insets & error visibility:** `src/core/keyboardInsets.ts` tracks `visualViewport` height so sheets and dialogs stay inside the visible region above Android 15+ edge-to-edge keyboards instead of being covered. `FieldWrapper` automatically scrolls a newly appearing validation error into view while its field has focus (paired with dialog `scroll-padding-block: 4.5rem 5.5rem` so errors stay visible above sticky footers).
- **Disabled submit appearance:** `.dp-btn:disabled` and `.dp-icon-btn:disabled` (excluding pressed toggle buttons) dim to `opacity: 0.55` with `cursor: not-allowed` so a held Save/Add button is clearly distinguishable from an active primary action.
- **IME `Next` / `Done` / `Enter` inside forms (delivered in Prompt 2.3):** `TextInput`, `NumericInput` (and all variants), and `Combobox`/`CreatableCombobox` support `enterAction?: 'auto' | 'next' | 'done' | 'submit'` (default `'auto'`). On focus inside a `<form>`, `'auto'` inspects the form's remaining editable controls and sets `enterKeyHint="next"` on non-last fields and `enterKeyHint="done"` on the last field (single-field quick-add forms keep `'submit'`). On invalid numeric input, `Enter` always calls `preventDefault()`, keeps focus, and displays the validation alert. On valid input inside Phone/touch multi-field forms, `'next'` advances focus to the next editable field and `'done'` commits and blurs without prematurely submitting the form, while desktop hardware keyboards and single-field quick-add forms preserve normal `Enter`-to-submit (`tests/imeEnterNav23.test.tsx`). Do not hard-code `enterKeyHint="done"` on intermediate form inputs unless overriding `'auto'` intentionally.
- **Recovery-draft privacy & revocation (`src/core/draftKeys.ts`, Prompt 2.3):** Always use canonical `${recordId}:<field path>` keys for new buffered fields (`settings:<path>` for settings, `none:<path>` for unsaved ephemeral drafts). `sync.ts` purges canonical, all 10 legacy label-prefixed, and all 6 scope-prefixed keys on shared-record revocation and notifies mounted `useBufferedText` editors via `notifyDraftsRevoked` so blur/change/switch/unmount never resurrect revoked drafts (`tests/draftPrivacy23.test.tsx`).
- **Accessible dialogs & reduced motion (Prompt 2.3):** `ModalDialog` traps `Tab`/`Shift+Tab` inside the active modal, moves initial focus into the dialog, and restores focus to the triggering element on close. `@media (prefers-reduced-motion: reduce)` and `:root[data-reduced-motion='true']` enforce `scroll-behavior: auto !important` alongside near-zero transition/animation durations (`tests/accessibilityNotifications23.test.tsx`).

### 4.6 Guards and inventory

- `npm run inventory:inputs` prints the field inventory (`-- --open` for open findings, `-- --screens` for per-screen coverage).
- [`tests/inputPolicyGuard22.test.ts`](../../tests/inputPolicyGuard22.test.ts) fails on any raw `<input type="number">`, keystroke coercion (`Number(e.target.value) || …`) or keystroke write (a text or number field whose `onChange` writes a record or setting, directly or through a helper in the same file). There is no allowlist; fix the field instead.
- A new view must arrive with its Phone presentation: an entry in `phoneModeMatrix.ts` (enforced by the compiler and by [`tests/phoneModeModules22.test.tsx`](../../tests/phoneModeModules22.test.tsx)) and a regenerated table in the [presentation coverage ledger](PRESENTATION_COVERAGE_LEDGER.md).
