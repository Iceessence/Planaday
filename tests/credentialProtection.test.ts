// Fixture coverage for legacy migration and the vault-first write boundary.
// All values below are synthetic fixtures.
import Dexie from 'dexie';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { exportFullJsonBackup } from '../src/core/backup';
import {
  CREDENTIAL_VAULT_NAMES,
  credentialVaultEntryName,
  type CredentialVaultOps,
  flushCredentialWrites,
  getCredentialStorageSnapshot,
  initCredentialStore,
  needsReauthentication,
  resetCredentialStoreForTests,
} from '../src/core/credentialStore';
import { createDefaultSettings, db, getOrInitSettings, updateSettings } from '../src/core/db';
import { createRecord } from '../src/core/repository';
import { loadVaultSecret, readVaultEntry } from '../src/core/secureVault';

import { seedLegacySettings } from './credentialFixtures';

const TOKEN_A = 'fixture-sync-token-aaaaaaaa';
const TOKEN_B = 'fixture-sync-token-bbbbbbbb';
const NTFY = 'https://notify.example.test/fixture-topic';

async function rawSettingsRow(): Promise<Record<string, unknown> | undefined> {
  const raw = new Dexie(db.name);
  await raw.open();
  try {
    return await raw.table('settings').get('app-settings');
  } finally {
    raw.close();
  }
}

async function rawSettingsTableText(): Promise<string> {
  const raw = new Dexie(db.name);
  await raw.open();
  try {
    return JSON.stringify(await raw.table('settings').toArray());
  } finally {
    raw.close();
  }
}

function memoryVault(overrides: Partial<CredentialVaultOps> = {}): CredentialVaultOps & { entries: Map<string, string> } {
  const entries = new Map<string, string>();
  return {
    entries,
    backend: async () => 'test-vault',
    read: async (scope, name) => {
      const value = entries.get(`${scope}:${name}`);
      return value ? { status: 'found', value } : { status: 'missing', value: '' };
    },
    write: async (scope, name, value) => {
      if (value) entries.set(`${scope}:${name}`, value);
      else entries.delete(`${scope}:${name}`);
    },
    ...overrides,
  };
}

const signedIn = () => ({
  ...createDefaultSettings(),
  syncServerUrl: 'http://planner.local:3005',
  syncFallbackUrl: 'https://planner.test.ts.net',
  signedInServerId: 'srv_fixture',
  signedInUserId: 'usr_owner',
  onboardingCompleted: true,
});

