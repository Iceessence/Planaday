# Overlay, layer and scroll policy

Prompt 2.4.1A1 (OWNER-FIX-01, OWNER-FIX-10, OWNER-FIX-11). This policy applies to every module, shell and presentation mode. It is implemented in [`src/styles/layers.css`](../../src/styles/layers.css) and [`src/core/shellInsets.ts`](../../src/core/shellInsets.ts), and enforced by [`tests/overlayPolicy241A1.test.ts`](../../tests/overlayPolicy241A1.test.ts) and the interaction audit (`npm run audit:interaction`).

## Why it exists

In 5.1.7, the Phone Today view had four defects that the screenshot-based verification could not see, because it rendered every view at rest:

1. The Decor toolbar (`z-index: 15`) painted over the pinned Today toolbar (`z-index: 3`), because both were in the same stacking context.
2. `<main>` had 10 px of top padding. Sticky offsets are measured inside a scroll container's padding, so a 10 px strip of scrolling content showed above every pinned header.
3. Without the bottom mini player the document scrolls and only the top bar stays put. The Today toolbar stuck at `top: 0`, under the 61 px top bar, which hid its status row.
4. The pinned header was 158 px tall on a 915 px phone.

The same causes affected other modules: Settings, All-in-One, Chores, Habits, Tasks and Goals in Phone mode, Settings on the desktop layouts, and several modules with guessed offsets such as `top: 56px`, `top: 72px`, `top: 8px` and `top: 12px`.

## The rules

1. **Layers are named, not escalated.** Content stays below module sticky headers (`--dp-layer-sticky`, 20). Those stay below the shell bars (`--dp-layer-shell`, 30), which stay below floating buttons (`--dp-layer-floating`, 42) and the in-app notification region (`--dp-layer-toast`, 950). Confirmations, sheets and the ringing alarm use the platform top layer (`<dialog>`, popover), so they stay above everything without a z-index race. No new `z-index` of 50 or more is allowed outside the reviewed list in the test. Adding to that list needs a reason here.
2. **Module sticky headers stick at `--dp-sticky-top`.** It is measured, never guessed, so a header sits directly under whatever part of the shell stays put in the current scroll model. Derived offsets add to it, for example `calc(var(--dp-sticky-top, 0px) + 12px)` for the Game Menu hub columns.
3. **The module scroll container has no top padding.** The gap above the first card is a `::before` spacer on `main#dp-main-content`.
4. **Positioned decorations and controls inside page content are contained in that page** (`isolation: isolate`). Whatever z-index a sticker, the ink toolbar or an embedded section uses, it cannot paint over a pinned header.
5. **Bottom clearance is reserved once.** The content area reserves the shell bars (navigation and mini player), through `--dp-shell-bottom-inset` or the content scroll model. The Phone module stage reserves the floating action's room. A module adds no bottom padding of its own on top of the stage (5.1.7 had about 290 px of blank space at the end of Calendar and Alarms).

## Scroll models

`src/core/shellInsets.ts` measures the top bar and `<main>` and publishes them on the root element:

| Variable or attribute | Meaning |
| --- | --- |
| `--dp-shell-top-height` | Height of the top bar while it is pinned (sticky or fixed), otherwise 0 |
| `--dp-sticky-top` | Where module sticky headers stick: 0 when `<main>` scrolls, otherwise the pinned top bar's height |
| `data-shell-scroll` | `content` (the bottom mini player is shown and `<main>` scrolls) or `document` |

The bottom insets refresh the top insets, because showing or hiding the bottom player switches the scroll model.

## Collapsing pinned headers

A tall toolbar does not pin in full. `usePinnedCollapse` in `src/components/Common/PhoneKit.tsx` measures the offset of the row that should stay on screen: the section tabs (`.dp-pk-segments`) or an element marked `data-pk-pinned`. It publishes that offset as `--dp-pk-collapse`, and the header sticks at `calc(var(--dp-sticky-top) - var(--dp-pk-collapse))`. The rows above the line tuck under the scroll edge and come back when the page scrolls to the top. In Phone Today the pinned part dropped from 158 px to about 54 px.

### Nested sticky contexts

The All-in-One page pins its jump chips, and each embedded section pins its own toolbar below them. The hook publishes the jump bar's pinned height as `--dp-pinned-height` on `.dp-aio`, and each section sets `--dp-sticky-top` to the outer offset plus that height. Sections are isolated, so a section's pinned toolbar cannot paint over the jump bar when the section scrolls away. The section scroll margin uses the same value instead of a fixed 148 px.

## Sticky elements that do not use the shell offset

