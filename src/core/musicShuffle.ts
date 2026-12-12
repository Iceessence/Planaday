// Advanced 12-Mode Shuffle Engine for Planaday Music
// - Clearly distinguishes True Uniform Random (unbiased CSPRNG Fisher-Yates) from Weighted Intelligent Shuffle.
// - Supports No-Repeat persisted cycles: a track is used only when its audio starts, and a cycle covers the whole selection.
// - Supports Artist Separation, Album Separation, Rating/Play-Count/Forgotten/Recent/Skip Weighting,
//   Balanced Discovery, and Album Shuffle (preserves disc & track order inside each album!).
// - Progressive queue window generation for massive 100,000+ track libraries without silently excluding tracks.

import type { NavidromeTrack } from './navidrome';
import { offlineMusicDb, type ShuffleDeckRecord } from './offlineMusic';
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

/** Prompt 2.1: a track's identity in a shuffle cycle. Server-local IDs can repeat across servers and libraries. */
export function shuffleTrackKey(track: Pick<NavidromeTrack, 'serverId' | 'id'>): string {
  return `${track.serverId ?? ''}:${track.id}`;
}

export function shuffleDeckId(profileScope: string, scopeKey: string): string {
  return `deck_${profileScope}_${scopeKey}`.replace(/[^a-zA-Z0-9_-]/g, '_');
}

/** No-Repeat only: continue the saved, partly heard cycle or start a new complete cycle. */
export type ShuffleCycleChoice = 'continue' | 'new';
/**
 * Prompt 2.1: what happened to a shuffle queue entry. Only `started` (audio actually began) uses a track in a
 * No-Repeat cycle. Preparing a shuffle, opening the queue or a failed start never does.
 */
export type ShuffleDeckEvent = 'started' | 'completed' | 'skipped' | 'failed';

export interface BuildShuffleOptions {
  profileScope: string;
  scopeKey: string;
  mode: MusicShuffleMode;
  weights?: Partial<MusicShuffleWeights>;
  anchorFirstTrackId?: string;
  /** Intentionally excluded duplicates as `serverId:trackId` keys. Sets of bare IDs from older callers still match. */
  excludedDuplicateIds?: ReadonlySet<string>;
  nowMs?: number;
  /** No-Repeat only. Default `continue`; a fully heard cycle always starts a new one. */
  cycle?: ShuffleCycleChoice;
}

export interface ShuffleResult {
  tracks: NavidromeTrack[];
  mode: MusicShuffleMode;
  /** Eligible tracks in the selection, after intentional duplicate exclusion. */
  totalEligible: number;
  /** Tracks in the selection as given, before duplicate exclusion. */
  sourceCount: number;
  /** Tracks left out as intentional duplicates. */
  excludedDuplicates: number;
  /** Tracks after the first one in this order. */
  remainingInDeck: number;
  isIntelligentWeighted: boolean;
  /** The No-Repeat cycle this order belongs to (1 for other modes). */
  cycle: number;
  /** Tracks of the cycle already heard when this order was prepared (No-Repeat only). */
  heardInCycle: number;
  /** True when this order continues a partly heard No-Repeat cycle with only its unheard tracks. */
  continuedCycle: boolean;
}

export interface ShuffleCycleProgress {
  mode: MusicShuffleMode;
  cycle: number;
  total: number;
  heard: number;
  remaining: number;
  /** A No-Repeat cycle is partly heard, so the listener chooses Continue or Start new. */
  partial: boolean;
}

interface WorkingSelection {
  working: NavidromeTrack[];
  sourceCount: number;
  excluded: number;
}