describe('Credential protection (AUDIT-022)', () => {
  beforeEach(async () => {
    resetCredentialStoreForTests();
    await Promise.all([db.settings.clear(), db.records.clear(), db.outbox.clear()]);
  });
  afterEach(() => resetCredentialStoreForTests());

  it('migrates a plaintext sync token into the browser vault, verifies it, then removes the plaintext copy', async () => {
    await seedLegacySettings({ ...signedIn(), syncAuthToken: TOKEN_A, ntfyPushUrl: NTFY });
    const snapshot = await initCredentialStore(db);
    expect(snapshot.status).toBe('protected');
    expect(snapshot.fields).toEqual({ syncAuthToken: 'protected', ntfyPushUrl: 'protected' });
    const raw = await rawSettingsRow();
    expect(raw).not.toHaveProperty('syncAuthToken');
    expect(raw).not.toHaveProperty('ntfyPushUrl');
    expect(await rawSettingsTableText()).not.toContain(TOKEN_A);
    expect(await rawSettingsTableText()).not.toContain('fixture-topic');
    expect(await readVaultEntry(db.name, credentialVaultEntryName('syncAuthToken',
      (raw?.credentialRefs as { syncAuthToken?: string })?.syncAuthToken))).toEqual({ status: 'found', value: TOKEN_A });
    // The app still sees the same settings, so no call site changes and no sign-out.
    expect(await getOrInitSettings()).toMatchObject({ syncAuthToken: TOKEN_A, ntfyPushUrl: NTFY, signedInUserId: 'usr_owner' });
  });

  it('is idempotent and resumable across restarts', async () => {
    await seedLegacySettings({ ...signedIn(), syncAuthToken: TOKEN_A });
    await initCredentialStore(db);
    resetCredentialStoreForTests();
    const again = await initCredentialStore(db);
    expect(again.status).toBe('protected');
    expect((await getOrInitSettings()).syncAuthToken).toBe(TOKEN_A);
    await updateSettings({ plannerTitle: 'Edited after migration' });
    expect(await rawSettingsRow()).not.toHaveProperty('syncAuthToken');
    expect((await getOrInitSettings()).syncAuthToken).toBe(TOKEN_A);
  });

  it('commits only a vault reference for a new sign-in and handles sign-out', async () => {
    await db.settings.put(signedIn());
    await initCredentialStore(db);
    await updateSettings({ syncAuthToken: TOKEN_B });
    await flushCredentialWrites();
    expect(await rawSettingsRow()).not.toHaveProperty('syncAuthToken');
    expect((await getOrInitSettings()).syncAuthToken).toBe(TOKEN_B);
    await updateSettings({ syncAuthToken: '' });
    await flushCredentialWrites();
    expect(await rawSettingsRow()).not.toHaveProperty('syncAuthToken');
    expect((await readVaultEntry(db.name, CREDENTIAL_VAULT_NAMES.syncAuthToken)).status).toBe('missing');
    expect((await getOrInitSettings()).syncAuthToken).toBe('');
  });

  it('never erases the working plaintext credential when the vault write fails', async () => {
    await seedLegacySettings({ ...signedIn(), syncAuthToken: TOKEN_A });
    const vault = memoryVault({ write: async () => { throw new Error('vault refused'); } });
    const snapshot = await initCredentialStore(db, { vault });
    expect(snapshot.status).toBe('fallback');
    expect(snapshot.fields.syncAuthToken).toBe('plaintext-fallback');
    expect((await rawSettingsRow())?.syncAuthToken).toBe(TOKEN_A);
    expect((await getOrInitSettings()).syncAuthToken).toBe(TOKEN_A);
  });

  it('does not mark a credential migrated when the vault read-back differs', async () => {
    await seedLegacySettings({ ...signedIn(), syncAuthToken: TOKEN_A });
    const vault = memoryVault();
    vault.read = async () => ({ status: 'found', value: 'something-else' });
    await initCredentialStore(db, { vault });
    expect(getCredentialStorageSnapshot(db.name).fields.syncAuthToken).toBe('plaintext-fallback');
    expect((await rawSettingsRow())?.syncAuthToken).toBe(TOKEN_A);
  });

  it('asks for sign-in again when the device key is gone, without resetting data, settings or onboarding', async () => {
    await seedLegacySettings({ ...signedIn(), syncAuthToken: TOKEN_A });
    const vault = memoryVault();
    await initCredentialStore(db, { vault });
    const note = await createRecord('note', 'Kept note', { content: 'kept' });
    resetCredentialStoreForTests();
    // Simulate a restore onto a new phone: the protected entry exists but cannot be decrypted.
    const lost = memoryVault({ read: async () => ({ status: 'unreadable', value: '' }) });
    const snapshot = await initCredentialStore(db, { vault: lost });
    expect(snapshot.status).toBe('reauthentication-required');
    expect(needsReauthentication(db.name)).toBe(true);
    const settings = await getOrInitSettings();
    expect(settings.syncAuthToken).toBeUndefined();
    expect(settings).toMatchObject({ syncServerUrl: 'http://planner.local:3005', signedInUserId: 'usr_owner', onboardingCompleted: true });
    expect(await db.records.get(note.id)).toBeTruthy();
    // Unrelated saves never delete the unreadable entry; a fresh sign-in replaces it.
    await updateSettings({ plannerTitle: 'Still here' });
    expect(await rawSettingsRow()).not.toHaveProperty('syncAuthToken');
    lost.read = vault.read;
    lost.write = vault.write;
    await updateSettings({ syncAuthToken: TOKEN_B });
    await flushCredentialWrites();
    expect(getCredentialStorageSnapshot(db.name).status).toBe('protected');
    expect((await getOrInitSettings()).syncAuthToken).toBe(TOKEN_B);
  });

  it('asks for sign-in again when a restored profile kept the vault marker but not the vault entry', async () => {
    // Android system restore deliberately leaves the Keystore-bound secrets behind, so the entry is simply missing.
    await seedLegacySettings({ ...signedIn(), syncAuthToken: TOKEN_A });
    const vault = memoryVault();
    await initCredentialStore(db, { vault });
    expect((await rawSettingsRow())?.credentialRefs).toHaveProperty('syncAuthToken');
    resetCredentialStoreForTests();
    const snapshot = await initCredentialStore(db, { vault: memoryVault() });
    expect(snapshot.fields.syncAuthToken).toBe('unreadable');
    expect(needsReauthentication(db.name)).toBe(true);
    expect(await getOrInitSettings()).toMatchObject({ signedInUserId: 'usr_owner', onboardingCompleted: true });
    // A device that never stored a credential is simply signed out, not asked to recover.
    resetCredentialStoreForTests();
    await db.settings.put({ ...signedIn(), signedInUserId: undefined });
    expect((await initCredentialStore(db, { vault: memoryVault() })).fields.syncAuthToken).toBe('none');
  });

  it('stops using a replaced token when another window stored one this device cannot read', async () => {
    await seedLegacySettings({ ...signedIn(), syncAuthToken: TOKEN_A });
    const vault = memoryVault();
    await initCredentialStore(db, { vault });
    expect((await getOrInitSettings()).syncAuthToken).toBe(TOKEN_A);
    vault.read = async () => ({ status: 'unreadable', value: '' });
    const raw = new Dexie(db.name);
    await raw.open();
    const row = await raw.table('settings').get('app-settings');
    await raw.table('settings').put({ ...row, credentialRefs: { ...row.credentialRefs, syncAuthToken: 'cr_other_window' } });
    raw.close();
    expect((await db.settings.get('app-settings'))?.syncAuthToken).toBeUndefined();
    await new Promise(resolve => setTimeout(resolve, 20));
    expect((await db.settings.get('app-settings'))?.syncAuthToken).toBeUndefined();
    expect(needsReauthentication(db.name)).toBe(true);
  });

  it('keeps protected credentials intact when the vault cannot be reached at startup', async () => {
    await seedLegacySettings({ ...signedIn(), syncAuthToken: TOKEN_A, ntfyPushUrl: NTFY });
    const vault = memoryVault();
    await initCredentialStore(db, { vault });
    resetCredentialStoreForTests();
    const down = memoryVault({ read: async () => { throw new Error('vault offline'); } });
    const snapshot = await initCredentialStore(db, { vault: down });
    expect(snapshot.status).toBe('reauthentication-required');
    expect(snapshot.lastError ?? '').not.toContain('vault offline');
    // Routine saves must not record "no push topic" or "signed out" over the protected copies.
    await updateSettings({ plannerTitle: 'Saved during the outage' });
    const raw = await rawSettingsRow();
    expect(raw).not.toHaveProperty('syncAuthToken');
    expect(raw).not.toHaveProperty('ntfyPushUrl');
    expect(raw?.plannerTitle).toBe('Saved during the outage');
    // Once the vault is back, everything is still there.
    resetCredentialStoreForTests();
    await initCredentialStore(db, { vault });
    expect(await getOrInitSettings()).toMatchObject({ syncAuthToken: TOKEN_A, ntfyPushUrl: NTFY, plannerTitle: 'Saved during the outage' });
  });

  it('does not switch protection off when the optional AI key move fails', async () => {
    await seedLegacySettings({ ...signedIn(), syncAuthToken: TOKEN_A, aiApiKey: 'fixture-ai-key' });
    const vault = memoryVault();
    await initCredentialStore(db, { vault });
    resetCredentialStoreForTests();
    const current = await rawSettingsRow();
    await seedLegacySettings({ ...current, aiApiKey: 'fixture-ai-key-2' } as never);
    const flaky = memoryVault({ ...vault, write: async () => { throw new Error('AI key write refused'); } });
    flaky.read = async (scope, name) => name === 'planaday_ai_api_key_v1'
      ? { status: 'unreadable', value: '' } : vault.read(scope, name);
    const snapshot = await initCredentialStore(db, { vault: flaky });
    expect(snapshot.status).toBe('protected');
    expect((await getOrInitSettings()).syncAuthToken).toBe(TOKEN_A);
    expect((await rawSettingsRow())?.aiApiKey).toBe('fixture-ai-key-2');
  });

  it('moves a leftover plaintext AI key into the vault that the AI client already reads', async () => {
    await seedLegacySettings({ ...signedIn(), aiApiKey: 'fixture-ai-key' });
    await initCredentialStore(db);
    expect(await rawSettingsRow()).not.toHaveProperty('aiApiKey');
    expect(await loadVaultSecret('planaday_ai_api_key_v1')).toBe('fixture-ai-key');
  });

  it('keeps credentials out of ordinary exports after migration', async () => {
    await seedLegacySettings({ ...signedIn(), syncAuthToken: TOKEN_A, ntfyPushUrl: NTFY });
    await initCredentialStore(db);
    const exported = await exportFullJsonBackup();
    expect(exported).not.toContain(TOKEN_A);
    expect(exported).not.toContain('fixture-topic');
  });

  it('never hands out a stale token after another window signed in again', async () => {
    await seedLegacySettings({ ...signedIn(), syncAuthToken: TOKEN_A });
    const vault = memoryVault();
    await initCredentialStore(db, { vault });
    expect((await getOrInitSettings()).syncAuthToken).toBe(TOKEN_A);
    // Another window stores TOKEN_B in the vault and marks the row with its own reference.
    vault.entries.set(`${db.name}:${CREDENTIAL_VAULT_NAMES.syncAuthToken}`, TOKEN_B);
    const raw = new Dexie(db.name);
    await raw.open();
    const row = await raw.table('settings').get('app-settings');
    await raw.table('settings').put({ ...row, credentialRefs: { ...row.credentialRefs, syncAuthToken: 'cr_other_window' } });
    raw.close();
    expect((await db.settings.get('app-settings'))?.syncAuthToken).toBeUndefined();
    await new Promise(resolve => setTimeout(resolve, 20));
    expect((await db.settings.get('app-settings'))?.syncAuthToken).toBe(TOKEN_B);
  });

  it('blocks direct secret writes before vault initialization, including partial writes', async () => {
    await db.settings.put({ ...signedIn(), syncAuthToken: TOKEN_A });
    await db.settings.update('app-settings', { syncAuthToken: TOKEN_B, ntfyPushUrl: NTFY });
    expect(await rawSettingsTableText()).not.toContain(TOKEN_A);
    expect(await rawSettingsTableText()).not.toContain(TOKEN_B);
    expect(await rawSettingsTableText()).not.toContain(NTFY);
    expect(getCredentialStorageSnapshot(db.name).status).toBe('not-started');
  });

  it('never exposes a new credential to IndexedDB while vault verification is pending or fails', async () => {
    await db.settings.put(signedIn());
    const vault = memoryVault();
    let unblock: () => void = () => undefined;
    let started: () => void = () => undefined;
    const writeStarted = new Promise<void>(resolve => { started = resolve; });
    const waitForFailure = new Promise<void>(resolve => { unblock = resolve; });
    vault.write = async (_scope, _name, value) => {
      if (!value) return;
      started();
      await waitForFailure;
      throw new Error('fixture vault write failed');
    };
    await initCredentialStore(db, { vault });
    const result = expect(updateSettings({ syncAuthToken: TOKEN_A })).rejects.toThrow(/safely save/);
    await writeStarted;
    expect(await rawSettingsTableText()).not.toContain(TOKEN_A);
    unblock();
    await result;
    expect(await rawSettingsTableText()).not.toContain(TOKEN_A);
  });
});
