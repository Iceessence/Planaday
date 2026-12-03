import Dexie from 'dexie';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { hasPendingCredentialRotation, rotateDeviceCredential } from '../src/core/credentialRotation';
import { initCredentialStore, resetCredentialStoreForTests, type CredentialVaultOps } from '../src/core/credentialStore';
import { createDefaultSettings, db, getOrInitSettings, updateSettings } from '../src/core/db';
import { exportFullJsonBackup } from '../src/core/backup';

const OLD = 'pld_fixture_pre_rotation_authentication';
const NEW = 'pld_' + 'f'.repeat(43);
const base = 'https://protected.fixture.invalid';
const scope = 'account-fixture';

function simulatedVault() {
  const entries = new Map<string, string>();
  const vault: CredentialVaultOps = {
    backend: async () => 'fixture',
    read: async (_scope, name) => entries.has(name)
      ? { status: 'found', value: entries.get(name)! } : { status: 'missing', value: '' },
    write: async (_scope, name, value) => { if (value) entries.set(name, value); else entries.delete(name); },
  };
  return { entries, vault };
}

function simulatedServer() {
  let active = OLD;
  let operation = '';
  const starts: string[] = [];
  const confirmations: string[] = [];
  let loseConfirmation = false;
  let loseIssue = false;
  const request = vi.fn<typeof fetch>(async (url, options) => {
    if (String(url).endsWith('/health')) return Response.json({ ok: true, app: 'planaday', serverId: scope });
    const token = new Headers(options?.headers).get('Authorization')?.slice(7);
    if (String(url).endsWith('/status')) return Response.json({
      authenticated: active === token, serverId: scope, principal: { userId: 'usr_owner' },
    });
    const { rotationId } = JSON.parse(options?.body as string);
    if (String(url).endsWith('/start')) {
      if (token !== active) return Response.json({ ok: false }, { status: 401 });
      starts.push(rotationId);
      operation ||= rotationId;
      if (loseIssue) { loseIssue = false; throw new TypeError('disconnected'); }
      return Response.json({ token: NEW, expiresAt: Date.now() + 600_000 });
    }
    confirmations.push(rotationId);
    if (rotationId !== operation || token !== NEW) return Response.json({ ok: false }, { status: 401 });
    active = NEW;
    if (loseConfirmation) { loseConfirmation = false; throw new TypeError('disconnected'); }
    return Response.json({ ok: true });
  });
  return { request, starts, confirmations, active: () => active,
    loseNextConfirmation: () => { loseConfirmation = true; }, loseNextIssuance: () => { loseIssue = true; } };
}

async function prepare(vault: CredentialVaultOps, url = base) {
  const settings = createDefaultSettings();
  await db.settings.put({ ...settings, operatingMode: 'docker-sync', syncServerUrl: url,
    signedInServerId: scope, signedInUserId: 'usr_owner', lastSyncSeq: 104, lastSyncEpoch: 9 });
  await initCredentialStore(db, { vault });
  await updateSettings({ syncAuthToken: OLD });
}

async function rawSettings() {
  const raw = new Dexie(db.name);
  try {
    await raw.open();
    return await raw.table('settings').get('app-settings');
  } finally { raw.close(); }
}

beforeEach(async () => {
  resetCredentialStoreForTests();
  await db.settings.clear();
});
afterEach(() => resetCredentialStoreForTests());

it('recovers an issued replacement after a lost response, then recovers confirmation after a restart', async () => {
  const { vault, entries } = simulatedVault();
  await prepare(vault);
  const server = simulatedServer();
  server.loseNextIssuance();
  await expect(rotateDeviceCredential(db, server.request)).rejects.toThrow('disconnected');
  expect(await hasPendingCredentialRotation(db)).toBe(true);
  expect(server.active()).toBe(OLD);
  resetCredentialStoreForTests();
  await initCredentialStore(db, { vault });
  server.loseNextConfirmation();
  await expect(rotateDeviceCredential(db, server.request)).rejects.toThrow('disconnected');
  expect(server.starts[0]).toBe(server.starts[1]);
  expect(server.active()).toBe(NEW);
  expect(JSON.stringify(await rawSettings())).not.toContain(NEW);
  resetCredentialStoreForTests();
  await initCredentialStore(db, { vault });
  await rotateDeviceCredential(db, server.request);
  expect(server.confirmations).toHaveLength(1);
  expect(await hasPendingCredentialRotation(db)).toBe(false);
  expect([...entries.values()]).not.toContain(OLD);
  expect(await getOrInitSettings()).toMatchObject({ syncAuthToken: NEW, lastSyncSeq: 104, lastSyncEpoch: 9 });
  expect(await exportFullJsonBackup()).not.toContain(NEW);
});

it.each(['write', 'read'] as const)('keeps the working sign-in if provisional vault %s fails', async failure => {
  const { vault, entries } = simulatedVault();
  await prepare(vault);
  const server = simulatedServer();
  const write = vault.write;
  const read = vault.read;
  vault.write = async (scope, name, value) => {
    if (failure === 'write' && value.includes(NEW)) throw new Error('vault failed');
    await write(scope, name, value);
  };
  vault.read = async (scope, name) => failure === 'read' && entries.get(name)?.includes(NEW)
    ? { status: 'unreadable', value: '' } : read(scope, name);
  await expect(rotateDeviceCredential(db, server.request)).rejects.toThrow();
  expect(server.active()).toBe(OLD);
  expect(server.confirmations).toEqual([]);
  expect((await getOrInitSettings()).syncAuthToken).toBe(OLD);
  expect(JSON.stringify(await rawSettings())).not.toContain(NEW);
  vault.write = write;
  vault.read = read;
  await rotateDeviceCredential(db, server.request);
  expect((await getOrInitSettings()).syncAuthToken).toBe(NEW);
});

it('refuses to send rotation credentials using a non-loopback HTTP address', async () => {
  await prepare(simulatedVault().vault, 'http://fixture.lan:3000');
  const server = simulatedServer();
  await expect(rotateDeviceCredential(db, server.request)).rejects.toThrow(/HTTPS/);
  expect(server.request).not.toHaveBeenCalled();
});
