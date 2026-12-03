// Automatic Half-Star Rating Playlists & Advanced Nested AND/OR Smart Playlist Builder for Planaday Music
// - Generates zero-maintenance automatic rating playlists for every supported half-star value:
//   Unrated, (optional 0.5★), 1.0★, 1.5★, 2.0★ ... 9.5★, 10.0★ + ranges (9★+, 8★+, 7–8★, <5★, All Rated, Favorites).
// - Full nested AND/OR rule engine supporting 24+ fields, include/exclude negation, numeric/date/rating comparisons,
//   configurable sorting, max song count, max duration minutes, preview, duplication, and optional safe Navidrome materialization.

import {
  createNavidromePlaylist,
  fetchPlaylistDetail,
  updateNavidromePlaylist,
  type NavidromeTrack,
} from './navidrome';
import {
  filterAndSortLibraryTracks,
  isLosslessFormat,
  type EnrichedLibraryTrack,
  type MusicSortField,
} from './musicCatalog';
import { offlineMusicDb, type CustomSmartPlaylistRecord } from './offlineMusic';
import type { AppSettings, NavidromeServerConfig } from './types';

import { createArtistAttribution, type ArtistAttribution } from './musicArtistAttribution';
import { allocateArtistCredit, artistNameKey } from './musicArtistCredits';

export type SmartRuleField =
  | 'title'
  | 'artist'
  | 'creditedArtist'
  | 'mainArtist'
  | 'featuredArtist'
  | 'albumArtist'
  | 'album'
  | 'genre'
  | 'year'
  | 'decade'
  | 'rating'            // 0..10 (supports half-star decimals like 8.5!)
  | 'starred'
  | 'durationSec'
  | 'playCount'
  | 'skipCount'
  | 'skipPct'
  | 'avgCompletionPct'
  | 'totalListeningMin'
  | 'dateAdded'
  | 'firstPlayed'
  | 'lastPlayed'
  | 'daysSinceLastPlayed'
  | 'offline'
  | 'format'
  | 'bitRate'
  | 'samplingRate'
  | 'bitDepth'
  | 'lossless';

export type SmartRuleOperator =
  | 'equals'
  | 'not_equals'
  | 'contains'
  | 'not_contains'
  | 'starts_with'
  | 'gt'
  | 'gte'
  | 'lt'
  | 'lte'
  | 'between'
  | 'in_last_days'
  | 'not_in_last_days'
  | 'is_true'
  | 'is_false'
  | 'is_empty';

export interface SmartRuleCondition {
  kind: 'condition';
  id: string;
  field: SmartRuleField;
  operator: SmartRuleOperator;
  value?: string | number | boolean;
  valueTo?: string | number;
  negate?: boolean; // Exclude condition
}

export interface SmartPlaylistRuleGroup {
  kind: 'group';
  id: string;
  match: 'all' | 'any';
  negate?: boolean;
  children: Array<SmartRuleCondition | SmartPlaylistRuleGroup>;
}

export interface SmartRuleFieldMeta {
  field: SmartRuleField;
  label: string;
  valueType: 'text' | 'number' | 'rating' | 'boolean' | 'date';
  unit?: string;
}