function selectEligible(eligible: readonly NavidromeTrack[], opts: Pick<BuildShuffleOptions, 'excludedDuplicateIds' | 'anchorFirstTrackId'>): WorkingSelection {
  const excludedSet = opts.excludedDuplicateIds;
  if (!excludedSet?.size) return { working: [...eligible], sourceCount: eligible.length, excluded: 0 };
  // Older callers pass bare track IDs. Keyed sets never match a distinct track that shares a server-local ID.
  let keyed = false;
  for (const value of excludedSet) {
    if (value.includes(':')) { keyed = true; break; }
  }
  const working: NavidromeTrack[] = [];
  let excluded = 0;
  for (const track of eligible) {
    const hit = keyed ? excludedSet.has(shuffleTrackKey(track)) : excludedSet.has(track.id);
    if (hit && track.id !== opts.anchorFirstTrackId) excluded++;
    else working.push(track);
  }
  if (!working.length) return { working: [...eligible], sourceCount: eligible.length, excluded: 0 };
  return { working, sourceCount: eligible.length, excluded };
}

function uniqueKeys(tracks: readonly NavidromeTrack[]): string[] {
  return Array.from(new Set(tracks.map(shuffleTrackKey)));
}

function emptyDeck(profileScope: string, scopeKey: string, mode: MusicShuffleMode, cycle: number, memberKeys: string[]): ShuffleDeckRecord {
  return {
    id: shuffleDeckId(profileScope, scopeKey), profileScope, scopeKey, mode,
    playedTrackIds: [], remainingTrackIds: [], updatedAt: new Date().toISOString(),
    version: 2, cycle, memberKeys, startedKeys: [], completedKeys: [], skippedKeys: [], failedKeys: [],
  };
}

/**
 * Brings a saved deck to version 2 for the given members. A legacy deck stored bare IDs, so an ID counts only when
 * exactly one member has it: distinct tracks that share a server-local ID are never treated as heard.
 */
function normalizeDeck(
  saved: ShuffleDeckRecord | undefined,
  profileScope: string,
  scopeKey: string,
  mode: MusicShuffleMode,
  members: readonly NavidromeTrack[]
): ShuffleDeckRecord {
  const memberKeys = uniqueKeys(members);
  if (!saved) return emptyDeck(profileScope, scopeKey, mode, 1, memberKeys);
  const memberSet = new Set(memberKeys);
  const keep = (keys: string[] | undefined) => Array.from(new Set((keys ?? []).filter(key => memberSet.has(key))));
  if (saved.version === 2) {
    return {
      ...saved, mode, memberKeys,
      cycle: Math.max(1, saved.cycle ?? 1),
      startedKeys: keep(saved.startedKeys), completedKeys: keep(saved.completedKeys),
      skippedKeys: keep(saved.skippedKeys), failedKeys: keep(saved.failedKeys),
    };
  }
  const byId = new Map<string, string[]>();
  for (const track of members) {
    const keys = byId.get(track.id) ?? [];
    const key = shuffleTrackKey(track);
    if (!keys.includes(key)) keys.push(key);
    byId.set(track.id, keys);
  }
  const started: string[] = [];
  for (const id of saved.playedTrackIds ?? []) {
    const keys = byId.get(id);
    if (keys?.length === 1) started.push(keys[0]);
  }
  return { ...emptyDeck(profileScope, scopeKey, mode, 1, memberKeys), startedKeys: Array.from(new Set(started)) };
}

function deckForSave(deck: ShuffleDeckRecord): ShuffleDeckRecord {
  // Older versions read playedTrackIds. Keep it in step with the tracks that really started.
  const playedTrackIds = Array.from(new Set((deck.startedKeys ?? []).map(key => key.slice(key.indexOf(':') + 1))));
  return { ...deck, playedTrackIds, remainingTrackIds: [], updatedAt: new Date().toISOString() };
}

