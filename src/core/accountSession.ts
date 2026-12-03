import { ACCOUNT_DATABASE_KEY, DayplanaDB, LOCAL_DATABASE_NAME, createDefaultSettings, db, getOrInitSettings, mergeSettingsObject } from './db';
import { resolveSyncAuthenticationBase, selectStoredSyncEndpoint } from './sync';
import type { AppSettings } from './types';
import { saveCredentialSettings } from './credentialStore';
import { connectionManager } from './connectionManager';

interface ServerSession {
  serverId: string;
  principal: {
    userId: string;
    username: string;
    displayName: string;
    role: 'owner' | 'member';
    privateWorkspaceId: string;
  };
}

function checkServerSession(data: ServerSession): boolean {
  return /^[a-z0-9_-]+$/i.test(data.serverId ?? '') &&
    /^[a-z0-9_-]+$/i.test(data.principal?.userId ?? '') &&
    Boolean(data.principal.privateWorkspaceId && ['owner', 'member'].includes(data.principal.role));
}

async function saveAccountSettings(name: string, makePatch: (previous: AppSettings) => Partial<AppSettings>, token?: string) {
  const destination = name === db.name ? db : new DayplanaDB(name);
  try {
    if (token !== undefined) {
      await saveCredentialSettings(destination, { syncAuthToken: token },
        current => mergeSettingsObject(current ?? createDefaultSettings(), makePatch(current ?? createDefaultSettings())));
      return;
    }
    await destination.transaction('rw', destination.settings, async () => {
      const previous = await destination.settings.get('app-settings') ?? createDefaultSettings();
      await destination.settings.put(mergeSettingsObject(previous, makePatch(previous)));
    });
  } finally {
    if (destination !== db) destination.close();
  }
}

async function reloadForAccount(name: string) {
  const { musicPlayer } = await import('./musicPlayer');
  await musicPlayer.stopForAccountChange().catch(() => undefined);
  localStorage.setItem(ACCOUNT_DATABASE_KEY, name);
  document.getElementById('root')?.setAttribute('hidden', '');
  window.location.reload();
}

export async function activateAccount(base: string, token: string, expectedUserId?: string,
  fetchImpl: typeof fetch = fetch): Promise<{ reloading: boolean }> {
  const res = await fetchImpl(`${base}/api/auth/status`, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(8000),
    redirect: 'error',
  });
  if (!res.ok) throw new Error('The server could not verify this account.');
  const session = await res.json() as ServerSession;
  if (!checkServerSession(session) || (expectedUserId && session.principal.userId !== expectedUserId)) {
    throw new Error('The server could not verify this account.');
  }
  const { principal, serverId } = session;
  const legacy = db.name === LOCAL_DATABASE_NAME ? db : new DayplanaDB(LOCAL_DATABASE_NAME);
  let legacySettings: AppSettings | undefined;
  try {
    legacySettings = await legacy.settings.get('app-settings');
  } finally {
    if (legacy !== db) legacy.close();
  }
  const primaryOwner = principal.userId === 'usr_owner' &&
    (legacySettings?.signedInServerId === serverId && legacySettings.signedInUserId === principal.userId ||
      (db.name === LOCAL_DATABASE_NAME && !legacySettings?.signedInServerId &&
        !legacySettings?.activeWorkspaceId.startsWith('ws_user_') &&
        (!legacySettings?.lastSyncServerId || legacySettings.lastSyncServerId === serverId)));
  const name = primaryOwner ? LOCAL_DATABASE_NAME : `${LOCAL_DATABASE_NAME}.account.${serverId}.${principal.userId}`;
  await saveAccountSettings(name, previous => {
    const sameServer = previous.signedInServerId === serverId || (!previous.signedInServerId && previous.lastSyncServerId === serverId);
    const keepsAddresses = sameServer || previous.syncServerUrl === base;
    const alternate = previous.syncFallbackUrl || (base !== previous.syncServerUrl ? base : '');
    const extra = keepsAddresses ? [...(previous.syncFallbackEndpoints ?? [])] : [];
    if (keepsAddresses && base && base !== previous.syncServerUrl && base !== alternate && !extra.some(endpoint => endpoint.url === base)) {
      extra.push({ url: base, enabled: true });
    }
    return {
      operatingMode: 'docker-sync',
      syncServerUrl: keepsAddresses ? previous.syncServerUrl : base,
      syncFallbackUrl: keepsAddresses ? alternate : '',
      syncFallbackEndpoints: extra,
      signedInServerId: serverId,
      signedInUserId: principal.userId,
      signedInUsername: principal.username,
      signedInDisplayName: principal.displayName,
      signedInRole: principal.role,
      onboardingCompleted: true,
      ...(!previous.signedInUserId && !primaryOwner ? {
        activeWorkspaceId: principal.privateWorkspaceId,
        workspaces: [{ id: principal.privateWorkspaceId, name: 'Personal', emoji: '🌿', color: '#4f7a65' }],
      } : {}),
    };
  }, token);
  if (name === db.name) return { reloading: false };
  await reloadForAccount(name);
  return { reloading: true };
}

