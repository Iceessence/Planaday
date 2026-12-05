// Official Subsonic & OpenSubsonic API Client for Navidrome inside Planaday
// - Uses salted MD5 token auth (u/t/s/v=1.16.1/c=Planaday/f=json) with pure-JS Chrome-74-safe MD5
// - Stores passwords ONLY in AES-GCM encrypted secureVault (NEVER in synced settings, backups, or logs!)
// - Supports multi-server & per-profile isolation (e.g. separate Owner & Wife Navidrome accounts!)
// - Automatic local LAN -> remote HTTPS/Tailscale failover with timeouts & AbortController cancellation
// - Routes through authenticated Planaday Docker proxy (/api/navidrome/*) when enabled so browser
//   <audio>/<img> URLs NEVER expose Navidrome credentials in query strings
// - Includes Smart Playlists (clearly distinguishing metadata/history rules vs audio-similarity APIs)
//   and optional Last.fm / ListenBrainz scrobbling hooks

import {
  buildNavidromeServiceProfile,
  connectionManager,
  DEFAULT_CONNECTION_TIMEOUTS,
  makeServiceId,
  sortServiceEndpoints,
} from './connectionManager';
import { loadVaultSecret, saveVaultSecret } from './secureVault';
import { resolvePlanadayProxyConnection } from './sync';
import type { AppSettings, MusicStreamQuality, NavidromeServerConfig } from './types';

export const LASTFM_SESSION_VAULT_KEY = 'music_lastfm_session_v1';
export const LISTENBRAINZ_TOKEN_VAULT_KEY = 'music_listenbrainz_token_v1';

export function navidromePasswordVaultKey(serverId: string): string {
  return `navidrome_pwd_${serverId.trim()}`;
}

export async function saveNavidromePassword(serverId: string, password: string): Promise<void> {
  await saveVaultSecret(navidromePasswordVaultKey(serverId), password);
}

export async function loadNavidromePassword(serverId: string): Promise<string> {
  return loadVaultSecret(navidromePasswordVaultKey(serverId));
}

export async function saveListenBrainzToken(token: string): Promise<void> {
  await saveVaultSecret(LISTENBRAINZ_TOKEN_VAULT_KEY, token);
}

export async function loadListenBrainzToken(): Promise<string> {
  return loadVaultSecret(LISTENBRAINZ_TOKEN_VAULT_KEY);
}

import { readProviderArtistCredits, type ArtistCredit } from './musicArtistCredits';

export interface NavidromeTrack {
  id: string;
  /** Present on playback queue copies only. Duplicate songs have different entry IDs. */
  queueEntryId?: string;
  /** Prompt 2.1: present on shuffle queue copies only. The shuffle cycle this entry belongs to (1 = first). */
  shuffleCycle?: number;
  serverId: string;
  title: string;
  album: string;
  albumId?: string;
  artist: string;
  artistId?: string;
  artistCredits?: ArtistCredit[];
  artistCreditDisplay?: string;
  albumArtist?: string;
  track?: number;
  discNumber?: number;
  year?: number;
  genre?: string;
  durationSec: number;
  bitRate?: number;
  samplingRate?: number;
  bitDepth?: number;
  channelCount?: number;
  sizeBytes?: number;
  suffix?: string;
  contentType?: string;
  coverArt?: string;
  starred?: boolean;
  userRating?: number;
  playCount?: number;
  played?: string;
  created?: string;
  replayGainTrackDb?: number | null;
  replayGainAlbumDb?: number | null;
  replayGainTrackPeak?: number | null;
  replayGainAlbumPeak?: number | null;
  path?: string;
  musicBrainzId?: string;
  isrc?: string;
  acoustId?: string;
  fileHash?: string;
  sourceRevision?: string;
  comment?: string;
  moods?: string[];
  bpm?: number;
}

export interface NavidromeAlbum {
  id: string;
  serverId: string;
  name: string;
  artist: string;
  artistId?: string;
  coverArt?: string;
  songCount: number;
  durationSec: number;
  year?: number;
  genre?: string;
  starred?: boolean;
  userRating?: number;
  playCount?: number;
  created?: string;
  songs?: NavidromeTrack[];
}

export interface NavidromeArtist {
  id: string;
  serverId: string;
  name: string;
  albumCount?: number;
  coverArt?: string;
  starred?: boolean;
  userRating?: number;
  artistImageUrl?: string;
  biography?: string;
  albums?: NavidromeAlbum[];
}

export interface NavidromePlaylist {
  id: string;
  serverId: string;
  name: string;
  comment?: string;
  owner?: string;
  public?: boolean;
  songCount: number;
  durationSec: number;
  created?: string;
  changed?: string;
  coverArt?: string;
  entries?: NavidromeTrack[];
}

export interface NavidromeGenre {
  name: string;
  songCount: number;
  albumCount: number;
}

export interface NavidromeFolder {
  id: string;
  name: string;
}

export interface NavidromeLyrics {
  synced: boolean;
  source: 'opensubsonic_structured' | 'subsonic_legacy' | 'none';
  lang?: string;
  lines: Array<{ startMs?: number; text: string }>;
  plainText: string;
}

export interface NavidromeCapabilities {
  serverVersion: string;
  type: string;
  openSubsonic: boolean;
  extensions: string[];
  activeUrl: string;
  viaProxy: boolean;
}

// --- Pure-JS RFC 1321 MD5 (Chrome 74+ & Node compatible, zero external packages) ---

function safeAdd(x: number, y: number): number {
  const lsw = (x & 0xffff) + (y & 0xffff);
  const msw = (x >> 16) + (y >> 16) + (lsw >> 16);
  return (msw << 16) | (lsw & 0xffff);
}
function bitRotateLeft(num: number, cnt: number): number {
  return (num << cnt) | (num >>> (32 - cnt));
}
function md5cmn(q: number, a: number, b: number, x: number, s: number, t: number): number {
  return safeAdd(bitRotateLeft(safeAdd(safeAdd(a, q), safeAdd(x, t)), s), b);
}
function md5ff(a: number, b: number, c: number, d: number, x: number, s: number, t: number): number {
  return md5cmn((b & c) | (~b & d), a, b, x, s, t);
}
function md5gg(a: number, b: number, c: number, d: number, x: number, s: number, t: number): number {
  return md5cmn((b & d) | (c & ~d), a, b, x, s, t);
}
function md5hh(a: number, b: number, c: number, d: number, x: number, s: number, t: number): number {
  return md5cmn(b ^ c ^ d, a, b, x, s, t);
}
function md5ii(a: number, b: number, c: number, d: number, x: number, s: number, t: number): number {
  return md5cmn(c ^ (b | ~d), a, b, x, s, t);
}

