// Prompt 2.1 (Checkpoint G): canonical Settings categories, search metadata and `#settings/<category>` deep links.
// Keeps existing desktop tab identifiers intact while giving Phone Mode a clean nested category hierarchy and making
// every settings area directly linkable across platforms.

export type SettingsTabId =
  | 'theme'
  | 'notifications'
  | 'profiles'
  | 'modules'
  | 'integrations'
  | 'connections'
  | 'sync'
  | 'export'
  | 'schedule'
  | 'plan'
  | 'updates'
  | 'music';

export type SettingsCategoryId =
  | 'appearance'
  | 'notifications'
  | 'music'
  | 'accounts'
  | 'modules'
  | 'connections'
  | 'integrations'
  | 'sync'
  | 'security'
  | 'diagnostics'
  | 'backups'
  | 'schedule'
  | 'updates'
  | 'plan';

export type SettingsGroupId = 'personalization' | 'connections' | 'protection';

export interface SettingsCategoryDef {
  id: SettingsCategoryId;
  tab: SettingsTabId;
  group: SettingsGroupId;
  title: string;
  description: string;
  /** Optional element ID inside the target tab to focus/scroll into view. */
  anchorId?: string;
  /** Alternate URL slugs or event tab names that resolve to this category. */
  aliases: readonly string[];
  /** Search terms matched by Settings search. */
  keywords: readonly string[];
}

export const SETTINGS_GROUPS: readonly { id: SettingsGroupId; title: string }[] = [
  { id: 'personalization', title: 'Personalization & Experience' },
  { id: 'connections', title: 'Accounts, Workspaces & Connections' },
  { id: 'protection', title: 'Security, Diagnostics, Backups & Updates' },
] as const;

export const SETTINGS_CATEGORIES: readonly SettingsCategoryDef[] = [
  {
    id: 'appearance',
    tab: 'theme',
    group: 'personalization',
    title: 'Appearance & Presentation',
    description: 'Presentation modes (Simple, Advanced, Phone), themes, paper texture, contrast & branding.',
    aliases: ['theme', 'style', 'presentation', 'phone-mode'],
    keywords: ['theme', 'appearance', 'presentation', 'phone mode', 'simple', 'advanced', 'dark', 'light', 'paper', 'font', 'contrast', 'accent', 'categories', 'brand'],
  },
  {
    id: 'notifications',
    tab: 'notifications',
    group: 'personalization',
    title: 'Notifications, Sound & Alarms',
    description: 'OS permissions, exact alarms, chimes, volume, quiet hours & per-category alert controls.',
    aliases: ['alarms', 'sound', 'alerts'],
    keywords: ['notifications', 'alarms', 'timers', 'stopwatch', 'focus', 'sound', 'volume', 'chime', 'quiet hours', 'lock screen', 'exact alarm', 'vibration', 'chor', 'events', 'push'],
  },
  {
    id: 'music',
    tab: 'music',
    group: 'personalization',
    title: 'Music & Audio',
    description: 'Audio quality, Pure/Custom audio, equalizer, crossfade, mini-player layout & offline cache.',
    aliases: ['audio', 'player'],
    keywords: ['music', 'audio', 'navidrome', 'pure audio', 'equalizer', 'crossfade', 'mini player', 'lyrics', 'offline', 'cache', 'loudness'],
  },
  {
    id: 'modules',
    tab: 'modules',
    group: 'personalization',
    title: 'Navigation, Tabs & Modules',
    description: 'Custom tabs, bottom bar layout, enabled modules, startup page & starter presets.',
    aliases: ['navigation', 'tabs'],
    keywords: ['modules', 'tabs', 'sidebar', 'bottom navigation', 'mobile nav', 'startup', 'presets', 'sample data', 'scale'],
  },
  {
    id: 'schedule',
    tab: 'schedule',
    group: 'personalization',
    title: 'Clock, Rollover & Locale',
    description: 'Logical day rollover (Night Owl), time format, week start & regional formatting.',
    aliases: ['clock', 'rollover', 'locale'],
    keywords: ['clock', 'rollover', 'night owl', 'day boundary', 'week start', '12h', '24h', 'locale', 'timezone'],
  },
  {
    id: 'accounts',
    tab: 'profiles',
    group: 'connections',
    title: 'Accounts, Profiles & Workspaces',
    description: 'Family member profiles, cross-profile sharing & separate Personal / Work workspaces.',
    aliases: ['profiles', 'workspaces', 'family'],
    keywords: ['accounts', 'profiles', 'family', 'workspaces', 'sharing', 'member', 'owner'],
  },
  {
    id: 'connections',
    tab: 'connections',
    group: 'connections',
    title: 'Connections & Failover',
    description: 'Unified Connection Manager for LAN, Tailscale, MagicDNS & HTTPS endpoints.',
    aliases: ['failover', 'endpoints'],
    keywords: ['connections', 'failover', 'lan', 'tailscale', 'magicdns', 'https', 'endpoints', 'navidrome', 'ollama', 'gpu'],
  },
  {
    id: 'integrations',
    tab: 'integrations',
    group: 'connections',
    title: 'Integrations',
    description: 'Home Assistant Smart Home & connected self-hosted services.',
    aliases: ['smart-home', 'home-assistant'],
    keywords: ['integrations', 'smart home', 'home assistant', 'devices', 'dashboards'],
  },
  {
    id: 'sync',
    tab: 'sync',
    group: 'connections',
    title: 'Sync & Storage',
    description: '3-mode synchronization, offline-first sync policy, server storage & merge conflicts.',
    aliases: ['storage', 'conflicts'],
    keywords: ['sync', 'offline', 'server', 'docker', 'sqlite', 'outbox', 'conflicts', 'gpu', 'storage'],
  },
  {
    id: 'security',
    tab: 'sync',
    group: 'protection',
    title: 'Security & Device Pairing',
    description: 'Server authentication, pairing codes, authorized devices & credential rotation.',
    anchorId: 'dp-settings-security',
    aliases: ['auth', 'pairing', 'devices'],
    keywords: ['security', 'authentication', 'passphrase', 'setup code', 'pairing', 'authorized devices', 'sign in', 'sign out', 'credential', 'rotation', 'token'],
  },
  {
    id: 'diagnostics',
    tab: 'sync',
    group: 'protection',
    title: 'Diagnostics & Recovery',
    description: 'Storage diagnostics, damaged record repair, held alarm recovery & push delivery checks.',
    anchorId: 'dp-settings-diagnostics',
    aliases: ['recovery', 'repair', 'health'],
    keywords: ['diagnostics', 'recovery', 'repair', 'damaged', 'held alarms', 'storage health', 'push test', 'sqlite backup'],
  },
  {
    id: 'backups',
    tab: 'export',
    group: 'protection',
    title: 'Backups, Restore & Export',
    description: 'Full ZIP/JSON backups, restore preview with undo, direct disk save & print-to-paper.',
    aliases: ['export', 'restore', 'backup'],
    keywords: ['backup', 'backups', 'restore', 'export', 'import', 'zip', 'json', 'disk', 'print', 'disaster recovery'],
  },
  {
    id: 'updates',
    tab: 'updates',
    group: 'protection',
    title: 'Software Updates',
    description: 'Verified update channel checks, release notes, pre-update backups & server version status.',
    aliases: ['update', 'release'],
    keywords: ['updates', 'software update', 'verified channel', 'version', 'changelog', 'upgrade', 'apk', 'windows', 'docker'],
  },
  {
    id: 'plan',
    tab: 'plan',
    group: 'protection',
    title: 'Plan & Licensing',
    description: 'Planaday Free, Pro features & signed owner entitlement verification.',
    aliases: ['licensing', 'pro'],
    keywords: ['plan', 'licensing', 'license', 'free', 'pro', 'entitlement', 'owner'],
  },
] as const;

