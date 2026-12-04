// Advanced 12-Mode Shuffle Engine for Planaday Music
// - Clearly distinguishes True Uniform Random (unbiased CSPRNG Fisher-Yates) from Weighted Intelligent Shuffle.
// - Supports No-Repeat persisted pools (tracks never repeat until the eligible scope is exhausted!).
// - Supports Artist Separation, Album Separation, Rating/Play-Count/Forgotten/Recent/Skip Weighting,
//   Balanced Discovery, and Album Shuffle (preserves disc & track order inside each album!).
// - Progressive queue window generation for massive 100,000+ track libraries without silently excluding tracks.

import type { NavidromeTrack } from './navidrome';
import { offlineMusicDb } from './offlineMusic';
import { musicRatings } from './musicRatings';
import { musicAnalytics } from './musicAnalytics';
import type { MusicShuffleMode, MusicShuffleWeights } from './types';

export interface ShuffleModeMeta {
  id: MusicShuffleMode;
  label: string;
  category: 'random' | 'intelligent';
  description: string;
}

export const SHUFFLE_MODE_CATALOG: ShuffleModeMeta[] = [
  { id: 'uniform_random', label: 'True Uniform Random', category: 'random', description: 'Unbiased Fisher-Yates randomization with zero weighting.' },
  { id: 'no_repeat', label: 'No-Repeat Pool Shuffle', category: 'random', description: 'Persisted shuffle pool: avoids repeats until every eligible track plays.' },
  { id: 'artist_separation', label: 'Artist Separation', category: 'intelligent', description: 'Randomizes while maximizing spacing between tracks by the same artist.' },
  { id: 'album_separation', label: 'Album Separation', category: 'intelligent', description: 'Randomizes while spreading tracks from the same album apart.' },
  { id: 'favor_high_rated', label: 'Favor Highly Rated', category: 'intelligent', description: 'Weighted shuffle giving higher priority to your top 10★-rated songs.' },
  { id: 'favor_less_played', label: 'Favor Less Played', category: 'intelligent', description: 'Weighted shuffle elevating lower play-count tracks from your library.' },
  { id: 'rediscover_forgotten', label: 'Rediscover Forgotten Music', category: 'intelligent', description: 'Surfaces songs you have not played in weeks or months.' },
  { id: 'favor_recent_additions', label: 'Favor Recent Additions', category: 'intelligent', description: 'Biases shuffle toward newly added albums and songs.' },
  { id: 'avoid_recently_played', label: 'Avoid Recently Played', category: 'intelligent', description: 'Deprioritizes tracks played within the past 7–14 days.' },
  { id: 'avoid_frequently_skipped', label: 'Avoid Frequently Skipped', category: 'intelligent', description: 'Reduces weight for songs with high Planaday skip percentages.' },
  { id: 'balanced_discovery', label: 'Balanced Discovery & Favorites', category: 'intelligent', description: 'Combines your configurable weights across rating, freshness, and rarity.' },
  { id: 'album_shuffle', label: 'Album Shuffle (Preserve Track Order)', category: 'random', description: 'Shuffles albums randomly while playing each album in exact disc/track order.' },
];

export const DEFAULT_SHUFFLE_WEIGHTS: MusicShuffleWeights = {
  ratingWeight: 0.45,
  lessPlayedWeight: 0.35,
  forgottenWeight: 0.3,
  recentAddWeight: 0.2,
  skipPenaltyWeight: 0.5,
  artistSeparationGap: 3,
  albumSeparationGap: 2,
};

const CRYPTO_MAX_UINT32_CHUNK = 16_384; // 65,536 bytes — Web Crypto getRandomValues per-call quota

function createSecureRandomFloatGenerator(count: number): () => number {
  const cryptoObj = globalThis.crypto;
  if (typeof cryptoObj?.getRandomValues === 'function' && count > 0) {
    const bufSize = Math.min(CRYPTO_MAX_UINT32_CHUNK, count);
    const buf = new Uint32Array(bufSize);
    let offset = bufSize;
    return () => {
      if (offset >= buf.length) {
        cryptoObj.getRandomValues(buf);
        offset = 0;
      }
      return buf[offset++] / 0x1_0000_0000;
    };
  }
  return () => Math.random();
}