export function md5Hex(input: string): string {
  const utf8 = unescape(encodeURIComponent(input));
  const len = utf8.length;
  const words: number[] = [];
  for (let i = 0; i < len; i++) {
    words[i >> 2] = (words[i >> 2] || 0) | (utf8.charCodeAt(i) << ((i % 4) * 8));
  }
  words[len >> 2] = (words[len >> 2] || 0) | (0x80 << ((len % 4) * 8));
  const bitLen = len * 8;
  const paddedLen = (((len + 8) >> 6) + 1) * 16;
  while (words.length < paddedLen) words.push(0);
  words[paddedLen - 2] = bitLen & 0xffffffff;
  words[paddedLen - 1] = Math.floor(bitLen / 0x100000000);

  let a = 1732584193;
  let b = -271733879;
  let c = -1732584194;
  let d = 271733878;

  for (let i = 0; i < words.length; i += 16) {
    const olda = a, oldb = b, oldc = c, oldd = d;
    a = md5ff(a, b, c, d, words[i + 0], 7, -680876936);
    d = md5ff(d, a, b, c, words[i + 1], 12, -389564586);
    c = md5ff(c, d, a, b, words[i + 2], 17, 606105819);
    b = md5ff(b, c, d, a, words[i + 3], 22, -1044525330);
    a = md5ff(a, b, c, d, words[i + 4], 7, -176418897);
    d = md5ff(d, a, b, c, words[i + 5], 12, 1200080426);
    c = md5ff(c, d, a, b, words[i + 6], 17, -1473231341);
    b = md5ff(b, c, d, a, words[i + 7], 22, -45705983);
    a = md5ff(a, b, c, d, words[i + 8], 7, 1770035416);
    d = md5ff(d, a, b, c, words[i + 9], 12, -1958414417);
    c = md5ff(c, d, a, b, words[i + 10], 17, -42063);
    b = md5ff(b, c, d, a, words[i + 11], 22, -1990404162);
    a = md5ff(a, b, c, d, words[i + 12], 7, 1804603682);
    d = md5ff(d, a, b, c, words[i + 13], 12, -40341101);
    c = md5ff(c, d, a, b, words[i + 14], 17, -1502002290);
    b = md5ff(b, c, d, a, words[i + 15], 22, 1236535329);

    a = md5gg(a, b, c, d, words[i + 1], 5, -165796510);
    d = md5gg(d, a, b, c, words[i + 6], 9, -1069501632);
    c = md5gg(c, d, a, b, words[i + 11], 14, 643717713);
    b = md5gg(b, c, d, a, words[i + 0], 20, -373897302);
    a = md5gg(a, b, c, d, words[i + 5], 5, -701558691);
    d = md5gg(d, a, b, c, words[i + 10], 9, 38016083);
    c = md5gg(c, d, a, b, words[i + 15], 14, -660478335);
    b = md5gg(b, c, d, a, words[i + 4], 20, -405537848);
    a = md5gg(a, b, c, d, words[i + 9], 5, 568446438);
    d = md5gg(d, a, b, c, words[i + 14], 9, -1019803690);
    c = md5gg(c, d, a, b, words[i + 3], 14, -187363961);
    b = md5gg(b, c, d, a, words[i + 8], 20, 1163531501);
    a = md5gg(a, b, c, d, words[i + 13], 5, -1444681467);
    d = md5gg(d, a, b, c, words[i + 2], 9, -51403784);
    c = md5gg(c, d, a, b, words[i + 7], 14, 1735328473);
    b = md5gg(b, c, d, a, words[i + 12], 20, -1926607734);

    a = md5hh(a, b, c, d, words[i + 5], 4, -378558);
    d = md5hh(d, a, b, c, words[i + 8], 11, -2022574463);
    c = md5hh(c, d, a, b, words[i + 11], 16, 1839030562);
    b = md5hh(b, c, d, a, words[i + 14], 23, -35309556);
    a = md5hh(a, b, c, d, words[i + 1], 4, -1530992060);
    d = md5hh(d, a, b, c, words[i + 4], 11, 1272893353);
    c = md5hh(c, d, a, b, words[i + 7], 16, -155497632);
    b = md5hh(b, c, d, a, words[i + 10], 23, -1094730640);
    a = md5hh(a, b, c, d, words[i + 13], 4, 681279174);
    d = md5hh(d, a, b, c, words[i + 0], 11, -358537222);
    c = md5hh(c, d, a, b, words[i + 3], 16, -722521979);
    b = md5hh(b, c, d, a, words[i + 6], 23, 76029189);
    a = md5hh(a, b, c, d, words[i + 9], 4, -640364487);
    d = md5hh(d, a, b, c, words[i + 12], 11, -421815835);
    c = md5hh(c, d, a, b, words[i + 15], 16, 530742520);
    b = md5hh(b, c, d, a, words[i + 2], 23, -995338651);

    a = md5ii(a, b, c, d, words[i + 0], 6, -198630844);
    d = md5ii(d, a, b, c, words[i + 7], 10, 1126891415);
    c = md5ii(c, d, a, b, words[i + 14], 15, -1416354905);
    b = md5ii(b, c, d, a, words[i + 5], 21, -57434055);
    a = md5ii(a, b, c, d, words[i + 12], 6, 1700485571);
    d = md5ii(d, a, b, c, words[i + 3], 10, -1894986606);
    c = md5ii(c, d, a, b, words[i + 10], 15, -1051523);
    b = md5ii(b, c, d, a, words[i + 1], 21, -2054922799);
    a = md5ii(a, b, c, d, words[i + 8], 6, 1873313359);
    d = md5ii(d, a, b, c, words[i + 15], 10, -30611744);
    c = md5ii(c, d, a, b, words[i + 6], 15, -1560198380);
    b = md5ii(b, c, d, a, words[i + 13], 21, 1309151649);
    a = md5ii(a, b, c, d, words[i + 4], 6, -145523070);
    d = md5ii(d, a, b, c, words[i + 11], 10, -1120210379);
    c = md5ii(c, d, a, b, words[i + 2], 15, 718787259);
    b = md5ii(b, c, d, a, words[i + 9], 21, -343485551);

    a = safeAdd(a, olda);
    b = safeAdd(b, oldb);
    c = safeAdd(c, oldc);
    d = safeAdd(d, oldd);
  }

  const hexTab = '0123456789abcdef';
  let out = '';
  for (const num of [a, b, c, d]) {
    for (let j = 0; j < 4; j++) {
      const byte = (num >> (j * 8)) & 0xff;
      out += hexTab[(byte >> 4) & 0xf] + hexTab[byte & 0xf];
    }
  }
  return out;
}

function randomSalt(len = 12): string {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  const buf = new Uint8Array(len);
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(buf);
  } else {
    for (let i = 0; i < len; i++) buf[i] = Math.floor(Math.random() * 256);
  }
  let s = '';
  for (let i = 0; i < len; i++) s += chars[buf[i] % chars.length];
  return s;
}

export function getCandidateNavidromeUrls(
  server: NavidromeServerConfig,
  settings?: Partial<AppSettings> | null
): string[] {
  const profile = buildNavidromeServiceProfile(server, settings ?? {});
  const sorted = sortServiceEndpoints(profile, { includeDisabled: false, includeQuarantined: false })
    .map((ep) => ep.url)
    .filter((u) => Boolean(u) && /^https?:\/\//i.test(u) && !connectionManager.isEndpointQuarantined(profile.serviceId, u));
  if (sorted.length > 0) return [...new Set(sorted)];
  const urls: string[] = [];
  for (const raw of [server.localUrl, server.remoteUrl]) {
    const clean = (raw || '').trim().replace(/\/+$/, '');
    if (clean && /^https?:\/\//i.test(clean) && !urls.includes(clean) && !connectionManager.isEndpointQuarantined(profile.serviceId, clean)) {
      urls.push(clean);
    }
  }
  return urls;
}

export function getServersForActiveProfile(
  servers: NavidromeServerConfig[],
  activeProfileId?: string
): NavidromeServerConfig[] {
  if (!activeProfileId || activeProfileId === 'all') return servers;
  return servers.filter((s) => !s.profileId || s.profileId === 'all' || s.profileId === activeProfileId);
}

export function getStreamQualityParams(quality: MusicStreamQuality): { maxBitRate?: number; format?: string; label: string } {
  switch (quality) {
    case 'high_320':
      return { maxBitRate: 320, format: 'mp3', label: 'High (320 kbps MP3)' };
    case 'balanced_192':
      return { maxBitRate: 192, format: 'mp3', label: 'Balanced (192 kbps MP3)' };
    case 'saver_128':
      return { maxBitRate: 128, format: 'mp3', label: 'Data Saver (128 kbps MP3)' };
    case 'opus_96':
      return { maxBitRate: 96, format: 'opus', label: 'Bandwidth Saver (96 kbps Opus)' };
    case 'original':
    default:
      return { format: 'raw', label: 'Original Source Stream (no server transcode)' };
  }
}

function buildDirectSubsonicUrl(
  baseUrl: string,
  username: string,
  password: string,
  authMode: 'token' | 'legacy',
  endpoint: string,
  params: Record<string, string | number | boolean | Array<string | number> | undefined> = {}
): string {
  const cleanEp = endpoint.replace(/\.view$/i, '').replace(/^\/+/, '');
  const qs = new URLSearchParams();
  qs.set('u', username.trim());
  if (authMode === 'legacy') {
    qs.set('p', password);
  } else {
    const salt = randomSalt(12);
    qs.set('t', md5Hex(`${password}${salt}`));
    qs.set('s', salt);
  }
  qs.set('v', '1.16.1');
  qs.set('c', 'Planaday');
  qs.set('f', 'json');
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null) continue;
    if (Array.isArray(v)) {
      for (const item of v) qs.append(k, String(item));
    } else {
      qs.set(k, String(v));
    }
  }
  return `${baseUrl.replace(/\/+$/, '')}/rest/${cleanEp}.view?${qs.toString()}`;
}

// Remember the last healthy URL per serverId so failover doesn't stall subsequent requests. An entry is valid only
// in the network epoch it was recorded in, so a route from another network is never preferred.
const healthyUrlEntries = new Map<string, { url: string; epoch: number }>();
const healthyUrlCache = {
  get(serverId: string): string | undefined {
    const entry = healthyUrlEntries.get(serverId);
    return entry && entry.epoch === connectionManager.getNetworkEpoch() ? entry.url : undefined;
  },
  set(serverId: string, url: string): void {
    healthyUrlEntries.set(serverId, { url, epoch: connectionManager.getNetworkEpoch() });
  },
  delete(serverId: string): void {
    healthyUrlEntries.delete(serverId);
  },
  clear(): void {
    healthyUrlEntries.clear();
  },
};

/**
 * Subsonic writes whose effect accumulates. Repeating one after a lost response would add songs twice, create a second
 * playlist or count a play twice, so these go to one selected endpoint only. Star, rating and delete are idempotent.
 */
const NON_REPEATABLE_SUBSONIC_ENDPOINTS = new Set(['createPlaylist', 'updatePlaylist', 'scrobble']);
interface CachedCoverUrlEntry {
  url: string;
  expiresAtMs: number;
  baseUrl: string;
  viaProxy: boolean;
}
const COVER_URL_CACHE_MAX = 400;
const PROXY_COVER_URL_TTL_MS = 10 * 60 * 1000; // Strictly shorter than 30-min server ticket TTL
const DIRECT_COVER_URL_TTL_MS = 30 * 60 * 1000;
const coverUrlCache = new Map<string, CachedCoverUrlEntry>();

