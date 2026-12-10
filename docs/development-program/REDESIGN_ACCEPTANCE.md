# Redesign acceptance

**Prompt 2.4.1, Checkpoint D.** This record defines how batches 2.4.2–2.4.8 prove a route is redesigned in a layout, how Prompt 2.4.9 proves all of them are, and how the owner reviews them.

Engineering acceptance and owner acceptance are separate. A developer never records owner approval that the owner did not give.

**Related records:**

- [Design system](DESIGN_SYSTEM.md)
- [Redesign directions and storyboards](REDESIGN_DIRECTIONS.md)
- [Presentation coverage ledger](PRESENTATION_COVERAGE_LEDGER.md)
- [UI/UX redesign ledger](UI_REDESIGN_LEDGER.md)

## 1. Statuses

[`src/core/registry/redesignCoverage.ts`](../../src/core/registry/redesignCoverage.ts) records a status for every routed view (62) in every live layout (5). That is 310 entries, plus `future` for Minimalist and Custom. The Layout Explorer's "Redesign status" row, the coverage ledger and the gate all read it.

| Status | Counts as complete | Meaning |
| --- | --- | --- |
| `verified` | Yes | Purpose-designed for this layout in its batch, with the evidence in §2 |
| `prior_reviewed` | Yes | An earlier purpose-designed screen, refined and reviewed against §2 |
| `prior_unreviewed` | No | Purpose-designed earlier (2.4 Phone); its five-layout review belongs to its batch |
| `partial` | No | A dedicated screen covering part of the module's goals |
| `shell_only` | No | The layout's frame around the existing screen |
| `fitted` | No | The existing screen fitted to the layout (2.2 Phone fitting) |
| `pending` | No | The existing screen, not yet designed for this layout |
| `blocked` | No | Cannot be done yet; the entry names the reason, the alternate path and the owner review |
| `future` | No | Minimalist (2.5) and Custom (2.6) |

### Standing at 5.1.7

0 of 310 combinations are complete:

| Status | Count |
| --- | --- |
| Pending (Simple, Advanced) | 124 |
| Frame only (Game Menu, Computer) | 124 |
| Fitted (Phone) | 51 |
| Earlier design, review pending (Phone: Today, Tasks, Chores, Goals, Habits, Groceries) | 6 |
| Partly designed (Phone: Music, Alarms, Clock, Timers, Stopwatch) | 5 |

`npm run redesign:gate -- --report` prints the current figures.

## 2. Evidence needed to set `verified`

For one route in one layout, every item below is required, and the batch records each item's path in the ledger entry's `evidence`.

1. **Captures, before and after.** Use the same synthetic fixture (§5) and the layout's display size. Capture these states:
   - default, populated;
   - empty, and busy or error where the module has them;
   - filtered or searched;
   - a record's detail and its editor;
   - settings exposed in at least one placement;
   - narrow and wide.

   The "before" set for 5.1.6 is `docs/audits/phase-02-prompt-2.4.1/screens/5.1.6/`; never overwrite it.
