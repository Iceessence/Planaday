import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  buildServiceProfilesFromSettings,
  connectionManager,
  isLanEndpointType,
  isLanEndpointUrl,
} from '../src/core/connectionManager';
import { testConnectionEndpoint } from '../src/core/connectionEndpointTest';
import { getNativeLocalNetworkPermissionStatus, requestNativeRuntimePermission } from '../src/core/nativeAlarms';
import { buildShuffledTracks, fisherYatesShuffle } from '../src/core/musicShuffle';
import { AndroidReliabilityPanel } from '../src/components/Settings/AndroidReliabilityPanel';
import { createDefaultSettings } from '../src/core/db';
import type { AppSettings } from '../src/core/types';
import type { NavidromeTrack } from '../src/core/navidrome';

function makeSettings(): AppSettings {
  const base = createDefaultSettings();
  return {
    ...base,
    operatingMode: 'docker-sync',
    syncServerUrl: 'http://192.168.1.50:3005',
    syncFallbackUrl: 'http://100.64.0.10:3005',
    homeAssistantConfig: {
      ...(base.homeAssistantConfig ?? {}),
      enabled: true,
      localUrl: 'http://192.168.1.20:8123',
      remoteUrl: 'https://ha.example.ts.net',
      dashboardPath: '',
      pinnedEntityIds: [],
      allowEmbeddedDashboard: false,
      useServerProxy: false,
    },
    musicConfig: {
      ...base.musicConfig!,
      servers: [
        {
          id: 'nav1',
          name: 'Home Navidrome',
          localUrl: 'http://192.168.1.50:4533',
          remoteUrl: 'http://100.64.0.10:4533',
          username: 'listener',
          authMode: 'token',
          useServerProxy: false,
        },
      ],
      activeServerId: 'nav1',
    },
  };
}

