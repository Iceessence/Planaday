// Prompt 2.4.1 (Checkpoints A and D): the per-route, per-presentation redesign ledger, as data.
//
// The owner requires every current module to be individually redesigned for each of the five live presentations
// before Minimalist (2.5) and Custom (2.6) begin. This file records, for every routed view and every presentation,
// where it honestly stands today, which batch redesigns it, and what it depends on. It is the single source for the
// Layout Explorer's "Redesign status" row, the coverage ledger and the five-mode gate (scripts/redesign-gate.ts).
//
// The statuses keep apart things that are easy to confuse. Only `verified` and `prior_reviewed` count as a finished
// redesign, and both need recorded evidence (captures and workflow tests) — a registry entry, a shell frame, a resized
// desktop screen, zero overflow or a screenshot alone never does. Nothing is `verified` at 2.4.1: this assignment builds
// the foundation and the batches 2.4.2–2.4.8 do the redesigns.

import type { NavView } from '../types';

export type RedesignStatus =
  | 'verified'          // purpose-designed for this presentation in its batch, with captures, workflow tests and review evidence
  | 'prior_reviewed'    // an earlier purpose-designed screen, refined and independently reviewed in its batch
  | 'prior_unreviewed'  // an earlier purpose-designed screen (Prompt 2.4 Phone) not yet reviewed against the five-mode bar
  | 'partial'           // a dedicated screen for this presentation that covers part of the module's goals
  | 'shell_only'        // the presentation's shell or module frame around the existing screen; the screen is not redesigned
  | 'fitted'            // the existing screen fitted to the presentation (one column, sheets, no sideways scrolling)
  | 'pending'           // the existing screen, not yet designed for this presentation
  | 'blocked'           // cannot be done yet; the entry names the reason
  | 'future';           // a presentation that does not exist yet (Minimalist 2.5, Custom 2.6)

export const REDESIGN_STATUSES: Readonly<Record<RedesignStatus, { label: string; meaning: string; complete: boolean }>> = {
  verified: { label: 'Redesigned and verified', meaning: 'Purpose-designed for this layout, with captures, workflow tests and review evidence.', complete: true },
  prior_reviewed: { label: 'Earlier design, reviewed', meaning: 'An earlier purpose-designed screen, refined and independently reviewed.', complete: true },
  prior_unreviewed: { label: 'Earlier design, review pending', meaning: 'Purpose-designed for phones in Prompt 2.4; its five-mode review is in its batch.', complete: false },
  partial: { label: 'Partly designed', meaning: 'A dedicated screen covering part of the module’s goals.', complete: false },
  shell_only: { label: 'Layout frame only', meaning: 'This layout’s frame around the module’s existing screen; the screen itself is not redesigned yet.', complete: false },
  fitted: { label: 'Fitted, redesign pending', meaning: 'The existing screen fitted to this layout; no purpose-designed screen yet.', complete: false },
  pending: { label: 'Redesign pending', meaning: 'The existing screen, not yet designed for this layout.', complete: false },
  blocked: { label: 'Blocked', meaning: 'Cannot be redesigned yet; see the reason.', complete: false },
  future: { label: 'Layout not available yet', meaning: 'This layout arrives in a later prompt.', complete: false },
};

export const LIVE_MODES = ['simple', 'advanced', 'phone', 'game_menu', 'computer'] as const;
export const FUTURE_MODES = ['minimalist', 'custom'] as const;
export type LiveMode = (typeof LIVE_MODES)[number];
export type LedgerMode = LiveMode | (typeof FUTURE_MODES)[number];

export type RedesignBatchId = '2.4.2' | '2.4.3' | '2.4.4' | '2.4.5' | '2.4.6' | '2.4.7' | '2.4.8';

