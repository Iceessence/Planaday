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
//
// Prompt 2.2 completed the rollout: every view is dedicated. tests/phoneModeModules22.test.tsx keeps it that way;
// a new view must arrive with its Phone presentation.
//
// Prompt 2.4 (UX-24-G1): "dedicated" above means the view fits a phone with the shared Phone pieces; most views still
// show their desktop screen in one column. A view whose Phone screen was designed for the phone from the start (its
// own lists, one-tap actions, focused detail sheets, secondary tools in a menu) carries `redesign`, describing that
// screen. docs/development-program/UI_REDESIGN_LEDGER.md records the status of every view.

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
  /** Prompt 2.4: the purpose-designed Phone screen, in its own words; absent while the view is the fitted desktop screen. */
  redesign?: string;
  /** Prompt 2.4: a short headline for the redesigned screen, when the module's usual summary would not fit a phone. */
  redesignHeadline?: string;
}

/** Prompt 2.4: marks a view whose Phone screen is purpose-designed. */
const redesigned = (entry: PhoneModuleEntry, screen: string, headline?: string): PhoneModuleEntry =>
  ({ ...entry, redesign: screen, ...(headline ? { redesignHeadline: headline } : {}) });


const done = (layout: PhoneLayoutPattern, scope: string, primaryAction = false): PhoneModuleEntry =>
  ({ presentation: 'dedicated', layout, scope, completes: '2.2', ...(primaryAction ? { primaryAction } : {}) });

