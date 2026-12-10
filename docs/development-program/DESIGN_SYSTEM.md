# Design system

**Version:** 3 (Prompt 2.4.1A5, release 5.1.13; version 2 was Prompt 2.4.1, release 5.1.7). It extends [Presentation architecture §9](PRESENTATION_ARCHITECTURE.md#9-design-system). Version 3 adds the module design contracts, the design rules and the protected visual references of [Design integrity](DESIGN_INTEGRITY.md).

**What it covers:**

- the shared semantic contracts every presentation follows;
- each live presentation's own contract;
- the composition primitives that arrange one kind of work per presentation;
- the shell-versus-module contract;
- the migration path from the fitted wrappers;
- Settings and recovery on every shell.

**The source of truth is code:**

- [`src/core/layout/designContract.ts`](../../src/core/layout/designContract.ts): `MODE_CONTRACTS` and `COMPOSITIONS`.
- [`src/components/Common/compose/`](../../src/components/Common/compose/): the primitives.
- [`src/styles/compose.css`](../../src/styles/compose.css): primitive styles.
- [`src/styles/presentation.css`](../../src/styles/presentation.css): per-presentation tokens.

`tests/designSystem241.test.tsx` keeps this record, the data and the components in step.

**Related records:**

- [Redesign directions and storyboards](REDESIGN_DIRECTIONS.md): every route in every layout.
- [Redesign acceptance](REDESIGN_ACCEPTANCE.md): rubric, harness, gate and owner checklist.

## 1. What "redesign" means here

The owner's goal is purpose-designed differences between the layouts, not change for its own sake. A module is redesigned for a layout when its screen is arranged for the way that layout is used. The input, the density, where the main action sits, how a record opens, how editing happens and what Back does all follow from that use.

None of the following is a redesign: a shell around the old screen, a resized desktop screen, a sheet replacing a dialog, zero horizontal overflow or a registry entry.

Consistency across layouts means the same tokens, controls, states, focus and Back behavior. It does not mean the same arrangement. No primitive forces one generic template on every module.

A module may combine primitives, such as a dashboard over an agenda. It may also depart from a primitive's arrangement when its work needs that, recording the reason in its batch.

## 2. Shared semantic contracts

These apply in every presentation. Values that differ per presentation come from the tokens in §3.

| Contract | Rule | Where |
| --- | --- | --- |
| Spacing | Use the scale `--dp-space-1` (4 px) to `--dp-space-5` (24 px). Primitives use `--dp-cmp-gap` and `--dp-cmp-pad`, which each presentation sets. Never use pixel literals for gaps in module CSS. | `tokens.css`, `presentation.css` |
| Typography | Heading, body and mono families come from tokens. Body size follows the presentation (`bodyText` in the contract), multiplied by the user's text scale. Text never truncates without an accessible full value: wrap with `overflow-wrap: anywhere` where names can be long. | `tokens.css`, `designContract.ts` |
| Color and theme | Only theme tokens: `--dp-ink`, `--dp-paper`, `--dp-accent`, the semantic `--dp-danger`, `--dp-warn`, `--dp-ok` and `--dp-info`, and the guarded `--dp-on-*` foregrounds. The Theme Studio and the contrast guard keep them legible in light, dark and system schemes. State is never shown by color alone: an icon, word or shape goes with it. | `tokens.css` |
| Icons | Lucide icons through `RegistryIcon` names or direct imports. An icon-only button always has an `aria-label`; decorative icons are `aria-hidden`. | `RegistryIcon.tsx` |
| Density | `roomy` (Simple, Game Menu), `compact` (Phone), `comfortable` (Advanced) or `dense` (Computer). Density changes spacing and row height, never which features exist. | `MODE_CONTRACTS[mode].density` |
| Touch and focus | Primary controls are at least `--dp-touch-min` tall: 44 px in Simple, 48 px in Phone, 56 px in Game Menu, and 36 or 32 px for fine pointers in Advanced and Computer, raised to 44 px on coarse pointers. Every focusable element shows a visible focus ring; Game Menu uses a 4 px ring. | `presentation.css` |
| Keyboard and Back | One dispatcher (`backNavigation.ts`) handles Android Back, the mouse back button and Alt+Left. The order is: keyboard, then the topmost layer (dialog, sheet, menu), then unsaved-change protection, the open editor, a nested detail, the presentation shell, and finally the module history. Escape closes the topmost layer. Primitives close their own detail or editor on Escape only when the key does not belong to a field or dialog. Global shortcuts: Ctrl+K (the command palette, which includes Go to Settings), Ctrl+, (Settings), Ctrl+Z (undo) and Ctrl+S (in editors). | `backNavigation.ts`, `AppContext.tsx`, `compose/useComposition.tsx` |
| Empty, loading and error | `StateMessage` (`empty`, `loading`, `error`) and `PhoneEmpty`. An empty state names the first step and offers its action. Loading keeps the previous content when there is any, or shows rows sized like the real ones. An error says what to do next and stays beside what failed. Errors use `role="alert"`; the other states use `status`. | `Mobile.tsx`, `PhoneKit.tsx` |
| Overlays | `ModalDialog` (native `<dialog>` top layer, focus return), `ProtectedDialog` and `PhoneFormSheet` (draft protection), `ConfirmSheet` (destructive confirmation), `ActionSheet` (row menus), `useBackLayer` (non-dialog menus). No overlay stacks two editors. A ringing alarm is `backProtected` and is never dismissed by Back. | `ModalDialog.tsx`, `PhoneLayout.tsx`, `Mobile.tsx` |
| Responsive | Layout follows the module area's width, not the viewport's. `useAreaWidth` measures it, container queries size boards, and side-by-side arrangements stack below 760 px with a visible note while the chosen layout is kept. The supported range is 320–3840 px, with safe-area insets on full-screen overlays. | `useAreaWidth.ts`, `designContract.ts` |
| Controller focus | Game Menu moves focus spatially (arrows, D-pad, stick) between focusable targets. Fields, sliders, menus and grids keep their own arrow keys (`ownsArrowKeys`). Tab order always works and nothing traps focus. Primitives never capture arrow keys in Game Menu; they offer focusable buttons instead. | `spatialFocus.ts`, `useGamepad.ts` |
| Motion | Respect `prefers-reduced-motion` and the app's reduced-motion setting (`:root[data-reduced-motion='true']`). The primitives do not animate. | `tokens.css`, module CSS |

## 3. Each presentation's contract

`MODE_CONTRACTS` holds the full text. The tokens it sets on `.dp-module-stage[data-module-presentation]` follow the module's own presentation, so a module set to Phone inside a Computer shell gets Phone sizes.

| | Simple | Advanced | Phone | Game Menu | Computer |
| --- | --- | --- | --- | --- | --- |
| For | Calm essentials, one thing at a time | The full feature set with the classic sidebar | One-handed touch | Couch, TV and controller | Long keyboard-and-mouse sessions |
| Input | Mixed | Pointer | Touch | Spatial (arrows, D-pad) | Pointer and keyboard |
| Density / target | Roomy / 44 px | Comfortable / 36 px (44 coarse) | Compact / 48 px | Roomy / 56 px | Dense / 32 px (44 coarse) |
| Record detail | Inline focused card | Side pane | Own page with Back | Focus-taking panel | Inspector pane |
| Editors | Focused column | Dialog | Bottom sheet | Full-screen stage | Pane |
| Main action | One large labelled button | Labelled toolbar button | Floating action above navigation | First item of the band | Toolbar button with shortcut |
| Back | Closes focus, then the module start | Dialog, then detail, then history | Sheet, then page, then sections, then history | Panel, then band, then hub | Escape closes panes; Back follows tab history |
| Settings in modules | Hidden; one entry if chosen | Hidden; any container | Hidden; no side columns | Hidden; focusable containers | Hidden; any container |

**Why fine pointers get smaller targets:** Advanced and Computer use 36 px and 32 px targets for fine pointers because their purpose is density with a mouse. They rise to 44 px whenever the device reports a coarse pointer, so a touch laptop or tablet in these layouts still gets the 44–48 px targets that the accessibility requirement asks for.

## 4. Composition primitives

Each primitive arranges one kind of work. It takes the module's content as props and holds no records, services or business logic; the test file checks that none of them imports data, services or modules. The arrangement comes from `compositionArrangement(id, mode, areaWidth)`.

| Primitive | Simple | Advanced | Phone | Game Menu | Computer | Code |
| --- | --- | --- | --- | --- | --- | --- |
| List and detail | inline | split | drill | menu | panes | `MasterDetail` |
| Master and detail | inline | split | drill | menu | panes | `MasterDetail persistent` |
| Agenda | focus | grouped | timeline | pages | columns | `Agenda` |
| Dashboard | essentials | grid | feed | tiles | board | `Dashboard` |
| Full-screen editor | focus | outline | sheet | stage | workspace | `FullScreenEditor` |
| Canvas | top_tools | rail | bottom_tools | band | studio | `CanvasFrame` |
| Hierarchy | breadcrumbs | tree | drill | columns | tree (dense) | `HierarchyNav` |
| Music player | card | bar | sheet | stage | dock | Music module (2.1), refined in 2.4.4 |
| Media library | shelves | grid | list | carousel | table | Built in 2.4.4, reused in 2.4.7–2.4.8 |
| Time display | large | list | hero | wall | compact | Time Suite (2.1), refined in 2.4.4 |
| Device control | favorites | rooms | tiles | remote | grid | Built in 2.4.7 |
| Context menu | short menu | menu | action sheet | action panel | shortcut menu | `Shell/ContextMenu.tsx`, `ActionSheet` |
| Focused record workflow | steps | dialog | sheet | stage | pane | Per batch, from `PhoneDetailSheet` and `RecordInspector` |

**What the built primitives guarantee:**

- **Back and Escape:**
  - A drilled-in detail, an inline card, a Game Menu panel and a page-per-level hierarchy close on Back.
  - Computer panes close on Escape, and Back follows the workspace history.
  - Escape never fires from inside a field or an open dialog.
- **Focus:**
  - Opening a detail where it replaces or leads the list moves focus into it, and closing it returns focus to the row that opened it.
  - In split and panes, focus stays in the list so arrow keys keep working.
- **Drafts:** `FullScreenEditor` asks before discarding unsaved changes, whether the user closes with Back, Escape, Close or Cancel. Ctrl+S saves.
- **Narrow areas:** side-by-side arrangements become their stacked form below 760 px of area width and show a one-line note. The user's layout choice is not changed.
- **Mounting:** a drilled-in list stays mounted (`hidden`), so its scroll position, filters and drafts survive.
- **Canvases:** the canvas surface contains overscroll, so panning never scrolls the page or triggers the browser's Back gesture.
- **Accessibility:** regions are labelled. The hierarchy tree follows the WAI-ARIA tree pattern: arrows, Home, End, Enter, `aria-level` and `aria-expanded`.

## 5. Shell and module contract

The shell owns:

- global navigation: sidebar, bottom tabs, Game Menu hub, Computer workspace tabs;
- the top bar with search, sync status and the Settings gear;
- the music mini player slot;
- banners, recovery navigation and the presentation's last Back step.

The module owns:

- its local navigation (sections, tabs, filters);
- its main action;
- its records' detail and editors;
- the settings the user chose to place in it, through `ModuleSettingsHost`.

Rules:

1. A module never draws a second global navigation, a second floating action or a second player. The phone FAB is the module's own primary action, not a shell control.
2. The module's presentation (an override or the inherited default) decides its arrangement. The shell's presentation decides only the frame. Mixed combinations are allowed and never duplicate navigation.
3. A Game Menu or Computer module inside another shell gets that layout's frame (`ModuleMenuBand`, `ModuleWorkspaceFrame`). The frame is not a redesign of the screen inside it.
4. Nested screens inherit their module's presentation.
5. Deep links, the back stack, the record selection, drafts, playback, timers and notifications survive layout changes.

## 6. Migration from the fitted wrappers

Prompt 2.2 fitted every screen to phones with:

- `ModuleStage`'s `data-phone-layout` patterns and `phone.css`;
- `PhoneFormSheet`, `PhoneDisclosure` and `ProtectedDialog`.

Prompt 2.4 framed screens in Game Menu and Computer with `ModuleFrames.tsx`. These stay until each view is redesigned. Each batch follows these steps:

1. **Pick the primitives.** Take the view's composition from [Redesign directions](REDESIGN_DIRECTIONS.md). Build the view's arrangement with the primitive, passing the module's existing list, record view, editor and actions, so no business logic moves.
2. **Keep the good parts.** Keep `PhoneFormSheet`, `ProtectedDialog`, `ConfirmSheet` and `ActionSheet`: they are the overlay contract, not fitting. Keep PhoneKit parts where they serve the Phone arrangement.
3. **Remove the fitting for that view only.** Remove the view's `data-phone-layout` fitting rules and `PhoneDisclosure` collapses only once all five layouts of that view are verified. Remove a shared wrapper only when its last consumer has moved.
4. **Leave the frames alone.** `ModuleMenuBand` and `ModuleWorkspaceFrame` stay as the frames for mixed shells. A redesigned view in those layouts arranges its own content inside them.
5. **Record it.** Update the view's entries in `redesignCoverage.ts` with captures, workflow tests and review evidence. The five-mode gate then counts them.

## 7. Existing pieces to refine, with evidence

These are purpose-designed, so their batches refine them instead of replacing them. Each still needs its five-layout review: refinement is not an exemption.

| Piece | Origin | Evidence (5.1.6 captures) | Refined in |
| --- | --- | --- | --- |
| Phone Today spread, Tasks, Chores, Goals, Habits, Groceries | 2.4 Phone redesign | `screens/5.1.6/phone/{today,tasks,chores,goals,habits,shopping}.jpg` | 2.4.2, 2.4.3 |
| Music player, queue, shuffle modes, downloads | 2.1 | `screens/5.1.6/phone/music.jpg`, `computer/music.jpg` | 2.4.4 |
| Time Suite (alarms, clock, timers, stopwatch), alarm editor with draft protection | 2.1, 2.4-F1 | `screens/5.1.6/phone/alarms.jpg`, `phone/alarms-create.jpg` | 2.4.4 |
| Settings Center, scoped search, recovery links | 2.4, 2.4.1 | `screens/5.1.6/*/settings.jpg` | 2.4.8 |
| Layout Explorer and live previews | 2.4 | Settings → Layout Explorer captures | 2.4.8 |
| Game Menu hub and spatial focus; Computer workspace (tabs, inspector, panel sizes) | 2.4 | `screens/5.1.6/game_menu/home.jpg`, `computer/home.jpg` | Frames kept; contents per batch |
| Overlay set (`ModalDialog`, `ProtectedDialog`, `PhoneFormSheet`, `ConfirmSheet`, `ActionSheet`) | 2.1–2.2 | Every `*-create.jpg` | Kept as the overlay contract |

(Capture paths are relative to `docs/audits/phase-02-prompt-2.4.1/`.)

## 8. Settings and recovery on every shell

Settings is always reachable, and its root always shows the recovery and essentials links:

- module settings;
- a safe layout reset (with confirmation and a restore point);
- account;
- backups;
- export;
- diagnostics;
- Software Updates.

No setting, layout, interface mode or customization hides them. `tests/settingsRecovery241.test.tsx` guards this.

| Shell | Ways into Settings |
| --- | --- |
| Simple and Advanced (classic) | Top bar gear, Ctrl+, and Ctrl+K (command palette); also the sidebar entry unless the user hid it |
| Phone | Navigation sheet's pinned "Settings & Sync" button (outside the hidden-module filter), top bar gear where shown, Ctrl+, and Ctrl+K with a keyboard |
| Game Menu | Top bar gear, the hub's "Layout and settings" button for the focused module, Ctrl+, and Ctrl+K |
| Computer | Top bar gear, a module tab's "Module settings" menu item, Ctrl+, and Ctrl+K (command palette) |
| Any shell part that fails | `RecoveryNav`: Home, Today, Settings, Reload |

Module settings are hidden in module screens by default. The user may place individual settings in real containers through `ModuleSettingsHost`; see [Presentation architecture §6–7](PRESENTATION_ARCHITECTURE.md#6-customization). Owner-only settings and credentials can never be placed in a module screen.

## 9. Rules for batches 2.4.2–2.4.8

1. Start from the view's storyboard. Change a direction only with a recorded reason.
2. Arrange with the primitives or a recorded, purpose-specific alternative. Never copy a primitive into a module.
3. Use the tokens. Add a token here before using a new value in two modules.
4. Keep every feature reachable in every layout. "Behind More" is allowed; removal is not.
5. Capture before and after with the harness, test the same actions in all five layouts, score the rubric, and record the evidence in the ledger before setting a status to `verified`.
6. Do not begin Minimalist or Custom work. The five-mode gate must pass first.
7. Since 5.1.13: design from the view's contract (`moduleDesignContracts.ts`), raise its version when the design changes,
   and pass the design audit and the visual gate. Record every visual change; never replace references, loosen tolerances
   or grow the known discrepancies to pass ([Design integrity](DESIGN_INTEGRITY.md)).
