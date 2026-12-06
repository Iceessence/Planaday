// Prompt 2.4 (UX-24-J2, UX-24-C1): the layout modules a user can give their own presentation.
//
// Every routed view belongs to exactly one layout module. Views that are tabs of one screen share a module (the Time
// Suite tabs), so one module never shows two presentations at once; views with their own content keep their own
// module even when they share a component. IDs are permanent: rename a label, never an ID.
//
// The registry is data only. Icons are named here and resolved to components in the presentation layer.

import type { ModuleId, NavView } from '../types';

export type LayoutModuleId =
  | 'home' | 'quick_glance' | 'all_in_one' | 'today' | 'calendar' | 'planner' | 'task_calendar' | 'tasks' | 'chores'
  | 'digital_planner' | 'history' | 'reports' | 'events' | 'countdown' | 'lab' | 'calculator' | 'spreadsheets'
  | 'presentations' | 'kanban' | 'whiteboard' | 'projects' | 'game_dev' | 'book_writing' | 'code_studio'
  | 'photo_studio' | 'scanner' | 'pdf_studio' | 'files' | 'notes' | 'thoughts' | 'diary' | 'learning' | 'time_suite'
  | 'recipes' | 'pantry' | 'meals' | 'shopping' | 'receipts' | 'goals' | 'habits' | 'household' | 'people' | 'health'
  | 'finance' | 'media' | 'travel' | 'home_assets' | 'spaces' | 'rituals' | 'insights' | 'shared' | 'smart_home'
  | 'music' | 'automations' | 'ai_assistant' | 'custom_tab' | 'guide' | 'trash' | 'settings';

/** Groups used for bulk layout changes, the Game Menu hub and the Settings module list. */
export type LayoutCategoryId =
  | 'planning' | 'household' | 'time' | 'music' | 'writing' | 'kitchen_finance' | 'smart' | 'insight' | 'studio'
  | 'overview' | 'system';

export interface LayoutCategory {
  id: LayoutCategoryId;
  label: string;
  description: string;
  icon: string;
}

export const LAYOUT_CATEGORIES: readonly LayoutCategory[] = [
  { id: 'planning', label: 'Planning', description: 'Today, calendars, tasks, projects, goals, habits and routines', icon: 'calendar' },
  { id: 'household', label: 'Household', description: 'Chores, rooms, household members, people and home assets', icon: 'sparkles' },
  { id: 'time', label: 'Time', description: 'Alarms, clocks, timers, stopwatch, focus, countdowns and life events', icon: 'alarm' },
  { id: 'music', label: 'Music', description: 'Your music library, playlists, queue and listening statistics', icon: 'music' },
  { id: 'writing', label: 'Notes & writing', description: 'Notes, thoughts, diary, books, the planner book, review cards and media', icon: 'notebook' },
  { id: 'kitchen_finance', label: 'Kitchen & money', description: 'Finance, receipts, pantry, shopping, meals and recipes', icon: 'wallet' },
  { id: 'smart', label: 'Smart home, AI & sharing', description: 'Home Assistant controls, automations, the AI assistant and family sharing', icon: 'home' },
  { id: 'insight', label: 'Lab, health & reports', description: 'Laboratory, health, reports, insights, history and travel', icon: 'flask' },
  { id: 'studio', label: 'Studio & tools', description: 'Spreadsheets, code, slides, boards, whiteboard, photos, files and calculators', icon: 'pen' },
  { id: 'overview', label: 'Overviews', description: 'Home, Quick Glance, All-in-One, spaces, rituals and custom tabs', icon: 'layers' },
  { id: 'system', label: 'System', description: 'Settings, the guide and the trash', icon: 'settings' },
] as const;

export interface LayoutModuleDefinition {
  id: LayoutModuleId;
  label: string;
  /** One sentence on what the module is for, used by the Game Menu, the Layout Explorer and Settings search. */
  purpose: string;
  icon: string;
  category: LayoutCategoryId;
  /** Routed views presented by this module. The first is where the module opens. */
  views: readonly NavView[];
  /** The enable/disable module switch this layout module answers to, if any. */
  moduleId?: ModuleId;
  /** Alternative names for search. */
  aliases?: readonly string[];
}

