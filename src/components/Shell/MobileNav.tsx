import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlarmClock,
  BarChart3,
  BookOpen,
  Calculator,
  Calendar,
  CalendarDays,
  Camera,
  CheckSquare,
  ChefHat,
  ChevronDown,
  ChevronUp,
  Clock,
  Code2,
  Columns3,
  Compass,
  Feather,
  FileSpreadsheet,
  FileText,
  Film,
  Flame,
  FlaskConical,
  Folder,
  FolderKanban,
  Gamepad2,
  Gift,
  HeartHandshake,
  HelpCircle,
  Home,
  Hourglass,
  Layers,
  LayoutDashboard,
  Lightbulb,
  Menu,
  Music2,
  NotebookPen,
  Package,
  PenTool,
  PieChart,
  Plane,
  Plus,
  Presentation,
  Receipt,
  Redo2,
  ScanLine,
  Search,
  Settings,
  ShoppingCart,
  Sparkles,
  Star,
  Sun,
  Target,
  Timer,
  Trash2,
  Undo2,
  Users,
  Utensils,
  Wallet,
  Watch,
  Wrench,
  Zap,
} from 'lucide-react';
import { useApp } from '../../core/AppContext';
import { DEFAULT_MOBILE_NAV_CONFIG } from '../../core/db';
import { isViewVisibleInInterfaceMode } from '../../core/interfaceMode';
import { shellPartRef } from '../../core/shellInsets';
import { hasPhonePrimaryAction } from '../../core/phoneModeMatrix';
import { layoutModuleForView } from '../../core/layout/layoutModules';
import { resolveModuleLayout } from '../../core/layout/layoutPrefs';
import { ModalDialog } from '../Common/ModalDialog';
import type { MobileNavLayoutConfig, ModuleId, NavView } from '../../core/types';

const TAB_LABELS: Record<string, { label: string; icon: React.ReactNode }> = {
  home: { label: 'Home', icon: <Home size={20} /> },
  quick_glance: { label: 'Glance', icon: <Zap size={20} /> },
  today: { label: 'Today', icon: <Sun size={20} /> },
  digital_planner: { label: 'Planner', icon: <NotebookPen size={20} /> },
  planner: { label: 'Periods', icon: <CalendarDays size={20} /> },
  calendar: { label: 'Calendar', icon: <Calendar size={20} /> },
  task_calendar: { label: 'Task Cal', icon: <Clock size={20} /> },
  tasks: { label: 'Tasks', icon: <CheckSquare size={20} /> },
  chores: { label: 'Chores', icon: <Sparkles size={20} /> },
  history: { label: 'History', icon: <BarChart3 size={20} /> },
  goals: { label: 'Goals', icon: <Target size={20} /> },
  habits: { label: 'Habits', icon: <Flame size={20} /> },
  notes: { label: 'Notes', icon: <FileText size={20} /> },
  thoughts: { label: 'Thoughts', icon: <Lightbulb size={20} /> },
  diary: { label: 'Diary', icon: <Feather size={20} /> },
  events: { label: 'Events', icon: <Gift size={20} /> },
  countdown: { label: 'Count', icon: <Hourglass size={20} /> },
  clock: { label: 'Clock', icon: <Clock size={20} /> },
  alarms: { label: 'Alarms', icon: <AlarmClock size={20} /> },
  timers: { label: 'Timers', icon: <Timer size={20} /> },
  stopwatch: { label: 'Watch', icon: <Watch size={20} /> },
  recipes: { label: 'Recipes', icon: <ChefHat size={20} /> },
  pantry: { label: 'Pantry', icon: <Package size={20} /> },
  meals: { label: 'Meals', icon: <Utensils size={20} /> },
  shopping: { label: 'Grocery', icon: <ShoppingCart size={20} /> },
  receipts: { label: 'Receipts', icon: <Receipt size={20} /> },
  household: { label: 'Home', icon: <Users size={20} /> },
  health: { label: 'Health', icon: <Activity size={20} /> },
  finance: { label: 'Finance', icon: <Wallet size={20} /> },
  learning: { label: 'Learn', icon: <Compass size={20} /> },
  media: { label: 'Media', icon: <Film size={20} /> },
  travel: { label: 'Travel', icon: <Plane size={20} /> },
  people: { label: 'People', icon: <HeartHandshake size={20} /> },
  home_assets: { label: 'Assets', icon: <Wrench size={20} /> },
  lab: { label: 'Lab', icon: <FlaskConical size={20} /> },
  reports: { label: 'Reports', icon: <PieChart size={20} /> },
  calculator: { label: 'Calc', icon: <Calculator size={20} /> },
  spreadsheets: { label: 'Sheets', icon: <FileSpreadsheet size={20} /> },
  presentations: { label: 'Decks', icon: <Presentation size={20} /> },
  projects: { label: 'Projects', icon: <FolderKanban size={20} /> },
  game_dev: { label: 'Game', icon: <Gamepad2 size={20} /> },
  book_writing: { label: 'Books', icon: <BookOpen size={20} /> },
  kanban: { label: 'Kanban', icon: <Columns3 size={20} /> },
  whiteboard: { label: 'Board', icon: <PenTool size={20} /> },
  code_studio: { label: 'Code', icon: <Code2 size={20} /> },
  photo_studio: { label: 'Photos', icon: <Camera size={20} /> },
  scanner: { label: 'Scan', icon: <ScanLine size={20} /> },
  pdf_studio: { label: 'PDFs', icon: <FileText size={20} /> },
  files: { label: 'Files', icon: <Folder size={20} /> },
  spaces: { label: 'Spaces', icon: <Layers size={20} /> },
  rituals: { label: 'Rituals', icon: <LayoutDashboard size={20} /> },
  insights: { label: 'Insights', icon: <BarChart3 size={20} /> },
  automations: { label: 'Auto', icon: <Zap size={20} /> },
  shared: { label: 'Shared', icon: <Users size={20} /> },
  smart_home: { label: 'Smart Home', icon: <Home size={20} /> },
  music: { label: 'Music', icon: <Music2 size={20} /> },
  ai_assistant: { label: 'AI', icon: <Sparkles size={20} /> },
  guide: { label: 'Guide', icon: <BookOpen size={20} /> },
  settings: { label: 'Settings', icon: <Settings size={20} /> },
  trash: { label: 'Trash', icon: <Trash2 size={20} /> },
  all_in_one: { label: 'All', icon: <Layers size={20} /> },
};

