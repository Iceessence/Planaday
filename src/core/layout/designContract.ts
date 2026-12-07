// Prompt 2.4.1 (Checkpoint B): the design contract of each live presentation and of the composition primitives, as
// data. docs/development-program/DESIGN_SYSTEM.md explains it; the primitives in src/components/Common/compose/ read
// their arrangement from here, and tests/designSystem241.test.tsx keeps the three in step.
//
// A presentation is a way of working, not a skin: each one names who it is for, how input arrives, how dense it is,
// where the primary action and the detail of a record live, how editors and overlays open, what Back does and how
// focus moves. A composition primitive is the arrangement of one kind of work (a list with its detail, an agenda, a
// dashboard, a full-screen editor, a canvas…) and says how that work is arranged in each presentation. Primitives hold
// no feature logic: the module passes its own content, records and actions in.

import type { LiveMode } from '../registry/redesignCoverage';

export type InputModel = 'touch' | 'pointer' | 'spatial' | 'mixed';
export type Density = 'roomy' | 'comfortable' | 'compact' | 'dense';
/** Where the detail of one record appears when the user opens it. */
export type DetailPlacement = 'page' | 'inline' | 'pane' | 'inspector' | 'panel';
/** How a create or edit form opens. */
export type EditorPlacement = 'sheet' | 'focus' | 'dialog' | 'pane' | 'stage';

export interface ModeDesignContract {
  mode: LiveMode;
  /** Who the presentation is for and what it optimizes. */
  intent: string;
  input: InputModel;
  density: Density;
  /** Smallest hit target in logical pixels for primary controls (coarse pointers always get at least 44). */
  touchTarget: number;
  /** Base body text size in pixels before the user's text scale. */
  bodyText: number;
  detail: DetailPlacement;
  editor: EditorPlacement;
  /** Global navigation belongs to the shell; this is what the module's own (local) navigation looks like. */
  localNavigation: string;
  primaryAction: string;
  overlays: string;
  back: string;
  focus: string;
  states: string;
  responsive: string;
  /** How module settings reach a module screen (always hidden by default; see settingsPlacement.ts). */
  settings: string;
  /** How Settings and the recovery links are reached from this presentation's shell, whatever is hidden. */
  recovery: string;
}

