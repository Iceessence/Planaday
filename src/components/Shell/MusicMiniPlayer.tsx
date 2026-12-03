import React, { Suspense, lazy, useEffect, useRef, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { Heart, ListMusic, Music2, Pause, Play, Repeat, Repeat1, Shuffle, SkipBack, SkipForward, Star } from 'lucide-react';
import { useApp } from '../../core/AppContext';
import { musicPlayer } from '../../core/musicPlayer';
import { formatHalfStars, musicRatings } from '../../core/musicRatings';
import { getServersForActiveProfile } from '../../core/navidrome';
import { getOfflineProfileScope } from '../../core/offlineMusic';
import type { MusicConfig, NavView } from '../../core/types';
import { MusicArtwork } from '../../modules/music/MusicArtwork';
import '../../styles/music.css';

const LazyNowPlayingOverlay = lazy(() =>
  import('../../modules/music/NowPlayingOverlay').then(m => ({ default: m.NowPlayingOverlay }))
);
const LazyQuickRateModal = lazy(() =>
  import('../../modules/music/NowPlayingOverlay').then(m => ({ default: m.QuickRateModal }))
);

export const miniPlayerControlOptions = [
  ['artwork', 'Artwork'],
  ['progress', 'Progress and time'],
  ['favorite', 'Favorite'],
  ['rating', 'Song rating'],
  ['shuffle', 'Shuffle'],
  ['repeat', 'Repeat'],
  ['queue', 'Queue'],
] as const;

export const defaultMiniPlayerControls: NonNullable<MusicConfig['miniPlayerControls']> =
  miniPlayerControlOptions.map(([control]) => control);

export const NowPlayingPortal: React.FC = React.memo(() => {
  const { settings, activeView, setActiveView } = useApp();
  const snap = useSyncExternalStore(musicPlayer.subscribe, musicPlayer.getSnapshot);
  const profileScope = getOfflineProfileScope(settings);
  const destination = settings.musicConfig?.mediaNotificationDestination ?? 'player';
  const currentTrackEntry = snap.currentTrack?.queueEntryId;
  const pageKey = `planaday-media-page:${profileScope}:${settings.activeWorkspaceId ?? ''}`;
  const activeViewRef = useRef(activeView);
  activeViewRef.current = activeView;

  useEffect(() => {
    const music = settings.musicConfig;
    const servers = getServersForActiveProfile(music?.servers ?? [], settings.activeProfileId);
    const active = servers.find(server => server.id === music?.activeServerId) ?? servers[0] ?? null;
    musicPlayer.setContext(active, settings, profileScope);
  }, [settings, profileScope]);

  useEffect(() => {
    let active = true;
    const open = async () => {
      if (document.hidden || !await musicPlayer.consumeNotificationNavigation() || !active) return;
      if (destination === 'music' || destination === 'track') setActiveView('music');
      if (destination === 'player' || destination === 'track') musicPlayer.setNowPlayingOpen(true);
      if (destination === 'details') musicPlayer.setNowPlayingOpen(true, 'details');
      if (destination === 'rating') musicPlayer.setQuickRateOpen(true);
      if (destination === 'previous') {
        try {
          const page = localStorage.getItem(pageKey);
          if (page && /^[a-z_]+$/.test(page)) setActiveView(page as NavView);
        } catch { /* The existing view is available when device storage is restricted. */ }
      }
    };
    const rememberOrOpen = () => {
      if (!document.hidden) {
        void open();
        return;
      }
      if (!musicPlayer.getSnapshot().currentTrack) return;
      const page = activeViewRef.current;
      if (page === 'custom_tab') return;
      try { localStorage.setItem(pageKey, page); } catch { /* Optional device preference. */ }
    };
    window.addEventListener('planaday:open-music-notification', open);
    document.addEventListener('visibilitychange', rememberOrOpen);
    void open();
    return () => {
      active = false;
      window.removeEventListener('planaday:open-music-notification', open);
      document.removeEventListener('visibilitychange', rememberOrOpen);
    };
  }, [destination, setActiveView, pageKey, currentTrackEntry]);

  const showOverlay = snap.nowPlayingOpen && Boolean(snap.currentTrack);
  const showQuickRate = snap.quickRateOpen && Boolean(snap.currentTrack);
  useEffect(() => {
    document.documentElement.toggleAttribute('data-now-playing-open', showOverlay);
    if (showOverlay) document.documentElement.setAttribute('data-now-playing-open', 'true');
    return () => document.documentElement.removeAttribute('data-now-playing-open');
  }, [showOverlay]);

  if (!showOverlay && !showQuickRate) return null;
  return createPortal(
    <Suspense fallback={null}>
      {showOverlay && <LazyNowPlayingOverlay />}
      {showQuickRate && <LazyQuickRateModal />}
    </Suspense>,
    document.body
  );
});

function formatTime(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

const MiniPlayerProgress: React.FC = React.memo(() => {
  const { durationSec, positionSec } = useSyncExternalStore(musicPlayer.subscribeProgress, musicPlayer.getSnapshot);
  const position = Math.min(durationSec, positionSec);
  return (
    <div className="dp-mini-progress">
      <span>{formatTime(position)}</span>
      <input className="dp-music-slider" type="range" min={0} max={durationSec || 1} step={0.1}
        value={position} onChange={event => void musicPlayer.seekTo(Number(event.target.value))}
        aria-label="Seek current song" aria-valuetext={`${formatTime(position)} of ${formatTime(durationSec)}`} />
      <span>{formatTime(durationSec)}</span>
    </div>
  );
});

export const MusicMiniPlayer: React.FC<{ slot: 'bottom' | 'sidebar' | 'topbar' }> = React.memo(({ slot }) => {
  const { settings, pushToast } = useApp();
  const snap = useSyncExternalStore(musicPlayer.subscribe, musicPlayer.getSnapshot);
  useSyncExternalStore(musicRatings.subscribe, musicRatings.getVersion);
  const region = useRef<HTMLDivElement | null>(null);
  const music = settings.musicConfig;
  const position = music?.miniPlayerPosition ?? 'bottom';
  const layout = music?.miniPlayerLayout ?? 'compact';
  const controls = music?.miniPlayerControls ?? defaultMiniPlayerControls;
  const profileScope = getOfflineProfileScope(settings);
  const track = snap.currentTrack;
  const sidebarFallback = position === 'sidebar' && slot === 'bottom';
  const hidden = position === 'hidden' && slot === 'topbar';
  const visible = Boolean(track) && !snap.nowPlayingOpen && (slot === position || sidebarFallback || hidden);

  useEffect(() => {
    const element = region.current;
    if (slot !== 'bottom' || !visible || !element) return;
    const root = document.documentElement;
    const nav = document.querySelector('.dp-mobile-nav');
    const update = () => {
      root.style.setProperty('--dp-player-height', `${element.getBoundingClientRect().height}px`);
      if (nav) root.style.setProperty('--dp-player-nav-height', `${nav.getBoundingClientRect().height}px`);
    };
    update();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update);
    observer?.observe(element);
    if (nav) observer?.observe(nav);
    return () => {
      observer?.disconnect();
      root.style.removeProperty('--dp-player-height');
      root.style.removeProperty('--dp-player-nav-height');
    };
  }, [slot, visible]);

  if (!visible || !track) return null;
  if (hidden) {
    return <button className="dp-btn dp-mini-hidden" type="button" onClick={() => musicPlayer.setNowPlayingOpen(true)}>
      <Music2 size={16} aria-hidden="true" /> Now Playing
    </button>;
  }
  const server = getServersForActiveProfile(music?.servers ?? [], settings.activeProfileId)
    .find(item => item.id === track.serverId) ?? null;
  const halfStars = musicRatings.getCachedHalfStars(profileScope, track.serverId, track.id);
  const isPlaying = snap.playing || snap.buffering;
  const toggleFavorite = async () => {
    const starred = !track.starred;
    musicPlayer.updateCurrentTrackMeta({ starred });
    const result = await musicRatings.setFavorite(profileScope, track, starred, { server, settings }).catch(() => null);
    if (!result) {
      if (musicPlayer.getSnapshot().currentTrack?.queueEntryId === track.queueEntryId) musicPlayer.updateCurrentTrackMeta({ starred: !starred });
      pushToast('Could not save this favorite.');
    } else {
      void musicPlayer.syncNativeCustomActions({ ...track, starred });
    }
  };

  return (
    <div ref={region} className={`dp-music-miniplayer pos-${slot} layout-${layout}${sidebarFallback ? ' mobile-sidebar-fallback' : ''}`}
      role="region" aria-label="Music mini-player">
      <button type="button" className="dp-mini-track" onClick={() => musicPlayer.setNowPlayingOpen(true)}
        aria-label={`Open Now Playing for ${track.title} by ${track.artist}`}>
        {layout !== 'collapsed' && controls.includes('artwork') && <MusicArtwork
          profileScope={profileScope} server={server} settings={settings} track={track}
          resolvedOverride={snap.currentArtwork} variant="thumb" size={40} iconKind="music" />}
        <span className="dp-mini-track-text">
          <strong>{track.title}</strong>
          <span className="dp-muted">{track.artist}{snap.playingOffline ? ' · Offline' : ''}</span>
        </span>
      </button>
      <div className="dp-mini-transport">
        {layout !== 'collapsed' && <button type="button" className="dp-music-icon-btn" aria-label="Previous track" onClick={() => void musicPlayer.previous()}><SkipBack size={17} /></button>}
        <button type="button" className="dp-music-icon-btn primary" aria-label={isPlaying ? 'Pause music' : 'Play music'} onClick={() => void musicPlayer.togglePlayPause()}>
          {isPlaying ? <Pause size={18} /> : <Play size={18} />}
        </button>
        {layout !== 'collapsed' && <button type="button" className="dp-music-icon-btn" aria-label="Next track" onClick={() => void musicPlayer.next()}><SkipForward size={17} /></button>}
      </div>
      {layout !== 'collapsed' && controls.includes('progress') && <MiniPlayerProgress />}
      {layout !== 'collapsed' && <div className="dp-mini-options">
        {controls.includes('favorite') && <button type="button" className="dp-music-icon-btn" aria-label="Favorite song" aria-pressed={Boolean(track.starred)} onClick={() => void toggleFavorite()}><Heart size={16} fill={track.starred ? 'currentColor' : 'none'} /></button>}
        {controls.includes('rating') && <button type="button" className="dp-music-icon-btn" aria-label={halfStars ? `Rate song, currently ${formatHalfStars(halfStars)}` : 'Rate song'}
          onClick={() => musicPlayer.setQuickRateOpen(true)}><Star size={16} fill={halfStars ? 'currentColor' : 'none'} />{halfStars > 0 && <span>{halfStars / 2}</span>}</button>}
        {controls.includes('shuffle') && <button type="button" className={`dp-music-icon-btn${snap.shuffle ? ' primary' : ''}`} aria-label="Shuffle" aria-pressed={snap.shuffle} onClick={() => musicPlayer.toggleShuffle()}><Shuffle size={16} /></button>}
        {controls.includes('repeat') && <button type="button" className={`dp-music-icon-btn${snap.repeatMode !== 'off' ? ' primary' : ''}`} aria-label={`Repeat ${snap.repeatMode}`} onClick={() => musicPlayer.cycleRepeatMode()}>
          {snap.repeatMode === 'one' ? <Repeat1 size={16} /> : <Repeat size={16} />}
        </button>}
        {controls.includes('queue') && <button type="button" className="dp-music-icon-btn" aria-label="Open playback queue" onClick={() => musicPlayer.setNowPlayingOpen(true, 'queue')}><ListMusic size={16} /></button>}
      </div>}
    </div>
  );
});