export const SMART_RULE_FIELDS: SmartRuleFieldMeta[] = [
  { field: 'title', label: 'Song Title', valueType: 'text' },
  { field: 'artist', label: 'Track artist credit (provider text)', valueType: 'text' },
  { field: 'creditedArtist', label: 'Any credited artist', valueType: 'text' },
  { field: 'mainArtist', label: 'Main credited artist', valueType: 'text' },
  { field: 'featuredArtist', label: 'Featured artist', valueType: 'text' },
  { field: 'albumArtist', label: 'Album Artist', valueType: 'text' },
  { field: 'album', label: 'Album Title', valueType: 'text' },
  { field: 'genre', label: 'Genre', valueType: 'text' },
  { field: 'year', label: 'Release Year', valueType: 'number' },
  { field: 'decade', label: 'Decade (e.g. 1990)', valueType: 'number' },
  { field: 'rating', label: 'Planaday Rating (0–10★)', valueType: 'rating', unit: '★' },
  { field: 'starred', label: 'Favorite Status', valueType: 'boolean' },
  { field: 'durationSec', label: 'Song Duration', valueType: 'number', unit: 'sec' },
  { field: 'playCount', label: 'Play Count', valueType: 'number' },
  { field: 'skipCount', label: 'Skip Count', valueType: 'number' },
  { field: 'skipPct', label: 'Skip Percentage', valueType: 'number', unit: '%' },
  { field: 'avgCompletionPct', label: 'Avg Completion %', valueType: 'number', unit: '%' },
  { field: 'totalListeningMin', label: 'Total Listening Minutes', valueType: 'number', unit: 'min' },
  { field: 'dateAdded', label: 'Date Added', valueType: 'date' },
  { field: 'firstPlayed', label: 'First Played Date', valueType: 'date' },
  { field: 'lastPlayed', label: 'Last Played Date', valueType: 'date' },
  { field: 'daysSinceLastPlayed', label: 'Days Since Last Played', valueType: 'number', unit: 'days' },
  { field: 'offline', label: 'Downloaded Offline', valueType: 'boolean' },
  { field: 'format', label: 'Audio Format (flac, mp3…)', valueType: 'text' },
  { field: 'lossless', label: 'Lossless Audio', valueType: 'boolean' },
  { field: 'bitRate', label: 'Bitrate', valueType: 'number', unit: 'kbps' },
  { field: 'samplingRate', label: 'Sample Rate', valueType: 'number', unit: 'Hz' },
  { field: 'bitDepth', label: 'Bit Depth', valueType: 'number', unit: 'bit' },
];

export interface AutoRatingPlaylistDef {
  id: string;
  name: string;
  emoji: string;
  category: 'exact' | 'range';
  exactHalfStars?: number;
  minHalfStars?: number;
  maxHalfStars?: number;
  favoritesOnly?: boolean;
  description: string;
}

/**
 * Generates all automatic rating-based smart playlists:
 * Unrated, optional 0.5★, 1.0★ through 10.0★ in half-star steps, PLUS ranges & Favorites.
 */
export function getAutomaticRatingPlaylists(includeHalfStarMinimum = false): AutoRatingPlaylistDef[] {
  const ranges: AutoRatingPlaylistDef[] = [
    { id: 'auto_rating_favorites', name: 'Favorite Songs', emoji: '❤️', category: 'range', favoritesOnly: true, description: 'All starred favorite songs.' },
    { id: 'auto_rating_9_plus', name: '9 Stars & Above', emoji: '🏆', category: 'range', minHalfStars: 18, maxHalfStars: 20, description: 'Songs rated 9.0★ to 10.0★.' },
    { id: 'auto_rating_8_plus', name: '8 Stars & Above', emoji: '🌟', category: 'range', minHalfStars: 16, maxHalfStars: 20, description: 'Songs rated 8.0★ to 10.0★.' },
    { id: 'auto_rating_7_to_8', name: '7–8 Star Songs', emoji: '✨', category: 'range', minHalfStars: 14, maxHalfStars: 16, description: 'Songs rated 7.0★ to 8.0★.' },
    { id: 'auto_rating_below_5', name: 'Below 5 Stars', emoji: '📉', category: 'range', minHalfStars: 1, maxHalfStars: 9, description: 'Rated songs under 5.0★.' },
    { id: 'auto_rating_all_rated', name: 'All Rated Songs', emoji: '⭐', category: 'range', minHalfStars: 1, maxHalfStars: 20, description: 'Every song with a Planaday rating.' },
    { id: 'auto_rating_unrated', name: 'Unrated Songs', emoji: '❔', category: 'exact', exactHalfStars: 0, description: 'Songs not yet rated in Planaday.' },
  ];

  const exact: AutoRatingPlaylistDef[] = [];
  const startHalf = includeHalfStarMinimum ? 1 : 2;
  for (let h = 20; h >= startHalf; h--) {
    const stars = h / 2;
    const label = Number.isInteger(stars) ? `${stars}-Star Songs` : `${stars.toFixed(1)}-Star Songs`;
    exact.push({
      id: `auto_rating_exact_${h}`,
      name: label,
      emoji: h >= 18 ? '💎' : h >= 14 ? '⭐' : '🎵',
      category: 'exact',
      exactHalfStars: h,
      description: `Songs rated exactly ${Number.isInteger(stars) ? stars : stars.toFixed(1)} stars.`,
    });
  }

  return [...ranges, ...exact];
}

