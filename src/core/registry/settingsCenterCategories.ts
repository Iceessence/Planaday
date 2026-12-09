// Prompt 2.4 (UX-24-D1, UX-24-D3): the Settings Center's categories and its deep links.
//
// One Settings Center owns configuration. Its 23 categories group every setting; the content of most categories is
// the existing settings panels (kept, not duplicated), shown by tab and anchor, and the rest are new panels. Every
// earlier link (`#settings/<old category>`) still resolves, to the category that now holds that content.
//
// Deep links:
//   #settings                               the Settings Center home
//   #settings/<category>                    a category
//   #settings/<category>/<setting id>       a setting, scrolled into view and highlighted
//   #settings/module/<layout module id>     a module's settings page

import { resolveSettingsCategory, type SettingsTabId } from '../settingsCategories';
import { isLayoutModuleId, type LayoutModuleId } from '../layout/layoutModules';

export type CenterCategoryId =
  | 'general' | 'appearance' | 'presentation_modes' | 'layout_explorer' | 'layout_profiles' | 'layout_history' | 'navigation'
  | 'module_customization' | 'module_settings' | 'notifications' | 'accounts' | 'workspaces' | 'connections'
  | 'offline' | 'data_storage' | 'security' | 'accessibility' | 'performance' | 'backups' | 'import_export'
  | 'updates' | 'diagnostics' | 'advanced' | 'about';

/** New Settings Center panels (the rest of the content is existing SettingsView tabs). */
export type CenterPanelId =
  | 'general' | 'presentation_modes' | 'layout_explorer' | 'layout_profiles' | 'layout_history' | 'module_layouts' | 'module_settings'
  | 'data_storage' | 'accessibility' | 'performance' | 'import_export' | 'about';

export type CenterSource =
  | { kind: 'panel'; panel: CenterPanelId }
  | { kind: 'tab'; tab: SettingsTabId; anchorId?: string; title?: string };

export type CenterGroupId = 'start' | 'layout' | 'people' | 'data' | 'system';

export interface CenterCategory {
  id: CenterCategoryId;
  group: CenterGroupId;
  title: string;
  description: string;
  icon: string;
  sources: readonly CenterSource[];
  keywords: readonly string[];
}

export const CENTER_GROUPS: readonly { id: CenterGroupId; title: string }[] = [
  { id: 'start', title: 'General' },
  { id: 'layout', title: 'Look, layouts & modules' },
  { id: 'people', title: 'Notifications, accounts & workspaces' },
  { id: 'data', title: 'Connections, sync & data' },
  { id: 'system', title: 'Accessibility, performance & system' },
];

const panel = (p: CenterPanelId): CenterSource => ({ kind: 'panel', panel: p });
const tab = (t: SettingsTabId, anchorId?: string, title?: string): CenterSource => ({ kind: 'tab', tab: t, ...(anchorId ? { anchorId } : {}), ...(title ? { title } : {}) });