export function invalidateNavidromeUrlCaches(serverId?: string): void {
  if (!serverId) {
    coverUrlCache.clear();
    healthyUrlCache.clear();
    return;
  }
  healthyUrlCache.delete(serverId);
  const prefix = `${serverId}:`;
  for (const key of coverUrlCache.keys()) {
    if (key.startsWith(prefix)) coverUrlCache.delete(key);
  }
}

function putCoverUrlCache(key: string, entry: CachedCoverUrlEntry): void {
  if (coverUrlCache.has(key)) coverUrlCache.delete(key);
  coverUrlCache.set(key, entry);
  while (coverUrlCache.size > COVER_URL_CACHE_MAX) {
    const oldest = coverUrlCache.keys().next().value;
    if (!oldest) break;
    coverUrlCache.delete(oldest);
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function mapRawTrack(serverId: string, raw: Record<string, any>): NavidromeTrack {
  const rg = raw.replayGain || {};
  return {
    id: String(raw.id || ''),
    serverId,
    title: String(raw.title || 'Untitled Track'),
    album: String(raw.album || 'Unknown Album'),
    albumId: raw.albumId ? String(raw.albumId) : undefined,
    artist: String(raw.artist || raw.displayArtist || 'Unknown Artist'),
    artistId: raw.artistId ? String(raw.artistId) : undefined,
    artistCredits: readProviderArtistCredits(raw),
    artistCreditDisplay: typeof raw.displayArtist === 'string' ? raw.displayArtist.slice(0, 500) : undefined,
    albumArtist: raw.displayAlbumArtist || raw.albumArtist ? String(raw.displayAlbumArtist || raw.albumArtist) : undefined,
    track: typeof raw.track === 'number' ? raw.track : undefined,
    discNumber: typeof raw.discNumber === 'number' ? raw.discNumber : undefined,
    year: typeof raw.year === 'number' ? raw.year : undefined,
    genre: raw.genre ? String(raw.genre) : undefined,
    durationSec: typeof raw.duration === 'number' ? raw.duration : 0,
    bitRate: typeof raw.bitRate === 'number' ? raw.bitRate : undefined,
    samplingRate: typeof raw.samplingRate === 'number' ? raw.samplingRate : undefined,
    bitDepth: typeof raw.bitDepth === 'number' ? raw.bitDepth : undefined,
    channelCount: typeof raw.channelCount === 'number' ? raw.channelCount : undefined,
    sizeBytes: typeof raw.size === 'number' ? raw.size : undefined,
    suffix: raw.suffix ? String(raw.suffix) : undefined,
    contentType: raw.contentType ? String(raw.contentType) : undefined,
    coverArt: raw.coverArt ? String(raw.coverArt) : undefined,
    starred: Boolean(raw.starred),
    userRating: typeof raw.userRating === 'number' ? raw.userRating : 0,
    playCount: typeof raw.playCount === 'number' ? raw.playCount : 0,
    played: raw.played ? String(raw.played) : undefined,
    created: raw.created ? String(raw.created) : undefined,
    sourceRevision: typeof raw.fileModified === 'string' ? raw.fileModified
      : typeof raw.updatedAt === 'string' ? raw.updatedAt : undefined,
    replayGainTrackDb: typeof rg.trackGain === 'number' ? rg.trackGain : null,
    replayGainAlbumDb: typeof rg.albumGain === 'number' ? rg.albumGain : null,
    replayGainTrackPeak: typeof rg.trackPeak === 'number' ? rg.trackPeak : null,
    replayGainAlbumPeak: typeof rg.albumPeak === 'number' ? rg.albumPeak : null,
    path: raw.path ? String(raw.path) : undefined,
    musicBrainzId: raw.musicBrainzId ? String(raw.musicBrainzId) : undefined,
    isrc: Array.isArray(raw.isrc) ? String(raw.isrc[0] || '') || undefined : raw.isrc ? String(raw.isrc) : undefined,
    acoustId: raw.acoustId ? String(raw.acoustId) : undefined,
    fileHash: raw.hash ? String(raw.hash) : raw.md5 ? String(raw.md5) : undefined,
    comment: raw.comment ? String(raw.comment) : undefined,
    moods: Array.isArray(raw.moods) ? raw.moods.map(String) : undefined,
    bpm: typeof raw.bpm === 'number' ? raw.bpm : undefined,
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function mapRawAlbum(serverId: string, raw: Record<string, any>): NavidromeAlbum {
  return {
    id: String(raw.id || ''),
    serverId,
    name: String(raw.name || raw.title || 'Unknown Album'),
    artist: String(raw.artist || raw.displayArtist || 'Unknown Artist'),
    artistId: raw.artistId ? String(raw.artistId) : undefined,
    coverArt: raw.coverArt ? String(raw.coverArt) : undefined,
    songCount: typeof raw.songCount === 'number' ? raw.songCount : 0,
    durationSec: typeof raw.duration === 'number' ? raw.duration : 0,
    year: typeof raw.year === 'number' ? raw.year : undefined,
    genre: raw.genre ? String(raw.genre) : undefined,
    starred: Boolean(raw.starred),
    userRating: typeof raw.userRating === 'number' ? raw.userRating : 0,
    playCount: typeof raw.playCount === 'number' ? raw.playCount : 0,
    created: raw.created ? String(raw.created) : undefined,
    songs: Array.isArray(raw.song) ? raw.song.map((s) => mapRawTrack(serverId, s)) : undefined,
  };
}

function isLoopbackUrl(input: string): boolean {
  try {
    const h = new URL(input).hostname.toLowerCase();
    return h === '127.0.0.1' || h === 'localhost' || h === '[::1]';
  } catch {
    return false;
  }
}

async function navFetchWithSignalFallback(
  fetchImpl: typeof fetch,
  input: string,
  init: RequestInit,
  ctrl: AbortController
): Promise<Response> {
  try {
    return await fetchImpl(input, { ...init, redirect: 'error', signal: ctrl.signal });
  } catch (err) {
    if (!ctrl.signal.aborted && err instanceof TypeError && /AbortSignal|signal/i.test(err.message) && isLoopbackUrl(input)) {
      return await new Promise<Response>((resolve, reject) => {
        const onAbort = () => reject(new Error('Request timed out'));
        ctrl.signal.addEventListener('abort', onAbort, { once: true });
        fetchImpl(input, { ...init, redirect: 'error' }).then(
          (res) => { ctrl.signal.removeEventListener('abort', onAbort); resolve(res); },
          (e) => { ctrl.signal.removeEventListener('abort', onAbort); reject(e); }
        );
      });
    }
    throw err;
  }
}

export async function navidromeCall<T = Record<string, unknown>>(
  server: NavidromeServerConfig,
  endpoint: string,
  params: Record<string, string | number | boolean | Array<string | number> | undefined> = {},
  opts: {
    settings?: Pick<AppSettings, 'operatingMode' | 'syncServerUrl' | 'syncFallbackUrl' | 'syncFallbackEndpoints' | 'syncAuthToken' | 'signedInServerId' | 'lastSyncServerId' | 'connectionManagerConfig'> | null;
    passwordOverride?: string;
    signal?: AbortSignal;
    fetchImpl?: typeof fetch;
  } = {}
): Promise<{ ok: boolean; data?: T; activeUrl?: string; viaProxy?: boolean; error?: string; outcomeUnknown?: boolean }> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const password = (opts.passwordOverride ?? (await loadNavidromePassword(server.id))).trim();
  const profile = buildNavidromeServiceProfile(server, opts.settings ?? {});
  connectionManager.syncFetchContext(profile.serviceId, profile, fetchImpl);
  const candidates = getCandidateNavidromeUrls(server, opts.settings);
  if (!candidates.length) {
    return { ok: false, error: 'Enter a Local or Remote Navidrome URL first.' };
  }
  if (!server.username?.trim() || !password) {
    return { ok: false, error: 'Missing Navidrome username or password (stored encrypted on-device).' };
  }

  // Consult the connection manager: the cached route for this network first; a higher-priority address re-tried
  // while a fallback works gets the short probe timeout, so a missing LAN does not stall every request.
  const route = connectionManager.orderCandidates(profile, candidates, { fetchIdentity: fetchImpl });
  let ordered = route.ordered;
  if (!route.cachedUrl) {
    const remembered = healthyUrlCache.get(server.id);
    if (remembered && ordered.includes(remembered)) ordered = [remembered, ...ordered.filter((u) => u !== remembered)];
  }
  if (!ordered.length) {
    return { ok: false, error: 'Every Navidrome address is quarantined. Review the addresses in Settings.' };
  }

  const singleAttempt = NON_REPEATABLE_SUBSONIC_ENDPOINTS.has(endpoint);
  if (singleAttempt) {
    // Choose the endpoint with a harmless ping unless a healthy route for this network is already known.
    let target = route.cachedUrl && route.failbackProbeUrls.size === 0 ? route.cachedUrl : null;
    if (!target) {
      const ping = await navidromeCall(server, 'ping', {}, opts);
      if (!ping.ok || !ping.activeUrl) return { ok: false, error: ping.error || 'Navidrome is unreachable. Nothing was sent.' };
      target = ping.activeUrl;
    }
    ordered = [target];
  }

  const proxy = server.useServerProxy ? await resolvePlanadayProxyConnection(opts.settings, fetchImpl) : null;
  const fullTimeoutMs = Math.max(2000, Math.min(30000, server.timeoutMs ?? profile.timeoutMs ?? 10000));
  const probeTimeoutMs = Math.max(400, profile.probeTimeoutMs ?? DEFAULT_CONNECTION_TIMEOUTS.probeTimeoutMs);
  let lastError = 'Could not reach Navidrome server.';
  const unknownOutcome = (url: string, viaProxy: boolean) => ({
    ok: false as const,
    activeUrl: url,
    viaProxy,
    outcomeUnknown: true,
    error: 'Navidrome did not confirm the change. It may have been applied, so it was not sent again.',
  });

  for (const url of ordered) {
    const attemptStart = Date.now();
    const timeoutMs = route.failbackProbeUrls.has(url) ? probeTimeoutMs : fullTimeoutMs;
    if (proxy) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), timeoutMs);
      const onOuterAbort = () => ctrl.abort();
      opts.signal?.addEventListener('abort', onOuterAbort, { once: true });
      try {
        const res = await navFetchWithSignalFallback(fetchImpl, `${proxy.base}/api/navidrome/rest`, {
          method: 'POST',
          headers: proxy.headers,
          body: JSON.stringify({
            baseUrl: url,
            username: server.username,
            password,
            authMode: server.authMode || 'token',
            endpoint,
            params,
            timeoutMs,
          }),
        }, ctrl);
        const json = (await res.json().catch(() => ({}))) as { ok?: boolean; data?: T & { type?: string; serverVersion?: string }; error?: string };
        if (res.ok && json.ok && json.data) {
          const identity = json.data.type ? `${json.data.type}${json.data.serverVersion ? ` ${json.data.serverVersion}` : ''}` : undefined;
          if (server.expectedServerType && json.data.type && json.data.type.toLowerCase() !== server.expectedServerType.toLowerCase()) {
            connectionManager.quarantineRuntimeEndpoint(profile.serviceId, url, `Unexpected music server type "${json.data.type}"`, 'navidrome');
            lastError = 'Navidrome endpoint identity verification failed.';
            continue;
          }
          healthyUrlCache.set(server.id, url);
          connectionManager.recordRequestSuccess(profile, url, { latencyMs: Date.now() - attemptStart, authVerified: true, identity });
          return { ok: true, data: json.data, activeUrl: url, viaProxy: true };
        }
        lastError = json.error || `Proxy HTTP ${res.status}`;
        if (res.status === 401 || res.status === 403) {
          connectionManager.recordRequestFailure(profile, url, { reason: lastError, authRequired: true });
          break; // Wrong credentials — don't hammer fallback URL
        }
        connectionManager.recordRequestFailure(profile, url, { reason: lastError, serverUnavailable: res.status >= 500 });
        if (singleAttempt) return { ok: false, activeUrl: url, viaProxy: true, error: lastError };
      } catch (err) {
        lastError = err instanceof Error ? err.message : lastError;
        connectionManager.recordRequestFailure(profile, url, { reason: lastError });
        // Never fall through from the proxy to a direct request for a write whose response was lost.
        if (singleAttempt) return unknownOutcome(url, true);
      } finally {
        clearTimeout(timer);
        opts.signal?.removeEventListener('abort', onOuterAbort);
      }
    }

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    const onOuterAbort = () => ctrl.abort();
    opts.signal?.addEventListener('abort', onOuterAbort, { once: true });
    try {
      const directUrl = buildDirectSubsonicUrl(url, server.username, password, server.authMode || 'token', endpoint, params);
      const res = await navFetchWithSignalFallback(fetchImpl, directUrl, { method: 'GET' }, ctrl);
      if (!res.ok) {
        lastError = `Navidrome HTTP ${res.status}`;
        connectionManager.recordRequestFailure(profile, url, {
          reason: lastError,
          authRequired: res.status === 401 || res.status === 403,
          serverUnavailable: res.status >= 500,
        });
        if (res.status === 401 || res.status === 403) break;
        continue;
      }
      const ct = (res.headers?.get?.('content-type') || '').toLowerCase();
      if (ct && ct.includes('text/html')) {
        connectionManager.quarantineRuntimeEndpoint(
          profile.serviceId,
          url,
          'Endpoint returned HTML instead of a Subsonic/Navidrome JSON API response.',
          'navidrome'
        );
        lastError = 'Endpoint returned HTML instead of Navidrome API.';
        continue;
      }
      const json = (await res.json()) as {
        'subsonic-response'?: { status?: string; type?: string; serverVersion?: string; error?: { message?: string; code?: number } } & T;
      };
      const sub = json?.['subsonic-response'];
      if (!sub) {
        connectionManager.quarantineRuntimeEndpoint(
          profile.serviceId,
          url,
          'Endpoint did not return a valid Subsonic/Navidrome envelope.',
          'navidrome'
        );
        lastError = 'Invalid response from Navidrome endpoint.';
        continue;
      }
      if (sub.status === 'ok') {
        if (server.expectedServerType && sub.type && sub.type.toLowerCase() !== server.expectedServerType.toLowerCase()) {
          connectionManager.quarantineRuntimeEndpoint(
            profile.serviceId,
            url,
            `Unexpected music server type "${sub.type}".`,
            'navidrome'
          );
          lastError = 'Navidrome endpoint identity verification failed.';
          continue;
        }
        const identity = sub.type ? `${sub.type}${sub.serverVersion ? ` ${sub.serverVersion}` : ''}` : undefined;
        healthyUrlCache.set(server.id, url);
        connectionManager.recordRequestSuccess(profile, url, { latencyMs: Date.now() - attemptStart, authVerified: true, identity });
        return { ok: true, data: sub as T, activeUrl: url, viaProxy: false };
      }
      lastError = sub?.error?.message || 'Navidrome returned an API error.';
      if (sub?.error?.code === 40) {
        connectionManager.recordRequestFailure(profile, url, { reason: lastError, authRequired: true });
        break;
      }
      connectionManager.recordRequestFailure(profile, url, { reason: lastError });
    } catch (err) {
      lastError = err instanceof Error ? err.message : lastError;
      connectionManager.recordRequestFailure(profile, url, { reason: lastError });
      if (singleAttempt) return unknownOutcome(url, false);
    } finally {
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onOuterAbort);
    }
  }

  return { ok: false, error: lastError };
}