export function evaluateAutomaticRatingPlaylist(
  def: AutoRatingPlaylistDef,
  tracks: EnrichedLibraryTrack[]
): EnrichedLibraryTrack[] {
  if (def.favoritesOnly) return tracks.filter((t) => Boolean(t.track.starred));
  if (typeof def.exactHalfStars === 'number') {
    return tracks.filter((t) => t.ratingHalfStars === def.exactHalfStars);
  }
  const min = def.minHalfStars ?? 1;
  const max = def.maxHalfStars ?? 20;
  return tracks.filter((t) => t.ratingHalfStars >= min && t.ratingHalfStars <= max);
}

function getFieldValue(item: EnrichedLibraryTrack, field: SmartRuleField): string | number | boolean | null {
  const t = item.track;
  switch (field) {
    case 'title': return t.title || '';
    case 'artist': return t.artist || '';
    case 'albumArtist': return t.albumArtist || t.artist || '';
    case 'album': return t.album || '';
    case 'genre': return t.genre || '';
    case 'year': return t.year ?? 0;
    case 'decade': return t.year ? Math.floor(t.year / 10) * 10 : 0;
    case 'rating': return item.ratingHalfStars / 2;
    case 'starred': return Boolean(t.starred);
    case 'durationSec': return t.durationSec || 0;
    case 'playCount': return item.playCount;
    case 'skipCount': return item.skipCount;
    case 'skipPct': return item.skipPct;
    case 'avgCompletionPct': return item.avgCompletionPct;
    case 'totalListeningMin': return item.totalListeningSec / 60;
    case 'dateAdded': return item.dateAddedMs;
    case 'firstPlayed': return item.firstPlayedMs;
    case 'lastPlayed': return item.lastPlayedMs;
    case 'daysSinceLastPlayed': return item.daysSinceLastPlayed ?? 99_999;
    case 'offline': return item.offline;
    case 'format': return item.formatLower;
    case 'lossless': return isLosslessFormat(item.formatLower);
    case 'bitRate': return t.bitRate ?? 0;
    case 'samplingRate': return t.samplingRate ?? 0;
    case 'bitDepth': return t.bitDepth ?? 0;
    default: return null;
  }
}

