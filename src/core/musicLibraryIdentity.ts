// Stable Logical Music Library Identity & Privacy-Safe Artwork Key Utilities
// Shared foundation introduced in Prompt 1.7 (MUSIC-ARTWORK-001) and designed to be extended by
// Prompts 1.8 (MUSIC-SYNC-001) and 1.10 (Unified Connection Manager).

import type { AppSettings, NavidromeServerConfig } from './types';

function normalizeToken(value: string | undefined | null): string {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function stableSlug(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
}

/**
 * Deterministic 64-bit FNV-1a hex digest for compact, collision-resistant local keys.
 * Not cryptographic; cryptographic integrity always uses SHA-256 via `sha256Hex`.
 */
export function stableShortHash(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= (c + i) & 0xff;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

/**
 * Resolves a stable logical music library identity that NEVER depends on LAN/Tailscale/MagicDNS/remote URLs.
 * Switching endpoints for the same configured Navidrome library always resolves to the exact same logicalLibraryId,
 * while distinct servers, accounts, or usernames stay strictly isolated.
 */
export function resolveLogicalLibraryId(
  server?: Pick<NavidromeServerConfig, 'id' | 'username' | 'logicalLibraryId'> | null,
  fallbackServerId?: string | null
): string {
  const explicit = server?.logicalLibraryId?.trim();
  if (explicit) return explicit;
  const serverPart = stableSlug(server?.id || fallbackServerId || 'default_library') || 'default_library';
  const userPart = stableSlug(server?.username || '');
  return userPart ? `navlib:${serverPart}:${userPart}` : `navlib:${serverPart}`;
}

/**
 * Builds a canonical logicalLibraryId when a new Navidrome server is created or verified,
 * preserving any existing logicalLibraryId across URL edits or endpoint changes.
 */
export function ensureLogicalLibraryId(
  server: Pick<NavidromeServerConfig, 'id' | 'username' | 'logicalLibraryId'>
): string {
  return resolveLogicalLibraryId(server);
}

/**
 * Canonical account scope string used to isolate local artwork caches & overrides across accounts.
 */
export function resolveArtworkAccountScope(
  settings?: Pick<AppSettings, 'signedInServerId' | 'signedInUserId'> | null
): string {
  if (settings?.signedInUserId) {
    const srv = settings.signedInServerId ? stableSlug(settings.signedInServerId) : 'srv';
    const usr = stableSlug(settings.signedInUserId) || 'user';
    return `acct:${srv}:${usr}`;
  }
  return 'acct:local';
}

/**
 * Canonical album identity within a logical library.
 * Always prefers stable provider albumId; only falls back to albumArtist/artist + album name when albumId is absent.
 * Never keys solely on an album title alone (avoiding collisions across homonymous albums/editions).
 */
export function resolveCanonicalAlbumKey(input: {
  albumId?: string | null;
  album?: string | null;
  albumArtist?: string | null;
  artist?: string | null;
  year?: number | null;
}): string | null {
  const id = String(input.albumId ?? '').trim();
  if (id) return `album_id:${id}`;
  const album = normalizeToken(input.album);
  const artist = normalizeToken(input.albumArtist || input.artist);
  if (!album || !artist) return null;
  const yr = typeof input.year === 'number' && input.year > 0 ? `:${input.year}` : '';
  return `album_meta:${stableShortHash(`${artist}::${album}${yr}`)}`;
}

export function resolveCanonicalTrackKey(trackId?: string | null): string | null {
  const id = String(trackId ?? '').trim();
  return id ? `track_id:${id}` : null;
}

export type ArtworkIndexEntityScope = 'track' | 'album' | 'provider';

export function makeArtworkIndexKey(
  profileScope: string,
  logicalLibraryId: string,
  entityScope: ArtworkIndexEntityScope,
  entityId: string
): string {
  return `${profileScope}|${logicalLibraryId}|${entityScope}|${entityId}`;
}

/**
 * Deterministic canonical LifeRecord ID for a manual artwork override so two offline devices
 * editing the same album or track override converge on one record rather than duplicating.
 */
export function makeManualOverrideRecordId(
  profileScope: string,
  logicalLibraryId: string,
  targetScope: 'album' | 'track',
  targetId: string
): string {
  const cleanScope = stableSlug(profileScope) || 'primary';
  const digest = stableShortHash(`${cleanScope}|${logicalLibraryId}|${targetScope}|${targetId}`);
  return `maov_${targetScope}_${digest}`;
}

/**
 * Checks whether a candidate URL belongs strictly to an explicitly authorized origin list
 * (e.g., configured Navidrome LAN/Tailscale/MagicDNS/remote endpoints or trusted Planaday server).
 */
export function isUrlOnTrustedOrigin(rawUrl: string, allowedBaseUrls: readonly (string | null | undefined)[]): boolean {
  let target: URL;
  try {
    target = new URL(rawUrl);
  } catch {
    return false;
  }
  if (target.protocol !== 'http:' && target.protocol !== 'https:') return false;
  if (target.username || target.password) return false;
  for (const base of allowedBaseUrls) {
    if (!base) continue;
    try {
      const parsed = new URL(base.trim());
      if (parsed.origin === target.origin) return true;
    } catch {
      // ignore invalid base
    }
  }
  return false;
}

/**
 * Redacts authentication tokens, passwords, signed Subsonic query parameters, raw URLs,
 * and absolute local filesystem paths from any diagnostic string before display or export.
 */
export function sanitizeArtworkDiagnosticText(input: string | null | undefined): string {
  if (!input) return '';
  let out = String(input);
  // Strip Subsonic / bearer / query secrets
  out = out.replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [redacted]');
  out = out.replace(/([?&](?:u|p|t|s|token|password|apikey|api_key|auth|ticket)=)[^&\s"'<>]+/gi, '$1[redacted]');
  out = out.replace(/\/api\/navidrome\/media\/[A-Za-z0-9_-]+/gi, '/api/navidrome/media/[redacted]');
  // Strip raw http(s) URLs so private LAN/Tailscale/remote hosts & creds never leak into shared diagnostics
  out = out.replace(/https?:\/\/[^\s"'<>]+/gi, '[redacted-url]');
  // Strip Windows and Android/POSIX private filesystem paths
  out = out.replace(/file:\/\/[^\s"'<>]+/gi, '[local-file]');
  out = out.replace(/[A-Za-z]:\\[^\s"'<>]+/g, '[local-path]');
  out = out.replace(/\/(?:data|storage|sdcard|Users|home|var|tmp|mnt)\/[^\s"'<>]+/g, '[local-path]');
  return out.trim().slice(0, 320);
}