export async function testNavidromeConnection(
  server: NavidromeServerConfig,
  opts: {
    settings?: Pick<AppSettings, 'operatingMode' | 'syncServerUrl' | 'syncFallbackUrl' | 'syncAuthToken'> | null;
    passwordOverride?: string;
    fetchImpl?: typeof fetch;
  } = {}
): Promise<{ ok: boolean; capabilities?: NavidromeCapabilities; error?: string }> {
  const ping = await navidromeCall<{
    serverVersion?: string;
    type?: string;
    openSubsonic?: boolean;
    version?: string;
  }>(server, 'ping', {}, opts);

  if (!ping.ok || !ping.data) {
    return { ok: false, error: ping.error || 'Connection failed' };
  }

  let extensions: string[] = [];
  if (ping.data.openSubsonic) {
    const extRes = await navidromeCall<{ openSubsonicExtensions?: Array<{ name: string; versions?: number[] }> }>(
      server,
      'getOpenSubsonicExtensions',
      {},
      opts
    ).catch(() => ({ ok: false, data: undefined }));
    if (extRes.ok && Array.isArray(extRes.data?.openSubsonicExtensions)) {
      extensions = extRes.data!.openSubsonicExtensions.map((e) => e.name);
    }
  }

  return {
    ok: true,
    capabilities: {
      serverVersion: String(ping.data.serverVersion || ping.data.version || '1.16.1'),
      type: String(ping.data.type || 'Navidrome / Subsonic'),
      openSubsonic: Boolean(ping.data.openSubsonic),
      extensions,
      activeUrl: ping.activeUrl || server.localUrl || server.remoteUrl,
      viaProxy: Boolean(ping.viaProxy),
    },
  };
}

