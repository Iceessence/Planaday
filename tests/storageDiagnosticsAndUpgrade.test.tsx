import { seedProtectedSettings } from './credentialFixtures';
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppProvider } from '../src/core/AppContext';
import { checkAccountAtStartup } from '../src/core/accountSession';
import {
  createDefaultSettings,
  db,
  getDevicePrefs,
  getOrInitSettings,
  saveDevicePrefs,
  storeBlob,
  updateSettings,
} from '../src/core/db';
import { offlineMusicDb } from '../src/core/offlineMusic';
import { createRecord, softDeleteRecord } from '../src/core/repository';
import {
  collectStorageDiagnostics,
  EXPECTED_ANDROID_LOCAL_ORIGIN,
  EXPECTED_WINDOWS_LOCAL_ORIGIN,
  formatSanitizedDiagnosticsReport,
} from '../src/core/storageDiagnostics';
import { loadStopwatches, persistedTimeState, saveStopwatches } from '../src/core/stopwatchService';
import { StorageDiagnosticsPanel } from '../src/components/Settings/StorageDiagnosticsPanel';
import type { CalendarEventPayload, ChorePayload } from '../src/core/types';

function cleanupRuntimeGlobals() {
  delete (window as unknown as { dayplanaDesktop?: unknown }).dayplanaDesktop;
  delete (window as unknown as { Capacitor?: unknown }).Capacitor;
}