// Versions follow the owner's schedule of December 7, 2026: the protection assignments 2.4.1A1–2.4.1A11 (5.1.8–5.1.18)
// come first, so the redesign batches start at 5.1.19.
export const REDESIGN_BATCHES: Readonly<Record<RedesignBatchId, { version: string; title: string; views: readonly NavView[] }>> = {
  '2.4.2': { version: '5.1.19', title: 'Planning and productivity', views: ['today', 'tasks', 'calendar', 'task_calendar', 'planner', 'projects', 'goals', 'habits', 'rituals', 'digital_planner'] },
  '2.4.3': { version: '5.1.20', title: 'Household, chores and kitchen', views: ['chores', 'household', 'people', 'home_assets', 'pantry', 'shopping', 'meals', 'recipes'] },
  '2.4.4': { version: '5.1.21', title: 'Music and Time Suite', views: ['music', 'alarms', 'clock', 'timers', 'stopwatch'] },
  '2.4.5': { version: '5.1.22', title: 'Writing, notes and learning', views: ['notes', 'thoughts', 'diary', 'book_writing', 'learning', 'events', 'countdown'] },
  '2.4.6': { version: '5.1.23', title: 'Finance, laboratory, health and analytics', views: ['finance', 'receipts', 'lab', 'health', 'reports', 'insights', 'history', 'travel'] },
  '2.4.7': { version: '5.1.24', title: 'Connected modules, files and media', views: ['smart_home', 'automations', 'ai_assistant', 'shared', 'files', 'media'] },
  '2.4.8': { version: '5.1.25', title: 'Studios, utilities, dashboards, Settings and residual routes', views: [
    'game_dev', 'presentations', 'whiteboard', 'kanban', 'photo_studio', 'code_studio', 'spreadsheets', 'scanner', 'pdf_studio', 'calculator',
    'home', 'quick_glance', 'all_in_one', 'spaces', 'custom_tab', 'settings', 'guide', 'trash',
  ] },
};

/** Purpose-designed Phone screens of Prompt 2.4 (phoneModeMatrix `redesigned(...)`). */
const PHONE_PURPOSE_DESIGNED: readonly NavView[] = ['today', 'tasks', 'chores', 'goals', 'habits', 'shopping'];
/** Dedicated Phone interfaces of Prompt 2.1 whose 2.4 goals are still open. */
const PHONE_DEDICATED_21: readonly NavView[] = ['music', 'alarms', 'clock', 'timers', 'stopwatch'];

/**
 * Cross-module dependencies a batch must respect: the screens (or shared pieces) whose redesign changes this one, or
 * that this one's redesign changes. A batch that redesigns a view re-checks its dependants.
 */