export const CENTER_CATEGORIES: readonly CenterCategory[] = [
  {
    id: 'general', group: 'start', title: 'General', icon: 'settings',
    description: 'Startup page, how much detail new items ask for, the day boundary, clock format, week start and region.',
    sources: [panel('general'), tab('schedule', undefined, 'Clock, day boundary & region')],
    keywords: ['general', 'startup', 'start page', 'clock', 'rollover', 'night owl', 'week start', 'locale', 'time format', '12h', '24h', 'timezone', 'creation'],
  },
  {
    id: 'appearance', group: 'layout', title: 'Appearance', icon: 'palette',
    description: 'Themes, colors, paper texture, fonts, density, contrast and event categories.',
    sources: [tab('theme')],
    keywords: ['appearance', 'theme', 'dark', 'light', 'color', 'paper', 'font', 'density', 'accent', 'branding', 'categories', 'style'],
  },
  {
    id: 'presentation_modes', group: 'layout', title: 'Presentation modes', icon: 'layers',
    description: 'Choose the layout for the whole app on this device: Simple, Advanced, Phone, Game Menu or Computer.',
    sources: [panel('presentation_modes')],
    keywords: ['presentation', 'mode', 'layout', 'phone mode', 'simple', 'advanced', 'game menu', 'computer', 'minimalist', 'custom', 'interface'],
  },
  {
    id: 'layout_explorer', group: 'layout', title: 'Layout Explorer', icon: 'columns',
    description: 'Compare every layout of every module side by side, try one safely and apply it where you want.',
    sources: [panel('layout_explorer')],
    keywords: ['layout explorer', 'compare', 'comparison', 'preview', 'try', 'matrix', 'differences', 'recommend'],
  },
  {
    id: 'layout_profiles', group: 'layout', title: 'Layout profiles', icon: 'bookmark',
    description: 'Save, switch, rename, duplicate, import and export named sets of layout choices.',
    sources: [panel('layout_profiles')],
    keywords: ['layout profile', 'profiles', 'save layout', 'everyday phone', 'desktop productivity', 'import layout', 'export layout'],
  },
  {
    // Prompt 2.4.1A4 (Checkpoint N 17.1): previous layout revisions, restoring them, and what a newer version saved.
    id: 'layout_history', group: 'layout', title: 'Layout history & recovery', icon: 'archive',
    description: 'Go back to the layout from before a change, and see the layout data this version keeps but cannot use.',
    sources: [panel('layout_history')],
    keywords: ['layout history', 'restore layout', 'undo layout', 'previous layout', 'recover layout', 'layout backup', 'layout data', 'newer version'],
  },
  {
    id: 'navigation', group: 'layout', title: 'Navigation', icon: 'navigation',
    description: 'Bottom bar, sidebar, custom tabs, enabled modules and starter presets.',
    sources: [tab('modules')],
    keywords: ['navigation', 'tabs', 'sidebar', 'bottom bar', 'mobile nav', 'enabled modules', 'presets', 'custom tabs', 'favorites'],
  },
  {
    id: 'module_customization', group: 'layout', title: 'Module layouts & customization', icon: 'sliders',
    description: 'Give individual modules their own layout, and choose which sections, actions and settings each shows.',
    sources: [panel('module_layouts')],
    keywords: ['module layouts', 'per module', 'override', 'inherit', 'customize', 'visibility', 'hide', 'show', 'sections', 'buttons', 'actions', 'placement', 'reorder', 'reset'],
  },
  {
    id: 'module_settings', group: 'layout', title: 'Module settings', icon: 'grid',
    description: 'Every module’s own settings page: Today, Tasks, Calendar, Chores, Music, Time, Notes, Finance and the rest.',
    sources: [panel('module_settings')],
    keywords: ['module settings', 'defaults', 'tasks', 'calendar', 'chores', 'music', 'notes', 'alarms', 'finance', 'lab', 'today'],
  },
  {
    id: 'notifications', group: 'people', title: 'Notifications', icon: 'bell',
    description: 'Permissions, exact alarms, chimes, volume, quiet hours and per-category alerts.',
    sources: [tab('notifications')],
    keywords: ['notifications', 'alarms', 'sound', 'volume', 'chime', 'quiet hours', 'lock screen', 'exact alarm', 'vibration', 'push'],
  },
  {
    id: 'accounts', group: 'people', title: 'Accounts & profiles', icon: 'users',
    description: 'Family member profiles and cross-profile sharing.',
    sources: [tab('profiles', 'dp-settings-profiles')],
    keywords: ['accounts', 'profiles', 'family', 'member', 'owner', 'sharing'],
  },
  {
    id: 'workspaces', group: 'people', title: 'Workspaces & families', icon: 'briefcase',
    description: 'Separate Personal and Work workspaces, and automatic workspace schedules.',
    sources: [tab('profiles', 'dp-settings-workspaces')],
    keywords: ['workspaces', 'workspace', 'personal', 'work', 'family', 'schedule rules'],
  },
  {
    id: 'connections', group: 'data', title: 'Connections & integrations', icon: 'plug',
    description: 'Server addresses and failover, Home Assistant and connected self-hosted services.',
    sources: [tab('connections', undefined, 'Connections & failover'), tab('integrations', undefined, 'Integrations')],
    keywords: ['connections', 'integrations', 'failover', 'lan', 'tailscale', 'magicdns', 'https', 'endpoints', 'home assistant', 'navidrome', 'ollama', 'timeout'],
  },
  {
    id: 'offline', group: 'data', title: 'Sync & offline', icon: 'refresh',
    description: 'Sync mode, offline-first sync policy, the server and merge conflicts.',
    sources: [tab('sync')],
    keywords: ['sync', 'offline', 'server', 'docker', 'outbox', 'conflicts', 'wifi only', 'charging'],
  },
  {
    id: 'data_storage', group: 'data', title: 'Data & storage', icon: 'hard-drive',
    description: 'How much this device stores, persistent storage, and where records, media and the music cache live.',
    sources: [panel('data_storage')],
    keywords: ['data', 'storage', 'space', 'quota', 'persistent', 'cache', 'database', 'indexeddb'],
  },
  {
    id: 'security', group: 'data', title: 'Security & privacy', icon: 'shield',
    description: 'Server sign-in, pairing codes, authorized devices and credential rotation.',
    sources: [tab('sync', 'dp-settings-security')],
    keywords: ['security', 'privacy', 'authentication', 'passphrase', 'pairing', 'authorized devices', 'sign in', 'sign out', 'credential', 'rotation', 'token'],
  },
  {
    id: 'accessibility', group: 'system', title: 'Accessibility', icon: 'accessibility',
    description: 'Text size, spacing, scale, contrast, motion, haptics and right-to-left layout.',
    sources: [panel('accessibility')],
    keywords: ['accessibility', 'text size', 'font size', 'zoom', 'scale', 'contrast', 'reduced motion', 'haptics', 'rtl', 'screen reader', 'large text'],
  },
  {
    id: 'performance', group: 'system', title: 'Performance', icon: 'gauge',
    description: 'Low-energy mode, motion and paper effects that cost battery or speed.',
    sources: [panel('performance')],
    keywords: ['performance', 'speed', 'battery', 'low energy', 'animation', 'effects', 'grain'],
  },
  {
    id: 'backups', group: 'system', title: 'Backups & recovery', icon: 'archive',
    description: 'Full ZIP and JSON backups, restore preview with undo and direct disk saves.',
    sources: [tab('export')],
    keywords: ['backup', 'backups', 'restore', 'recovery', 'zip', 'json', 'disk', 'undo'],
  },
  {
    id: 'import_export', group: 'system', title: 'Import & export', icon: 'download',
    description: 'Export or import layout profiles and theme packs; records import and export live in Backups.',
    sources: [panel('import_export')],
    keywords: ['import', 'export', 'layout export', 'theme pack', 'dmtheme', 'print', 'transfer'],
  },
  {
    id: 'updates', group: 'system', title: 'Software updates', icon: 'sparkles',
    description: 'Verified update channel checks, release notes, pre-update backups and server version.',
    sources: [tab('updates')],
    keywords: ['updates', 'software update', 'verified channel', 'version', 'changelog', 'upgrade', 'apk', 'windows', 'docker'],
  },
  {
    id: 'diagnostics', group: 'system', title: 'Diagnostics', icon: 'activity',
    description: 'Storage diagnostics, damaged record repair, held alarm recovery and push delivery checks.',
    sources: [tab('sync', 'dp-settings-diagnostics')],
    keywords: ['diagnostics', 'repair', 'damaged', 'held alarms', 'storage health', 'push test', 'troubleshooting'],
  },
  {
    id: 'advanced', group: 'system', title: 'Advanced administration', icon: 'award',
    description: 'Plan and licensing, owner entitlement verification.',
    sources: [tab('plan')],
    keywords: ['advanced', 'administration', 'admin', 'plan', 'licensing', 'license', 'free', 'pro', 'entitlement', 'owner'],
  },
  {
    id: 'about', group: 'system', title: 'About Planaday', icon: 'info',
    description: 'Version, platform, build and where this device keeps its data.',
    sources: [panel('about')],
    keywords: ['about', 'version', 'build', 'platform', 'release', 'help'],
  },
];

