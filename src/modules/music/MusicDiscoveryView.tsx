import React, { useMemo, useState } from 'react';
import {
  Compass,
  Disc3,
  Flame,
  ListPlus,
  Play,
  Radio,
  Shuffle,
  Sliders,
  Sparkles,
  User,
} from 'lucide-react';
import type { EnrichedLibraryTrack } from '../../core/musicCatalog';
import {
  computeAlbumCompletion,
  computeArtistCompletion,
  DEFAULT_FORGOTTEN_FAVORITES_CRITERIA,
  getForgottenFavorites,
  getNeverPlayedBreakdown,
} from '../../core/musicDiagnostics';
import {
  buildDailyAndWeeklyMixes,
  buildStatisticalQueue,
  buildWeightedRecommendations,
  type StatisticalQueueCondition,
} from '../../core/musicPlaylistStats';
import { formatHalfStars } from '../../core/musicRatings';
import type { ArtistAttribution } from '../../core/musicArtistAttribution';
import type { NavidromeTrack } from '../../core/navidrome';
import type { MusicConfig, MusicForgottenFavoritesCriteria, MusicRecommendationWeights } from '../../core/types';

interface MusicDiscoveryViewProps {
  musicCfg: MusicConfig;
  enrichedTracks: EnrichedLibraryTrack[];
  excludedDuplicateIds: ReadonlySet<string>;
  onPatchMusic: (patch: Partial<MusicConfig>) => void;
  onPlayTracks: (tracks: NavidromeTrack[], label?: string, queueSource?: 'daily_mix' | 'album' | 'artist' | 'direct') => void;
  onShuffleTracks: (tracks: NavidromeTrack[], scopeKey: string, label: string) => void;
  onStartForgottenRadio: () => void;
  onOpenPlaylistModal: (tracks: NavidromeTrack[], defaultName?: string) => void;
  onOpenAlbum?: (albumId: string) => void;
  onOpenArtist?: (artistId: string, serverId: string) => void;
  artistAttribution?: ArtistAttribution;
  onOpenRatingQueue?: () => void;
}

type DiscoverySubTab = 'forgotten' | 'never_played' | 'completion' | 'mixes';
type NeverPlayedSub = 'songs' | 'albums' | 'artists' | 'recent' | 'partial' | 'unrated';