interface DrawerGroup {
  title: string;
  color: string;
  items: Array<{ view: NavView; label: string; icon: React.ReactNode; moduleId?: ModuleId }>;
}

const DRAWER_GROUPS: DrawerGroup[] = [
  {
    title: 'Daily Plan',
    color: '#a97434',
    items: [
      { view: 'quick_glance', label: 'Quick Glance', icon: <Zap size={16} />, moduleId: 'quick_glance' },
      { view: 'home', label: 'Home', icon: <Home size={16} /> },
      { view: 'today', label: 'Today Spread', icon: <Sun size={16} /> },
      { view: 'digital_planner', label: 'Physical Planner', icon: <NotebookPen size={16} />, moduleId: 'digital_planner' },
      { view: 'all_in_one', label: 'All-in-One Scroll', icon: <Layers size={16} /> },
      { view: 'calendar', label: 'Flow Calendar', icon: <Calendar size={16} />, moduleId: 'calendar' },
      { view: 'task_calendar', label: 'Task Calendar', icon: <Clock size={16} />, moduleId: 'task_calendar' },
      { view: 'planner', label: 'Week / Month / Year', icon: <CalendarDays size={16} />, moduleId: 'calendar' },
      { view: 'tasks', label: 'Tasks', icon: <CheckSquare size={16} />, moduleId: 'tasks' },
      { view: 'chores', label: 'Chores', icon: <Sparkles size={16} />, moduleId: 'chores' },
      { view: 'shared', label: 'Shared Family', icon: <Users size={16} />, moduleId: 'shared' },
      { view: 'history', label: 'History & Reviews', icon: <BarChart3 size={16} /> },
      { view: 'reports', label: 'Reports & Analytics', icon: <PieChart size={16} />, moduleId: 'reports' },
      { view: 'events', label: 'Life Events', icon: <Gift size={16} />, moduleId: 'events' },
    ],
  },
  {
    title: 'Professional / Lab',
    color: '#2f7a78',
    items: [
      { view: 'lab', label: 'Laboratory Management', icon: <FlaskConical size={16} />, moduleId: 'lab' },
    ],
  },
  {
    title: 'Create, Math & Code',
    color: '#2b5f8c',
    items: [
      { view: 'calculator', label: 'Calculator & Graph', icon: <Calculator size={16} />, moduleId: 'calculator' },
      { view: 'spreadsheets', label: 'Spreadsheets', icon: <FileSpreadsheet size={16} />, moduleId: 'spreadsheets' },
      { view: 'presentations', label: 'Presentations', icon: <Presentation size={16} />, moduleId: 'presentations' },
      { view: 'kanban', label: 'Kanban Boards', icon: <Columns3 size={16} />, moduleId: 'kanban' },
      { view: 'whiteboard', label: 'Infinite Whiteboard', icon: <PenTool size={16} />, moduleId: 'whiteboard' },
      { view: 'projects', label: 'Projects & Records', icon: <FolderKanban size={16} />, moduleId: 'projects' },
      { view: 'game_dev', label: 'Game Dev Studio', icon: <Gamepad2 size={16} />, moduleId: 'game_dev' },
      { view: 'book_writing', label: 'Book Studio', icon: <BookOpen size={16} />, moduleId: 'book_writing' },
      { view: 'code_studio', label: 'Code Sandbox', icon: <Code2 size={16} />, moduleId: 'code_studio' },
      { view: 'photo_studio', label: 'Camera & Photos', icon: <Camera size={16} />, moduleId: 'photo_studio' },
      { view: 'scanner', label: 'Note Scanner & OCR', icon: <ScanLine size={16} />, moduleId: 'scanner' },
      { view: 'pdf_studio', label: 'PDF Reader & Editor', icon: <FileText size={16} />, moduleId: 'pdf_studio' },
      { view: 'files', label: 'Universal Files', icon: <Folder size={16} />, moduleId: 'files' },
    ],
  },
  {
    title: 'Time & Alerts',
    color: '#3b6ea5',
    items: [
      { view: 'timers', label: 'Timers & Audio', icon: <Timer size={16} />, moduleId: 'time' },
      { view: 'alarms', label: 'Smart Alarms', icon: <AlarmClock size={16} />, moduleId: 'time' },
      { view: 'stopwatch', label: 'Stopwatch', icon: <Watch size={16} />, moduleId: 'time' },
      { view: 'clock', label: 'Clock & World', icon: <Clock size={16} />, moduleId: 'time' },
      { view: 'countdown', label: 'Countdowns', icon: <Hourglass size={16} />, moduleId: 'events' },
    ],
  },
  {
    title: 'Mind & Writing',
    color: '#4f7a65',
    items: [
      { view: 'notes', label: 'Notes & Graph', icon: <FileText size={16} />, moduleId: 'notes' },
      { view: 'thoughts', label: 'Thought Inbox', icon: <Lightbulb size={16} />, moduleId: 'thoughts' },
      { view: 'diary', label: 'Diary & Mood', icon: <BookOpen size={16} />, moduleId: 'diary' },
      { view: 'learning', label: 'Spaced Review', icon: <Compass size={16} />, moduleId: 'learning' },
    ],
  },
  {
    title: 'Kitchen OS',
    color: '#c96f53',
    items: [
      { view: 'recipes', label: 'Recipes', icon: <ChefHat size={16} />, moduleId: 'kitchen' },
      { view: 'meals', label: 'Meal Planner', icon: <Utensils size={16} />, moduleId: 'kitchen' },
      { view: 'shopping', label: 'Groceries', icon: <ShoppingCart size={16} />, moduleId: 'kitchen' },
      { view: 'pantry', label: 'Pantry Lots', icon: <Package size={16} />, moduleId: 'kitchen' },
      { view: 'receipts', label: 'Receipts & Catalog', icon: <Receipt size={16} />, moduleId: 'kitchen' },
    ],
  },
  {
    title: 'Life-OS',
    color: '#6b5ca5',
    items: [
      { view: 'goals', label: 'Goals', icon: <Target size={16} />, moduleId: 'goals' },
      { view: 'habits', label: 'Habits & Routines', icon: <Flame size={16} />, moduleId: 'habits' },
      { view: 'health', label: 'Health & Meds', icon: <Activity size={16} />, moduleId: 'health' },
      { view: 'finance', label: 'Finance & Bills', icon: <Wallet size={16} />, moduleId: 'finance' },
      { view: 'household', label: 'Household', icon: <Users size={16} />, moduleId: 'household' },
      { view: 'people', label: 'People & Gifts', icon: <HeartHandshake size={16} />, moduleId: 'people' },
      { view: 'media', label: 'Media & Hobbies', icon: <Film size={16} />, moduleId: 'media' },
      { view: 'travel', label: 'Travel & Hosting', icon: <Plane size={16} />, moduleId: 'travel' },
      { view: 'home_assets', label: 'Home & Storage', icon: <Wrench size={16} />, moduleId: 'home_assets' },
    ],
  },
  {
    title: 'Studio & Help',
    color: '#7a6f64',
    items: [
      { view: 'guide', label: 'Guide & Help', icon: <HelpCircle size={16} /> },
      { view: 'settings', label: 'Settings & Sync', icon: <Settings size={16} /> },
      { view: 'spaces', label: 'Custom Spaces', icon: <Layers size={16} /> },
      { view: 'rituals', label: 'Rituals & Modes', icon: <LayoutDashboard size={16} /> },
      { view: 'insights', label: 'Insights', icon: <BarChart3 size={16} /> },
      { view: 'automations', label: 'Automations', icon: <Zap size={16} /> },
      { view: 'smart_home', label: 'Smart Home (HA)', icon: <Home size={16} />, moduleId: 'smart_home' },
      { view: 'music', label: 'Music (Navidrome)', icon: <Music2 size={16} />, moduleId: 'music' },
      { view: 'ai_assistant', label: 'AI Assistant', icon: <Sparkles size={16} /> },
      { view: 'trash', label: 'Trash (30d)', icon: <Trash2 size={16} /> },
    ],
  },
];

