// Prompt 2.4 (UX-24-L1–L15, UX-24-C5): the presentation registry behind the Layout Explorer.
//
// One authoritative ledger of how every layout module looks and works in each of the seven presentation modes. The
// comparison text is assembled from what the app actually registers: the Phone matrix (src/core/phoneModeMatrix.ts),
// the action, widget, settings and surface registries, the Simple feature rules (src/core/interfaceMode.ts), the Game
// Menu live summaries and the module frames ModuleStage draws. A module's own facts (what its screen holds, how you
// create and edit) are written once below. tests/layoutExplorer24.test.ts checks that every module has every aspect in
// every mode, that no two modules share a description, and that every action, widget and summary the text claims
// exists.
//
// Nothing here is computed when the module loads. In the production bundle this file sits in the studioShared chunk,
// which is evaluated while appCore is still initialising, so every derived value is built on first use (the 5.0.14
// and 15e90c4 circular-chunk lesson).

import { PHONE_MODULE_MATRIX, type PhoneLayoutPattern } from '../phoneModeMatrix';
import { ADVANCED_FEATURE_CATALOG } from '../interfaceMode';
import { presentationModeDefinition, PRESENTATION_MODES, type PresentationModeId } from '../presentationMode';
import { LAYOUT_MODULES, layoutCategory, layoutModule, type LayoutModuleDefinition, type LayoutModuleId } from '../layout/layoutModules';
import { MODULES_WITH_SUMMARIES } from '../layout/moduleSummaries';
import { ACTION_REGISTRY, type ActionDefinition } from './actionRegistry';
import { settingsForModule } from './settingsRegistry';
import { surfaceForModule } from './moduleSurfaces';
import { WIDGET_REGISTRY } from './widgetRegistry';
import type { AdvancedFeatureKey, NavView } from '../types';
import { REDESIGN_STATUSES, redesignEntry, type LedgerMode } from './redesignCoverage';

// ── Mode profiles (UX-24-L1) ───────────────────────────────────────────────────────────────────────────────────────

export type ComparisonGroup =
  | 'navigation' | 'density' | 'settings' | 'panels' | 'widgets' | 'editing' | 'customization' | 'accessibility'
  | 'devices' | 'input' | 'shortcuts';

export const COMPARISON_GROUPS: readonly { id: ComparisonGroup; label: string }[] = [
  { id: 'navigation', label: 'Navigation' },
  { id: 'density', label: 'Visual density' },
  { id: 'settings', label: 'Settings visibility' },
  { id: 'panels', label: 'Available panels' },
  { id: 'widgets', label: 'Widget support' },
  { id: 'editing', label: 'Editing experience' },
  { id: 'customization', label: 'Customization' },
  { id: 'accessibility', label: 'Accessibility' },
  { id: 'devices', label: 'Device suitability' },
  { id: 'input', label: 'Input method' },
  { id: 'shortcuts', label: 'Available shortcuts' },
];

export interface ModeProfile {
  id: PresentationModeId;
  purpose: string;
  philosophy: string;
  navigation: string;
  density: 'Low' | 'Medium' | 'High' | 'Adjustable';
  devices: string;
  input: string;
  settingsVisibility: string;
  customization: string;
  strengths: readonly string[];
  tradeoffs: readonly string[];
  /** Searchable capability words that are true of the mode. */
  tags: readonly string[];
  /** The prompt that delivers a planned mode. */
  plannedFor?: string;
}

export const MODE_PROFILES: Readonly<Record<PresentationModeId, ModeProfile>> = {
  simple: {
    id: 'simple',
    purpose: 'The essential daily planner with the fewest controls on screen.',
    philosophy: 'Show the six core planning modules and their essential controls; everything else is switched on only when you ask for it.',
    navigation: 'A sidebar on wide windows and a menu drawer on narrow ones, listing Calendar, Today, Notes, Tasks, Chores and Diary plus anything you switch on.',
    density: 'Low',
    devices: 'Any device, for anyone who wants less on screen.',
    input: 'Touch, mouse and keyboard; the app-wide keyboard shortcuts still work.',
    settingsVisibility: 'Advanced controls inside modules are hidden until you switch them back on, one feature at a time, in Presentation modes.',
    customization: 'Switch individual advanced features back on; choose module presets and visible controls in Module layouts.',
    strengths: ['Fewest decisions on screen', 'Core planning is one tap away', 'Nothing is lost: hidden features return when switched on'],
    tradeoffs: ['Studios, the lab and other modules are hidden until switched on', 'Detailed filters and analytics are hidden in the core modules'],
    tags: ['simple', 'essential', 'minimal clutter', 'fewest controls', 'beginner', 'reduced'],
  },
  advanced: {
    id: 'advanced',
    purpose: 'Every module and every detailed control, arranged for the size of the window.',
    philosophy: 'The complete planner: nothing is hidden, and each screen adapts from phone width to a wide desktop.',
    navigation: 'A collapsible module sidebar on wide windows and a menu drawer on narrow ones; each module keeps its own tabs.',
    density: 'High',
    devices: 'Desktops, laptops and tablets; it also adapts to phones.',
    input: 'Mouse and keyboard first, with touch supported; the app-wide shortcuts (search, capture, command palette, undo) work everywhere.',
    settingsVisibility: 'Module settings open from each module’s Settings button and from the Settings Center; every detailed control is on screen.',
    customization: 'Module presets, visible controls, control placement and per-module layouts in Module layouts; theme and density in Appearance.',
    strengths: ['Every feature visible without switching anything on', 'Detailed filters, statistics and tools', 'Adapts to any window size'],
    tradeoffs: ['The busiest screens', 'More to learn before everything is familiar'],
    tags: ['advanced', 'detailed', 'all features', 'full controls', 'statistics', 'filters'],
  },
  phone: {
    id: 'phone',
    purpose: 'Everything in Advanced, arranged for one hand on a phone.',
    philosophy: 'One column, one task at a time: lists first, details on their own screen, forms in sheets, and system Back always works.',
    navigation: 'Bottom navigation with your chosen tabs, a More menu for the rest, and the system Back gesture through screens, sheets and dialogs.',
    density: 'Medium',
    devices: 'Phones and narrow windows; the Android app recommends it on phones.',
    input: 'Touch first, with large targets, sheets and swipe; Back closes the top sheet or screen.',
    settingsVisibility: 'Module settings open in a sheet or the Settings Center; secondary filters sit under Sort & filter disclosures.',
    customization: 'Bottom navigation tabs, module presets, visible controls and per-module layouts.',
    strengths: ['Comfortable with one hand', 'No sideways scrolling of the page', 'Primary action always in reach'],
    tradeoffs: ['One screen at a time: no side-by-side panes', 'Secondary tools are one tap further away'],
    tags: ['phone', 'mobile', 'touch', 'one hand', 'bottom navigation', 'sheets', 'back gesture', 'android'],
  },
  game_menu: {
    id: 'game_menu',
    purpose: 'Everything in Advanced as a menu of large tiles you move through.',
    philosophy: 'Choose before you dive in: categories, tiles with live summaries, a details panel and quick actions, then the module itself.',
    navigation: 'A menu hub with categories and favorites; select a tile to see its details and quick actions, open it, and press Escape, Back or the controller’s B button to return to the menu.',
    density: 'Adjustable',
    devices: 'TVs, tablets, large touch screens and desktops used with a controller or arrow keys.',
    input: 'Arrow keys, Tab, Enter or Space and Escape; a standard game controller (D-pad or stick, A to open, B to go back, shoulder buttons to change category); touch and mouse.',
    settingsVisibility: 'The details panel links to each module’s layout and settings; module screens keep their own Settings buttons.',
    customization: 'Favorites, menu orientation (grid, list or strip), density, labels, tile size, accent, quick actions and transitions in Game Menu options.',
    strengths: ['Large, readable targets', 'Live summaries before opening a module', 'Works from a sofa with a controller'],
    tradeoffs: ['One more step before a module opens', 'Inside a module the screen is the Advanced one'],
    tags: ['game menu', 'menu', 'tiles', 'controller', 'gamepad', 'arrow keys', 'directional', 'tv', 'large menus', 'live summaries', 'favorites'],
  },
  computer: {
    id: 'computer',
    purpose: 'Everything in Advanced as a desktop workspace for working across modules.',
    philosophy: 'Keep context visible: a module sidebar, tabs for open modules, an inspector and a status bar around the module you are using.',
    navigation: 'A resizable module sidebar (left or right) with pinned modules and a filter, tabs for open modules, and context menus on modules and tabs.',
    density: 'High',
    devices: 'Desktops and laptops at 1024 px and wider; narrower windows turn the inspector and then the sidebar into overlays.',
    input: 'Keyboard and mouse: arrow keys, Home, End and Delete on tabs, Shift+F10 or the menu key for context menus, keyboard resizing of panes, middle-click to close a tab.',
    settingsVisibility: 'Module settings and layout are in each module’s context menu; the status bar shows the module’s layout.',
    customization: 'Sidebar side, width and collapsed state, pinned modules, tabs, inspector widget and width, toolbar, status bar, density and a landing page in Computer options.',
    strengths: ['Several modules a click away in tabs', 'Inspector widgets beside the work', 'Fast keyboard navigation'],
    tradeoffs: ['Needs a wide window to show everything at once', 'Only one module is on screen at a time, so two editors never change one record'],
    tags: ['computer', 'desktop', 'workspace', 'tabs', 'sidebar', 'inspector', 'status bar', 'multitasking', 'keyboard', 'context menu', 'panes', 'multiple panes'],
  },
  minimalist: {
    id: 'minimalist',
    purpose: 'Layered navigation through nested menus you define.',
    philosophy: 'One level at a time: you decide the hierarchy, and each level shows only its next choices.',
    navigation: 'Nested menus you arrange, such as Household › Rooms › Kitchen › Chores.',
    density: 'Low',
    devices: 'Any device.',
    input: 'Touch, keyboard and controller.',
    settingsVisibility: 'Planned.',
    customization: 'Planned: you will define the menu hierarchy.',
    strengths: ['Planned'],
    tradeoffs: ['Not available yet'],
    tags: ['minimalist', 'nested menus', 'hierarchy'],
    plannedFor: 'Prompt 2.5',
  },
  custom: {
    id: 'custom',
    purpose: 'A workspace you arrange yourself from widgets, panels and controls.',
    philosophy: 'Your layout: place, size and group the pieces of each module where you want them.',
    navigation: 'Planned: navigation you place yourself.',
    density: 'Adjustable',
    devices: 'Any device.',
    input: 'Planned.',
    settingsVisibility: 'Planned.',
    customization: 'Planned: free arrangement of widgets, panels and controls.',
    strengths: ['Planned'],
    tradeoffs: ['Not available yet'],
    tags: ['custom', 'arrange', 'free layout', 'widgets'],
    plannedFor: 'Prompt 2.6',
  },
};

