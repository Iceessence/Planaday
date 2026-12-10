# Design integrity

**Version:** 1 (Prompt 2.4.1A5, release 5.1.13). It covers Checkpoints AD (module design contracts), AE (integration review of new interface elements), AF (design anti-patterns) and AH (protected visual integrity). It extends the [design system](DESIGN_SYSTEM.md), the [redesign acceptance record](REDESIGN_ACCEPTANCE.md) and the [feature architecture](FEATURE_ARCHITECTURE.md).

This is the foundation for the redesign batches. It is not a redesign itself: it does not redesign the 62 screens in their five layouts, and it does not start Minimalist or Custom. Those two stay planned for Prompts 2.5 and 2.6, and nothing in the code or the records presents them as delivered.

**What it protects.** Every developer must:

- design a screen from its recorded contract;
- place a new element only after inspecting the screens it joins;
- keep controls named, working, reachable, uncovered and on screen;
- change the look of a screen only with a recorded reason, never by replacing a reference to make a check pass.

**Sources of truth (code, not this page):**

| What | Where |
|---|---|
| Module design contracts (AD) | [`src/core/registry/moduleDesignContracts.ts`](../../src/core/registry/moduleDesignContracts.ts) |
| Contract resolution and honest presentation status | [`src/core/registry/moduleDesign.ts`](../../src/core/registry/moduleDesign.ts) |
| Design rules (AF, AH) | [`src/core/registry/designRules.ts`](../../src/core/registry/designRules.ts) |
| Feature classification and integration review (AE) | [`src/core/registry/featureRegistry.ts`](../../src/core/registry/featureRegistry.ts), [`scripts/features/integration-review.ts`](../../scripts/features/integration-review.ts) |
| Design audit (runtime and reference rules) | [`scripts/design-audit.mjs`](../../scripts/design-audit.mjs), [`scripts/lib/designProbe.mjs`](../../scripts/lib/designProbe.mjs) |
| Visual integrity gate | [`scripts/design/visual-gate.mjs`](../../scripts/design/visual-gate.mjs) |
| Design token lint | [`scripts/design/design-lint.mjs`](../../scripts/design/design-lint.mjs) |
| Capture merge | [`scripts/design/merge-capture.mjs`](../../scripts/design/merge-capture.mjs) |
| Visual policy, references, known discrepancies, change records | [`release/visual/`](../../release/visual/) |
| Token ledger and exceptions | [`release/design/`](../../release/design/) |
| Pinned renderer | `design.renderer` in [`release/release-config.json`](../../release/release-config.json) |

## 1. Module design contracts (Checkpoint AD)

Every routed view has one contract, `design.<view>`. A contract records:

- the view's purpose and users;
- its primary and secondary workflows;
- its hierarchy, navigation, density and composition;
- its primary action: a registered action, or `null` with a reason;
- where they apply, its specialized surfaces, states and platform notes.

A contract carries `version` and `history`. A change to its content must raise the version and add a history entry. The capability gate refuses four changes (`compareDesign` in [`capability-gate.mjs`](../../scripts/policy/capability-gate.mjs)):

- a changed digest with the same version;
- a lower version;
- a removed contract;
- a previously published history entry that was removed or rewritten.

A contract never carries a status. Each presentation's status comes from the [redesign ledger](UI_REDESIGN_LEDGER.md), through `redesignEntry`. The rule `presentation.status-honest` fails in two cases:

- a presentation claims more than the ledger;
- Minimalist or Custom is marked delivered.

## 2. Placing a new element (Checkpoint AE)

Every feature has a classification. There are 12: essential action, secondary action, record editing, persistent configuration, information display, optional analytics, navigation, widget, background operation, administrative, security and recovery, platform-specific.

A feature that is new or changed since the Verified baseline needs an `integrationReview` before it can pass `npm run features -- check`. The review records:

- **What was inspected:** the module, the presentations, each affected design contract, the workflows, controls, settings, navigation, responsive behavior, screenshots, customization, permissions and platform constraints.
- **Alternatives:** at least two distinct placements, exactly one chosen, each with its reason.
- **A plan for each of the five live presentations:**
  - where the element goes, and why;
  - whether it is visible by default, and whether it can be configured;
  - the alternatives considered;
  - its record context and interaction;
  - responsive behavior and navigation;
  - permissions;
  - the effect on existing controls and workflows;
  - documentation and verification.
