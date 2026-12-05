// Prompt 2.1 (PHONE-02): the per-module Phone Mode presentation, feature and verification matrix.
//
// Every navigable view is listed (the Record type makes the compiler reject a missing one). Phone Mode always grants
// the full Advanced capability; this matrix records how each screen is presented in it:
//
//   dedicated   a mobile-first screen built on the shared mobile components in this batch
//   partial     the named part is dedicated; the rest uses the existing responsive layout until 2.2
//   responsive  the existing responsive layout, with every feature reachable; its dedicated migration is in 2.2
//
// The count of views is whatever this inventory holds; 53 was an earlier tested count, not a limit.

import type { NavView } from './types';

export type PhonePresentation = 'dedicated' | 'partial' | 'responsive';

export interface PhoneModuleEntry {
  presentation: PhonePresentation;
  /** What is dedicated now, or what the 2.2 migration covers. */
  scope: string;
  /** The sub-prompt that completes this view's Phone presentation. */
  completes: '2.1' | '2.2';
}

const responsive = (scope = 'Existing responsive layout; dedicated mobile screens in 2.2'): PhoneModuleEntry =>
  ({ presentation: 'responsive', scope, completes: '2.2' });

export const PHONE_MODULE_MATRIX: Record<NavView, PhoneModuleEntry> = {
  music: { presentation: 'dedicated', scope: 'Mini player, Now Playing with direct destinations, queue, library rows, downloads, action sheet', completes: '2.1' },
  alarms: { presentation: 'dedicated', scope: 'Alarm cards and the tap-to-edit sheet with a local draft and persistent Save/Cancel', completes: '2.1' },
  clock: { presentation: 'dedicated', scope: 'Clock tabs: Alarms, World Clock, Timers, Stopwatch, Bedtime, Focus', completes: '2.1' },
  timers: { presentation: 'dedicated', scope: 'Clock tabs', completes: '2.1' },
  stopwatch: { presentation: 'dedicated', scope: 'Clock tabs', completes: '2.1' },
  chores: { presentation: 'partial', scope: 'Location entry (searchable, creatable rooms); the full Chores layout follows in 2.2', completes: '2.2' },
  calendar: { presentation: 'partial', scope: 'Calendar shell (header, view switcher, content space); event editors follow in 2.2', completes: '2.2' },
  settings: { presentation: 'partial', scope: 'Nested Settings: section list, then one section at a time with Back; section contents follow in 2.2', completes: '2.2' },
  all_in_one: responsive(),
  quick_glance: responsive(),
  home: responsive(),
  today: responsive(),
  digital_planner: responsive(),
  planner: responsive(),
  task_calendar: responsive(),
  tasks: responsive(),
  history: responsive(),
  reports: responsive(),
  events: responsive(),
  notes: responsive(),
  thoughts: responsive(),
  diary: responsive(),
  learning: responsive(),
  countdown: responsive(),
  recipes: responsive(),
  pantry: responsive(),
  meals: responsive(),
  shopping: responsive(),
  receipts: responsive(),
  goals: responsive(),
  habits: responsive(),
  household: responsive(),
  people: responsive(),
  health: responsive(),
  finance: responsive(),
  media: responsive(),
  travel: responsive(),
  home_assets: responsive(),
  lab: responsive(),
  calculator: responsive(),
  spreadsheets: responsive(),
  presentations: responsive(),
  projects: responsive(),
  game_dev: responsive(),
  book_writing: responsive(),
  kanban: responsive(),
  whiteboard: responsive(),
  code_studio: responsive(),
  photo_studio: responsive(),
  scanner: responsive(),
  pdf_studio: responsive(),
  files: responsive(),
  spaces: responsive(),
  custom_tab: responsive('User-built custom tabs keep their own layout'),
  insights: responsive(),
  rituals: responsive(),
  automations: responsive(),
  shared: responsive(),
  smart_home: responsive(),
  ai_assistant: responsive(),
  guide: responsive(),
  trash: responsive(),
};