export const VIEW_DEPENDENCIES: Readonly<Partial<Record<NavView, { views: readonly NavView[]; note: string }>>> = {
  today: { views: ['tasks', 'calendar', 'habits', 'chores', 'alarms', 'diary', 'music'], note: 'Today shows tasks, events, habits, chores, the next alarm, notes and the mini player.' },
  calendar: { views: ['tasks', 'chores', 'task_calendar', 'events'], note: 'Calendar draws dated tasks, due chores and life events; Task Calendar schedules into it.' },
  task_calendar: { views: ['tasks', 'calendar'], note: 'Schedules tasks into the calendar with scheduling contexts.' },
  planner: { views: ['tasks', 'calendar', 'goals'], note: 'The period planner reads tasks, events and goals.' },
  digital_planner: { views: ['today', 'notes'], note: 'The paper planner shares Today’s spread and notes.' },
  habits: { views: ['goals', 'rituals'], note: 'Goals and Habits share one screen; Routines live in Rituals.' },
  rituals: { views: ['habits', 'insights'], note: 'Rituals and Insights share one screen.' },
  insights: { views: ['rituals', 'reports'], note: 'Insights shares its screen with Rituals and reads report data.' },
  chores: { views: ['household', 'pantry', 'calendar'], note: 'Chores use supplies from the pantry and appear on the calendar; Room Health spans households.' },
  household: { views: ['chores', 'health'], note: 'Household and Health share one screen.' },
  health: { views: ['household'], note: 'Health shares its screen with Household.' },
  people: { views: ['home_assets', 'events'], note: 'People and Home assets share one screen; birthdays are life events.' },
  home_assets: { views: ['people'], note: 'Home assets shares its screen with People.' },
  pantry: { views: ['shopping', 'meals', 'recipes', 'chores'], note: 'Pantry stock feeds shopping lists, meals, recipes and chore supplies.' },
  shopping: { views: ['pantry', 'meals'], note: 'Shopping lists come from pantry stock and planned meals.' },
  meals: { views: ['recipes', 'shopping', 'pantry'], note: 'Meal plans use recipes and add to shopping.' },
  recipes: { views: ['meals', 'pantry'], note: 'Recipes feed meal plans and use pantry stock.' },
  music: { views: ['today', 'alarms'], note: 'The mini player and Now Playing appear in every layout; alarms can play music.' },
  alarms: { views: ['clock', 'timers', 'stopwatch', 'today'], note: 'Alarms, Clock, Timers and Stopwatch are tabs of one Time Suite screen; Today shows the next alarm.' },
  clock: { views: ['alarms', 'timers', 'stopwatch', 'quick_glance'], note: 'A Time Suite tab; Quick Glance reuses the clock face.' },
  timers: { views: ['alarms', 'clock', 'stopwatch'], note: 'A Time Suite tab; running timers show in the shell strip.' },
  stopwatch: { views: ['alarms', 'clock', 'timers'], note: 'A Time Suite tab.' },
  notes: { views: ['thoughts', 'book_writing'], note: 'Notes link to thoughts and share the editor with Book Studio.' },
  diary: { views: ['today'], note: 'Daily notes can be kept in the Diary or on Today.' },
  events: { views: ['countdown', 'people', 'calendar'], note: 'Life events and countdowns share one screen; birthdays come from People.' },
  countdown: { views: ['events'], note: 'Countdown shares its screen with Life events.' },
  learning: { views: ['media'], note: 'Learning and Media share one screen.' },
  media: { views: ['learning', 'files'], note: 'Media shares its screen with Learning and opens files.' },
  finance: { views: ['receipts', 'reports'], note: 'Receipts become expenses; reports summarize finance.' },
  receipts: { views: ['finance', 'scanner'], note: 'Receipts use the scanner and create expenses.' },
  reports: { views: ['finance', 'insights', 'history'], note: 'Reports read finance, insights and history.' },
  travel: { views: ['calendar', 'finance'], note: 'Trips add events and expenses.' },
  smart_home: { views: ['automations', 'quick_glance', 'home'], note: 'Device cards appear on Quick Glance and Home; automations drive devices.' },
  automations: { views: ['smart_home'], note: 'Automations act on Smart Home devices.' },
  files: { views: ['media', 'pdf_studio', 'scanner'], note: 'Files open in Media, PDF Studio and the scanner.' },
  spaces: { views: ['custom_tab'], note: 'Spaces and custom tabs are user-built pages.' },
  custom_tab: { views: ['spaces'], note: 'A custom tab is a user-built page; it is reached from navigation, not a deep link.' },
  quick_glance: { views: ['clock', 'smart_home', 'today'], note: 'Quick Glance shows the clock, devices and today’s items.' },
  home: { views: ['smart_home', 'quick_glance'], note: 'The Home dashboard shows widgets from other modules.' },
  all_in_one: { views: ['today', 'tasks', 'calendar', 'notes'], note: 'All-in-One combines several modules on one page.' },
  settings: { views: [], note: 'Settings hosts the Settings Center, Layout Explorer and recovery path for every layout.' },
};

/** Views that exist only under a condition (a record, a connection or an enabled module). */
export const CONDITIONAL_VIEWS: Readonly<Partial<Record<NavView, string>>> = {
  custom_tab: 'Exists only for a user-built custom tab; opened from navigation, never by deep link.',
  smart_home: 'Its device controls depend on a Home Assistant connection set up on this device.',
  ai_assistant: 'Its assistant depends on an AI model server set up on this device.',
  shared: 'Family invitations and shares depend on a signed-in account on a Planaday server.',
};