export function evaluateSmartCondition(item: EnrichedLibraryTrack, cond: SmartRuleCondition, nowMs = Date.now(), attribution?: ArtistAttribution): boolean {
  if (cond.field === 'creditedArtist' || cond.field === 'mainArtist' || cond.field === 'featuredArtist') {
    const { lib, resolved } = (attribution ?? createArtistAttribution()).resolve(item.track);
    const mode = cond.field === 'mainArtist' ? 'main' : cond.field === 'featuredArtist' ? 'separate' : 'all';
    const names = allocateArtistCredit(lib, item.track, resolved, { mode, allocation: 'full' }, mode === 'separate' ? 'featured' : 'combined')
      .filter((a) => a.role !== 'unknown').map((a) => artistNameKey(a.label));
    const value = artistNameKey(String(cond.value ?? ''));
    const match = (a: string) => cond.operator === 'equals' || cond.operator === 'not_equals' ? a === value :
      cond.operator === 'starts_with' ? a.startsWith(value) : a.includes(value);
    const found = Boolean(value) && names.some(match);
    const result = cond.operator === 'is_empty' ? !names.length :
      cond.operator === 'not_equals' || cond.operator === 'not_contains' ? !found : found;
    return cond.negate ? !result : result;
  }
  const raw = getFieldValue(item, cond.field);
  let res = false;

  if (cond.operator === 'is_true') {
    res = Boolean(raw);
  } else if (cond.operator === 'is_false') {
    res = !raw;
  } else if (cond.operator === 'is_empty') {
    res = raw === null || raw === '' || raw === 0;
  } else if (cond.operator === 'in_last_days') {
    const days = Number(cond.value) || 30;
    const ts = typeof raw === 'number' ? raw : 0;
    res = ts > 0 && nowMs - ts <= days * 86_400_000;
  } else if (cond.operator === 'not_in_last_days') {
    const days = Number(cond.value) || 30;
    const ts = typeof raw === 'number' ? raw : 0;
    res = ts === 0 || nowMs - ts >= days * 86_400_000;
  } else if (typeof raw === 'number') {
    const v1 = cond.field === 'dateAdded' || cond.field === 'firstPlayed' || cond.field === 'lastPlayed'
      ? (typeof cond.value === 'string' ? Date.parse(cond.value) || 0 : Number(cond.value) || 0)
      : Number(cond.value);
    const v2 = cond.field === 'dateAdded' || cond.field === 'firstPlayed' || cond.field === 'lastPlayed'
      ? (typeof cond.valueTo === 'string' ? Date.parse(cond.valueTo) || 0 : Number(cond.valueTo) || 0)
      : Number(cond.valueTo);
    // Exact half-star comparison using integer units to eliminate float drift!
    const normA = cond.field === 'rating' ? Math.round(raw * 2) : raw;
    const normB = cond.field === 'rating' ? Math.round(v1 * 2) : v1;
    const normC = cond.field === 'rating' ? Math.round(v2 * 2) : v2;
    switch (cond.operator) {
      case 'equals': res = normA === normB; break;
      case 'not_equals': res = normA !== normB; break;
      case 'gt': res = normA > normB; break;
      case 'gte': res = normA >= normB; break;
      case 'lt': res = normA < normB; break;
      case 'lte': res = normA <= normB; break;
      case 'between': res = normA >= Math.min(normB, normC) && normA <= Math.max(normB, normC); break;
      default: res = false;
    }
  } else {
    const a = String(raw ?? '').trim().toLowerCase();
    const b = String(cond.value ?? '').trim().toLowerCase();
    switch (cond.operator) {
      case 'equals': res = a === b; break;
      case 'not_equals': res = a !== b; break;
      case 'contains': res = b.length > 0 && a.includes(b); break;
      case 'not_contains': res = !b.length || !a.includes(b); break;
      case 'starts_with': res = b.length > 0 && a.startsWith(b); break;
      default: res = false;
    }
  }

  return cond.negate ? !res : res;
}

export function evaluateSmartRuleGroup(item: EnrichedLibraryTrack, group: SmartPlaylistRuleGroup, nowMs = Date.now(), attribution?: ArtistAttribution): boolean {
  if (!group.children.length) return true;
  const matched =
    group.match === 'all'
      ? group.children.every((ch) =>
          ch.kind === 'group' ? evaluateSmartRuleGroup(item, ch, nowMs, attribution) : evaluateSmartCondition(item, ch, nowMs, attribution)
        )
      : group.children.some((ch) =>
          ch.kind === 'group' ? evaluateSmartRuleGroup(item, ch, nowMs, attribution) : evaluateSmartCondition(item, ch, nowMs, attribution)
        );
  return group.negate ? !matched : matched;
}

export function runCustomSmartPlaylist(
  playlist: Pick<CustomSmartPlaylistRecord, 'ruleGroup' | 'sortField' | 'sortDir' | 'secondarySortField' | 'maxTracks' | 'maxDurationMin'>,
  allTracks: EnrichedLibraryTrack[],
  nowMs = Date.now(),
  excludedDuplicateIds?: ReadonlySet<string>,
  attribution = createArtistAttribution(undefined, undefined, allTracks.map((t) => t.track)),
): EnrichedLibraryTrack[] {
  const group = playlist.ruleGroup as SmartPlaylistRuleGroup;
  const filtered = allTracks.filter(
    (item) => (!excludedDuplicateIds?.size || !excludedDuplicateIds.has(item.track.id)) && evaluateSmartRuleGroup(item, group, nowMs, attribution)
  );
  const sorted = filterAndSortLibraryTracks(
    filtered,
    {},
    (playlist.sortField as MusicSortField) || 'rating',
    playlist.sortDir || 'desc',
    playlist.secondarySortField as MusicSortField | undefined
  );

  const limited: EnrichedLibraryTrack[] = [];
  const maxTracks = playlist.maxTracks && playlist.maxTracks > 0 ? playlist.maxTracks : Infinity;
  const maxSec = playlist.maxDurationMin && playlist.maxDurationMin > 0 ? playlist.maxDurationMin * 60 : Infinity;
  let runningSec = 0;

  for (const item of sorted) {
    if (limited.length >= maxTracks) break;
    const dur = item.track.durationSec || 0;
    if (limited.length > 0 && runningSec + dur > maxSec) continue;
    limited.push(item);
    runningSec += dur;
  }
  return limited;
}

