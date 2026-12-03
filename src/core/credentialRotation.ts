import { protectedCredentialVault, randomCredentialId, saveCredentialSettings, type VaultDatabase } from './credentialStore';
import { getCandidateServerBases, testServerConnection } from './sync';
import type { AppSettings } from './types';

const PENDING_ENTRY = 'sync_auth_rotation_v1';
const activeRotations = new Set<string>();

interface PendingRotation {
  id: string;
  base: string;
  serverId: string;
  userId: string;
  ref?: string;
  expiresAt: number;
  replacement?: string;
}

export function isProtectedSyncAddress(base: string): boolean {
  try {
    const url = new URL(base || location.origin);
    return url.protocol === 'https:' ||
      url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  } catch {
    return false;
  }
}

function rotationAddresses(settings: AppSettings): string[] {
  return getCandidateServerBases(settings).filter(isProtectedSyncAddress);
}

async function readPending(database: VaultDatabase): Promise<PendingRotation | undefined> {
  const vault = await protectedCredentialVault(database);
  const value = await vault.read(database.name, PENDING_ENTRY);
  if (value.status === 'missing') return undefined;
  if (value.status === 'unreadable') throw new Error('Protected storage cannot read the pending replacement. Reopen Planaday and retry before signing in again.');
  const pending = JSON.parse(value.value) as PendingRotation;
  if (!/^[a-f0-9]{48}$/.test(pending.id) || !pending.serverId || !pending.userId || !Number.isFinite(pending.expiresAt)) {
    throw new Error('The pending replacement could not be recovered. Check this device’s sign-in before retrying.');
  }
  return pending;
}

export async function hasPendingCredentialRotation(database: VaultDatabase): Promise<boolean> {
  return Boolean(await readPending(database));
}

export async function rotateDeviceCredential(database: VaultDatabase, fetchImpl: typeof fetch = fetch): Promise<void> {
  if (activeRotations.has(database.name)) throw new Error('This device is already replacing its sign-in.');
  activeRotations.add(database.name);
  try {
    const attempt = () => performRotation(database, fetchImpl);
    if (typeof navigator !== 'undefined' && navigator.locks) {
      await navigator.locks.request('planaday-credential-rotation:' + database.name, attempt);
    } else {
      await attempt();
    }
  } finally {
    activeRotations.delete(database.name);
  }
}