2. **A workflow test.** It runs the route's acceptance actions from [the storyboard](REDESIGN_DIRECTIONS.md) in this layout and checks that the records and side effects are the same as in the other layouts. Unit or jsdom tests are enough for arrangement and state. Browser tests are needed for real input, focus, scrolling and overlays.
3. **[The shared checks](#4-shared-checks-for-every-route).**
4. **A rubric score** (§3) with no criterion at 0, written into the phase record with the reviewer's name: the developer, plus an independent review where the risk calls for one.
5. **Performance against 5.1.6** for affected large-data paths (§6). Any regression must be explained; none may be hidden.
6. **Protected visual references** (since 5.1.13). The batch's `intended-redesign` change record names the route's
   configurations and views, states whether the change is material and, if it is, carries the owner's approval. The
   design audit and the visual gate pass with the merged references ([Design integrity §4](DESIGN_INTEGRITY.md#4-protected-visual-integrity-checkpoint-ah)).
   The 5.1.13 references record the screens as they were, not an approved target, and neither do the 5.1.6 or 5.1.7
   captures.

A registry entry, a shell frame, a resized desktop screen, a generic sheet, zero overflow, a static coverage counter or an empty screenshot never counts as evidence of a redesign.

## 3. Visual review rubric

Score each criterion 0 (fails), 1 (acceptable) or 2 (clearly right for this layout). A route passes in a layout with no 0 and a total of at least 16 of 24.

| # | Criterion | What a 2 looks like |
| --- | --- | --- |
| 1 | Purpose fit | The arrangement follows the layout's contract (input, density, where the detail and editors open) and the storyboard. |
| 2 | Distinct from the other layouts | Visibly and behaviorally different for a reason the layout's user would recognize. It is not the same screen at another size. |
| 3 | Primary action | The thing the user came to do is obvious and in reach (thumb, first focus, toolbar with shortcut). |
| 4 | Hierarchy and reading | The most important information comes first, headings are meaningful and nothing competes for attention without a reason. |
| 5 | Input fit | Touch, pointer, keyboard and controller each work without workarounds. No hover-only or gesture-only actions. |
| 6 | States | Empty, loading and error states are designed, explain what to do, and do not jump. |
| 7 | Feature discoverability | Every feature of the module is reachable, with deeper ones one labelled step away. |
| 8 | No clutter | Settings stay hidden by default and no new configuration panels appear in the default screen. |
| 9 | Accessibility | Contrast, focus order and visibility, screen-reader names, roles and announcements, touch targets, and text at 200 %. |
| 10 | Responsive | 320–3840 px with no unintended overflow. Side-by-side arrangements stack with the note, and safe areas are respected. |
| 11 | Consistency | Tokens, controls, overlays, Back and Escape behave as everywhere else. |
| 12 | Performance | No perceptible delay on the seeded data, and large-data paths stay within the 5.1.6 baseline. |

## 4. Shared checks for every route

Every route's acceptance in [the storyboard](REDESIGN_DIRECTIONS.md) includes these, in each of the five layouts:

- **Same data, same results:** the same seeded data, the same actions, the same records and side effects. No layout has its own business logic.
- **Back and Escape:**
  - Close the topmost layer first, then the editor or detail, then the module's local navigation, then the shell history.
  - A ringing alarm's dismissal is never hidden or closed by Back.
- **Drafts:** an unsaved draft is never lost silently. Closing asks.
- **Settings hidden by default:** a placed setting shows the same value as the Settings Center and writes through the same validation, scope and permission checks.
- **Widths:** 320, 360, 390, 412, 430 and 480 px; tablet portrait and landscape; then 768, 1024, 1280, 1920, 2560, 3440 and 3840 px.
- **Text scale:** 150 % and 200 %, with no clipped controls.
- **Focus order and screen readers:** a visible focus ring. TalkBack and Narrator names and roles are on the emulator or in the isolated Windows profile; physical-device checks are the owner's.
- **Touch targets:** at least 44 px for touch (48 px on Phone, 56 px in Game Menu) and 44 px on coarse pointers in every layout.
- **Overflow:** no unintended horizontal overflow, and no duplicate shells, floating actions or players.
- **Keyboard and controller:** keyboard alternatives for every gesture; controller operation in Game Menu.
- **Android input:** real keyboard (IME) behavior, keyboard-first native Back, and both portrait and landscape.

## 5. Screenshot and workflow harness

1. **Synthetic data.** Run:

   ```
   node node_modules/tsx/dist/cli.mjs scripts/presentation-fixture.ts <out.json> [YYYY-MM-DD]
   ```

   This writes the app's own sample records and a few synthetic records, created through `createRecord`, on fake-indexeddb.
2. **Captures.** Run:

   ```
   node scripts/capture-presentations.mjs --dist <build> --fixture <out.json> --out <dir> --nested [--modes …] [--views …] [--text-scale 150]
   ```

   This serves the build offline (the API answers 503), runs headless Chrome or Edge with a temporary profile, and writes:
   - one JPEG per view and layout;
   - with `--nested`, the create, detail and settings captures;
   - `manifest.json` (size, title, overflow, visible controls);
   - `index.html`, which shows one row per view and one column per layout.

   The harness presses only a view's own create control and record opener, then closes them with Escape. It never saves anything.
3. **Nested-workflow inventory.** `npm run inventory:presentation` writes [`presentation-inventory.json`](presentation-inventory.json): 441 dialogs, sheets, confirmations, forms, tabs and actions, each with a stable ID and its view's batch. `tests/redesignCoverage241.test.ts` fails when the file is out of date, so a new nested workflow cannot reach `main` without being assigned.

## 6. Performance baseline (5.1.6)

Each batch compares the paths it touches against these 5.1.6 figures, measured the same way:

| Path | 5.1.6 figure |
| --- | --- |
| 500 alarms | p50 1.20 ms, p95 2.21 ms |
| Room Health | 1.26 ms, 1.46 ms |
| 10,000 calendar operations | 4.75 ms |
| Tasks search, backlog paging, Chores room and overdue paging (5.1.5) | Unchanged |

[Performance baseline](PERFORMANCE_BASELINE.md) holds the method and the history.

## 7. Five-layout gate (Prompt 2.4.9)

`npm run redesign:gate` exits 1 while any of the 310 view and layout combinations is not complete. It prints the open combinations by batch and status. `--report` prints without failing, and `--batch 2.4.x` limits it to one batch.

Prompt 2.4.9 must pass this gate before Minimalist (2.5) begins. A batch may close only when `--batch` for its views reports complete, or when each open combination is `blocked` with a recorded reason, alternate path and owner review.

The gate reads the ledger only. The ledger requires the evidence in §2, so the gate cannot be satisfied by registry entries alone.

## 8. Guards

| Guard | What it prevents |
| --- | --- |
| `tests/redesignCoverage241.test.ts` | A routed view without a batch; a nested workflow missing from the inventory; a fitted, framed or pending screen counted as redesigned; a Layout Explorer redesign claim the ledger does not record; evidence paths that do not exist |
| `tests/designSystem241.test.tsx` | Missing or repeated per-layout contracts; a primitive arranged the same way everywhere; tokens out of step with the contracts; feature logic in primitives; storyboards missing a route or a layout, or repeating a direction |
| `tests/settingsCoverage241.test.ts` | A stored setting with no registry entry and no recorded reason; two editors bound to one value |
| `tests/settingsPlacement241.test.tsx` | Placement aliases; unsupported containers advertised; settings shown by default; content remounting when settings open |
| `tests/settingsRecovery241.test.tsx` | A Settings entry point removed from a shell; recovery links hidden or filtered; owner-only settings or credentials placed in a module screen |
| `tests/registry24.test.ts` ("settings forms stay out of module content", 2.4) | Settings drawers or configuration forms rendered inside a module's default screen |

## 9. Owner visual review checklist

Owner review happens after engineering acceptance and is recorded separately. It is not required for a release, and a developer never marks it done.

For each batch, the developer prepares:

- [ ] The capture review page (`index.html`) for the batch's views: before and after, five layouts side by side.
- [ ] A short written comparison per view, readable without the images, covering for each layout:
  - what the screen is for;
  - where the main action is;
  - how a record opens;
  - how editing works;
  - what moved behind a step;
  - what was deliberately kept.
- [ ] The rubric scores and any criterion scored 1, with the reason.
- [ ] Every `blocked` entry with its reason, its alternate path and the decision asked of the owner.
- [ ] The list of physical-device checks still pending (Android phone, Windows touch, a game controller).

The owner then:

- [ ] Looks at each view in each layout and answers: is this layout's screen clearly designed for how I use this layout?
- [ ] Opens at least one record and one editor per view in Phone and in the layout they use most.
- [ ] Checks the recovery path: Settings from every shell, then the recovery links.
- [ ] Approves, or lists changes. The developer records the owner's words and date in the phase record under "Owner review", or "Owner review: pending" until then.