- **Owner review:** whether the change is material and whether owner review is required, with the approval's reference.

Reviewers judge whether the chosen placement fits the existing workflows and design contract. The automated check refuses:

- persistent configuration placed visibly on a module screen without approved owner review;
- an essential action hidden in Settings or the background, or declared inapplicable where the feature is delivered;
- a material change without the owner's approval.

## 3. Design rules (Checkpoint AF)

Each rule has an enforcement level:

- **gate:** fails on any finding.
- **ratchet:** fails on a finding not in the known discrepancies ([`release/visual/discrepancies.json`](../../release/visual/discrepancies.json)) or above its recorded count. Every known discrepancy names the redesign batch that fixes it.
- **review:** is reported for review and never decides.

Density is reviewed, not scored. No aesthetic score exists. The capability gate refuses three changes to a rule:

- a lower enforcement level;
- a different method;
- a removed rule.

| Rule | Method | Enforcement | Protects |
|---|---|---|---|
| `control.unlabeled` | runtime | gate | Every control has an accessible name |
| `control.no-handler` | runtime | gate | No control without an action (confirmed with the browser's own listener list) |
| `control.not-focusable` | runtime | gate | Every control is reachable by keyboard |
| `control.overlap` | runtime | gate | Controls in the same layer do not overlap |
| `control.obscured` | runtime | gate | Controls are not covered within their layer |
| `layout.offscreen` | runtime | gate | No control is pushed off the screen sideways |
| `focus.visible` | runtime | gate | Keyboard focus is visible |
| `config.exposed` | runtime | gate | No persistent configuration on module screens by default |
| `control.touch-target` | runtime | ratchet | Targets meet the presentation's minimum (44 px coarse, 24 px fine) |
| `text.clipped` | runtime | ratchet | Truncated text keeps its full value |
| `text.contrast` | runtime | ratchet | Text meets WCAG AA contrast |
| `scroll.nested` | runtime | ratchet | No unnecessary nested scrolling |
| `action.duplicate` | runtime | ratchet | No duplicate actions without a purpose |
| `heading.structure` | runtime | ratchet | The screen has a heading structure |
| `disabled.unclear` | runtime | ratchet | Unavailable controls look unavailable |
| `state.empty-unexplained` | runtime | ratchet | Empty screens explain themselves |
| `primary-action.lost` | reference | gate | The contract's primary action stays visible |
| `structure.change` | reference | gate | No unexpected structural change |
| `visual.change` | reference | gate | No unexpected visual change |
| `density.increase` | reference | review | Density does not grow unreviewed |
| `tokens.raw-color` | static | ratchet | Colours come from theme tokens |
| `contract.complete` | registry | gate | Every routed view has a complete contract |
| `contract.versioned` | registry | gate | Contract changes are versioned |
| `presentation.status-honest` | registry | gate | Presentation claims are honest |
| `feature.integration-review` | registry | gate | New or changed features have an integration review |
| `visual.baseline-integrity` | registry | gate | Visual references cannot be replaced to hide a regression |

**Documented exceptions.** Each exception is narrow. Anything not listed below counts.

- **Specialized surfaces:** calendars, grids, canvases and the player name their surfaces in their contract. Grid cells there are exempt from the touch-target minimum.
- **Text-entry adornments:** a field's own clear and list buttons sit in padding that the field reserves. Overlap is measured against the field's text area.
- **List buttons:** a combobox's list button may leave the tab order when its focusable combobox opens the same list from the keyboard (the WAI-ARIA combobox pattern).
- **Roving focus:** members of a toolbar, tab list, list box, menu, grid, radio group or tree may use `tabindex="-1"`.
- **Edge slivers:** a control showing less than 4 px at a scroll container's edge is scrolled out, not covered.
- **Fixed bars:** content that scrolls under fixed or sticky bars, the mini player, notifications and the on-screen keyboard is judged by the protected [interaction audit](INTERACTION_COVERAGE.md) (bottom clearance, obstruction, keyboard workflow and the notification stage). This audit does not duplicate or replace those checks.
- **Raw colours:** only [`src/styles/tokens.css`](../../src/styles/tokens.css) may define them ([`release/design/exceptions.json`](../../release/design/exceptions.json)). Every other file is held at its 5.1.13 count by [`release/design/token-ledger.json`](../../release/design/token-ledger.json). The ledger may only shrink.

## 4. Protected visual integrity (Checkpoint AH)

### 4.1 Configurations and states

[`release/visual/policy.json`](../../release/visual/policy.json) lists 18 configurations. Together they cover:

- narrow, standard and landscape phones;
- Simple, Advanced, Game Menu and Computer;
- a tablet, a Windows half-screen, an Android split screen, a 1440 px desktop and a 2560 px ultrawide;
- text at 150 % and 200 %;
- light and dark;
- empty data;
- long, translated-looking record text.

Each configuration renders every routed view on a fixed clock (16 December 2026, 14:00 UTC) with the deterministic audit fixture.

The dedicated design fixture process assigns stable sample record IDs at creation. The normal sample data and the interaction audit use their existing identity generation. The first capture and the fixture correction are recorded separately in [the 5.1.13 change record](../../release/visual/changes/5.1.13.json).

- **Excluded views:** `custom_tab` is the container for the person's own custom tabs. The app refuses a deep link to it without a tab, and the interaction audit excludes it for the same reason. The policy records the exclusion and its reason, and the gate refuses any new exclusion.
- **Long-text fixture:** it lengthens the person's own record text: accented, about twice as long, with a long unbroken word. It tests how screens hold long and translated-looking content. It does not test the translation of Planaday's own labels, and **Planaday does not claim localization is complete**.

### 4.2 The pinned renderer

References are captured and compared only in CI, in the renderer image that `design.renderer.image` pins by its sha256 digest. That pins the browser and the fonts. Preflight refuses an image without a digest.

- **In CI,** another platform or browser version fails as `environment`.
- **Locally,** a run only reports the mismatch. A local run never produces references.

### 4.3 What a reference holds

A reference does not rely on screenshot similarity alone. For each configuration and view it holds:

- **structure:** the controls (role, accessible name, region), the headings and the landmarks;
- **perceptual fingerprint:** a 32-column grey block grid of the screen;
- **metrics:** above-the-fold controls, and whether the primary action is visible.

Comparison uses the policy's tolerances:

- **structure:** no missing and no added controls;
- **fingerprint:** block threshold 24, mean difference 1.5, changed share 2 %;
- **density:** above-the-fold growth of 25 % or less, reported for review.

### 4.4 The two halves of protection

1. **The runtime half:** the design audit requires each screen to match the committed reference. Any of these findings fails the build: `structure.change`, `visual.change`, `primary-action.lost`.
2. **The static half:** the visual gate requires the committed references to match the Verified release's. The policy gate runs the Verified release's copy of the gate, not the candidate's. The visual gate refuses:
   - a reference that changed without a change record of the candidate's version naming its configuration and view;
   - a tolerance that was loosened, a configuration that was dropped, or a view that was newly excluded;
   - an earlier change record that was removed or altered;
   - erased references;
   - a new `initial-baseline` once references exist. The unchanged published bootstrap record remains evidence for 5.1.13 and cannot authorize a later difference;
   - a known discrepancy that grew without a `known-discrepancy` record naming its rules and batch, or a known discrepancy without a batch.

So a changed screen needs new references, and new references need a recorded reason. A regression cannot pass silently, and no run regenerates references by itself.

### 4.5 Change records

A change record is `release/visual/changes/<version>.json`. Each record has an `id`, a `classification`, the `configs` and `views` it covers, a `reason` and `evidence`. The classifications are:

| Classification | Use | May name `*` |
|---|---|---|
| `initial-baseline` | The first references (5.1.13 only) | yes |
| `intended-redesign` | A redesign batch changed the screen as its storyboard describes | no |
| `defect-fix` | A defect was fixed | no |
| `new-feature` | A registered, reviewed feature was added | no |
| `environment` | The pinned renderer changed (name `from` and `to`) | yes |
| `fixture` | The audit fixture changed | yes |
| `known-discrepancy` | A ratchet finding grows, with its rules and batch | no |

**Material changes need the owner.** An `intended-redesign` or `new-feature` record must state `material: true` or `false`. A change is material when it departs from the view's storyboard, its design contract or its primary workflow.

- A material record needs `ownerApproval`: `by`, `date`, and the GitHub comment that gives the approval.
- The approver cannot be in `implementedBy`.
- Before publication and promotion, the policy gate reads the comment from GitHub. It accepts the approval only if a trusted approver (`release/policy/required-checks.json`) wrote it and it names the record.

**What can never substitute for the owner's approval:** self-approval by the implementing agent, an AI aesthetic score, a passing screenshot comparison, or silence.

### 4.6 Updating references (the only way)

1. **Change the app** and run the design audit locally (`npm run build:client`, then `npm run audit:design`). Local comparisons are informational.
2. **Push.** The `design-audit` job runs in three shards in the pinned renderer. It uploads `Planaday-Design-Audit-<shard>` with the report and a capture.
3. **Download** the three captures from the run (`gh run download <run> -p "Planaday-Design-Audit-*" -D <dir>`). Merge them:

   ```
   npm run design:merge -- --from <dir>/Planaday-Design-Audit-1 --from <dir>/Planaday-Design-Audit-2 --from <dir>/Planaday-Design-Audit-3 --run <run id>
   ```

   The merge requires one commit and one renderer across the shards. It keeps an unchanged reference byte-identical, and each known discrepancy keeps its batch.
4. **Review the diff.** Write the change record and run `npm run design:gate -- --worktree`.
5. **Commit and push.** CI must pass with the comparisons enforced.

### 4.7 Negative controls

Shard 1 of the design audit first injects one controlled fault per runtime and reference rule into a real screen. The faults include:

- an unnamed and a dead control;
- an unfocusable one;
- overlapping, covered and off-screen controls;
- a hidden focus ring and exposed configuration;
- a small target, clipped text and low contrast;
- nested scrolling, duplicate actions, missing headings and an unclear disabled state;
- an unexplained empty state;
- a hidden primary action, a structural change, a visual change and a density increase.

The run fails unless every one is detected. The unit tests cover the rest:

- [`tests/visualGate241A5.test.ts`](../../tests/visualGate241A5.test.ts):
  - an unauthorized reference replacement;
  - loosened tolerances;
  - erased or altered evidence;
  - ledger growth;
  - initial-baseline misuse;
  - a new exclusion;
  - material changes without approval or with self-approval.
- [`tests/designLint241A5.test.ts`](../../tests/designLint241A5.test.ts): an invalid token (a new raw colour).
- [`tests/designContracts241A5.test.ts`](../../tests/designContracts241A5.test.ts) and [`tests/integrationReview241A5.test.ts`](../../tests/integrationReview241A5.test.ts): an invalid placement or contract.
- [`tests/designProbe241A5.test.ts`](../../tests/designProbe241A5.test.ts): the comparison and judging logic.

## 5. How visual improvement stays possible

The rules stop accidental and unexplained change, not improvement.

- **A redesign batch:**
  1. changes a screen;
  2. captures it in CI;
  3. records an `intended-redesign` change record that names the screens, gives its reason, says whether it is material and, if so, carries the owner's approval;
  4. merges the new references.
- **Fixing a known discrepancy** shrinks the ledger. Shrinking needs no record.
- **Raw colours** move into tokens; `node scripts/design/design-lint.mjs --record` lowers the ledger.
- **Tolerances** can be tightened at any time.
- **Contracts** can be revised with a new version and a history entry.

## 6. Limits

- **Coarse fingerprints:** the 32-column fingerprint cannot see a one-pixel change inside a block. The structure comparison and the runtime rules cover controls, names, headings and landmarks.
- **Contrast:** contrast over images and gradients is reported as unknown, not measured.
- **Text scaling:** large text is emulated in the browser; Android's system font scale is checked on a device.
- **Coverage:** the references cover the routed views in the 18 configurations. Dialogs, sheets and Settings pages are covered by the interaction audit's workflows, not by references.
- **Known discrepancies:** they are recorded, not fixed, here. Each one is fixed in its redesign batch.