// ── Module facts ───────────────────────────────────────────────────────────────────────────────────────────────────

export type WorkPattern = 'dashboard' | 'list' | 'list-detail' | 'calendar' | 'editor' | 'canvas' | 'board' | 'player' | 'tool' | 'reader' | 'settings';

interface ModuleFacts {
  /** What the Advanced screen holds. */
  screen: string;
  /** How you create and edit. */
  create: string;
  pattern: WorkPattern;
  /** Tabs or sections inside the module. */
  sections?: string;
  /** A service the module needs. */
  needs?: string;
  /** Searchable capability words that are true of the module. */
  tags?: readonly string[];
}

const f = (pattern: WorkPattern, screen: string, create: string, extra: Partial<ModuleFacts> = {}): ModuleFacts => ({ pattern, screen, create, ...extra });

const MODULE_FACTS: Readonly<Record<LayoutModuleId, ModuleFacts>> = {
  today: f('dashboard', 'an open-book day spread: the timeline of events and tasks on one page, top tasks, quick capture, daily notes, the journal and widgets on the other', 'Quick capture and Add to Today add tasks, events and notes; items open from the timeline', { tags: ['timeline', 'daily notes', 'journal', 'top tasks'] }),
  calendar: f('calendar', 'the Flow Calendar with Timeline, Month and Agenda views, a 1 to 30 day range, quick templates, search and filters, calendar layers and a drag tray of unscheduled items', 'New Event or a day’s + button opens the event editor; an event opens in a focused event sheet', { sections: 'Timeline, Month and Agenda', tags: ['agenda', 'timeline', 'month view', 'calendar layers', 'events', 'templates'] }),
  planner: f('tool', 'paper-style week, month and year spreads you write on, with period navigation', 'you write directly on the spread; linked items open their records', { sections: 'Week, Month and Year', tags: ['paper', 'spreads', 'week', 'month', 'year'] }),
  task_calendar: f('tool', 'time-blocking rules, context chips and a quick-schedule form that places tasks into time slots by estimate', 'pick a task, a context and an estimate, then Schedule', { tags: ['time blocking', 'schedule tasks', 'estimates'] }),
  tasks: f('list', 'task lists for the inbox, today and upcoming with a summary, quick add and filters, plus a board view, live timers and energy filters', 'New task opens the task editor; completing a task can open a short completion review', { sections: 'Inbox, Today and Upcoming', tags: ['inbox', 'board view', 'task timers', 'priority', 'energy', 'filters'] }),
  projects: f('list-detail', 'the project list beside the open project: progress, milestones, linked Planaday records and custom record types', 'type a title, pick a template and Create Project; milestones and links are edited in place', { tags: ['milestones', 'custom records', 'progress', 'two panes'] }),
  goals: f('list', 'goal cards with targets, milestones and progress, with sort and filter', 'New goal opens the goal editor; milestones are checked off on the card', { tags: ['targets', 'milestones', 'progress'] }),
  habits: f('list', 'daily habit check-ins with streaks, and ordered routines with a routine builder', 'New habit and the routine builder; a check-in is one tap', { tags: ['streaks', 'routines', 'check-ins'] }),
  digital_planner: f('canvas', 'a ring-bound planner book with page tabs and a page editor to write and draw on', 'add pages and write on them; ring count and paper are set per book', { tags: ['planner book', 'pages', 'handwriting'] }),
  kanban: f('board', 'boards of columns and cards, with List and Table views as alternatives', 'type a card title in a column to add it; move cards between columns', { sections: 'Board, List and Table', tags: ['columns', 'cards', 'board', 'workflow'] }),
  chores: f('list', 'due chores grouped by room with completion, room health (how fresh each room is), sort and filter, and statistics', 'New chore opens the chore editor with searchable rooms; completing, rescheduling and history open from the chore', { tags: ['rooms', 'room health', 'due chores', 'freshness', 'cleaning'] }),
  household: f('list', 'household members with fairness cards showing each person’s share of the load', 'Add member; load weights and multipliers are edited per member', { tags: ['fairness', 'members', 'load'] }),
  people: f('list', 'relationship cards with keep-in-touch reminders, gift ideas and gift budgets', 'Add person; gifts and reminders are added on the person’s card', { tags: ['contacts', 'gifts', 'keep in touch'] }),
  home_assets: f('list', 'storage, assets, vehicles, pets and plants as cards with care and maintenance history', 'each card group has its own short entry row; services and care are logged on the card', { tags: ['maintenance', 'vehicles', 'pets', 'plants', 'storage'] }),
  shared: f('list', 'shared family items, your sharing, invitations and activity in hub sections', 'share an item from its own module; invitations are answered here', { needs: 'a signed-in Planaday server account to share between people', tags: ['family', 'invitations', 'sharing'] }),
  time_suite: f('tool', 'clock tabs for Alarms, Clock (world clocks), Timers, Stopwatch with a lap ledger, and Focus sessions', 'New alarm and timer forms; an alarm opens in its edit sheet; the stopwatch records laps', { sections: 'Alarms, Clock, Timers, Stopwatch and Focus', tags: ['alarms', 'timers', 'stopwatch', 'laps', 'focus', 'world clock'] }),
  countdown: f('list', 'the Countdowns tab of Life Events: days left to each date that matters', 'New countdown opens its editor', { tags: ['days left', 'countdowns'] }),
  events: f('list', 'birthdays, anniversaries and other occasions by month, with categories and countdowns', 'Add occasion with month, day and an optional birth year; an occasion opens in its editor', { sections: 'Occasions and Countdowns', tags: ['birthdays', 'anniversaries', 'occasions'] }),
  music: f('player', 'your Navidrome library (playlists, artists, albums and songs) with search, downloads and the player with its queue and Now Playing', 'playlists are made and edited in the library; songs are queued from their row menus', { needs: 'a connected Navidrome music server', tags: ['queue', 'now playing', 'playlists', 'artists', 'albums', 'downloads', 'player'] }),
  notes: f('list-detail', 'notes in notebooks with daily and period notes and the knowledge graph, the note list beside the open note', 'New note opens a note in the editor; notebooks filter the list', { sections: 'All, Daily, Period and Graph', tags: ['notebooks', 'knowledge graph', 'daily notes', 'two panes', 'editor'] }),
  thoughts: f('list', 'a capture box, writing prompts and your captured thoughts to sort, organize and review', 'type in the capture box; an open thought shows on its own', { tags: ['capture', 'ideas', 'inbox', 'prompts'] }),
  diary: f('editor', 'the day’s entry editor with mood, energy and wellness trackers, a prompt deck, charts and a 28-day heatmap', 'write the day’s entry; trackers save when you leave their field', { tags: ['journal', 'mood', 'trackers', 'heatmap'] }),
  book_writing: f('editor', 'book sections with chapters, structure and word goals, and the chapter editor', 'Add chapter, then write; titles and word goals save once when you leave the field', { tags: ['chapters', 'word goals', 'manuscript'] }),
  learning: f('list', 'the spaced review deck and a media shelf, with a daily card limit', 'add a card with a question and answer, then review it in study sessions', { tags: ['flashcards', 'spaced repetition', 'study'] }),
  media: f('list', 'a shelf of books, films, games and hobby projects with status filters', 'add an item to the shelf and set its status', { tags: ['books', 'films', 'games', 'watchlist'] }),
  finance: f('dashboard', 'balances, bills, budget envelopes, expenses and the wishlist, with sort and filter', 'New expense, and bill, envelope and wishlist editors', { tags: ['budget', 'bills', 'envelopes', 'expenses', 'wishlist'] }),
  receipts: f('tool', 'receipt capture and import in five stages, line review, the purchase history and the product catalog', 'capture or import a receipt, review its lines, then confirm', { tags: ['scan receipt', 'purchase history', 'catalog'] }),
  pantry: f('list', 'pantry lots by zone, category and expiry, with par levels', 'Add item opens the lot editor', { tags: ['inventory', 'expiry', 'par levels', 'zones'] }),
  shopping: f('list', 'shopping lists by store with fast item entry, quantities and prices, sort and filter', 'Add item; items are checked off in place and edited in the item editor', { tags: ['shopping list', 'stores', 'groceries', 'check off'] }),
  meals: f('list', 'meals planned by day across the week, the food log and food insights', 'Log meal from either tab, or plan a meal into a day slot', { sections: 'Plan and Log', tags: ['meal plan', 'food log', 'week'] }),
  recipes: f('list-detail', 'the recipe library and recipe cards with ingredients and a focused cooking mode', 'Import / New Recipe; servings and times are edited on the recipe card', { tags: ['ingredients', 'cooking mode', 'library'] }),
  smart_home: f('dashboard', 'Home Assistant controls grouped by domain, with scenes and sections', 'controls act on your devices directly; the connection is set in the module’s settings', { needs: 'a Home Assistant connection', tags: ['home assistant', 'lights', 'scenes', 'devices'] }),
  automations: f('list', 'when–if–then rules with starter templates and run history', 'New rule opens the rule editor with its trigger, condition and action', { tags: ['rules', 'triggers', 'templates'] }),
  ai_assistant: f('reader', 'provider settings and the chat with a local or bring-your-own-key assistant', 'type a prompt to ask; endpoints and models are set once', { needs: 'a local or bring-your-own-key AI provider', tags: ['chat', 'ollama', 'assistant'] }),
  lab: f('tool', 'laboratory sections for samples, inventory, instruments, quality control, shifts and reports, with overview counts', 'each section has its own entry forms with validated quantities and intervals', { tags: ['samples', 'inventory', 'instruments', 'quality control', 'shifts', 'laboratory'] }),
  health: f('dashboard', 'medications with supply and refill alerts, wellness logs, workouts and trends', 'Add medication opens the medication editor; logs are added in place', { tags: ['medications', 'refills', 'workouts', 'wellness'] }),
  reports: f('dashboard', 'metrics and reports by period with drill-down, focus analysis, the laboratory report and a summary digest', 'reports are read-only: choose a period and filters', { tags: ['analytics', 'drill-down', 'digest'] }),
  insights: f('dashboard', 'visual summaries and an activity heatmap over a chosen range', 'read-only: choose a range', { tags: ['heatmap', 'summaries'] }),
  history: f('list', 'a timeline of what happened with event reviews, chore punctuality and focus history', 'reviews are written on past events', { tags: ['timeline', 'reviews', 'punctuality'] }),
  travel: f('list', 'trips with itineraries and packing lists, and parties with RSVPs', 'Plan trip; packing items and RSVPs are entered in place', { tags: ['trips', 'packing', 'parties', 'rsvp'] }),
  spreadsheets: f('tool', 'workbooks with formulas, live data pulls and the cell grid', 'create a workbook from a template, then edit cells in the grid', { tags: ['formulas', 'cells', 'workbooks', 'grid'] }),
  presentations: f('canvas', 'slide decks with a slide list, element tools, the slide canvas, speaker notes and an inspector, and a presenter view', 'New Deck, then add slides and edit elements on the canvas', { tags: ['slides', 'presenter view', 'speaker notes', 'inspector'] }),
  whiteboard: f('canvas', 'a free canvas with shapes, notes and connectors and a tool palette', 'New Board, then place shapes and notes with the tools', { tags: ['canvas', 'shapes', 'connectors', 'drawing'] }),
  game_dev: f('tool', 'game design documents with entities, stats and balancing in design sections', 'add entities and edit their stats and balancing values', { tags: ['game design', 'entities', 'balancing'] }),
  code_studio: f('tool', 'a project picker, the code editor and test output', 'New Project, then write code and run it with its tests', { tags: ['code editor', 'tests', 'output'] }),
  photo_studio: f('tool', 'the photo library and a non-destructive editor', 'capture or import photos, then edit them without changing the original', { tags: ['photos', 'editing', 'library'] }),
  scanner: f('tool', 'document capture, page review and text extraction (OCR)', 'Camera Capture or import, review the pages, then extract text', { tags: ['ocr', 'scan', 'documents'] }),
  pdf_studio: f('tool', 'a PDF reader with annotation and editing tools', 'open a PDF, annotate or edit it, then save', { tags: ['pdf', 'annotate', 'reader'] }),
  files: f('list', 'every stored file by document category, with search', 'files arrive from the modules that attach them and open from here', { tags: ['documents', 'attachments', 'search files'] }),
  calculator: f('tool', 'calculator modes including unit conversion and graphs, with results that update as you type', 'type numbers; anything that is not a number is refused', { tags: ['math', 'graphs', 'unit conversion'] }),
  home: f('dashboard', 'a dashboard of what matters now: the day summary, upcoming items, timers, countdowns and quick actions', 'quick actions start common tasks', { tags: ['dashboard', 'overview', 'summary'] }),
  quick_glance: f('dashboard', 'a compact summary with quick actions, a clock and your chosen widgets', 'quick actions and a short timer form', { tags: ['glance', 'widgets', 'clock'] }),
  all_in_one: f('dashboard', 'your selected planning surfaces on one scrolling page', 'Add to Today and each surface’s own entry', { tags: ['one page', 'scroll'] }),
  spaces: f('list', 'spaces that gather notes and checklists for a context', 'New space; notes and checklists are edited on the space card', { tags: ['contexts', 'checklists'] }),
  rituals: f('list', 'guided ritual checklists, context modes and the Home layout builder', 'check off ritual steps; rituals and contexts are built here', { tags: ['rituals', 'contexts', 'checklists'] }),
  custom_tab: f('dashboard', 'your own tab of widgets and actions', 'add, edit, move and remove widgets', { tags: ['widgets', 'custom tab'] }),
  settings: f('settings', 'the Settings Center: categories, search, module settings, layouts and the Layout Explorer', 'settings save as you change them', { tags: ['preferences', 'layouts', 'search settings'] }),
  guide: f('reader', 'the guide, one topic at a time', 'read-only', { tags: ['help', 'how to'] }),
  trash: f('list', 'deleted items kept for 30 days, each with Restore and Delete', 'restore an item, or delete it permanently after confirming', { tags: ['restore', 'deleted'] }),
};

