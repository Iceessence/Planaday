import { ACCOUNT_DATABASE_KEY, DayplanaDB, LOCAL_DATABASE_NAME, createDefaultSettings, db, getOrInitSettings, mergeSettingsObject } from './db';
import type { AppSettings } from './types';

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

async function saveAccountSettings(name: string, makePatch: (previous: AppSettings) => Partial<AppSettings>) {
  const destination = name === db.name ? db : new DayplanaDB(name);
  try {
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
  await saveAccountSettings(name, previous => ({
    syncAuthToken: token,
    operatingMode: 'docker-sync',
    syncServerUrl: base,
    syncFallbackUrl: previous.signedInServerId === serverId && previous.syncServerUrl === base ? previous.syncFallbackUrl : '',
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
  }));
  if (name === db.name) return { reloading: false };
  await reloadForAccount(name);
  return { reloading: true };
}

export async function signOutAccount(): Promise<void> {
  const current = await getOrInitSettings();
  const base = current.syncServerUrl;
  const guest = `${LOCAL_DATABASE_NAME}.guest`;
  if (db.name !== guest) {
    await saveAccountSettings(guest, () => ({ operatingMode: 'docker-sync', syncServerUrl: base, onboardingCompleted: true }));
  }
  if (current.syncAuthToken && base) {
    await fetch(`${base}/api/auth/signout`, {
      method: 'POST', headers: { Authorization: `Bearer ${current.syncAuthToken}` }, signal: AbortSignal.timeout(2500),
    }).catch(() => undefined);
  }
  await saveAccountSettings(db.name, () => ({ syncAuthToken: '' }));
  if (db.name !== guest) await reloadForAccount(guest);
}

/** Existing family sign-ins stored unscoped credentials. Verify before displaying that cache. */
export async function checkAccountAtStartup(): Promise<boolean> {
  const settings = await db.settings.get('app-settings');
  if (db.name !== LOCAL_DATABASE_NAME || !settings?.activeWorkspaceId.startsWith('ws_user_')) return true;
  try {
    if (settings.syncAuthToken && settings.syncServerUrl) {
      const result = await activateAccount(settings.syncServerUrl, settings.syncAuthToken, settings.signedInUserId ?? undefined);
      if (result.reloading) return false;
    }
  } catch {
    // Leave the ambiguous offline cache intact and move to the sign-in screen.
  }
  await signOutAccount();
  return false;
}
