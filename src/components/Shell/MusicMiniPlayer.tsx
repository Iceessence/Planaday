import React, { Suspense, lazy, useEffect, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { ListMusic, Maximize2, Music2, Pause, Play, SkipBack, SkipForward, Star } from 'lucide-react';
import { useApp } from '../../core/AppContext';
import { musicPlayer } from '../../core/musicPlayer';
import { formatHalfStars, musicRatings } from '../../core/musicRatings';
import { getServersForActiveProfile } from '../../core/navidrome';
import { getOfflineProfileScope } from '../../core/offlineMusic';
import '../../styles/music.css';

const LazyNowPlayingOverlay = lazy(() =>
  import('../../modules/music/NowPlayingOverlay').then((m) => ({ default: m.NowPlayingOverlay }))
);

const LazyQuickRateModal = lazy(() =>
  import('../../modules/music/NowPlayingOverlay').then((m) => ({ default: m.QuickRateModal }))
);

export const NowPlayingPortal: React.FC = React.memo(() => {
  const snap = useSyncExternalStore(musicPlayer.subscribe, musicPlayer.getSnapshot);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    if (snap.nowPlayingOpen && snap.currentTrack) {
      document.documentElement.setAttribute('data-now-playing-open', 'true');
    } else {
      document.documentElement.removeAttribute('data-now-playing-open');
    }
    return () => {
      document.documentElement.removeAttribute('data-now-playing-open');
    };
  }, [snap.nowPlayingOpen, snap.currentTrack]);

  const showOverlay = snap.nowPlayingOpen && Boolean(snap.currentTrack);
  const showQuickRate = snap.quickRateOpen && Boolean(snap.currentTrack);
  if (!showOverlay && !showQuickRate) return null;

  const content = (
    <Suspense fallback={null}>
      {showOverlay && <LazyNowPlayingOverlay />}
      {showQuickRate && <LazyQuickRateModal />}
    </Suspense>
  );

  if (typeof document !== 'undefined' && document.body) {
    return createPortal(content, document.body);
  }
  return content;
});

const MiniPlayerProgressBar: React.FC = React.memo(() => {
  const prog = useSyncExternalStore(musicPlayer.subscribeProgress, musicPlayer.getSnapshot);
  const pct = prog.durationSec > 0 ? Math.min(100, Math.max(0, (prog.positionSec / prog.durationSec) * 100)) : 0;
  return (
    <div
      aria-hidden="true"
      style={{
        position: 'absolute',
        left: 0,
        right: 0,
        top: 0,
        height: 3,
        background: 'var(--dp-surface-2, #f2ebdc)',
        overflow: 'hidden',
        borderRadius: '14px 14px 0 0',
      }}
    >
      <div
        style={{
          width: `${pct}%`,
          height: '100%',
          background: 'var(--dp-accent)',
          transition: 'width 0.35s linear',
        }}
      />
    </div>
  );
});