/**
 * Prompt 2.4.1: the recovery and essentials links. The Settings Center shows them at its root in every presentation,
 * and no layout, interface mode or customization can hide them, so a user who has hidden too much can always reach
 * module settings, a safe layout reset (with confirmation and a restore point), their account, backups, export,
 * diagnostics and Software Updates. Settings itself stays reachable from the top bar's gear, the Phone navigation
 * sheet's pinned Settings button and Ctrl+, (Cmd+, on a Mac).
 */
export const CENTER_RECOVERY_LINKS: readonly { id: string; label: string; category: CenterCategoryId }[] = [
  { id: 'modules', label: 'Module settings', category: 'module_settings' },
  { id: 'layout-reset', label: 'Reset layouts safely', category: 'presentation_modes' },
  { id: 'account', label: 'Account', category: 'accounts' },
  { id: 'backups', label: 'Backups', category: 'backups' },
  { id: 'export', label: 'Export', category: 'import_export' },
  { id: 'diagnostics', label: 'Diagnostics', category: 'diagnostics' },
  { id: 'updates', label: 'Software updates', category: 'updates' },
];

const BY_ID = new Map<CenterCategoryId, CenterCategory>(CENTER_CATEGORIES.map(category => [category.id, category]));

export function centerCategory(id: CenterCategoryId): CenterCategory {
  return BY_ID.get(id) ?? CENTER_CATEGORIES[0];
}