describe('Storage Diagnostics and Android/Windows Upgrade Preservation (Prompt 1.3)', () => {
  let container: HTMLDivElement | null = null;
  let root: Root | null = null;

  beforeEach(async () => {
    cleanupRuntimeGlobals();
    await Promise.all([
      db.settings.clear(),
      db.records.clear(),
      db.blobs.clear(),
      db.outbox.clear(),
      db.revisions.clear(),
      db.timeLedger.clear(),
      db.drafts.clear(),
      db.syncConflicts.clear(),
      offlineMusicDb.downloads.clear(),
      offlineMusicDb.ratings.clear(),
      offlineMusicDb.listeningEvents.clear(),
    ]);
  });

  afterEach(async () => {
    if (root) {
      await act(async () => {
        root!.unmount();
      });
      root = null;
    }
    container?.remove();
    container = null;
    cleanupRuntimeGlobals();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('collects accurate read-only desktop diagnostics, distinguishes loopback origin from Docker sync server, and redacts private paths and secrets', async () => {
    await seedProtectedSettings({
      ...createDefaultSettings(),
      onboardingCompleted: true,
      operatingMode: 'docker-sync',
      syncServerUrl: 'http://192.168.1.50:3005',
      syncFallbackUrl: 'https://planner.example.ts.net?secret=should-strip',
      syncAuthToken: 'super-secret-bearer-token-12345',
      aiApiKey: 'sk-secret-ai-key-99999',
      ntfyPushUrl: 'https://ntfy.sh/private-topic-secret',
      signedInServerId: 'srv_home',
      signedInUserId: 'usr_owner',
      signedInUsername: 'owner',
      signedInDisplayName: 'Home Owner',
      signedInRole: 'owner',
      lastSyncSeq: 77,
      lastSyncAt: '2026-12-02T14:00:00.000Z',
    });
    await saveDevicePrefs({
      lastLocalBackupAt: '2026-12-02T13:30:00.000Z',
      lastLocalBackupFormat: 'zip',
    });

    const note = await createRecord('note', 'Upgrade Continuity Note', { content: 'Keep intact' });
    const trashed = await createRecord('task', 'Trashed Task', { priority: 'low', completed: false });
    await softDeleteRecord(trashed.id);
    await storeBlob(new Blob(['hello-blob'], { type: 'text/plain' }), 'sample.txt');

    await offlineMusicDb.ratings.put({
      key: 'local_primary:nav1:trk1',
      profileScope: 'local_primary',
      serverId: 'nav1',
      trackId: 'trk1',
      halfStars: 18,
      updatedAt: '2026-12-02T12:00:00.000Z',
      history: [],
    });

    (window as unknown as { dayplanaDesktop?: unknown }).dayplanaDesktop = {
      isDesktop: true,
      platform: 'win32',
      version: '5.0.7',
      getStorageIdentity: async () => ({
        expectedOrigin: EXPECTED_WINDOWS_LOCAL_ORIGIN,
        actualOrigin: EXPECTED_WINDOWS_LOCAL_ORIGIN,
        localPort: 41932,
        userDataDir: 'C:\\Users\\PrivateOwner\\AppData\\Roaming\\planaday-desktop',
        offlineMusicRootDir: 'C:\\Users\\PrivateOwner\\AppData\\Roaming\\planaday-desktop\\offline-music',
        singleInstanceLockHeld: true,
        userDataPinned: true,
        userDataSource: 'pinned',
        legacyProfiles: [{ name: 'dayplana-desktop', hasLocalDatabase: true }],
        desktopVersion: '5.0.7',
        electronVersion: '39.2.7',
        platform: 'win32',
      }),
    };

    const settingsBefore = await getOrInitSettings();
    const outboxBefore = await db.outbox.count();
    const devicePrefs = await getDevicePrefs();

    const snapshot = await collectStorageDiagnostics({
      settings: settingsBefore,
      devicePrefs,
      syncState: {
        status: 'synced',
        pendingCount: outboxBefore,
        conflictCount: 0,
        lastSyncAt: settingsBefore.lastSyncAt,
        serverReachable: true,
        activeServerUrl: 'http://192.168.1.50:3005',
      },
      serverStorage: {
        ok: true,
        app: 'planaday',
        dataDir: '/data',
        sqlitePath: '/data/dayplana.sqlite',
        sqliteSizeBytes: 65536,
        recordCount: 10,
        seq: 77,
        blobsDir: '/data/blobs',
        blobCount: 2,
        blobTotalBytes: 2048,
        sseClientCount: 1,
        uptimeSec: 3600,
        backupsDir: '/data/blobs/db-backups',
        backups: [{ name: 'dayplana-auto.sqlite', sizeBytes: 65536, modifiedAt: '2026-12-02T12:00:00.000Z' }],
      },
    });

    expect(snapshot.platform).toBe('electron-desktop');
    expect(snapshot.expectedOrigin).toBe(EXPECTED_WINDOWS_LOCAL_ORIGIN);
    expect(snapshot.actualOrigin).toBe(EXPECTED_WINDOWS_LOCAL_ORIGIN);
    expect(snapshot.originMatches).toBe(true);
    expect(snapshot.originRoleExplanation).toContain('NOT intended to be opened in a separate web browser');
    expect(snapshot.localProfileDir).toBe('C:\\Users\\PrivateOwner\\AppData\\Roaming\\planaday-desktop');
    expect(snapshot.desktopProfilePinned).toBe(true);
    expect(snapshot.legacyDesktopProfiles).toEqual([{ name: 'dayplana-desktop', hasLocalDatabase: true }]);
    expect(snapshot.desktopSingleInstanceLockHeld).toBe(true);
    expect(snapshot.databaseName).toBe('dayplana-v2');
    expect(snapshot.declaredSchemaVersion).toBe(3);
    expect(snapshot.counts.totalRecords).toBe(2);
    expect(snapshot.counts.activeRecords).toBe(1);
    expect(snapshot.counts.trashedRecords).toBe(1);
    expect(snapshot.counts.blobs).toBe(1);
    expect(snapshot.counts.pendingOutboxOps).toBe(outboxBefore);
    expect(snapshot.counts.offlineMusicRatings).toBe(1);
    expect(snapshot.backups.lastLocalBackupAt).toBe('2026-12-02T13:30:00.000Z');
    expect(snapshot.backups.lastServerBackupAt).toBe('2026-12-02T12:00:00.000Z');
    expect(snapshot.remoteServer.primaryUrl).toBe('http://192.168.1.50:3005');
    expect(snapshot.remoteServer.fallbackUrls).toEqual(['https://planner.example.ts.net']);

    // Read-only guarantee: settings and records untouched
    expect(await db.settings.get('app-settings')).toMatchObject({
      syncServerUrl: 'http://192.168.1.50:3005',
      syncAuthToken: 'super-secret-bearer-token-12345',
    });
    expect(await db.records.get(note.id)).toBeDefined();

    // Sanitized report must redact private local filesystem paths and omit all secrets/tokens
    const report = formatSanitizedDiagnosticsReport(snapshot);
    expect(report).toContain('[redacted local path]');
    expect(report).not.toContain('PrivateOwner');
    expect(report).not.toContain('super-secret-bearer-token-12345');
    expect(report).not.toContain('sk-secret-ai-key-99999');
    expect(report).not.toContain('private-topic-secret');
    expect(report).not.toContain('should-strip');
    // Prompt 1.3 audit: a copied report must not reveal server host names, IP addresses or the account name.
    expect(report).not.toContain('192.168.1.50');
    expect(report).not.toContain('planner.example');
    expect(report).not.toContain('Home Owner');
    expect(report).not.toContain('usr_owner');
    expect(report).toContain('http://[local network address]:3005');
    expect(report).toContain('https://[Tailscale address]');
    expect(report).toContain('Signed in (name omitted)');
    expect(report).toContain('Desktop profile folder: Pinned (planaday-desktop)');
    expect(report).toContain('Legacy desktop profiles kept (not used): dayplana-desktop (has local data)');
  });

  it('reports Android package identity and truthful Unavailable labels when metrics are unavailable', async () => {
    await seedProtectedSettings({ ...createDefaultSettings(), onboardingCompleted: true });
    (window as unknown as { Capacitor?: unknown }).Capacitor = {
      isNativePlatform: () => true,
      getPlatform: () => 'android',
      Plugins: {
        PlanadayAlarmAudio: {
          getDeviceDiagnostics: async () => ({
            packageName: 'com.dayplana.planner',
            versionName: '5.0.7',
            versionCode: 5042,
            androidApi: 36,
            signingCertificates: ['b380fd469c79a81e352df0da09117257435851bfb1f9195f5127fac83d2228c9'],
          }),
        },
      },
    };
    const origStorage = navigator.storage;
    Object.defineProperty(navigator, 'storage', { value: undefined, configurable: true });
    try {
      const settings = await getOrInitSettings();
      const snapshot = await collectStorageDiagnostics({ settings });
      expect(snapshot.platform).toBe('capacitor-native');
      expect(snapshot.expectedOrigin).toBe(EXPECTED_ANDROID_LOCAL_ORIGIN);
      expect(snapshot.localProfileDir).toBeNull();
      expect(snapshot.localProfileDirUnavailableReason).toMatch(/Unavailable on this platform/i);
      expect(snapshot.storageHealth.available).toBe(false);
      expect(snapshot.storageHealth.statusLabel).toBe('Unavailable');
      expect(snapshot.androidIdentity).toEqual({
        packageName: 'com.dayplana.planner',
        versionName: '5.0.7',
        versionCode: 5042,
        androidApi: 36,
        signingCertificates: ['b380fd469c79a81e352df0da09117257435851bfb1f9195f5127fac83d2228c9'],
      });
      const report = formatSanitizedDiagnosticsReport(snapshot);
      expect(report).toContain('Estimated local storage: Unavailable');
      expect(report).toContain('Last local backup: None recorded on this device');
      expect(report).toContain('Last server SQLite backup: Unavailable');
    } finally {
      Object.defineProperty(navigator, 'storage', { value: origStorage, configurable: true });
    }
  });

  it('renders StorageDiagnosticsPanel with an explicit origin mismatch alert when actual origin diverges from expected desktop origin', async () => {
    await db.settings.put({ ...createDefaultSettings(), onboardingCompleted: true });
    (window as unknown as { dayplanaDesktop?: unknown }).dayplanaDesktop = {
      isDesktop: true,
      platform: 'win32',
      version: '5.0.7',
      getStorageIdentity: async () => ({
        expectedOrigin: EXPECTED_WINDOWS_LOCAL_ORIGIN,
        actualOrigin: 'http://127.0.0.1:59999',
        localPort: 41932,
        userDataDir: 'C:\\Users\\Test\\AppData\\Roaming\\Planaday',
        singleInstanceLockHeld: true,
        desktopVersion: '5.0.7',
      }),
    };

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    await act(async () => {
      root!.render(
        <AppProvider>
          <StorageDiagnosticsPanel />
        </AppProvider>
      );
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });

    expect(container.textContent).toContain('Storage Diagnostics (Read-Only)');
    expect(container.textContent).toContain('Local Origin Mismatch!');
    expect(container.textContent).toContain('http://127.0.0.1:41932');
    expect(container.textContent).toContain('http://127.0.0.1:59999');
    expect(container.textContent).toContain('Local Storage Origin vs. Remote Docker Sync Server');
  });

  it('preserves full multi-category user data, settings, integrations, music metadata, outbox, and prevents onboarding reset on upgraded installs', async () => {
    // Simulate a pre-upgrade legacy settings row where onboardingCompleted was absent (undefined)
    const legacySettings = {
      ...createDefaultSettings(),
      plannerTitle: 'Owner Family Planner',
      operatingMode: 'docker-sync' as const,
      syncServerUrl: 'http://192.168.10.20:3005',
      syncFallbackUrl: 'https://home-planner.tail.ts.net',
      syncFallbackEndpoints: [{ url: 'http://100.64.0.10:3005', enabled: true }],
      syncAuthToken: 'persisted-owner-token',
      signedInServerId: 'srv_prod_fixture',
      signedInUserId: 'usr_owner',
      signedInUsername: 'owner',
      signedInDisplayName: 'Owner',
      signedInRole: 'owner' as const,
      lastSyncSeq: 120,
      themePresetId: 'dark-parchment',
      homeAssistantConfig: {
        ...createDefaultSettings().homeAssistantConfig!,
        enabled: true,
        localUrl: 'http://homeassistant.local:8123',
        pinnedEntityIds: ['light.kitchen'],
      },
      musicConfig: {
        ...createDefaultSettings().musicConfig!,
        enabled: true,
        activeServerId: 'nav_home',
        servers: [
          {
            id: 'nav_home',
            name: 'Home Navidrome',
            localUrl: 'http://192.168.10.20:4533',
            remoteUrl: 'https://music.tail.ts.net',
            username: 'listener',
            authMode: 'token' as const,
            useServerProxy: false,
          },
        ],
      },
      entitlement: {
        tier: 'pro' as const,
        source: 'self_hosted_owner' as const,
        verifiedAt: '2026-12-01T00:00:00.000Z',
        expiresAt: null,
        productId: null,
        licenseId: null,
        ownerLabel: 'Owner',
        offlineGraceUntil: null,
      },
    };
    delete (legacySettings as { onboardingCompleted?: boolean }).onboardingCompleted;
    await seedProtectedSettings(legacySettings);

    const note = await createRecord('note', 'Persisted Note', { content: 'Markdown body' });
    const task = await createRecord('task', 'Persisted Task', { priority: 'high', completed: false });
    const chore = await createRecord<ChorePayload>('chore', 'Water Plants', {
      room: 'Living Room',
      choreMode: 'after_completion',
      intervalDays: 4,
      difficulty: 1,
      checklist: [],
      linkedSupplies: [],
      nextDueDate: '2026-12-05',
      completions: [],
    });
    const event = await createRecord<CalendarEventPayload>('event', 'Family Dinner', {
      startDate: '2026-12-03',
      endDate: '2026-12-03',
      startTime: '18:00',
      endTime: '19:30',
      allDay: false,
      floating: false,
      timeZone: 'America/Los_Angeles',
      style: 'soft',
      eventStatus: 'confirmed',
    });
    const alarm = await createRecord('alarm', 'Morning Wake', {
      time: '06:30',
      enabled: true,
      scheduleType: 'recurring',
      repeatDays: [1, 2, 3, 4, 5],
      ringtone: 'classic_bell',
      volume: 65,
      rampSec: 20,
    });
    const trashed = await createRecord('note', 'Trashed Draft', { content: 'Still recoverable' });
    await softDeleteRecord(trashed.id);

    await offlineMusicDb.downloads.put({
      key: 'u_srv_prod_fixture_usr_owner_primary:nav_home:trk_99',
      profileScope: 'u_srv_prod_fixture_usr_owner_primary',
      serverId: 'nav_home',
      trackId: 'trk_99',
      playlistIds: ['pl_1'],
      track: {
        id: 'trk_99',
        serverId: 'nav_home',
        title: 'Sunrise',
        artist: 'Ambient Artist',
        album: 'Mornings',
        durationSec: 240,
      },
      quality: 'original',
      storageBackend: 'android_native_fs',
      fileUri: 'file:///storage/emulated/0/Android/data/com.dayplana.planner/files/planaday_music/trk_99.mp3',
      sizeBytes: 4096000,
      downloadedAt: '2026-12-01T10:00:00.000Z',
      verified: true,
    });

    persistedTimeState.swBaseMs = 45_000;
    persistedTimeState.swLaps = [{ index: 1, splitMs: 45_000, lapMs: 45_000 }];
    await saveStopwatches();

    // Simulate offline app reopen after an in-place upgrade
    const offlineFetch = vi.fn<typeof fetch>(async () => {
      throw new TypeError('offline');
    });
    await expect(checkAccountAtStartup(offlineFetch)).resolves.toBe(true);

    const hydrated = await getOrInitSettings();
    expect(hydrated.onboardingCompleted).toBe(true);
    expect(hydrated.plannerTitle).toBe('Owner Family Planner');
    expect(hydrated.syncServerUrl).toBe('http://192.168.10.20:3005');
    expect(hydrated.syncFallbackUrl).toBe('https://home-planner.tail.ts.net');
    expect(hydrated.syncFallbackEndpoints).toEqual([{ url: 'http://100.64.0.10:3005', enabled: true }]);
    expect(hydrated.syncAuthToken).toBe('persisted-owner-token');
    expect(hydrated.signedInUserId).toBe('usr_owner');
    expect(hydrated.lastSyncSeq).toBe(120);
    expect(hydrated.homeAssistantConfig?.enabled).toBe(true);
    expect(hydrated.homeAssistantConfig?.localUrl).toBe('http://homeassistant.local:8123');
    expect(hydrated.musicConfig?.servers[0]?.name).toBe('Home Navidrome');
    expect(hydrated.entitlement?.tier).toBe('pro');

    expect(await db.records.get(note.id)).toMatchObject({ title: 'Persisted Note' });
    expect(await db.records.get(task.id)).toMatchObject({ title: 'Persisted Task' });
    expect(await db.records.get(chore.id)).toMatchObject({ title: 'Water Plants' });
    expect(await db.records.get(event.id)).toMatchObject({ title: 'Family Dinner' });
    expect(await db.records.get(alarm.id)).toMatchObject({ title: 'Morning Wake' });
    expect((await db.records.get(trashed.id))?.deletedAt).toBeTruthy();
    expect(await db.outbox.count()).toBeGreaterThanOrEqual(6);
    expect(await offlineMusicDb.downloads.count()).toBe(1);

    persistedTimeState.swBaseMs = 0;
    persistedTimeState.swLaps = [];
    await loadStopwatches();
    expect(persistedTimeState.swBaseMs).toBe(45_000);
    expect(persistedTimeState.swLaps).toHaveLength(1);

    // Explicit false on a brand-new empty install must still be respected
    await db.records.clear();
    await db.settings.clear();
    const fresh = await getOrInitSettings();
    expect(fresh.onboardingCompleted).toBe(false);
    await updateSettings({ onboardingCompleted: true });
    expect((await getOrInitSettings()).onboardingCompleted).toBe(true);
  });
});