export const MODE_CONTRACTS: Readonly<Record<LiveMode, ModeDesignContract>> = {
  simple: {
    mode: 'simple',
    intent: 'Essentials first for people who want calm screens: one task at a time, plain words, the common action obvious and everything else one deliberate step away.',
    input: 'mixed', density: 'roomy', touchTarget: 44, bodyText: 16, detail: 'inline', editor: 'focus',
    localNavigation: 'A short row of named sections at most; deeper features sit behind a single clearly labelled More entry rather than being removed.',
    primaryAction: 'One large labelled button at the top of the content, never an unlabeled icon.',
    overlays: 'Centered dialogs for confirmations only; editing happens in a focused column, not stacked overlays.',
    back: 'Back and Escape close the focused editor or inline detail first, then return to the module start.',
    focus: 'Normal tab order with generous focus rings; no spatial navigation.',
    states: 'Empty states explain the first step in one sentence with the primary action beside it; errors say what to do next in plain words.',
    responsive: 'Single column up to 1024 px, then the same column centered with a reading width of about 760 px; nothing is crowded into side panes.',
    settings: 'Hidden. A module can show a single Settings entry if the user opts in; full settings stay in the Settings Center.',
    recovery: 'The top bar gear, Ctrl+, and the command palette (Ctrl+K), then the recovery links at the Settings Center root.',
  },
  advanced: {
    mode: 'advanced',
    intent: 'The full feature set in the classic sidebar shell for experienced users: everything visible enough to reach quickly, with filters, bulk actions and side-by-side detail on wide screens.',
    input: 'pointer', density: 'comfortable', touchTarget: 36, bodyText: 15, detail: 'pane', editor: 'dialog',
    localNavigation: 'Tabs or a segmented control for the module’s sections, with filters and sorting in a toolbar.',
    primaryAction: 'A labelled primary button in the module toolbar; secondary actions in the same toolbar or its overflow menu.',
    overlays: 'Dialogs for create and edit, popovers and menus for quick choices; sheets only on narrow windows.',
    back: 'Back and Escape close the topmost dialog or menu, then the detail pane, then follow the shell history.',
    focus: 'Tab order follows the visual order; lists support arrow keys where the module already does.',
    states: 'Inline empty states per pane; loading keeps the previous content visible with a progress line; errors stay next to what failed.',
    responsive: 'Two panes from 760 px of module width; below that the detail opens as its own page with Back and the change is stated, never a silent switch.',
    settings: 'Hidden by default; the user may place chosen settings in the toolbar, a menu, a sheet, a tab, a sidebar or a panel.',
    recovery: 'The top bar gear, Ctrl+, the command palette and the sidebar entry unless hidden, then the Settings Center root links.',
  },
  phone: {
    mode: 'phone',
    intent: 'One-handed touch use on a phone: the thing you came to do within thumb reach, one record at a time, and nothing that needs a mouse or sideways scrolling.',
    input: 'touch', density: 'compact', touchTarget: 48, bodyText: 16, detail: 'page', editor: 'sheet',
    localNavigation: 'A compact toolbar with a status line, a search toggle and one module menu; sections as chips or a segmented control that scroll horizontally only when they must.',
    primaryAction: 'A floating primary action above the bottom navigation and mini player, hidden while the keyboard is open.',
    overlays: 'Bottom sheets for create, edit and quick choices, with Cancel and Save always in reach and draft protection on swipe, Back and Escape.',
    back: 'Android Back closes the sheet, then the detail page, then local sections, then the shell history.',
    focus: 'Touch first; TalkBack order matches the visual order and every gesture has a visible button.',
    states: 'Empty states with one action; pull-free refresh; loading skeletons sized like the real rows so nothing jumps.',
    responsive: 'Designed for 320–480 px; on tablets and wider the same flow is kept with a comfortable reading width rather than stretched rows.',
    settings: 'Hidden by default; side columns are not offered and fall back to a tab or sheet with the reason shown.',
    recovery: 'The navigation sheet’s pinned Settings button, the top bar gear where shown, and the Settings Center root links.',
  },
  game_menu: {
    mode: 'game_menu',
    intent: 'A console-style menu for the couch, a TV or a controller: large focusable items, arrow-key and gamepad movement, and every action reachable without a pointer.',
    input: 'spatial', density: 'roomy', touchTarget: 56, bodyText: 17, detail: 'panel', editor: 'stage',
    localNavigation: 'The module’s sections as a focusable band; shoulder-button style previous and next where a module pages through days or groups.',
    primaryAction: 'The first focusable item in the band, labelled with its action and its controller hint.',
    overlays: 'Full-height panels that take focus when they open and give it back to the item that opened them.',
    back: 'Back, Escape and the controller B button close the panel, then leave the band for the hub.',
    focus: 'Spatial focus with arrows and the D-pad, a large high-contrast focus ring and no focus traps; Tab still works.',
    states: 'Large empty and error panels with one focusable action; progress is announced and shown as a bar.',
    responsive: 'Tiles and panels scale from 768 px to 3840 px; below 760 px of module width panels open full-screen with the change stated.',
    settings: 'Hidden by default; chosen settings may appear in the band, a menu, a sheet or a panel, all focusable.',
    recovery: 'The top bar gear, the hub’s Layout and settings button, Ctrl+, then the Settings Center root links as focusable buttons.',
  },
  computer: {
    mode: 'computer',
    intent: 'A desktop workspace for long sessions with a keyboard and mouse: dense information, panes that stay put, an inspector for the selected record and shortcuts for frequent work.',
    input: 'pointer', density: 'dense', touchTarget: 32, bodyText: 14, detail: 'inspector', editor: 'pane',
    localNavigation: 'Workspace tabs from the shell; inside a module a toolbar, a list or tree pane and an inspector.',
    primaryAction: 'Toolbar button with its keyboard shortcut shown in the tooltip and the command palette.',
    overlays: 'Editing happens in panes and the inspector; dialogs only for destructive confirmations and imports.',
    back: 'Escape closes the inspector or the editing pane first; Back follows the workspace tab history.',
    focus: 'Full keyboard operation: arrow keys in lists and trees, Ctrl shortcuts, focus kept when panes resize.',
    states: 'Quiet inline states per pane; long operations show progress in the status bar without blocking other panes.',
    responsive: 'Three panes from 1280 px, two from 760 px, then stacked with the change stated; panel sizes are remembered per workspace.',
    settings: 'Hidden by default; any container may be chosen, including a persistent sidebar or a collapsible panel.',
    recovery: 'The top bar gear, a tab’s Module settings menu item, Ctrl+, and the command palette, then the Settings Center root links.',
  },
};

