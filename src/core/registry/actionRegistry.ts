// Prompt 2.4 (UX-24-C1, UX-24-C2, UX-24-C6): the action registry and its one execution path.
//
// An action has one stable ID wherever it is placed: a header button, a floating button, a Game Menu tile, a
// Computer-mode toolbar or a quick action. Every placement runs `executeAction`, which checks availability, asks for
// confirmation when the action needs it, and then hands the request to the owning module, which performs it with its
// own editor, validation and permission checks. A placement or shortcut never gains a permission the module lacks,
// and an action never writes records itself.

import type { AppSettings, ModuleId, NavView } from '../types';
import type { PresentationModeId } from '../presentationMode';
import type { LayoutModuleId } from '../layout/layoutModules';
import type { PlacementId } from '../layout/layoutPrefs';

export type ActionSafety = 'safe' | 'reversible' | 'destructive' | 'external';

export interface ActionDefinition {
  id: string;
  module: LayoutModuleId;
  label: string;
  description: string;
  icon: string;
  /** The view the module performs the action in. */
  view: NavView;
  /** true: the module receives the request and performs it (opens its editor, toggles playback…).
   *  false: the action opens the view, which is the whole action. */
  handled: boolean;
  requires?: { signedIn?: boolean; online?: boolean; record?: boolean };
  /** Server-side role the module checks before acting. Shown, never bypassed. */
  permission?: 'owner' | 'member';
  confirmation: 'none' | 'confirm';
  safety: ActionSafety;
  placements: readonly PlacementId[];
  defaultPlacement: PlacementId;
  modes?: readonly PresentationModeId[];
  shortcut: boolean;
  controller: boolean;
  offline: boolean;
  keywords?: readonly string[];
}

const ALL_PLACEMENTS: readonly PlacementId[] = ['header', 'primaryToolbar', 'secondaryToolbar', 'fab', 'overflowMenu', 'quickActions', 'dashboard', 'sidebar', 'contextMenu'];
const PRIMARY_PLACEMENTS: readonly PlacementId[] = ['fab', 'header', 'primaryToolbar', 'quickActions', 'overflowMenu', 'dashboard'];

function create(module: LayoutModuleId, id: string, label: string, view: NavView, icon: string, description: string, keywords: string[] = []): ActionDefinition {
  return {
    id, module, label, description, icon, view, handled: true, confirmation: 'none', safety: 'reversible',
    placements: PRIMARY_PLACEMENTS, defaultPlacement: 'fab', shortcut: true, controller: true, offline: true, keywords,
  };
}

function open(module: LayoutModuleId, id: string, label: string, view: NavView, icon: string, description: string, keywords: string[] = []): ActionDefinition {
  return {
    id, module, label, description, icon, view, handled: false, confirmation: 'none', safety: 'safe',
    placements: ALL_PLACEMENTS, defaultPlacement: 'overflowMenu', shortcut: true, controller: true, offline: true, keywords,
  };
}

function command(module: LayoutModuleId, id: string, label: string, view: NavView, icon: string, description: string, extra: Partial<ActionDefinition> = {}): ActionDefinition {
  return {
    id, module, label, description, icon, view, handled: true, confirmation: 'none', safety: 'reversible',
    placements: ALL_PLACEMENTS, defaultPlacement: 'primaryToolbar', shortcut: true, controller: true, offline: true, ...extra,
  };
}

