import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Clock, FastForward, Pause, Play, RefreshCw, SkipForward, Star } from 'lucide-react';
import type { EnrichedLibraryTrack, MusicLibraryFilterCriteria } from '../../core/musicCatalog';
import { musicPlayer } from '../../core/musicPlayer';
import { buildRatingQueue, type RatingQueueSourceMode } from '../../core/musicPlaylistStats';
import { formatHalfStars, musicRatings } from '../../core/musicRatings';
import type { NavidromeTrack } from '../../core/navidrome';
import type { MusicConfig } from '../../core/types';
import { StarRatingControl } from './StarRatingControl';
import type { ArtistAttribution } from '../../core/musicArtistAttribution';

interface MusicRatingQueueViewProps {
  profileScope: string;
  musicCfg: MusicConfig;
  enrichedTracks: EnrichedLibraryTrack[];
  allGenres: string[];
  artistAttribution?: ArtistAttribution;
  onPatchMusic: (patch: Partial<MusicConfig>) => void;
  onRateTrack: (track: NavidromeTrack, halfStars: number, source?: 'rating_queue') => Promise<void> | void;
  onPlayQueueTracks: (tracks: NavidromeTrack[], startIndex?: number) => void;
  onToast: (msg: string) => void;
}

export const MusicRatingQueueView: React.FC<MusicRatingQueueViewProps> = ({
  profileScope,
  musicCfg,
  enrichedTracks,
  allGenres,
  artistAttribution,
  onPatchMusic,
  onRateTrack,
  onPlayQueueTracks,
  onToast,
}) => {
  const snap = useSyncExternalStore(musicPlayer.subscribe, musicPlayer.getSnapshot);
  useSyncExternalStore(musicRatings.subscribe, musicRatings.getVersion);

  const prefs = musicCfg.ratingQueuePrefs ?? { autoAdvanceOnRate: true, previewSeconds: 0, fullSongMode: true };
  const [sourceMode, setSourceMode] = useState<RatingQueueSourceMode>('unrated');
  const [artistQuery, setArtistQuery] = useState('');
  const [albumQuery, setAlbumQuery] = useState('');
  const [recentDays, setRecentDays] = useState(45);
  const [staleDays, setStaleDays] = useState(180);
  const [customGenre, setCustomGenre] = useState('');
  const [customLossless, setCustomLossless] = useState(false);

  const [queueItems, setQueueItems] = useState<EnrichedLibraryTrack[]>([]);
  const [cursor, setCursor] = useState(0);
  const [ratedThisSession, setRatedThisSession] = useState(0);
  const [deferredIds, setDeferredIds] = useState<string[]>([]);
  const previewTimerRef = useRef<number | null>(null);

  const buildQueueNow = () => {
    const customFilter: MusicLibraryFilterCriteria = {
      genres: customGenre ? [customGenre] : undefined,
      losslessOnly: customLossless || undefined,
    };
    const next = buildRatingQueue(enrichedTracks, profileScope, {
      mode: sourceMode,
      artistName: artistQuery,
      albumName: albumQuery,
      recentDays,
      staleDays,
      customFilter,
      artistAttribution,
      limit: 120,
    });
    setQueueItems(next);
    setCursor(0);
    setDeferredIds([]);
    if (next.length > 0) {
      onPlayQueueTracks(next.map((x) => x.track), 0);
      onToast(`Rating Queue ready: ${next.length} songs`);
    } else {
      onToast('No songs matched that rating queue source.');
    }
  };

  // Auto-initialize once when catalog is available and queue empty
  useEffect(() => {
    if (queueItems.length === 0 && enrichedTracks.length > 0) {
      const initial = buildRatingQueue(enrichedTracks, profileScope, { mode: 'unrated', limit: 80 });
      setQueueItems(initial);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enrichedTracks.length]);

  const currentItem = queueItems[cursor] ?? null;
  const currentLiveRating = useMemo(() => {
    if (!currentItem) return 0;
    return musicRatings.getCachedHalfStars(profileScope, currentItem.track.serverId, currentItem.track.id);
  }, [currentItem, profileScope, snap.currentTrack?.id, ratedThisSession]);

  // Configurable preview length auto-advance (when fullSongMode is off and previewSeconds > 0)
  useEffect(() => {
    if (previewTimerRef.current) {
      window.clearTimeout(previewTimerRef.current);
      previewTimerRef.current = null;
    }
    if (!currentItem || prefs.fullSongMode || !prefs.previewSeconds || !snap.playing) return;
    if (snap.currentTrack?.id !== currentItem.track.id) return;
    previewTimerRef.current = window.setTimeout(() => {
      void musicPlayer.pause();
      onToast(`Preview (${prefs.previewSeconds}s) ended — pick a rating or Skip`);
    }, prefs.previewSeconds * 1000);
    return () => {
      if (previewTimerRef.current) window.clearTimeout(previewTimerRef.current);
    };
  }, [currentItem?.track.id, prefs.fullSongMode, prefs.previewSeconds, snap.playing, snap.currentTrack?.id]);

  const updatePrefs = (patch: Partial<typeof prefs>) => {
    onPatchMusic({ ratingQueuePrefs: { ...prefs, ...patch } });
  };

  const advanceTo = (nextIdx: number) => {
    if (nextIdx >= queueItems.length) {
      onToast(`Finished Rating Queue! Rated ${ratedThisSession} songs.`);
      return;
    }
    setCursor(nextIdx);
    onPlayQueueTracks(queueItems.map((x) => x.track), nextIdx);
  };

  const handleSubmitRating = async (halfStars: number) => {
    if (!currentItem) return;
    await onRateTrack(currentItem.track, halfStars, 'rating_queue');
    setRatedThisSession((c) => c + 1);
    onToast(`Rated "${currentItem.track.title}" ${formatHalfStars(halfStars)} — Unrated smart playlists updated`);
    if (prefs.autoAdvanceOnRate) {
      advanceTo(cursor + 1);
    }
  };

  const handleRateLater = () => {
    if (!currentItem) return;
    setDeferredIds((prev) => [...prev, currentItem.track.id]);
    const next = [...queueItems];
    const [moved] = next.splice(cursor, 1);
    next.push(moved);
    setQueueItems(next);
    if (next[cursor]) {
      onPlayQueueTracks(next.map((x) => x.track), cursor);
    }
  };

  const handleSkip = () => {
    advanceTo(cursor + 1);
  };

  return (
    <div className="dp-stack" style={{ gap: '0.85rem' }}>
      {/* Queue Generator Controls */}
      <div className="dp-card dp-stack" style={{ gap: '0.65rem' }}>
        <div className="dp-row-between" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
          <div>
            <strong><Star size={15} style={{ verticalAlign: '-2px' }} /> Dedicated Rating Queue</strong>
            <div className="dp-muted" style={{ fontSize: '0.78rem' }}>
              Rapidly evaluate songs on Planaday’s exact 10-star half-step scale. Newly rated songs immediately drop out of Unrated smart playlists.
            </div>
          </div>
          <span className="dp-badge">Rated this session: {ratedThisSession}</span>
        </div>

        <div className="dp-music-inline-filters">
          <label className="dp-field-inline">
            <span>Queue Source</span>
            <select className="dp-input" value={sourceMode} onChange={(e) => setSourceMode(e.target.value as RatingQueueSourceMode)}>
              <option value="unrated">Unrated Songs</option>
              <option value="artist">Selected Artist</option>
              <option value="album">Selected Album</option>
              <option value="recently_added">Recently Added Songs</option>
              <option value="stale_ratings">Ratings Unchanged Recently</option>
              <option value="uncertain_ratings">Uncertain / Frequently Changed Ratings</option>
              <option value="custom_filter">Custom Filter</option>
            </select>
          </label>

          {sourceMode === 'artist' && (
            <input className="dp-input" placeholder="Artist name…" value={artistQuery} onChange={(e) => setArtistQuery(e.target.value)} />
          )}
          {sourceMode === 'album' && (
            <input className="dp-input" placeholder="Album title…" value={albumQuery} onChange={(e) => setAlbumQuery(e.target.value)} />
          )}
          {sourceMode === 'recently_added' && (
            <label className="dp-field-inline">
              <span>Days</span>
              <input type="number" className="dp-input" style={{ width: 76 }} value={recentDays} onChange={(e) => setRecentDays(Math.max(1, Number(e.target.value) || 30))} />
            </label>
          )}
          {sourceMode === 'stale_ratings' && (
            <label className="dp-field-inline">
              <span>Older than days</span>
              <input type="number" className="dp-input" style={{ width: 84 }} value={staleDays} onChange={(e) => setStaleDays(Math.max(1, Number(e.target.value) || 180))} />
            </label>
          )}
          {sourceMode === 'custom_filter' && (
            <>
              <select className="dp-input" value={customGenre} onChange={(e) => setCustomGenre(e.target.value)}>
                <option value="">Any Genre</option>
                {allGenres.map((g) => <option key={g} value={g}>{g}</option>)}
              </select>
              <label className="dp-row" style={{ gap: '0.3rem', fontSize: '0.82rem' }}>
                <input type="checkbox" checked={customLossless} onChange={(e) => setCustomLossless(e.target.checked)} />
                Lossless only
              </label>
            </>
          )}

          <button type="button" className="dp-btn dp-btn-sm dp-btn-primary" onClick={buildQueueNow}>
            <RefreshCw size={13} /> Build &amp; Play Queue
          </button>
        </div>

        <div className="dp-row" style={{ gap: '0.75rem', flexWrap: 'wrap', fontSize: '0.82rem' }}>
          <label className="dp-row" style={{ gap: '0.35rem' }}>
            <input
              type="checkbox"
              checked={prefs.autoAdvanceOnRate}
              onChange={(e) => updatePrefs({ autoAdvanceOnRate: e.target.checked })}
            />
            Auto-advance to next song after rating
          </label>
          <label className="dp-field-inline">
            <span>Playback Mode</span>
            <select
              className="dp-input"
              value={prefs.fullSongMode ? '0' : String(prefs.previewSeconds || 30)}
              onChange={(e) => {
                const sec = Number(e.target.value);
                updatePrefs({ fullSongMode: sec === 0, previewSeconds: sec });
              }}
            >
              <option value="0">Full Song Playback</option>
              <option value="15">15s Preview</option>
              <option value="30">30s Preview</option>
              <option value="45">45s Preview</option>
              <option value="60">60s Preview</option>
            </select>
          </label>
        </div>
      </div>

      {/* Prominent Active Rating Stage */}
      {currentItem ? (
        <div className="dp-card dp-stack" style={{ gap: '0.85rem', alignItems: 'center', textAlign: 'center', padding: '1.25rem' }}>
          <div className="dp-muted" style={{ fontSize: '0.8rem' }}>
            Song {cursor + 1} of {queueItems.length} · {deferredIds.length > 0 ? `${deferredIds.length} deferred to end` : 'Active evaluation'}
          </div>
          <div>
            <h3 style={{ margin: 0 }}>{currentItem.track.title}</h3>
            <div className="dp-muted" style={{ fontSize: '0.88rem' }}>
              {currentItem.track.artist} — {currentItem.track.album} {currentItem.track.year ? `(${currentItem.track.year})` : ''}
            </div>
            <div className="dp-row" style={{ justifyContent: 'center', gap: '0.4rem', marginTop: '0.35rem', flexWrap: 'wrap' }}>
              <span className="dp-badge">Current: {formatHalfStars(currentLiveRating)}</span>
              <span className="dp-badge">{currentItem.playCount} plays</span>
              <span className="dp-badge">{(currentItem.formatLower || 'audio').toUpperCase()}</span>
            </div>
          </div>

          <div className="dp-row" style={{ gap: '0.45rem', flexWrap: 'wrap', justifyContent: 'center' }}>
            <button
              type="button"
              className="dp-btn dp-btn-primary"
              onClick={() => {
                if (snap.currentTrack?.id === currentItem.track.id) {
                  void musicPlayer.togglePlayPause();
                } else {
                  onPlayQueueTracks(queueItems.map((x) => x.track), cursor);
                }
              }}
            >
              {snap.currentTrack?.id === currentItem.track.id && snap.playing ? <Pause size={15} /> : <Play size={15} />}
              {snap.currentTrack?.id === currentItem.track.id && snap.playing ? 'Pause' : 'Play Song'}
            </button>
            <button
              type="button"
              className="dp-btn"
              onClick={() => {
                const target = Math.max(0, Math.floor((currentItem.track.durationSec || 180) * 0.35));
                void musicPlayer.seekTo(target);
              }}
            >
              <FastForward size={14} /> Jump to Chorus (35%)
            </button>
            <button type="button" className="dp-btn" onClick={handleRateLater}>
              <Clock size={14} /> Rate Later
            </button>
            <button type="button" className="dp-btn" onClick={handleSkip}>
              <SkipForward size={14} /> Skip
            </button>
          </div>

          <div style={{ width: '100%', maxWidth: 540 }}>
            <StarRatingControl
              halfStars={currentLiveRating}
              allowHalfStarMinimum={Boolean(musicCfg.allowHalfStarMinimum)}
              onChange={(h) => void handleSubmitRating(h)}
            />
          </div>
        </div>
      ) : (
        <div className="dp-card dp-muted" style={{ fontSize: '0.86rem' }}>
          Click <strong>Build &amp; Play Queue</strong> above to start rating songs from your library.
        </div>
      )}

      {/* Upcoming Queue Preview */}
      {queueItems.length > 0 && (
        <div className="dp-card dp-stack" style={{ gap: '0.45rem' }}>
          <strong>Up Next in Rating Queue ({Math.max(0, queueItems.length - cursor - 1)})</strong>
          <div className="dp-music-track-list">
            {queueItems.slice(cursor + 1, cursor + 16).map((item, offset) => (
              <div key={`${item.track.id}_${offset}`} className="dp-music-track-row">
                <span className="dp-muted" style={{ width: 26 }}>{cursor + 2 + offset}</span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 600 }}>{item.track.title}</div>
                  <div className="dp-muted" style={{ fontSize: '0.75rem' }}>{item.track.artist} · {item.track.album}</div>
                </div>
                <span className="dp-badge">{formatHalfStars(musicRatings.getCachedHalfStars(profileScope, item.track.serverId, item.track.id))}</span>
                <button type="button" className="dp-btn dp-btn-sm" onClick={() => advanceTo(cursor + 1 + offset)}>
                  Jump
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