const m = (
  id: LayoutModuleId, label: string, category: LayoutCategoryId, icon: string, views: readonly NavView[], purpose: string,
  moduleId?: ModuleId, aliases?: readonly string[],
): LayoutModuleDefinition => ({ id, label, category, icon, views, purpose, ...(moduleId ? { moduleId } : {}), ...(aliases ? { aliases } : {}) });

export const LAYOUT_MODULES: readonly LayoutModuleDefinition[] = [
  m('today', 'Today', 'planning', 'sun', ['today'], 'Plan and work through the day: timeline, top tasks, quick capture and daily notes.', undefined, ['daily spread', 'day']),
  m('calendar', 'Calendar', 'planning', 'calendar', ['calendar'], 'See and manage events by day, week and month with an agenda.', 'calendar', ['flow calendar', 'events', 'schedule']),
  m('planner', 'Week / Month / Year', 'planning', 'calendar-days', ['planner'], 'Paper-style period spreads for the week, month and year.', 'calendar', ['period planner', 'spreads']),
  m('task_calendar', 'Task Calendar', 'planning', 'clock', ['task_calendar'], 'Schedule tasks into time slots by context and estimate.', 'task_calendar', ['time blocking']),
  m('tasks', 'Tasks', 'planning', 'check-square', ['tasks'], 'Capture, organize and complete tasks: inbox, today and upcoming.', 'tasks', ['to-do', 'todo']),
  m('projects', 'Projects', 'planning', 'folder-kanban', ['projects'], 'Projects with progress, milestones, related tasks and custom records.', 'projects'),
  m('goals', 'Goals', 'planning', 'target', ['goals'], 'Goals with targets, milestones and progress.', 'goals'),
  m('habits', 'Habits & Routines', 'planning', 'flame', ['habits'], 'Daily habit check-ins and streaks, and ordered routines.', 'habits', ['routines', 'streaks']),
  m('digital_planner', 'Physical Planner', 'writing', 'notebook-pen', ['digital_planner'], 'A ring-bound planner book with pages and tabs to write on.', 'digital_planner', ['digital planner']),
  m('kanban', 'Kanban Boards', 'studio', 'columns', ['kanban'], 'Boards of columns and cards for workflows.', 'kanban', ['board']),
  m('chores', 'Chores', 'household', 'sparkles', ['chores'], 'Find and complete due chores by room, and keep rooms healthy.', 'chores', ['cleaning', 'rooms', 'room health']),
  m('household', 'Household Fairness', 'household', 'users', ['household'], 'Household members, shared responsibilities and fairness.', 'household'),
  m('people', 'People & Gifts', 'household', 'heart-handshake', ['people'], 'Contacts, keep-in-touch reminders and gift ideas.', 'people', ['contacts']),
  m('home_assets', 'Home, Pets & Bins', 'household', 'wrench', ['home_assets'], 'Assets, vehicles, pets and plants, storage and maintenance history.', 'home_assets', ['maintenance', 'vehicles']),
  m('shared', 'Shared Family', 'smart', 'users', ['shared'], 'Items shared with family members, invitations and activity.', 'shared', ['shared hub', 'family']),
  m('time_suite', 'Clock & Alarms', 'time', 'alarm', ['clock', 'alarms', 'timers', 'stopwatch'], 'Alarms, world clocks, timers, stopwatch with lap ledger, and focus sessions.', 'time', ['time suite', 'alarm', 'timer', 'stopwatch', 'focus', 'pomodoro']),
  m('countdown', 'Countdowns', 'time', 'hourglass', ['countdown'], 'Countdowns to dates that matter.', 'events'),
  m('events', 'Life Events', 'time', 'gift', ['events'], 'Birthdays, anniversaries and other occasions.', 'events', ['birthdays', 'anniversaries']),
  m('music', 'Music', 'music', 'music', ['music'], 'Browse, search and play your Navidrome library, playlists and downloads.', 'music', ['navidrome', 'player', 'songs', 'playlists']),
  m('notes', 'Notes', 'writing', 'file-text', ['notes'], 'Find and write notes in notebooks, with daily notes and the knowledge graph.', 'notes', ['notebooks', 'graph']),
  m('thoughts', 'Thought Inbox', 'writing', 'lightbulb', ['thoughts'], 'Capture thoughts quickly, then organize and review them.', 'thoughts', ['inbox', 'ideas']),
  m('diary', 'Diary & Mood', 'writing', 'book-open', ['diary'], 'Daily journal entries with mood and wellness trackers.', 'diary', ['journal', 'mood']),
  m('book_writing', 'Book Studio', 'writing', 'book-open', ['book_writing'], 'Write books chapter by chapter with goals and structure.', 'book_writing', ['writing', 'novel']),
  m('learning', 'Spaced Review', 'writing', 'compass', ['learning'], 'Review cards and study sessions with spaced repetition.', 'learning', ['flashcards', 'study']),
  m('media', 'Media & Hobbies', 'writing', 'film', ['media'], 'Books, films, games and hobby projects on a shelf.', 'media', ['watchlist', 'reading list']),
  m('finance', 'Finance & Bills', 'kitchen_finance', 'wallet', ['finance'], 'Balances, bills, budgets, expenses and the wishlist.', 'finance', ['money', 'budget', 'expenses']),
  m('receipts', 'Receipts & Catalog', 'kitchen_finance', 'receipt', ['receipts'], 'Capture receipts, review the lines and keep the purchase history.', 'kitchen', ['scan receipt']),
  m('pantry', 'Pantry Lots', 'kitchen_finance', 'package', ['pantry'], 'Pantry inventory by location, category and expiry.', 'kitchen', ['inventory', 'fridge']),
  m('shopping', 'Groceries', 'kitchen_finance', 'shopping-cart', ['shopping'], 'Shopping lists to check off, with fast item entry.', 'kitchen', ['shopping list', 'grocery']),
  m('meals', 'Meal Planner', 'kitchen_finance', 'utensils', ['meals'], 'Plan meals by day and week and log what you ate.', 'kitchen', ['food log']),
  m('recipes', 'Recipes', 'kitchen_finance', 'chef-hat', ['recipes'], 'Recipe library, ingredients and a focused cooking mode.', 'kitchen', ['cooking']),
  m('smart_home', 'Smart Home', 'smart', 'home', ['smart_home'], 'Control Home Assistant devices, rooms and scenes.', 'smart_home', ['home assistant', 'lights', 'thermostat']),
  m('automations', 'Automations', 'smart', 'zap', ['automations'], 'When-if-then rules that act on your planner.', undefined, ['rules']),
  m('ai_assistant', 'AI Assistant', 'smart', 'sparkles', ['ai_assistant'], 'Chat with a local or bring-your-own-key assistant.', 'ai', ['chat', 'ollama']),
  m('lab', 'Lab Management', 'insight', 'flask', ['lab'], 'Laboratory operations: samples, inventory, instruments, quality control and reports.', 'lab', ['laboratory', 'samples', 'qc']),
  m('health', 'Health & Meds', 'insight', 'activity', ['health'], 'Medications, wellness logs, workouts and trends.', 'health', ['medication', 'fitness']),
  m('reports', 'Reports & Analytics', 'insight', 'pie-chart', ['reports'], 'Metrics and reports with drill-down by period.', 'reports', ['analytics']),
  m('insights', 'Insights & Heatmaps', 'insight', 'bar-chart', ['insights'], 'Visual summaries and activity heatmaps.', undefined, ['heatmap']),
  m('history', 'History & Reviews', 'insight', 'bar-chart', ['history'], 'A timeline of what happened, with reviews.', undefined, ['timeline', 'activity']),
  m('travel', 'Travel & Hosting', 'insight', 'plane', ['travel'], 'Trips, itineraries, packing and parties.', 'travel', ['trips', 'packing']),
  m('spreadsheets', 'Spreadsheets', 'studio', 'file-spreadsheet', ['spreadsheets'], 'Workbooks with formulas and live data.', 'spreadsheets', ['excel', 'cells']),
  m('presentations', 'Presentations', 'studio', 'presentation', ['presentations'], 'Slide decks with an editor and presenter view.', 'presentations', ['slides']),
  m('whiteboard', 'Whiteboard Canvas', 'studio', 'pen', ['whiteboard'], 'A free canvas with shapes, notes and connectors.', 'whiteboard', ['canvas', 'drawing']),
  m('game_dev', 'Game Dev Studio', 'studio', 'gamepad', ['game_dev'], 'Game design documents, entities and balancing.', 'game_dev', ['game design']),
  m('code_studio', 'Code Sandbox', 'studio', 'code', ['code_studio'], 'Write and run code with tests and output.', 'code_studio', ['code', 'editor']),
  m('photo_studio', 'Camera & Photos', 'studio', 'camera', ['photo_studio'], 'Photo library and non-destructive editing.', 'photo_studio', ['photos']),
  m('scanner', 'Note Scanner & OCR', 'studio', 'scan', ['scanner'], 'Scan documents, review them and extract text.', 'scanner', ['ocr', 'document scanner']),
  m('pdf_studio', 'PDF Reader & Editor', 'studio', 'file-text', ['pdf_studio'], 'Read, annotate and edit PDFs.', 'pdf_studio', ['pdf']),
  m('files', 'Universal Files', 'studio', 'folder', ['files'], 'Browse and search every stored file.', 'files', ['documents', 'attachments']),
  m('calculator', 'Calculator & Graph', 'studio', 'calculator', ['calculator'], 'Calculators, unit conversion and graphs.', 'calculator', ['math', 'graph']),
  m('home', 'Home', 'overview', 'home', ['home'], 'A dashboard of what matters now across the planner.', undefined, ['dashboard']),
  m('quick_glance', 'Quick Glance', 'overview', 'zap', ['quick_glance'], 'A compact summary with quick actions.', 'quick_glance', ['glance', 'summary']),
  m('all_in_one', 'All-in-One Scroll', 'overview', 'layers', ['all_in_one'], 'Selected planning surfaces in one scrolling page.', undefined, ['all in one']),
  m('spaces', 'Custom Spaces', 'overview', 'layers', ['spaces'], 'Spaces that gather notes and checklists for a context.', undefined, ['spaces']),
  m('rituals', 'Rituals & Contexts', 'overview', 'layout-dashboard', ['rituals'], 'Guided rituals and context modes.', undefined, ['contexts']),
  m('custom_tab', 'Custom Tabs', 'overview', 'layout-dashboard', ['custom_tab'], 'Your own tabs built from widgets and actions.', undefined, ['custom tab', 'widgets']),
  m('settings', 'Settings', 'system', 'settings', ['settings'], 'Configure Planaday: appearance, layouts, modules, connections and data.', undefined, ['preferences', 'options']),
  m('guide', 'Guide & Help', 'system', 'help', ['guide'], 'How Planaday works, by topic.', undefined, ['help']),
  m('trash', 'Trash', 'system', 'trash', ['trash'], 'Deleted items kept for 30 days, to restore or remove.', undefined, ['deleted']),
] as const;

