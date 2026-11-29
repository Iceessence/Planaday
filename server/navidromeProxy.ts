// Authenticated Subsonic / OpenSubsonic Proxy for Planaday Self-Hosted Docker Server
// - Prevents browser CORS restrictions and keeps Navidrome credentials OUT of browser <audio>/<img> URLs!
// - Issues short-lived per-user stream/cover tickets so <audio src="/api/navidrome/media/:ticket">
//   supports native HTTP Range seeking without exposing passwords/salts/tokens in URLs or logs.
// - Enforces strict URL validation (http/https only, blocks cloud metadata SSRF hosts, no embedded creds).

import crypto from 'node:crypto';
import { openIntegrationResponse, readIntegrationBody, requireIntegrationOrigin } from './localIntegrationHttp.js';

export interface NavidromeProxyTarget {
  baseUrl: string;
  username: string;
  password: string;
  authMode?: 'token' | 'legacy';
}

const BLOCKED_METADATA_HOSTS = new Set([
  '169.254.169.254',
  'metadata.google.internal',
  'metadata',
  '169.254.170.2',
]);

const ALLOWED_REST_ENDPOINT_RE = /^[a-zA-Z0-9]+$/;
const JSON_ENDPOINTS = new Set([
  'ping', 'getOpenSubsonicExtensions', 'getAlbumList2', 'getAlbum', 'getArtists', 'getArtist', 'getArtistInfo2',
  'search3', 'getGenres', 'getMusicFolders', 'getPlaylists', 'getPlaylist', 'createPlaylist', 'updatePlaylist',
  'deletePlaylist', 'getStarred2', 'star', 'unstar', 'setRating', 'scrobble', 'getRandomSongs',
  'getSimilarSongs2', 'getLyricsBySongId', 'getLyrics',
]);

export function validateNavidromeBaseUrl(rawUrl: string): URL {
  const trimmed = (rawUrl || '').trim().replace(/\/+$/, '');
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Invalid Navidrome server URL.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Navidrome URL must use http:// or https://.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Navidrome URL must not embed credentials.');
  }
  if (BLOCKED_METADATA_HOSTS.has(parsed.hostname.toLowerCase())) {
    throw new Error('Blocked metadata host.');
  }
  return parsed;
}

export function buildSubsonicRestUrl(
  target: NavidromeProxyTarget,
  endpoint: string,
  params: Record<string, string | number | boolean | Array<string | number> | undefined> = {}
): string {
  const cleanEp = endpoint.replace(/\.view$/i, '').replace(/^\/+/, '');
  if (!ALLOWED_REST_ENDPOINT_RE.test(cleanEp)) {
    throw new Error('Invalid Subsonic REST endpoint name.');
  }
  const base = validateNavidromeBaseUrl(target.baseUrl);
  const qs = new URLSearchParams();
  qs.set('u', target.username.trim());
  if (target.authMode === 'legacy') {
    qs.set('p', target.password);
  } else {
    const salt = crypto.randomBytes(8).toString('hex');
    const token = crypto.createHash('md5').update(`${target.password}${salt}`).digest('hex');
    qs.set('t', token);
    qs.set('s', salt);
  }
  qs.set('v', '1.16.1');
  qs.set('c', 'Planaday');
  qs.set('f', 'json');

  for (const [k, v] of Object.entries(params)) {
    if (['u', 'p', 't', 's', 'v', 'c', 'f', 'apiKey'].includes(k)) continue;
    if (v === undefined || v === null) continue;
    if (Array.isArray(v)) {
      for (const item of v) qs.append(k, String(item));
    } else {
      qs.set(k, String(v));
    }
  }

  const basePath = base.pathname.replace(/\/+$/, '');
  return `${base.origin}${basePath}/rest/${cleanEp}.view?${qs.toString()}`;
}

export async function navidromeRestRequest<T = unknown>(
  target: NavidromeProxyTarget,
  endpoint: string,
  params: Record<string, string | number | boolean | Array<string | number> | undefined> = {},
  timeoutMs = 12000,
  allowedOrigins = process.env.PLANADAY_NAVIDROME_ORIGINS ?? '',
): Promise<{ ok: boolean; status: number; data?: T; error?: string }> {
  if (!JSON_ENDPOINTS.has(endpoint.replace(/\.view$/i, '').replace(/^\/+/, ''))) {
    throw new Error('This Subsonic endpoint is unavailable through the Planaday integration.');
  }
  const url = new URL(buildSubsonicRestUrl(target, endpoint, params));
  requireIntegrationOrigin(url, allowedOrigins);
  const timeout = Math.max(2000, Math.min(30000, timeoutMs));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const res = await openIntegrationResponse(url, { timeoutMs: timeout, signal: controller.signal });
    const status = res.statusCode ?? 502;
    if (status !== 200) {
      res.destroy();
      return { ok: false, status: status >= 400 ? status : 502, error: `Navidrome HTTP ${status}` };
    }
    const json = JSON.parse((await readIntegrationBody(res, 8 * 1024 * 1024)).toString('utf8')) as
      { 'subsonic-response'?: { status?: string; error?: { message?: string; code?: number } } & T };
    const sub = json?.['subsonic-response'];
    if (!sub) {
      return { ok: false, status: 502, error: 'Invalid Subsonic JSON response from server.' };
    }
    if (sub.status !== 'ok') {
      return {
        ok: false,
        status: sub.error?.code === 40 ? 401 : 400,
        error: sub.error?.message || 'Navidrome returned an error.',
      };
    }
    return { ok: true, status: 200, data: sub as T };
  } catch (err) {
    return {
      ok: false,
      status: 502,
      error: err instanceof Error ? err.message : 'Could not reach Navidrome server.',
    };
  } finally {
    clearTimeout(timer);
  }
}

interface MediaTicketEntry {
  ownerUserId: string;
  tokenId: string | null;
  target: NavidromeProxyTarget;
  endpoint: 'stream' | 'download' | 'getCoverArt';
  params: Record<string, string | number | boolean | undefined>;
  expiresAt: number;
}

const mediaTickets = new Map<string, MediaTicketEntry>();
const MAX_TICKETS = 2000;

function pruneExpiredTickets(now = Date.now()) {
  for (const [id, entry] of mediaTickets) {
    if (entry.expiresAt <= now) mediaTickets.delete(id);
  }
  while (mediaTickets.size > MAX_TICKETS) {
    const oldest = mediaTickets.keys().next().value;
    if (!oldest) break;
    mediaTickets.delete(oldest);
  }
}

export function issueNavidromeMediaTicket(
  ownerUserId: string,
  target: NavidromeProxyTarget,
  endpoint: 'stream' | 'download' | 'getCoverArt',
  params: Record<string, string | number | boolean | undefined>,
  tokenId: string | null,
  allowedOrigins = process.env.PLANADAY_NAVIDROME_ORIGINS ?? '',
  ttlMs = 30 * 60 * 1000,
): string {
  requireIntegrationOrigin(validateNavidromeBaseUrl(target.baseUrl), allowedOrigins);
  pruneExpiredTickets();
  const ticket = crypto.randomBytes(24).toString('base64url');
  mediaTickets.set(ticket, {
    ownerUserId,
    tokenId,
    target: {
      baseUrl: target.baseUrl,
      username: target.username,
      password: target.password,
      authMode: target.authMode,
    },
    endpoint,
    params,
    expiresAt: Date.now() + ttlMs,
  });
  return ticket;
}

export function resolveNavidromeMediaTicket(ticket: string): MediaTicketEntry | null {
  const entry = mediaTickets.get(ticket);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    mediaTickets.delete(ticket);
    return null;
  }
  return entry;
}
