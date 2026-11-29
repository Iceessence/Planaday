import React, { Suspense, lazy, useEffect, useSyncExternalStore } from 'react';
import { ListMusic, Maximize2, Music2, Pause, Play, SkipBack, SkipForward } from 'lucide-react';
import { useApp } from '../../core/AppContext';
import { musicPlayer } from '../../core/musicPlayer';
import { getServersForActiveProfile } from '../../core/navidrome';
import { getOfflineProfileScope } from '../../core/offlineMusic';
import '../../styles/music.css';

const LazyNowPlayingOverlay = lazy(() =>
  import('../../modules/music/NowPlayingOverlay').then((m) => ({ default: m.NowPlayingOverlay }))
);

export const NowPlayingPortal: React.FC = React.memo(() => {
  const snap = useSyncExternalStore(musicPlayer.subscribe, musicPlayer.getSnapshot);
  if (!snap.nowPlayingOpen || !snap.currentTrack) return null;
  return (
    <Suspense fallback={null}>
      <LazyNowPlayingOverlay />
    </Suspense>
  );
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
        height: 2.5,
        background: 'color-mix(in srgb, var(--dp-border) 50%, transparent)',
        overflow: 'hidden',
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

  if (preferredPos !== slot) return null;
  if (!snap.currentTrack) return null;

  const track = snap.currentTrack;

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
            background: 'color-mix(in srgb, var(--dp-accent) 18%, var(--dp-surface-muted))',
            display: 'grid',
            placeItems: 'center',
          }}
        >
          {snap.currentCoverUrl ? (
            <img src={snap.currentCoverUrl} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
          ) : (
            <Music2 size={16} />
          )}
        </div>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ fontWeight: 700, fontSize: '0.84rem', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {track.title}
          </div>
          <div className="dp-muted" style={{ fontSize: '0.75rem', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {track.artist}
            {snap.playingOffline ? ' · Offline' : ''}
          </div>
        </div>
      </button>

      <div className="dp-row" style={{ gap: '0.25rem', flexShrink: 0 }}>
        <button type="button" className="dp-music-icon-btn" aria-label="Previous track" onClick={() => void musicPlayer.previous()}>
          <SkipBack size={15} />
        </button>
        <button
          type="button"
          className="dp-music-icon-btn primary"
          aria-label={snap.playing ? 'Pause music' : 'Play music'}
          onClick={() => void musicPlayer.togglePlayPause()}
        >
          {snap.playing ? <Pause size={16} /> : <Play size={16} />}
        </button>
        <button type="button" className="dp-music-icon-btn" aria-label="Next track" onClick={() => void musicPlayer.next()}>
          <SkipForward size={15} />
        </button>
        {slot !== 'topbar' && (
          <button
            type="button"
            className="dp-music-icon-btn"
            aria-label="Open music queue"
            onClick={() => {
              musicPlayer.setNowPlayingOpen(true);
            }}
          >
            <ListMusic size={15} />
          </button>
        )}
        <button
          type="button"
          className="dp-music-icon-btn"
          aria-label="Open Music library"
          onClick={() => setActiveView('music')}
        >
          <Maximize2 size={14} />
        </button>
      </div>
    </div>
  );
});