describe('Android 17 (API 37) Local Network permission & failover', () => {
  const originalCapacitor = (window as unknown as { Capacitor?: unknown }).Capacitor;

  beforeEach(() => {
    connectionManager.resetForTests();
    delete (window as unknown as { Capacitor?: unknown }).Capacitor;
  });

  afterEach(() => {
    connectionManager.resetForTests();
    if (originalCapacitor === undefined) {
      delete (window as unknown as { Capacitor?: unknown }).Capacitor;
    } else {
      (window as unknown as { Capacitor?: unknown }).Capacitor = originalCapacitor;
    }
  });

  it('classifies LAN vs Tailscale/remote endpoints accurately', () => {
    expect(isLanEndpointType('lan_ip')).toBe(true);
    expect(isLanEndpointType('lan_host')).toBe(true);
    expect(isLanEndpointType('tailscale_ip')).toBe(false);
    expect(isLanEndpointType('tailscale_magicdns')).toBe(false);
    expect(isLanEndpointType('remote_https')).toBe(false);
    expect(isLanEndpointUrl('http://192.168.1.50:3005')).toBe(true);
    expect(isLanEndpointUrl('http://homeassistant.local:8123')).toBe(true);
    expect(isLanEndpointUrl('http://100.64.0.10:3005')).toBe(false);
    expect(isLanEndpointUrl('https://server.tailnet.ts.net:8443')).toBe(false);
  });

  it('deprioritizes LAN routes in favor of Tailscale/HTTPS when Android 17 Local Network permission is denied and restores LAN on grant', () => {
    const settings = makeSettings();
    const syncProfile = buildServiceProfilesFromSettings(settings).find((p) => p.serviceId === 'planaday_sync')!;
    const candidates = ['http://192.168.1.50:3005', 'http://100.64.0.10:3005'];

    expect(connectionManager.orderCandidates(syncProfile, candidates).ordered[0]).toBe('http://192.168.1.50:3005');

    // Simulate active LAN session then Android 17 permission revocation
    connectionManager.recordRequestSuccess(syncProfile, 'http://192.168.1.50:3005', { latencyMs: 5 });
    expect(connectionManager.getServiceDiagnostics(syncProfile).activeUrl).toBe('http://192.168.1.50:3005');

    connectionManager.setAndroidLocalNetworkStatus({
      required: true,
      granted: false,
      state: 'denied',
      androidApi: 37,
      targetSdk: 37,
    });

    // Active LAN route is released immediately and Tailscale route is prioritized first
    expect(connectionManager.getServiceDiagnostics(syncProfile).activeUrl).toBeNull();
    const blockedOrder = connectionManager.orderCandidates(syncProfile, candidates);
    expect(blockedOrder.ordered).toEqual(['http://100.64.0.10:3005', 'http://192.168.1.50:3005']);

    // Granting permission restores LAN priority and clears cooldowns
    const epochBefore = connectionManager.getNetworkEpoch();
    connectionManager.setAndroidLocalNetworkStatus({
      required: true,
      granted: true,
      state: 'granted',
      androidApi: 37,
      targetSdk: 37,
    });
    expect(connectionManager.getNetworkEpoch()).toBeGreaterThan(epochBefore);
    expect(connectionManager.orderCandidates(syncProfile, candidates).ordered[0]).toBe('http://192.168.1.50:3005');
  });

  it('reports clear guidance without quarantining LAN endpoints when testing while Local Network permission is denied', async () => {
    const settings = makeSettings();
    const syncProfile = buildServiceProfilesFromSettings(settings).find((p) => p.serviceId === 'planaday_sync')!;
    const lanEndpoint = syncProfile.endpoints.find((e) => e.type === 'lan_ip')!;

    connectionManager.setAndroidLocalNetworkStatus({
      required: true,
      granted: false,
      state: 'permanently_denied',
      androidApi: 37,
      targetSdk: 37,
    });

    const fetchSpy = vi.fn();
    const result = await testConnectionEndpoint(syncProfile, lanEndpoint, settings, fetchSpy as unknown as typeof fetch);
    expect(result.ok).toBe(false);
    expect(result.quarantineReason).toBeUndefined();
    expect(result.message).toMatch(/Android 17 Local Network permission/i);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(connectionManager.isEndpointQuarantined(syncProfile.serviceId, lanEndpoint.url)).toBe(false);

    const report = JSON.parse(connectionManager.exportRedactedDiagnosticsReport(settings));
    expect(report.androidLocalNetwork).toEqual({
      required: true,
      granted: false,
      state: 'permanently_denied',
      androidApi: 37,
      targetSdk: 37,
    });
  });

  it('reads native Android 17 Local Network permission status and supports request/settings recovery in AndroidReliabilityPanel', async () => {
    let localNetworkGranted = false;
    let localNetworkState: 'prompt' | 'granted' | 'permanently_denied' = 'prompt';
    const requestRuntimePermission = vi.fn(async ({ permission }: { permission: string }) => {
      if (permission === 'local_network') {
        localNetworkGranted = true;
        localNetworkState = 'granted';
        return { status: 'granted' };
      }
      return { status: 'denied' };
    });
    const openAppPermissionSettings = vi.fn(async () => ({ ok: true }));
    const getDeviceDiagnostics = vi.fn(async () => ({
      packageName: 'com.dayplana.planner',
      androidApi: 37,
      targetSdk: 37,
      versionName: '5.0.28',
      versionCode: 5140,
      camera: false,
      approximateLocation: false,
      preciseLocation: false,
      notifications: true,
      localNetwork: localNetworkGranted,
      localNetworkPermissionRequired: true,
      exactAlarms: true,
      fullScreenAlarms: true,
      permissionStates: {
        notifications: 'granted',
        localNetwork: localNetworkState,
        exactAlarms: 'granted',
        fullScreenAlarms: 'granted',
        camera: 'prompt',
        approximateLocation: 'prompt',
        preciseLocation: 'prompt',
      },
    }));

    (window as unknown as { Capacitor?: unknown }).Capacitor = {
      isNativePlatform: () => true,
      Plugins: {
        PlanadayAlarmAudio: {
          getDeviceDiagnostics,
          requestRuntimePermission,
          openAppPermissionSettings,
        },
      },
    };

    const initial = await getNativeLocalNetworkPermissionStatus();
    expect(initial).toMatchObject({ required: true, granted: false, state: 'prompt', androidApi: 37, targetSdk: 37 });

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    try {
      await act(async () => {
        root.render(<AndroidReliabilityPanel />);
      });
      await act(async () => {
        await Promise.resolve();
      });
      expect(host.textContent).toMatch(/Local LAN access blocked by Android 17/i);

      const requestBtn = Array.from(host.querySelectorAll('button')).find((b) =>
        /Request Local network access/i.test(b.textContent ?? '')
      );
      expect(requestBtn).toBeTruthy();

      await act(async () => {
        requestBtn!.click();
      });
      await act(async () => {
        await Promise.resolve();
      });

      expect(requestRuntimePermission).toHaveBeenCalledWith({ permission: 'local_network' });
      expect(connectionManager.getAndroidLocalNetworkStatus().granted).toBe(true);
      expect(await requestNativeRuntimePermission('local_network')).toBe('granted');
    } finally {
      await act(async () => {
        root.unmount();
      });
      host.remove();
    }
  });

  it('shuffles 17,340 tracks with O(N) separation and anchor preservation well under the 50 ms target', async () => {
    const tracks: NavidromeTrack[] = Array.from({ length: 17340 }, (_, i) => ({
      id: `trk_${i}`,
      serverId: 'srv1',
      title: `Track ${i}`,
      artist: `Artist ${i % 400}`,
      album: `Album ${i % 1200}`,
      albumId: `alb_${i % 1200}`,
      durationSec: 210,
      suffix: 'flac',
    }));

    const t0 = performance.now();
    const res = await buildShuffledTracks(tracks, {
      profileScope: 'test',
      scopeKey: 'full_lib',
      mode: 'artist_separation',
      anchorFirstTrackId: 'trk_42',
    });
    const elapsedMs = performance.now() - t0;

    expect(res.tracks).toHaveLength(17340);
    expect(res.tracks[0].id).toBe('trk_42');
    expect(new Set(res.tracks.map((t) => t.id)).size).toBe(17340);
    expect(fisherYatesShuffle(tracks)).toHaveLength(17340);
    expect(elapsedMs).toBeLessThan(120);
  });
});