export async function resolveNavidromeMediaUrl(
  server: NavidromeServerConfig,
  endpoint: 'stream' | 'download' | 'getCoverArt',
  params: Record<string, string | number | boolean | undefined>,
  opts: {
    settings?: Pick<AppSettings, 'operatingMode' | 'syncServerUrl' | 'syncFallbackUrl' | 'syncFallbackEndpoints' | 'syncAuthToken' | 'signedInServerId' | 'lastSyncServerId' | 'connectionManagerConfig'> | null;
    fetchImpl?: typeof fetch;
    bypassCache?: boolean;
    signal?: AbortSignal;
  } = {}
): Promise<string> {
  if (opts.signal?.aborted) return '';
  const candidates = getCandidateNavidromeUrls(server, opts.settings);
  const cmActive = connectionManager.getActiveEndpointUrl(makeServiceId('navidrome', server.id));
  const preferred = (cmActive && candidates.includes(cmActive) ? cmActive : healthyUrlCache.get(server.id));
  const url = preferred && candidates.includes(preferred) ? preferred : candidates[0];
  const cacheKey = endpoint === 'getCoverArt' ? `${server.id}:${String(params.id || '')}:${String(params.size || '')}` : '';
  if (cacheKey && !opts.bypassCache) {
    const cached = coverUrlCache.get(cacheKey);
    if (cached && cached.expiresAtMs > Date.now() && (!url || cached.baseUrl === url)) {
      return cached.url;
    }
    if (cached) coverUrlCache.delete(cacheKey);
  }

  const password = (await loadNavidromePassword(server.id)).trim();
  if (!url || !password || opts.signal?.aborted) return '';

  const fetchImpl = opts.fetchImpl ?? fetch;
  const proxy = server.useServerProxy ? await resolvePlanadayProxyConnection(opts.settings, fetchImpl) : null;
  if (opts.signal?.aborted) return '';
  if (proxy) {
    const request = new AbortController();
    const cancel = () => request.abort();
    const timeout = setTimeout(cancel, 8000);
    opts.signal?.addEventListener('abort', cancel, { once: true });
    try {
      const res = await navFetchWithSignalFallback(fetchImpl, `${proxy.base}/api/navidrome/ticket`, {
        method: 'POST',
        headers: proxy.headers,
        redirect: 'error',
        body: JSON.stringify({
          baseUrl: url,
          username: server.username,
          password,
          authMode: server.authMode || 'token',
          endpoint,
          params,
        }),
      }, request);
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; urlPath?: string };
      if (res.ok && json.ok && typeof json.urlPath === 'string' && /^\/api\/navidrome\/media\/[\w-]+$/.test(json.urlPath)) {
        const ticketUrl = `${proxy.base}${json.urlPath}`;
        if (cacheKey) {
          putCoverUrlCache(cacheKey, {
            url: ticketUrl,
            expiresAtMs: Date.now() + PROXY_COVER_URL_TTL_MS,
            baseUrl: url,
            viaProxy: true,
          });
        }
        return ticketUrl;
      }
    } catch {
      // fall through to direct Subsonic URL when server proxy is offline
    } finally {
      clearTimeout(timeout);
      opts.signal?.removeEventListener('abort', cancel);
    }
  }

  if (opts.signal?.aborted) return '';
  const direct = buildDirectSubsonicUrl(url, server.username, password, server.authMode || 'token', endpoint, params);
  if (cacheKey) {
    putCoverUrlCache(cacheKey, {
      url: direct,
      expiresAtMs: Date.now() + DIRECT_COVER_URL_TTL_MS,
      baseUrl: url,
      viaProxy: false,
    });
  }
  return direct;
}

export type NavidromeCoverFetchOutcome =
  | {
      ok: true;
      bytes: Uint8Array;
      contentType: string;
      activeUrl: string;
      viaProxy: boolean;
    }
  | {
      ok: false;
      reason: 'unavailable_from_source' | 'auth_error' | 'network_error' | 'invalid_response' | 'untrusted_redirect' | 'unconfigured';
      status?: number;
      error: string;
    };

/**
 * Fetches verified cover artwork bytes from Navidrome via the trusted proxy or direct endpoints,
 * failing over across configured LAN / Tailscale / MagicDNS / remote URLs with `redirect: 'error'`
 * so credentials are NEVER forwarded to an untrusted redirect or arbitrary image host.
 */
export async function fetchNavidromeCoverArtBytes(
  server: NavidromeServerConfig,
  coverId: string,
  size = 512,
  opts: {
    settings?: Pick<AppSettings, 'operatingMode' | 'syncServerUrl' | 'syncFallbackUrl' | 'syncAuthToken'> | null;
    fetchImpl?: typeof fetch;
    signal?: AbortSignal;
    maxBytes?: number;
  } = {}
): Promise<NavidromeCoverFetchOutcome> {
  const cleanCoverId = (coverId || '').trim();
  if (!cleanCoverId) {
    return { ok: false, reason: 'unavailable_from_source', error: 'No provider cover identifier.' };
  }
  const password = (await loadNavidromePassword(server.id)).trim();
  const candidates = getCandidateNavidromeUrls(server, opts.settings);
  if (!candidates.length || !server.username?.trim() || !password) {
    return { ok: false, reason: 'unconfigured', error: 'Navidrome server credentials or endpoint unavailable.' };
  }

  const cmActive = connectionManager.getActiveEndpointUrl(makeServiceId('navidrome', server.id));
  const preferred = (cmActive && candidates.includes(cmActive) ? cmActive : healthyUrlCache.get(server.id));
  const ordered = preferred && candidates.includes(preferred)
    ? [preferred, ...candidates.filter((u) => u !== preferred)]
    : candidates;
  const fetchImpl = opts.fetchImpl ?? fetch;
  const timeoutMs = Math.max(3000, Math.min(20000, server.timeoutMs ?? 10000));
  const maxBytes = opts.maxBytes ?? 10 * 1024 * 1024;
  const proxy = server.useServerProxy ? await resolvePlanadayProxyConnection(opts.settings, fetchImpl) : null;

  let lastFailure: NavidromeCoverFetchOutcome = {
    ok: false,
    reason: 'network_error',
    error: 'Could not reach Navidrome server for artwork.',
  };

  const readBoundedImageResponse = async (
    res: Response,
    activeUrl: string,
    viaProxy: boolean
  ): Promise<NavidromeCoverFetchOutcome | null> => {
    if (res.status >= 300 && res.status < 400) {
      return {
        ok: false,
        reason: 'untrusted_redirect',
        status: res.status,
        error: 'Blocked redirect on authenticated artwork request.',
      };
    }
    if (res.status === 401 || res.status === 403) {
      return {
        ok: false,
        reason: 'auth_error',
        status: res.status,
        error: 'Navidrome artwork request failed authentication.',
      };
    }
    if (res.status === 404 || res.status === 410) {
      return {
        ok: false,
        reason: 'unavailable_from_source',
        status: res.status,
        error: 'Artwork is not available from the music server.',
      };
    }
    if (!res.ok) {
      lastFailure = {
        ok: false,
        reason: 'network_error',
        status: res.status,
        error: `Artwork server responded with HTTP ${res.status}.`,
      };
      return null;
    }

    const ct = (res.headers?.get?.('content-type') || '').split(';')[0].trim().toLowerCase();
    // Subsonic returns HTTP 200 with application/json or text/xml when cover art is missing (code 70) or auth failed (code 40)
    if (ct.includes('json') || ct.includes('xml') || ct.includes('html') || ct.startsWith('text/')) {
      const txt = await res.text().catch(() => '');
      if (/code"?\s*[:=]\s*"?40\b|wrong username|auth/i.test(txt)) {
        return {
          ok: false,
          reason: 'auth_error',
          status: 401,
          error: 'Navidrome rejected artwork authentication.',
        };
      }
      if (/code"?\s*[:=]\s*"?70\b|not found|cover art/i.test(txt)) {
        return {
          ok: false,
          reason: 'unavailable_from_source',
          status: 404,
          error: 'No cover art exists for this item on Navidrome.',
        };
      }
      return {
        ok: false,
        reason: 'invalid_response',
        status: res.status,
        error: 'Server returned non-image content instead of album artwork.',
      };
    }

    const declaredLen = Number(res.headers?.get?.('content-length') || 0);
    if (declaredLen > maxBytes) {
      return {
        ok: false,
        reason: 'invalid_response',
        error: 'Provider artwork exceeds safe size limit.',
      };
    }
    const ab = await res.arrayBuffer();
    if (ab.byteLength === 0) {
      return {
        ok: false,
        reason: 'unavailable_from_source',
        error: 'Server returned empty artwork.',
      };
    }
    if (ab.byteLength > maxBytes) {
      return {
        ok: false,
        reason: 'invalid_response',
        error: 'Provider artwork exceeds safe size limit.',
      };
    }
    healthyUrlCache.set(server.id, activeUrl);
    return {
      ok: true,
      bytes: new Uint8Array(ab),
      contentType: ct || 'application/octet-stream',
      activeUrl,
      viaProxy,
    };
  };

  for (const baseUrl of ordered) {
    if (opts.signal?.aborted) {
      return { ok: false, reason: 'network_error', error: 'Artwork request cancelled.' };
    }

    if (proxy) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), timeoutMs);
      const onOuterAbort = () => ctrl.abort();
      opts.signal?.addEventListener('abort', onOuterAbort, { once: true });
      try {
        const ticketRes = await navFetchWithSignalFallback(fetchImpl, `${proxy.base}/api/navidrome/ticket`, {
          method: 'POST',
          headers: proxy.headers,
          body: JSON.stringify({
            baseUrl,
            username: server.username,
            password,
            authMode: server.authMode || 'token',
            endpoint: 'getCoverArt',
            params: { id: cleanCoverId, size },
          }),
        }, ctrl);
        if (ticketRes.status === 401 || ticketRes.status === 403) {
          return { ok: false, reason: 'auth_error', status: ticketRes.status, error: 'Planaday proxy authentication expired.' };
        }
        const ticketJson = (await ticketRes.json().catch(() => ({}))) as { ok?: boolean; urlPath?: string };
        if (ticketRes.ok && ticketJson.ok && ticketJson.urlPath) {
          const mediaRes = await navFetchWithSignalFallback(fetchImpl, `${proxy.base}${ticketJson.urlPath}`, {
            method: 'GET',
          }, ctrl);
          const outcome = await readBoundedImageResponse(mediaRes, baseUrl, true);
          if (outcome) {
            if (outcome.ok || outcome.reason === 'unavailable_from_source' || outcome.reason === 'auth_error' || outcome.reason === 'untrusted_redirect') {
              return outcome;
            }
            lastFailure = outcome;
          }
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        if (/redirect/i.test(msg)) {
          return { ok: false, reason: 'untrusted_redirect', error: 'Blocked redirect on artwork request.' };
        }
        lastFailure = { ok: false, reason: 'network_error', error: 'Artwork proxy fetch failed.' };
      } finally {
        clearTimeout(timer);
        opts.signal?.removeEventListener('abort', onOuterAbort);
      }
    }

    // Direct trusted Navidrome endpoint (never follows untrusted redirects!)
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    const onOuterAbort = () => ctrl.abort();
    opts.signal?.addEventListener('abort', onOuterAbort, { once: true });
    try {
      const directUrl = buildDirectSubsonicUrl(
        baseUrl,
        server.username,
        password,
        server.authMode || 'token',
        'getCoverArt',
        { id: cleanCoverId, size }
      );
      const res = await navFetchWithSignalFallback(fetchImpl, directUrl, {
        method: 'GET',
      }, ctrl);
      const outcome = await readBoundedImageResponse(res, baseUrl, false);
      if (outcome) {
        if (outcome.ok || outcome.reason === 'unavailable_from_source' || outcome.reason === 'auth_error' || outcome.reason === 'untrusted_redirect') {
          return outcome;
        }
        lastFailure = outcome;
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (/redirect/i.test(msg)) {
        return { ok: false, reason: 'untrusted_redirect', error: 'Blocked redirect on authenticated artwork request.' };
      }
      lastFailure = { ok: false, reason: 'network_error', error: 'Direct Navidrome artwork request failed.' };
    } finally {
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onOuterAbort);
    }
  }

  return lastFailure;
}