const BY_ID = new Map<string, SettingsCategoryDef>();
for (const category of SETTINGS_CATEGORIES) {
  BY_ID.set(category.id, category);
  for (const alias of category.aliases) {
    if (!BY_ID.has(alias)) BY_ID.set(alias, category);
  }
}

export function resolveSettingsCategory(input: string | null | undefined): SettingsCategoryDef | null {
  if (!input) return null;
  const slug = input.trim().toLowerCase().replace(/^#/, '').replace(/^settings\/?/, '').split(/[?#]/)[0];
  if (!slug) return null;
  return BY_ID.get(slug) ?? null;
}

export function categoryForTab(tab: SettingsTabId): SettingsCategoryDef {
  return SETTINGS_CATEGORIES.find((c) => c.tab === tab) ?? SETTINGS_CATEGORIES[0];
}

export function parseSettingsHash(hash: string): { isSettings: boolean; category: SettingsCategoryDef | null } {
  const cleaned = hash.trim().replace(/^#/, '');
  if (!cleaned) return { isSettings: false, category: null };
  const lower = cleaned.toLowerCase();
  if (lower === 'settings' || lower === 'settings/') {
    return { isSettings: true, category: null };
  }
  if (lower.startsWith('settings/')) {
    const slug = lower.slice('settings/'.length).split(/[?#]/)[0];
    return { isSettings: true, category: resolveSettingsCategory(slug) };
  }
  return { isSettings: false, category: null };
}

export function buildSettingsHash(categoryId: SettingsCategoryId | null): string {
  return categoryId ? `#settings/${categoryId}` : '#settings';
}

export function searchSettingsCategories(query: string): SettingsCategoryDef[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...SETTINGS_CATEGORIES];
  return SETTINGS_CATEGORIES.filter((cat) => {
    const hay = `${cat.id} ${cat.title} ${cat.description} ${cat.aliases.join(' ')} ${cat.keywords.join(' ')}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}