export async function signOutAccount(): Promise<void> {
  const current = await getOrInitSettings();
  const guest = `${LOCAL_DATABASE_NAME}.guest`;
  if (db.name !== guest) {
    await saveAccountSettings(guest, () => ({
      operatingMode: 'offline-phone',
      syncServerUrl: current.syncServerUrl,
      syncFallbackUrl: current.syncFallbackUrl,
      syncFallbackEndpoints: current.syncFallbackEndpoints,
      lastSyncServerId: current.signedInServerId ?? current.lastSyncServerId,
      onboardingCompleted: true,
    }));
  }
  if (current.syncAuthToken) {
    await resolveSyncAuthenticationBase(current).then(base => fetch(`${base}/api/auth/signout`, {
      method: 'POST', headers: { Authorization: `Bearer ${current.syncAuthToken}` },
      signal: AbortSignal.timeout(2500), redirect: 'error',
    })).catch(() => undefined);
  }
  await saveAccountSettings(db.name, () => ({}), '');
  // Independent Prompt 1.10 review: the signed-out account's connection history leaves the device with its sign-in.
  await connectionManager.clearDiagnostics();
  if (db.name !== guest) await reloadForAccount(guest);
}

/** Existing family sign-ins stored unscoped credentials. Verify before displaying that cache. */
export class LegacyAccountRecoveryError extends Error {}

export async function openLegacyRecoverySignIn(): Promise<void> {
  const saved = await db.settings.get('app-settings');
  if (!saved) throw new Error('The legacy account settings are unavailable.');
  const guest = `${LOCAL_DATABASE_NAME}.guest`;
  await saveAccountSettings(guest, () => ({
    startupView: 'settings',
    onboardingCompleted: true,
    operatingMode: 'offline-phone',
    syncServerUrl: saved.syncServerUrl,
    syncFallbackUrl: saved.syncFallbackUrl,
    syncFallbackEndpoints: saved.syncFallbackEndpoints,
    lastSyncServerId: saved.signedInServerId ?? saved.lastSyncServerId,
    syncAuthToken: undefined,
  }));
  await reloadForAccount(guest);
}

export async function checkAccountAtStartup(fetchImpl: typeof fetch = fetch): Promise<boolean> {
  const settings = await db.settings.get('app-settings');
  if (db.name !== LOCAL_DATABASE_NAME || !settings?.activeWorkspaceId.startsWith('ws_user_')) return true;
  try {
    const base = settings.syncAuthToken ? await selectStoredSyncEndpoint(settings, fetchImpl) : null;
    if (base !== null && settings.syncAuthToken) {
      const result = await activateAccount(base, settings.syncAuthToken, settings.signedInUserId ?? undefined, fetchImpl);
      if (result.reloading) return false;
    }
  } catch {
    // An unreachable server does not establish that the cached session is invalid.
  }
  throw new LegacyAccountRecoveryError('Reconnect to the saved Planaday server so the legacy account can be verified. The local cache and saved session are still on this device.');
}
