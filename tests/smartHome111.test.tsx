import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDefaultSettings, DEFAULT_HOME_ASSISTANT_CONFIG } from '../src/core/db';
import { connectionManager } from '../src/core/connectionManager';
import { canUseCommercialFeature, getBuildDistributionChannel, getEffectivePlanTier } from '../src/core/entitlements';
import {
  fetchHomeAssistantStates,
  getCandidateHaUrls,
  HA_LAN_PERMISSION_REQUIRED,
  subscribeHomeAssistantWebSocket,
  testHomeAssistantConnection,
} from '../src/core/homeAssistant';
import { enableSmartHomeNavigation, isSmartHomeInNavigation } from '../src/core/interfaceMode';
import { resolveMobilePinnedTabs } from '../src/components/Shell/MobileNav';
import { SmartHomeView } from '../src/modules/smarthome/SmartHomeView';
import { resolvePlanadayProxyConnection } from '../src/core/sync';
import type { AppSettings, ConnectionEndpoint, HomeAssistantConfig } from '../src/core/types';

const context = vi.hoisted(() => ({ settings: undefined as AppSettings | undefined, patchSettings: vi.fn(), pushToast: vi.fn() }));
vi.mock('../src/core/AppContext', () => ({ useApp: () => context }));
vi.mock('../src/core/secureVault', () => ({
  loadVaultSecret: vi.fn(async () => 'test-ha-token'),
  hasVaultSecret: vi.fn(async () => true),
  saveVaultSecret: vi.fn(async () => undefined),
}));
vi.mock('../src/core/sync', async (importOriginal) => ({
  ...await importOriginal<typeof import('../src/core/sync')>(),
  resolvePlanadayProxyConnection: vi.fn(async () => null),
}));

const lan = 'http://192.168.50.10:8123';
const remote = 'https://house.example.test';
const desk = { entity_id: 'light.desk', state: 'off', attributes: { friendly_name: 'Desk' } };
const routes: ConnectionEndpoint[] = [
  { id: 'ha-lan', name: 'Local', url: lan, type: 'lan_ip', enabled: true, priority: 0, trustStatus: 'user_approved' },
  { id: 'ha-remote', name: 'Remote', url: remote, type: 'remote_https', enabled: true, priority: 1, trustStatus: 'user_approved' },
];
const cfg: HomeAssistantConfig = {
  ...DEFAULT_HOME_ASSISTANT_CONFIG, enabled: true, useServerProxy: false,
  localUrl: lan, remoteUrl: remote, endpoints: routes,
};
const granted = { required: true, granted: true, state: 'granted' as const };
const denied = { required: true, granted: false, state: 'denied' as const };

afterEach(() => {
  vi.unstubAllGlobals();
  connectionManager.resetForTests();
});

describe('Smart Home navigation and access', () => {
  it('honors legacy hidden preferences and preserves custom pin order after opting in', () => {
    const advanced = { ...createDefaultSettings(), interfaceMode: 'advanced' as const };
    expect(isSmartHomeInNavigation(advanced)).toBe(true);
    expect(advanced.mobilePrimaryTabs).not.toContain('smart_home');
    const simple = { ...advanced, interfaceMode: 'simple' as const, hiddenSidebarViews: ['smart_home' as const],
      enabledModules: { ...advanced.enabledModules, smart_home: false } };
    expect(isSmartHomeInNavigation(simple)).toBe(false);
    const optedIn = { ...simple, ...enableSmartHomeNavigation(simple) };
    expect(isSmartHomeInNavigation(JSON.parse(JSON.stringify(optedIn)))).toBe(true);
    const pins = ['calendar', 'smart_home', 'music', 'notes', 'tasks', 'chores'];
    expect(resolveMobilePinnedTabs(pins, new Set(pins), new Set(), 6)).toEqual(pins);
  });

  it('gives Founder and valid Play Pro access and protects the vault and network for expired Play access', async () => {
    const settings = createDefaultSettings();
    const founder = { ...settings, entitlement: { tier: 'pro' as const, source: 'signed_owner_license' as const } };
    const pro = { ...settings, entitlement: { tier: 'pro' as const, source: 'play_billing' as const,
      offlineGraceUntil: new Date(Date.now() + 86_400_000).toISOString() } };
    const expired = { ...pro, entitlement: { ...pro.entitlement, offlineGraceUntil: '2020-01-01' } };
    expect(canUseCommercialFeature(founder, 'home_assistant')).toBe(true);
    expect(canUseCommercialFeature(pro, 'home_assistant')).toBe(true);
    expect(getEffectivePlanTier(expired)).toBe('free');
    if (getBuildDistributionChannel() === 'play_store') {
      const fetcher = vi.fn<typeof fetch>();
      expect(await fetchHomeAssistantStates(cfg, expired, fetcher)).toMatchObject({ ok: false, error: expect.stringContaining('Pro') });
      expect(fetcher).not.toHaveBeenCalled();
    } else {
      expect(canUseCommercialFeature(expired, 'home_assistant')).toBe(true);
    }
  });
});

