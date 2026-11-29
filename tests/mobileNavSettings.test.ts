import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_MOBILE_PRIMARY_TABS, MOBILE_NAV_LABEL_MAP, resolveMobilePinnedTabs } from '../src/components/Shell/MobileNav';
import { db, getDevicePrefs, getOrInitSettings, saveDevicePrefs } from '../src/core/db';

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()));
});

describe('Mobile Bottom Navigation Customization, Device Scope & Startup Migration', () => {
  it('sets new-user defaults to Flow Calendar startup and 4 core bottom tabs + More', async () => {
    const fresh = await getOrInitSettings();
    expect(fresh.startupView).toBe('calendar');
    expect(fresh.calendarDateClickAction).toBe('open_day');
    expect(fresh.mobilePrimaryTabs).toEqual(['calendar', 'notes', 'tasks', 'chores']);
  });

  it('migrates legacy existing users without startupView safely to today without clobbering their existing bottom tabs', async () => {
    await db.settings.put({
      id: 'app-settings',
      plannerTitle: 'My Legacy Planner',
      mobilePrimaryTabs: ['home', 'today', 'tasks', 'notes'],
    } as never);

    const migrated = await getOrInitSettings();
    expect(migrated.startupView).toBe('today');
    expect(migrated.mobilePrimaryTabs).toEqual(['home', 'today', 'tasks', 'notes']);
  });

  it('clamps pinned mobile tabs to 2..5 items, keeps custom:<id> tabs valid, and isolates device-local overrides', async () => {
    const allowed = new Set<string>(Object.keys(MOBILE_NAV_LABEL_MAP));
    const customIds = new Set<string>(['ctab_lab']);

    // Over-limit (>5) gets capped cleanly at 5 unique items
    const resolved5 = resolveMobilePinnedTabs(
      ['calendar', 'custom:ctab_lab', 'notes', 'tasks', 'chores', 'finance', 'calendar'],
      allowed,
      customIds,
    );
    expect(resolved5).toEqual(['calendar', 'custom:ctab_lab', 'notes', 'tasks', 'chores']);

    // Under-limit (<2) or removed custom tab auto-backfills at least 2 valid items
    const resolvedMin = resolveMobilePinnedTabs(['custom:deleted_id'], allowed, customIds);
    expect(resolvedMin.length).toBeGreaterThanOrEqual(2);
    expect(resolvedMin[0]).toBe(DEFAULT_MOBILE_PRIMARY_TABS[0]);

    // Device-local prefs persist independently in db.settings['device-prefs']
    const saved = await saveDevicePrefs({
      mobilePrimaryTabs: ['custom:ctab_lab', 'tasks'],
      mobileNavCustomLabels: { 'custom:ctab_lab': 'Lab' },
      sidebarWidthPx: 292,
    });
    expect(saved.sidebarWidthPx).toBe(292);
    const loaded = await getDevicePrefs();
    expect(loaded.mobilePrimaryTabs).toEqual(['custom:ctab_lab', 'tasks']);
    expect(loaded.mobileNavCustomLabels?.['custom:ctab_lab']).toBe('Lab');
  });
});