// ── Simple-mode availability ───────────────────────────────────────────────────────────────────────────────────────

const SIMPLE_CORE: ReadonlySet<LayoutModuleId> = new Set(['calendar', 'today', 'notes', 'tasks', 'chores', 'diary']);
const ALWAYS_VISIBLE: ReadonlySet<LayoutModuleId> = new Set(['settings', 'trash']);
const STUDIO_AND_LAB: ReadonlySet<LayoutModuleId> = new Set([
  'lab', 'calculator', 'spreadsheets', 'presentations', 'projects', 'game_dev', 'book_writing', 'kanban', 'whiteboard',
  'code_studio', 'photo_studio', 'scanner', 'pdf_studio', 'files', 'digital_planner',
]);
const OWN_FEATURE: Partial<Record<LayoutModuleId, AdvancedFeatureKey>> = {
  automations: 'automations', smart_home: 'smart_home', ai_assistant: 'ai_assistant', music: 'music',
};
/** What Simple hides inside a core module (the advanced features of src/core/interfaceMode.ts). */
const SIMPLE_HIDES: Partial<Record<LayoutModuleId, AdvancedFeatureKey[]>> = {
  calendar: ['advanced_calendar_tools'],
  tasks: ['advanced_task_filters'],
  chores: ['chore_analytics'],
  diary: ['diary_trackers'],
  today: ['independent_daily_notes', 'task_carry_forward'],
};

