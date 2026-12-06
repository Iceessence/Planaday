// Prompt 2.1 (PHONE-02) and 2.2: the per-module Phone Mode presentation, feature and verification matrix.
//
// Every navigable view is listed (the Record type makes the compiler reject a missing one). Phone Mode always grants
// the full Advanced capability; this matrix records how each screen is presented in it:
//
//   dedicated   a mobile-first presentation: the view's Phone layout pattern (below) plus the module's own Phone
//               pieces (sheets, primary action, disclosure, cards), verified at phone widths
//   partial     the named part is dedicated; the rest uses the existing responsive layout
//   responsive  the existing responsive layout, with every feature reachable
//
// Layout patterns (src/styles/phone.css, applied by ModuleStage in Phone Mode only):
//   list       records as full-width cards in one column; toolbars and chips scroll sideways; forms in sheets
//   dashboard  summary tiles two across, then stacked sections
//   editor     a readable full-width writing surface with its tools in a scrolling bar
//   reader     a readable single column for long text and conversations
//   tool       a professional tool on a full-screen canvas: panes stack, toolbars scroll, the tool itself pans
//   board      columns scroll sideways one board column at a time
//   calendar, clock, music, settings   the dedicated 2.1 layouts of those modules
//
// The count of views is whatever this inventory holds; 53 was an earlier tested count, not a limit.

import type { NavView } from './types';

export type PhonePresentation = 'dedicated' | 'partial' | 'responsive';

export type PhoneLayoutPattern =
  | 'list' | 'dashboard' | 'editor' | 'reader' | 'tool' | 'board' | 'calendar' | 'clock' | 'music' | 'settings';

export interface PhoneModuleEntry {
  presentation: PhonePresentation;
  layout: PhoneLayoutPattern;
  /** What is dedicated, in this module's own words. */
  scope: string;
  /** The sub-prompt that completes this view's Phone presentation. */
  completes: '2.1' | '2.2';
  /** The view shows its own Phone primary action (PhoneFab), so the shell's Quick Capture button steps aside. */
  primaryAction?: boolean;
}

const pending = (layout: PhoneLayoutPattern): PhoneModuleEntry =>
  ({ presentation: 'responsive', layout, scope: 'Existing responsive layout; dedicated mobile screens in 2.2', completes: '2.2' });

const done = (layout: PhoneLayoutPattern, scope: string, primaryAction = false): PhoneModuleEntry =>
  ({ presentation: 'dedicated', layout, scope, completes: '2.2', ...(primaryAction ? { primaryAction } : {}) });

