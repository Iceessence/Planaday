import React, { Suspense, lazy, useCallback, useEffect, useMemo, useState } from 'react';
import { Bell, BookOpen, Compass, ExternalLink, HelpCircle, History, Keyboard, Layers, PenTool, Search, Users } from 'lucide-react';
import { useApp } from '../../core/AppContext';
import { PLANADAY_CHANGELOG } from '../../data/changelog';
import type { NavView } from '../../core/types';

import { LAYOUT_MODULES, layoutModuleForView } from '../../core/layout/layoutModules';
import { isViewVisibleInInterfaceMode } from '../../core/interfaceMode';
import { CENTER_CATEGORIES, type CenterTarget } from '../../core/registry/settingsCenterCategories';
import { openSettingsTarget } from '../../components/Settings/center/settingsNavigation';
import { checkNativeExactAlarmStatus, checkNativeNotificationPermission } from '../../core/nativeAlarms';
import { readNativeAlarmRegistry } from '../../core/alarmAuthority';
import type { Destination } from '../../help/library';

type HelpProps = React.ComponentProps<typeof import('../../help/HelpCenter').ContextHelp>;

// The offline reader stays in its own bundled entry and loads only when someone opens it.
function HelpUnavailable({ close }: HelpProps) {
  return (
    <div role="alert" className="dp-card dp-row" style={{ padding: 12, gap: 8, flexWrap: 'wrap' }}>
      <span>Help Center could not load. Reload Planaday, then open it again.</span>
      <button type="button" className="dp-btn dp-btn-sm" onClick={close}>Close</button>
    </div>
  );
}
const HelpReader = lazy(() => import('../../help/HelpCenter').then(
  module => ({ default: module.ContextHelp }),
  () => ({ default: HelpUnavailable }),
));

function useOnline() {
  const [online, setOnline] = useState(() => typeof navigator === 'undefined' || navigator.onLine !== false);
  useEffect(() => {
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    return () => { window.removeEventListener('online', up); window.removeEventListener('offline', down); };
  }, []);
  return online;
}

// Android permissions Help can read without asking. An unknown state never blocks a destination.
function useDeniedPermissions(active: boolean) {
  const [denied, setDenied] = useState<ReadonlySet<string>>(() => new Set());
  useEffect(() => {
    if (!active) return;
    let live = true;
    let generation = 0;
    const check = async () => {
      const current = ++generation;
      const [notify, exact, alarms] = await Promise.all([
        checkNativeNotificationPermission(), checkNativeExactAlarmStatus(), readNativeAlarmRegistry().catch(() => null),
      ]);
      if (!live || current !== generation) return;
      const next = new Set<string>();
      if (notify === 'denied') next.add('android.permission.POST_NOTIFICATIONS');
      if (exact === 'denied') next.add('android.permission.SCHEDULE_EXACT_ALARM');
      if (alarms?.canUseFullScreenIntent === false) next.add('android.permission.USE_FULL_SCREEN_INTENT');
      setDenied(next);
    };
    void check();
    const again = () => { if (!document.hidden) void check(); };
    document.addEventListener('visibilitychange', again);
    return () => { live = false; document.removeEventListener('visibilitychange', again); };
  }, [active]);
  return denied;
}

interface FeatureDirectoryEntry {
  title: string;
  view: NavView;
  category: string;
  center?: CenterTarget['category'];
  summary: string;
  keywords: string;
}