export interface SimpleAvailability {
  shown: 'always' | 'core' | 'when_switched_on';
  /** The advanced feature that shows the module in Simple. */
  unlockedBy?: AdvancedFeatureKey;
  /** Advanced features hidden inside the module in Simple. */
  hides: AdvancedFeatureKey[];
}

export function simpleAvailability(module: LayoutModuleId): SimpleAvailability {
  if (ALWAYS_VISIBLE.has(module)) return { shown: 'always', hides: [] };
  if (SIMPLE_CORE.has(module)) return { shown: 'core', hides: SIMPLE_HIDES[module] ?? [] };
  if (module === 'shared') return { shown: 'when_switched_on', hides: [] };
  const unlockedBy = OWN_FEATURE[module] ?? (STUDIO_AND_LAB.has(module) ? 'studios_and_lab' : 'extra_modules');
  return { shown: 'when_switched_on', unlockedBy, hides: [] };
}

const featureLabel = (key: AdvancedFeatureKey): string => ADVANCED_FEATURE_CATALOG.find(feature => feature.key === key)?.label ?? key;
const featureDescription = (key: AdvancedFeatureKey): string => ADVANCED_FEATURE_CATALOG.find(feature => feature.key === key)?.description ?? '';

// ── Module frames (UX-24-J7): what a module looks like in Game Menu or Computer when only that module uses it ──────

/** Modes a single module can use on its own, inside another app layout. All delivered modes have a module frame. */
export function moduleLevelModes(): PresentationModeId[] {
  return PRESENTATION_MODES.filter(mode => mode.status === 'delivered').map(mode => mode.id);
}

// ── Comparison entries (UX-24-L3) ──────────────────────────────────────────────────────────────────────────────────

export type AspectId =
  | 'mainScreen' | 'navigation' | 'primaryActions' | 'secondaryActions' | 'hiddenByDefault' | 'settingsAccess'
  | 'createEdit' | 'pattern' | 'widgets' | 'customization' | 'devices' | 'input' | 'differences' | 'tradeoffs'
  | 'availability' | 'status' | 'redesign';

export const ASPECTS: readonly { id: AspectId; label: string; groups: readonly ComparisonGroup[] }[] = [
  { id: 'mainScreen', label: 'Main screen', groups: ['density', 'panels'] },
  { id: 'navigation', label: 'Navigation', groups: ['navigation'] },
  { id: 'primaryActions', label: 'Primary actions', groups: ['shortcuts', 'editing'] },
  { id: 'secondaryActions', label: 'Secondary actions', groups: ['shortcuts'] },
  { id: 'hiddenByDefault', label: 'Hidden by default', groups: ['settings', 'density'] },
  { id: 'settingsAccess', label: 'Detailed settings', groups: ['settings'] },
  { id: 'createEdit', label: 'Creating and editing', groups: ['editing'] },
  { id: 'pattern', label: 'Screen pattern', groups: ['panels', 'density'] },
  { id: 'widgets', label: 'Widgets and information panels', groups: ['widgets', 'panels'] },
  { id: 'customization', label: 'Customization', groups: ['customization'] },
  { id: 'devices', label: 'Recommended devices', groups: ['devices'] },
  { id: 'input', label: 'Keyboard, touch, mouse and controller', groups: ['input', 'accessibility', 'shortcuts'] },
  { id: 'differences', label: 'Differences from other layouts', groups: ['navigation', 'panels'] },
  { id: 'tradeoffs', label: 'Workflow tradeoffs', groups: ['devices', 'editing'] },
  { id: 'availability', label: 'Features and limitations', groups: ['settings', 'accessibility'] },
  { id: 'status', label: 'Implementation status', groups: [] },
  // Prompt 2.4.1: whether this module has been redesigned for this layout yet (redesignCoverage.ts), kept apart from
  // whether the layout itself exists, so an available layout is never read as a finished redesign.
  { id: 'redesign', label: 'Redesign status', groups: [] },
];

export type ImplementationStatus = 'delivered' | 'delivered_frame' | 'hidden_in_simple' | 'planned';

export interface ComparisonEntry {
  module: LayoutModuleId;
  mode: PresentationModeId;
  status: ImplementationStatus;
  /** A one-line headline for the matrix cell. */
  headline: string;
  aspects: Record<AspectId, string>;
  /** Searchable capability words that are true of this module in this mode. */
  tags: string[];
  /** Registered action IDs the entry names. */
  actions: string[];
  /** Registered widget IDs the entry names. */
  widgets: string[];
}