export const PHONE_MODULE_MATRIX: Record<NavView, PhoneModuleEntry> = {
  music: { presentation: 'dedicated', layout: 'music', scope: 'Mini player, Now Playing with direct destinations, queue, library rows, downloads, action sheet', completes: '2.1' },
  alarms: { presentation: 'dedicated', layout: 'clock', scope: 'Alarm cards and the tap-to-edit sheet with a local draft and persistent Save/Cancel', completes: '2.1', primaryAction: true },
  clock: { presentation: 'dedicated', layout: 'clock', scope: 'Clock tabs: Alarms, Clock, Timers, Stopwatch, Focus', completes: '2.1' },
  timers: { presentation: 'dedicated', layout: 'clock', scope: 'Clock tabs', completes: '2.1' },
  stopwatch: { presentation: 'dedicated', layout: 'clock', scope: 'Clock tabs', completes: '2.1' },
  chores: done('list', 'New chore sheet with sticky Cancel/Add and draft protection, searchable creatable rooms (2.1), Room Health and Sort & filter under disclosures, chore settings, completion, rescheduling and history in sheets', true),
  calendar: done('calendar', 'Calendar shell (2.1), focused event sheet, event editor as a protected sheet with sticky Save/Cancel, discard confirmation on Cancel, swipe and Back, and Save held while a number is invalid', true),
  settings: done('settings', 'Nested Settings: section list, then one section at a time with Back; every section stacks to one column with no sideways scrolling; numeric preferences on shared integer fields and the planner name saved once when its field is left'),
  all_in_one: pending('dashboard'),
  quick_glance: done('dashboard', 'Quick actions three across, clock and widgets stacked; the timer form holds Save until its seconds are valid'),
  home: pending('dashboard'),
  today: done('dashboard', 'One page at a time (no open-book spread), Add to Today sheet with draft protection, notes, journal and widgets under a disclosure', true),
  digital_planner: pending('tool'),
  planner: pending('tool'),
  task_calendar: done('tool', 'Stacked rules, context chips in one scrolling row, quick-schedule form whose Schedule waits for a valid estimate'),
  tasks: done('list', 'New task sheet with draft protection, Sort & filter under a disclosure, task cards, completion review as a sheet with sticky Save/Cancel', true),
  history: done('list', 'Summary tiles two across; event reviews, chore punctuality and focus history stacked as one scrolling column; no numeric entry'),
  reports: done('dashboard', 'Period buttons and filters first; summary tiles two across; focus analysis stacked; the laboratory report and summary digest one tap away under disclosures'),
  events: pending('list'),
  notes: done('editor', 'Note list first, then the open note as its own screen; Back returns to the list'),
  thoughts: done('list', 'Capture box first, prompts and Sort & filter under disclosures, an open thought as its own screen with Back to the list'),
  diary: pending('editor'),
  learning: pending('list'),
  countdown: pending('list'),
  recipes: done('list', 'Recipe list and recipe card as separate screens with Back between them; Import or new recipe as the primary action, a blank recipe one tap inside; Sort & filter under a disclosure; servings, prep and cook times on shared integer fields; the editor and clipper keep unsaved text on Back; Back leaves Cooking Mode', true),
  pantry: done('list', 'Add item sheet as the primary action; zones in one scrolling row; Sort & filter under a disclosure; quantities and par levels on shared decimal fields that hold Save while invalid; the lot editor is a protected sheet', true),
  meals: done('list', 'Log meal sheet as the primary action from either tab; week controls in one scrolling row; days stacked with move and slot buttons in place of dragging; food insights and history filters under disclosures; the portion field refuses invalid amounts', true),
  shopping: done('list', 'Add item sheet as the primary action; stores in one scrolling row; Sort & filter under a disclosure; quantities on shared decimal fields; each price saved once when its field is left, never per keystroke; the item editor is a protected sheet', true),
  receipts: done('list', 'Scanner tabs and the five import stages in scrolling rows; review panes stacked; line quantities, sizes and totals on shared fields that hold Preview and Confirm while invalid; return quantities refused above what was bought'),
  goals: done('list', 'New goal sheet with draft protection, Sort & filter under a disclosure, goal cards with milestones, Edit goal as a protected sheet', true),
  habits: done('list', 'New habit sheet whose Add waits for valid numbers, Sort & filter and the routine builder under disclosures, Edit habit and routine as protected sheets', true),
  household: done('list', 'Add member sheet as the primary action; fairness cards stacked; load weight and formula multipliers on shared decimal fields (zero is now a valid multiplier)', true),
  people: done('list', 'Add person sheet as the primary action; relationship cards stacked; keep-in-touch days on a shared integer field; gift budgets on a shared money field', true),
  health: done('dashboard', 'Add medication sheet as the primary action; Sort & filter under a disclosure; supply, alert, refill, rest and step counts on shared integer fields that hold Save while invalid; the medication editor is a protected sheet', true),
  finance: done('dashboard', 'Log expense sheet as the primary action; bills, envelopes, expenses and wishlist stacked; Sort & filter under a disclosure; bill, envelope and expense editors as protected sheets; money fields refuse invalid amounts and more than two decimals', true),
  media: pending('list'),
  travel: done('list', 'Plan trip sheet as the primary action; trips and parties stacked with packing and RSVP entry in place; duration, travelers and guests on shared integer fields', true),
  home_assets: done('list', 'Storage, assets, vehicles and care cards stacked, each with its own short entry row; vehicle and service mileage on shared integer fields (empty service mileage keeps the current reading)'),
  lab: done('tool', 'Lab sections in one scrolling row; overview counts two across; every quantity, price, interval and shift field on shared numeric fields that refuse invalid drafts and hold their form'),
  calculator: pending('tool'),
  spreadsheets: pending('tool'),
  presentations: pending('tool'),
  projects: done('list', 'Project list first, then the open project as its own screen with Back; custom record types stack in one column'),
  game_dev: pending('tool'),
  book_writing: pending('editor'),
  kanban: pending('board'),
  whiteboard: pending('tool'),
  code_studio: pending('tool'),
  photo_studio: pending('tool'),
  scanner: pending('tool'),
  pdf_studio: pending('tool'),
  files: pending('list'),
  spaces: done('list', 'New space sheet with draft protection; space cards with buffered notes and checklists', true),
  custom_tab: done('list', 'Widgets stacked one per row with move, edit and remove buttons in place of dragging; Back returns to where the tab was opened; widget limits, timer lengths and counter targets on shared numeric fields that hold their Add button while invalid'),
  insights: done('dashboard', 'Range buttons first; summary tiles two across; activity heatmap fits the width; no numeric entry'),
  rituals: done('list', 'Guided ritual checklist first; context modes and the Home layout builder under disclosures'),
  automations: done('list', 'New rule sheet as the primary action; scope notes and starter templates under disclosures; rules and history stacked; threshold and delay on shared fields that hold Save while invalid', true),
  shared: done('list', 'Hub sections and item-type filters each in one scrolling row; shared items, sharing and invitations stacked'),
  smart_home: done('dashboard', 'Sections in one scrolling row; controls by domain stacked; connection URLs with the URL keyboard; the access token stays in the encrypted vault'),
  ai_assistant: done('reader', 'Provider settings and the assistant stacked as one readable column; endpoint and model names saved once when the field is left instead of per keystroke'),
  guide: pending('reader'),
  trash: pending('list'),
};

/** Kept for later batches that mark a view delivered. */
export const phoneEntry = done;

/** Prompt 2.2 (NAV-02): `#view/<id>` names a registered destination; anything else is not a view link. */
export function parseViewHash(hash: string): NavView | null {
  const match = /^#view\/([a-z_]+)$/.exec(hash.trim());
  if (!match) return null;
  const id = match[1] as NavView;
  return Object.prototype.hasOwnProperty.call(PHONE_MODULE_MATRIX, id) && id !== 'custom_tab' ? id : null;
}

/** Views that show their own Phone primary action; the shell hides its Quick Capture button on them in Phone Mode. */
export function hasPhonePrimaryAction(view: NavView): boolean {
  return PHONE_MODULE_MATRIX[view]?.primaryAction === true;
}