export const MusicMiniPlayer: React.FC<{ slot: 'bottom' | 'sidebar' | 'topbar' }> = React.memo(({ slot }) => {
  const { settings, setActiveView } = useApp();
  const snap = useSyncExternalStore(musicPlayer.subscribe, musicPlayer.getSnapshot);
  useSyncExternalStore(musicRatings.subscribe, musicRatings.getVersion);

  const musicCfg = settings.musicConfig;
  const preferredPos = musicCfg?.miniPlayerPosition ?? 'bottom';
  const profileScope = getOfflineProfileScope(settings);

  // Sync player context lazily once when mounted in the primary active slot
  useEffect(() => {
    if (preferredPos !== slot) return;
    const servers = getServersForActiveProfile(musicCfg?.servers ?? [], settings.activeProfileId);
    const activeSrv = servers.find((s) => s.id === musicCfg?.activeServerId) ?? servers[0] ?? null;
    musicPlayer.setContext(activeSrv, settings, profileScope);
  }, [preferredPos, slot, musicCfg, settings, profileScope]);

  // Signal mobile FAB clearance when bottom mini-player is active
  const visible = preferredPos === slot && Boolean(snap.currentTrack) && !snap.nowPlayingOpen;
  useEffect(() => {
    if (slot !== 'bottom' || typeof document === 'undefined') return;
    if (visible) document.documentElement.setAttribute('data-music-mini-active', 'true');
    else document.documentElement.removeAttribute('data-music-mini-active');
    return () => {
      document.documentElement.removeAttribute('data-music-mini-active');
    };
  }, [slot, visible]);

  if (!visible || !snap.currentTrack) return null;

  const track = snap.currentTrack;
  const halfStars = musicRatings.getCachedHalfStars(profileScope, track.serverId, track.id);

  return (
    <div
      className={`dp-music-miniplayer pos-${slot}`}
      role="region"
      aria-label="Global music mini-player"
      style={{ position: slot === 'bottom' ? undefined : 'relative' }}
    >
      <MiniPlayerProgressBar />

      <button
        type="button"
        onClick={() => musicPlayer.setNowPlayingOpen(true)}
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '0.55rem',
          flex: 1,
          minWidth: 0,
          border: 0,
          background: 'transparent',
          color: 'inherit',
          textAlign: 'left',
          cursor: 'pointer',
          padding: 0,
        }}
        aria-label={`Open Now Playing for ${track.title} by ${track.artist}`}
      >
        <div
          style={{
            width: slot === 'topbar' ? 30 : 40,
            height: slot === 'topbar' ? 30 : 40,
            borderRadius: 8,
            overflow: 'hidden',
            flexShrink: 0,
            background: 'var(--dp-surface-2, #f2ebdc)',
            border: '1px solid var(--dp-border)',
            display: 'grid',
            placeItems: 'center',
          }}
        >
          {snap.currentCoverUrl ? (
            <img src={snap.currentCoverUrl} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
          ) : (
            <Music2 size={16} aria-hidden="true" />
          )}
        </div>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ fontWeight: 700, fontSize: '0.84rem', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {track.title}
          </div>
          <div className="dp-muted" style={{ fontSize: '0.75rem', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {track.artist}
            {snap.playingOffline ? ' · Offline' : ''}
            {halfStars > 0 ? ` · ${formatHalfStars(halfStars)}` : ''}
          </div>
        </div>
      </button>

      <div className="dp-row" style={{ gap: '0.25rem', flexShrink: 0 }}>
        <button type="button" className="dp-music-icon-btn" aria-label="Previous track" onClick={() => void musicPlayer.previous()}>
          <SkipBack size={15} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="dp-music-icon-btn primary"
          aria-label={snap.playing ? 'Pause music' : 'Play music'}
          onClick={() => void musicPlayer.togglePlayPause()}
        >
          {snap.playing ? <Pause size={16} aria-hidden="true" /> : <Play size={16} aria-hidden="true" />}
        </button>
        <button type="button" className="dp-music-icon-btn" aria-label="Next track" onClick={() => void musicPlayer.next()}>
          <SkipForward size={15} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="dp-music-icon-btn"
          aria-label="Quick rate current song"
          title="Quick Rate (1–10★)"
          onClick={() => musicPlayer.setQuickRateOpen(true)}
        >
          <Star size={14} fill={halfStars > 0 ? 'currentColor' : 'none'} aria-hidden="true" />
        </button>
        {slot !== 'topbar' && (
          <button
            type="button"
            className="dp-music-icon-btn"
            aria-label="Open Now Playing and queue"
            onClick={() => musicPlayer.setNowPlayingOpen(true)}
          >
            <ListMusic size={15} aria-hidden="true" />
          </button>
        )}
        <button
          type="button"
          className="dp-music-icon-btn"
          aria-label="Open Music library"
          onClick={() => setActiveView('music')}
        >
          <Maximize2 size={14} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
});