export const ACTION_REGISTRY: readonly ActionDefinition[] = [
  // Planning
  create('tasks', 'tasks.create', 'New task', 'tasks', 'plus', 'Add a task with its own editor.', ['add task', 'todo']),
  open('tasks', 'tasks.openToday', 'Tasks due today', 'tasks', 'check-square', 'Open Tasks.'),
  create('today', 'today.quickAdd', 'Quick capture', 'today', 'plus', 'Capture a task, note, event or timer in one line.', ['capture', 'quick add']),
  create('calendar', 'calendar.createEvent', 'New event', 'calendar', 'calendar-plus', 'Add an event with the event editor.', ['add event', 'appointment']),
  command('calendar', 'calendar.goToday', 'Go to today', 'calendar', 'calendar', 'Jump the calendar to today.'),
  create('task_calendar', 'task_calendar.scheduleTask', 'Schedule a task', 'task_calendar', 'clock', 'Place a task into a time slot.'),
  create('projects', 'projects.create', 'New project', 'projects', 'folder-plus', 'Start a project.'),
  create('goals', 'goals.create', 'New goal', 'goals', 'target', 'Set a goal.'),
  create('habits', 'habits.create', 'New habit', 'habits', 'flame', 'Add a habit to track.'),
  create('kanban', 'kanban.createCard', 'New card', 'kanban', 'plus', 'Add a card to a board.'),

  // Household
  create('chores', 'chores.create', 'New chore', 'chores', 'sparkles', 'Add a chore with its room and repeat.', ['add chore', 'cleaning']),
  open('chores', 'chores.roomHealth', 'Room health', 'chores', 'home', 'See how fresh each room is.', ['rooms']),
  create('household', 'household.addMember', 'Add household member', 'household', 'user-plus', 'Add someone to the household.'),
  create('people', 'people.create', 'New contact', 'people', 'user-plus', 'Add a person.'),
  create('home_assets', 'home_assets.create', 'New asset', 'home_assets', 'wrench', 'Add an asset, vehicle, pet or plant.'),

  // Time
  create('time_suite', 'time.createAlarm', 'New alarm', 'alarms', 'alarm', 'Set an alarm.', ['wake up']),
  command('time_suite', 'time.upcomingAlarms', 'Upcoming alarms', 'alarms', 'alarm', 'Review and skip individual upcoming alarm occurrences.', { safety: 'safe', keywords: ['upcoming', 'skip', '12 hours', 'next alarms'] }),
  // Prompt 2.4.1A1 (OWNER-FIX-04): the complete list of alarms pinned on this device, with both pin switches.
  command('time_suite', 'time.pinnedAlarms', 'Pinned alarms', 'alarms', 'alarm', 'See and change the alarms pinned to notifications or the app top bar on this device.', { safety: 'safe', keywords: ['pin', 'pinned', 'top bar', 'notification'] }),
  create('time_suite', 'time.startTimer', 'Start a timer', 'timers', 'timer', 'Name and start a countdown timer.', ['countdown']),
  command('time_suite', 'time.stopwatch', 'Stopwatch', 'stopwatch', 'play', 'Open the stopwatch.', { handled: false, safety: 'safe' }),
  command('time_suite', 'time.missedAlarms', 'Missed alarms', 'alarms', 'alarm', 'Review missed occurrences and open their alarms.', { safety: 'safe', keywords: ['missed', 'ringing limit', 'alarm history'] }),
  create('countdown', 'countdown.create', 'New countdown', 'countdown', 'hourglass', 'Count down to a date.'),

  // Music
  command('music', 'music.playPause', 'Play or pause', 'music', 'play', 'Play or pause the current queue.', { defaultPlacement: 'header', offline: true }),
  command('music', 'music.next', 'Next track', 'music', 'skip-forward', 'Skip to the next track.'),
  command('music', 'music.previous', 'Previous track', 'music', 'skip-back', 'Go back a track.'),
  command('music', 'music.shuffle', 'Shuffle', 'music', 'shuffle', 'Turn shuffle on or off.'),
  open('music', 'music.search', 'Search music', 'music', 'search', 'Search your library.', ['find song']),

  // Writing
  create('notes', 'notes.create', 'New note', 'notes', 'file-plus', 'Write a note.', ['add note', 'write']),
  create('thoughts', 'thoughts.capture', 'Capture a thought', 'thoughts', 'lightbulb', 'Drop a thought in the inbox.'),
  create('diary', 'diary.write', 'Write in the diary', 'diary', 'book', 'Start writing the entry for the selected day.', ['journal', 'diary entry']),
  create('book_writing', 'book_writing.createChapter', 'New chapter', 'book_writing', 'book-open', 'Add a chapter.'),
  create('learning', 'learning.createCard', 'New review card', 'learning', 'graduation-cap', 'Add a flashcard.'),

  // Kitchen and money
  create('finance', 'finance.createExpense', 'New expense', 'finance', 'wallet', 'Record an expense.', ['spend', 'payment']),
  create('receipts', 'receipts.create', 'Capture a receipt', 'receipts', 'receipt', 'Photograph a receipt to review and file it.', ['scan receipt']),
  create('pantry', 'pantry.add', 'Add pantry item', 'pantry', 'package', 'Add something to the pantry.'),
  create('shopping', 'shopping.add', 'Add to shopping list', 'shopping', 'shopping-cart', 'Add an item to the list.', ['grocery']),
  create('meals', 'meals.log', 'Log a meal', 'meals', 'utensils', 'Record a meal.'),
  create('recipes', 'recipes.create', 'New recipe', 'recipes', 'chef-hat', 'Add a recipe.'),

  // Smart home, AI and sharing
  open('smart_home', 'smart_home.open', 'Smart home controls', 'smart_home', 'home', 'Open your Home Assistant controls.'),
  open('automations', 'automations.open', 'Automations', 'automations', 'zap', 'Open automations.'),
  create('ai_assistant', 'ai_assistant.ask', 'Ask the assistant', 'ai_assistant', 'bot', 'Start a new question.', ['ai', 'chat']),
  open('shared', 'shared.open', 'Shared hub', 'shared', 'users', 'Open what you share with others.'),

  // Lab, health and reports
  open('lab', 'lab.open', 'Lab Management', 'lab', 'flask', 'Open samples, inventory, instruments and quality control.', ['laboratory']),
  create('health', 'health.addMedication', 'Add medication', 'health', 'heart', 'Add a medication with its dose and schedule.', ['medicine', 'pills']),
  open('reports', 'reports.open', 'Reports', 'reports', 'bar-chart', 'Open reports.'),
  create('travel', 'travel.createTrip', 'New trip', 'travel', 'plane', 'Plan a trip.'),
  create('events', 'events.create', 'New life event', 'events', 'cake', 'Add a birthday, anniversary or milestone.'),

  // Studio and tools
  create('spreadsheets', 'spreadsheets.create', 'New spreadsheet', 'spreadsheets', 'table', 'Start a spreadsheet from a template.'),
  create('presentations', 'presentations.create', 'New presentation', 'presentations', 'presentation', 'Start a slide deck.'),
  create('whiteboard', 'whiteboard.create', 'New whiteboard', 'whiteboard', 'pen', 'Start a whiteboard.'),
  create('code_studio', 'code_studio.create', 'New code project', 'code_studio', 'code', 'Start a code project.'),
  create('scanner', 'scanner.scan', 'Scan a document', 'scanner', 'scan', 'Scan with the camera.'),
  open('files', 'files.open', 'Files', 'files', 'folder', 'Open your files.'),
  open('calculator', 'calculator.open', 'Calculator', 'calculator', 'calculator', 'Open the calculator.'),

  // System
  open('settings', 'settings.open', 'Settings', 'settings', 'settings', 'Open the Settings Center.'),
  open('guide', 'guide.open', 'Guide', 'guide', 'help-circle', 'Open the guide.'),
  open('trash', 'trash.open', 'Trash', 'trash', 'trash', 'Open the trash to restore or remove deleted items.'),
];