/**
 * True unbiased Fisher-Yates shuffle (O(N), batched CSPRNG so 100,000+ tracks shuffle in milliseconds).
 */
export function fisherYatesShuffle<T>(items: readonly T[]): T[] {
  const out = [...items];
  const nextRand = createSecureRandomFloatGenerator(Math.max(0, out.length - 1));
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(nextRand() * (i + 1));
    const tmp = out[i];
    out[i] = out[j];
    out[j] = tmp;
  }
  return out;
}

/**
 * Weighted random permutation (Efraimidis-Spirakis algorithm: O(N log N) without replacement).
 */
function weightedPermutation<T>(items: readonly T[], weightFn: (item: T) => number): T[] {
  const nextRand = createSecureRandomFloatGenerator(items.length);
  const keyed = items.map((item) => {
    const w = Math.max(0.05, weightFn(item));
    const u = Math.max(1e-9, nextRand());
    // Key = u^(1/w) -> higher weight produces keys closer to 1.0
    return { item, key: Math.pow(u, 1 / w) };
  });
  keyed.sort((a, b) => b.key - a.key);
  return keyed.map((k) => k.item);
}

/**
 * Greedy bounded lookahead separation pass (true O(N * lookahead) via linked index array)
 * that keeps consecutive tracks from sharing the same artist or album whenever alternatives exist.
 */
function applySeparationPass(
  tracks: NavidromeTrack[],
  keyFn: (t: NavidromeTrack) => string,
  minGap: number
): NavidromeTrack[] {
  const n = tracks.length;
  if (n <= 2 || minGap <= 0) return tracks;
  const keys = new Array<string>(n);
  const next = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    keys[i] = keyFn(tracks[i]);
    next[i] = i + 1;
  }
  next[n - 1] = -1;

  const out = new Array<NavidromeTrack>(n);
  const recent: string[] = [];
  const lookahead = Math.min(48, Math.max(12, minGap * 6));
  let head = 0;
  let outIdx = 0;

  while (head !== -1) {
    let pick = head;
    let pickPrev = -1;
    let prev = -1;
    let curr = head;
    for (let step = 0; step < lookahead && curr !== -1; step++) {
      if (!recent.includes(keys[curr])) {
        pick = curr;
        pickPrev = prev;
        break;
      }
      prev = curr;
      curr = next[curr];
    }
    if (pickPrev === -1) {
      head = next[pick];
    } else {
      next[pickPrev] = next[pick];
    }
    out[outIdx++] = tracks[pick];
    recent.push(keys[pick]);
    if (recent.length > minGap) recent.shift();
  }
  return out;
}

/**
 * Album Shuffle: shuffles albums randomly while keeping each album's exact disc & track order!
 */
export function buildAlbumShuffleOrder(tracks: readonly NavidromeTrack[]): NavidromeTrack[] {
  const groups = new Map<string, NavidromeTrack[]>();
  for (const t of tracks) {
    const key = t.albumId || `${t.artist.toLowerCase()}::${t.album.toLowerCase()}`;
    let list = groups.get(key);
    if (!list) {
      list = [];
      groups.set(key, list);
    }
    list.push(t);
  }
  const albumArrays = Array.from(groups.values()).map((albumTracks) =>
    [...albumTracks].sort(
      (a, b) => (a.discNumber ?? 1) - (b.discNumber ?? 1) || (a.track ?? 9999) - (b.track ?? 9999) || a.title.localeCompare(b.title)
    )
  );
  const shuffledAlbums = fisherYatesShuffle(albumArrays);
  const out: NavidromeTrack[] = [];
  for (const al of shuffledAlbums) out.push(...al);
  return out;
}