export interface RedesignEntry {
  view: NavView;
  mode: LedgerMode;
  status: RedesignStatus;
  batch: RedesignBatchId | '2.5' | '2.6';
  /** What exists today, in this layout, in plain words. */
  current: string;
  /** Where the evidence for the current status is. */
  evidence: string;
}

export function batchForView(view: NavView): RedesignBatchId {
  for (const [batch, entry] of Object.entries(REDESIGN_BATCHES) as Array<[RedesignBatchId, (typeof REDESIGN_BATCHES)[RedesignBatchId]]>) {
    if (entry.views.includes(view)) return batch;
  }
  throw new Error(`View ${view} is not assigned to a redesign batch`);
}

const CAPTURES_516 = 'docs/audits/phase-02-prompt-2.4.1/screens/5.1.6/';

/** The honest status of one view in one layout at this release. */
export function redesignEntry(view: NavView, mode: LedgerMode): RedesignEntry {
  if (mode === 'minimalist') return { view, mode, status: 'future', batch: '2.5', current: 'Minimalist arrives in Prompt 2.5.', evidence: '—' };
  if (mode === 'custom') return { view, mode, status: 'future', batch: '2.6', current: 'Custom layouts arrive in Prompt 2.6.', evidence: '—' };
  const batch = batchForView(view);
  const capture = `${CAPTURES_516}${mode}/${view}.jpg`;
  if (mode === 'phone') {
    if (PHONE_PURPOSE_DESIGNED.includes(view)) {
      return { view, mode, status: 'prior_unreviewed', batch, current: 'A purpose-designed phone screen from Prompt 2.4 (PhoneKit), with its own toolbar, lists, sheets and menu.', evidence: `UI_REDESIGN_LEDGER.md §1; tests/phoneScreens24.test.tsx; ${capture}` };
    }
    if (PHONE_DEDICATED_21.includes(view)) {
      return { view, mode, status: 'partial', batch, current: 'A dedicated phone interface from Prompt 2.1; the 2.4 Music and Time Suite goals are still open.', evidence: `UI_REDESIGN_LEDGER.md §1; ${capture}` };
    }
    return { view, mode, status: 'fitted', batch, current: 'The Advanced screen fitted to the phone: one column, sheets, disclosures and Back, no sideways scrolling.', evidence: `PRESENTATION_COVERAGE_LEDGER.md §3; ${capture}` };
  }
  if (mode === 'game_menu' || mode === 'computer') {
    return {
      view, mode, status: 'shell_only', batch,
      current: mode === 'game_menu'
        ? 'The Game Menu shell (menu band, breadcrumb, quick actions) around the existing screen.'
        : 'The Computer shell (sidebar, tabs, toolbar, inspector) around the existing screen.',
      evidence: capture,
    };
  }
  return {
    view, mode, status: 'pending', batch,
    current: mode === 'simple'
      ? 'The existing screen with Simple’s reduced feature set; not designed for Simple yet.'
      : 'The existing full-feature screen; not redesigned for Advanced yet.',
    evidence: capture,
  };
}

/** Every routed view in every ledger mode. */
export function redesignLedger(views: readonly NavView[]): RedesignEntry[] {
  return views.flatMap(view => [...LIVE_MODES, ...FUTURE_MODES].map(mode => redesignEntry(view, mode)));
}

/** The five-mode gate for 2.4.9: every view complete in every live layout. Returns what is still open. */
export function fiveModeGaps(views: readonly NavView[]): RedesignEntry[] {
  return views.flatMap(view => LIVE_MODES.map(mode => redesignEntry(view, mode))).filter(entry => !REDESIGN_STATUSES[entry.status].complete);
}