const topics: FeatureDirectoryEntry[] = [
  {
    title: 'Calculator, Lab Math, 2D/3D Graph, Currency & Unit Converter',
    view: 'calculator',
    category: 'Create & Math',
    summary: 'Standard, Scientific, Analytical Lab (C₁V₁=C₂V₂, % Recovery, %RSD), 2D & rotated 3D Surface Graphing Calculator, live/cached/manual Currency Converter, and 23-category Universal Unit Converter.',
    keywords: 'calculator scientific graphing 2d 3d currency unit converter dilution rsd matrix complex calculus integral derivative',
  },
  {
    title: 'Integrated Spreadsheets & Live Planaday Data Sheets',
    view: 'spreadsheets',
    category: 'Create & Math',
    summary: 'Multi-sheet workbooks with 25+ Excel formulas (SUM, AVERAGE, COUNTIF, SUMIF, XLOOKUP, STDEV, PMT, cross-sheet refs), templates, Live Planaday Data Pulls, SVG charts, CSV/Excel `.xls` export & version snapshots.',
    keywords: 'spreadsheet excel sheets formulas charts csv budget pricing wet nir xp curve',
  },
  {
    title: 'Presentation Creator & Live Presenter Mode',
    view: 'presentations',
    category: 'Create & Math',
    summary: 'Drag-and-drop slide designer with custom themes, tables, equations, code, images, speaker notes, full-screen Presenter View with elapsed timer, and HTML/PDF export.',
    keywords: 'presentation slides deck powerpoint keynote presenter timer speaker notes',
  },
  {
    title: 'Universal Kanban Boards (Live Tasks + Custom Boards)',
    view: 'kanban',
    category: 'Create & Math',
    summary: 'Switch between Live Planaday Tasks & Chores (updates real tasks in place with zero duplication!) and unlimited custom Kanban boards with optional toggleable WIP limits, subtasks, comments & Board/List/Table views.',
    keywords: 'kanban board columns wip limits drag drop cards agile sprint tasks',
  },
  {
    title: 'Infinite Whiteboard & Connected Visual Canvas',
    view: 'whiteboard',
    category: 'Create & Math',
    summary: 'Pan & zoom canvas (25%–300%) with freehand pen/highlighter/marker/eraser, sticky notes, frames, live-attached flowchart/mind-map arrows, minimap, bookmarked regions & SVG export.',
    keywords: 'whiteboard infinite canvas mindmap flowchart sticky notes diagram drawing pan zoom',
  },
  {
    title: 'Creative Projects & Custom Record Type Builder',
    view: 'projects',
    category: 'Create & Math',
    summary: 'Unlimited projects & subprojects with 8 templates and cross-module asset links, plus a Custom Record Schema Builder (text/number/dropdown/checkbox/rating/date/formula fields) with Table/List/Gallery views.',
    keywords: 'projects subprojects milestones templates custom record types database schema builder',
  },
  {
    title: 'Game Development Workspace',
    view: 'game_dev',
    category: 'Create & Math',
    summary: 'Dedicated multi-game GDD, systems, characters/enemies/bosses, visual SVG Skill Trees, items/loot, worlds/lore, logic snippets, XP progression balancer & dev progress tracker.',
    keywords: 'game dev gdd skill tree rpg balancing xp curve items enemies lore',
  },
  {
    title: 'Book Writing & Story Continuity Studio',
    view: 'book_writing',
    category: 'Create & Math',
    summary: 'Series & book organizer, reorderable chapters, distraction-free manuscript editor, character appearance tracker, plot arcs, worldbuilding, read-only Continuity Checker & Markdown/Word `.doc`/PDF export.',
    keywords: 'book writing novel manuscript chapters characters plot continuity worldbuilding export',
  },
  {
    title: 'Sandboxed Code Editor & Unit Test Runner',
    view: 'code_studio',
    category: 'Create & Math',
    summary: 'Multi-file code projects & snippet library with isolated Web Worker JS/TS execution (2s timeout, zero app/network access), sandboxed HTML preview, unit test runner & external-toolchain syntax editing.',
    keywords: 'code editor compiler sandbox javascript typescript html unit tests snippets programming',
  },
  {
    title: 'Camera, Photo Library & Non-Destructive Photo Editor',
    view: 'photo_studio',
    category: 'Create & Math',
    summary: 'Camera capture, drag/drop/paste import, deduplicated albums, and non-destructive canvas editor (crop, rotate, flip, filters, brightness/contrast/saturation, text/stickers, Before/After) preserving originals.',
    keywords: 'camera photo library editor crop filter rotate non-destructive albums images',
  },
  {
    title: 'Intelligent Receipt Scanning & Grocery Reconciliation',
    view: 'receipts',
    category: 'Kitchen',
    summary: 'Capture multi-page physical receipts, PDFs, screenshots, or clipboard images; run OCR & item parsing; match against your shopping list & pantry; update inventory and log split Finance expenses with warranty/return reminders.',
    keywords: 'receipt scan ocr grocery reconciliation pantry inventory finance expense price history store warranty return',
  },
  {
    title: 'Document Scanner & Handwriting OCR Studio',
    view: 'scanner',
    category: 'Create & Math',
    summary: 'Choose an image or allow camera access to capture a page. Check the crop and compare recognized text with the original before filing. Remote processing needs a configured service.',
    keywords: 'scanner ocr handwriting camera whiteboard perspective crop scan document',
  },
  {
    title: 'PDF Reader & Editor',
    view: 'pdf_studio',
    category: 'Create & Math',
    summary: 'Open a copy and compare pages with the original. Check annotations and form fields after export. Rendering can vary by document. Verify any redaction independently before sharing.',
    keywords: 'pdf reader editor annotate highlight redact merge split acroform table spreadsheet',
  },
  {
    title: 'Universal Document & File Hub',
    view: 'files',
    category: 'Create & Math',
    summary: 'Centralized nested folder manager, favorites, archive & Personal vs. Professional Lab filter across every Planaday document, sheet, deck, project, whiteboard, code file & photo.',
    keywords: 'files folders documents manager library personal lab archive favorites',
  },
  {
    title: 'Quick Glance Dashboard & Quick Capture Inbox',
    view: 'quick_glance',
    category: 'Daily Planning',
    summary: 'Distraction-free essentials (Clock, Weather, Next Event, 1 Recommended Chore, Top Goal, Next Task, Active Timer) + 1-tap quick actions & triageable Quick Capture Inbox.',
    keywords: 'quick glance dashboard inbox capture fast widgets clock weather',
  },
  {
    title: 'Intelligent Task Calendar & Context Windows',
    view: 'task_calendar',
    category: 'Daily Planning',
    summary: 'Dynamically places unfinished tasks into free gaps around fixed calendar events by priority, learned duration, Preferred Daily End Time, and Work/Home/Lab/Relationship contexts.',
    keywords: 'task calendar auto schedule dynamic priority context end time carry forward',
  },
  {
    title: 'Physical-Style Digital Planner (Covers, Rings, Dynamic Tabs & US Map)',
    view: 'digital_planner',
    category: 'Creative Planning',
    summary: 'Full physical book planner with customizable Front/Back Covers, Spiral/Ring/Book binding, dynamic Left/Right Side Tabs & Top Bookmarks that shift as you flip pages, US Travel Map, ink, stickers & optional live sync.',
    keywords: 'physical digital planner binder rings spiral tabs bookmarks cover us map handwriting stickers',
  },
  {
    title: 'Comprehensive Laboratory Management Workspace',
    view: 'lab',
    category: 'Professional / Lab',
    summary: '15 integrated lab manager modules: Overview, Samples/TAT, Subcontract Labs, Inventory, Purchasing/POs, Lab Budget, Client Pricing Sheets + Reusable Templates, Method Research, Email Drafts, Lab Tasks, Meetings, Calibration/QC (immutable revisions), Wet Chem vs. NIR (Bias/SD/RMSE/R²/Scatter/Residual/Trend charts), Work Hours & QMS/SOP/CAPA.',
    keywords: 'laboratory lab manager samples subcontract inventory purchasing budget pricing templates method research email meetings calibration qc wet chemistry nir statistics scatter residual bias rmse work hours sop capa',
  },
  {
    title: 'Statistics, Reports & Automatic Summaries',
    view: 'reports',
    category: 'Review',
    summary: 'Day/Week/Month/Quarter/Year/All/Custom date reports comparing current vs. prior period, distracted vs. undistracted completion times, laboratory KPIs, CSV/Print export, and End-of-Week/Month/Year digests.',
    keywords: 'reports statistics analytics distracted undistracted comparison summary digest csv pdf',
  },
  {
    title: 'Meals & Searchable Food History',
    view: 'meals',
    category: 'Kitchen',
    summary: 'Log Breakfast/Lunch/Dinner/Snacks/Drinks from Today or Meal Planner with zero duplicate entry; search "what did I eat last week?", top monthly meals, ratings, portions & ingredients.',
    keywords: 'food history meals eat ate last week breakfast lunch dinner snacks drinks',
  },
  {
    title: 'Today Open-Book Spread',
    view: 'today',
    category: 'Daily Planning',
    summary: 'Your daily command sheet: Still Upcoming events, post-now Free Time Finder, inline Add-Anything bar, Top 3 Priorities, Daily Notes, Mood/Water/Sleep tracker, Stickers & Ink.',
    keywords: 'today schedule events free time notes ink stickers top 3 actual rollover',
  },
  {
    title: 'Home Dashboard',
    view: 'home',
    category: 'Daily Planning',
    summary: 'Live greeting, Today momentum bar, Important Shared Family Notices, Happening Now / Next Up hero card, quick task & chore checkoffs, habits strip, timers & meal preview.',
    keywords: 'home overview dashboard summary family notices next up',
  },
  {
    title: 'All-in-One Scroll Page',
    view: 'all_in_one',
    category: 'Daily Planning',
    summary: 'Every enabled planner tab stacked on a single continuous scrollable page with a sticky quick-jump pill bar and Expand/Collapse All.',
    keywords: 'scroll all tabs one page continuous',
  },
  {
    title: 'Flow Calendar & Event Categories',
    view: 'calendar',
    category: 'Daily Planning',
    summary: '1–62 day zoomable timeline with visual selectable event categories, custom category creator, drag-and-drop scheduling, conflict inspector, ICS import/export, and family sharing.',
    keywords: 'calendar schedule categories drag drop recurring ics timezone',
  },
  {
    title: 'Tasks & Nested Subtasks',
    view: 'tasks',
    category: 'Daily Planning',
    summary: 'Separate Do Date (when you plan to work on it) vs Hard Due Date (real deadline), nested subtasks, Kanban board view, dependencies, and family sharing.',
    keywords: 'tasks todo checklist board subtasks deadlines',
  },
  {
    title: 'Completion-Based Chores & Punctuality',
    view: 'chores',
    category: 'Home & Life',
    summary: '7 smart recurrence modes, Room Freshness bars, On-Time Completion %, and linked supplies. Finishing late shifts the next due date cleanly from today.',
    keywords: 'chores cleaning room health on time punctuality',
  },
  {
    title: 'Completion History & Event Reviews',
    view: 'history',
    category: 'Review',
    summary: 'Reverse-chronological log of completed tasks, chores (with on-time vs late badges), "How did it go?" event reflections, and logged timer/stopwatch sessions.',
    keywords: 'history completed log reviews retrospective how did it go punctuality csv',
  },
  {
    title: 'Timers (Hours/Min/Sec), Pomodoro & Soundscapes',
    view: 'timers',
    category: 'Time',
    summary: 'Simultaneous countdown timers supporting seconds (e.g. 45s or 1m 30s), Pomodoro Studio, multi-step Interval Builder, and offline synthesized Rain/Brown/Lo-Fi soundscapes.',
    keywords: 'timer seconds countdown pomodoro soundscape rain brown noise interval',
  },
  {
    title: 'Smart Alarms & Background Alerts',
    view: 'alarms',
    category: 'Time',
    summary: 'Schedule alarms by repeating weekdays or specific calendar dates, choose from 8 musical offline ringtones or upload your own MP3/WAV, adjust per-alarm volume & wake-up challenges, plus native OS & Docker ntfy push.',
    keywords: 'alarm wake up schedule ringtone mp3 wav weekday date notifications chrome closed ntfy push',
  },
  {
    title: 'Stopwatch & Time Ledger',
    view: 'stopwatch',
    category: 'Time',
    summary: 'Millisecond stopwatch with fastest/slowest lap stats, customizable milestone chimes (e.g. every 15 min), CSV lap export, and automatic Time Ledger logging.',
    keywords: 'stopwatch lap time ledger milestone notify',
  },
  {
    title: 'Notes, Thought Inbox & Diary',
    view: 'notes',
    category: 'Mind',
    summary: 'Organize writing in notebooks. For a quick idea open Thought Inbox. For a dated reflection open Diary & Mood.',
    keywords: 'notes markdown wiki diary journal mood thoughts',
  },
  {
    title: 'Recipes, Pantry, Meals & Groceries',
    view: 'recipes',
    category: 'Kitchen',
    summary: 'Import recipes from URLs, scale servings with cooking density conversions, track Pantry expiration lots, plan weekly meals, and auto-generate net grocery lists.',
    keywords: 'recipes cooking pantry expiration meal plan grocery list',
  },
  {
    title: 'Notifications, Volume & Chime Settings',
    view: 'settings',
    category: 'Customization',
    center: 'notifications',
    summary: 'Choose exactly what notifies you (Events, Chores, Timers, Stopwatches, Alarms), lead time before events, volume (0–100%), chime sound style, and test sound preview.',
    keywords: 'studio settings themes notifications sounds sound volume loud chime lead time alert settings',
  },
  {
    title: 'Family Member Profiles & Sharing',
    view: 'settings',
    category: 'Customization',
    center: 'accounts',
    summary: 'Create separate profiles for family members, switch between Everyone or an individual member, and mark shared events/tasks/chores as Important so everyone sees them.',
    keywords: 'family profiles members share important household multi user',
  },
  {
    title: 'Custom Tabs, Themes & Personalization',
    view: 'settings',
    category: 'Customization',
    center: 'navigation',
    summary: 'Build custom sidebar tabs with fully editable widgets (pick specific timers with sounds, 1-tap launchers for any built-in or custom tab, filtered events/tasks/chores, weather, alarms, habits, trackers & notes) and tweak settings right inside each tab.',
    keywords: 'custom tabs widgets edit timers launcher themes paper colors fonts personalization hide sidebar phone bottom bar mobile',
  },
  {
    title: 'Live Weather & 5-Day Forecast',
    view: 'home',
    category: 'Daily Planning',
    summary: 'Shows live temperature, conditions, wind, precipitation chance, and a 5-day forecast when online (with GPS or City Search and °F/°C toggle), plus 1-click Log to Diary and offline cache fallback.',
    keywords: 'weather forecast temperature rain wind snow city gps celsius fahrenheit',
  },
  {
    title: 'Docker & Tailscale Sync (LAN + Away from Home)',
    view: 'settings',
    category: 'Sync & Apps',
    center: 'connections',
    summary: 'Review your Planaday server and fallback connections. For pending changes, open Settings → Sync & offline. Confirm the intended server before changing a connection.',
    keywords: '3-mode sync sync docker tailscale server ip android windows app connect retry lan failover',
  },
  {
    title: '120 Offline Daily Facts & Custom Deck',
    view: 'today',
    category: 'Mind',
    summary: 'Browse 120 curated offline facts across 12 topics (Space, Biology, Engineering, Food Science, Physics, History & more), filter by topic, or add your own custom facts & quotes.',
    keywords: 'facts daily learning quotes trivia deck topics add own',
  },
];

