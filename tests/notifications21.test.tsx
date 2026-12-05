// @vitest-environment jsdom
import fs from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  NOTIFICATION_CATEGORIES,
  NOTIFICATION_PRODUCER_AUDIT,
  formatNotificationContent,
  resolveCategoryPrefs,
  sanitizeCategoryActions,
  toggleCategoryAction,
} from '../src/core/notificationCategories';
import { DEFAULT_NOTIFICATION_PREFS, db, getOrInitSettings } from '../src/core/db';
import { AppProvider, useApp } from '../src/core/AppContext';
import { NotificationCategoriesPanel } from '../src/components/Settings/NotificationCategoriesPanel';

let host: HTMLDivElement | null = null;
let root: Root | null = null;

async function flush(ms = 80) {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
}

const Harness: React.FC = () => {
  const { settings, patchSettings, pushToast } = useApp();
  return <NotificationCategoriesPanel settings={settings} onPatchSettings={patchSettings} pushToast={pushToast} />;
};

beforeEach(async () => {
  await db.settings.clear();
  await getOrInitSettings();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  if (root) {
    await act(async () => { root!.unmount(); });
  }
  root = null;
  host?.remove();
  host = null;
  delete (window as unknown as { Capacitor?: unknown }).Capacitor;
  vi.restoreAllMocks();
});

