// Music Library Diagnostics, Duplicate Detection, Album/Artist Completion, Forgotten Favorites & Never-Played Explorer
// - Built on top of the shared `EnrichedLibraryTrack` & `offlineMusicDb` architecture.
// - Strictly non-destructive: NEVER modifies or deletes files in a read-only music library!
// - Optimized for single-pass O(N) execution across 100,000+ tracks.

import type { EnrichedLibraryTrack } from './musicCatalog';
import { isLosslessFormat } from './musicCatalog';
import { createArtistAttribution, type ArtistAttribution } from './musicArtistAttribution';
import type { ArtistShare } from './musicArtistCredits';
import type { NavidromeTrack } from './navidrome';
import {
  offlineMusicDb,
  type DownloadJobProgress,
  type ExcludedDuplicateRecord,
  type OfflineTrackRecord,
} from './offlineMusic';
import type { MusicForgottenFavoritesCriteria } from './types';

export const DEFAULT_FORGOTTEN_FAVORITES_CRITERIA: MusicForgottenFavoritesCriteria = {
  minRatingHalfStars: 16, // 8.0★
  minHistoricalPlays: 2,
  minDaysSinceLastPlayed: 30,
};

// --- 1. Duplicate Song Detection & Non-Destructive Exclusion ---

export type DuplicateClassification =
  | 'exact_duplicate'
  | 'remaster'
  | 'live_performance'
  | 'acoustic_version'
  | 'cover_version'
  | 'radio_edit'
  | 'remix'
  | 'demo'
  | 'alternate_recording';

export interface DuplicateTrackCandidate {
  track: NavidromeTrack;
  enriched: EnrichedLibraryTrack;
  classification: DuplicateClassification;
  classificationReason: string;
  isPreferredKeeper: boolean;
  isExcluded: boolean;
  qualityScore: number;
}

export interface DuplicateGroup {
  groupId: string;
  canonicalTitle: string;
  canonicalArtist: string;
  matchReason: 'musicbrainz_id' | 'file_hash' | 'acoust_id' | 'metadata_duration';
  hasExactDuplicates: boolean;
  classifications: DuplicateClassification[];
  candidates: DuplicateTrackCandidate[];
}