export const PHONE_MODULE_MATRIX: Record<NavView, PhoneModuleEntry> = {
  music: { presentation: 'dedicated', layout: 'music', scope: 'Mini player, Now Playing with direct destinations, queue, library rows, downloads, action sheet', completes: '2.1' },
  alarms: { presentation: 'dedicated', layout: 'clock', scope: 'Alarm cards and the tap-to-edit sheet with a local draft and persistent Save/Cancel', completes: '2.1', primaryAction: true },
  clock: { presentation: 'dedicated', layout: 'clock', scope: 'Clock tabs: Alarms, Clock, Timers, Stopwatch, Focus', completes: '2.1' },
  timers: { presentation: 'dedicated', layout: 'clock', scope: 'Clock tabs', completes: '2.1' },
  stopwatch: { presentation: 'dedicated', layout: 'clock', scope: 'Clock tabs', completes: '2.1' },
  chores: redesigned(done('list', 'New chore sheet with sticky Cancel/Add and draft protection, searchable creatable rooms (2.1), Room Health and Sort & filter under disclosures, chore settings, completion, rescheduling and history in sheets', true),
    'Due (overdue, then today), Upcoming by day, Rooms and All as lists; a Done button on every chore; room health as room shortcuts, and each room with its chores and Rename; the chore’s full card (another date, reschedule, history, checklist) in a focused sheet; replay, export, Sort & filter and settings in the menu',
    'What is due now and what is coming, with a Done button on every chore and the rooms that need attention'),
  calendar: done('calendar', 'Calendar shell (2.1), focused event sheet, event editor as a protected sheet with sticky Save/Cancel, discard confirmation on Cancel, swipe and Back, and Save held while a number is invalid', true),
  settings: done('settings', 'Nested Settings: section list, then one section at a time with Back; every section stacks to one column with no sideways scrolling; numeric preferences on shared integer fields and the planner name saved once when its field is left'),
  all_in_one: done('dashboard', 'Planning surfaces stacked one per row with Add to Today as the primary action; no sideways scrolling', true),
  quick_glance: done('dashboard', 'Quick actions three across, clock and widgets stacked; the timer form holds Save until its seconds are valid'),
  home: done('dashboard', 'Dashboard cards stacked one per row; quick actions in one scrolling row; no sideways scrolling'),
  today: redesigned(done('dashboard', 'One page at a time (no open-book spread), Add to Today sheet with draft protection, notes, journal and widgets under a disclosure', true),
    'A day switcher, then Plan, Notes and At a glance tabs; Plan lists what is still to come with times, earlier events to review, free time, priorities, the day’s tasks with quick add and the chores due with Done; each event and task opens a focused sheet; date, Calendar, week, month and year spreads, rollover, calm mode and settings in the menu',
    'A day plan for the phone: what is still to come, priorities, tasks and chores, with Notes and At a glance tabs'),
  digital_planner: done('tool', 'Planner book, page tabs and page editor stacked to the screen width; ring count on a shared integer field saved once when it is left'),
  planner: done('tool', 'Paper planner spreads fit the screen width with no sideways scrolling'),
  task_calendar: done('tool', 'Stacked rules, context chips in one scrolling row, quick-schedule form whose Schedule waits for a valid estimate'),
  tasks: redesigned(done('list', 'New task sheet with draft protection, Sort & filter under a disclosure, task cards, completion review as a sheet with sticky Save/Cancel', true),
    'Today (overdue, earlier, today), Upcoming by day, Inbox, Projects, All and Done as lists; a check on every task; quick add to the list in view; the task’s full controls in a focused sheet; board columns one at a time, Task Calendar, carry-forward, Sort & filter and settings in the menu',
    'Today, Upcoming, Inbox and Projects as lists, a check on every task and quick add to the list in view'),
  history: done('list', 'Summary tiles two across; event reviews, chore punctuality and focus history stacked as one scrolling column; no numeric entry'),
  reports: done('dashboard', 'Period buttons and filters first; summary tiles two across; focus analysis stacked; the laboratory report and summary digest one tap away under disclosures'),
  events: done('list', 'Add occasion form above the list with month, day and birth year on shared fields that hold Add while invalid; categories in one scrolling row; occasion and countdown editors are protected sheets'),
  notes: done('editor', 'Note list first, then the open note as its own screen; Back returns to the list'),
  thoughts: done('list', 'Capture box first, prompts and Sort & filter under disclosures, an open thought as its own screen with Back to the list'),
  diary: done('editor', 'Entry editor in one column; sleep, exercise, water and numeric custom trackers saved once when a field is left, and an empty field clears the value; mood history squares are labelled for screen readers'),
  learning: done('list', 'Review deck and media shelf stacked; daily card limit on a shared integer field; shelf status filters in one scrolling row'),
  countdown: done('list', 'Countdowns tab of Life Events; the countdown editor is a protected sheet'),
  recipes: done('list', 'Recipe list and recipe card as separate screens with Back between them; Import or new recipe as the primary action, a blank recipe one tap inside; Sort & filter under a disclosure; servings, prep and cook times on shared integer fields; the editor and clipper keep unsaved text on Back; Back leaves Cooking Mode', true),
  pantry: done('list', 'Add item sheet as the primary action; zones in one scrolling row; Sort & filter under a disclosure; quantities and par levels on shared decimal fields that hold Save while invalid; the lot editor is a protected sheet', true),
  meals: done('list', 'Log meal sheet as the primary action from either tab; week controls in one scrolling row; days stacked with move and slot buttons in place of dragging; food insights and history filters under disclosures; the portion field refuses invalid amounts', true),
  shopping: redesigned(done('list', 'Add item sheet as the primary action; stores in one scrolling row; Sort & filter under a disclosure; quantities on shared decimal fields; each price saved once when its field is left, never per keystroke; the item editor is a protected sheet', true),
    'Store shortcuts with what is left to buy at each, a quick add that files each item in its aisle, the items still needed by aisle with a one-tap check into the cart, and the cart at the bottom with Finish shopping into the pantry; each item opens a focused sheet with its quantity stepper, price, expiry, Edit and Remove; receipts, par drops, the Finance link and Sort & filter in the menu',
    'A store list by aisle, one tap into the cart, then Finish shopping'),
  receipts: done('list', 'Scanner tabs and the five import stages in scrolling rows; review panes stacked; line quantities, sizes and totals on shared fields that hold Preview and Confirm while invalid; return quantities refused above what was bought'),
  goals: redesigned(done('list', 'New goal sheet with draft protection, Sort & filter under a disclosure, goal cards with milestones, Edit goal as a protected sheet', true),
    'Goals in progress, then reached goals, each with its percentage, a progress bar, time left to the target and the next milestone; the goal opens a focused sheet with its milestones to tick, add, time-block and delete, its links, Edit and Trash; search, sort and settings in the toolbar and menu',
    'Progress toward each target, with milestones in a focused goal'),
  habits: redesigned(done('list', 'New habit sheet whose Add waits for valid numbers, Sort & filter and the routine builder under disclosures, Edit habit and routine as protected sheets', true),
    'Today, Week and Routines tabs; Today lists the check-ins still to do, done and not scheduled, each with a one-tap check, +1 for counted habits, its streak and last 28 days; Week shows seven days to tap per habit, with rest and travel days; Routines run their steps in order; each habit and routine opens a focused sheet',
    'Daily check-ins with streaks, a week of days to tap, and routines to run'),
  household: done('list', 'Add member sheet as the primary action; fairness cards stacked; load weight and formula multipliers on shared decimal fields (zero is now a valid multiplier)', true),
  people: done('list', 'Add person sheet as the primary action; relationship cards stacked; keep-in-touch days on a shared integer field; gift budgets on a shared money field', true),
  health: done('dashboard', 'Add medication sheet as the primary action; Sort & filter under a disclosure; supply, alert, refill, rest and step counts on shared integer fields that hold Save while invalid; the medication editor is a protected sheet', true),
  finance: done('dashboard', 'Log expense sheet as the primary action; bills, envelopes, expenses and wishlist stacked; Sort & filter under a disclosure; bill, envelope and expense editors as protected sheets; money fields refuse invalid amounts and more than two decimals', true),
  media: done('list', 'Media shelf one item per row with status filters in one scrolling row'),
  travel: done('list', 'Plan trip sheet as the primary action; trips and parties stacked with packing and RSVP entry in place; duration, travelers and guests on shared integer fields', true),
  home_assets: done('list', 'Storage, assets, vehicles and care cards stacked, each with its own short entry row; vehicle and service mileage on shared integer fields (empty service mileage keeps the current reading)'),
  lab: done('tool', 'Lab sections in one scrolling row; overview counts two across; every quantity, price, interval and shift field on shared numeric fields that refuse invalid drafts and hold their form'),
  calculator: done('tool', 'Modes in one scrolling row; every calculator input on shared fields that update results as each valid number is typed and refuse anything that is not a number'),
  spreadsheets: done('tool', 'Workbook picker, live data pulls and the sheet stacked; the grid scrolls inside its own frame with no page-level sideways scrolling'),
  presentations: done('tool', 'Slide list, element tools, canvas, speaker notes and inspector stacked; deck title, slide title and element text saved when typing pauses or the field is left; element size, font and rotation on shared integer fields'),
  projects: done('list', 'Project list first, then the open project as its own screen with Back; custom record types stack in one column'),
  game_dev: done('tool', 'Design sections in one scrolling row; entity stats and balancing values on shared numeric fields, balancing saved once when a field is left'),
  book_writing: done('editor', 'Book sections in one scrolling row with panes stacked; book title, series, chapter title and word goal saved once instead of per keystroke'),
  kanban: done('board', 'Columns scroll sideways inside the board, with List and Table views as alternatives; card titles saved when typing pauses or the field is left'),
  whiteboard: done('tool', 'Tools in one scrolling toolbar above the canvas; node size on shared integer fields saved once when left'),
  code_studio: done('tool', 'Project picker, editor and test output stacked; editor font size on a shared integer field'),
  photo_studio: done('tool', 'Library and non-destructive editor stacked; photo titles saved when typing pauses or the field is left'),
  scanner: done('tool', 'Capture and review stacked to the screen width'),
  pdf_studio: done('tool', 'Reader and tools stacked to the screen width'),
  files: done('list', 'Document categories in one scrolling row; files one per row'),
  spaces: done('list', 'New space sheet with draft protection; space cards with buffered notes and checklists', true),
  custom_tab: done('list', 'Widgets stacked one per row with move, edit and remove buttons in place of dragging; Back returns to where the tab was opened; widget limits, timer lengths and counter targets on shared numeric fields that hold their Add button while invalid'),
  insights: done('dashboard', 'Range buttons first; summary tiles two across; activity heatmap fits the width; no numeric entry'),
  rituals: done('list', 'Guided ritual checklist first; context modes and the Home layout builder under disclosures'),
  automations: done('list', 'New rule sheet as the primary action; scope notes and starter templates under disclosures; rules and history stacked; threshold and delay on shared fields that hold Save while invalid', true),
  shared: done('list', 'Hub sections and item-type filters each in one scrolling row; shared items, sharing and invitations stacked'),
  smart_home: done('dashboard', 'Sections in one scrolling row; controls by domain stacked; connection URLs with the URL keyboard; the access token stays in the encrypted vault'),
  ai_assistant: done('reader', 'Provider settings and the assistant stacked as one readable column; endpoint and model names saved once when the field is left instead of per keystroke'),
  guide: done('reader', 'Guide sections in one readable column'),
  trash: done('list', 'Deleted items one per row with restore and delete actions'),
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