describe('Prompt 2.1 Checkpoint F — Shared notification categories, privacy, actions & producer audit', () => {
  it('enforces Android action limits, mandatory Alarm Dismiss, and strips unsupported actions', () => {
    // Alarms: Dismiss is mandatory and cannot be removed; unsupported actions are stripped
    expect(sanitizeCategoryActions('alarms', ['snooze', 'fake_action'])).toEqual(['dismiss', 'snooze']);
    expect(toggleCategoryAction('alarms', ['dismiss', 'snooze'], 'dismiss')).toEqual(['dismiss', 'snooze']);
    expect(toggleCategoryAction('alarms', ['dismiss', 'snooze'], 'snooze')).toEqual(['dismiss']);

    // Timers: max 3 actions enforced
    const three = sanitizeCategoryActions('timers', ['pause_resume', 'add_1m', 'stop', 'restart']);
    expect(three).toEqual(['pause_resume', 'add_1m', 'stop']);
    // Attempting to add a 4th while already at 3 does not exceed the Android limit
    expect(toggleCategoryAction('timers', three, 'restart')).toEqual(['pause_resume', 'add_1m', 'stop']);
    // Removing one frees a slot
    const two = toggleCategoryAction('timers', three, 'add_1m');
    expect(two).toEqual(['pause_resume', 'stop']);
    expect(toggleCategoryAction('timers', two, 'restart')).toEqual(['pause_resume', 'stop', 'restart']);

    // Reminders & Updates honestly expose 0 quick actions (deferred to Prompt 12)
    expect(sanitizeCategoryActions('reminders', ['snooze', 'done'])).toEqual([]);
    expect(sanitizeCategoryActions('updates', ['install'])).toEqual([]);
  });

  it('formats notification content according to full, compact and private / lock-screen privacy preferences', () => {
    const full = formatNotificationContent('reminders', 'Upcoming Event: Oncology Consult', 'Starts in 15m\nBring labs and insurance card', {
      ...DEFAULT_NOTIFICATION_PREFS,
      categoryPrefs: { reminders: { detailLevel: 'full', hideSensitiveOnLockScreen: false } },
    });
    expect(full.title).toContain('Oncology Consult');
    expect(full.body).toContain('Bring labs');

    const compact = formatNotificationContent(
      'reminders',
      'Upcoming Event: Standup',
      'Starts in 10m at Room B — review sprint checklist and deployment notes for next week\nSecond line',
      {
        ...DEFAULT_NOTIFICATION_PREFS,
        categoryPrefs: { reminders: { detailLevel: 'compact', hideSensitiveOnLockScreen: false } },
      },
    );
    expect(compact.title).toBe('Upcoming Event: Standup');
    expect(compact.body.length).toBeLessThanOrEqual(72);
    expect(compact.body).not.toContain('Second line');

    const priv = formatNotificationContent('reminders', 'Upcoming Event: Private Medical', 'Details inside', {
      ...DEFAULT_NOTIFICATION_PREFS,
      categoryPrefs: { reminders: { detailLevel: 'private', hideSensitiveOnLockScreen: true } },
    });
    expect(priv.title).toBe('Planaday Reminder');
    expect(priv.body).not.toContain('Private Medical');

    const lockHidden = formatNotificationContent('alarms', 'Doctor Visit Alarm', 'Leave by 8:30', {
      ...DEFAULT_NOTIFICATION_PREFS,
      categoryPrefs: { alarms: { detailLevel: 'full', hideSensitiveOnLockScreen: true } },
    });
    expect(lockHidden.body).toBe('Scheduled alarm alert');
  });

  it('renders NotificationCategoriesPanel, syncs category choices to native prefs/music config, and opens Android notification settings', async () => {
    const openNotifMock = vi.fn().mockResolvedValue({ ok: true });
    (window as unknown as { Capacitor?: unknown }).Capacitor = {
      isNativePlatform: () => true,
      getPlatform: () => 'android',
      Plugins: {
        PlanadayAlarmAudio: {
          openNotificationSettings: openNotifMock,
        },
      },
    };

    await act(async () => {
      root!.render(
        <AppProvider>
          <Harness />
        </AppProvider>,
      );
    });
    await flush(140);

    // Every supported category renders
    for (const def of NOTIFICATION_CATEGORIES) {
      expect(host!.querySelector(`[data-testid="notif-category-${def.id}"]`)).not.toBeNull();
    }

    // Open Android System Notification Settings button works
    const sysBtn = host!.querySelector<HTMLButtonElement>('[data-testid="open-system-notification-settings"]')!;
    expect(sysBtn).not.toBeNull();
    await act(async () => { sysBtn.click(); });
    expect(openNotifMock).toHaveBeenCalledTimes(1);

    // Change Reminders detail level to Private
    const remSelect = host!.querySelector<HTMLSelectElement>('select[aria-label="Reminders (Calendar Events & Chores) detail level"]')!;
    await act(async () => {
      remSelect.value = 'private';
      remSelect.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await flush(100);
    const afterRem = await getOrInitSettings();
    expect(resolveCategoryPrefs('reminders', afterRem.notificationPrefs).detailLevel).toBe('private');

    // Toggle Timers lock-screen privacy -> syncs timerLockScreenVisible = false
    const timerLock = host!.querySelector<HTMLInputElement>('input[aria-label="Hide sensitive lock-screen details for Countdown Timers"]')!;
    await act(async () => { timerLock.click(); });
    await flush(100);
    const afterTimer = await getOrInitSettings();
    expect(afterTimer.notificationPrefs.timerLockScreenVisible).toBe(false);

    // Change Music tap destination -> syncs musicConfig.mediaNotificationDestination
    const musicDest = host!.querySelector<HTMLSelectElement>('select[aria-label="Music notification tap destination"]')!;
    expect(musicDest.value).toBe('player'); // Default opens Now Playing
    await act(async () => {
      musicDest.value = 'details';
      musicDest.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await flush(100);
    expect((await getOrInitSettings()).musicConfig?.mediaNotificationDestination).toBe('details');
  });

  it('verifies every audited Android notification channel and MediaSession tap-to-Now-Playing chain exists in source', () => {
    const rootDir = process.cwd();
    const alarmService = fs.readFileSync(path.join(rootDir, 'android-native/PlanadayAlarmAudioService.java'), 'utf8');
    const chronoPlugin = fs.readFileSync(path.join(rootDir, 'android-native/PlanadayChronometerPlugin.java'), 'utf8');
    const mediaService = fs.readFileSync(path.join(rootDir, 'android-native/PlanadayMediaService.java'), 'utf8');
    const mediaPlugin = fs.readFileSync(path.join(rootDir, 'android-native/PlanadayMediaPlugin.java'), 'utf8');
    const configureAndroid = fs.readFileSync(path.join(rootDir, 'scripts/configure-android.mjs'), 'utf8');
    const nativeAlarms = fs.readFileSync(path.join(rootDir, 'src/core/nativeAlarms.ts'), 'utf8');
    const updatePlatforms = fs.readFileSync(path.join(rootDir, 'src/core/softwareUpdatePlatforms.ts'), 'utf8');
    const miniPlayer = fs.readFileSync(path.join(rootDir, 'src/components/Shell/MusicMiniPlayer.tsx'), 'utf8');

    // All declared Android channel IDs exist in actual native/TS code
    expect(alarmService).toContain('planaday_alarm_stream');
    expect(alarmService).toContain('planaday_alarm_controls');
    expect(alarmService).toContain('planaday_reminder_stream');
    expect(chronoPlugin).toContain('planaday_chronometer');
    expect(nativeAlarms).toContain("'planaday_alerts'");
    expect(nativeAlarms).toContain("'planaday_status'");
    expect(updatePlatforms).toContain("'planaday-software-updates'");

    // MediaSession metadata, custom commands & tap-to-Now-Playing chain
    expect(mediaService).toContain('.setTitle(');
    expect(mediaService).toContain('.setArtist(');
    expect(mediaService).toContain('.setAlbumTitle(');
    expect(mediaService).toContain('setArtworkData(');
    expect(mediaService).toContain('.setSessionActivity(sessionActivityPi)');
    expect(mediaService).toContain('open_music_notification');
    expect(configureAndroid).toContain('PlanadayMediaPlugin.openMediaNotification()');
    expect(mediaPlugin).toContain('consumeNotificationNavigation');
    expect(miniPlayer).toContain("mediaNotificationDestination ?? 'player'");
    expect(miniPlayer).toContain('musicPlayer.setNowPlayingOpen(true)');

    // Audit table covers all 14 active and deferred categories transparently
    expect(NOTIFICATION_PRODUCER_AUDIT.length).toBeGreaterThanOrEqual(14);
    expect(NOTIFICATION_PRODUCER_AUDIT.some((r) => r.category === 'Tasks & Routines' && r.status.includes('Prompt 12'))).toBe(true);
    expect(NOTIFICATION_PRODUCER_AUDIT.some((r) => r.category === 'Smart Home & Automations' && r.status.includes('Prompt 12'))).toBe(true);
  });
});