/**
 * Curated example smart playlists covering all 10 user examples!
 */
export function getBuiltInExampleSmartPlaylists(profileScope: string): CustomSmartPlaylistRecord[] {
  const now = new Date().toISOString();
  const mk = (
    id: string,
    name: string,
    emoji: string,
    description: string,
    ruleGroup: SmartPlaylistRuleGroup,
    sortField: MusicSortField = 'rating',
    sortDir: 'asc' | 'desc' = 'desc',
    maxTracks: number | null = 100
  ): CustomSmartPlaylistRecord => ({
    id,
    profileScope,
    name,
    emoji,
    description,
    ruleGroup,
    sortField,
    sortDir,
    maxTracks,
    maxDurationMin: null,
    autoUpdate: true,
    createdAt: now,
    updatedAt: now,
  });

  return [
    mk(
      'tpl_85_not_played_30d',
      '8.5★+ Rediscovery (30+ Days)',
      '🕰️',
      'Songs rated at least 8.5★ that have not been played in 30 days.',
      {
        kind: 'group', id: 'g1', match: 'all', children: [
          { kind: 'condition', id: 'c1', field: 'rating', operator: 'gte', value: 8.5 },
          { kind: 'condition', id: 'c2', field: 'daysSinceLastPlayed', operator: 'gte', value: 30 },
        ],
      },
      'rating', 'desc', 100
    ),
    mk(
      'tpl_9_under_5_plays',
      '9★+ Hidden Gems (<5 Plays)',
      '💎',
      'Songs rated 9.0★ or higher with fewer than five plays.',
      {
        kind: 'group', id: 'g2', match: 'all', children: [
          { kind: 'condition', id: 'c1', field: 'rating', operator: 'gte', value: 9 },
          { kind: 'condition', id: 'c2', field: 'playCount', operator: 'lt', value: 5 },
        ],
      },
      'rating', 'desc', 100
    ),
    mk(
      'tpl_95_completion',
      '95%+ Completion Keepers',
      '🎯',
      'Songs you listen to at least 95% through on average.',
      {
        kind: 'group', id: 'g3', match: 'all', children: [
          { kind: 'condition', id: 'c1', field: 'avgCompletionPct', operator: 'gte', value: 95 },
          { kind: 'condition', id: 'c2', field: 'playCount', operator: 'gte', value: 1 },
        ],
      },
      'avgCompletionPct', 'desc', 100
    ),
    mk(
      'tpl_frequently_skipped',
      'Frequently Skipped Review',
      '⏭️',
      'Songs with skip percentage of 40% or higher.',
      {
        kind: 'group', id: 'g4', match: 'all', children: [
          { kind: 'condition', id: 'c1', field: 'skipPct', operator: 'gte', value: 40 },
          { kind: 'condition', id: 'c2', field: 'skipCount', operator: 'gte', value: 2 },
        ],
      },
      'skipPct', 'desc', 100
    ),
    mk(
      'tpl_rock_2000_2010',
      'Highly Rated 2000–2010 Rock',
      '🎸',
      'Rock songs rated 8★+ released between 2000 and 2010.',
      {
        kind: 'group', id: 'g5', match: 'all', children: [
          { kind: 'condition', id: 'c1', field: 'genre', operator: 'contains', value: 'rock' },
          { kind: 'condition', id: 'c2', field: 'year', operator: 'between', value: 2000, valueTo: 2010 },
          { kind: 'condition', id: 'c3', field: 'rating', operator: 'gte', value: 8 },
        ],
      },
      'rating', 'desc', 100
    ),
    mk(
      'tpl_lossless_long',
      'Lossless Epics (5+ Minutes)',
      '🎧',
      'Lossless FLAC/ALAC/WAV tracks longer than five minutes.',
      {
        kind: 'group', id: 'g6', match: 'all', children: [
          { kind: 'condition', id: 'c1', field: 'lossless', operator: 'is_true' },
          { kind: 'condition', id: 'c2', field: 'durationSec', operator: 'gt', value: 300 },
        ],
      },
      'durationSec', 'desc', 100
    ),
    mk(
      'tpl_most_played_month',
      'Most Played This Month',
      '🔥',
      'Songs played within the last 30 days, ranked by play count.',
      {
        kind: 'group', id: 'g7', match: 'all', children: [
          { kind: 'condition', id: 'c1', field: 'lastPlayed', operator: 'in_last_days', value: 30 },
          { kind: 'condition', id: 'c2', field: 'playCount', operator: 'gte', value: 1 },
        ],
      },
      'playCount', 'desc', 50
    ),
    mk(
      'tpl_offline_8_plus',
      'Downloaded 8★+ Favorites',
      '✈️',
      'Verified offline downloaded tracks rated 8.0★ or higher.',
      {
        kind: 'group', id: 'g8', match: 'all', children: [
          { kind: 'condition', id: 'c1', field: 'offline', operator: 'is_true' },
          { kind: 'condition', id: 'c2', field: 'rating', operator: 'gte', value: 8 },
        ],
      },
      'rating', 'desc', 200
    ),
    mk(
      'tpl_never_played',
      'Never Listened To',
      '🆕',
      'Library songs with zero plays recorded.',
      {
        kind: 'group', id: 'g9', match: 'all', children: [
          { kind: 'condition', id: 'c1', field: 'playCount', operator: 'equals', value: 0 },
        ],
      },
      'dateAdded', 'desc', 150
    ),
  ];
}