// Use the same module names as Layout Explorer. The sidebar is only one of the available navigation methods.
const additionalTopics: Partial<Record<NavView, string>> = {
  planner: 'Choose a period to review the week, month or year. Moving to a different period changes the dates in view.',
  goals: 'Set a target and break it into milestones. Review progress against the target before changing it.',
  habits: 'Record a daily check-in to track a streak. Use a routine when several steps belong together.',
  household: 'Review household members and compare responsibilities. Use Chores to check individual due dates.',
  people: 'Open a contact to review gift ideas and reminders to keep in touch.',
  home_assets: 'Look up where an item is stored or review maintenance for a vehicle, plant or pet.',
  shared: 'Check invitations and activity for shared items. In Simple, sign in or use at least two family profiles.',
  clock: 'Check world clocks here. Use Alarms for a scheduled ring, Timers for a duration or Stopwatch for elapsed time.',
  countdown: 'Choose the target date for an occasion and check the remaining time.',
  events: 'Record a birthday or anniversary. For a timed appointment use Calendar.',
  music: 'Connect through Servers & Audio. Open Offline to check playable downloads before going offline.',
  thoughts: 'Capture a short idea or start with a prompt, then return to your inbox to organize it.',
  diary: 'Select the date and write in Narrative Journal. Wait for Saved locally. Autosaved edits bypass app Undo.',
  learning: 'Create a study card, review the prompt and check the answer before scheduling another review.',
  media: 'Keep books, films and hobby projects on a shelf. Use Music to play your server library.',
  finance: 'Record an expense and compare it with your budget. Check the currency before entering amounts.',
  pantry: 'Check quantities by storage zone and expiry before adding missing ingredients to Groceries.',
  shopping: 'Add an item to your shopping list. Check it off after picking it up.',
  smart_home: 'Review the Home Assistant connection and room before choosing a device. Controls can affect real equipment.',
  automations: 'Review the trigger, conditions and actions before enabling a rule. Check whether it runs in the app or on the server.',
  ai_assistant: 'Review Provider & Privacy before enabling the assistant or sharing text with a provider.',
  health: 'Review medication and wellness entries by date. Check the original entry if a trend looks unexpected.',
  insights: 'Compare activity across dates on the heatmap. Check the source records when a day looks empty.',
  travel: 'Open a trip to review its itinerary and packing list. Check the dates before adding a stop.',
  spaces: 'Group notes and checklists by context. Check the space you are in before adding an item.',
  rituals: 'Choose a ritual to follow a sequence of planning steps or switch context for a different activity.',
  custom_tab: 'Open Settings → Navigation to review your tabs. Use New Custom Tab in the sidebar to start a tab with widgets.',
  guide: 'Search this directory by name or topic. Open the changelog to read the changes bundled with this version.',
  trash: 'Look for a deleted item within 30 days and restore it before it expires. Permanent deletion cannot be undone here.',
};