const BY_ID = new Map(ACTION_REGISTRY.map(action => [action.id, action]));

export function actionDefinition(id: string): ActionDefinition | undefined {
  return BY_ID.get(id);
}

export function actionsForModule(module: LayoutModuleId): ActionDefinition[] {
  return ACTION_REGISTRY.filter(action => action.module === module);
}

// ── execution ────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface ActionContext {
  settings: Pick<AppSettings, 'enabledModules' | 'signedInUserId' | 'signedInRole'>;
  moduleId?: ModuleId;
  online: boolean;
  setActiveView: (view: NavView) => void;
  /** Asks the user; resolves true to continue. Required for actions that need confirmation. */
  confirm?: (message: string) => Promise<boolean>;
  /** true while a layout preview is being tried: actions run nothing (UX-24-L9). */
  previewing?: boolean;
}

export type ActionAvailability = { available: true } | { available: false; reason: string };

export function actionAvailability(action: ActionDefinition, context: Omit<ActionContext, 'setActiveView'>): ActionAvailability {
  if (context.previewing) return { available: false, reason: 'Actions are paused while you try a layout.' };
  if (context.moduleId && context.settings.enabledModules?.[context.moduleId] === false) {
    return { available: false, reason: 'This module is turned off in Settings → Navigation.' };
  }
  if (action.requires?.signedIn && !context.settings.signedInUserId) return { available: false, reason: 'Sign in to your Planaday server first.' };
  if (action.permission === 'owner' && context.settings.signedInRole !== 'owner') return { available: false, reason: 'Only the server owner can do this.' };
  if ((action.requires?.online || !action.offline) && !context.online) return { available: false, reason: 'Needs a connection.' };
  return { available: true };
}

