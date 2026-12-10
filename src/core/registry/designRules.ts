// Prompt 2.4.1A5 (Checkpoints AF and AH): the design-integrity rules, as data.
//
// Every rule says what it protects, how it is detected and how a failure is treated. The design audit
// (scripts/design-audit.mjs with scripts/lib/designProbe.mjs), the design token lint (scripts/design/design-lint.mjs),
// the visual gate (scripts/design/visual-gate.mjs) and the tests read their rule IDs from here, and every rule names the
// negative control that proves it still detects a real fault. The capability manifest records the rule IDs and their
// enforcement, so removing a rule or relaxing `gate` to `ratchet` or `review` fails the capability gate.
//
// Enforcement:
//   gate     any finding fails the audit (and so CI, acceptance and promotion);
//   ratchet  findings that the trusted ledger (release/visual/discrepancies.json of the Verified release) already
//            lists are known discrepancies, assigned to a redesign batch; any new one fails, and the ledger may only
//            shrink unless a reviewed change record (release/visual/changes/) names the entry;
//   review   recorded and shown for review; it never passes or fails a release on its own, and it never counts as
//            evidence that a design is good.
//
// These checks find measurable faults. They do not judge whether a design is good: owner review of the rendered result
// stays required for material design changes (DESIGN_INTEGRITY.md §7), and no score replaces it.

export type DesignRuleMethod = 'runtime' | 'static' | 'registry' | 'reference';
export type DesignEnforcement = 'gate' | 'ratchet' | 'review';

export interface DesignRule {
  id: string;
  title: string;
  /** What a person would suffer if this regressed. */
  protects: string;
  method: DesignRuleMethod;
  enforcement: DesignEnforcement;
  /** How the check decides, in a sentence a reviewer can verify against the code. */
  detection: string;
  /** What may legitimately differ, and how that is declared. */
  exceptions?: string;
  /** The negative control that proves the rule still fires: `audit:<id>` (the design audit's negative stage) or a test file. */
  negativeControl: string;
}