describe('Home Assistant routes and refresh', () => {
  it('never revives disabled legacy URLs or sends a token to a credential-bearing or permission-blocked URL', async () => {
    const settings = createDefaultSettings();
    const disabled = { ...cfg, endpoints: routes.map(endpoint => ({ ...endpoint, enabled: false })) };
    expect(getCandidateHaUrls(disabled, settings)).toEqual([]);
    expect(getCandidateHaUrls({ ...cfg, endpoints: undefined, localUrl: 'http://name:secret@192.168.50.10', remoteUrl: '' })).toEqual([]);
    connectionManager.setAndroidLocalNetworkStatus(denied);
    const fetcher = vi.fn<typeof fetch>(async () => Response.json([desk]));
    const onlyLan = { ...cfg, endpoints: [routes[0]], remoteUrl: '' };
    expect(await fetchHomeAssistantStates(onlyLan, settings, fetcher)).toMatchObject({ error: HA_LAN_PERMISSION_REQUIRED });
    expect(fetcher).not.toHaveBeenCalled();
    expect(await fetchHomeAssistantStates(cfg, settings, fetcher)).toMatchObject({ activeUrl: remote, states: [desk] });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(connectionManager.isEndpointQuarantined('home_assistant', lan)).toBe(false);
    connectionManager.setAndroidLocalNetworkStatus(granted);
    expect(await fetchHomeAssistantStates(cfg, settings, fetcher)).toMatchObject({ activeUrl: lan, states: [desk] });
  });

  it('tests a secondary address without moving live traffic', async () => {
    const settings = createDefaultSettings();
    const fetcher = vi.fn<typeof fetch>(async input => {
      const url = String(input);
      if (url.endsWith('/api/config')) return Response.json({ location_name: 'Test House' });
      return Response.json(url.endsWith('/api/states') ? [desk] : { message: 'API running.' });
    });
    expect(await fetchHomeAssistantStates(cfg, settings, fetcher)).toMatchObject({ activeUrl: lan });
    expect(await testHomeAssistantConnection(cfg, settings, undefined, fetcher, routes[1])).toMatchObject({ activeUrl: remote, locationName: 'Test House' });
    expect(connectionManager.getActiveEndpointUrl('home_assistant')).toBe(lan);
  });

  it('distinguishes authentication rejection from network failure and keeps secrets out of errors', async () => {
    const settings = createDefaultSettings();
    const expired = vi.fn<typeof fetch>(async () => new Response('', { status: 401 }));
    expect(await fetchHomeAssistantStates(cfg, settings, expired)).toMatchObject({ authRequired: true });
    expect(expired).toHaveBeenCalledTimes(1);
    const offline = vi.fn<typeof fetch>(async () => { throw new Error('test-ha-token'); });
    const result = await fetchHomeAssistantStates(cfg, settings, offline);
    expect(result.authRequired).toBeUndefined();
    expect(JSON.stringify(result)).not.toContain('test-ha-token');
    expect(offline).toHaveBeenCalledTimes(2);
  });
});

