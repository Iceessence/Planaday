// Prompt 1.8 (MUSIC-SYNC-001): stable installation identity for music attribution.
// The installation ID is the device ID that the server bound to this installation's sign-in token (confirmed by
// /api/music/sync/info and remembered per account), falling back to the persisted settings.deviceId that the
// installation signs in with. It never depends on a label, a token, a network address or a platform name.

import { getOrInitSettings } from './db';
import { isLegacyPlatformDeviceId, offlineMusicDb } from './offlineMusic';

export type MusicPlatformKind = 'android' | 'windows' | 'web' | 'unknown';

let settingsDeviceId: string | null = null;
let confirmedDeviceId: string | null = null;
let accountKey: string | null = null;
let pendingLookup: Promise<string | null> | null = null;

function cleanId(deviceId: string | null | undefined): string | null {
  const clean = typeof deviceId === 'string' ? deviceId.trim() : '';
  return clean && clean.length <= 200 && !isLegacyPlatformDeviceId(clean) ? clean : null;
}

function identityRowId(key: string): string {
  return `installation:${key}`;
}

/** Called whenever settings load so synchronous callers see the installation ID immediately. */
export function setMusicInstallationIdentity(deviceId: string | null | undefined, account?: string | null): void {
  settingsDeviceId = cleanId(deviceId);
  if (account !== undefined && account !== accountKey) {
    accountKey = account;
    confirmedDeviceId = null;
  }
}

/** Remembers the installation ID the server confirmed for this account's token. */
export async function confirmMusicInstallationId(account: string, deviceId: string | null | undefined): Promise<void> {
  const clean = cleanId(deviceId);
  if (!clean) return;
  accountKey = account;
  confirmedDeviceId = clean;
  await offlineMusicDb.musicSyncMeta.put({ id: identityRowId(account), deviceId: clean, confirmedAt: new Date().toISOString() }).catch(() => undefined);
}

export function getCachedMusicInstallationId(): string | null {
  return confirmedDeviceId ?? settingsDeviceId;
}

/** Every ID this installation has recorded under (server-confirmed and settings fallback). */
export function getLocalInstallationIds(): string[] {
  return [...new Set([confirmedDeviceId, settingsDeviceId].filter((id): id is string => Boolean(id)))];
}

export function musicAccountKey(settings: { signedInServerId?: string | null; signedInUserId?: string | null }): string | null {
  return settings.signedInServerId && settings.signedInUserId ? `${settings.signedInServerId}:${settings.signedInUserId}` : null;
}

/** Resolves the stable installation ID, reading persisted settings and the confirmed identity when needed. */
export async function resolveMusicInstallationId(): Promise<string | null> {
  if (confirmedDeviceId) return confirmedDeviceId;
  pendingLookup ??= (async () => {
    const settings = await getOrInitSettings();
    const account = musicAccountKey(settings);
    setMusicInstallationIdentity(settings.deviceId, account);
    if (account) {
      const row = await offlineMusicDb.musicSyncMeta.get(identityRowId(account)).catch(() => undefined);
      const stored = cleanId(typeof row?.deviceId === 'string' ? row.deviceId : null);
      if (stored) confirmedDeviceId = stored;
    }
    return getCachedMusicInstallationId();
  })()
    .catch(() => getCachedMusicInstallationId())
    .finally(() => {
      pendingLookup = null;
    });
  return pendingLookup;
}

export function getCurrentMusicPlatform(): MusicPlatformKind {
  if (typeof window === 'undefined') return 'unknown';
  const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean; getPlatform?: () => string } }).Capacitor;
  if (cap?.isNativePlatform?.()) return cap.getPlatform?.() === 'android' ? 'android' : 'unknown';
  if ((window as unknown as { dayplanaDesktop?: unknown }).dayplanaDesktop) return 'windows';
  return 'web';
}

export function __resetMusicInstallationIdentityForTests(): void {
  settingsDeviceId = null;
  confirmedDeviceId = null;
  accountKey = null;
  pendingLookup = null;
}