export const DEFAULT_MOBILE_PRIMARY_TABS = ['calendar', 'notes', 'tasks', 'chores'] as const;

export const MOBILE_NAV_LABEL_MAP: Record<string, string> = {
  home: 'Home',
  quick_glance: 'Quick Glance',
  today: 'Today Spread',
  digital_planner: 'Physical Planner',
  planner: 'Week / Month / Year',
  calendar: 'Flow Calendar',
  task_calendar: 'Task Calendar',
  tasks: 'Tasks',
  chores: 'Chores',
  history: 'History & Reviews',
  goals: 'Goals',
  habits: 'Habits',
  notes: 'Notes',
  thoughts: 'Thought Inbox',
  diary: 'Diary',
  events: 'Life Events',
  countdown: 'Countdowns',
  clock: 'Clock',
  alarms: 'Alarms',
  timers: 'Timers',
  stopwatch: 'Stopwatch',
  recipes: 'Recipes',
  pantry: 'Pantry',
  meals: 'Meals',
  shopping: 'Groceries',
  receipts: 'Receipts',
  household: 'Household',
  health: 'Health',
  finance: 'Finance',
  learning: 'Spaced Review',
  media: 'Media',
  travel: 'Travel',
  people: 'People',
  home_assets: 'Home & Assets',
  lab: 'Lab Workspace',
  reports: 'Reports',
  calculator: 'Calculator',
  spreadsheets: 'Spreadsheets',
  presentations: 'Presentations',
  projects: 'Projects',
  game_dev: 'Game Dev',
  book_writing: 'Book Studio',
  kanban: 'Kanban',
  whiteboard: 'Whiteboard',
  code_studio: 'Code Sandbox',
  photo_studio: 'Photos',
  scanner: 'Scanner',
  pdf_studio: 'PDF Studio',
  files: 'Files',
  spaces: 'Spaces',
  rituals: 'Rituals',
  insights: 'Insights',
  automations: 'Automations',
  shared: 'Shared Family',
  smart_home: 'Smart Home',
  ai_assistant: 'AI Assistant',
  guide: 'Guide',
  settings: 'Settings',
  trash: 'Trash',
  all_in_one: 'All-in-One',
};