// --- Comprehensive Library API Helpers ---

export type AlbumListCategory =
  | 'recent'
  | 'newest'
  | 'frequent'
  | 'random'
  | 'starred'
  | 'highest'
  | 'alphabeticalByName'
  | 'alphabeticalByArtist'
  | 'byYear'
  | 'byGenre';

export async function fetchAlbumList(
  server: NavidromeServerConfig,
  type: AlbumListCategory,
  opts: {
    size?: number;
    requireSuccess?: boolean;
    offset?: number;
    fromYear?: number;
    toYear?: number;
    genre?: string;
    musicFolderId?: string;
    settings?: Pick<AppSettings, 'operatingMode' | 'syncServerUrl' | 'syncFallbackUrl' | 'syncAuthToken'> | null;
    signal?: AbortSignal;
    fetchImpl?: typeof fetch;
  } = {}
): Promise<NavidromeAlbum[]> {
  const res = await navidromeCall<{ albumList2?: { album?: Array<Record<string, unknown>> } }>(
    server,
    'getAlbumList2',
    {
      type,
      size: opts.size ?? 40,
      offset: opts.offset ?? 0,
      fromYear: opts.fromYear,
      toYear: opts.toYear,
      genre: opts.genre,
      musicFolderId: opts.musicFolderId,
    },
    opts
  );
  if (opts.requireSuccess && !res.ok) throw new Error(res.error || 'Could not load Navidrome albums.');
  const raw = res.data?.albumList2?.album ?? [];
  return raw.map((a) => mapRawAlbum(server.id, a));
}

export async function fetchAlbumDetail(
  server: NavidromeServerConfig,
  albumId: string,
  opts: { settings?: Pick<AppSettings, 'operatingMode' | 'syncServerUrl' | 'syncFallbackUrl' | 'syncAuthToken'> | null; signal?: AbortSignal; fetchImpl?: typeof fetch } = {}
): Promise<NavidromeAlbum | null> {
  const res = await navidromeCall<{ album?: Record<string, unknown> }>(server, 'getAlbum', { id: albumId }, opts);
  return res.data?.album ? mapRawAlbum(server.id, res.data.album) : null;
}

export async function fetchArtists(
  server: NavidromeServerConfig,
  opts: { settings?: Pick<AppSettings, 'operatingMode' | 'syncServerUrl' | 'syncFallbackUrl' | 'syncAuthToken'> | null; signal?: AbortSignal; fetchImpl?: typeof fetch } = {}
): Promise<NavidromeArtist[]> {
  const res = await navidromeCall<{ artists?: { index?: Array<{ artist?: Array<Record<string, unknown>> }> } }>(
    server,
    'getArtists',
    {},
    opts
  );
  const out: NavidromeArtist[] = [];
  for (const idx of res.data?.artists?.index ?? []) {
    for (const a of idx.artist ?? []) {
      out.push({
        id: String(a.id || ''),
        serverId: server.id,
        name: String(a.name || 'Unknown Artist'),
        albumCount: typeof a.albumCount === 'number' ? a.albumCount : 0,
        coverArt: a.coverArt ? String(a.coverArt) : undefined,
        starred: Boolean(a.starred),
        userRating: typeof a.userRating === 'number' ? a.userRating : 0,
        artistImageUrl: a.artistImageUrl ? String(a.artistImageUrl) : undefined,
      });
    }
  }
  return out;
}

export async function fetchArtistDetail(
  server: NavidromeServerConfig,
  artistId: string,
  opts: { settings?: Pick<AppSettings, 'operatingMode' | 'syncServerUrl' | 'syncFallbackUrl' | 'syncAuthToken'> | null; signal?: AbortSignal; fetchImpl?: typeof fetch } = {}
): Promise<NavidromeArtist | null> {
  const [artistRes, infoRes] = await Promise.all([
    navidromeCall<{ artist?: Record<string, unknown> }>(server, 'getArtist', { id: artistId }, opts),
    navidromeCall<{ artistInfo2?: { biography?: string; largeImageUrl?: string } }>(server, 'getArtistInfo2', { id: artistId }, opts).catch(() => ({
      ok: false,
      data: undefined,
    })),
  ]);
  const a = artistRes.data?.artist;
  if (!a) return null;
  return {
    id: String(a.id || ''),
    serverId: server.id,
    name: String(a.name || 'Unknown Artist'),
    albumCount: typeof a.albumCount === 'number' ? a.albumCount : 0,
    coverArt: a.coverArt ? String(a.coverArt) : undefined,
    starred: Boolean(a.starred),
    artistImageUrl: infoRes.data?.artistInfo2?.largeImageUrl || (a.artistImageUrl ? String(a.artistImageUrl) : undefined),
    biography: infoRes.data?.artistInfo2?.biography?.replace(/<[^>]+>/g, '').trim(),
    albums: Array.isArray(a.album) ? a.album.map((al) => mapRawAlbum(server.id, al as Record<string, unknown>)) : [],
  };
}

export async function searchNavidromeLibrary(
  server: NavidromeServerConfig,
  query: string,
  opts: {
    songCount?: number;
    requireSuccess?: boolean;
    albumCount?: number;
    artistCount?: number;
    songOffset?: number;
    settings?: Pick<AppSettings, 'operatingMode' | 'syncServerUrl' | 'syncFallbackUrl' | 'syncAuthToken'> | null;
    signal?: AbortSignal;
    fetchImpl?: typeof fetch;
  } = {}
): Promise<{ songs: NavidromeTrack[]; albums: NavidromeAlbum[]; artists: NavidromeArtist[] }> {
  const res = await navidromeCall<{
    searchResult3?: {
      song?: Array<Record<string, unknown>>;
      album?: Array<Record<string, unknown>>;
      artist?: Array<Record<string, unknown>>;
    };
  }>(
    server,
    'search3',
    {
      query: query.trim(),
      songCount: opts.songCount ?? 50,
      albumCount: opts.albumCount ?? 25,
      artistCount: opts.artistCount ?? 20,
      songOffset: opts.songOffset ?? 0,
    },
    opts
  );
  if (opts.requireSuccess && !res.ok) throw new Error(res.error || 'Could not search Navidrome.');
  const r = res.data?.searchResult3;
  return {
    songs: (r?.song ?? []).map((s) => mapRawTrack(server.id, s)),
    albums: (r?.album ?? []).map((a) => mapRawAlbum(server.id, a)),
    artists: (r?.artist ?? []).map((ar) => ({
      id: String(ar.id || ''),
      serverId: server.id,
      name: String(ar.name || 'Unknown Artist'),
      albumCount: typeof ar.albumCount === 'number' ? ar.albumCount : 0,
      coverArt: ar.coverArt ? String(ar.coverArt) : undefined,
      starred: Boolean(ar.starred),
    })),
  };
}

