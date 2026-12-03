// Improved Multi-Mode Radio & Discovery Engine for Planaday Music
// - Supports 9 Radio Modes: Artist, Album, Track, Genre, Decade, Favorites, Highly Rated, Discovery, Forgotten Favorites.
// - Uses Navidrome's official `getSimilarSongs2` / `getRandomSongs` recommendations APIs when available,
//   AND falls back transparently to metadata & listening-preference heuristics when unavailable.
// - NEVER misrepresents metadata fallback mixes as audio-waveform similarity analysis!
// - Supports abortable generation, size, artist/genre diversity, min rating, recently-played exclusion,
//   unrated inclusion, discovery weighting, and continuous queue extension.

import {
  fetchAlbumDetail,
  fetchArtistDetail,
  fetchRandomSongs,
  fetchSimilarSongs,
  fetchStarred,
  type NavidromeTrack,
} from './navidrome';
import { musicCatalog } from './musicCatalog';
import { musicRatings } from './musicRatings';
import { musicAnalytics } from './musicAnalytics';
import { fisherYatesShuffle } from './musicShuffle';
import type { AppSettings, MusicRadioPreferences, NavidromeServerConfig } from './types';

export type RadioModeKind =
  | 'artist'
  | 'album'
  | 'track'
  | 'genre'
  | 'decade'
  | 'favorites'
  | 'highly_rated'
  | 'discovery'
  | 'forgotten_favorites';

export interface RadioSeed {
  kind: RadioModeKind;
  label: string;
  artistId?: string;
  artistName?: string;
  albumId?: string;
  albumName?: string;
  trackId?: string;
  trackTitle?: string;
  genre?: string;
  decade?: number;
}

export interface RadioGenerationResult {
  tracks: NavidromeTrack[];
  seed: RadioSeed;
  sourceBasis: 'navidrome_recommendations' | 'hybrid_recommendations_and_metadata' | 'metadata_and_history_fallback';
  sourceDescription: string;
}

export const DEFAULT_RADIO_PREFS: MusicRadioPreferences = {
  size: 40,
  artistDiversity: 0.7,
  genreDiversity: 0.4,
  minRatingHalfStars: 0,
  excludeRecentlyPlayedDays: 7,
  includeUnrated: true,
  discoveryWeight: 0.45,
  continuousExtension: true,
};

import { loadArtistAttribution, type ArtistAttribution } from './musicArtistAttribution';
import { artistNameKey } from './musicArtistCredits';