/** Orders tracks for one cycle in the chosen mode. Pure apart from the cached ratings and statistics it reads. */
export function orderShuffleTracks(
  pool: readonly NavidromeTrack[],
  mode: MusicShuffleMode,
  weights: Partial<MusicShuffleWeights> | undefined,
  profileScope: string,
  nowMs = Date.now()
): NavidromeTrack[] {
  const w: MusicShuffleWeights = { ...DEFAULT_SHUFFLE_WEIGHTS, ...(weights ?? {}) };
  if (mode === 'uniform_random' || mode === 'no_repeat') return fisherYatesShuffle(pool);
  if (mode === 'album_shuffle') return buildAlbumShuffleOrder(pool);
  if (mode === 'artist_separation') {
    return applySeparationPass(fisherYatesShuffle(pool), (t) => t.artist.toLowerCase(), w.artistSeparationGap);
  }
  if (mode === 'album_separation') {
    return applySeparationPass(
      fisherYatesShuffle(pool),
      (t) => t.albumId || `${t.artist.toLowerCase()}::${t.album.toLowerCase()}`,
      w.albumSeparationGap
    );
  }
  const scoreTrack = (t: NavidromeTrack): number => {
    const halfStars = musicRatings.getCachedHalfStars(profileScope, t.serverId, t.id);
    const st = musicAnalytics.getCachedStats(profileScope, t.serverId, t.id);
    const starts = st?.totalStarts ?? 0;
    const plays = st?.qualifiedPlays ?? (t.playCount ?? 0);
    const skipPct = starts > 0 ? ((st?.skipCount ?? 0) / starts) * 100 : 0;
    const lastMs = st?.lastPlayedAt ? Date.parse(st.lastPlayedAt) || 0 : t.played ? Date.parse(t.played) || 0 : 0;
    const daysSince = lastMs > 0 ? Math.max(0, (nowMs - lastMs) / 86_400_000) : 120;
    const addedMs = t.created ? Date.parse(t.created) || 0 : 0;
    const daysSinceAdded = addedMs > 0 ? Math.max(0, (nowMs - addedMs) / 86_400_000) : 365;

    switch (mode) {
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
  const weighted = weightedPermutation(pool, scoreTrack);
  return applySeparationPass(weighted, (t) => t.artist.toLowerCase(), Math.min(3, w.artistSeparationGap));
}

function albumKey(t: NavidromeTrack): string {
  return t.albumId || `${t.artist.toLowerCase()}::${t.album.toLowerCase()}`;
}

/**
 * Prompt 2.1: a new cycle does not start with the track that just ended when another track exists. Album Shuffle
 * moves the whole leading album so every album keeps its disc and track order.
 */
export function avoidBoundaryRepeat(ordered: NavidromeTrack[], previousTrackKey: string | null | undefined, mode: MusicShuffleMode): NavidromeTrack[] {
  if (!previousTrackKey || ordered.length < 2 || shuffleTrackKey(ordered[0]) !== previousTrackKey) return ordered;
  if (mode === 'album_shuffle') {
    const first = albumKey(ordered[0]);
    const split = ordered.findIndex(track => albumKey(track) !== first);
    if (split > 0) return [...ordered.slice(split), ...ordered.slice(0, split)];
  }
  const swap = ordered.findIndex(track => shuffleTrackKey(track) !== previousTrackKey);
  if (swap <= 0) return ordered;
  const out = [...ordered];
  [out[0], out[swap]] = [out[swap], out[0]];
  return out;
}

/** Prompt 2.1: how much of the No-Repeat cycle for this selection has been heard. Nothing is written. */
export async function getShuffleCycleProgress(
  eligible: readonly NavidromeTrack[],
  opts: Pick<BuildShuffleOptions, 'profileScope' | 'scopeKey' | 'mode' | 'excludedDuplicateIds'>
): Promise<ShuffleCycleProgress> {
  const { working } = selectEligible(eligible, opts);
  const total = uniqueKeys(working).length;
  if (opts.mode !== 'no_repeat') return { mode: opts.mode, cycle: 1, total, heard: 0, remaining: total, partial: false };
  const saved = await offlineMusicDb.shuffleDecks.get(shuffleDeckId(opts.profileScope, opts.scopeKey)).catch(() => undefined);
  const deck = normalizeDeck(saved, opts.profileScope, opts.scopeKey, opts.mode, working);
  const heard = Math.min(total, deck.startedKeys?.length ?? 0);
  const remaining = total - heard;
  return { mode: opts.mode, cycle: deck.cycle ?? 1, total, heard, remaining, partial: heard > 0 && remaining > 0 };
}

/**
 * Builds the shuffled order for a selection. Prompt 2.1: preparing a shuffle never uses a track. A No-Repeat order
 * continues the saved cycle with its unheard tracks unless the caller asks for a new cycle; a fully heard cycle
 * starts a new complete one. Every other mode always orders the complete eligible selection.
 */
export async function buildShuffledTracks(
  eligible: readonly NavidromeTrack[],
  opts: BuildShuffleOptions
): Promise<ShuffleResult> {
  const modeMeta = SHUFFLE_MODE_CATALOG.find((m) => m.id === opts.mode);
  const isIntelligentWeighted = modeMeta?.category === 'intelligent';
  if (!eligible.length) {
    return { tracks: [], mode: opts.mode, totalEligible: 0, sourceCount: 0, excludedDuplicates: 0, remainingInDeck: 0,
      isIntelligentWeighted, cycle: 1, heardInCycle: 0, continuedCycle: false };
  }
  const nowMs = opts.nowMs ?? Date.now();
  const { working, sourceCount, excluded } = selectEligible(eligible, opts);

  let pool = working;
  let cycle = 1;
  let heardInCycle = 0;
  let continuedCycle = false;
  if (opts.mode === 'no_repeat') {
    const deckId = shuffleDeckId(opts.profileScope, opts.scopeKey);
    const saved = await offlineMusicDb.shuffleDecks.get(deckId).catch(() => undefined);
    let deck = normalizeDeck(saved, opts.profileScope, opts.scopeKey, opts.mode, working);
    const started = new Set(deck.startedKeys);
    const unheard = working.filter((t) => !started.has(shuffleTrackKey(t)));
    if (started.size > 0 && (opts.cycle === 'new' || unheard.length === 0)) {
      deck = emptyDeck(opts.profileScope, opts.scopeKey, opts.mode, (deck.cycle ?? 1) + 1, deck.memberKeys ?? []);
    } else if (unheard.length < working.length) {
      pool = unheard;
      continuedCycle = true;
      heardInCycle = uniqueKeys(working).length - uniqueKeys(unheard).length;
    }
    cycle = deck.cycle ?? 1;
    // Records membership only. Tracks are used when their audio starts (recordShuffleDeckEvent).
    await offlineMusicDb.shuffleDecks.put(deckForSave(deck)).catch(() => undefined);
  }

  const ordered = orderShuffleTracks(pool, opts.mode, opts.weights, opts.profileScope, nowMs);

  // Optional anchor track (e.g., user enabled shuffle while already listening to a specific song)
  if (opts.anchorFirstTrackId) {
    const idx = ordered.findIndex((t) => t.id === opts.anchorFirstTrackId);
    if (idx > 0) {
      const [anchor] = ordered.splice(idx, 1);
      ordered.unshift(anchor);
    }
  }

  return {
    tracks: ordered,
    mode: opts.mode,
    totalEligible: working.length,
    sourceCount,
    excludedDuplicates: excluded,
    remainingInDeck: Math.max(0, ordered.length - 1),
    isIntelligentWeighted,
    cycle,
    heardInCycle,
    continuedCycle,
  };
}

/**
 * Prompt 2.1: the next complete cycle of a selection for Continuous Shuffle or Repeat All. It never depends on the
 * network and never starts with the track that just ended when another track exists. The No-Repeat deck moves to
 * the new cycle only when the cycle's first track starts.
 */
export function buildNextShuffleCycle(
  source: readonly NavidromeTrack[],
  opts: Pick<BuildShuffleOptions, 'profileScope' | 'mode' | 'weights' | 'excludedDuplicateIds' | 'nowMs'> & { previousTrackKey?: string | null }
): NavidromeTrack[] {
  if (!source.length) return [];
  const seen = new Set<string>();
  const unique = source.filter(track => {
    const key = shuffleTrackKey(track);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const { working } = selectEligible(unique, opts);
  const ordered = orderShuffleTracks(working, opts.mode, opts.weights, opts.profileScope, opts.nowMs ?? Date.now());
  return avoidBoundaryRepeat(ordered, opts.previousTrackKey, opts.mode);
}

/**
 * Prompt 2.1: records what happened to a track of a No-Repeat shuffle. Only `started` uses the track in the cycle.
 * An entry from a later cycle moves the deck to that cycle first. Without a saved deck (other modes) nothing is
 * written.
 */
export async function recordShuffleDeckEvent(
  profileScope: string,
  scopeKey: string,
  track: Pick<NavidromeTrack, 'serverId' | 'id'>,
  event: ShuffleDeckEvent,
  entryCycle?: number
): Promise<void> {
  const deckId = shuffleDeckId(profileScope, scopeKey);
  await offlineMusicDb.transaction('rw', offlineMusicDb.shuffleDecks, async () => {
    const saved = await offlineMusicDb.shuffleDecks.get(deckId);
    if (!saved) return;
    let deck: ShuffleDeckRecord = saved.version === 2 ? { ...saved } : {
      // A legacy deck only knows bare IDs. They are taken to belong to the server of the track being recorded.
      ...emptyDeck(profileScope, scopeKey, saved.mode, 1, saved.memberKeys ?? []),
      startedKeys: Array.from(new Set((saved.playedTrackIds ?? []).map(id => `${track.serverId ?? ''}:${id}`))),
    };
    if (typeof entryCycle === 'number' && entryCycle > (deck.cycle ?? 1)) {
      deck = emptyDeck(profileScope, scopeKey, deck.mode, entryCycle, deck.memberKeys ?? []);
    } else if (typeof entryCycle === 'number' && entryCycle < (deck.cycle ?? 1)) {
      return; // A late event from an earlier cycle cannot change the current one.
    }
    const key = shuffleTrackKey(track);
    const field = event === 'started' ? 'startedKeys' : event === 'completed' ? 'completedKeys' : event === 'skipped' ? 'skippedKeys' : 'failedKeys';
    const list = deck[field] ?? [];
    if (list.includes(key)) return;
    deck = { ...deck, [field]: [...list, key] };
    if (event === 'started') deck.failedKeys = (deck.failedKeys ?? []).filter(item => item !== key);
    await offlineMusicDb.shuffleDecks.put(deckForSave(deck));
  }).catch(() => undefined);
}

/**
 * Prompt 2.1 (MUSIC-21-16): tracks whose last start failed in any shuffle of this profile. A later successful start
 * removes a track from the list, so a recovered download is counted as playable again.
 */
export async function loadFailedShuffleKeys(profileScope: string): Promise<Set<string>> {
  const decks = await offlineMusicDb.shuffleDecks.where('profileScope').equals(profileScope).toArray().catch(() => []);
  return new Set(decks.flatMap(deck => deck.failedKeys ?? []));
}

export interface OfflineDownloadSummary {
  /** Every download record of the profile. */
  total: number;
  /** Records whose file was written and verified. */
  verified: number;
  /** Verified records with a stored file that have not failed to play since their last successful start. */
  playable: number;
  /** Records still unverified (an interrupted or failed download). */
  unverified: number;
  /** Verified records whose last start failed. */
  failedPlayback: number;
}

/** Prompt 2.1 (MUSIC-21-16): the counts the Downloads screen shows, each measured, none estimated. */
export function offlineDownloadSummary(
  records: ReadonlyArray<{ verified: boolean; playbackFailed?: boolean; sizeBytes: number; fileUri: string; track: Pick<NavidromeTrack, 'serverId' | 'id'> }>,
  failedKeys: ReadonlySet<string> = new Set(),
): OfflineDownloadSummary {
  let verified = 0;
  let playable = 0;
  let failedPlayback = 0;
  for (const record of records) {
    if (!record.verified || !(record.sizeBytes > 0)) continue;
    verified++;
    if (record.playbackFailed ?? failedKeys.has(shuffleTrackKey(record.track))) failedPlayback++;
    else if (record.fileUri) playable++;
  }
  return { total: records.length, verified, playable, unverified: records.length - verified, failedPlayback };
}