async function performRotation(database: VaultDatabase, fetchImpl: typeof fetch): Promise<void> {
  await protectedCredentialVault(database);
  const settings = await database.settings.get('app-settings');
  if (!settings?.signedInServerId || !settings.signedInUserId) throw new Error('Sign in to your Planaday server first.');
  const { signedInServerId: serverId, signedInUserId: userId } = settings;
  const vault = await protectedCredentialVault(database);
  const addresses = rotationAddresses(settings);
  if (!addresses.length) throw new Error('Use a saved HTTPS address for your server, such as its HTTPS Tailscale address.');
  let pending = await readPending(database);
  if (pending && (pending.serverId !== serverId || pending.userId !== userId || !addresses.includes(pending.base))) {
    throw new Error('Reconnect to the approved address that started the replacement before continuing.');
  }
  const candidates = pending ? [pending.base] : addresses;
  const checks = await Promise.all(candidates.map(base => testServerConnection(base, fetchImpl)));
  const base = candidates[checks.findIndex(check => check.ok && check.serverId === serverId)];
  if (base === undefined) throw new Error('The saved HTTPS address could not reach your Planaday server.');

  const matchesAccount = (row: AppSettings | undefined) =>
    row?.signedInServerId === serverId && row.signedInUserId === userId && rotationAddresses(row).includes(base);
  const savePending = async (next: PendingRotation) => {
    const encoded = JSON.stringify(next);
    await vault.write(database.name, PENDING_ENTRY, encoded);
    const check = await vault.read(database.name, PENDING_ENTRY);
    if (check.status !== 'found' || check.value !== encoded) throw new Error('Protected storage could not verify the pending replacement. Retry to recover your sign-in.');
  };
  const request = async (endpoint: string, token: string, rotationId?: string) => {
    if (!matchesAccount(await database.settings.get('app-settings'))) throw new Error('The saved server or account changed. Reopen the credential controls.');
    return fetchImpl(`${base}/api/auth/${endpoint}`, {
      ...(rotationId ? { method: 'POST', body: JSON.stringify({ rotationId }) } : {}),
      headers: { Authorization: 'Bearer ' + token, ...(rotationId ? { 'Content-Type': 'application/json' } : {}) },
      credentials: 'omit', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(8000),
    });
  };
  const authenticates = async (token: string) => {
    const response = await request('status', token);
    if (!response.ok) return false;
    const status = await response.json() as { authenticated?: boolean; serverId?: string; principal?: { userId?: string } };
    return status.authenticated === true && status.serverId === serverId && status.principal?.userId === userId;
  };
  if (!pending) {
    if (!settings.syncAuthToken) throw new Error('Sign in again. Your planner records and settings will stay on this device.');
    pending = { id: randomCredentialId(), base, serverId, userId, ref: settings.credentialRefs?.syncAuthToken,
      expiresAt: Date.now() + 10 * 60_000 };
    await savePending(pending);
  }
  if (!pending.replacement) {
    if (!settings.syncAuthToken || settings.credentialRefs?.syncAuthToken !== pending.ref) {
      throw new Error('This device’s active sign-in changed. Reopen Planaday before continuing.');
    }
    const response = await request('rotation/start', settings.syncAuthToken, pending.id);
    if (!response.ok) {
      const failure = await response.json().catch(() => ({})) as { code?: string };
      if (response.status === 404 || failure.code === 'EXTERNAL_CREDENTIAL' || failure.code === 'PROTECTED_TRANSPORT_REQUIRED') {
        await vault.write(database.name, PENDING_ENTRY, '');
      }
      if (failure.code === 'EXTERNAL_CREDENTIAL') throw new Error('This sign-in is provided by your server environment. Replace it there and revoke the old device authorization.');
      if (response.status === 404) throw new Error('Update your Planaday server before replacing this sign-in.');
      if (failure.code === 'PROTECTED_TRANSPORT_REQUIRED') throw new Error('The server must recognize its trusted HTTPS proxy before replacing this sign-in.');
      if (response.status === 409) throw new Error('This device has another replacement in progress. Wait ten minutes and retry.');
      throw new Error('The server could not start replacement. Your current sign-in was kept.');
    }
    const result = await response.json() as { token?: unknown; expiresAt?: unknown };
    if (typeof result.token !== 'string' || !/^pld_[A-Za-z0-9_-]{43}$/.test(result.token) ||
        typeof result.expiresAt !== 'number' || !Number.isFinite(result.expiresAt)) throw new Error('The server did not return a valid replacement.');
    pending = { ...pending, replacement: result.token, expiresAt: result.expiresAt };
    await savePending(pending);
  }

  const replacement = pending.replacement;
  if (!replacement) throw new Error('The replacement has not been saved. Retry when protected storage is available.');
  if (!(await authenticates(replacement))) {
    const confirmation = await request('rotation/confirm', replacement, pending.id);
    if (!confirmation.ok && confirmation.status === 401 && pending.expiresAt <= Date.now() &&
        settings.syncAuthToken && await authenticates(settings.syncAuthToken)) {
      await vault.write(database.name, PENDING_ENTRY, '');
      throw new Error('The replacement expired. Your current sign-in still works. Choose Replace sign-in to start again.');
    }
    if (!confirmation.ok || !(await authenticates(replacement))) {
      throw new Error('Replacement could not be verified. Retry to resume from protected storage.');
    }
  }
  const previousRef = pending.ref;
  await saveCredentialSettings(database, { syncAuthToken: replacement }, current => {
    if (!current || !matchesAccount(current) ||
        (current.credentialRefs?.syncAuthToken !== previousRef && current.syncAuthToken !== replacement)) return null;
    return { ...current, credentialRotatedAt: new Date().toISOString(), legacySignInMayBeExposed: false };
  });
  await vault.write(database.name, PENDING_ENTRY, '');
}