export function resolveMobilePinnedTabs(
  rawTabs: readonly string[] | undefined,
  allowedViews: Set<string>,
  customTabIds: Set<string>,
  maxTabs = 5,
): string[] {
  const cap = Math.max(2, Math.min(12, maxTabs));
  const isValid = (key: string) =>
    key.startsWith('custom:') ? customTabIds.has(key.slice(7)) : allowedViews.has(key);
  const picked: string[] = [];
  for (const key of rawTabs ?? DEFAULT_MOBILE_PRIMARY_TABS) {
    if (isValid(key) && !picked.includes(key)) picked.push(key);
    if (picked.length >= cap) break;
  }
  if (picked.length < 2) {
    for (const fallback of [...DEFAULT_MOBILE_PRIMARY_TABS, 'today', 'home', 'tasks', ...allowedViews]) {
      if (isValid(fallback) && !picked.includes(fallback)) picked.push(fallback);
      if (picked.length >= 2) break;
    }
  }
  return picked;
}

export const MobileNav: React.FC = () => {
  const {
    activeView,
    activeCustomTabId,
    setActiveView,
    openCustomTab,
    settings,
    patchSettings,
    devicePrefs,
    patchDevicePrefs,
    recentViews,
    isModuleEnabled,
    setQuickCaptureOpen,
    mobileMenuOpen,
    setMobileMenuOpen,
    setZenOpen,
    undo,
    redo,
    pushToast,
    layoutInput,
  } = useApp();
  const [menuQuery, setMenuQuery] = useState('');
  const [newTabName, setNewTabName] = useState('');
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const [viewportWidth, setViewportWidth] = useState(() => (typeof window !== 'undefined' ? window.innerWidth : 400));

  const [creating, setCreating] = useState(false);
  const creatingRef = useRef(false);

  // Detect soft keyboard open via visualViewport so bottom navigation never obscures typing on Android/iOS
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const updateViewport = () => {
      setViewportWidth(window.innerWidth);
      const vv = window.visualViewport;
      if (vv && window.innerHeight > 300) {
        const ratio = vv.height / window.innerHeight;
        const activeTag = document.activeElement?.tagName;
        const focusedInput = activeTag === 'INPUT' || activeTag === 'TEXTAREA' || (document.activeElement as HTMLElement | null)?.isContentEditable;
        const open = ratio < 0.74 && Boolean(focusedInput);
        setKeyboardOpen(open);
        // Prompt 1.10A: the bottom mini-player steps aside for the on-screen keyboard. Playback is unaffected.
        document.documentElement.dataset.keyboardOpen = open ? 'true' : 'false';
      } else {
        setKeyboardOpen(false);
        document.documentElement.dataset.keyboardOpen = 'false';
      }
    };
    window.addEventListener('resize', updateViewport);
    window.visualViewport?.addEventListener('resize', updateViewport);
    window.addEventListener('focusin', updateViewport);
    window.addEventListener('focusout', updateViewport);
    return () => {
      window.removeEventListener('resize', updateViewport);
      window.visualViewport?.removeEventListener('resize', updateViewport);
      window.removeEventListener('focusin', updateViewport);
      window.removeEventListener('focusout', updateViewport);
    };
  }, []);

  const visibleGroups = useMemo(() => DRAWER_GROUPS.map((g) => ({ ...g, items: g.items.filter((it) =>
    (!it.moduleId || isModuleEnabled(it.moduleId)) &&
    !settings.hiddenSidebarViews.includes(it.view) &&
    isViewVisibleInInterfaceMode(settings, it.view)
  )
  })).filter((g) => g.items.length), [isModuleEnabled, settings]);
  const useDeviceScope = settings.mobileNavScope === 'device';
  const navCfg: MobileNavLayoutConfig = useMemo(
    () => ({
      ...DEFAULT_MOBILE_NAV_CONFIG,
      ...(useDeviceScope && devicePrefs.mobileNavConfig
        ? devicePrefs.mobileNavConfig
        : (settings.mobileNavConfig ?? {})),
    }),
    [useDeviceScope, devicePrefs.mobileNavConfig, settings.mobileNavConfig]
  );
  // Keep touch targets accessible (>= 44px wide) on very narrow screens (< 360px)
  const effectiveIconsPerRow = viewportWidth < 360 ? Math.min(navCfg.iconsPerRow, 5) : navCfg.iconsPerRow;
  const maxVisiblePinned = Math.max(
    2,
    Math.min(12, navCfg.rows * effectiveIconsPerRow - (navCfg.showMoreButton ? 1 : 0))
  );
  const activeCustomLabels = useDeviceScope && devicePrefs.mobileNavCustomLabels
    ? devicePrefs.mobileNavCustomLabels
    : (settings.mobileNavCustomLabels ?? {});
  const customTabMap = useMemo(() => new Map(settings.customTabs.map((ct) => [ct.id, ct])), [settings.customTabs]);
  const primaryTabs = useMemo(() => {
    const allowed = new Set<string>(visibleGroups.flatMap((g) => g.items.map((it) => it.view)));
    const rawList = useDeviceScope && devicePrefs.mobilePrimaryTabs?.length
      ? devicePrefs.mobilePrimaryTabs
      : settings.mobilePrimaryTabs;
    return resolveMobilePinnedTabs(rawList, allowed, new Set(customTabMap.keys()), maxVisiblePinned);
  }, [visibleGroups, useDeviceScope, devicePrefs.mobilePrimaryTabs, settings.mobilePrimaryTabs, customTabMap, maxVisiblePinned]);

  // Split pinned tabs into row 1 & optional collapsible row 2
  const firstRowSlotCap = navCfg.rows === 1
    ? primaryTabs.length
    : Math.max(1, effectiveIconsPerRow - (navCfg.showMoreButton ? 1 : 0));
  const row1Tabs = navCfg.rows === 2 ? primaryTabs.slice(0, firstRowSlotCap) : primaryTabs;
  const row2Tabs = navCfg.rows === 2 ? primaryTabs.slice(firstRowSlotCap) : [];
  const showRow2 = navCfg.rows === 2 && row2Tabs.length > 0 && !navCfg.secondaryRowCollapsed;

  const toggleSecondaryRow = () => {
    const nextCfg: MobileNavLayoutConfig = { ...navCfg, secondaryRowCollapsed: !navCfg.secondaryRowCollapsed };
    if (useDeviceScope) void patchDevicePrefs({ mobileNavConfig: nextCfg });
    else void patchSettings({ mobileNavConfig: nextCfg });
  };

  // Prompt 2.1: the navigation's actual height (both rows, labels, font scaling and safe area included) is measured
  // by the canonical shell insets through the ref on <nav>, never estimated here.
  useEffect(() => { if (!mobileMenuOpen) setMenuQuery(''); }, [mobileMenuOpen]);

  const filteredGroups = useMemo(() => {
    if (!mobileMenuOpen) return [];
    const words = menuQuery.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return visibleGroups.map((g) => ({ ...g, items: g.items.filter((it) => {
      const text = `${it.label} ${g.title} ${it.view.replace(/_/g, ' ')}`.toLowerCase();
      return words.every((word) => text.includes(word));
    }) })).filter((g) => g.items.length > 0);
  }, [menuQuery, visibleGroups, mobileMenuOpen]);
  const matchingCustom = useMemo(() => mobileMenuOpen ? settings.customTabs.filter((ct) =>
    menuQuery.trim().toLowerCase().split(/\s+/).every((word) => `${ct.name} ${ct.emoji}`.toLowerCase().includes(word))) : [],
    [settings.customTabs, menuQuery, mobileMenuOpen]);

  const favoriteKeys = settings.mobileNavFavorites ?? [];
  const toggleFavorite = (key: string) => {
    const next = favoriteKeys.includes(key)
      ? favoriteKeys.filter((k) => k !== key)
      : [...favoriteKeys, key];
    void patchSettings({ mobileNavFavorites: next });
  };

  const navigate = (v: NavView) => {
    setActiveView(v);
    setMobileMenuOpen(false);
    setMenuQuery('');
  };

  const navigateKey = (key: string) => {
    if (key.startsWith('custom:')) {
      openCustomTab(key.slice(7));
      setMobileMenuOpen(false);
      setMenuQuery('');
      return;
    }
    navigate(key as NavView);
  };

  const renderKeyMeta = (key: string): { label: string; icon: React.ReactNode } => {
    if (key.startsWith('custom:')) {
      const ct = customTabMap.get(key.slice(7));
      const baseLabel = ct?.name ?? 'Custom';
      return {
        label: activeCustomLabels[key]?.trim() || baseLabel,
        icon: <span style={{ fontSize: '1.05rem', lineHeight: 1 }}>{ct?.emoji || '✨'}</span>,
      };
    }
    const meta = TAB_LABELS[key] ?? { label: MOBILE_NAV_LABEL_MAP[key] ?? key, icon: <Sun size={20} /> };
    return {
      label: activeCustomLabels[key]?.trim() || meta.label,
      icon: meta.icon,
    };
  };

  const recentChips = useMemo(
    () => (recentViews ?? []).filter((v) => v !== activeView).slice(0, 5),
    [recentViews, activeView],
  );

  // Prompt 2.2: a view with its own Phone primary action (the matrix names them) replaces the Quick Capture button.
  // Prompt 2.4: the module's own presentation decides whether it shows its Phone primary action.
  const hasDedicatedPhoneFab = resolveModuleLayout(layoutInput, layoutModuleForView(activeView).id).mode === 'phone' && hasPhonePrimaryAction(activeView);

  return (
    <>
      {!keyboardOpen && !hasDedicatedPhoneFab && (
        <button
          type="button"
          className="dp-mobile-fab"
          aria-label="Quick Capture"
          onClick={() => setQuickCaptureOpen(true)}
        >
          <Plus size={26} />
        </button>
      )}

      {!keyboardOpen && (
      <nav
        ref={shellPartRef('nav')}
        className={`dp-mobile-nav dp-mobile-nav-size-${navCfg.iconSize} ${navCfg.labelMode === 'icon_only' ? 'dp-mobile-nav-icon-only' : ''} ${showRow2 ? 'dp-mobile-nav-two-rows' : ''}`}
        aria-label="Mobile quick bar"
      >
        {navCfg.rows === 2 && row2Tabs.length > 0 && (
          <button
            type="button"
            className="dp-mobile-row-toggle"
            aria-label={navCfg.secondaryRowCollapsed ? 'Expand second navigation row' : 'Collapse second navigation row'}
            aria-expanded={!navCfg.secondaryRowCollapsed}
            onClick={toggleSecondaryRow}
          >
            {navCfg.secondaryRowCollapsed ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          </button>
        )}

        {showRow2 && (
          <div
            className="dp-mobile-nav-row"
            style={{ '--dp-mobile-tab-count': String(Math.max(1, row2Tabs.length)) } as React.CSSProperties}
          >
            {row2Tabs.map((key) => {
              const meta = renderKeyMeta(key);
              const isActive = key.startsWith('custom:')
                ? activeView === 'custom_tab' && activeCustomTabId === key.slice(7)
                : activeView === key;
              return (
                <button
                  key={key}
                  type="button"
                  className={`dp-mobile-tab ${isActive ? 'active' : ''}`}
                  aria-label={meta.label}
                  title={meta.label}
                  aria-current={isActive ? 'page' : undefined}
                  onClick={() => navigateKey(key)}
                >
                  <span className="dp-mobile-tab-pill">{meta.icon}</span>
                  {navCfg.labelMode !== 'icon_only' && <span>{meta.label}</span>}
                </button>
              );
            })}
          </div>
        )}

        <div
          className="dp-mobile-nav-row"
          style={{ '--dp-mobile-tab-count': String(row1Tabs.length + (navCfg.showMoreButton ? 1 : 0)) } as React.CSSProperties}
        >
          {row1Tabs.map((key) => {
            const meta = renderKeyMeta(key);
            const isActive = key.startsWith('custom:')
              ? activeView === 'custom_tab' && activeCustomTabId === key.slice(7)
              : activeView === key;
            return (
              <button
                key={key}
                type="button"
                className={`dp-mobile-tab ${isActive ? 'active' : ''}`}
                aria-label={meta.label}
                title={meta.label}
                aria-current={isActive ? 'page' : undefined}
                onClick={() => navigateKey(key)}
              >
                <span className="dp-mobile-tab-pill">{meta.icon}</span>
                {navCfg.labelMode !== 'icon_only' && <span>{meta.label}</span>}
              </button>
            );
          })}
          {navCfg.showMoreButton && (
            <button
              type="button"
              className={`dp-mobile-tab ${mobileMenuOpen ? 'active' : ''}`}
              aria-label="More navigation menu"
              title="More"
              aria-expanded={mobileMenuOpen}
              aria-haspopup="dialog"
              onClick={() => setMobileMenuOpen(true)}
            >
              <span className="dp-mobile-tab-pill">
                <Menu size={20} />
              </span>
              {navCfg.labelMode !== 'icon_only' && <span>More</span>}
            </button>
          )}
        </div>
      </nav>
      )}

      {/* Rich Native-Feeling Categorized Mobile App Drawer */}
      <ModalDialog open={mobileMenuOpen} onClose={() => setMobileMenuOpen(false)} title={`${settings.plannerTitle} Navigation`} sheet>
        <div className="dp-stack" style={{ gap: 14 }}>
          {/* Top Pinned Settings & Quick Actions Row */}
          <div className="dp-row" style={{ gap: 6 }}>
            <button
              type="button"
              className={`dp-btn dp-btn-sm ${activeView === 'settings' ? 'dp-btn-primary' : ''}`}
              onClick={() => navigate('settings')}
            >
              <Settings size={14} /> Settings &amp; Sync
            </button>
            <button
              type="button"
              className="dp-btn dp-btn-sm"
              onClick={() => {
                setMobileMenuOpen(false);
                setQuickCaptureOpen(true);
              }}
            >
              <Plus size={14} /> Quick Capture
            </button>
            <button
              type="button"
              className="dp-btn dp-btn-sm"
              onClick={() => navigate('planner')}
            >
              <CalendarDays size={14} /> Week / Month / Year
            </button>
          </div>

          {/* Quick Search inside Drawer */}
          <div className="dp-row">
            <Search size={16} className="dp-muted" />
            <input
              className="dp-input"
              style={{ flex: 1 }}
              aria-label="Search navigation"
              placeholder="Jump to any module (e.g. Meds, Chores, Notes, Budget)…"
              value={menuQuery}
              onChange={(e) => setMenuQuery(e.target.value)}
            />
          </div>

          {/* Favorites & Recently Used */}
          {!menuQuery && favoriteKeys.length > 0 && (
            <div className="dp-stack" style={{ gap: 6 }}>
              <strong style={{ fontSize: '0.76rem', textTransform: 'uppercase', letterSpacing: '0.07em', color: 'var(--dp-muted)' }}>
                ★ Favorites
              </strong>
              <div className="dp-row" style={{ gap: 6, flexWrap: 'wrap' }}>
                {favoriteKeys.map((fk) => {
                  const meta = renderKeyMeta(fk);
                  return (
                    <button
                      key={fk}
                      type="button"
                      className="dp-chip"
                      onClick={() => navigateKey(fk)}
                    >
                      {meta.icon} <span>{meta.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {!menuQuery && recentChips.length > 0 && (
            <div className="dp-stack" style={{ gap: 6 }}>
              <strong style={{ fontSize: '0.76rem', textTransform: 'uppercase', letterSpacing: '0.07em', color: 'var(--dp-muted)' }}>
                Recently Used
              </strong>
              <div className="dp-row" style={{ gap: 6, flexWrap: 'wrap' }}>
                {recentChips.map((rv) => (
                  <button
                    key={rv}
                    type="button"
                    className="dp-chip"
                    onClick={() => navigate(rv)}
                  >
                    {MOBILE_NAV_LABEL_MAP[rv] ?? rv}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Workspace & Family Profile Switchers right in mobile drawer */}
          {!menuQuery && (
            <div className="dp-grid-2" style={{ gap: 8 }}>
              <label className="dp-stack" style={{ gap: 3 }}>
                <span className="dp-muted" style={{ fontSize: '0.74rem' }}>Workspace</span>
                <select
                  className="dp-select"
                  value={settings.activeWorkspaceId}
                  onChange={(e) => void patchSettings({ activeWorkspaceId: e.target.value })}
                >
                  {settings.workspaces.map((ws) => (
                    <option key={ws.id} value={ws.id}>{ws.emoji} {ws.name}</option>
                  ))}
                </select>
              </label>
              <label className="dp-stack" style={{ gap: 3 }}>
                <span className="dp-muted" style={{ fontSize: '0.74rem' }}>Family Profile</span>
                <select
                  className="dp-select"
                  value={settings.activeProfileId}
                  onChange={(e) => void patchSettings({ activeProfileId: e.target.value })}
                >
                  <option value="all">🏡 Everyone (Family)</option>
                  {settings.familyProfiles.map((prof) => (
                    <option key={prof.id} value={prof.id}>{prof.emoji} {prof.name}</option>
                  ))}
                </select>
              </label>
            </div>
          )}

          {/* Quick Utility Pills */}
          {!menuQuery && (
            <div className="dp-row" style={{ gap: 6 }}>
              <button
                type="button"
                className={`dp-btn dp-btn-sm ${settings.lowEnergyMode ? 'dp-btn-primary' : ''}`}
                onClick={() => void patchSettings({ lowEnergyMode: !settings.lowEnergyMode })}
              >
                <Sparkles size={13} /> {settings.lowEnergyMode ? 'Calm On' : 'Calm Mode'}
              </button>
              <button
                type="button"
                className="dp-btn dp-btn-sm"
                onClick={() => {
                  setMobileMenuOpen(false);
                  setZenOpen(true);
                }}
              >
                <Feather size={13} /> Zen Sheet
              </button>
              <button type="button" className="dp-btn dp-btn-sm" onClick={() => void undo()}>
                <Undo2 size={13} /> Undo
              </button>
              <button type="button" className="dp-btn dp-btn-sm" onClick={() => void redo()}>
                <Redo2 size={13} /> Redo
              </button>
            </div>
          )}

          {/* My Custom Tabs */}
          {(!menuQuery || matchingCustom.length > 0) && (
            <div className="dp-stack" style={{ gap: 6 }}>
              <strong style={{ fontSize: '0.78rem', textTransform: 'uppercase', letterSpacing: '0.07em', color: 'var(--dp-muted)' }}>
                My Custom Tabs
              </strong>
              <div className="dp-mobile-tile-grid">
                {matchingCustom.map((ct) => (
                  <button
                    key={ct.id}
                    type="button"
                    className="dp-btn"
                    style={{ justifyContent: 'flex-start', borderInlineStart: `4px solid ${ct.color}`, minHeight: 44 }}
                    onClick={() => {
                      openCustomTab(ct.id);
                      setMobileMenuOpen(false);
                    }}
                  >
                    <span>{ct.emoji}</span>
                    <span>{ct.name}</span>
                  </button>
                ))}
              </div>
              {!menuQuery && <form
                className="dp-row"
                onSubmit={async (e) => {
                  e.preventDefault();
                  const nm = newTabName.trim();
                  if (!nm || creatingRef.current) return;
                  creatingRef.current = true; setCreating(true);
                  try {
                  const id = `ctab_${Date.now().toString(36)}`;
                  await patchSettings({
                    customTabs: [
                      ...settings.customTabs,
                      {
                        id,
                        name: nm,
                        emoji: '✨',
                        color: '#a97434',
                        layout: 'single',
                        widgets: [
                          { id: `wid_${Date.now().toString(36)}_t`, type: 'tasks', title: `${nm} Tasks` },
                          { id: `wid_${Date.now().toString(36)}_n`, type: 'note', title: `${nm} Notes`, noteContent: '' },
                        ],
                      },
                    ],
                  });
                  setNewTabName('');
                  openCustomTab(id);
                  setMobileMenuOpen(false);
                  pushToast(`Created custom tab "${nm}"!`);
                  } catch { pushToast('Could not create tab. Please try again.', { tone: 'warn' }); }
                  finally { creatingRef.current = false; setCreating(false); }
                }}
              >
                <input
                  className="dp-input"
                  style={{ flex: 1 }}
                  aria-label="New custom tab name"
                  placeholder="+ Create new custom tab…"
                  value={newTabName}
                  onChange={(e) => setNewTabName(e.target.value)}
                />
                <button type="submit" className="dp-btn dp-btn-primary dp-btn-sm" disabled={creating || !newTabName.trim()}>{creating ? 'Adding…' : 'Add'}</button>
              </form>}
            </div>
          )}

          {/* Categorized Native App Tiles */}
          {menuQuery.trim() && !filteredGroups.length && !matchingCustom.length && <p className="dp-muted" role="status">No matching modules or custom tabs.</p>}
          {filteredGroups.map((group) => (
            <div key={group.title} className="dp-stack" style={{ gap: 6 }}>
              <div className="dp-row" style={{ gap: 6 }}>
                <span className="dp-binder-dot" style={{ background: group.color }} />
                <strong style={{ fontSize: '0.78rem', textTransform: 'uppercase', letterSpacing: '0.07em', color: 'var(--dp-muted)' }}>
                  {group.title}
                </strong>
              </div>
              <div className="dp-mobile-tile-grid">
                {group.items.map((item) => {
                  const starred = favoriteKeys.includes(item.view);
                  return (
                    <div key={item.view} className="dp-row" style={{ gap: 4, flexWrap: 'nowrap' }}>
                      <button
                        type="button"
                        className={`dp-btn ${activeView === item.view ? 'dp-btn-primary' : ''}`}
                        style={{
                          flex: 1,
                          minWidth: 0,
                          justifyContent: 'flex-start',
                          minHeight: 44,
                          borderInlineStart: activeView === item.view ? undefined : `3px solid ${group.color}`,
                        }}
                        aria-current={activeView === item.view ? 'page' : undefined}
                        onClick={() => navigate(item.view)}
                      >
                        {item.icon}
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.label}</span>
                      </button>
                      <button
                        type="button"
                        className="dp-icon-btn"
                        aria-label={starred ? `Unpin ${item.label} from mobile favorites` : `Pin ${item.label} to mobile favorites`}
                        aria-pressed={starred}
                        title={starred ? 'Remove from Favorites' : 'Pin to Favorites'}
                        onClick={() => toggleFavorite(item.view)}
                      >
                        <Star size={14} fill={starred ? 'currentColor' : 'none'} />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </ModalDialog>
    </>
  );
};