export interface BuildShuffleOptions {
  profileScope: string;
  scopeKey: string;
  mode: MusicShuffleMode;
  weights?: Partial<MusicShuffleWeights>;
  anchorFirstTrackId?: string;
  excludedDuplicateIds?: ReadonlySet<string>;
  nowMs?: number;
}

export interface ShuffleResult {
  tracks: NavidromeTrack[];
  mode: MusicShuffleMode;
  totalEligible: number;
  remainingInDeck: number;
  isIntelligentWeighted: boolean;
}

/**
 * Builds the complete shuffled playback order across any scope and persists
 * no-repeat deck history so tracks never repeat prematurely across restarts!
 */
export async function buildShuffledTracks(
  eligible: readonly NavidromeTrack[],
  opts: BuildShuffleOptions
): Promise<ShuffleResult> {
  if (!eligible.length) {
    return { tracks: [], mode: opts.mode, totalEligible: 0, remainingInDeck: 0, isIntelligentWeighted: false };
  }
  const nowMs = opts.nowMs ?? Date.now();
  const w: MusicShuffleWeights = { ...DEFAULT_SHUFFLE_WEIGHTS, ...(opts.weights ?? {}) };
  const modeMeta = SHUFFLE_MODE_CATALOG.find((m) => m.id === opts.mode);
  const isIntelligentWeighted = modeMeta?.category === 'intelligent';

  let working = opts.excludedDuplicateIds?.size
    ? eligible.filter((t) => !opts.excludedDuplicateIds!.has(t.id) || t.id === opts.anchorFirstTrackId)
    : [...eligible];
  if (!working.length) working = [...eligible];

  // For No-Repeat mode, filter out tracks already played in the current persisted deck until exhausted
  const deckId = `deck_${opts.profileScope}_${opts.scopeKey}`.replace(/[^a-zA-Z0-9_-]/g, '_');
  let playedSet = new Set<string>();
  if (opts.mode === 'no_repeat') {
    const savedDeck = await offlineMusicDb.shuffleDecks.get(deckId).catch(() => undefined);
    if (savedDeck?.playedTrackIds?.length) {
      playedSet = new Set(savedDeck.playedTrackIds);
      const unplayed = working.filter((t) => !playedSet.has(t.id));
      if (unplayed.length > 0) {
        working = unplayed;
      } else {
        // Entire eligible library exhausted — cleanly start fresh cycle!
        playedSet.clear();
      }
    }
  }

  let ordered: NavidromeTrack[];

  if (opts.mode === 'uniform_random' || opts.mode === 'no_repeat') {
    ordered = fisherYatesShuffle(working);
  } else if (opts.mode === 'album_shuffle') {
    ordered = buildAlbumShuffleOrder(working);
  } else if (opts.mode === 'artist_separation') {
    ordered = applySeparationPass(fisherYatesShuffle(working), (t) => t.artist.toLowerCase(), w.artistSeparationGap);
  } else if (opts.mode === 'album_separation') {
    ordered = applySeparationPass(
      fisherYatesShuffle(working),
      (t) => t.albumId || `${t.artist.toLowerCase()}::${t.album.toLowerCase()}`,
      w.albumSeparationGap
    );
  } else {
    const scoreTrack = (t: NavidromeTrack): number => {
      const halfStars = musicRatings.getCachedHalfStars(opts.profileScope, t.serverId, t.id);
      const st = musicAnalytics.getCachedStats(opts.profileScope, t.serverId, t.id);
      const starts = st?.totalStarts ?? 0;
      const plays = st?.qualifiedPlays ?? (t.playCount ?? 0);
      const skipPct = starts > 0 ? ((st?.skipCount ?? 0) / starts) * 100 : 0;
      const lastMs = st?.lastPlayedAt ? Date.parse(st.lastPlayedAt) || 0 : t.played ? Date.parse(t.played) || 0 : 0;
      const daysSince = lastMs > 0 ? Math.max(0, (nowMs - lastMs) / 86_400_000) : 120;
      const addedMs = t.created ? Date.parse(t.created) || 0 : 0;
      const daysSinceAdded = addedMs > 0 ? Math.max(0, (nowMs - addedMs) / 86_400_000) : 365;

      switch (opts.mode) {
        case 'favor_high_rated':
          return 0.4 + (halfStars > 0 ? Math.pow(halfStars / 20, 2) * 5.0 : 0.7) + (t.starred ? 1.5 : 0);
        case 'favor_less_played':
          return 4.0 / (1 + plays * 0.65);
        case 'rediscover_forgotten':
          return 0.3 + Math.min(5.0, daysSince / 20) * (halfStars >= 14 || t.starred ? 1.5 : 1.0);
        case 'favor_recent_additions':
          return 0.3 + 4.5 / (1 + daysSinceAdded / 30);
        case 'avoid_recently_played':
          return daysSince < 7 ? 0.12 : daysSince < 14 ? 0.45 : 2.2;
        case 'avoid_frequently_skipped':
          return Math.max(0.08, 3.0 * (1 - Math.min(0.95, skipPct / 100)));
        case 'balanced_discovery':
        default: {
          const ratingFactor = 1 + w.ratingWeight * (halfStars > 0 ? (halfStars / 20) * 3.0 : 0.6);
          const rarityFactor = 1 + w.lessPlayedWeight * (2.5 / (1 + plays * 0.4));
          const forgottenFactor = 1 + w.forgottenWeight * Math.min(2.5, daysSince / 30);
          const recentFactor = 1 + w.recentAddWeight * (2.0 / (1 + daysSinceAdded / 45));
          const skipPenalty = Math.max(0.15, 1 - w.skipPenaltyWeight * (skipPct / 100));
          return ratingFactor * rarityFactor * forgottenFactor * recentFactor * skipPenalty;
        }
      }
    };
    const weighted = weightedPermutation(working, scoreTrack);
    ordered = applySeparationPass(weighted, (t) => t.artist.toLowerCase(), Math.min(3, w.artistSeparationGap));
  }

  // Optional anchor track (e.g., user enabled shuffle while already listening to a specific song)
  if (opts.anchorFirstTrackId) {
    const idx = ordered.findIndex((t) => t.id === opts.anchorFirstTrackId);
    if (idx > 0) {
      const [anchor] = ordered.splice(idx, 1);
      ordered.unshift(anchor);
    }
  }

  if (opts.mode === 'no_repeat') {
    const nextPlayed = Array.from(new Set([...playedSet, ...ordered.slice(0, 1).map((t) => t.id)]));
    await offlineMusicDb.shuffleDecks
      .put({
        id: deckId,
        profileScope: opts.profileScope,
        scopeKey: opts.scopeKey,
        mode: opts.mode,
        playedTrackIds: nextPlayed,
        remainingTrackIds: [],
        updatedAt: new Date().toISOString(),
      })
      .catch(() => undefined);
  }

  return {
    tracks: ordered,
    mode: opts.mode,
    totalEligible: eligible.length,
    remainingInDeck: Math.max(0, ordered.length - 1),
    isIntelligentWeighted,
  };
}

export async function markTrackPlayedInNoRepeatDeck(profileScope: string, scopeKey: string, trackId: string): Promise<void> {
  const deckId = `deck_${profileScope}_${scopeKey}`.replace(/[^a-zA-Z0-9_-]/g, '_');
  const existing = await offlineMusicDb.shuffleDecks.get(deckId).catch(() => undefined);
  if (!existing) return;
  if (existing.playedTrackIds.includes(trackId)) return;
  existing.playedTrackIds = [...existing.playedTrackIds, trackId];
  existing.remainingTrackIds = existing.remainingTrackIds.filter((id) => id !== trackId);
  existing.updatedAt = new Date().toISOString();
  await offlineMusicDb.shuffleDecks.put(existing).catch(() => undefined);
}