const VARIANT_PATTERNS: Array<{ kind: DuplicateClassification; label: string; re: RegExp }> = [
  { kind: 'live_performance', label: 'Live recording', re: /\b(live|concert|unplugged|mtv unplugged|session|bbc session|in studio|bootleg|tour)\b/i },
  { kind: 'acoustic_version', label: 'Acoustic version', re: /\b(acoustic|stripped|piano version|solo version|unplugged)\b/i },
  { kind: 'remaster', label: 'Remaster / Anniversary edition', re: /\b(remaster(?:ed)?|anniversary|deluxe|expanded|reissue|20\d\d mix|19\d\d mix|mono mix|stereo mix)\b/i },
  { kind: 'radio_edit', label: 'Radio / Single edit', re: /\b(radio edit|single version|single edit|short version|clean edit|explicit edit|album edit)\b/i },
  { kind: 'remix', label: 'Remix / Club mix', re: /\b(remix|club mix|extended mix|dub mix|vip mix|rework|mashup|edit by)\b/i },
  { kind: 'demo', label: 'Demo / Outtake', re: /\b(demo|outtake|rough mix|early version|rehearsal|work tape)\b/i },
  { kind: 'cover_version', label: 'Cover / Tribute', re: /\b(cover|tribute|karaoke|instrumental cover|originally by)\b/i },
  { kind: 'alternate_recording', label: 'Alternate take / Version', re: /\b(alternate|alt\.?\s*take|take\s*\d+|version\s*\d+|bonus track|re-recorded|taylor'?s version|rerecorded)\b/i },
];

function stripVariantQualifiers(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/\(([^)]*)\)|\[([^\]]*)\]/g, (full, p1, p2) => {
      const inner = String(p1 || p2 || '');
      if (VARIANT_PATTERNS.some((v) => v.re.test(inner)) || /\bfeat\.?|ft\.?|bonus|disc\s*\d|cd\s*\d/i.test(inner)) {
        return ' ';
      }
      return full;
    })
    .replace(/\s*[-–—]\s*(remaster(?:ed)?|live|acoustic|radio edit|single version|demo|remix|bonus track|alternate|mono|stereo).*$/i, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeArtistCore(raw?: string): string {
  return (raw || '')
    .toLowerCase()
    .replace(/^the\s+/i, '')
    .replace(/\s+(feat\.?|ft\.?|featuring|with|&|and)\s+.*$/i, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function detectTrackVariantKind(track: NavidromeTrack): { kind: DuplicateClassification | null; reason: string } {
  const hay = `${track.title || ''} ${track.album || ''} ${track.comment || ''}`;
  for (const pat of VARIANT_PATTERNS) {
    if (pat.re.test(hay)) {
      return { kind: pat.kind, reason: pat.label };
    }
  }
  return { kind: null, reason: '' };
}

function computeAudioQualityScore(item: EnrichedLibraryTrack): number {
  const t = item.track;
  let score = 0;
  if (isLosslessFormat(t.suffix)) score += 10_000;
  score += (t.bitDepth ?? 16) * 200;
  score += Math.min(192_000, t.samplingRate ?? 44_100) / 100;
  score += Math.min(2000, t.bitRate ?? 0);
  score += item.ratingHalfStars * 10;
  score += Math.min(500, item.playCount * 5);
  if (item.offline) score += 25;
  return score;
}

export function detectDuplicateTracks(
  enrichedTracks: EnrichedLibraryTrack[],
  excludedTrackIds: ReadonlySet<string> = new Set()
): DuplicateGroup[] {
  const groups = new Map<string, { reason: DuplicateGroup['matchReason']; items: EnrichedLibraryTrack[] }>();
  const assignedTrackIds = new Set<string>();

  const addToBucket = (key: string, reason: DuplicateGroup['matchReason'], item: EnrichedLibraryTrack) => {
    let bucket = groups.get(key);
    if (!bucket) {
      bucket = { reason, items: [] };
      groups.set(key, bucket);
    }
    bucket.items.push(item);
  };

  // Pass 1: Strong identifiers (file hash, AcoustID, MusicBrainz recording ID)
  const byHash = new Map<string, EnrichedLibraryTrack[]>();
  const byAcoust = new Map<string, EnrichedLibraryTrack[]>();
  const byMbid = new Map<string, EnrichedLibraryTrack[]>();

  for (const item of enrichedTracks) {
    const t = item.track;
    if (t.fileHash) {
      const k = t.fileHash.trim().toLowerCase();
      if (k) (byHash.get(k) ?? byHash.set(k, []).get(k)!).push(item);
    }
    if (t.acoustId) {
      const k = t.acoustId.trim().toLowerCase();
      if (k) (byAcoust.get(k) ?? byAcoust.set(k, []).get(k)!).push(item);
    }
    if (t.musicBrainzId) {
      const k = t.musicBrainzId.trim().toLowerCase();
      if (k) (byMbid.get(k) ?? byMbid.set(k, []).get(k)!).push(item);
    }
  }

  for (const [k, list] of byHash.entries()) {
    if (list.length > 1) {
      for (const it of list) {
        addToBucket(`hash:${k}`, 'file_hash', it);
        assignedTrackIds.add(it.track.id);
      }
    }
  }
  for (const [k, list] of byAcoust.entries()) {
    const remaining = list.filter((x) => !assignedTrackIds.has(x.track.id));
    if (remaining.length > 1) {
      for (const it of remaining) {
        addToBucket(`acoust:${k}`, 'acoust_id', it);
        assignedTrackIds.add(it.track.id);
      }
    }
  }
  for (const [k, list] of byMbid.entries()) {
    const remaining = list.filter((x) => !assignedTrackIds.has(x.track.id));
    if (remaining.length > 1) {
      for (const it of remaining) {
        addToBucket(`mbid:${k}`, 'musicbrainz_id', it);
        assignedTrackIds.add(it.track.id);
      }
    }
  }

  // Pass 2: Canonical title + core artist grouping (handles remasters, live, acoustic, covers, radio edits & exact metadata duplicates)
  const byMeta = new Map<string, EnrichedLibraryTrack[]>();
  for (const item of enrichedTracks) {
    if (assignedTrackIds.has(item.track.id)) continue;
    const baseTitle = stripVariantQualifiers(item.track.title || '');
    const baseArtist = normalizeArtistCore(item.track.artist || item.track.albumArtist || '');
    if (!baseTitle) continue;
    const metaKey = `${baseTitle}::${baseArtist}`;
    (byMeta.get(metaKey) ?? byMeta.set(metaKey, []).get(metaKey)!).push(item);
  }

  // Also detect cover versions (same cleaned title + different artist + explicit cover marker or similar duration >= 90s)
  const byTitleOnly = new Map<string, EnrichedLibraryTrack[]>();
  for (const item of enrichedTracks) {
    if (assignedTrackIds.has(item.track.id)) continue;
    const baseTitle = stripVariantQualifiers(item.track.title || '');
    if (baseTitle.length < 4) continue;
    const variant = detectTrackVariantKind(item.track);
    if (variant.kind === 'cover_version') {
      (byTitleOnly.get(baseTitle) ?? byTitleOnly.set(baseTitle, []).get(baseTitle)!).push(item);
    }
  }

  for (const [metaKey, list] of byMeta.entries()) {
    if (list.length > 1) {
      for (const it of list) {
        addToBucket(`meta:${metaKey}`, 'metadata_duration', it);
      }
    } else if (list.length === 1) {
      const baseTitle = metaKey.split('::')[0];
      const covers = byTitleOnly.get(baseTitle);
      if (covers?.length && !covers.some((c) => c.track.id === list[0].track.id)) {
        addToBucket(`cover:${baseTitle}`, 'metadata_duration', list[0]);
        for (const c of covers) addToBucket(`cover:${baseTitle}`, 'metadata_duration', c);
      }
    }
  }

  const out: DuplicateGroup[] = [];

  for (const [groupId, bucket] of groups.entries()) {
    // Deduplicate items inside a bucket by track.id
    const uniqueItems = Array.from(new Map(bucket.items.map((x) => [x.track.id, x])).values());
    if (uniqueItems.length < 2) continue;

    // Sort highest quality / rating first so preferred keeper is index 0
    const scored = uniqueItems
      .map((enriched) => ({ enriched, qualityScore: computeAudioQualityScore(enriched) }))
      .sort((a, b) => b.qualityScore - a.qualityScore);

    const anchor = scored[0].enriched.track;
    const anchorArtistCore = normalizeArtistCore(anchor.artist);
    const anchorDur = anchor.durationSec || 0;

    let hasExact = false;
    const clsSet = new Set<DuplicateClassification>();

    const candidates: DuplicateTrackCandidate[] = scored.map(({ enriched, qualityScore }, idx) => {
      const t = enriched.track;
      const variant = detectTrackVariantKind(t);
      const durDiff = Math.abs((t.durationSec || 0) - anchorDur);
      const sameArtist = normalizeArtistCore(t.artist) === anchorArtistCore;
      let classification: DuplicateClassification;
      let classificationReason: string;

      if (bucket.reason === 'file_hash') {
        classification = 'exact_duplicate';
        classificationReason = 'Identical file hash';
      } else if (!sameArtist) {
        classification = 'cover_version';
        classificationReason = variant.reason || 'Different performing artist (likely cover)';
      } else if (variant.kind) {
        classification = variant.kind;
        classificationReason = variant.reason;
      } else if (bucket.reason === 'acoust_id' || bucket.reason === 'musicbrainz_id') {
        classification = durDiff <= 4 ? 'exact_duplicate' : 'alternate_recording';
        classificationReason =
          classification === 'exact_duplicate'
            ? `Matching ${bucket.reason === 'acoust_id' ? 'AcoustID' : 'MusicBrainz ID'} (±${durDiff}s)`
            : `Matching ID with ${durDiff}s duration difference`;
      } else if (durDiff <= 3) {
        classification = 'exact_duplicate';
        classificationReason = `Same title, artist & duration (±${durDiff}s)`;
      } else if (durDiff <= 15) {
        classification = 'radio_edit';
        classificationReason = `Duration differs by ${durDiff}s (likely edit or remaster)`;
      } else {
        classification = 'alternate_recording';
        classificationReason = `Duration differs by ${durDiff}s (alternate version/recording)`;
      }

      if (idx > 0 && classification === 'exact_duplicate') hasExact = true;
      clsSet.add(classification);

      return {
        track: t,
        enriched,
        classification,
        classificationReason,
        isPreferredKeeper: idx === 0,
        isExcluded: excludedTrackIds.has(t.id),
        qualityScore,
      };
    });

    if (candidates.filter((c) => c.classification === 'exact_duplicate').length >= 2) {
      hasExact = true;
    }

    out.push({
      groupId,
      canonicalTitle: anchor.title,
      canonicalArtist: anchor.artist,
      matchReason: bucket.reason,
      hasExactDuplicates: hasExact,
      classifications: Array.from(clsSet),
      candidates,
    });
  }

  return out.sort((a, b) => Number(b.hasExactDuplicates) - Number(a.hasExactDuplicates) || b.candidates.length - a.candidates.length);
}

export async function loadExcludedDuplicateIds(profileScope: string): Promise<Set<string>> {
  const rows = await offlineMusicDb.excludedDuplicates.where('profileScope').equals(profileScope).toArray();
  return new Set(rows.map((r) => r.trackId));
}

/**
 * Prompt 2.1: excluded duplicates as `serverId:trackId` keys. Shuffle uses these so a distinct track on another
 * server that happens to share a server-local ID is never excluded with the duplicate.
 */
export async function loadExcludedDuplicateKeys(profileScope: string): Promise<Set<string>> {
  const rows = await offlineMusicDb.excludedDuplicates.where('profileScope').equals(profileScope).toArray();
  return new Set(rows.map((r) => `${r.serverId ?? ''}:${r.trackId}`));
}

export async function setDuplicateExcluded(
  profileScope: string,
  track: Pick<NavidromeTrack, 'serverId' | 'id'>,
  groupId: string,
  excluded: boolean,
  reason?: string
): Promise<void> {
  const key = `${profileScope}:${track.serverId}:${track.id}`;
  if (excluded) {
    const rec: ExcludedDuplicateRecord = {
      key,
      profileScope,
      serverId: track.serverId,
      trackId: track.id,
      groupId,
      reason,
      excludedAt: new Date().toISOString(),
    };
    await offlineMusicDb.excludedDuplicates.put(rec);
  } else {
    await offlineMusicDb.excludedDuplicates.delete(key);
  }
}

export async function excludeNonPreferredDuplicatesInGroups(
  profileScope: string,
  groups: DuplicateGroup[],
  exactOnly = true
): Promise<number> {
  const toPut: ExcludedDuplicateRecord[] = [];
  const now = new Date().toISOString();
  for (const g of groups) {
    for (const c of g.candidates) {
      if (c.isPreferredKeeper) continue;
      if (exactOnly && c.classification !== 'exact_duplicate') continue;
      toPut.push({
        key: `${profileScope}:${c.track.serverId}:${c.track.id}`,
        profileScope,
        serverId: c.track.serverId,
        trackId: c.track.id,
        groupId: g.groupId,
        reason: c.classificationReason,
        excludedAt: now,
      });
    }
  }
  if (toPut.length) await offlineMusicDb.excludedDuplicates.bulkPut(toPut);
  return toPut.length;
}

// --- 2. Forgotten Favorites (Configurable) ---

export function getForgottenFavorites(
  enrichedTracks: EnrichedLibraryTrack[],
  criteria: Partial<MusicForgottenFavoritesCriteria> = {}
): EnrichedLibraryTrack[] {
  const c: MusicForgottenFavoritesCriteria = {
    ...DEFAULT_FORGOTTEN_FAVORITES_CRITERIA,
    ...criteria,
  };
  return enrichedTracks
    .filter((item) => {
      const meetsRating = item.ratingHalfStars >= c.minRatingHalfStars || (c.minRatingHalfStars <= 16 && Boolean(item.track.starred));
      if (!meetsRating) return false;
      const historicalPlays = Math.max(item.measuredPlays, item.importedNavidromePlays);
      if (historicalPlays < c.minHistoricalPlays) return false;
      const daysAgo = item.daysSinceLastPlayed;
      // If played before Planaday tracked timestamps (null) OR older than threshold
      return daysAgo === null || daysAgo >= c.minDaysSinceLastPlayed;
    })
    .sort((a, b) => {
      const da = a.daysSinceLastPlayed ?? 9999;
      const db = b.daysSinceLastPlayed ?? 9999;
      return b.ratingHalfStars - a.ratingHalfStars || db - da;
    });
}

// --- 3. Album & Artist Completion Tracking ---

export interface AlbumCompletionRow {
  albumKey: string;
  albumId?: string;
  serverId: string;
  albumName: string;
  artistName: string;
  year?: number;
  genre?: string;
  coverArt?: string;
  totalTracks: number;
  tracksStarted: number;
  tracksCompleted: number;
  tracksRated: number;
  tracksNeverPlayed: number;
  avgCompletionPct: number;
  avgRatingHalfStars: number;
  totalListenedSec: number;
  explorationPct: number; // % of album tracks started or completed
  completionPct: number;  // % of album tracks completed
  tracks: EnrichedLibraryTrack[];
  unheardTracks: EnrichedLibraryTrack[];
  incompleteTracks: EnrichedLibraryTrack[];
}

export interface ArtistCompletionRow {
  artistKey: string;
  artistId?: string;
  serverId: string;
  artistName: string;
  totalAlbums: number;
  completedAlbums: number;
  totalTracks: number;
  tracksStarted: number;
  tracksCompleted: number;
  tracksRated: number;
  tracksNeverPlayed: number;
  avgCompletionPct: number;
  avgRatingHalfStars: number;
  totalListenedSec: number;
  explorationPct: number;
  completionPct: number;
  tracks: EnrichedLibraryTrack[];
  unheardTracks: EnrichedLibraryTrack[];
  incompleteTracks: EnrichedLibraryTrack[];
}

export function computeAlbumCompletion(enrichedTracks: EnrichedLibraryTrack[]): AlbumCompletionRow[] {
  const byAlbum = new Map<string, EnrichedLibraryTrack[]>();
  for (const item of enrichedTracks) {
    const key = `${item.track.serverId}:${item.track.albumId || `${item.track.albumArtist || item.track.artist}::${item.track.album}`.toLowerCase()}`;
    (byAlbum.get(key) ?? byAlbum.set(key, []).get(key)!).push(item);
  }

  const rows: AlbumCompletionRow[] = [];
  for (const [albumKey, items] of byAlbum.entries()) {
    const sorted = [...items].sort((a, b) => (a.track.discNumber ?? 1) - (b.track.discNumber ?? 1) || (a.track.track ?? 999) - (b.track.track ?? 999));
    const first = sorted[0].track;
    let started = 0;
    let completed = 0;
    let rated = 0;
    let ratingSum = 0;
    let completionSum = 0;
    let listenedSec = 0;
    const unheardTracks: EnrichedLibraryTrack[] = [];
    const incompleteTracks: EnrichedLibraryTrack[] = [];

    for (const it of sorted) {
      const hasAnyPlay = it.measuredPlays > 0 || it.totalListeningSec > 0 || it.completedPlays > 0 || it.skipCount > 0;
      if (hasAnyPlay) started++;
      else unheardTracks.push(it);
      if (it.completedPlays > 0) completed++;
      else incompleteTracks.push(it);
      if (it.ratingHalfStars > 0) {
        rated++;
        ratingSum += it.ratingHalfStars;
      }
      completionSum += it.avgCompletionPct;
      listenedSec += it.totalListeningSec;
    }

    const total = sorted.length;
    rows.push({
      albumKey,
      albumId: first.albumId,
      serverId: first.serverId,
      albumName: first.album || 'Unknown Album',
      artistName: first.albumArtist || first.artist || 'Unknown Artist',
      year: first.year,
      genre: first.genre,
      coverArt: first.coverArt,
      totalTracks: total,
      tracksStarted: started,
      tracksCompleted: completed,
      tracksRated: rated,
      tracksNeverPlayed: total - started,
      avgCompletionPct: total > 0 ? Math.round((completionSum / total) * 10) / 10 : 0,
      avgRatingHalfStars: rated > 0 ? Math.round((ratingSum / rated) * 10) / 10 : 0,
      totalListenedSec: Math.round(listenedSec),
      explorationPct: total > 0 ? Math.round((started / total) * 1000) / 10 : 0,
      completionPct: total > 0 ? Math.round((completed / total) * 1000) / 10 : 0,
      tracks: sorted,
      unheardTracks,
      incompleteTracks,
    });
  }

  return rows.sort((a, b) => b.totalListenedSec - a.totalListenedSec || b.explorationPct - a.explorationPct || a.albumName.localeCompare(b.albumName));
}

export function computeArtistCompletion(enrichedTracks: EnrichedLibraryTrack[], attribution: ArtistAttribution = createArtistAttribution()): ArtistCompletionRow[] {
  const albums = computeAlbumCompletion(enrichedTracks);
  const albumStatsByArtist = new Map<string, { total: number; completed: number }>();
  for (const al of albums) {
    const k = al.artistName.toLowerCase();
    const cur = albumStatsByArtist.get(k) ?? { total: 0, completed: 0 };
    cur.total++;
    if (al.totalTracks > 0 && al.tracksCompleted === al.totalTracks) cur.completed++;
    albumStatsByArtist.set(k, cur);
  }

  const byArtist = new Map<string, { artist: ArtistShare; items: Map<string, { item: EnrichedLibraryTrack; weight: number }> }>();
  for (const item of enrichedTracks) {
    for (const artist of attribution.shares(item.track)) {
      const group = byArtist.get(artist.key) ?? { artist, items: new Map() };
      group.items.set(JSON.stringify([item.track.serverId, item.track.id]), { item, weight: artist.weight });
      byArtist.set(artist.key, group);
    }
  }

  const rows: ArtistCompletionRow[] = [];
  for (const [artistKey, group] of byArtist.entries()) {
    const items = [...group.items.values()].map(({ item }) => item);
    const first = items[0].track;
    let started = 0;
    let completed = 0;
    let rated = 0;
    let ratingSum = 0;
    let completionSum = 0;
    let listenedSec = 0;
    const unheardTracks: EnrichedLibraryTrack[] = [];
    const incompleteTracks: EnrichedLibraryTrack[] = [];

    for (const { item: it, weight } of group.items.values()) {
      const hasAnyPlay = it.measuredPlays > 0 || it.totalListeningSec > 0 || it.completedPlays > 0 || it.skipCount > 0;
      if (hasAnyPlay) started++;
      else unheardTracks.push(it);
      if (it.completedPlays > 0) completed++;
      else incompleteTracks.push(it);
      if (it.ratingHalfStars > 0) {
        rated++;
        ratingSum += it.ratingHalfStars;
      }
      completionSum += it.avgCompletionPct;
      listenedSec += it.totalListeningSec * weight;
    }

    const total = items.length;
    const albInfo = albumStatsByArtist.get(group.artist.label.toLowerCase()) ?? { total: 0, completed: 0 };

    rows.push({
      artistKey,
      artistId: group.artist.entityId,
      serverId: first.serverId,
      artistName: group.artist.label,
      totalAlbums: albInfo.total,
      completedAlbums: albInfo.completed,
      totalTracks: total,
      tracksStarted: started,
      tracksCompleted: completed,
      tracksRated: rated,
      tracksNeverPlayed: total - started,
      avgCompletionPct: total > 0 ? Math.round((completionSum / total) * 10) / 10 : 0,
      avgRatingHalfStars: rated > 0 ? Math.round((ratingSum / rated) * 10) / 10 : 0,
      totalListenedSec: listenedSec,
      explorationPct: total > 0 ? Math.round((started / total) * 1000) / 10 : 0,
      completionPct: total > 0 ? Math.round((completed / total) * 1000) / 10 : 0,
      tracks: items,
      unheardTracks,
      incompleteTracks,
    });
  }

  return rows.sort((a, b) => b.totalListenedSec - a.totalListenedSec || b.totalTracks - a.totalTracks);
}

// --- 4. Never-Played Music Breakdown (Distinguishing Confirmed vs Unknown Pre-Planaday History) ---

export interface NeverPlayedBreakdown {
  confirmedNeverPlayedSongs: EnrichedLibraryTrack[];        // 0 Planaday plays AND 0 imported Navidrome plays
  unknownPrePlanadaySongs: EnrichedLibraryTrack[];          // 0 Planaday plays, but Navidrome reports prior plays
  neverPlayedAlbums: AlbumCompletionRow[];
  partiallyExploredAlbums: AlbumCompletionRow[];
  unfinishedAlbums: AlbumCompletionRow[];
  neverPlayedArtists: ArtistCompletionRow[];
  unexploredArtists: ArtistCompletionRow[];
  recentlyAddedUnheardSongs: EnrichedLibraryTrack[];
  unratedSongs: EnrichedLibraryTrack[];
}

export function getNeverPlayedBreakdown(
  enrichedTracks: EnrichedLibraryTrack[],
  recentDays = 60,
  nowMs = Date.now(),
  attribution?: ArtistAttribution,
): NeverPlayedBreakdown {
  const cutoffMs = nowMs - recentDays * 86_400_000;
  const confirmedNeverPlayedSongs: EnrichedLibraryTrack[] = [];
  const unknownPrePlanadaySongs: EnrichedLibraryTrack[] = [];
  const recentlyAddedUnheardSongs: EnrichedLibraryTrack[] = [];
  const unratedSongs: EnrichedLibraryTrack[] = [];

  for (const item of enrichedTracks) {
    const planadayUnheard = item.measuredPlays === 0 && item.totalListeningSec === 0 && item.completedPlays === 0;
    if (planadayUnheard) {
      if (item.importedNavidromePlays === 0) {
        confirmedNeverPlayedSongs.push(item);
        if (item.dateAddedMs >= cutoffMs) {
          recentlyAddedUnheardSongs.push(item);
        }
      } else {
        unknownPrePlanadaySongs.push(item);
      }
    }
    if (item.ratingHalfStars === 0) {
      unratedSongs.push(item);
    }
  }

  recentlyAddedUnheardSongs.sort((a, b) => b.dateAddedMs - a.dateAddedMs);

  const albumRows = computeAlbumCompletion(enrichedTracks);
  const artistRows = computeArtistCompletion(enrichedTracks, attribution);

  const neverPlayedAlbums = albumRows.filter((a) => a.tracksStarted === 0);
  const partiallyExploredAlbums = albumRows.filter((a) => a.tracksStarted > 0 && a.tracksCompleted < a.totalTracks);
  const unfinishedAlbums = albumRows.filter((a) => a.tracksCompleted < a.totalTracks && a.totalTracks >= 2);
  const neverPlayedArtists = artistRows.filter((a) => a.tracksStarted === 0);
  const unexploredArtists = artistRows.filter((a) => a.explorationPct < 25 && a.totalTracks >= 2);

  return {
    confirmedNeverPlayedSongs,
    unknownPrePlanadaySongs,
    neverPlayedAlbums,
    partiallyExploredAlbums,
    unfinishedAlbums,
    neverPlayedArtists,
    unexploredArtists,
    recentlyAddedUnheardSongs,
    unratedSongs,
  };
}

// --- 5. Comprehensive Music Library Health Diagnostics (All 16 Categories) ---

export type LibraryHealthIssueCategory =
  | 'missing_artwork'
  | 'missing_artist'
  | 'missing_album'
  | 'missing_track_number'
  | 'missing_year'
  | 'missing_genre'
  | 'inconsistent_artist_name'
  | 'inconsistent_album_name'
  | 'incomplete_album'
  | 'potential_duplicate'
  | 'invalid_duration'
  | 'unsupported_format'
  | 'unavailable_file'
  | 'failed_download'
  | 'inconsistent_metadata'
  | 'low_audio_quality';

export interface LibraryHealthIssue {
  id: string;
  category: LibraryHealthIssueCategory;
  severity: 'error' | 'warning' | 'info';
  title: string;
  artist: string;
  album: string;
  trackId?: string;
  serverId?: string;
  details: string;
  suggestedCorrection: string;
}

export interface LibraryHealthReport {
  scannedTracks: number;
  totalIssues: number;
  healthScorePct: number; // 0..100
  countsByCategory: Record<LibraryHealthIssueCategory, number>;
  issues: LibraryHealthIssue[];
  duplicateGroupsCount: number;
  exactDuplicateGroupsCount: number;
}

const SUPPORTED_AUDIO_FORMATS = new Set([
  'mp3', 'flac', 'ogg', 'oga', 'opus', 'm4a', 'aac', 'wav', 'webm', 'alac', 'aiff', 'aif', 'mp4',
]);

export function buildLibraryHealthReport(
  enrichedTracks: EnrichedLibraryTrack[],
  opts: {
    offlineRecords?: OfflineTrackRecord[];
    downloadJobs?: DownloadJobProgress[];
    excludedDuplicateIds?: ReadonlySet<string>;
  } = {}
): LibraryHealthReport {
  const issues: LibraryHealthIssue[] = [];
  const counts: Record<LibraryHealthIssueCategory, number> = {
    missing_artwork: 0,
    missing_artist: 0,
    missing_album: 0,
    missing_track_number: 0,
    missing_year: 0,
    missing_genre: 0,
    inconsistent_artist_name: 0,
    inconsistent_album_name: 0,
    incomplete_album: 0,
    potential_duplicate: 0,
    invalid_duration: 0,
    unsupported_format: 0,
    unavailable_file: 0,
    failed_download: 0,
    inconsistent_metadata: 0,
    low_audio_quality: 0,
  };

  const pushIssue = (issue: LibraryHealthIssue) => {
    counts[issue.category]++;
    issues.push(issue);
  };

  // Normalization maps to detect artist/album naming inconsistencies & album completeness in O(N)
  const artistVariants = new Map<string, Set<string>>();
  const albumVariants = new Map<string, Set<string>>();
  const albumGroups = new Map<string, {
    album: string;
    artist: string;
    serverId: string;
    tracks: NavidromeTrack[];
    years: Set<number>;
    genres: Set<string>;
    albumArtists: Set<string>;
  }>();

  for (const item of enrichedTracks) {
    const t = item.track;
    const rawArtist = (t.artist || '').trim();
    const rawAlbum = (t.album || '').trim();

    if (!t.coverArt) {
      pushIssue({
        id: `art:${t.id}`,
        category: 'missing_artwork',
        severity: 'info',
        title: t.title,
        artist: rawArtist || 'Unknown Artist',
        album: rawAlbum || 'Unknown Album',
        trackId: t.id,
        serverId: t.serverId,
        details: 'No coverArt ID attached in Navidrome metadata.',
        suggestedCorrection: 'Embed folder.jpg / cover.jpg in album folder and trigger a Navidrome rescan.',
      });
    }

    if (!rawArtist || /^unknown artist$/i.test(rawArtist)) {
      pushIssue({
        id: `artist:${t.id}`,
        category: 'missing_artist',
        severity: 'warning',
        title: t.title,
        artist: rawArtist || '(Missing)',
        album: rawAlbum || 'Unknown Album',
        trackId: t.id,
        serverId: t.serverId,
        details: 'Missing or placeholder artist tag.',
        suggestedCorrection: 'Tag ARTIST and ALBUMARTIST in MusicBrainz Picard or Mp3tag, then rescan Navidrome.',
      });
    } else {
      const normA = rawArtist.toLowerCase().replace(/^the\s+/i, '').replace(/[^a-z0-9]/g, '');
      if (normA) (artistVariants.get(normA) ?? artistVariants.set(normA, new Set()).get(normA)!).add(rawArtist);
    }

    if (!rawAlbum || /^unknown album$/i.test(rawAlbum)) {
      pushIssue({
        id: `album:${t.id}`,
        category: 'missing_album',
        severity: 'warning',
        title: t.title,
        artist: rawArtist || 'Unknown Artist',
        album: rawAlbum || '(Missing)',
        trackId: t.id,
        serverId: t.serverId,
        details: 'Missing or placeholder album title.',
        suggestedCorrection: 'Populate the ALBUM tag (or "[Single]") in your tagging tool and rescan.',
      });
    } else {
      const normAl = rawAlbum.toLowerCase().replace(/[^a-z0-9]/g, '');
      if (normAl) (albumVariants.get(normAl) ?? albumVariants.set(normAl, new Set()).get(normAl)!).add(rawAlbum);
    }

    if (!t.track || t.track <= 0) {
      pushIssue({
        id: `trk:${t.id}`,
        category: 'missing_track_number',
        severity: 'info',
        title: t.title,
        artist: rawArtist || 'Unknown Artist',
        album: rawAlbum || 'Unknown Album',
        trackId: t.id,
        serverId: t.serverId,
        details: 'Track number tag is missing or 0.',
        suggestedCorrection: 'Assign TRACKNUMBER (and DISCNUMBER for multi-disc sets) so album playback order is exact.',
      });
    }

    if (!t.year || t.year < 1850 || t.year > new Date().getFullYear() + 2) {
      pushIssue({
        id: `yr:${t.id}`,
        category: 'missing_year',
        severity: 'info',
        title: t.title,
        artist: rawArtist || 'Unknown Artist',
        album: rawAlbum || 'Unknown Album',
        trackId: t.id,
        serverId: t.serverId,
        details: t.year ? `Suspicious release year (${t.year}).` : 'Missing release year tag.',
        suggestedCorrection: 'Add a 4-digit release YEAR/DATE tag for accurate Decade charts and Smart Playlists.',
      });
    }

    if (!t.genre || !t.genre.trim()) {
      pushIssue({
        id: `gn:${t.id}`,
        category: 'missing_genre',
        severity: 'info',
        title: t.title,
        artist: rawArtist || 'Unknown Artist',
        album: rawAlbum || 'Unknown Album',
        trackId: t.id,
        serverId: t.serverId,
        details: 'No genre tag present.',
        suggestedCorrection: 'Tag a primary GENRE so Genre Radio, Genre Rankings, and Smart Playlists include this track.',
      });
    }

    if (!t.durationSec || t.durationSec <= 0 || t.durationSec > 36_000) {
      pushIssue({
        id: `dur:${t.id}`,
        category: 'invalid_duration',
        severity: 'error',
        title: t.title,
        artist: rawArtist || 'Unknown Artist',
        album: rawAlbum || 'Unknown Album',
        trackId: t.id,
        serverId: t.serverId,
        details: `Invalid or missing duration (${t.durationSec ?? 0}s).`,
        suggestedCorrection: 'Verify audio file header integrity with ffmpeg/flac -t and re-index in Navidrome.',
      });
    }

    const fmt = (t.suffix || '').trim().toLowerCase();
    if (fmt && !SUPPORTED_AUDIO_FORMATS.has(fmt)) {
      pushIssue({
        id: `fmt:${t.id}`,
        category: 'unsupported_format',
        severity: 'warning',
        title: t.title,
        artist: rawArtist || 'Unknown Artist',
        album: rawAlbum || 'Unknown Album',
        trackId: t.id,
        serverId: t.serverId,
        details: `Format ".${fmt}" may require server transcoding on Android or browsers.`,
        suggestedCorrection: 'Enable Navidrome transcoding or convert archive copy to FLAC/Opus/MP3.',
      });
    }

    if (!t.id || (t.sizeBytes !== undefined && t.sizeBytes <= 0)) {
      pushIssue({
        id: `unavail:${t.id || t.title}`,
        category: 'unavailable_file',
        severity: 'error',
        title: t.title,
        artist: rawArtist || 'Unknown Artist',
        album: rawAlbum || 'Unknown Album',
        trackId: t.id,
        serverId: t.serverId,
        details: 'Track reports 0-byte size or missing identifier.',
        suggestedCorrection: 'Confirm the audio file is readable on storage and run a full Navidrome scan.',
      });
    }

    // Low audio quality check (lossy < 128 kbps or sample rate < 32 kHz)
    if (!isLosslessFormat(fmt) && ((t.bitRate && t.bitRate > 0 && t.bitRate < 128) || (t.samplingRate && t.samplingRate > 0 && t.samplingRate < 32_000))) {
      pushIssue({
        id: `lowq:${t.id}`,
        category: 'low_audio_quality',
        severity: 'warning',
        title: t.title,
        artist: rawArtist || 'Unknown Artist',
        album: rawAlbum || 'Unknown Album',
        trackId: t.id,
        serverId: t.serverId,
        details: `Low audio quality detected (${t.bitRate ? `${t.bitRate} kbps` : ''}${t.samplingRate ? ` / ${(t.samplingRate / 1000).toFixed(1)} kHz` : ''}).`,
        suggestedCorrection: 'Replace with a higher-bitrate (256–320 kbps) or lossless FLAC copy if available.',
      });
    }

    // Group by album for completeness & metadata consistency checks
    if (rawAlbum && !/^unknown album$/i.test(rawAlbum)) {
      const albKey = `${t.serverId}:${t.albumId || `${(t.albumArtist || rawArtist).toLowerCase()}::${rawAlbum.toLowerCase()}`}`;
      let grp = albumGroups.get(albKey);
      if (!grp) {
        grp = {
          album: rawAlbum,
          artist: t.albumArtist || rawArtist || 'Unknown Artist',
          serverId: t.serverId,
          tracks: [],
          years: new Set(),
          genres: new Set(),
          albumArtists: new Set(),
        };
        albumGroups.set(albKey, grp);
      }
      grp.tracks.push(t);
      if (t.year && t.year > 1850) grp.years.add(t.year);
      if (t.genre?.trim()) grp.genres.add(t.genre.trim());
      if ((t.albumArtist || rawArtist).trim()) grp.albumArtists.add((t.albumArtist || rawArtist).trim());
    }
  }

  // Inconsistent artist names
  for (const [normKey, variants] of artistVariants.entries()) {
    if (variants.size > 1) {
      const list = Array.from(variants);
      pushIssue({
        id: `inc_artist:${normKey}`,
        category: 'inconsistent_artist_name',
        severity: 'warning',
        title: `${variants.size} Artist Spelling Variants`,
        artist: list[0],
        album: 'Multiple Albums',
        details: `Found variants: ${list.slice(0, 4).join(' vs ')}`,
        suggestedCorrection: `Standardize ARTIST / ALBUMARTIST tags to "${list[0]}" across matching files.`,
      });
    }
  }

  // Inconsistent album names
  for (const [normKey, variants] of albumVariants.entries()) {
    if (variants.size > 1) {
      const list = Array.from(variants);
      pushIssue({
        id: `inc_album:${normKey}`,
        category: 'inconsistent_album_name',
        severity: 'warning',
        title: `${variants.size} Album Title Variants`,
        artist: 'Library-Wide',
        album: list[0],
        details: `Found variants: ${list.slice(0, 4).join(' vs ')}`,
        suggestedCorrection: `Unify the ALBUM tag to "${list[0]}" so tracks group under one album.`,
      });
    }
  }

  // Incomplete albums & inconsistent album-level metadata
  for (const [albKey, grp] of albumGroups.entries()) {
    // Check per-disc track sequence gaps (reliable when >= 3 tracks present with track numbers)
    const byDisc = new Map<number, number[]>();
    for (const tr of grp.tracks) {
      if (tr.track && tr.track > 0) {
        const disc = tr.discNumber ?? 1;
        (byDisc.get(disc) ?? byDisc.set(disc, []).get(disc)!).push(tr.track);
      }
    }
    for (const [disc, nums] of byDisc.entries()) {
      if (nums.length < 3) continue;
      const uniq = Array.from(new Set(nums)).sort((a, b) => a - b);
      const maxTrk = uniq[uniq.length - 1];
      if (maxTrk <= 60) {
        const missing: number[] = [];
        const set = new Set(uniq);
        for (let n = 1; n <= maxTrk; n++) {
          if (!set.has(n)) missing.push(n);
        }
        if (missing.length > 0 && missing.length <= 15) {
          pushIssue({
            id: `incomp:${albKey}:d${disc}`,
            category: 'incomplete_album',
            severity: 'warning',
            title: `${grp.album} (Disc ${disc})`,
            artist: grp.artist,
            album: grp.album,
            serverId: grp.serverId,
            details: `Missing track number(s): ${missing.slice(0, 8).join(', ')}${missing.length > 8 ? '…' : ''} out of ${maxTrk}.`,
            suggestedCorrection: 'Check whether tracks were skipped during rip/transfer or misnumbered across discs.',
          });
        }
      }
    }

    if (grp.years.size > 1 || grp.albumArtists.size > 3) {
      pushIssue({
        id: `inc_meta:${albKey}`,
        category: 'inconsistent_metadata',
        severity: 'info',
        title: grp.album,
        artist: grp.artist,
        album: grp.album,
        serverId: grp.serverId,
        details: [
          grp.years.size > 1 ? `Multiple release years: ${Array.from(grp.years).join(', ')}` : '',
          grp.albumArtists.size > 3 ? `Split across ${grp.albumArtists.size} album artists` : '',
        ].filter(Boolean).join(' · '),
        suggestedCorrection: 'Align ALBUMARTIST (e.g., "Various Artists" for compilations) and release YEAR across all album tracks.',
      });
    }
  }

  // Potential duplicates
  const dupGroups = detectDuplicateTracks(enrichedTracks, opts.excludedDuplicateIds);
  for (const g of dupGroups) {
    pushIssue({
      id: `dup:${g.groupId}`,
      category: 'potential_duplicate',
      severity: g.hasExactDuplicates ? 'warning' : 'info',
      title: g.canonicalTitle,
      artist: g.canonicalArtist,
      album: g.candidates.map((c) => c.track.album).slice(0, 2).join(' / '),
      trackId: g.candidates[0]?.track.id,
      serverId: g.candidates[0]?.track.serverId,
      details: `${g.candidates.length} copies (${g.classifications.join(', ')}) matched via ${g.matchReason}.`,
      suggestedCorrection: 'Review in Duplicate Detector and exclude non-preferred copies from Shuffle & Smart Playlists (files stay untouched).',
    });
  }

  // Failed downloads & unverified offline files
  for (const job of opts.downloadJobs ?? []) {
    if (job.status === 'failed') {
      pushIssue({
        id: `dl_fail:${job.trackId}`,
        category: 'failed_download',
        severity: 'error',
        title: job.title,
        artist: job.artist,
        album: 'Offline Downloads',
        trackId: job.trackId,
        details: job.error || 'Offline download failed.',
        suggestedCorrection: 'Retry download over Wi-Fi and verify offline storage quota in Servers & Audio.',
      });
    }
  }
  for (const off of opts.offlineRecords ?? []) {
    if (!off.verified || off.sizeBytes <= 0) {
      pushIssue({
        id: `dl_unver:${off.trackId}`,
        category: 'failed_download',
        severity: 'warning',
        title: off.track.title,
        artist: off.track.artist,
        album: off.track.album,
        trackId: off.trackId,
        serverId: off.serverId,
        details: 'Offline cached track failed integrity check or is 0 bytes.',
        suggestedCorrection: 'Remove the offline cache entry and re-download the track.',
      });
    }
  }

  const severeCount = issues.filter((i) => i.severity === 'error').length * 3 + issues.filter((i) => i.severity === 'warning').length;
  const denom = Math.max(1, enrichedTracks.length);
  const penalty = Math.min(100, (severeCount / denom) * 45);
  const healthScorePct = enrichedTracks.length === 0 ? 100 : Math.max(0, Math.round((100 - penalty) * 10) / 10);

  return {
    scannedTracks: enrichedTracks.length,
    totalIssues: issues.length,
    healthScorePct,
    countsByCategory: counts,
    issues,
    duplicateGroupsCount: dupGroups.length,
    exactDuplicateGroupsCount: dupGroups.filter((g) => g.hasExactDuplicates).length,
  };
}

function csvSafe(val: unknown): string {
  let s = String(val ?? '');
  // Formula injection protection for Excel/Sheets
  if (/^[=+\-@]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function exportLibraryHealthCsv(report: LibraryHealthReport): string {
  const headers = ['Category', 'Severity', 'Title', 'Artist', 'Album', 'Details', 'Suggested Correction'];
  const lines = [headers.map(csvSafe).join(',')];
  for (const i of report.issues) {
    lines.push([i.category, i.severity, i.title, i.artist, i.album, i.details, i.suggestedCorrection].map(csvSafe).join(','));
  }
  return lines.join('\n');
}