export async function fetchGenres(
  server: NavidromeServerConfig,
  opts: { settings?: Pick<AppSettings, 'operatingMode' | 'syncServerUrl' | 'syncFallbackUrl' | 'syncAuthToken'> | null; fetchImpl?: typeof fetch } = {}
): Promise<NavidromeGenre[]> {
  const res = await navidromeCall<{ genres?: { genre?: Array<{ value?: string; songCount?: number; albumCount?: number }> } }>(
    server,
    'getGenres',
    {},
    opts
  );
  return (res.data?.genres?.genre ?? [])
    .filter((g) => g.value)
    .map((g) => ({
      name: String(g.value),
      songCount: Number(g.songCount || 0),
      albumCount: Number(g.albumCount || 0),
    }))
    .sort((a, b) => b.songCount - a.songCount);
}

export async function fetchMusicFolders(
  server: NavidromeServerConfig,
  opts: { settings?: Pick<AppSettings, 'operatingMode' | 'syncServerUrl' | 'syncFallbackUrl' | 'syncAuthToken'> | null; fetchImpl?: typeof fetch } = {}
): Promise<NavidromeFolder[]> {
  const res = await navidromeCall<{ musicFolders?: { musicFolder?: Array<{ id?: string | number; name?: string }> } }>(
    server,
    'getMusicFolders',
    {},
    opts
  );
  return (res.data?.musicFolders?.musicFolder ?? []).map((f) => ({
    id: String(f.id ?? ''),
    name: String(f.name || 'Music Library'),
  }));
}

export async function fetchPlaylists(
  server: NavidromeServerConfig,
  opts: { settings?: Pick<AppSettings, 'operatingMode' | 'syncServerUrl' | 'syncFallbackUrl' | 'syncAuthToken'> | null; fetchImpl?: typeof fetch; requireSuccess?: boolean } = {}
): Promise<NavidromePlaylist[]> {
  const res = await navidromeCall<{ playlists?: { playlist?: Array<Record<string, unknown>> } }>(server, 'getPlaylists', {}, opts);
  if (opts.requireSuccess && !res.ok) throw new Error('Could not refresh Navidrome playlists.');
  return (res.data?.playlists?.playlist ?? []).map((p) => ({
    id: String(p.id || ''),
    serverId: server.id,
    name: String(p.name || 'Playlist'),
    comment: p.comment ? String(p.comment) : undefined,
    owner: p.owner ? String(p.owner) : undefined,
    public: Boolean(p.public),
    songCount: Number(p.songCount || 0),
    durationSec: Number(p.duration || 0),
    created: p.created ? String(p.created) : undefined,
    changed: p.changed ? String(p.changed) : undefined,
    coverArt: p.coverArt ? String(p.coverArt) : undefined,
  }));
}

export async function fetchPlaylistDetail(
  server: NavidromeServerConfig,
  playlistId: string,
  opts: { settings?: Pick<AppSettings, 'operatingMode' | 'syncServerUrl' | 'syncFallbackUrl' | 'syncAuthToken'> | null; fetchImpl?: typeof fetch } = {}
): Promise<NavidromePlaylist | null> {
  const res = await navidromeCall<{ playlist?: Record<string, unknown> }>(server, 'getPlaylist', { id: playlistId }, opts);
  const p = res.data?.playlist;
  if (!p) return null;
  return {
    id: String(p.id || ''),
    serverId: server.id,
    name: String(p.name || 'Playlist'),
    comment: p.comment ? String(p.comment) : undefined,
    owner: p.owner ? String(p.owner) : undefined,
    public: Boolean(p.public),
    songCount: Number(p.songCount || 0),
    durationSec: Number(p.duration || 0),
    coverArt: p.coverArt ? String(p.coverArt) : undefined,
    entries: Array.isArray(p.entry) ? p.entry.map((s) => mapRawTrack(server.id, s as Record<string, unknown>)) : [],
  };
}

export async function createNavidromePlaylist(
  server: NavidromeServerConfig,
  name: string,
  songIds: string[] = [],
  opts: { settings?: Pick<AppSettings, 'operatingMode' | 'syncServerUrl' | 'syncFallbackUrl' | 'syncAuthToken'> | null; fetchImpl?: typeof fetch } = {}
): Promise<{ ok: boolean; playlistId?: string; error?: string }> {
  const res = await navidromeCall<{ playlist?: { id?: string } }>(
    server,
    'createPlaylist',
    { name: name.trim(), songId: songIds },
    opts
  );
  return { ok: res.ok, playlistId: res.data?.playlist?.id ? String(res.data.playlist.id) : undefined, error: res.error };
}

export async function updateNavidromePlaylist(
  server: NavidromeServerConfig,
  playlistId: string,
  changes: { name?: string; comment?: string; songIdToAdd?: string[]; songIndexToRemove?: number[] },
  opts: { settings?: Pick<AppSettings, 'operatingMode' | 'syncServerUrl' | 'syncFallbackUrl' | 'syncAuthToken'> | null; fetchImpl?: typeof fetch } = {}
): Promise<{ ok: boolean; error?: string }> {
  const res = await navidromeCall(
    server,
    'updatePlaylist',
    {
      playlistId,
      name: changes.name,
      comment: changes.comment,
      songIdToAdd: changes.songIdToAdd,
      songIndexToRemove: changes.songIndexToRemove,
    },
    opts
  );
  return { ok: res.ok, error: res.error };
}

export async function deleteNavidromePlaylist(
  server: NavidromeServerConfig,
  playlistId: string,
  opts: { settings?: Pick<AppSettings, 'operatingMode' | 'syncServerUrl' | 'syncFallbackUrl' | 'syncAuthToken'> | null; fetchImpl?: typeof fetch } = {}
): Promise<{ ok: boolean; error?: string }> {
  const res = await navidromeCall(server, 'deletePlaylist', { id: playlistId }, opts);
  return { ok: res.ok, error: res.error };
}

export async function fetchStarred(
  server: NavidromeServerConfig,
  opts: { settings?: Pick<AppSettings, 'operatingMode' | 'syncServerUrl' | 'syncFallbackUrl' | 'syncAuthToken'> | null; fetchImpl?: typeof fetch } = {}
): Promise<{ songs: NavidromeTrack[]; albums: NavidromeAlbum[]; artists: NavidromeArtist[] }> {
  const res = await navidromeCall<{
    starred2?: {
      song?: Array<Record<string, unknown>>;
      album?: Array<Record<string, unknown>>;
      artist?: Array<Record<string, unknown>>;
    };
  }>(server, 'getStarred2', {}, opts);
  const st = res.data?.starred2;
  return {
    songs: (st?.song ?? []).map((s) => mapRawTrack(server.id, s)),
    albums: (st?.album ?? []).map((a) => mapRawAlbum(server.id, a)),
    artists: (st?.artist ?? []).map((ar) => ({
      id: String(ar.id || ''),
      serverId: server.id,
      name: String(ar.name || 'Unknown Artist'),
      albumCount: Number(ar.albumCount || 0),
      coverArt: ar.coverArt ? String(ar.coverArt) : undefined,
      starred: true,
    })),
  };
}

export async function toggleTrackStar(
  server: NavidromeServerConfig,
  trackId: string,
  starred: boolean,
  opts: { settings?: Pick<AppSettings, 'operatingMode' | 'syncServerUrl' | 'syncFallbackUrl' | 'syncAuthToken'> | null; fetchImpl?: typeof fetch } = {}
): Promise<boolean> {
  const res = await navidromeCall(server, starred ? 'star' : 'unstar', { id: trackId }, opts);
  return res.ok;
}

export async function setTrackRating(
  server: NavidromeServerConfig,
  trackId: string,
  rating: 0 | 1 | 2 | 3 | 4 | 5,
  opts: { settings?: Pick<AppSettings, 'operatingMode' | 'syncServerUrl' | 'syncFallbackUrl' | 'syncAuthToken'> | null; fetchImpl?: typeof fetch } = {}
): Promise<boolean> {
  const res = await navidromeCall(server, 'setRating', { id: trackId, rating }, opts);
  return res.ok;
}

export async function scrobbleNavidromeTrack(
  server: NavidromeServerConfig,
  trackId: string,
  submission = true,
  opts: { settings?: Pick<AppSettings, 'operatingMode' | 'syncServerUrl' | 'syncFallbackUrl' | 'syncAuthToken'> | null; fetchImpl?: typeof fetch } = {}
): Promise<boolean> {
  const res = await navidromeCall(server, 'scrobble', { id: trackId, submission, time: Date.now() }, opts);
  return res.ok;
}

export async function fetchRandomSongs(
  server: NavidromeServerConfig,
  opts: {
    size?: number;
    genre?: string;
    fromYear?: number;
    toYear?: number;
    settings?: Pick<AppSettings, 'operatingMode' | 'syncServerUrl' | 'syncFallbackUrl' | 'syncAuthToken'> | null;
    signal?: AbortSignal;
    fetchImpl?: typeof fetch;
  } = {}
): Promise<NavidromeTrack[]> {
  const res = await navidromeCall<{ randomSongs?: { song?: Array<Record<string, unknown>> } }>(
    server,
    'getRandomSongs',
    { size: opts.size ?? 40, genre: opts.genre, fromYear: opts.fromYear, toYear: opts.toYear },
    opts
  );
  return (res.data?.randomSongs?.song ?? []).map((s) => mapRawTrack(server.id, s));
}