export async function listCustomSmartPlaylists(profileScope: string): Promise<CustomSmartPlaylistRecord[]> {
  return offlineMusicDb.smartPlaylists.where('profileScope').equals(profileScope).reverse().sortBy('updatedAt');
}

export async function saveCustomSmartPlaylist(record: CustomSmartPlaylistRecord): Promise<void> {
  await offlineMusicDb.smartPlaylists.put({ ...record, updatedAt: new Date().toISOString() });
}

export async function deleteCustomSmartPlaylist(id: string): Promise<void> {
  await offlineMusicDb.smartPlaylists.delete(id);
}

/**
 * Safely materializes a Planaday smart playlist as a Navidrome playlist when explicitly requested.
 * Tracks its own `materializedNavidromeId` and uses chunked updates so it NEVER modifies unrelated
 * manual playlists or floods the server!
 */
export async function materializeSmartPlaylistToNavidrome(
  server: NavidromeServerConfig,
  playlistName: string,
  tracks: NavidromeTrack[],
  opts: {
    existingNavidromeId?: string | null;
    settings?: Pick<AppSettings, 'operatingMode' | 'syncServerUrl' | 'syncFallbackUrl' | 'syncAuthToken'> | null;
    fetchImpl?: typeof fetch;
    onProgress?: (msg: string) => void;
  } = {}
): Promise<{ ok: boolean; playlistId?: string; trackCount: number; error?: string }> {
  const uniqueIds = Array.from(new Set(tracks.filter((t) => t.serverId === server.id).map((t) => t.id)));
  const safeName = playlistName.startsWith('Planaday · ') ? playlistName : `Planaday · ${playlistName}`;

  if (opts.existingNavidromeId) {
    // Check existing tracks to diff cleanly instead of rewriting unnecessarily
    const detail = await fetchPlaylistDetail(server, opts.existingNavidromeId, opts).catch(() => null);
    if (detail) {
      const existingEntries = detail.entries ?? [];
      const sameOrder =
        existingEntries.length === uniqueIds.length &&
        existingEntries.every((e, idx) => e.id === uniqueIds[idx]);
      if (sameOrder) {
        return { ok: true, playlistId: opts.existingNavidromeId, trackCount: uniqueIds.length };
      }
      // Remove old entries in one call, then add new ones in chunks of 50
      if (existingEntries.length > 0) {
        opts.onProgress?.(`Updating Navidrome playlist "${safeName}"…`);
        await updateNavidromePlaylist(
          server,
          opts.existingNavidromeId,
          { songIndexToRemove: existingEntries.map((_, idx) => idx) },
          opts
        );
      }
      for (let i = 0; i < uniqueIds.length; i += 50) {
        const chunk = uniqueIds.slice(i, i + 50);
        opts.onProgress?.(`Syncing ${Math.min(i + chunk.length, uniqueIds.length)} / ${uniqueIds.length} tracks…`);
        const up = await updateNavidromePlaylist(server, opts.existingNavidromeId, { songIdToAdd: chunk }, opts);
        if (!up.ok) return { ok: false, trackCount: i, error: up.error };
      }
      return { ok: true, playlistId: opts.existingNavidromeId, trackCount: uniqueIds.length };
    }
  }

  // Create fresh Navidrome playlist with first chunk of 50, then append remaining chunks
  const firstChunk = uniqueIds.slice(0, 50);
  opts.onProgress?.(`Creating "${safeName}" (${uniqueIds.length} tracks)…`);
  const created = await createNavidromePlaylist(server, safeName, firstChunk, opts);
  if (!created.ok || !created.playlistId) {
    return { ok: false, trackCount: 0, error: created.error || 'Could not create Navidrome playlist.' };
  }
  for (let i = 50; i < uniqueIds.length; i += 50) {
    const chunk = uniqueIds.slice(i, i + 50);
    opts.onProgress?.(`Adding ${Math.min(i + chunk.length, uniqueIds.length)} / ${uniqueIds.length} tracks…`);
    const up = await updateNavidromePlaylist(server, created.playlistId, { songIdToAdd: chunk }, opts);
    if (!up.ok) return { ok: false, playlistId: created.playlistId, trackCount: i, error: up.error };
  }
  return { ok: true, playlistId: created.playlistId, trackCount: uniqueIds.length };
}