export type CompositionId =
  | 'list_detail' | 'master_detail' | 'agenda' | 'dashboard' | 'full_screen_editor' | 'canvas' | 'hierarchy'
  | 'music_player' | 'media_library' | 'time_display' | 'device_control' | 'context_menu' | 'focused_record';

export interface CompositionContract {
  id: CompositionId;
  label: string;
  /** The kind of work it arranges. */
  purpose: string;
  /** Where it lives in code, or the batch that builds it with the module that needs it first. */
  implementation: string;
  /** The arrangement used in each presentation when the module area is wide enough. */
  arrangement: Readonly<Record<LiveMode, string>>;
  /**
   * Arrangements that need room side by side, and what they become when the module area is narrower than `below`
   * pixels. The change is stated on screen and the chosen presentation is kept.
   */
  narrow?: { below: number; wide: readonly string[]; use: string };
  /** One sentence per presentation on how the work is arranged there. */
  description: Readonly<Record<LiveMode, string>>;
}

export const COMPOSITIONS: readonly CompositionContract[] = [
  {
    id: 'list_detail', label: 'List and detail', purpose: 'Records worked through as a list, where opening one is occasional (tasks, chores, groceries).',
    implementation: 'src/components/Common/compose/MasterDetail.tsx (persistent={false})',
    arrangement: { simple: 'inline', advanced: 'split', phone: 'drill', game_menu: 'menu', computer: 'panes' },
    narrow: { below: 760, wide: ['split', 'menu', 'panes'], use: 'drill' },
    description: {
      simple: 'The list stays; an opened record expands as a focused card at the top with a Close button.',
      advanced: 'The list fills the area until a record opens, then a detail pane joins it on the right.',
      phone: 'Opening a record moves to its own page with Back; the list keeps its scroll position underneath.',
      game_menu: 'Large focusable rows on the left; opening one moves focus into a detail panel and Back returns it.',
      computer: 'A dense list beside a detail pane and an optional inspector, all visible at once.',
    },
  },
  {
    id: 'master_detail', label: 'Master and detail', purpose: 'Work where the selected record is the work (notes, recipes, projects, files).',
    implementation: 'src/components/Common/compose/MasterDetail.tsx (persistent)',
    arrangement: { simple: 'inline', advanced: 'split', phone: 'drill', game_menu: 'menu', computer: 'panes' },
    narrow: { below: 760, wide: ['split', 'menu', 'panes'], use: 'drill' },
    description: {
      simple: 'Choose from the list, then the record opens in a roomy reading column above it.',
      advanced: 'A permanent list column and a detail column that shows a placeholder until something is chosen.',
      phone: 'A drill-down: list page, then the record page with Back.',
      game_menu: 'A menu column and a large panel; moving through the menu and pressing A opens the panel.',
      computer: 'List, record and inspector as three panes that keep their place.',
    },
  },
  {
    id: 'agenda', label: 'Agenda', purpose: 'Items grouped by time: overdue, today, the next days.',
    implementation: 'src/components/Common/compose/Agenda.tsx',
    arrangement: { simple: 'focus', advanced: 'grouped', phone: 'timeline', game_menu: 'pages', computer: 'columns' }, 
    narrow: { below: 760, wide: ['columns'], use: 'grouped' },
    description: {
      simple: 'The first group (usually now or today) is open; later groups collapse to one row with a count.',
      advanced: 'Every group with its heading and count in one column, details aligned on the right.',
      phone: 'A single timeline with sticky group labels so the day you are in is always named.',
      game_menu: 'One group at a time, paged with previous and next buttons or the left and right keys.',
      computer: 'Groups side by side as columns so several days are compared at a glance.',
    },
  },
  {
    id: 'dashboard', label: 'Dashboard', purpose: 'Summaries of several things with a way into each.',
    implementation: 'src/components/Common/compose/Dashboard.tsx',
    arrangement: { simple: 'essentials', advanced: 'grid', phone: 'feed', game_menu: 'tiles', computer: 'board' },
    description: {
      simple: 'Only the cards marked essential, with a Show more button for the rest; nothing is removed.',
      advanced: 'A responsive grid of cards that fills the width.',
      phone: 'A single-column feed in priority order, essential cards first.',
      game_menu: 'Large focusable tiles; each tile’s action runs from the keyboard or controller.',
      computer: 'A dense twelve-column board where card size sets its span.',
    },
  },
  {
    id: 'full_screen_editor', label: 'Full-screen editor', purpose: 'Writing or editing one long thing (a note, a chapter, a recipe, a slide).',
    implementation: 'src/components/Common/compose/FullScreenEditor.tsx',
    arrangement: { simple: 'focus', advanced: 'outline', phone: 'sheet', game_menu: 'stage', computer: 'workspace' },
    narrow: { below: 760, wide: ['outline', 'workspace'], use: 'focus' },
    description: {
      simple: 'A centered writing column with Cancel and Save at the bottom; outline and properties behind one button.',
      advanced: 'The outline beside the editor when there is one.',
      phone: 'A full-screen page with Back, the title and Save in a top bar that stays put above the keyboard.',
      game_menu: 'A full-screen stage with large header buttons and the outline as a focusable band.',
      computer: 'Outline, editor and inspector as panes, with Ctrl+S to save and Escape to close.',
    },
  },
  {
    id: 'canvas', label: 'Canvas', purpose: 'Free-form surfaces: whiteboard, photo editing, game boards, PDF annotation.',
    implementation: 'src/components/Common/compose/CanvasFrame.tsx',
    arrangement: { simple: 'top_tools', advanced: 'rail', phone: 'bottom_tools', game_menu: 'band', computer: 'studio' }, 
    narrow: { below: 760, wide: ['rail', 'studio'], use: 'top_tools' },
    description: {
      simple: 'A short toolbar above the canvas with the essential tools; properties open on request.',
      advanced: 'A tool rail on the left and properties on the right when there is room.',
      phone: 'The canvas fills the screen with tools in a bottom bar under the thumb and properties in a sheet.',
      game_menu: 'Tools as a large focusable band above the canvas; properties in a panel.',
      computer: 'Tool rail, canvas, inspector and a status bar, as in a desktop studio.',
    },
  },
  {
    id: 'hierarchy', label: 'Hierarchy', purpose: 'Nested structures: notebooks, folders, projects with subprojects, locations.',
    implementation: 'src/components/Common/compose/HierarchyNav.tsx',
    arrangement: { simple: 'breadcrumbs', advanced: 'tree', phone: 'drill', game_menu: 'columns', computer: 'tree' },
    description: {
      simple: 'One level at a time with the path shown as breadcrumbs that can be tapped.',
      advanced: 'An expandable tree with indentation.',
      phone: 'One level per page with Back to the parent.',
      game_menu: 'Columns, one per level, moved through with left and right.',
      computer: 'A dense tree with the arrow keys of a desktop tree view.',
    },
  },
  {
    id: 'music_player', label: 'Music player', purpose: 'Now playing, transport and queue.',
    implementation: 'Existing purpose-designed player (src/modules/music, Prompt 2.1); refined in 2.4.4',
    arrangement: { simple: 'card', advanced: 'bar', phone: 'sheet', game_menu: 'stage', computer: 'dock' },
    description: {
      simple: 'A calm now-playing card with large play, pause and skip and the queue one step away.',
      advanced: 'A transport bar with the queue and lyrics as panes beside the library.',
      phone: 'Mini player above the navigation that expands to a full now-playing sheet.',
      game_menu: 'A full-screen stage with artwork, focusable transport and the queue as a rail.',
      computer: 'A docked player with the queue, details and library panes open together.',
    },
  },
  {
    id: 'media_library', label: 'Media library', purpose: 'Browsing large collections of albums, photos, books or files.',
    implementation: 'Built with the music library in 2.4.4 and reused by media, photos and files in 2.4.7–2.4.8',
    arrangement: { simple: 'shelves', advanced: 'grid', phone: 'list', game_menu: 'carousel', computer: 'table' },
    description: {
      simple: 'A few labelled shelves (recent, favorites) with large covers.',
      advanced: 'A cover grid with filters and sorting.',
      phone: 'A virtualized list with small covers and a search field that stays at the top.',
      game_menu: 'Horizontal carousels of large covers moved through with the D-pad.',
      computer: 'A sortable table with columns and multi-select beside a details pane.',
    },
  },
  {
    id: 'time_display', label: 'Time display', purpose: 'Clocks, timers, countdowns and stopwatch readouts.',
    implementation: 'Existing Time Suite displays (Prompt 2.1); refined in 2.4.4 and reused by countdowns in 2.4.5',
    arrangement: { simple: 'large', advanced: 'list', phone: 'hero', game_menu: 'wall', computer: 'compact' },
    description: {
      simple: 'One large readout with its single most important control.',
      advanced: 'Readouts as rows with their controls inline.',
      phone: 'A hero readout at the top with the controls under the thumb.',
      game_menu: 'A wall of large readable tiles for across-the-room viewing.',
      computer: 'Compact readouts that can sit in a pane beside other work.',
    },
  },
  {
    id: 'device_control', label: 'Device control', purpose: 'Switches, sliders and scenes for smart-home devices.',
    implementation: 'Built in 2.4.7 with Smart Home',
    arrangement: { simple: 'favorites', advanced: 'rooms', phone: 'tiles', game_menu: 'remote', computer: 'grid' },
    description: {
      simple: 'Only favorite devices and scenes as large toggles.',
      advanced: 'Devices grouped by room with their controls.',
      phone: 'Tap-to-toggle tiles with a long press for detail.',
      game_menu: 'A remote-control style grid driven by the D-pad.',
      computer: 'A dense grid with state, history and automation links side by side.',
    },
  },
  {
    id: 'context_menu', label: 'Context menu', purpose: 'Secondary actions on one item.',
    implementation: 'src/components/Shell/ContextMenu.tsx and ActionSheet (src/components/Common/Mobile.tsx)',
    arrangement: { simple: 'short_menu', advanced: 'menu', phone: 'action_sheet', game_menu: 'action_panel', computer: 'shortcut_menu' },
    description: {
      simple: 'A short menu with the few actions that matter and More for the rest.',
      advanced: 'A right-click and overflow menu with every action.',
      phone: 'A bottom action sheet from a long press or the row menu.',
      game_menu: 'A focusable action panel opened with the menu button.',
      computer: 'A right-click menu with keyboard shortcuts shown.',
    },
  },
  {
    id: 'focused_record', label: 'Focused record workflow', purpose: 'Doing one thing to one record: logging a dose, cooking a recipe, reviewing a card.',
    implementation: 'PhoneDetailSheet and RecordInspector today; each batch designs its own focused flows',
    arrangement: { simple: 'steps', advanced: 'dialog', phone: 'sheet', game_menu: 'stage', computer: 'pane' },
    description: {
      simple: 'Step by step with one question per screen and a clear Done.',
      advanced: 'A dialog with every field and keyboard submission.',
      phone: 'A bottom sheet sized to the task with the action under the thumb.',
      game_menu: 'A full-screen stage with large choices.',
      computer: 'A pane beside the list so the next record is one key away.',
    },
  },
];

const BY_ID = new Map(COMPOSITIONS.map(entry => [entry.id, entry]));

export function composition(id: CompositionId): CompositionContract {
  const found = BY_ID.get(id);
  if (!found) throw new Error(`Unknown composition ${id}`);
  return found;
}

/** The arrangement a primitive uses in this presentation at this module-area width, and whether it fell back. */
export function compositionArrangement(id: CompositionId, mode: LiveMode, width: number): { arrangement: string; narrowFallback: boolean } {
  const entry = composition(id);
  const wanted = entry.arrangement[mode];
  if (entry.narrow && width < entry.narrow.below && entry.narrow.wide.includes(wanted)) {
    return { arrangement: entry.narrow.use, narrowFallback: true };
  }
  return { arrangement: wanted, narrowFallback: false };
}

/** Planned presentations (Minimalist, Custom) arrange like Advanced until their own contracts exist. */
export function liveModeFor(mode: string): LiveMode {
  return (['simple', 'advanced', 'phone', 'game_menu', 'computer'] as const).includes(mode as LiveMode) ? mode as LiveMode : 'advanced';
}