export async function fetchSimilarSongs(
  server: NavidromeServerConfig,
  trackOrArtistId: string,
  count = 25,
  opts: { settings?: Pick<AppSettings, 'operatingMode' | 'syncServerUrl' | 'syncFallbackUrl' | 'syncAuthToken'> | null; signal?: AbortSignal; fetchImpl?: typeof fetch } = {}
): Promise<NavidromeTrack[]> {
  const res = await navidromeCall<{ similarSongs2?: { song?: Array<Record<string, unknown>> } }>(
    server,
    'getSimilarSongs2',
    { id: trackOrArtistId, count },
    opts
  );
  return (res.data?.similarSongs2?.song ?? []).map((s) => mapRawTrack(server.id, s));
}

export async function fetchTrackLyrics(
  server: NavidromeServerConfig,
  track: Pick<NavidromeTrack, 'id' | 'artist' | 'title'>,
  opts: { settings?: Pick<AppSettings, 'operatingMode' | 'syncServerUrl' | 'syncFallbackUrl' | 'syncAuthToken'> | null; fetchImpl?: typeof fetch } = {}
): Promise<NavidromeLyrics> {
  // 1. OpenSubsonic structured lyrics (synced LRC + unsynced)
  const structured = await navidromeCall<{
    lyricsList?: {
      structuredLyrics?: Array<{
        synced?: boolean;
        lang?: string;
        line?: Array<{ start?: number; value?: string }>;
      }>;
    };
  }>(server, 'getLyricsBySongId', { id: track.id }, opts).catch(() => ({ ok: false, data: undefined }));

  const first = structured.data?.lyricsList?.structuredLyrics?.[0];
  if (first && Array.isArray(first.line) && first.line.length > 0) {
    const lines = first.line.map((l) => ({
      startMs: typeof l.start === 'number' ? l.start : undefined,
      text: String(l.value || ''),
    }));
    return {
      synced: Boolean(first.synced),
      source: 'opensubsonic_structured',
      lang: first.lang,
      lines,
      plainText: lines.map((l) => l.text).join('\n'),
    };
  }

  // 2. Classic Subsonic fallback getLyrics
  const legacy = await navidromeCall<{ lyrics?: { value?: string } }>(
    server,
    'getLyrics',
    { artist: track.artist, title: track.title },
    opts
  ).catch(() => ({ ok: false, data: undefined }));
  const text = String(legacy.data?.lyrics?.value || '').trim();
  if (text) {
    return {
      synced: false,
      source: 'subsonic_legacy',
      lines: text.split(/\r?\n/).map((line) => ({ text: line })),
      plainText: text,
    };
  }
  return { synced: false, source: 'none', lines: [], plainText: '' };
}

// --- Smart Playlists (Explicitly Distinguished: Metadata/History Rules vs External Audio Similarity) ---

export type SmartPlaylistKind =
  | 'recently_discovered'
  | 'forgotten_favorites'
  | 'most_played_month'
  | 'not_played_recently'
  | 'favorite_artists'
  | 'decade_90s'
  | 'decade_2000s'
  | 'high_rated'
  | 'random_album_discovery'
  | 'focus'
  | 'workout'
  | 'relaxation';

export interface SmartPlaylistDef {
  id: SmartPlaylistKind;
  name: string;
  emoji: string;
  description: string;
  matchBasis: 'metadata_and_history' | 'server_recommendations';
}

export const SMART_PLAYLIST_CATALOG: SmartPlaylistDef[] = [
  { id: 'recently_discovered', name: 'Recently Discovered', emoji: '✨', description: 'Tracks added recently with low play counts (metadata rule).', matchBasis: 'metadata_and_history' },
  { id: 'forgotten_favorites', name: 'Forgotten Favorites', emoji: '🕰️', description: 'Starred or 4–5★ tracks not played in 30+ days (metadata & play history).', matchBasis: 'metadata_and_history' },
  { id: 'most_played_month', name: 'Most Played Recently', emoji: '🔥', description: 'Your highest play-count tracks from recent sessions.', matchBasis: 'metadata_and_history' },
  { id: 'not_played_recently', name: 'Deep Cuts (Not Played Recently)', emoji: '💎', description: 'Library tracks untouched for 60+ days.', matchBasis: 'metadata_and_history' },
  { id: 'favorite_artists', name: 'Favorite Artists Mix', emoji: '⭐', description: 'Tracks from starred artists and top-rated albums.', matchBasis: 'metadata_and_history' },
  { id: 'decade_90s', name: '1990s Throwback', emoji: '📼', description: 'Tracks released between 1990 and 1999 (year metadata).', matchBasis: 'metadata_and_history' },
  { id: 'decade_2000s', name: '2000s Classics', emoji: '💿', description: 'Tracks released between 2000 and 2009 (year metadata).', matchBasis: 'metadata_and_history' },
  { id: 'high_rated', name: 'Top Rated (4–5★)', emoji: '🏆', description: 'Songs rated 4 or 5 stars in Navidrome.', matchBasis: 'metadata_and_history' },
  { id: 'random_album_discovery', name: 'Random Album Discovery', emoji: '🎲', description: 'Full random album experience curated from your collection.', matchBasis: 'metadata_and_history' },
  { id: 'focus', name: 'Focus & Deep Work', emoji: '🎯', description: 'Instrumental, ambient, classical, soundtrack, and lo-fi genre tags (metadata filter).', matchBasis: 'metadata_and_history' },
  { id: 'workout', name: 'Workout & Energy', emoji: '🏋️', description: 'Rock, electronic, hip-hop, pop, and metal genre tags (metadata filter).', matchBasis: 'metadata_and_history' },
  { id: 'relaxation', name: 'Evening Relaxation', emoji: '🌙', description: 'Acoustic, jazz, ambient, folk, chill, and classical genre tags (metadata filter).', matchBasis: 'metadata_and_history' },
];

export function filterSmartPlaylistFromPool(kind: SmartPlaylistKind, tracks: NavidromeTrack[], nowMs = Date.now()): NavidromeTrack[] {
  const dayMs = 86400_000;
  const matchGenres = (t: NavidromeTrack, re: RegExp) => re.test(`${t.genre || ''} ${t.album || ''} ${t.title || ''}`);
  switch (kind) {
    case 'recently_discovered':
      return [...tracks]
        .filter((t) => (t.playCount ?? 0) <= 3)
        .sort((a, b) => (Date.parse(b.created || '') || 0) - (Date.parse(a.created || '') || 0))
        .slice(0, 40);
    case 'forgotten_favorites':
      return tracks.filter((t) => {
        const fav = Boolean(t.starred || (t.userRating ?? 0) >= 4);
        const last = t.played ? Date.parse(t.played) : 0;
        return fav && (!last || nowMs - last > 30 * dayMs);
      });
    case 'most_played_month':
      return [...tracks]
        .filter((t) => (t.playCount ?? 0) > 0)
        .sort((a, b) => (b.playCount ?? 0) - (a.playCount ?? 0))
        .slice(0, 40);
    case 'not_played_recently':
      return tracks.filter((t) => {
        const last = t.played ? Date.parse(t.played) : 0;
        return !last || nowMs - last > 60 * dayMs;
      });
    case 'favorite_artists':
      return tracks.filter((t) => t.starred || (t.userRating ?? 0) >= 4);
    case 'decade_90s':
      return tracks.filter((t) => (t.year ?? 0) >= 1990 && (t.year ?? 0) <= 1999);
    case 'decade_2000s':
      return tracks.filter((t) => (t.year ?? 0) >= 2000 && (t.year ?? 0) <= 2009);
    case 'high_rated':
      return tracks.filter((t) => (t.userRating ?? 0) >= 4 || t.starred);
    case 'focus':
      return tracks.filter((t) => matchGenres(t, /ambient|classical|instrumental|soundtrack|lo-?fi|piano|post-rock|study/i));
    case 'workout':
      return tracks.filter((t) => matchGenres(t, /rock|metal|electronic|dance|edm|hip-?hop|rap|pop|punk|workout|energy/i));
    case 'relaxation':
      return tracks.filter((t) => matchGenres(t, /ambient|acoustic|jazz|folk|chill|classical|sleep|relax|downtempo/i));
    case 'random_album_discovery':
    default:
      return tracks.slice(0, 40);
  }
}

export async function submitListenBrainzScrobble(
  track: Pick<NavidromeTrack, 'artist' | 'title' | 'album'>,
  fetchImpl: typeof fetch = fetch
): Promise<boolean> {
  const token = (await loadListenBrainzToken()).trim();
  if (!token) return false;
  try {
    const res = await fetchImpl('https://api.listenbrainz.org/1/submit-listens', {
      method: 'POST',
      headers: {
        Authorization: `Token ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        listen_type: 'single',
        payload: [
          {
            listened_at: Math.floor(Date.now() / 1000),
            track_metadata: {
              artist_name: track.artist,
              track_name: track.title,
              release_name: track.album,
            },
          },
        ],
      }),
    });
    return res.ok;
  } catch {
    return false;
  }
}
