import { describe, expect, it, vi } from 'vitest';
import { createDefaultSettings } from '../src/core/db';
import { CHORE_INTERVAL_MAX, CHORE_INTERVAL_UNITS } from '../src/core/recurrence';
import { planSettingWrite, SETTINGS_REGISTRY } from '../src/core/registry/settingsRegistry';
import { buildLibrary, follow, library, resolve, search, type Host } from '../src/help/library';

function simple(): Host {
  const settings = createDefaultSettings();
  settings.interfaceMode = 'simple';
  settings.enabledModules = { ...settings.enabledModules, shared: true, ai: true };
  settings.hiddenSidebarViews = [];
  settings.familyProfiles = settings.familyProfiles.slice(0, 1);
  settings.simpleModeOverrides = {};
  return { settings, platform: 'windows', mode: () => 'simple', online: true, preview: false,
    permits: () => true, navigate: vi.fn(() => true), close: vi.fn() };
}

describe('Help instructions and recovery', () => {
  it('offers the profile path only for Shared Family and checks the live account', () => {
    const h = simple();
    for (const id of ['module.shared', 'action.shared.open']) {
      const result = resolve(library().entries.get(id)!, h);
      expect(result).toMatchObject({ state: 'Hidden', allowed: false, recovery: 'center.accounts' });
      expect(result.reason).toMatch(/sign in.*two family profiles/i);
      expect(follow(id,h)).toBe(result.reason);
    }
    expect(h.navigate).not.toHaveBeenCalled();
    h.settings.signedInUserId = 'fixture';
    expect(follow('module.shared',h)).toBeNull();
    h.permits = () => false;
    expect(follow('module.shared',h)).toMatch(/permission/i);
    expect(h.navigate).toHaveBeenCalledTimes(1);
  });

  it('requires both AI opt-ins and never changes either for the user', () => {
    const h = simple();
    const entry = library().entries.get('module.ai_assistant')!;
    for (const enabled of [false, true]) for (const visible of [false, true]) {
      h.settings.aiEnabled = enabled;
      h.settings.simpleModeOverrides = { ai_assistant: visible };
      const before = JSON.stringify(h.settings);
      const result = resolve(entry,h);
      expect(result.allowed).toBe(enabled && visible);
      if (!enabled) expect(result.reason).toContain('Provider & Privacy');
      if (!visible) expect(result.reason).toContain('Local / BYOK AI Assistant');
      expect(JSON.stringify(h.settings)).toBe(before);
    }
    h.settings.enabledModules.ai = false;
    expect(resolve(entry,h).state).toBe('Disabled');
  });

  it('keeps the selected language index through navigation and replaces it on locale change', () => {
    const host = simple();
    const first = library('es-MX');
    expect(search(first,host,'módulo oculto')[0].entry.id).toBe('article.hidden');
    expect(first.entries.get('article.hidden')!.language).toBe('es-mx');
    expect(follow('module.guide',host)).toBeNull();
    expect(library('es-MX')).toBe(first);
    const next = library('fr');
    expect(next).not.toBe(first);
    expect(next.entries.get('article.hidden')!.language).toBe('en');
    expect(search(next,host,'módulo oculto')).toHaveLength(0);
    expect(library('es-MX')).not.toBe(first);
  });

  it('matches the stored whole-number limits when switching a chore default unit', () => {
    const device = { id: 'device-prefs' } as const;
    for (const [amount, unit] of [['recurrence','recurrenceUnit'],['snoozeValue','snoozeUnit']]) {
      const field = (name: string) => SETTINGS_REGISTRY.find(s => s.id === 'chores.defaults.' + name)!;
      for (const u of CHORE_INTERVAL_UNITS) {
        const settings = createDefaultSettings();
        const write = (name: string, value: unknown) =>
          Object.assign(settings, planSettingWrite(field(name),value,settings,device).settings);
        write(amount,3650);
        write(unit,u);
        expect(field(amount).read!(settings,device)).toBe(CHORE_INTERVAL_MAX[u]);
        write(amount,1.6);
        expect(field(amount).read!(settings,device)).toBe(2);
        for (const name of [amount,unit]) {
          const text = library().entries.get('setting.' + field(name).id)!.body.join(' ');
          expect(text).toContain('1 to ' + CHORE_INTERVAL_MAX[u] + ' ' + u);
        }
      }
    }
  });

  it('supplies actual control choices and bounds for every individual setting', () => {
    const entries = buildLibrary();
    for (const setting of SETTINGS_REGISTRY) {
      const c = setting.control;
      if (c.kind === 'panel') continue;
      const entry = entries.get('setting.' + setting.id)!;
      const body = entry.body.join(' ');
      expect(body, setting.id).toContain('Default');
      if (c.kind === 'select') for (const option of c.options) expect(body).toContain(option.label);
      if (c.kind === 'number') expect(body).toContain(c.min + ' to ' + c.max);
      for (const dep of setting.dependsOn ?? []) expect(entry.related).toContain('setting.' + dep);
    }
  });
});

import { FEATURE_DIRECTORY } from '../src/modules/life/GuideView';
import { LAYOUT_MODULES } from '../src/core/layout/layoutModules';
import { helpNavigation } from '../src/help/HelpCenter';
import { CENTER_CATEGORIES } from '../src/core/registry/settingsCenterCategories';

describe('Directory and offline discovery', () => {
  it('uses live locations for every view and registered Settings category', () => {
    expect(new Set(FEATURE_DIRECTORY.map(row => row.view))).toEqual(new Set(LAYOUT_MODULES.flatMap(m => m.views)));
    for (const row of FEATURE_DIRECTORY) {
      expect(row.summary.length).toBeGreaterThan(30);
      if (row.center) expect(row.where).toBe('Settings → ' + CENTER_CATEGORIES.find(c => c.id === row.center)!.title);
    }
  });

  it('reopens the same Settings destination after leaving it and still honors the leave guard', () => {
    const original = location.hash;
    try {
      history.replaceState(null, '', '#settings/notifications');
      const open = vi.fn();
      const target = {view:'settings',center:{category:'notifications'}} as const;
      expect(helpNavigation(() => false, open)(target)).toBe(false);
      expect(open).not.toHaveBeenCalled();
      expect(helpNavigation(() => true, open)(target)).toBe(true);
      expect(open).toHaveBeenCalledWith('settings');
    } finally {
      history.replaceState(null, '', original || '#');
      sessionStorage.removeItem('planaday.pending-settings-tab');
    }
  });

  it('separates offline instructions from tasks that require a server', () => {
    const host = {...simple(), online:false};
    const find = (offline: string) => search(library(),host,'',{offline}).map(hit => hit.entry.id);
    const yes = find('yes');
    expect(yes).toEqual(expect.arrayContaining(['article.diary-save','article.alarm-check','article.music-counts']));
    expect(yes).not.toContain('article.music-connect');
    expect(find('no')).toEqual(expect.arrayContaining(['article.music-connect','article.updates']));
  });
});