// --- M3U Playlist Export & Import Utilities (Section 12) ---

export function exportTracksToM3U(playlistName: string, tracks: NavidromeTrack[]): string {
  const lines = ['#EXTM3U', `#PLAYLIST:${playlistName.replace(/[\r\n]+/g, ' ')}`];
  for (const t of tracks) {
    const dur = Math.round(t.durationSec || 0);
    lines.push(`#EXTINF:${dur},${t.artist} - ${t.title}`);
    lines.push(t.path || `${t.artist}/${t.album}/${t.title}.${t.suffix || 'flac'}`);
  }
  return lines.join('\n');
}

export function parseM3UEntries(m3uContent: string): Array<{ title: string; artist: string; pathHint: string }> {
  const lines = m3uContent.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const out: Array<{ title: string; artist: string; pathHint: string }> = [];
  let pendingArtist = '';
  let pendingTitle = '';
  for (const line of lines) {
    if (line.startsWith('#EXTINF:')) {
      const comma = line.indexOf(',');
      const label = comma >= 0 ? line.slice(comma + 1).trim() : '';
      const dash = label.indexOf(' - ');
      if (dash >= 0) {
        pendingArtist = label.slice(0, dash).trim();
        pendingTitle = label.slice(dash + 3).trim();
      } else {
        pendingArtist = '';
        pendingTitle = label;
      }
      continue;
    }
    if (line.startsWith('#')) continue;
    const baseName = line.split(/[\\/]/).pop()?.replace(/\.[^.]+$/, '') || line;
    out.push({
      artist: pendingArtist,
      title: pendingTitle || baseName,
      pathHint: line,
    });
    pendingArtist = '';
    pendingTitle = '';
  }
  return out;
}