/** The first phrase of a module's screen description, for the one-line matrix headline: "Flow Calendar". */
function screenGist(screen: string): string {
  const first = screen.split(/[:;,(]| with | beside | for the | of the /)[0].trim().replace(/^(?:the|a|an)s+/i, '');
  const short = first.length > 48 ? `${first.slice(0, 46).replace(/s+S*$/, '')}…` : first;
  return short.charAt(0).toUpperCase() + short.slice(1);
}

const PATTERN_TEXT: Record<WorkPattern, string> = {
  dashboard: 'a dashboard of cards and summary tiles',
  list: 'a list of records with their actions',
  'list-detail': 'a list with the open item beside it',
  calendar: 'a calendar canvas with switchable views',
  editor: 'a writing surface with its tools',
  canvas: 'a free canvas with a tool palette',
  board: 'columns of cards',
  player: 'a library with a player',
  tool: 'a professional tool with its panes',
  reader: 'a readable column',
  settings: 'categories with one page of settings at a time',
};

const PHONE_PATTERN_TEXT: Record<PhoneLayoutPattern, string> = {
  list: 'records as full-width cards in one column, toolbars and chips scrolling sideways and forms in sheets',
  dashboard: 'summary tiles two across, then stacked sections',
  editor: 'a full-width writing surface with its tools in a scrolling bar',
  reader: 'one readable column',
  tool: 'the tool on a full-screen canvas: panes stack, toolbars scroll and the tool itself pans',
  board: 'board columns scrolling sideways one column at a time',
  calendar: 'the dedicated phone calendar: compact view tabs, a focused event sheet and a primary action in reach',
  clock: 'the dedicated phone clock: tabs, alarm cards and a tap-to-edit sheet',
  music: 'the dedicated phone player: mini player, Now Playing, queue, library rows and an action sheet',
  settings: 'nested settings: a section list, then one section at a time with Back',
};

const DEVICE_HINT: Record<WorkPattern, string> = {
  dashboard: 'a quick look on any screen',
  list: 'long lists are fastest with a keyboard and a mouse',
  'list-detail': 'a wide window shows the list and the open item together',
  calendar: 'a wide window shows the most days at once',
  editor: 'long writing is most comfortable with a keyboard',
  canvas: 'a large screen with a mouse or pen',
  board: 'a wide window shows the most columns',
  player: 'a phone suits listening on the move',
  tool: 'a large screen, keyboard and mouse',
  reader: 'a comfortable reading width on any screen',
  settings: 'a wide window shows the categories and a page together',
};

const PHONE_HEADLINE: Record<PhoneLayoutPattern, string> = {
  list: 'Cards in one column, forms in sheets',
  dashboard: 'Tiles two across, sections stacked',
  editor: 'Full-width writing surface',
  reader: 'One readable column',
  tool: 'Full-screen tool, panes stacked',
  board: 'Board columns one at a time',
  calendar: 'Dedicated phone calendar',
  clock: 'Dedicated phone clock',
  music: 'Dedicated phone player',
  settings: 'Nested settings with Back',
};

/** “Notes’ list”, “Today’s plan”. */
const possessive = (label: string): string => (/s$/i.test(label) ? `${label}’` : `${label}’s`);

let actionsByModule: Map<LayoutModuleId, ActionDefinition[]> | null = null;
function moduleActions(module: LayoutModuleId): ActionDefinition[] {
  if (!actionsByModule) {
    actionsByModule = new Map();
    for (const action of ACTION_REGISTRY) {
      const list = actionsByModule.get(action.module) ?? [];
      list.push(action);
      actionsByModule.set(action.module, list);
    }
  }
  return actionsByModule.get(module) ?? [];
}

const list = (items: string[], empty = 'none'): string => {
  if (!items.length) return empty;
  if (items.length === 1) return items[0];
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
};

const sentence = (text: string): string => {
  const trimmed = text.trim();
  if (!trimmed) return trimmed;
  const first = trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
  return /[.!?]$/.test(first) ? first : `${first}.`;
};

function phoneEntries(module: LayoutModuleDefinition) {
  return module.views.map(view => ({ view, entry: PHONE_MODULE_MATRIX[view as NavView] })).filter(item => Boolean(item.entry));
}

function phoneScope(module: LayoutModuleDefinition): string {
  const scopes = Array.from(new Set(phoneEntries(module).map(item => item.entry.scope.replace(/\s*\(2\.\d\)/g, ''))));
  return scopes.join('; ');
}

/** Prompt 2.4: the purpose-designed Phone screen of the module's views, if any. */
function phoneRedesign(module: LayoutModuleDefinition): string | undefined {
  return phoneEntries(module).map(item => item.entry.redesign).find(Boolean);
}

function phoneRedesignHeadline(module: LayoutModuleDefinition): string | undefined {
  return phoneEntries(module).map(item => item.entry.redesignHeadline).find(Boolean);
}

function phonePattern(module: LayoutModuleDefinition): PhoneLayoutPattern {
  return phoneEntries(module)[0]?.entry.layout ?? 'list';
}

function phoneHasPrimaryAction(module: LayoutModuleDefinition): boolean {
  return phoneEntries(module).some(item => item.entry.primaryAction);
}

function primaryActions(module: LayoutModuleId): ActionDefinition[] {
  return moduleActions(module).filter(action => action.handled && (action.defaultPlacement === 'fab' || action.defaultPlacement === 'header' || action.defaultPlacement === 'primaryToolbar'));
}

function secondaryActions(module: LayoutModuleId): ActionDefinition[] {
  const primary = new Set(primaryActions(module).map(action => action.id));
  return moduleActions(module).filter(action => action.handled && !primary.has(action.id));
}

function moduleWidgets(module: LayoutModuleId) {
  return WIDGET_REGISTRY.filter(widget => widget.module === module);
}

function hiddenElements(module: LayoutModuleId, mode: PresentationModeId): string[] {
  // The default preset is Recommended: detailed and power-tier elements start hidden.
  return surfaceForModule(module, mode).filter(element => element.tier === 'detailed' || element.tier === 'power').map(element => element.label.toLowerCase());
}

function settingsCount(module: LayoutModuleId): number {
  return settingsForModule(module).length;
}

function buildEntry(moduleId: LayoutModuleId, mode: PresentationModeId): ComparisonEntry {
  const module = layoutModule(moduleId);
  const facts = MODULE_FACTS[moduleId];
  const profile = MODE_PROFILES[mode];
  const definition = presentationModeDefinition(mode);
  const category = layoutCategory(module.category).label;
  const label = module.label;
  const primary = primaryActions(moduleId);
  const secondary = secondaryActions(moduleId);
  const widgets = moduleWidgets(moduleId);
  const hidden = hiddenElements(moduleId, mode);
  const arrangeable = surfaceForModule(moduleId, mode).length;
  const nSettings = settingsCount(moduleId);
  const summary = MODULES_WITH_SUMMARIES.has(moduleId);
  const simple = simpleAvailability(moduleId);
  const primaryLabels = primary.map(action => action.label);
  const secondaryLabels = secondary.map(action => action.label);
  const settingsLine = nSettings > 0
    ? `${nSettings} setting${nSettings === 1 ? '' : 's'} on ${possessive(label)} page in Settings › Module settings`
    : `${label} has no settings of its own; app-wide settings apply`;
  const sectionsLine = facts.sections ? ` Inside, its sections are ${facts.sections}.` : '';
  const needsLine = facts.needs ? ` It needs ${facts.needs}.` : '';
  const baseTags = [...(facts.tags ?? []), ...profile.tags, label.toLowerCase(), ...(module.aliases ?? [])];
  const widgetIds = widgets.map(widget => widget.id);
  const actionIds = moduleActions(moduleId).map(action => action.id);

  if (definition.status !== 'delivered') {
    const planned = profile.plannedFor ?? 'a later update';
    const path = mode === 'minimalist'
      ? `nested menus you arrange, for example ${category} › ${label}${facts.sections ? ` › ${facts.sections.split(/,| and /)[0].trim()}` : ''}`
      : `${possessive(label)} pieces (${facts.screen.split(':')[0]}) arranged and sized as you choose`;
    const text = `Planned for ${planned}: ${path}. Not available yet; nothing about it is offered as working.`;
    const aspects = Object.fromEntries(ASPECTS.map(aspect => [aspect.id, aspect.id === 'mainScreen' ? text : aspect.id === 'status' ? `Planned for ${planned}. Not implemented.` : aspect.id === 'redesign' ? redesignText(moduleId, mode) : `Planned for ${planned}.`])) as Record<AspectId, string>;
    return { module: moduleId, mode, status: 'planned', headline: `Planned (${planned})`, aspects, tags: [...baseTags, 'planned'], actions: [], widgets: [] };
  }

  const actionsSentence = (labels: string[], where: string) => (labels.length ? `${list(labels)} ${where}` : `${label} has no registered primary action; you work directly on its screen`);

  let mainScreen = '';
  let navigation = '';
  let primaryText = '';
  let secondaryText = '';
  let hiddenText = '';
  let settingsAccess = '';
  let createEdit = '';
  let pattern = '';
  let widgetText = '';
  let customization = '';
  let devices = '';
  let input = '';
  let differences = '';
  let tradeoffs = '';
  let availability = '';
  let status = '';
  let headline = '';
  const gist = screenGist(facts.screen);
  let entryStatus: ImplementationStatus = 'delivered';
  const tags = [...baseTags];

  switch (mode) {
    case 'simple': {
      if (simple.shown === 'when_switched_on') {
        entryStatus = 'hidden_in_simple';
        const unlock = simple.unlockedBy ? `“${featureLabel(simple.unlockedBy)}”` : 'sharing with a signed-in account or a second family profile';
        mainScreen = `Not in the Simple menu until you turn on ${unlock}${module.moduleId && simple.unlockedBy ? ` and ${label} is switched on in Modules` : ''}. Once on, ${label} shows ${facts.screen}, as in Advanced.`;
        headline = 'Hidden until switched on';
        availability = `Every ${label} feature works once shown; Simple only hides the module from the menu.${needsLine}`;
        differences = `Compared with Advanced, the only difference is that ${label} is not listed until switched on.`;
        tradeoffs = `Keeps the menu short; ${label} is one switch away in Presentation modes.`;
        tags.push('hidden in simple');
      } else {
        const hides = simple.hides.map(featureDescription).filter(Boolean);
        mainScreen = hides.length
          ? `${sentence(facts.screen)} Simple hides some advanced controls: ${hides.map(text => text.replace(/\.$/, '').replace(/^Show /, '').toLowerCase()).join('; ')}.`
          : `${sentence(facts.screen)} Simple shows it as in Advanced.`;
        headline = hides.length ? `${gist}; advanced controls hidden` : simple.shown === 'core' ? `${gist}, as in Advanced` : `${gist}; always available`;
        availability = hides.length
          ? `The hidden controls return one at a time with ${list(simple.hides.map(key => `“${featureLabel(key)}”`))} in Presentation modes; no data is removed.${needsLine}`
          : `Every ${label} feature is available.${needsLine}`;
        differences = hides.length
          ? `Compared with Advanced, ${label} shows fewer controls; the features are still there, only hidden.`
          : `Same screen as Advanced; Simple changes what the menu lists, not ${label}.`;
        tradeoffs = hides.length ? `A calmer ${label}, at the cost of ${simple.hides.map(featureLabel).join(' and ').toLowerCase()} until switched on.` : `No tradeoff inside ${label}.`;
        tags.push(simple.shown === 'core' ? 'core module' : 'always available');
      }
      navigation = `${label} is ${simple.shown === 'when_switched_on' ? 'added to' : 'in'} the short Simple sidebar or menu drawer.${sectionsLine}`;
      primaryText = sentence(actionsSentence(primaryLabels, 'on the module’s own screen, as in Advanced'));
      secondaryText = secondaryLabels.length ? `Also available: ${list(secondaryLabels)}.` : `Everything else is on ${possessive(label)} screen.`;
      hiddenText = simple.hides.length
        ? sentence(`${simple.hides.map(featureDescription).map(text => text.replace(/\.$/, '')).join('; ')}`) + (hidden.length ? ` The Recommended preset also hides ${list(hidden)}.` : '')
        : hidden.length ? sentence(`The Recommended preset hides ${list(hidden)}`) : 'Nothing beyond the module list is hidden.';
      settingsAccess = sentence(settingsLine);
      createEdit = sentence(facts.create);
      pattern = sentence(`${PATTERN_TEXT[facts.pattern]}, with fewer controls`);
      widgetText = widgets.length ? sentence(`${list(widgets.map(widget => widget.label))} can show on Home and Quick Glance`) : `${label} has no registered widgets.`;
      customization = `Choose ${possessive(label)} preset and visible controls in Module layouts; switch advanced features on in Presentation modes.`;
      devices = `Any device; ${DEVICE_HINT[facts.pattern]}.`;
      input = 'Touch, mouse and keyboard with the app-wide shortcuts.';
      status = simple.shown === 'when_switched_on' ? 'Delivered: hidden from the Simple menu until switched on (Prompt 2.1).' : 'Delivered (Prompt 2.1).';
      break;
    }
    case 'advanced': {
      mainScreen = `${sentence(facts.screen)} Every control is on screen and the layout adapts to the window width.`;
      headline = `${gist}, every control`;
      navigation = `Open ${label} from the ${category} group of the sidebar or the menu drawer, or search for it.${sectionsLine}`;
      primaryText = sentence(actionsSentence(primaryLabels, 'in the module’s header or toolbar'));
      secondaryText = secondaryLabels.length ? sentence(`${list(secondaryLabels)} in the module and the command palette`) : 'Everything else is on the module’s screen and in the command palette.';
      hiddenText = hidden.length ? sentence(`With the default Recommended preset, ${list(hidden)} start hidden; the Detailed and Power User presets show them`) : `Nothing is hidden: ${label} shows its whole screen.`;
      settingsAccess = sentence(`${settingsLine}; the module’s Settings button opens the same page`);
      createEdit = sentence(facts.create);
      pattern = sentence(PATTERN_TEXT[facts.pattern]);
      widgetText = widgets.length ? sentence(`${list(widgets.map(widget => widget.label))} for Home, Quick Glance and custom tabs`) : `${label} has no registered widgets.`;
      customization = sentence(`${possessive(label)} preset${arrangeable ? `, ${arrangeable} controls you can show, hide or move` : ''} and its own layout in Module layouts`);
      devices = `Desktops, laptops and tablets; ${DEVICE_HINT[facts.pattern]}.`;
      input = 'Mouse and keyboard first, touch supported; search (/), capture (N), the command palette (Ctrl+K) and undo work here.';
      differences = `The reference layout for ${label}: Phone turns it into ${PHONE_PATTERN_TEXT[phonePattern(module)].split(':')[0]}, and Game Menu and Computer put a menu or a workspace around this same screen, without adding or removing features.`;
      tradeoffs = `Everything at once, so ${label} is at its busiest here.`;
      availability = `Every ${label} feature.${needsLine}`;
      status = 'Delivered.';
      tags.push('every control');
      break;
    }
    case 'phone': {
      const scope = phoneScope(module);
      const phonePat = phonePattern(module);
      const redesign = phoneRedesign(module);
      mainScreen = redesign
        ? `A screen designed for the phone: ${redesign.charAt(0).toLowerCase()}${redesign.slice(1)}.`
        : `${sentence(scope)} Laid out as ${PHONE_PATTERN_TEXT[phonePat]}.`;
      headline = redesign
        ? phoneRedesignHeadline(module) ?? `${gist}: designed for the phone, lists first`
        : `${gist}: ${PHONE_HEADLINE[phonePat].charAt(0).toLowerCase()}${PHONE_HEADLINE[phonePat].slice(1)}`;
      navigation = `Open ${label} from the bottom navigation if it is one of your tabs, otherwise from More; the system Back gesture leaves sheets and screens in order.${sectionsLine}`;
      {
        const floating = phoneHasPrimaryAction(module) ? primary.filter(action => action.defaultPlacement === 'fab') : [];
        const top = primary.filter(action => !floating.includes(action));
        const parts = [
          floating.length ? `${list(floating.map(action => action.label))} as the floating button in reach of your thumb` : '',
          top.length ? `${list(top.map(action => action.label))} at the top of the screen` : '',
        ].filter(Boolean);
        primaryText = parts.length ? sentence(parts.join('; ')) : sentence(actionsSentence([], ''));
      }
      secondaryText = secondaryLabels.length ? `Also in the module’s menus and the command palette: ${list(secondaryLabels)}.` : `Everything else is on ${possessive(label)} screen, one column at a time.`;
      hiddenText = /disclosure/i.test(scope)
        ? `Secondary panels sit under disclosures (${(scope.match(/([A-Z][^;,.]*?) under (?:a )?disclosures?/)?.[1] ?? 'Sort & filter').toLowerCase()})${hidden.length ? `; the Recommended preset also hides ${list(hidden)}` : ''}.`
        : hidden.length ? sentence(`The Recommended preset hides ${list(hidden)}`) : `Nothing is hidden; ${label} stacks its whole screen into one column.`;
      settingsAccess = sentence(`${settingsLine}, opened from the module in a sheet or from Settings`);
      createEdit = /sheet/i.test(scope) ? sentence(`${facts.create}; editors open as sheets with Save and Cancel that stay in reach`) : sentence(facts.create);
      pattern = sentence(PHONE_PATTERN_TEXT[phonePat]);
      widgetText = widgets.length ? sentence(`${list(widgets.map(widget => widget.label))} for Home, Quick Glance and custom tabs, stacked one per row`) : `${label} has no registered widgets.`;
      customization = `Pin ${label} to the bottom navigation; choose its preset and visible controls in Module layouts.`;
      devices = 'Phones and narrow windows.';
      input = `Touch first: large targets${phonePat === 'board' ? ', move buttons in place of dragging' : ''}${/swipe/i.test(scope) ? ', swipe' : ''} and the system Back gesture.`;
      differences = redesign
        ? `Compared with Advanced, ${label} leads with its lists and one-tap actions, and opens each item’s full controls in a sheet; the features are the same.`
        : `Compared with Advanced, ${label} becomes ${PHONE_PATTERN_TEXT[phonePat].split(':')[0]}; the features are the same.`;
      tradeoffs = facts.pattern === 'list-detail' || facts.pattern === 'tool' || facts.pattern === 'canvas'
        ? `One pane at a time: the ${facts.pattern === 'list-detail' ? 'list and the open item are separate screens' : 'panes stack instead of sitting side by side'}.`
        : 'Comfortable with one hand; secondary tools are one tap further away.';
      availability = `Every ${label} feature, as in Advanced.${needsLine}`;
      status = redesign
        ? 'Delivered: a purpose-designed Phone screen (Prompt 2.4).'
        : `Delivered: Phone layout (${phonePat}) with ${scope.split(/[;,]/)[0].toLowerCase()} (Prompts 2.1–2.2); a purpose-designed Phone screen is not built yet.`;
      tags.push(phonePat, ...(phoneHasPrimaryAction(module) ? ['floating button', 'primary action'] : []));
      break;
    }
    case 'game_menu': {
      const quick = moduleActions(moduleId).filter(action => action.controller && action.handled).map(action => action.label);
      entryStatus = 'delivered_frame';
      mainScreen = `A ${label} tile in the ${category} section${summary ? ', with a live summary when there is something to report' : ''}. Selecting it shows its purpose${quick.length ? ` and quick actions (${list(quick)})` : ''}; opening it shows ${facts.screen} under a module bar with Menu and a breadcrumb. Used for ${label} alone, a menu band of large action tiles sits above the same screen.`;
      headline = `${gist} behind a menu tile ${summary ? 'with a live summary' : 'with details'}`;
      navigation = `Move to the ${category} section with the arrow keys, a controller’s shoulder buttons or touch, select ${label}, then Enter or A to open; Escape, Back or B returns to the menu.${sectionsLine}`;
      primaryText = quick.length ? `${list(quick)} as ${quick.length === 1 ? 'a quick action' : 'quick actions'} in ${possessive(label)} details panel and the quick-actions bar, and in the module bar once open.` : sentence(actionsSentence(primaryLabels, 'in the module bar once the module is open'));
      secondaryText = secondaryLabels.length ? sentence(`${list(secondaryLabels)} on ${possessive(label)} own screen`) : `Everything else is on ${possessive(label)} own screen.`;
      hiddenText = `The menu shows ${possessive(label)} tile and details only; its detailed controls appear once it is open${hidden.length ? `, where the Recommended preset hides ${list(hidden)}` : ''}.`;
      settingsAccess = sentence(`The details panel’s Layout and settings button opens ${possessive(label)} page; ${settingsLine.replace(`${label} has`, 'it has')}`);
      createEdit = sentence(`${quick.length ? `${list(quick)} from the menu opens the module and starts it there; ` : ''}${facts.create}`);
      pattern = `Menu, details and quick actions; then ${PATTERN_TEXT[facts.pattern]}.`;
      widgetText = summary
        ? `${possessive(label)} tile carries a live summary${widgets.length ? `; ${list(widgets.map(widget => widget.label))} ${widgets.length === 1 ? 'is a widget' : 'are widgets'} for Home and custom tabs` : ''}.`
        : widgets.length ? `${list(widgets.map(widget => widget.label))} for Home and custom tabs; the tile shows no summary.` : `No summary or widgets for ${label}; the tile shows its name and icon.`;
      customization = `Add ${label} to favorites, choose tile size, labels, orientation and quick actions in Game Menu options.`;
      devices = `TVs, tablets and large screens with a controller, arrow keys or touch; inside ${label}, ${DEVICE_HINT[facts.pattern]}.`;
      input = 'Arrow keys, Tab, Enter or Space and Escape; a controller’s D-pad or stick, A, B and shoulder buttons; touch and mouse. Text fields keep their own arrow keys.';
      differences = `Compared with Advanced, you choose ${label} from a menu before it opens and return to the menu with Back; the ${label} screen itself is the Advanced one.`;
      tradeoffs = `One more step to open ${label}, in exchange for seeing its summary and quick actions first.`;
      availability = `Every ${label} feature, as in Advanced.${needsLine}`;
      status = 'Delivered (Prompt 2.4): the menu, details, quick actions and module bar are new; the module screen inside is the Advanced screen.';
      tags.push('tile', ...(summary ? ['live summary'] : []), ...(quick.length ? ['quick actions'] : []));
      break;
    }
    case 'computer': {
      const inspectorWidgets = widgets.filter(widget => widget.hosts.includes('computer_inspector'));
      entryStatus = 'delivered_frame';
      mainScreen = `${label} opens in a tab beside your other open modules, with the module sidebar, an optional inspector and a status bar showing its layout${summary ? ' and what is due' : ''}. The tab shows ${facts.screen}. Used for ${label} alone, a compact action toolbar and its widgets panel sit beside the same screen.`;
      headline = `${gist} in a workspace tab`;
      navigation = `Open ${label} from the sidebar (pin it to keep it at the top), switch tabs with the arrow keys, close a tab with Delete or a middle click, and use context menus on the module and its tab.${sectionsLine}`;
      primaryText = sentence(actionsSentence(primaryLabels, `on ${possessive(label)} screen in its tab`));
      secondaryText = `Context menus on ${label} and its tab: open, pin, module settings, layout for this module, close, close others and set as the landing page.`;
      hiddenText = hidden.length ? sentence(`With the Recommended preset, ${list(hidden)} start hidden`) : `Nothing inside ${label} is hidden; the inspector and status bar can be turned off.`;
      settingsAccess = sentence(`Module settings and Layout for this module in ${possessive(label)} context menu; ${settingsLine.replace(`${label} has`, 'it has')}`);
      createEdit = sentence(`${facts.create}; only one module is on screen at a time, so two editors never change one record`);
      pattern = `Sidebar, tabs, ${PATTERN_TEXT[facts.pattern]}, an optional inspector and a status bar.`;
      widgetText = inspectorWidgets.length
        ? `The inspector can show ${list(inspectorWidgets.map(widget => widget.label))} next to ${label}, or any other inspector widget.`
        : `The inspector shows any inspector widget (such as Today’s agenda) next to ${label}; ${label} has none of its own.`;
      customization = `Pin ${label}, make it the landing page, and set sidebar side and width, inspector widget and width, density and the status bar in Computer options.`;
      devices = `Desktops and laptops; ${DEVICE_HINT[facts.pattern]}. Below 1180 px the inspector overlays ${label}, below 860 px the sidebar does too.`;
      input = 'Keyboard and mouse: arrow keys, Home, End and Delete on tabs; Shift+F10 for context menus; arrow keys resize panes (Shift for larger steps).';
      differences = `Compared with Advanced, ${label} sits in a tab with the sidebar, inspector and status bar around it; the ${label} screen itself is the Advanced one.`;
      tradeoffs = `Context stays visible, but ${label} gets less width while the sidebar and inspector are open.`;
      availability = `Every ${label} feature, as in Advanced.${needsLine}`;
      status = 'Delivered (Prompt 2.4): the sidebar, tabs, inspector, status bar and context menus are new; the module screen inside is the Advanced screen.';
      tags.push('tabs', 'inspector', 'status bar', ...(inspectorWidgets.length ? ['inspector widget'] : []));
      break;
    }
    default:
      break;
  }

  const aspects: Record<AspectId, string> = {
    mainScreen, navigation, primaryActions: primaryText, secondaryActions: secondaryText, hiddenByDefault: hiddenText,
    settingsAccess, createEdit, pattern, widgets: widgetText, customization, devices, input, differences, tradeoffs,
    availability, status, redesign: redesignText(moduleId, mode),
  };
  return {
    module: moduleId, mode, status: entryStatus, headline, aspects,
    tags: Array.from(new Set(tags.map(tag => tag.toLowerCase()))), actions: actionIds, widgets: widgetIds,
  };
}

const cache = new Map<string, ComparisonEntry>();

/** Prompt 2.4.1: the module's redesign status in this layout, from the per-view coverage ledger. */
export function redesignText(module: LayoutModuleId, mode: PresentationModeId): string {
  const views = LAYOUT_MODULES.find(item => item.id === module)?.views ?? [];
  if (!views.length) return 'Not a routed screen.';
  const entries = views.map(view => redesignEntry(view, mode as LedgerMode));
  const first = entries[0];
  const label = REDESIGN_STATUSES[first.status].label;
  const same = entries.every(entry => entry.status === first.status);
  const where = first.status === 'future' ? '' : ` Redesign batch: Prompt ${first.batch}.`;
  return same
    ? `${label}. ${first.current}${where}`
    : `${entries.map(entry => `${entry.view}: ${REDESIGN_STATUSES[entry.status].label.toLowerCase()}`).join('; ')}.${where}`;
}

/** The comparison of one module in one mode. */
export function comparisonEntry(module: LayoutModuleId, mode: PresentationModeId): ComparisonEntry {
  const key = `${module}::${mode}`;
  let entry = cache.get(key);
  if (!entry) {
    entry = buildEntry(module, mode);
    cache.set(key, entry);
  }
  return entry;
}

export function moduleFacts(module: LayoutModuleId): ModuleFacts {
  return MODULE_FACTS[module];
}

export function hasModuleFacts(module: string): boolean {
  return Object.prototype.hasOwnProperty.call(MODULE_FACTS, module);
}

/** Aspects whose text differs between the given modes for one module (UX-24-L11 “Show differences only”). */
export function differingAspects(module: LayoutModuleId, modes: PresentationModeId[]): AspectId[] {
  const entries = modes.map(mode => comparisonEntry(module, mode));
  return ASPECTS.map(aspect => aspect.id).filter(id => new Set(entries.map(entry => entry.aspects[id])).size > 1);
}

// ── Search (UX-24-L15) ─────────────────────────────────────────────────────────────────────────────────────────────

export interface ComparisonSearchHit {
  module: LayoutModuleId;
  mode: PresentationModeId;
  aspect: AspectId | null;
  text: string;
  score: number;
}

const STOP_WORDS = new Set(['which', 'what', 'layout', 'layouts', 'has', 'have', 'a', 'an', 'the', 'uses', 'use', 'with', 'is', 'does', 'do', 'for', 'of', 'to', 'in', 'and', 'or', 'supports', 'support', 'mode', 'shows', 'show', 'visible', 'emphasizes', 'emphasize', 'me', 'my', 'that', 'most', 'best', 'minimizes', 'minimize']);

/** Words a question uses for a capability the registry names differently. */
const SYNONYMS: Record<string, string[]> = {
  controller: ['controller', 'gamepad'],
  gamepad: ['controller', 'gamepad'],
  panes: ['panes', 'two panes', 'multiple panes', 'inspector'],
  multiple: ['multiple panes', 'two panes'],
  clutter: ['minimal clutter', 'fewest controls', 'hidden'],
  settings: ['settings'],
  rooms: ['rooms', 'room health'],
  queue: ['queue'],
  touch: ['touch', 'one hand'],
  keyboard: ['keyboard', 'arrow keys'],
  tabs: ['tabs'],
};

/** Finds modules and layouts by capability and description, offline and without any AI service. */
export function searchComparisons(query: string, limit = 30): ComparisonSearchHit[] {
  const words = query.toLowerCase().replace(/[?!.,]/g, ' ').split(/\s+/).filter(word => word && !STOP_WORDS.has(word));
  if (!words.length) return [];
  const hits: ComparisonSearchHit[] = [];
  for (const module of LAYOUT_MODULES) {
    const moduleWords = `${module.label} ${module.id} ${(module.aliases ?? []).join(' ')}`.toLowerCase();
    for (const mode of PRESENTATION_MODES) {
      if (mode.status !== 'delivered') continue;
      const entry = comparisonEntry(module.id, mode.id);
      let score = 0;
      let best: { aspect: AspectId | null; text: string; score: number } = { aspect: null, text: entry.headline, score: 0 };
      for (const word of words) {
        const variants = SYNONYMS[word] ?? [word];
        const matchesModule = moduleWords.includes(word);
        const matchesMode = mode.label.toLowerCase().includes(word);
        const matchesTag = entry.tags.some(tag => variants.some(variant => tag.includes(variant)));
        if (matchesModule) score += 3;
        if (matchesMode) score += 2;
        if (matchesTag) score += 2;
        let wordHit = matchesModule || matchesMode || matchesTag;
        for (const aspect of ASPECTS) {
          const text = entry.aspects[aspect.id].toLowerCase();
          if (variants.some(variant => text.includes(variant))) {
            wordHit = true;
            const aspectScore = 1 + (aspect.id === 'mainScreen' ? 0.5 : 0);
            if (aspectScore > best.score) best = { aspect: aspect.id, text: entry.aspects[aspect.id], score: aspectScore };
          }
        }
        if (!wordHit) { score = 0; break; }
        score += 1;
      }
      if (score > 0) hits.push({ module: module.id, mode: mode.id, aspect: best.aspect, text: best.text, score });
    }
  }
  return hits.sort((x, y) => y.score - x.score).slice(0, limit);
}

/** Every module that has a comparison entry. */
export function comparedModules(): LayoutModuleDefinition[] {
  return LAYOUT_MODULES.filter(module => module.id !== 'custom_tab' || hasModuleFacts(module.id));
}