function diversifyAndRankRadioPool(
  candidates: NavidromeTrack[],
  opts: {
    profileScope: string;
    prefs: MusicRadioPreferences;
    excludeTrackIds?: ReadonlySet<string>;
    seedArtist?: string;
    seedGenre?: string;
    nowMs?: number;
    artistAttribution: ArtistAttribution;
  }
): NavidromeTrack[] {
  const nowMs = opts.nowMs ?? Date.now();
  const seen = new Set<string>(opts.excludeTrackIds ? Array.from(opts.excludeTrackIds) : []);
  const unique: NavidromeTrack[] = [];
  for (const t of candidates) {
    if (!t.id || seen.has(t.id)) continue;
    seen.add(t.id);
    unique.push(t);
  }

  // Apply rating, unrated, and recently-played exclusion filters (with graceful relaxation if filter empties pool)
  const applyFilters = (strict: boolean) =>
    unique.filter((t) => {
      const rating = musicRatings.getCachedHalfStars(opts.profileScope, t.serverId, t.id);
      if (strict && !opts.prefs.includeUnrated && rating === 0) return false;
      if (strict && opts.prefs.minRatingHalfStars > 0 && rating > 0 && rating < opts.prefs.minRatingHalfStars) return false;
      if (strict && opts.prefs.minRatingHalfStars > 0 && !opts.prefs.includeUnrated && rating < opts.prefs.minRatingHalfStars) return false;

      if (strict && opts.prefs.excludeRecentlyPlayedDays > 0) {
        const st = musicAnalytics.getCachedStats(opts.profileScope, t.serverId, t.id);
        const lastMs = st?.lastPlayedAt ? Date.parse(st.lastPlayedAt) || 0 : t.played ? Date.parse(t.played) || 0 : 0;
        if (lastMs > 0 && nowMs - lastMs < opts.prefs.excludeRecentlyPlayedDays * 86_400_000) return false;
      }
      return true;
    });

  let filtered = applyFilters(true);
  if (filtered.length < Math.min(8, unique.length)) {
    filtered = applyFilters(false);
  }

  // Score by discovery weight, ratings, skip avoidance, and mild randomization
  const scored = fisherYatesShuffle(filtered).map((t) => {
    const rating = musicRatings.getCachedHalfStars(opts.profileScope, t.serverId, t.id);
    const st = musicAnalytics.getCachedStats(opts.profileScope, t.serverId, t.id);
    const plays = st?.qualifiedPlays ?? (t.playCount ?? 0);
    const skipPct = st && st.totalStarts > 0 ? st.skipCount / st.totalStarts : 0;
    const familiarity = Math.min(1, plays / 10);
    const discoveryScore = (1 - familiarity) * opts.prefs.discoveryWeight + familiarity * (1 - opts.prefs.discoveryWeight);
    const ratingScore = rating > 0 ? rating / 20 : 0.48;
    const genreMatch = opts.seedGenre && (t.genre || '').toLowerCase() === opts.seedGenre.toLowerCase()
      ? 1 - opts.prefs.genreDiversity * 0.5
      : 0.5 + opts.prefs.genreDiversity * 0.4;
    const score = (discoveryScore + ratingScore + genreMatch) * Math.max(0.25, 1 - skipPct * 0.7) + Math.random() * 0.35;
    return { track: t, score };
  });
  scored.sort((a, b) => b.score - a.score);

  // Enforce artist diversity cap + spacing
  const targetSize = Math.max(10, Math.min(200, opts.prefs.size || 40));
  const maxPerArtist = opts.prefs.artistDiversity >= 0.8 ? 2 : opts.prefs.artistDiversity >= 0.45 ? 4 : 8;
  const artistCounts = new Map<string, number>();
  const out: NavidromeTrack[] = [];
  const overflow: NavidromeTrack[] = [];
  let previousArtists = new Set<string>();

  for (const { track } of scored) {
    if (out.length >= targetSize) break;
    const artists = opts.artistAttribution.shares(track);
    const allowed = artists.every((artist) => {
      const cap = opts.seedArtist && artistNameKey(artist.label) === artistNameKey(opts.seedArtist) ? Math.max(maxPerArtist, 5) : maxPerArtist;
      return (artistCounts.get(artist.key) ?? 0) < cap && !previousArtists.has(artist.key);
    });
    if (allowed) {
      for (const artist of artists) artistCounts.set(artist.key, (artistCounts.get(artist.key) ?? 0) + 1);
      previousArtists = new Set(artists.map((artist) => artist.key));
      out.push(track);
    } else {
      overflow.push(track);
    }
  }

  for (const track of overflow) {
    if (out.length >= targetSize) break;
    out.push(track);
  }
  return out;
}