class FixtureSocket {
  static OPEN = 1;
  static instances: FixtureSocket[] = [];
  readyState = 1;
  onmessage?: (event: { data: string }) => void;
  onerror?: () => void;
  onclose?: () => void;
  send = vi.fn();
  close = vi.fn();
  constructor() { FixtureSocket.instances.push(this); }
  receive(message: object) { this.onmessage?.({ data: JSON.stringify(message) }); }
}

describe('Smart Home state lifecycle', () => {
  it('requires a subscription acknowledgement and snapshot, handles deletion and stops delivering events after cleanup', () => {
    vi.stubGlobal('WebSocket', FixtureSocket);
    const snapshot = vi.fn(), changed = vi.fn(), disconnected = vi.fn();
    const stop = subscribeHomeAssistantWebSocket(lan, 'test-ha-token', snapshot, changed, disconnected);
    const socket = FixtureSocket.instances.at(-1)!;
    socket.receive({ type: 'auth_required' });
    socket.receive({ type: 'auth_ok' });
    expect(snapshot).not.toHaveBeenCalled();
    expect(JSON.parse(socket.send.mock.lastCall![0])).toMatchObject({ id: 1, event_type: 'state_changed' });
    socket.receive({ type: 'result', id: 1, success: true });
    expect(JSON.parse(socket.send.mock.lastCall![0])).toEqual({ id: 2, type: 'get_states' });
    socket.receive({ type: 'result', id: 2, success: true, result: [desk] });
    expect(snapshot).toHaveBeenCalledWith([desk]);
    const deletion = { type: 'event', id: 1, event: { data: { entity_id: desk.entity_id, new_state: null } } };
    socket.receive(deletion);
    expect(changed).toHaveBeenCalledWith(desk.entity_id, null);
    stop();
    socket.receive(deletion);
    socket.onclose?.();
    expect(changed).toHaveBeenCalledTimes(1);
    expect(disconnected).not.toHaveBeenCalled();
    expect(socket.close).toHaveBeenCalledTimes(1);
  });

  it.each([false, true])('reconciles cached states after a socket drops (REST proxy: %s)', async (useServerProxy) => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('WebSocket', FixtureSocket);
    const inventory = Array.from({ length: 400 }, (_, index) => ({ ...desk, entity_id: `light.desk_${index}` }));
    const fetcher = vi.fn<typeof fetch>(async () => Response.json(useServerProxy ? { ok: true, states: inventory } : inventory));
    vi.stubGlobal('fetch', fetcher);
    if (useServerProxy) {
      vi.mocked(resolvePlanadayProxyConnection).mockResolvedValueOnce({ base: 'https://planaday.example.test', headers: {} });
    }
    context.settings = { ...createDefaultSettings(), homeAssistantConfig: { ...cfg, useServerProxy } };
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    try {
      await act(async () => root.render(<SmartHomeView />));
      expect(fetcher.mock.calls[0][0]).toContain(useServerProxy ? '/api/ha/states' : '/api/states');
      const socket = FixtureSocket.instances.at(-1)!;
      await act(async () => {
        socket.receive({ type: 'auth_ok' });
        socket.receive({ type: 'result', id: 1, success: true });
        socket.receive({ type: 'result', id: 2, success: true, result: inventory });
      });
      expect(host.textContent).toContain('Live updates');
      expect(host.textContent).toContain('Page 1 of 5');
      expect(host.querySelectorAll('fieldset')).toHaveLength(80);
      await act(async () => socket.onclose?.());
      expect(host.textContent).toContain('Disconnected · Cached states');
      expect(host.querySelectorAll('fieldset:disabled')).toHaveLength(80);
    } finally {
      await act(async () => root.unmount());
      host.remove();
    }
  });
});