export function isCenterCategoryId(value: unknown): value is CenterCategoryId {
  return typeof value === 'string' && BY_ID.has(value as CenterCategoryId);
}

/** Earlier (Prompt 2.1) category IDs and aliases, mapped to where that content lives now. */
const LEGACY_TO_CENTER: Record<string, { category: CenterCategoryId; module?: LayoutModuleId }> = {
  appearance: { category: 'appearance' },
  notifications: { category: 'notifications' },
  music: { category: 'module_settings', module: 'music' },
  accounts: { category: 'accounts' },
  modules: { category: 'navigation' },
  connections: { category: 'connections' },
  integrations: { category: 'connections' },
  sync: { category: 'offline' },
  security: { category: 'security' },
  diagnostics: { category: 'diagnostics' },
  backups: { category: 'backups' },
  schedule: { category: 'general' },
  updates: { category: 'updates' },
  plan: { category: 'advanced' },
};

export interface CenterTarget {
  category: CenterCategoryId | null;
  module?: LayoutModuleId;
  settingId?: string;
}

/** Resolves any settings slug (new category, module page, setting, or an earlier category or alias). */
export function resolveCenterTarget(input: string | null | undefined): CenterTarget | null {
  if (!input) return null;
  const cleaned = input.trim().replace(/^#/, '').replace(/^settings\/?/i, '').split(/[?#]/)[0];
  if (!cleaned) return { category: null };
  const [first, ...rest] = cleaned.split('/');
  const head = first.toLowerCase();
  if (head === 'module') {
    const module = rest[0];
    if (isLayoutModuleId(module)) return { category: 'module_settings', module, ...(rest[1] ? { settingId: rest.slice(1).join('/') } : {}) };
    return { category: 'module_settings' };
  }
  // Hyphenated forms of the new IDs (`#settings/layout-explorer`) resolve too.
  const category = isCenterCategoryId(head) ? head : isCenterCategoryId(head.replace(/-/g, '_')) ? head.replace(/-/g, '_') as CenterCategoryId : null;
  if (category) {
    if (MODULE_SCOPED.has(category) && isLayoutModuleId(rest[0])) return { category, module: rest[0] };
    return { category, ...(rest.length ? { settingId: rest.join('/') } : {}) };
  }
  const legacy = resolveSettingsCategory(head);
  if (legacy) {
    const mapped = LEGACY_TO_CENTER[legacy.id];
    if (mapped) return { category: mapped.category, ...(mapped.module ? { module: mapped.module } : {}) };
  }
  return null;
}

export function parseCenterHash(hash: string): { isSettings: boolean; target: CenterTarget | null } {
  const cleaned = hash.trim().replace(/^#/, '');
  const lower = cleaned.toLowerCase();
  if (lower !== 'settings' && !lower.startsWith('settings/')) return { isSettings: false, target: null };
  return { isSettings: true, target: resolveCenterTarget(cleaned) ?? { category: null } };
}

/** Categories whose pages can open on one module (`#settings/module_customization/chores`). */
const MODULE_SCOPED = new Set<CenterCategoryId>(['module_customization', 'layout_explorer']);

export function buildCenterHash(target: CenterTarget | null): string {
  if (!target || !target.category) return '#settings';
  if (target.category === 'module_settings' && target.module) {
    return `#settings/module/${target.module}${target.settingId ? `/${target.settingId}` : ''}`;
  }
  if (MODULE_SCOPED.has(target.category) && target.module) return `#settings/${target.category}/${target.module}`;
  return `#settings/${target.category}${target.settingId ? `/${target.settingId}` : ''}`;
}

export function searchCenterCategories(query: string): CenterCategory[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [...CENTER_CATEGORIES];
  return CENTER_CATEGORIES.filter(category => {
    const hay = `${category.id} ${category.title} ${category.description} ${category.keywords.join(' ')}`.toLowerCase();
    return words.every(word => hay.includes(word));
  });
}