The following elements stick inside a scroller of their own, or are part of the shell. They are allowlisted in the test with these reasons:

- **Shell:**
  - the top bar;
  - the Advanced sidebar;
  - the Computer shell's sidebar, resizer and inspector, which are full-height columns.
- **Own scrollers:**
  - dialog headers, inside the dialog's scroller;
  - the Music track table header;
  - the Layout Explorer matrix header;
  - the flow calendar's day headers;
  - Spreadsheet grid header cells (inline styles).

Bars that stick to the bottom (with no `top`) do not use the shell offset. They follow the same rule at the bottom edge: a scroller's bottom padding moves them up by that much. A sheet with a footer therefore leaves the navigation bar's room (`env(safe-area-inset-bottom)`) to the footer and has no bottom padding of its own. Before this, scrolled form content showed in a 48 px strip under Save and Cancel on Android (D-A1-026). The interaction audit cannot see this, because its desktop browser has no safe-area inset; `tests/overlayPolicy241A1.test.ts` guards the rule.

## Phone split lists

A split-pane list may scroll on its own only beside its detail pane. Shown alone on a phone, it belongs to the page scroll (`.dp-split-list-bounded`). 5.1.7 put the Notes list in a 66 dvh scroll box inside the scrolling page.

## Verification

- **Static guards:** `tests/overlayPolicy241A1.test.ts` fails when:
  - a sticky header outside the allowlist uses a literal top offset in CSS or an inline style;
  - the layer stylesheet's offsets stop using the measured value;
  - `<main>` regains top padding;
  - page decorations or All-in-One sections lose their isolation;
  - a per-module bottom padding returns;
  - a new z-index escalates past the shell.

  Two mutations were tried, and each guard failed with the offending selector:
  - removing the Phone toolbar override;
  - adding an inline `top: 56` sticky.
- **Measured insets:** the same file covers the three scroll situations and a scroll-model switch.
- **Interaction audit:** `npm run build:client && npm run audit:interaction` serves the production build in headless Chrome. It uses dense synthetic data (`scripts/interaction-audit-fixture.ts`, 184 records) and 13 configurations covering:
  - the Phone, Advanced, Simple, Game Menu and Computer modes;
  - widths from 360 to 1920 px, and landscape;
  - 200% text;
  - the bottom mini player on and off.

  In each configuration it scrolls all 61 routed views, plus the Game Menu hub, through six positions. By hit testing it checks for:
  - strips above pinned headers;
  - content painted over pinned headers;
  - pinned rows hidden under the shell;
  - the lowest content or control covered or unreachable at the end of the scroll;
  - excess blank space;
  - horizontal overflow;
  - a declared scroll model that disagrees with the measured one.

  Each configuration runs in its own browser context. CI runs it in the `interaction-audit` job of the native build workflow and uploads the report.

  A1-06 (OWNER-FIX-08) widened it. The [interaction coverage record](INTERACTION_COVERAGE.md) lists exactly what runs:
  - 26 configurations;
  - 314 records, with alarms so the Time Suite bar shows;
  - all 59 Settings Center module pages;
  - an interaction workflow in every view: create, editor, emulated keyboard, Back, save and Undo, search;
  - probes for a document that scrolls while the content scrolls, a wrapped switch and uncaught exceptions;
  - shell panels as scroll containers (Computer, Game Menu).

  CI runs it as three disjoint shards.
- **Negative control:** the same audit, fixture and probes were run against the 5.1.7 source (`3b1353c`) and against the candidate:

  | Build | Findings |
  | --- | --- |
  | 5.1.7 | 223 |
  | Candidate | 0 (795 view runs) |

  The 5.1.7 findings break down as follows:

  | Kind | Findings | Views |
  | --- | --- | --- |
  | `sticky-gap` | 123 | Today, All-in-One, Chores, Tasks, Goals and Habits in every Phone configuration |
  | `sticky-overpainted` | 48 | Decor and Ink over the Today and All-in-One toolbars |
  | `sticky-hidden` | 21 | Including Settings on the desktop layouts |
  | `excess-bottom-space` | 31 | — |

## Adding a sticky header or an overlay

- Use `top: var(--dp-sticky-top, 0px)`, or a `calc()` from it, and `z-index: var(--dp-layer-sticky)`.
- For a tall header, use the collapse pattern instead of pinning all of it.
- For a dialog, sheet or menu, use `<dialog>` or a popover, never a large z-index.
- For a bar that sticks to the bottom of a scroller, pad the bar for the navigation bar, not the scroller.
- Run `npm run audit:interaction` for the affected views before committing.
