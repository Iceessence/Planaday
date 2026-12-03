import { seedProtectedSettings } from './credentialFixtures';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { activateAccount, checkAccountAtStartup } from '../src/core/accountSession';
import { exportFullJsonBackup, exportFullZipBackup, importZipBackup } from '../src/core/backup';
import { createDefaultSettings, db, getOrInitSettings, updateSettings } from '../src/core/db';
import { enableSmartHomeNavigation, isViewVisibleInInterfaceMode } from '../src/core/interfaceMode';
import { createRecord, updateRecord } from '../src/core/repository';
import { fetchServerStorageInfo, prepareSyncAddressChange, resolveSyncAuthenticationBase, selectStoredSyncEndpoint } from '../src/core/sync';

const primary = 'http://planner.local:3005';
const fallback = 'https://planner.test.ts.net';
const remote = 'https://planner.example.test';
const server = 'srv_fixture';
const health = (serverId = server) => Response.json({ app: 'planaday', ok: true, serverId });
const signedIn = () => ({
  ...createDefaultSettings(),
  syncServerUrl: primary,
  syncFallbackUrl: fallback,
  syncAuthToken: 'fixture-device-token',
  signedInServerId: server,
  signedInUserId: 'usr_owner',
});

describe('Upgrade and connection recovery', () => {
  beforeEach(async () => {
    await Promise.all([db.settings.clear(), db.records.clear(), db.outbox.clear(), db.revisions.clear(), db.blobs.clear()]);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('saves a verified alternate while LAN is unavailable without resetting a session or sync state', async () => {
    await seedProtectedSettings({ ...signedIn(), syncFallbackUrl: '', lastSyncSeq: 42 });
    const saved = await getOrInitSettings();
    const request = vi.fn<typeof fetch>(async (input, options) => {
      expect(new Headers(options?.headers).has('Authorization')).toBe(false);
      expect(options).toMatchObject({ credentials: 'omit', redirect: 'error' });
      if (String(input).startsWith(primary)) throw new TypeError('LAN unavailable');
      return health();
    });
    const { patch } = await prepareSyncAddressChange(saved, primary, fallback, {
      extra: [{ url: remote, enabled: false }], fetchImpl: request,
    });
    await updateSettings(patch);
    expect(await getOrInitSettings()).toMatchObject({
      syncServerUrl: primary,
      syncFallbackUrl: fallback,
      syncFallbackEndpoints: [{ url: remote, enabled: false }],
      syncAuthToken: saved.syncAuthToken,
      lastSyncSeq: 42,
    });
  });

  it('promotes a verified alternate while retaining the original port, session and cursor', async () => {
    await seedProtectedSettings({ ...signedIn(), lastSyncSeq: 42 });
    const request = vi.fn<typeof fetch>(async (input, options) => {
      expect(new Headers(options?.headers).has('Authorization')).toBe(false);
      expect(String(input)).toMatch(/\/api\/health$/);
      return health();
    });
    vi.stubGlobal('fetch', request);
    const saved = await getOrInitSettings();
    const { patch } = await prepareSyncAddressChange(saved, fallback, fallback);
    expect(await updateSettings(patch)).toMatchObject({
      syncServerUrl: fallback,
      syncFallbackUrl: 'http://planner.local:3005',
      syncAuthToken: saved.syncAuthToken,
      lastSyncSeq: 42,
    });
  });

  it('rejects a different primary server before writing the new address in a bound account', async () => {
    await seedProtectedSettings(signedIn());
    const request = vi.fn<typeof fetch>(async () => health('srv_other'));
    vi.stubGlobal('fetch', request);
    await expect(updateSettings({ syncServerUrl: remote })).rejects.toThrow(/must verify as your signed-in Planaday server/);
    expect(await getOrInitSettings()).toMatchObject({ syncServerUrl: primary, syncAuthToken: signedIn().syncAuthToken });
    expect(request).toHaveBeenCalledWith(`${remote}/api/health`, expect.objectContaining({ credentials: 'omit', redirect: 'error' }));
  });

  it('uses the responsive verified endpoint while an earlier probe hangs, excluding disabled endpoints', async () => {
    const request = vi.fn<typeof fetch>((input, options) => {
      if (String(input).startsWith(primary)) {
        return new Promise((_, reject) => {
          options?.signal?.addEventListener('abort', () => reject(new Error('probe timed out')), { once: true });
        });
      }
      // A server before 5.0.19 has no identity-proof route.
      if (String(input).endsWith('/api/auth/endpoint-proof')) {
        return Promise.resolve(Response.json({ error: 'API route not found' }, { status: 404 }));
      }
      return Promise.resolve(health());
    });
    const result = await selectStoredSyncEndpoint({
      ...signedIn(),
      syncFallbackEndpoints: [{ url: remote, enabled: false }],
    }, request);
    expect(result).toBe(fallback);
    // Independent Prompt 1.10 review: the device asks for an identity proof (without its token) before using the address.
    expect(request.mock.calls.map(([path]) => path)).toEqual([
      `${primary}/api/health`, `${fallback}/api/health`, `${fallback}/api/auth/endpoint-proof`,
    ]);
    for (const [, opts] of request.mock.calls) expect(new Headers(opts?.headers).has('Authorization')).toBe(false);
  });

  it('sends no authenticated storage request to a fallback with a different server identity', async () => {
    await seedProtectedSettings(signedIn());
    const request = vi.fn<typeof fetch>(async (input) => {
      if (String(input).startsWith(primary)) throw new TypeError('LAN unavailable');
      return health('srv_other');
    });
    expect(await fetchServerStorageInfo(request)).toBeNull();
    expect(request).toHaveBeenCalledTimes(2);
    for (const [url, opts] of request.mock.calls) {
      expect(String(url)).toMatch(/\/api\/health$/);
      expect(new Headers(opts?.headers).has('Authorization')).toBe(false);
    }
  });

  it('uses a verified alternate for reauthentication when the signed-out device remembers the server', async () => {
    const request = vi.fn<typeof fetch>(async (input, options) => {
      expect(new Headers(options?.headers).has('Authorization')).toBe(false);
      if (String(input).startsWith(primary)) throw new TypeError('LAN unavailable');
      return health();
    });
    const guest = { ...createDefaultSettings(), syncServerUrl: primary, syncFallbackUrl: fallback, lastSyncServerId: server };
    expect(await resolveSyncAuthenticationBase(guest, request)).toBe(fallback);
    expect(request.mock.calls.map(([input]) => String(input))).toEqual([`${primary}/api/health`, `${fallback}/api/health`]);
  });

  it('keeps settings on the bound account when signing in through a second address', async () => {
    await seedProtectedSettings({ ...signedIn(), onboardingCompleted: true, lastSyncSeq: 25 });
    const request = vi.fn<typeof fetch>(async () => Response.json({
      serverId: server,
      principal: { userId: 'usr_owner', username: 'owner', displayName: 'Owner', role: 'owner', privateWorkspaceId: 'ws_personal' },
    }));
    await expect(activateAccount(fallback, 'fixture-renewed-token', 'usr_owner', request)).resolves.toEqual({ reloading: false });
    expect(await getOrInitSettings()).toMatchObject({
      syncServerUrl: primary, syncFallbackUrl: fallback, syncAuthToken: 'fixture-renewed-token',
      lastSyncSeq: 25, onboardingCompleted: true,
    });
  });

  it('retains legacy settings and credentials when startup cannot verify the server', async () => {
    const prior = { ...signedIn(), activeWorkspaceId: 'ws_user_legacy', onboardingCompleted: true };
    await seedProtectedSettings(prior);
    const request = vi.fn<typeof fetch>(async () => { throw new TypeError('offline'); });
    await expect(checkAccountAtStartup(request)).rejects.toThrow(/legacy account can be verified/);
    expect(await getOrInitSettings()).toMatchObject(prior);
  });

  it('excludes legacy plaintext secrets from ordinary exports and restores preferences without rolling back records', async () => {
    await seedProtectedSettings({ ...signedIn(), plannerTitle: 'Original title', aiApiKey: 'legacy-fixture-key',
      ntfyPushUrl: 'https://notify.example.test/private-fixture-topic' });
    const note = await createRecord('note', 'Original note', { content: 'Original' });
    const exported = JSON.parse(await exportFullJsonBackup());
    expect(exported.settings).not.toHaveProperty('syncAuthToken');
    expect(exported.settings).toMatchObject({ aiApiKey: '', ntfyPushUrl: '' });
    const zip = await exportFullZipBackup();
    await updateRecord(note.id, { title: 'Newer note' });
    await updateSettings({ plannerTitle: 'Temporary title' });
    const queue = await db.outbox.toArray();
    await importZipBackup(zip, { preferencesOnly: true });
    expect(await db.outbox.toArray()).toEqual(queue);
    expect(await db.records.get(note.id)).toMatchObject({ title: 'Newer note' });
    expect(await getOrInitSettings()).toMatchObject({
      plannerTitle: 'Original title', syncAuthToken: 'fixture-device-token',
    });
  });

  it('opts Smart Home into Simple Mode while preserving unrelated hidden modules', () => {
    const settings = {
      ...createDefaultSettings(), interfaceMode: 'simple' as const, hiddenSidebarViews: ['smart_home', 'music'] as const,
    };
    const current = { ...settings, hiddenSidebarViews: [...settings.hiddenSidebarViews] };
    const enabled = { ...current, ...enableSmartHomeNavigation(current) };
    expect(isViewVisibleInInterfaceMode(enabled, 'smart_home')).toBe(true);
    expect(enabled.hiddenSidebarViews).toEqual(['music']);
    expect(enabled.enabledModules.smart_home).toBe(true);
    expect(enabled.homeAssistantConfig).toBe(current.homeAssistantConfig);
  });
});