function fmtDur(sec: number): string {
  const s = Math.max(0, Math.floor(sec || 0));
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, '0')}`;
}

export const MusicDiscoveryView: React.FC<MusicDiscoveryViewProps> = ({
  musicCfg,
  enrichedTracks,
  excludedDuplicateIds,
  onPatchMusic,
  onPlayTracks,
  onShuffleTracks,
  onStartForgottenRadio,
  onOpenPlaylistModal,
  onOpenAlbum,
  onOpenArtist,
  onOpenRatingQueue,
  artistAttribution,
}) => {
  const [tab, setTab] = useState<DiscoverySubTab>('forgotten');
  const [npSub, setNpSub] = useState<NeverPlayedSub>('songs');
  const [recentDays, setRecentDays] = useState(60);
  const [completionScope, setCompletionScope] = useState<'albums' | 'artists'>('albums');
  const [completionFilter, setCompletionFilter] = useState<'all' | 'unfinished' | 'completed' | 'unstarted'>('all');
  const [statQueueCond, setStatQueueCond] = useState<StatisticalQueueCondition>('high_completion_low_plays');

  const ffCriteria: MusicForgottenFavoritesCriteria = useMemo(
    () => ({ ...DEFAULT_FORGOTTEN_FAVORITES_CRITERIA, ...(musicCfg.forgottenFavoritesCriteria ?? {}) }),
    [musicCfg.forgottenFavoritesCriteria]
  );

  const recWeights: MusicRecommendationWeights = useMemo(
    () => ({
      ratingWeight: 0.35,
      recencyWeight: 0.2,
      discoveryWeight: 0.25,
      completionWeight: 0.25,
      skipPenaltyWeight: 0.45,
      genreAffinityWeight: 0.25,
      ...(musicCfg.recommendationWeights ?? {}),
    }),
    [musicCfg.recommendationWeights]
  );

  const forgotten = useMemo(() => getForgottenFavorites(enrichedTracks, ffCriteria), [enrichedTracks, ffCriteria]);
  const neverPlayed = useMemo(() => getNeverPlayedBreakdown(enrichedTracks, recentDays, undefined, artistAttribution), [enrichedTracks, recentDays, artistAttribution]);
  const albumCompletion = useMemo(() => computeAlbumCompletion(enrichedTracks), [enrichedTracks]);
  const artistCompletion = useMemo(() => computeArtistCompletion(enrichedTracks, artistAttribution), [enrichedTracks, artistAttribution]);
  const mixes = useMemo(
    () => buildDailyAndWeeklyMixes(enrichedTracks, recWeights, { excludedDuplicateIds }),
    [enrichedTracks, recWeights, excludedDuplicateIds]
  );
  const customWeightedRecs = useMemo(
    () => buildWeightedRecommendations(enrichedTracks, recWeights, { size: 30, excludedDuplicateIds }),
    [enrichedTracks, recWeights, excludedDuplicateIds]
  );
  const statQueue = useMemo(
    () => buildStatisticalQueue(enrichedTracks, statQueueCond, 40),
    [enrichedTracks, statQueueCond]
  );

  const filteredAlbums = useMemo(() => {
    return albumCompletion.filter((a) => {
      if (completionFilter === 'unfinished') return a.tracksStarted > 0 && a.tracksCompleted < a.totalTracks;
      if (completionFilter === 'completed') return a.totalTracks > 0 && a.tracksCompleted === a.totalTracks;
      if (completionFilter === 'unstarted') return a.tracksStarted === 0;
      return true;
    });
  }, [albumCompletion, completionFilter]);

  const filteredArtists = useMemo(() => {
    return artistCompletion.filter((a) => {
      if (completionFilter === 'unfinished') return a.tracksStarted > 0 && a.tracksCompleted < a.totalTracks;
      if (completionFilter === 'completed') return a.totalTracks > 0 && a.tracksCompleted === a.totalTracks;
      if (completionFilter === 'unstarted') return a.tracksStarted === 0;
      return true;
    });
  }, [artistCompletion, completionFilter]);

  const updateFF = (patch: Partial<MusicForgottenFavoritesCriteria>) => {
    onPatchMusic({ forgottenFavoritesCriteria: { ...ffCriteria, ...patch } });
  };

  const updateWeights = (patch: Partial<MusicRecommendationWeights>) => {
    onPatchMusic({ recommendationWeights: { ...recWeights, ...patch } });
  };

  return (
    <div className="dp-stack" style={{ gap: '0.85rem' }}>
      {/* Accessible single-row scrollable sub-tablist */}
      <div className="dp-music-tablist" role="tablist" aria-label="Music Discovery Sections">
        {[
          { id: 'forgotten', label: `Forgotten Favorites (${forgotten.length})` },
          { id: 'never_played', label: `Never-Played (${neverPlayed.confirmedNeverPlayedSongs.length})` },
          { id: 'completion', label: `Album & Artist Completion` },
          { id: 'mixes', label: `Daily & Weekly Mixes` },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            className="dp-music-tab"
            onClick={() => setTab(t.id as DiscoverySubTab)}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* 1. FORGOTTEN FAVORITES */}
      {tab === 'forgotten' && (
        <div className="dp-card dp-stack" style={{ gap: '0.75rem' }}>
          <div className="dp-row-between" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
            <div>
              <strong><Flame size={15} style={{ verticalAlign: '-2px' }} /> Forgotten Favorites</strong>
              <div className="dp-muted" style={{ fontSize: '0.78rem' }}>
                Highly rated songs you loved previously that haven’t been played recently.
              </div>
            </div>
            <div className="dp-row" style={{ gap: '0.35rem', flexWrap: 'wrap' }}>
              <button
                type="button"
                className="dp-btn dp-btn-sm dp-btn-primary"
                disabled={!forgotten.length}
                onClick={() => onPlayTracks(forgotten.map((f) => f.track), 'Forgotten Favorites', 'direct')}
              >
                <Play size={13} /> Play ({forgotten.length})
              </button>
              <button
                type="button"
                className="dp-btn dp-btn-sm"
                disabled={!forgotten.length}
                onClick={() => onShuffleTracks(forgotten.map((f) => f.track), 'forgotten_favorites', 'Forgotten Favorites')}
              >
                <Shuffle size={13} /> Shuffle
              </button>
              <button type="button" className="dp-btn dp-btn-sm" onClick={onStartForgottenRadio}>
                <Radio size={13} /> Rediscovery Radio
              </button>
              <button
                type="button"
                className="dp-btn dp-btn-sm"
                disabled={!forgotten.length}
                onClick={() => onOpenPlaylistModal(forgotten.map((f) => f.track), 'Forgotten Favorites')}
              >
                <ListPlus size={13} /> Save Playlist
              </button>
            </div>
          </div>

          <div className="dp-music-inline-filters">
            <label className="dp-field-inline">
              <span>Min Rating</span>
              <select
                className="dp-input"
                value={ffCriteria.minRatingHalfStars}
                onChange={(e) => updateFF({ minRatingHalfStars: Number(e.target.value) })}
              >
                {[12, 14, 15, 16, 17, 18, 19, 20].map((h) => (
                  <option key={h} value={h}>{formatHalfStars(h)}+</option>
                ))}
              </select>
            </label>
            <label className="dp-field-inline">
              <span>Min Historical Plays</span>
              <input
                type="number"
                className="dp-input"
                min={0}
                max={100}
                value={ffCriteria.minHistoricalPlays}
                onChange={(e) => updateFF({ minHistoricalPlays: Math.max(0, Number(e.target.value) || 0) })}
                style={{ width: 76 }}
              />
            </label>
            <label className="dp-field-inline">
              <span>Days Since Last Played</span>
              <input
                type="number"
                className="dp-input"
                min={1}
                max={1000}
                value={ffCriteria.minDaysSinceLastPlayed}
                onChange={(e) => updateFF({ minDaysSinceLastPlayed: Math.max(1, Number(e.target.value) || 30) })}
                style={{ width: 84 }}
              />
            </label>
          </div>

          {forgotten.length === 0 ? (
            <div className="dp-muted" style={{ fontSize: '0.84rem' }}>
              No tracks match the current criteria ({formatHalfStars(ffCriteria.minRatingHalfStars)}+, {ffCriteria.minHistoricalPlays}+ plays, {ffCriteria.minDaysSinceLastPlayed}+ days unheard). Try lowering the threshold or rating more songs.
            </div>
          ) : (
            <div className="dp-music-track-list">
              {forgotten.slice(0, 60).map((item, idx) => (
                <div key={item.track.id} className="dp-music-track-row">
                  <span className="dp-muted" style={{ width: 24 }}>{idx + 1}</span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 600 }}>{item.track.title}</div>
                    <div className="dp-muted" style={{ fontSize: '0.76rem' }}>
                      {item.track.artist} · {item.track.album}
                    </div>
                  </div>
                  <span className="dp-badge">{formatHalfStars(item.ratingHalfStars)}</span>
                  <span className="dp-badge">{Math.max(item.measuredPlays, item.importedNavidromePlays)} plays</span>
                  <span className="dp-muted" style={{ fontSize: '0.75rem' }}>
                    {item.daysSinceLastPlayed !== null ? `${item.daysSinceLastPlayed}d ago` : 'Pre-Planaday'}
                  </span>
                  <button
                    type="button"
                    className="dp-btn dp-btn-sm"
                    onClick={() => onPlayTracks([item.track], item.track.title, 'direct')}
                    aria-label={`Play ${item.track.title}`}
                  >
                    <Play size={13} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 2. NEVER-PLAYED EXPLORER */}
      {tab === 'never_played' && (
        <div className="dp-card dp-stack" style={{ gap: '0.75rem' }}>
          <div className="dp-row-between" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
            <div>
              <strong><Compass size={15} style={{ verticalAlign: '-2px' }} /> Never-Played &amp; Unheard Music</strong>
              <div className="dp-muted" style={{ fontSize: '0.78rem' }}>
                Distinguishes confirmed unheard songs (0 Planaday &amp; 0 Navidrome plays) from songs played before Planaday began tracking ({neverPlayed.unknownPrePlanadaySongs.length} pre-Planaday).
              </div>
            </div>
            <div className="dp-row" style={{ gap: '0.35rem', flexWrap: 'wrap' }}>
              {onOpenRatingQueue && (
                <button type="button" className="dp-btn dp-btn-sm" onClick={onOpenRatingQueue}>
                  ⭐ Rate Unrated ({neverPlayed.unratedSongs.length})
                </button>
              )}
              <button
                type="button"
                className="dp-btn dp-btn-sm dp-btn-primary"
                disabled={!neverPlayed.confirmedNeverPlayedSongs.length}
                onClick={() =>
                  onShuffleTracks(
                    neverPlayed.confirmedNeverPlayedSongs.map((x) => x.track),
                    'confirmed_never_played',
                    'Confirmed Never-Played Songs'
                  )
                }
              >
                <Shuffle size={13} /> Shuffle Never-Played
              </button>
            </div>
          </div>

          <div className="dp-music-tablist" role="tablist" aria-label="Never Played Views">
            {[
              { id: 'songs', label: `Songs (${neverPlayed.confirmedNeverPlayedSongs.length})` },
              { id: 'albums', label: `Albums (${neverPlayed.neverPlayedAlbums.length})` },
              { id: 'artists', label: `Artists (${neverPlayed.neverPlayedArtists.length})` },
              { id: 'recent', label: `Recently Added Unheard (${neverPlayed.recentlyAddedUnheardSongs.length})` },
              { id: 'partial', label: `Partially Explored Albums (${neverPlayed.partiallyExploredAlbums.length})` },
              { id: 'unrated', label: `Unrated Songs (${neverPlayed.unratedSongs.length})` },
            ].map((s) => (
              <button
                key={s.id}
                type="button"
                role="tab"
                aria-selected={npSub === s.id}
                className="dp-music-tab"
                onClick={() => setNpSub(s.id as NeverPlayedSub)}
              >
                {s.label}
              </button>
            ))}
          </div>

          {npSub === 'songs' && (
            <div className="dp-stack" style={{ gap: '0.5rem' }}>
              <div className="dp-row" style={{ gap: '0.45rem', flexWrap: 'wrap' }}>
                <span className="dp-badge">✅ Confirmed Never Played: {neverPlayed.confirmedNeverPlayedSongs.length}</span>
                <span className="dp-badge">❓ Unknown Pre-Planaday History (Navidrome &gt;0): {neverPlayed.unknownPrePlanadaySongs.length}</span>
              </div>
              <div className="dp-music-track-list">
                {neverPlayed.confirmedNeverPlayedSongs.slice(0, 60).map((it) => (
                  <div key={it.track.id} className="dp-music-track-row">
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontWeight: 600 }}>{it.track.title}</div>
                      <div className="dp-muted" style={{ fontSize: '0.76rem' }}>{it.track.artist} · {it.track.album}</div>
                    </div>
                    <span className="dp-badge">Confirmed Unheard</span>
                    <span className="dp-muted" style={{ fontSize: '0.76rem' }}>{fmtDur(it.track.durationSec)}</span>
                    <button type="button" className="dp-btn dp-btn-sm" onClick={() => onPlayTracks([it.track], it.track.title, 'direct')}>
                      <Play size={13} />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {npSub === 'albums' && (
            <div className="dp-music-track-list">
              {neverPlayed.neverPlayedAlbums.slice(0, 50).map((al) => (
                <div key={al.albumKey} className="dp-music-track-row">
                  <Disc3 size={16} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 600 }}>{al.albumName}</div>
                    <div className="dp-muted" style={{ fontSize: '0.76rem' }}>
                      {al.artistName} {al.year ? `· ${al.year}` : ''} · {al.totalTracks} tracks
                    </div>
                  </div>
                  {al.albumId && onOpenAlbum && (
                    <button type="button" className="dp-btn dp-btn-sm" onClick={() => onOpenAlbum(al.albumId!)}>Open</button>
                  )}
                  <button type="button" className="dp-btn dp-btn-sm dp-btn-primary" onClick={() => onPlayTracks(al.tracks.map((t) => t.track), al.albumName, 'album')}>
                    <Play size={13} /> Play Album
                  </button>
                </div>
              ))}
            </div>
          )}

          {npSub === 'artists' && (
            <div className="dp-music-track-list">
              {neverPlayed.neverPlayedArtists.slice(0, 50).map((ar) => (
                <div key={ar.artistKey} className="dp-music-track-row">
                  <User size={16} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 600 }}>{ar.artistName}</div>
                    <div className="dp-muted" style={{ fontSize: '0.76rem' }}>
                      {ar.totalAlbums} albums · {ar.totalTracks} unheard tracks
                    </div>
                  </div>
                  {ar.artistId && onOpenArtist && (
                    <button type="button" className="dp-btn dp-btn-sm" onClick={() => onOpenArtist(ar.artistId!, ar.serverId)}>Open</button>
                  )}
                  <button type="button" className="dp-btn dp-btn-sm dp-btn-primary" onClick={() => onPlayTracks(ar.tracks.map((t) => t.track), ar.artistName, 'artist')}>
                    <Play size={13} /> Explore
                  </button>
                </div>
              ))}
            </div>
          )}

          {npSub === 'recent' && (
            <div className="dp-stack" style={{ gap: '0.5rem' }}>
              <div className="dp-row-between">
                <label className="dp-field-inline">
                  <span>Added within last</span>
                  <select className="dp-input" value={recentDays} onChange={(e) => setRecentDays(Number(e.target.value))}>
                    <option value={14}>14 days</option>
                    <option value={30}>30 days</option>
                    <option value={60}>60 days</option>
                    <option value={180}>180 days</option>
                    <option value={365}>1 year</option>
                  </select>
                </label>
                <button
                  type="button"
                  className="dp-btn dp-btn-sm dp-btn-primary"
                  disabled={!neverPlayed.recentlyAddedUnheardSongs.length}
                  onClick={() => onPlayTracks(neverPlayed.recentlyAddedUnheardSongs.map((t) => t.track), 'Recently Added Unheard')}
                >
                  <Play size={13} /> Play All ({neverPlayed.recentlyAddedUnheardSongs.length})
                </button>
              </div>
              <div className="dp-music-track-list">
                {neverPlayed.recentlyAddedUnheardSongs.slice(0, 60).map((it) => (
                  <div key={it.track.id} className="dp-music-track-row">
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontWeight: 600 }}>{it.track.title}</div>
                      <div className="dp-muted" style={{ fontSize: '0.76rem' }}>{it.track.artist} · {it.track.album}</div>
                    </div>
                    <span className="dp-muted" style={{ fontSize: '0.75rem' }}>{it.track.created?.slice(0, 10) || 'Recent'}</span>
                    <button type="button" className="dp-btn dp-btn-sm" onClick={() => onPlayTracks([it.track], it.track.title)}>
                      <Play size={13} />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {npSub === 'partial' && (
            <div className="dp-music-track-list">
              {neverPlayed.partiallyExploredAlbums.slice(0, 50).map((al) => (
                <div key={al.albumKey} className="dp-music-track-row">
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 600 }}>{al.albumName}</div>
                    <div className="dp-muted" style={{ fontSize: '0.76rem' }}>
                      {al.artistName} · {al.tracksCompleted}/{al.totalTracks} completed · {al.tracksNeverPlayed} unheard
                    </div>
                  </div>
                  <span className="dp-badge">{al.explorationPct.toFixed(0)}% explored</span>
                  <button
                    type="button"
                    className="dp-btn dp-btn-sm dp-btn-primary"
                    disabled={!al.incompleteTracks.length}
                    onClick={() => onPlayTracks(al.incompleteTracks.map((t) => t.track), `Finish ${al.albumName}`, 'album')}
                  >
                    <Play size={13} /> Queue Remaining ({al.incompleteTracks.length})
                  </button>
                </div>
              ))}
            </div>
          )}

          {npSub === 'unrated' && (
            <div className="dp-stack" style={{ gap: '0.5rem' }}>
              <div className="dp-row" style={{ gap: '0.4rem' }}>
                <button
                  type="button"
                  className="dp-btn dp-btn-sm dp-btn-primary"
                  disabled={!neverPlayed.unratedSongs.length}
                  onClick={() => onPlayTracks(neverPlayed.unratedSongs.slice(0, 100).map((t) => t.track), 'Unrated Songs')}
                >
                  <Play size={13} /> Play Unrated ({neverPlayed.unratedSongs.length})
                </button>
                {onOpenRatingQueue && (
                  <button type="button" className="dp-btn dp-btn-sm" onClick={onOpenRatingQueue}>
                    Open Dedicated Rating Queue
                  </button>
                )}
              </div>
              <div className="dp-music-track-list">
                {neverPlayed.unratedSongs.slice(0, 60).map((it) => (
                  <div key={it.track.id} className="dp-music-track-row">
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontWeight: 600 }}>{it.track.title}</div>
                      <div className="dp-muted" style={{ fontSize: '0.76rem' }}>{it.track.artist} · {it.track.album}</div>
                    </div>
                    <span className="dp-badge">{it.playCount} plays</span>
                    <button type="button" className="dp-btn dp-btn-sm" onClick={() => onPlayTracks([it.track], it.track.title)}>
                      <Play size={13} />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* 3. ALBUM & ARTIST COMPLETION TRACKING */}
      {tab === 'completion' && (
        <div className="dp-card dp-stack" style={{ gap: '0.75rem' }}>
          <div className="dp-row-between" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
            <div>
              <strong><Disc3 size={15} style={{ verticalAlign: '-2px' }} /> Album &amp; Artist Completion Tracking</strong>
              <div className="dp-muted" style={{ fontSize: '0.78rem' }}>
                Track exploration depth and queue all unheard or incomplete tracks with one click.
              </div>
            </div>
            <div className="dp-row" style={{ gap: '0.35rem', flexWrap: 'wrap' }}>
              <button
                type="button"
                className="dp-btn dp-btn-sm"
                disabled={!neverPlayed.unfinishedAlbums.length}
                onClick={() => {
                  const tracks = neverPlayed.unfinishedAlbums.flatMap((a) => a.incompleteTracks).slice(0, 120).map((t) => t.track);
                  onOpenPlaylistModal(tracks, 'Unfinished Albums');
                }}
              >
                <ListPlus size={13} /> Unfinished Albums Playlist
              </button>
              <button
                type="button"
                className="dp-btn dp-btn-sm"
                disabled={!neverPlayed.unexploredArtists.length}
                onClick={() => {
                  const tracks = neverPlayed.unexploredArtists.flatMap((a) => a.unheardTracks).slice(0, 120).map((t) => t.track);
                  onOpenPlaylistModal(tracks, 'Unexplored Artists');
                }}
              >
                <ListPlus size={13} /> Unexplored Artists Playlist
              </button>
            </div>
          </div>

          <div className="dp-row-between" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
            <div className="dp-row" style={{ gap: '0.3rem' }}>
              <button type="button" className={`dp-btn dp-btn-sm ${completionScope === 'albums' ? 'dp-btn-primary' : ''}`} onClick={() => setCompletionScope('albums')}>
                Albums ({albumCompletion.length})
              </button>
              <button type="button" className={`dp-btn dp-btn-sm ${completionScope === 'artists' ? 'dp-btn-primary' : ''}`} onClick={() => setCompletionScope('artists')}>
                Artists ({artistCompletion.length})
              </button>
            </div>
            <div className="dp-row" style={{ gap: '0.3rem', flexWrap: 'wrap' }}>
              {(['all', 'unfinished', 'completed', 'unstarted'] as const).map((f) => (
                <button key={f} type="button" className={`dp-btn dp-btn-sm ${completionFilter === f ? 'dp-btn-primary' : ''}`} onClick={() => setCompletionFilter(f)}>
                  {f === 'all' ? 'All' : f === 'unfinished' ? 'In Progress' : f === 'completed' ? '100% Complete' : 'Unstarted'}
                </button>
              ))}
            </div>
          </div>

          {completionScope === 'albums' ? (
            <div className="dp-music-track-list">
              {filteredAlbums.slice(0, 60).map((al) => (
                <div key={al.albumKey} className="dp-music-completion-row">
                  <div className="dp-row-between" style={{ gap: '0.5rem', flexWrap: 'wrap' }}>
                    <div>
                      <strong>{al.albumName}</strong>{' '}
                      <span className="dp-muted" style={{ fontSize: '0.78rem' }}>— {al.artistName}{al.year ? ` (${al.year})` : ''}</span>
                    </div>
                    <div className="dp-row" style={{ gap: '0.3rem', flexWrap: 'wrap' }}>
                      {al.unheardTracks.length > 0 && (
                        <button type="button" className="dp-btn dp-btn-sm" onClick={() => onPlayTracks(al.unheardTracks.map((t) => t.track), `Unheard · ${al.albumName}`, 'album')}>
                          <Play size={12} /> Queue Unheard ({al.unheardTracks.length})
                        </button>
                      )}
                      {al.incompleteTracks.length > 0 && (
                        <button type="button" className="dp-btn dp-btn-sm dp-btn-primary" onClick={() => onPlayTracks(al.incompleteTracks.map((t) => t.track), `Incomplete · ${al.albumName}`, 'album')}>
                          <Play size={12} /> Finish ({al.incompleteTracks.length})
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="dp-music-progress-bar" role="progressbar" aria-valuenow={al.explorationPct} aria-valuemin={0} aria-valuemax={100}>
                    <div style={{ width: `${al.explorationPct}%` }} />
                  </div>
                  <div className="dp-muted" style={{ fontSize: '0.75rem' }}>
                    {al.totalTracks} tracks · {al.tracksStarted} started · {al.tracksCompleted} completed · {al.tracksRated} rated · {al.tracksNeverPlayed} never played · Avg completion {al.avgCompletionPct.toFixed(0)}% · {(al.totalListenedSec / 60).toFixed(1)}m listened · Exploration {al.explorationPct.toFixed(0)}%
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="dp-music-track-list">
              {filteredArtists.slice(0, 60).map((ar) => (
                <div key={ar.artistKey} className="dp-music-completion-row">
                  <div className="dp-row-between" style={{ gap: '0.5rem', flexWrap: 'wrap' }}>
                    <div>
                      <strong>{ar.artistName}</strong>{' '}
                      <span className="dp-muted" style={{ fontSize: '0.78rem' }}>· {ar.completedAlbums}/{ar.totalAlbums} albums completed</span>
                    </div>
                    <div className="dp-row" style={{ gap: '0.3rem', flexWrap: 'wrap' }}>
                      {ar.unheardTracks.length > 0 && (
                        <button type="button" className="dp-btn dp-btn-sm dp-btn-primary" onClick={() => onPlayTracks(ar.unheardTracks.map((t) => t.track), `Unheard · ${ar.artistName}`, 'artist')}>
                          <Play size={12} /> Queue Unheard ({ar.unheardTracks.length})
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="dp-music-progress-bar" role="progressbar" aria-valuenow={ar.explorationPct} aria-valuemin={0} aria-valuemax={100}>
                    <div style={{ width: `${ar.explorationPct}%` }} />
                  </div>
                  <div className="dp-muted" style={{ fontSize: '0.75rem' }}>
                    {ar.totalTracks} tracks · {ar.tracksStarted} started · {ar.tracksCompleted} completed · {ar.tracksRated} rated · {ar.tracksNeverPlayed} never played · Avg completion {ar.avgCompletionPct.toFixed(0)}% · {(ar.totalListenedSec / 60).toFixed(1)}m · Exploration {ar.explorationPct.toFixed(0)}%
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 4. DAILY & WEEKLY MIXES + WEIGHTED RECOMMENDATIONS + STATISTICAL QUEUE */}
      {tab === 'mixes' && (
        <div className="dp-stack" style={{ gap: '0.85rem' }}>
          <div className="dp-card dp-stack" style={{ gap: '0.65rem' }}>
            <strong><Sparkles size={15} style={{ verticalAlign: '-2px' }} /> Automatic Daily &amp; Weekly Mixes</strong>
            <div className="dp-music-grid-2">
              {mixes.map((mix) => (
                <div key={mix.id} className="dp-music-mix-card">
                  <div className="dp-row-between">
                    <strong>{mix.emoji} {mix.name}</strong>
                    <span className="dp-badge">{mix.cadence === 'daily' ? 'Daily' : 'Weekly'}</span>
                  </div>
                  <div className="dp-muted" style={{ fontSize: '0.78rem' }}>{mix.subtitle}</div>
                  <div className="dp-row" style={{ gap: '0.35rem', marginTop: '0.35rem' }}>
                    <button type="button" className="dp-btn dp-btn-sm dp-btn-primary" onClick={() => onPlayTracks(mix.tracks.map((t) => t.track), mix.name, 'daily_mix')}>
                      <Play size={13} /> Play ({mix.tracks.length})
                    </button>
                    <button type="button" className="dp-btn dp-btn-sm" onClick={() => onOpenPlaylistModal(mix.tracks.map((t) => t.track), mix.name)}>
                      <ListPlus size={13} /> Save
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Configurable Weighted Recommendations */}
          <div className="dp-card dp-stack" style={{ gap: '0.65rem' }}>
            <div className="dp-row-between" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
              <div>
                <strong><Sliders size={15} style={{ verticalAlign: '-2px' }} /> Configurable Weighted Recommendations</strong>
                <div className="dp-muted" style={{ fontSize: '0.78rem' }}>
                  Tune weights directly — computed locally from your Planaday ratings, completion %, recency, and genre affinity.
                </div>
              </div>
              <button
                type="button"
                className="dp-btn dp-btn-sm dp-btn-primary"
                disabled={!customWeightedRecs.length}
                onClick={() => onPlayTracks(customWeightedRecs.map((t) => t.track), 'Weighted Recommendations', 'daily_mix')}
              >
                <Play size={13} /> Play Top {customWeightedRecs.length}
              </button>
            </div>
            <div className="dp-music-grid-2">
              {([
                ['ratingWeight', 'Rating Boost'],
                ['discoveryWeight', 'Unheard Discovery'],
                ['recencyWeight', 'Long-Unheard Rediscovery'],
                ['completionWeight', 'High Completion %'],
                ['genreAffinityWeight', 'Top Genre Affinity'],
                ['skipPenaltyWeight', 'Skip Penalty'],
              ] as const).map(([key, label]) => (
                <label key={key} className="dp-stack" style={{ gap: '0.2rem', fontSize: '0.8rem' }}>
                  <span className="dp-row-between">
                    <span>{label}</span>
                    <strong>{Math.round((recWeights[key] ?? 0) * 100)}%</strong>
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={Math.round((recWeights[key] ?? 0) * 100)}
                    onChange={(e) => updateWeights({ [key]: Number(e.target.value) / 100 })}
                  />
                </label>
              ))}
            </div>
          </div>

          {/* Statistical Queue Generator */}
          <div className="dp-card dp-stack" style={{ gap: '0.6rem' }}>
            <div className="dp-row-between" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
              <strong>Automatic Statistical Queue Generator</strong>
              <div className="dp-row" style={{ gap: '0.35rem', flexWrap: 'wrap' }}>
                <select className="dp-input" value={statQueueCond} onChange={(e) => setStatQueueCond(e.target.value as StatisticalQueueCondition)}>
                  <option value="high_completion_low_plays">High Completion (85%+) &amp; Low Plays (&lt;=5)</option>
                  <option value="high_rating_long_unheard">High Rating (8★+) &amp; 30+ Days Unheard</option>
                  <option value="zero_skips_favorites">Zero-Skip Favorites</option>
                  <option value="lossless_top_rated">Lossless Top-Rated (7★+)</option>
                  <option value="recently_added_unrated">Recently Added &amp; Unrated</option>
                </select>
                <button
                  type="button"
                  className="dp-btn dp-btn-sm dp-btn-primary"
                  disabled={!statQueue.length}
                  onClick={() => onPlayTracks(statQueue.map((t) => t.track), 'Statistical Queue', 'direct')}
                >
                  <Play size={13} /> Queue {statQueue.length} Tracks
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