export interface ActionRequest {
  id: string;
  at: number;
  payload?: Record<string, unknown>;
}

const PENDING_TTL_MS = 10_000;
let pending: ActionRequest | null = null;
const listeners = new Set<(request: ActionRequest) => boolean>();
const globalHandlers = new Map<string, (payload?: Record<string, unknown>) => void | Promise<void>>();
const running = new Set<string>();

/** Registers a handler that works from anywhere (music transport). Returns the unregister function. */
export function registerGlobalActionHandler(id: string, handler: (payload?: Record<string, unknown>) => void | Promise<void>): () => void {
  globalHandlers.set(id, handler);
  return () => { if (globalHandlers.get(id) === handler) globalHandlers.delete(id); };
}

/** Modules subscribe while mounted. A listener returns true when it handled the request. */
export function subscribeActionRequests(listener: (request: ActionRequest) => boolean): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** The request a module mounted after navigation should handle, if it is still fresh. Consumed once. */
export function takePendingActionRequest(match: (id: string) => boolean): ActionRequest | null {
  if (!pending) return null;
  if (Date.now() - pending.at > PENDING_TTL_MS) { pending = null; return null; }
  if (!match(pending.id)) return null;
  const request = pending;
  pending = null;
  return request;
}

export type ActionResult = { ok: true } | { ok: false; reason: string };

export async function executeAction(id: string, context: ActionContext, payload?: Record<string, unknown>): Promise<ActionResult> {
  const action = actionDefinition(id);
  if (!action) return { ok: false, reason: 'That action is not available in this version.' };
  const availability = actionAvailability(action, context);
  if (!availability.available) return { ok: false, reason: availability.reason };
  if (action.confirmation === 'confirm') {
    if (!context.confirm) return { ok: false, reason: 'This action needs confirmation.' };
    if (!(await context.confirm(`${action.label}?`))) return { ok: false, reason: 'Cancelled.' };
  }
  const handler = globalHandlers.get(id);
  // 2.4.1A11 (AL-004): a handler that is still running is not started again. Today's global handlers return before their
  // work finishes, so this guards asynchronous handlers as they are added; it changes nothing a person sees yet.
  if (handler && running.has(id)) return { ok: false, reason: 'Already running.' };
  const global = handler && (async (input?: Record<string, unknown>) => {
    running.add(id);
    try {
      await handler(input);
    } finally {
      running.delete(id);
    }
  });
  if (global) {
    await global(payload);
    return { ok: true };
  }
  context.setActiveView(action.view);
  if (!action.handled) return { ok: true };
  const request: ActionRequest = { id, at: Date.now(), ...(payload ? { payload } : {}) };
  for (const listener of listeners) {
    if (listener(request)) return { ok: true };
  }
  // The module mounts after navigation and takes the request then.
  pending = request;
  return { ok: true };
}

/** For tests. */
export function resetActionRequestsForTests(): void {
  pending = null;
  listeners.clear();
  globalHandlers.clear();
  running.clear();
}