const timeTabs: Partial<Record<NavView,string>> = { alarms: 'Alarms', timers: 'Timers', stopwatch: 'Stopwatch' };
export const FEATURE_DIRECTORY = [
  ...topics,
  ...LAYOUT_MODULES.flatMap(module => module.views.flatMap((view): FeatureDirectoryEntry[] => {
    const summary = additionalTopics[view];
    if (!summary) return [];
    return [{ view, summary, title: module.label, category: module.category,
      keywords: [view, ...module.aliases ?? []].join(' '), ...(view === 'custom_tab' ? {center: 'navigation' as const} : {}) }];
  })),
].map(item => {
  const module = layoutModuleForView(item.view);
  const tab = timeTabs[item.view];
  const where = item.center ? 'Settings → ' + CENTER_CATEGORIES.find(c => c.id === item.center)!.title
    : tab ? module.label + ' → ' + tab : module.label;
  return { ...item, where };
});

// Share search terms only. Historical location text is not navigation authority.
export function guideAliases(view: NavView): string[] {
  return FEATURE_DIRECTORY.filter(item => item.view === view).map(item => item.keywords);
}

export const GuideView: React.FC = () => {
  const { settings, setActiveView } = useApp();
  const [guideTab, setGuideTab] = useState<'directory' | 'changelog'>('directory');
  const [query, setQuery] = useState('');
  const [helpOpen, setHelpOpen] = useState(false);
  const online = useOnline();
  const denied = useDeniedPermissions(helpOpen);
  // Help reads the current settings for modules, links, sign-in and roles at every check. The host adds the
  // device permissions it can read. Help never requests or grants a permission.
  const permits = useCallback((_target: Destination, _id: string, permissions: readonly string[]) =>
    permissions.every(permission => !denied.has(permission)), [denied]);
  // The Guide holds no unsaved work, and the reader keeps it beneath the dialog until a destination opens.
  const canLeave = useCallback(() => true, []);
  const closeHelp = useCallback(() => setHelpOpen(false), []);

  function accessible(item: Pick<FeatureDirectoryEntry, 'view' | 'center'>) {
    if (item.center || item.view === 'guide') return true;
    const { moduleId } = layoutModuleForView(item.view);
    return (!moduleId || settings.enabledModules[moduleId] !== false) &&
      !settings.hiddenSidebarViews.includes(item.view) && isViewVisibleInInterfaceMode(settings, item.view, moduleId);
  }
  const filteredDirectory = useMemo(() => {
    if (guideTab !== 'directory') return [];
    const q = query.trim().toLowerCase();
    if (!q) return FEATURE_DIRECTORY;
    return FEATURE_DIRECTORY.filter(
      (item) =>
        item.title.toLowerCase().includes(q) ||
        item.summary.toLowerCase().includes(q) ||
        item.where.toLowerCase().includes(q) ||
        item.keywords.toLowerCase().includes(q)
    );
  }, [query, guideTab]);

  return (
    <div className="dp-paper-sheet dp-stack" data-paper={settings.paperMaterial} style={{ padding: 'var(--dp-space-5)', gap: 18 }}>
      <div className="dp-between" style={{ flexWrap: 'wrap', gap: 10 }}>
        <div>
          <h2>
            <BookOpen size={20} style={{ verticalAlign: '-3px' }} /> {settings.plannerTitle} Guide, Feature Directory &amp; Changelog
          </h2>
          <p className="dp-muted" style={{ margin: '4px 0 0', fontSize: '0.88rem' }}>
            Search by topic or module. Check hidden links in Settings → Navigation and Simple options in Presentation modes.
          </p>
        </div>
        <div className="dp-row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <button
            type="button"
            className={`dp-btn dp-btn-sm ${guideTab === 'directory' ? 'dp-btn-primary' : ''}`}
            aria-pressed={guideTab === 'directory'} onClick={() => setGuideTab('directory')}
          >
            <Compass size={14} /> Feature Directory
          </button>
          <button
            type="button"
            className={`dp-btn dp-btn-sm ${guideTab === 'changelog' ? 'dp-btn-primary' : ''}`}
            aria-pressed={guideTab === 'changelog'} onClick={() => setGuideTab('changelog')}
          >
            <History size={14} /> What&apos;s New &amp; Changelog (v{PLANADAY_CHANGELOG[0].version})
          </button>
          <button type="button" className="dp-btn dp-btn-sm dp-help-launch" aria-haspopup="dialog" onClick={() => setHelpOpen(true)}>
            <HelpCircle size={14} /> Help Center
          </button>
          <button type="button" className="dp-btn dp-btn-sm" onClick={() => setActiveView('settings')}>
            Open Settings
          </button>
        </div>
      </div>
      {helpOpen && (
        <Suspense fallback={<div className="dp-muted" role="status">Opening Help Center…</div>}>
          <HelpReader topic={null} permits={permits} canLeave={canLeave} online={online} close={closeHelp} />
        </Suspense>
      )}

      {guideTab === 'changelog' ? (
        <div className="dp-stack" style={{ gap: 14 }}>
          {PLANADAY_CHANGELOG.map((rel) => (
            <div key={rel.version} className="dp-card dp-stack" style={{ padding: 16, gap: 10 }}>
              <div className="dp-between" style={{ flexWrap: 'wrap', gap: 6 }}>
                <strong style={{ fontSize: '1.08rem' }}>
                  v{rel.version} — {rel.title}
                </strong>
                <span className="dp-pill highlight">Released {rel.date}</span>
              </div>
              {rel.highlights.length > 0 && (
                <div>
                  <strong style={{ fontSize: '0.86rem' }}>✨ New &amp; Improved Features</strong>
                  <ul style={{ margin: '4px 0 0', paddingInlineStart: 20, fontSize: '0.86rem' }}>
                    {rel.highlights.map((h, i) => <li key={i}>{h}</li>)}
                  </ul>
                </div>
              )}
              {rel.bugFixes.length > 0 && (
                <div>
                  <strong style={{ fontSize: '0.86rem' }}>🛠️ Bug Fixes</strong>
                  <ul style={{ margin: '4px 0 0', paddingInlineStart: 20, fontSize: '0.86rem' }}>
                    {rel.bugFixes.map((b, i) => <li key={i}>{b}</li>)}
                  </ul>
                </div>
              )}
              {rel.performanceAndSync.length > 0 && (
                <div>
                  <strong style={{ fontSize: '0.86rem' }}>⚡ Performance &amp; Synchronization</strong>
                  <ul style={{ margin: '4px 0 0', paddingInlineStart: 20, fontSize: '0.86rem' }}>
                    {rel.performanceAndSync.map((p, i) => <li key={i}>{p}</li>)}
                  </ul>
                </div>
              )}
              {rel.mobileAndUx.length > 0 && (
                <div>
                  <strong>Mobile and interface changes</strong>
                  <ul style={{ margin: '4px 0 0', paddingInlineStart: 20, fontSize: '0.86rem' }}>
                    {rel.mobileAndUx.map((change, i) => <li key={i}>{change}</li>)}
                  </ul>
                </div>
              )}
              {rel.storageAndData.length > 0 && (
                <div>
                  <strong style={{ fontSize: '0.86rem' }}>🗄️ Storage &amp; Backups</strong>
                  <ul style={{ margin: '4px 0 0', paddingInlineStart: 20, fontSize: '0.86rem' }}>
                    {rel.storageAndData.map((s, i) => <li key={i}>{s}</li>)}
                  </ul>
                </div>
              )}
              {rel.knownLimitations.length > 0 && (
                <div>
                  <strong style={{ fontSize: '0.86rem', color: 'var(--dp-warn)' }}>ℹ️ Honest Known Limitations</strong>
                  <ul style={{ margin: '4px 0 0', paddingInlineStart: 20, fontSize: '0.84rem' }} className="dp-muted">
                    {rel.knownLimitations.map((k, i) => <li key={i}>{k}</li>)}
                  </ul>
                </div>
              )}
            </div>
          ))}
        </div>
      ) : (
        <>

      {/* Interactive "Where Do I Find...?" Directory */}
      <div className="dp-card dp-stack" style={{ padding: 14 }}>
        <div className="dp-between">
          <strong>
            <Compass size={16} style={{ verticalAlign: '-3px' }} /> Where do I find it?
          </strong>
          <span className="dp-pill">{filteredDirectory.length} features</span>
        </div>
        <div className="dp-row">
          <Search size={16} className="dp-muted" />
          <input
            className="dp-input"
            style={{ flex: 1 }}
            placeholder='Search anything (e.g. "ink eraser", "actual", "notifications", "family", "custom tabs", "seconds")…'
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        {filteredDirectory.length === 0 ? (
          <div className="dp-empty">
            <strong>No matching features for &ldquo;{query}&rdquo;</strong>
            <span className="dp-muted">Try searching broader keywords like &ldquo;receipt&rdquo;, &ldquo;calendar&rdquo;, &ldquo;alarm&rdquo;, &ldquo;lab&rdquo;, or &ldquo;sync&rdquo;.</span>
            <button type="button" className="dp-btn dp-btn-sm" onClick={() => setQuery('')}>
              Clear Search
            </button>
          </div>
        ) : (
        <div className="dp-grid-2" style={{ gap: 10 }}>
          {filteredDirectory.map((item) => (
            <button
              key={item.title}
              type="button"
              className="dp-card dp-stack"
              style={{ textAlign: 'start', padding: 12, gap: 5, cursor: accessible(item) ? 'pointer' : 'not-allowed', minWidth: 0, overflowWrap: 'anywhere' }}
              disabled={!accessible(item)}
              onClick={() => item.center ? openSettingsTarget({category: item.center}, () => setActiveView('settings')) : setActiveView(item.view)}
            >
              <div className="dp-between">
                <strong>{item.title}</strong>
                <span className="dp-pill">
                  <ExternalLink size={11} /> {accessible(item) ? 'Go' : 'Hidden'}
                </span>
              </div>
              <div className="dp-muted" style={{ fontSize: '0.76rem', fontWeight: 600 }}>
                Location: {item.where}
              </div>
              <p className="dp-muted" style={{ margin: 0, fontSize: '0.82rem' }}>
                {item.summary}
              </p>
            </button>
          ))}
        </div>
        )}
      </div>

      {/* Key Concepts Explained Clearly */}
      <div className="dp-grid-2" style={{ gap: 12 }}>
        <section className="dp-card dp-stack" style={{ padding: 14 }}>
          <h4>
            <HelpCircle size={16} style={{ verticalAlign: '-3px' }} /> What Do &ldquo;Planned View&rdquo;, &ldquo;Planned vs. Actual&rdquo; &amp; &ldquo;Log Actual&rdquo; Mean?
          </h4>
          <ul style={{ margin: 0, paddingInlineStart: 18, fontSize: '0.86rem', display: 'grid', gap: 6 }}>
            <li>
              <strong>Planned View</strong> shows only your <em>intended</em> schedule (when you planned events to happen).
            </li>
            <li>
              <strong>Planned vs. Actual</strong> lets you compare your original plan against <em>reality</em> so you can spot meetings that ran long or tasks that took less time than expected.
            </li>
            <li>
              <strong>Log Actual</strong> opens a time editor pre-filled with the scheduled time plus 1-click buttons (<em>Ended Just Now</em>, <em>Started +10m Late</em>, <em>Ran +15m/+30m Long</em>) so you record when the event <em>actually</em> started and ended—and Planaday shows the variance (e.g., <code>+20m over</code>).
            </li>
          </ul>
        </section>

        <section className="dp-card dp-stack" style={{ padding: 14 }}>
          <h4>
            <Bell size={16} style={{ verticalAlign: '-3px' }} /> Notifications, Volume &amp; Chrome-Closed Alarms
          </h4>
          <ul style={{ margin: 0, paddingInlineStart: 18, fontSize: '0.86rem', display: 'grid', gap: 6 }}>
            <li>
              Go to <strong>Settings → Notifications</strong> to toggle alerts for <strong>Events</strong>, <strong>Chores</strong>, <strong>Timers</strong>, <strong>Stopwatches</strong>, and <strong>Alarms</strong>.
            </li>
            <li>
              Adjust <strong>how much before</strong> an event notifies (e.g., 5m, 15m, 30m, 60m), pick your <strong>daily chore reminder time</strong>, set <strong>stopwatch milestone chimes</strong>, and tune <strong>volume (0–100%)</strong> + chime sound with a live preview button.
            </li>
            <li>
              For local reminders outside the browser, check the native Android or Windows app and its notification permissions. Keep the Windows app running.
            </li>
          </ul>
        </section>

        <section className="dp-card dp-stack" style={{ padding: 14 }}>
          <h4>
            <Users size={16} style={{ verticalAlign: '-3px' }} /> Family Member Profiles &amp; Sharing
          </h4>
          <ul style={{ margin: 0, paddingInlineStart: 18, fontSize: '0.86rem', display: 'grid', gap: 6 }}>
            <li>
              Create profiles for each family member in <strong>Settings → Accounts &amp; profiles</strong>.
            </li>
            <li>
              Switch between <strong>Everyone (Family)</strong> or any individual profile anytime from the <strong>top bar</strong>.
            </li>
            <li>
              Check <strong>🏡 Share with Family</strong> on any Event, Task, or Chore so other profiles see it too. Check <strong>★ Important</strong> to pin it to the glowing <strong>Important Shared Family Notices</strong> board on Home and Today!
            </li>
          </ul>
        </section>

        <section className="dp-card dp-stack" style={{ padding: 14 }}>
          <h4>
            <PenTool size={16} style={{ verticalAlign: '-3px' }} /> Smooth Ink, Eraser &amp; Custom Tabs
          </h4>
          <ul style={{ margin: 0, paddingInlineStart: 18, fontSize: '0.86rem', display: 'grid', gap: 6 }}>
            <li>
              Click <strong>Ink</strong> on Today Spread to open the floating Ink Toolbar: choose <strong>Pen, Fine, Marker, Highlighter, Dashed, or Eraser</strong>, pick colors, size, and opacity, or click <strong>Undo Ink / Clear Ink</strong>.
            </li>
            <li>
              Click <strong>+ New Custom Tab</strong> in the sidebar to create your own personal tabs filled with filtered Events, Tasks, Chores, Scratchpad Notes, Custom Trackers, Quick Timers, and Bookmarks.
            </li>
          </ul>
        </section>
      </div>

      {/* Keyboard Shortcuts Reference */}
      <div className="dp-card dp-stack" style={{ padding: 14 }}>
        <h4>
          <Keyboard size={16} style={{ verticalAlign: '-3px' }} /> Keyboard Shortcuts Cheat Sheet
        </h4>
        <div className="dp-grid-3" style={{ gap: 8, fontSize: '0.84rem' }}>
          <div><code>N</code> — Quick Capture outside text fields</div>
          <div><code>/</code> — Open Global Fuzzy Search</div>
          <div><code>Ctrl/Cmd + K</code> — Open Command Palette</div>
          <div><code>Ctrl/Cmd + ,</code> — Open Settings with dialogs closed</div>
          <div><code>Shift + F10</code> or <code>Menu</code> — Open a supported context menu</div>
          <div><code>T</code> — Jump to Logical Today</div>
          <div><code>Ctrl/Cmd + Z</code> — Undo a supported change outside text fields</div>
          <div><code>Ctrl/Cmd + Shift + Z</code> — Redo</div>
          <div><code>Alt + ↑ / ↓</code> — Nudge focused calendar event</div>
          <div><code>Shift + Click</code> — Multi-select calendar events</div>
          <div><code>Esc</code> — Close modal or Zen Sheet</div>
        </div>
      </div>

      {/* Lock-Screen Notifications, Sync & Storage Setup Guide */}
      <div className="dp-card dp-stack" style={{ padding: 14, gap: 8 }}>
        <h4>📱 Phone Lock-Screen Alerts, Background Sync &amp; Server Storage</h4>
        <ul style={{ margin: 0, paddingInlineStart: 18, fontSize: '0.84rem', display: 'grid', gap: 5 }}>
          <li>
            <strong>Android alerts</strong> · Review notification permission, Alarms &amp; reminders access and battery restrictions for Planaday in Android settings. Confirm the next ring in Alarms.
          </li>
          <li>
            <strong>Browser alerts</strong> · A suspended or closed tab cannot reliably deliver local alerts. Check notification permissions on the device where you expect the alert.
          </li>
          <li>
            <strong>Where your data lives</strong> · Local records use IndexedDB. Planaday also uses localStorage for preferences such as the mini-player page and for release history. Review Settings → Data &amp; storage and Settings → Backups &amp; recovery before clearing site data.
          </li>
        </ul>
      </div>

      <div className="dp-row">
        <button type="button" className="dp-btn dp-btn-sm" disabled={!accessible({view: 'today'})} onClick={() => setActiveView('today')}>
          Go to Today Spread
        </button>
        <button type="button" className="dp-btn dp-btn-sm" disabled={!accessible({view: 'home'})} onClick={() => setActiveView('home')}>
          Go to Home Dashboard
        </button>
        <button type="button" className="dp-btn dp-btn-sm" disabled={!accessible({view: 'all_in_one'})} onClick={() => setActiveView('all_in_one')}>
          <Layers size={13} /> Go to All-in-One Scroll
        </button>
      </div>
      </>
      )}
    </div>
  );
};