const BY_ID = new Map<LayoutModuleId, LayoutModuleDefinition>(LAYOUT_MODULES.map(module => [module.id, module]));
const BY_VIEW = new Map<NavView, LayoutModuleDefinition>();
for (const module of LAYOUT_MODULES) for (const view of module.views) BY_VIEW.set(view, module);

export function layoutModule(id: LayoutModuleId): LayoutModuleDefinition {
  const found = BY_ID.get(id);
  if (!found) throw new Error(`Unknown layout module ${id}`);
  return found;
}

export function isLayoutModuleId(id: unknown): id is LayoutModuleId {
  return typeof id === 'string' && BY_ID.has(id as LayoutModuleId);
}

/** The layout module that presents a routed view. Every view has one (tests/layoutPreferences24.test.ts). */
export function layoutModuleForView(view: NavView): LayoutModuleDefinition {
  return BY_VIEW.get(view) ?? BY_ID.get('home')!;
}

export function layoutModulesInCategory(category: LayoutCategoryId): LayoutModuleDefinition[] {
  return LAYOUT_MODULES.filter(module => module.category === category);
}

export function layoutCategory(id: LayoutCategoryId): LayoutCategory {
  return LAYOUT_CATEGORIES.find(category => category.id === id) ?? LAYOUT_CATEGORIES[0];
}

/** Searches modules by label, purpose and aliases (case-insensitive, every word must match). */
export function searchLayoutModules(query: string): LayoutModuleDefinition[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [...LAYOUT_MODULES];
  return LAYOUT_MODULES.filter(module => {
    const haystack = [module.label, module.purpose, module.id, ...(module.aliases ?? []), layoutCategory(module.category).label]
      .join(' ').toLowerCase();
    return words.every(word => haystack.includes(word));
  });
}