export const DESIGN_RULES: readonly DesignRule[] = [
  // Runtime checks in a real browser (scripts/lib/designProbe.mjs)
  { id: 'control.unlabeled', title: 'Every control has an accessible name', protects: 'Screen-reader and voice users can tell what a control does.', method: 'runtime', enforcement: 'gate',
    detection: 'A visible button, link, input, select, textarea or role=button/menuitem/tab/switch/checkbox/radio element whose computed accessible name (aria-labelledby, aria-label, label, alt, title or text) is empty.',
    negativeControl: 'audit:control.unlabeled' },
  { id: 'control.no-handler', title: 'No control without an action', protects: 'Nothing looks clickable and does nothing (placeholders, disconnected buttons).', method: 'runtime', enforcement: 'gate',
    detection: 'A visible, enabled button or role=button/menuitem/tab element with no React or DOM click, pointer or key handler on itself or an ancestor up to its row or card, that is not a submit button in a form, not a label for an input and not a native disclosure (summary).',
    negativeControl: 'audit:control.no-handler' },
  { id: 'control.not-focusable', title: 'Every control is reachable by keyboard', protects: 'Keyboard, switch and controller users can reach every action.', method: 'runtime', enforcement: 'gate',
    detection: 'A visible, enabled interactive element (role=button and similar on a non-native element, or a native control) that cannot take focus: no tabindex on a non-native element, or tabindex="-1" outside a roving-focus group (role=toolbar, tablist, listbox, menu, grid, radiogroup).',
    negativeControl: 'audit:control.not-focusable' },
  { id: 'control.touch-target', title: 'Targets meet the presentation’s minimum', protects: 'Controls can be hit reliably with a finger or a pointer.', method: 'runtime', enforcement: 'ratchet',
    detection: 'A visible control whose hit box (its own box, grown by a label that wraps it) is smaller than 44 × 44 px on a coarse pointer or 24 × 24 px on a fine pointer (WCAG 2.2 target size), ignoring inline links in running text.',
    exceptions: 'Dense grids in specialised surfaces (spreadsheet cells, calendar day cells) are listed in the trusted ledger with their batch.',
    negativeControl: 'audit:control.touch-target' },
  { id: 'control.overlap', title: 'Controls do not overlap', protects: 'One control is never hidden under another, and a tap reaches what it seems to.', method: 'runtime', enforcement: 'gate',
    detection: 'Two visible controls, neither inside the other, whose boxes overlap by more than 25 % of the smaller box.',
    negativeControl: 'audit:control.overlap' },
  { id: 'control.obscured', title: 'Controls are not covered', protects: 'An action in view can actually be pressed (no floating button, bar, toast or panel over it).', method: 'runtime', enforcement: 'gate',
    detection: 'A visible control inside the viewport whose centre point hits an element outside the control (document.elementFromPoint), other than a known transparent wrapper.',
    negativeControl: 'audit:control.obscured' },
  { id: 'layout.offscreen', title: 'No control is pushed off the screen sideways', protects: 'Every action stays reachable at every width.', method: 'runtime', enforcement: 'gate',
    detection: 'A visible control whose box lies wholly outside the viewport horizontally while no ancestor scrolls horizontally.',
    negativeControl: 'audit:layout.offscreen' },
  { id: 'text.clipped', title: 'Truncated text keeps its full value', protects: 'Names and values that are cut short can still be read in full.', method: 'runtime', enforcement: 'ratchet',
    detection: 'A text element cut short (ellipsis, clip or line clamp with scrollWidth or scrollHeight larger than its box) whose full text is in neither a title, an aria-label nor an aria-describedby target.',
    negativeControl: 'audit:text.clipped' },
  { id: 'text.contrast', title: 'Text meets WCAG AA contrast', protects: 'Text is legible in light and dark appearance.', method: 'runtime', enforcement: 'ratchet',
    detection: 'Visible text whose colour against its effective opaque background (composited from its ancestors) is below 4.5:1, or 3:1 for large text (24 px, or 18.66 px bold), outside a declared specialised surface.',
    exceptions: 'Specialised surfaces declared in a module design contract (charts, artwork, canvas, code, media, documents, time faces) for their content only; disabled controls (WCAG exempts them).',
    negativeControl: 'audit:text.contrast' },
  { id: 'focus.visible', title: 'Focus is visible', protects: 'Keyboard and controller users always see where they are.', method: 'runtime', enforcement: 'gate',
    detection: 'For a sample of controls, focusing with the keyboard changes neither the outline, the box shadow, the border nor the background of the control or its focus-within wrapper.',
    negativeControl: 'audit:focus.visible' },
  { id: 'config.exposed', title: 'No persistent configuration on module screens by default', protects: 'Ordinary screens stay about their work; configuration stays in the Settings Center unless the person places it.', method: 'runtime', enforcement: 'gate',
    detection: 'A visible element carrying data-setting-id inside a module screen (not the Settings Center) while the person has placed no settings on that screen (the audit fixture places none).',
    exceptions: 'Settings the person placed on the screen through settings placement; record-specific fields in an editor are not configuration.',
    negativeControl: 'audit:config.exposed' },
  { id: 'scroll.nested', title: 'No unnecessary nested scrolling', protects: 'One scroll surface per direction; content is not trapped in small scroll boxes.', method: 'runtime', enforcement: 'ratchet',
    detection: 'A vertically scrollable element (overflow-y auto or scroll with content taller than its box) inside the main content scroll container, other than a declared code, chat, log, grid or canvas surface.',
    negativeControl: 'audit:scroll.nested' },
  { id: 'action.duplicate', title: 'No duplicate actions without a purpose', protects: 'Screens are not cluttered with the same action twice.', method: 'runtime', enforcement: 'ratchet',
    detection: 'Two or more visible controls with the same accessible name in the module screen, outside repeated rows, cards or list items, and outside different landmarks (a toolbar and a dialog may both offer Close).',
    negativeControl: 'audit:action.duplicate' },
  { id: 'heading.structure', title: 'The screen has a heading structure', protects: 'Screen-reader users can navigate by headings.', method: 'runtime', enforcement: 'ratchet',
    detection: 'The module screen has no heading at all, or its headings skip a level going down (an h2 followed by an h4).',
    negativeControl: 'audit:heading.structure' },
  { id: 'disabled.unclear', title: 'Unavailable controls look unavailable', protects: 'A button that cannot act does not look as if it can.', method: 'runtime', enforcement: 'ratchet',
    detection: 'A visible disabled or aria-disabled control whose effective opacity is above 0.75, whose cursor is not not-allowed and whose text colour equals that of an enabled control of the same class.',
    negativeControl: 'audit:disabled.unclear' },
  { id: 'state.empty-unexplained', title: 'Empty screens explain themselves', protects: 'A module with no records says what it is and how to start.', method: 'runtime', enforcement: 'ratchet',
    detection: 'With no records, the module screen shows fewer than 20 characters of text outside the shell, or no element with role=status, an empty-state class or a visible create control.',
    negativeControl: 'audit:state.empty-unexplained' },
  // Comparisons with the trusted visual references (release/visual)
  { id: 'primary-action.lost', title: 'The primary action stays where it was', protects: 'Essential operational controls stay reachable in their workflow.', method: 'reference', enforcement: 'gate',
    detection: 'The trusted reference saw the contract’s primary action as a visible control in this view and configuration, and the candidate does not.',
    negativeControl: 'audit:primary-action.lost' },
  { id: 'structure.change', title: 'Unexpected structural change', protects: 'Controls, headings and landmarks do not disappear, appear or move between regions silently.', method: 'reference', enforcement: 'gate',
    detection: 'The candidate’s set of visible controls (role and name), headings or landmarks for a view differs from the trusted reference beyond the documented tolerance, and no change record names that view, configuration and state.',
    negativeControl: 'audit:structure.change' },
  { id: 'visual.change', title: 'Unexpected visual change', protects: 'Screens do not change appearance unnoticed (colour, spacing, hierarchy, missing regions).', method: 'reference', enforcement: 'gate',
    detection: 'The candidate’s perceptual fingerprint (a grey-level block grid of the screenshot) differs from the trusted reference by more than the documented tolerance, and no change record names it.',
    exceptions: 'A different browser major version or rendering environment than the reference’s turns this into review, never a pass, and is reported.',
    negativeControl: 'audit:visual.change' },
  { id: 'density.increase', title: 'Density does not grow unreviewed', protects: 'Screens are not crowded with more controls above the fold without a reason.', method: 'reference', enforcement: 'review',
    detection: 'The number of visible controls above the fold grew by more than the documented tolerance against the trusted reference.',
    negativeControl: 'audit:density.increase' },
  // Static checks (scripts/design/design-lint.mjs)
  { id: 'tokens.raw-color', title: 'Colours come from theme tokens', protects: 'Light and dark appearance and the contrast guard stay consistent.', method: 'static', enforcement: 'ratchet',
    detection: 'A hex, rgb(), rgba(), hsl() or hsla() colour literal in a CSS file or a TSX inline style outside the token files, counted per file; a file may never exceed its count in the trusted ledger, and a new file starts at zero.',
    exceptions: 'Files listed in release/design/exceptions.json with the specialised surface they draw and the reason.',
    negativeControl: 'tests/designLint241A5.test.ts' },
  // Registry rules (tests and the features check)
  { id: 'contract.complete', title: 'Every routed view has a complete design contract', protects: 'No module is changed without an agreed design to check against.', method: 'registry', enforcement: 'gate',
    detection: 'Each routed view has exactly one contract, and its resolved contract fills every Checkpoint AD §33.1 field in all seven presentations.',
    negativeControl: 'tests/designContracts241A5.test.ts' },
  { id: 'contract.versioned', title: 'Contract changes are versioned', protects: 'A design change is visible and dated, never silent.', method: 'registry', enforcement: 'gate',
    detection: 'The capability gate compares each contract’s content digest and version with the trusted baseline: a changed digest needs a higher version and a history entry; a removed contract fails.',
    negativeControl: 'tests/designContracts241A5.test.ts' },
  { id: 'presentation.status-honest', title: 'Presentation claims are honest', protects: 'Minimalist and Custom are never shown as delivered, and nothing is called redesigned without evidence.', method: 'registry', enforcement: 'gate',
    detection: 'Minimalist and Custom resolve to planned for every view; a presentation is redesigned only when the redesign ledger records a complete status with evidence; contracts claim no status of their own.',
    negativeControl: 'tests/designContracts241A5.test.ts' },
  { id: 'feature.integration-review', title: 'New or changed features have an integration review', protects: 'Features are placed by design, not by finding empty space.', method: 'registry', enforcement: 'gate',
    detection: 'A feature introduced or changed after the trusted baseline needs a classification and an integration review: what was inspected, at least two alternatives with the choice and its reason, a plan for every live presentation, and the owner review it needs; an owner review that is required but not approved fails.',
    negativeControl: 'tests/integrationReview241A5.test.ts' },
  { id: 'visual.baseline-integrity', title: 'Visual references cannot be replaced to hide a regression', protects: 'Evidence of a degraded screen cannot be erased by refreshing the references.', method: 'registry', enforcement: 'gate',
    detection: 'Against the Verified release: every trusted reference file is still present unchanged, tolerances are not loosened, the discrepancy ledger does not grow, and each changed or new reference is named by a change record with a permitted classification, the candidate, the reason and the evidence.',
    negativeControl: 'tests/visualGate241A5.test.ts' },
];

export function designRule(id: string): DesignRule | undefined {
  return DESIGN_RULES.find(rule => rule.id === id);
}