export async function generateRadioTracks(
  server: NavidromeServerConfig,
  seed: RadioSeed,
  opts: {
    profileScope: string;
    prefs?: Partial<MusicRadioPreferences>;
    excludeTrackIds?: ReadonlySet<string>;
    settings?: Pick<AppSettings, 'operatingMode' | 'syncServerUrl' | 'syncFallbackUrl' | 'syncAuthToken'> | null;
    signal?: AbortSignal;
    onProgress?: (text: string) => void;
    onArtistStarter?: (tracks: NavidromeTrack[]) => void;
    fetchImpl?: typeof fetch;
  }
): Promise<RadioGenerationResult> {
  const prefs: MusicRadioPreferences = { ...DEFAULT_RADIO_PREFS, ...(opts.prefs ?? {}) };
  const targetSize = Math.max(10, Math.min(200, prefs.size || 40));
  const catalogLoad = musicCatalog.loadCatalog(opts.profileScope, server.id);
  const catalog = seed.kind === 'artist' && seed.artistId ? [] : await catalogLoad;
  let serverRecs: NavidromeTrack[] = [];
  let metadataPool: NavidromeTrack[] = [];
  let seedGenre = seed.genre;
  let seedArtist = seed.artistName;

  if (opts.signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  if (seed.kind === 'artist' && seed.artistId) {
    opts.onProgress?.(`Querying Navidrome recommendations for ${seed.artistName || 'artist'}…`);
    serverRecs = await fetchSimilarSongs(server, seed.artistId, Math.max(30, targetSize), opts).catch(() => []);
    if (opts.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    if (serverRecs.length && opts.onArtistStarter) {
      const artistAttribution = await loadArtistAttribution(opts.profileScope, { catalog: serverRecs });
      if (opts.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      const starter = diversifyAndRankRadioPool(serverRecs, {
        profileScope: opts.profileScope, prefs, excludeTrackIds: opts.excludeTrackIds, seedArtist, seedGenre, artistAttribution,
      }).slice(0, 3);
      if (starter.length) opts.onArtistStarter(starter);
    }
    if (serverRecs.length < targetSize) {
      // Supplement transparently with artist's own albums + same-genre library tracks
      const artistDetail = await fetchArtistDetail(server, seed.artistId, opts).catch(() => null);
      if (artistDetail?.albums?.length) {
        const albumSlices = artistDetail.albums.slice(0, 4);
        const albumDetails = await Promise.all(
          albumSlices.map((a) => fetchAlbumDetail(server, a.id, opts).catch(() => null))
        );
        for (const d of albumDetails) {
          if (d?.songs?.length) metadataPool.push(...d.songs);
        }
        seedGenre = seedGenre || artistDetail.albums[0]?.genre;
      }
      if (seedGenre) {
        const genrePool = await fetchRandomSongs(server, { size: targetSize, genre: seedGenre, ...opts }).catch(() => []);
        metadataPool.push(...genrePool);
      }
      const artistCatalog = await catalogLoad;
      if (artistCatalog.length) {
        metadataPool.push(
          ...artistCatalog.filter(
            (t) =>
              t.artistId === seed.artistId ||
              (seedArtist && t.artist.toLowerCase() === seedArtist.toLowerCase()) ||
              (seedGenre && (t.genre || '').toLowerCase() === seedGenre.toLowerCase())
          )
        );
      }
    }
  } else if (seed.kind === 'album' && seed.albumId) {
    opts.onProgress?.(`Building Album Radio for ${seed.albumName || 'album'}…`);
    const album = await fetchAlbumDetail(server, seed.albumId, opts).catch(() => null);
    const albumSongs = album?.songs ?? [];
    seedGenre = seedGenre || album?.genre || albumSongs[0]?.genre;
    seedArtist = seedArtist || album?.artist;
    if (albumSongs[0]) {
      serverRecs = await fetchSimilarSongs(server, albumSongs[0].id, Math.max(25, targetSize), opts).catch(() => []);
    }
    metadataPool.push(...albumSongs);
    if (seedGenre) {
      metadataPool.push(...(await fetchRandomSongs(server, { size: targetSize, genre: seedGenre, ...opts }).catch(() => [])));
    }
    if (album?.year) {
      metadataPool.push(
        ...(await fetchRandomSongs(server, { size: 30, fromYear: album.year - 5, toYear: album.year + 5, ...opts }).catch(() => []))
      );
    }
  } else if (seed.kind === 'track' && seed.trackId) {
    opts.onProgress?.(`Finding tracks matching ${seed.trackTitle || 'song'}…`);
    serverRecs = await fetchSimilarSongs(server, seed.trackId, Math.max(30, targetSize), opts).catch(() => []);
    if (serverRecs.length < targetSize) {
      if (seedGenre) {
        metadataPool.push(...(await fetchRandomSongs(server, { size: targetSize, genre: seedGenre, ...opts }).catch(() => [])));
      }
      if (catalog.length) {
        metadataPool.push(
          ...catalog.filter(
            (t) =>
              (seedArtist && t.artist.toLowerCase() === seedArtist.toLowerCase()) ||
              (seedGenre && (t.genre || '').toLowerCase() === seedGenre.toLowerCase())
          )
        );
      }
    }
  } else if (seed.kind === 'genre' && seed.genre) {
    opts.onProgress?.(`Tuning ${seed.genre} Radio…`);
    metadataPool.push(...(await fetchRandomSongs(server, { size: Math.max(50, targetSize * 2), genre: seed.genre, ...opts }).catch(() => [])));
    metadataPool.push(...catalog.filter((t) => (t.genre || '').toLowerCase() === seed.genre!.toLowerCase()));
  } else if (seed.kind === 'decade' && seed.decade) {
    opts.onProgress?.(`Tuning ${seed.decade}s Radio…`);
    metadataPool.push(
      ...(await fetchRandomSongs(server, { size: Math.max(50, targetSize * 2), fromYear: seed.decade, toYear: seed.decade + 9, ...opts }).catch(() => []))
    );
    metadataPool.push(...catalog.filter((t) => (t.year ?? 0) >= seed.decade! && (t.year ?? 0) <= seed.decade! + 9));
  } else if (seed.kind === 'favorites') {
    opts.onProgress?.('Building Favorite Music Radio…');
    const starred = await fetchStarred(server, opts).catch(() => ({ songs: [], albums: [], artists: [] }));
    metadataPool.push(...starred.songs, ...catalog.filter((t) => Boolean(t.starred)));
    if (starred.songs[0]) {
      serverRecs = await fetchSimilarSongs(server, starred.songs[0].id, 25, opts).catch(() => []);
    }
  } else if (seed.kind === 'highly_rated') {
    opts.onProgress?.('Gathering your highest-rated songs…');
    const minH = Math.max(16, prefs.minRatingHalfStars || 16); // 8.0★+
    metadataPool.push(...catalog.filter((t) => musicRatings.getCachedHalfStars(opts.profileScope, t.serverId, t.id) >= minH));
    if (metadataPool.length < targetSize) {
      const starred = await fetchStarred(server, opts).catch(() => ({ songs: [], albums: [], artists: [] }));
      metadataPool.push(...starred.songs);
    }
  } else if (seed.kind === 'forgotten_favorites') {
    opts.onProgress?.('Finding forgotten favorites (30+ days unplayed)…');
    const nowMs = Date.now();
    const starred = await fetchStarred(server, opts).catch(() => ({ songs: [], albums: [], artists: [] }));
    const combined = [...starred.songs, ...catalog];
    metadataPool.push(
      ...combined.filter((t) => {
        const rating = musicRatings.getCachedHalfStars(opts.profileScope, t.serverId, t.id);
        if (!t.starred && rating < 16) return false;
        const st = musicAnalytics.getCachedStats(opts.profileScope, t.serverId, t.id);
        const lastMs = st?.lastPlayedAt ? Date.parse(st.lastPlayedAt) || 0 : t.played ? Date.parse(t.played) || 0 : 0;
        return !lastMs || nowMs - lastMs >= 30 * 86_400_000;
      })
    );
  } else {
    // Discovery Radio: prioritize unplayed / low-play tracks across library
    opts.onProgress?.('Curating Discovery Radio…');
    const rand = await fetchRandomSongs(server, { size: Math.max(60, targetSize * 2), ...opts }).catch(() => []);
    metadataPool.push(...rand, ...catalog.filter((t) => (musicAnalytics.getCachedStats(opts.profileScope, t.serverId, t.id)?.qualifiedPlays ?? (t.playCount ?? 0)) <= 2));
  }

  // Final safety fallback if pool is still small
  if (serverRecs.length + metadataPool.length < Math.min(12, targetSize)) {
    const extra = await fetchRandomSongs(server, { size: targetSize, ...opts }).catch(() => []);
    metadataPool.push(...extra);
  }

  if (opts.signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  // Cache any fetched tracks into catalog passively
  void musicCatalog.upsertTracks(opts.profileScope, [...serverRecs, ...metadataPool]);

  const combined = [...serverRecs, ...metadataPool];
  const artistAttribution = await loadArtistAttribution(opts.profileScope, { catalog: combined });
  const tracks = diversifyAndRankRadioPool(combined, {
    profileScope: opts.profileScope,
    prefs,
    excludeTrackIds: opts.excludeTrackIds,
    seedArtist,
    seedGenre,
    artistAttribution,
  });

  const hasServerRecs = serverRecs.length > 0;
  const usedFallback = metadataPool.length > 0 && serverRecs.length < tracks.length;
  const sourceBasis: RadioGenerationResult['sourceBasis'] =
    hasServerRecs && !usedFallback
      ? 'navidrome_recommendations'
      : hasServerRecs
        ? 'hybrid_recommendations_and_metadata'
        : 'metadata_and_history_fallback';

  const sourceDescription =
    sourceBasis === 'navidrome_recommendations'
      ? 'Generated from Navidrome similar-song recommendations API.'
      : sourceBasis === 'hybrid_recommendations_and_metadata'
        ? 'Combined Navidrome recommendations with library metadata & your listening preferences.'
        : 'Generated transparently from library metadata (artist, genre, year) and your Planaday ratings/history — not audio-waveform similarity.';

  return { tracks, seed, sourceBasis, sourceDescription };
}
