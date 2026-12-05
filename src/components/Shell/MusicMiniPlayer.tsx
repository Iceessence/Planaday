import React, { Suspense, lazy, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { BarChart3, CheckCircle2, Download, Heart, ListMusic, ListPlus, MoreHorizontal, Music2, Pause, Play, Repeat, Repeat1, Shuffle, SkipBack, SkipForward, Star } from 'lucide-react';
import { useApp } from '../../core/AppContext';
import { musicPlayer } from '../../core/musicPlayer';
import { formatHalfStars, musicRatings } from '../../core/musicRatings';
import { getServersForActiveProfile, type NavidromeTrack } from '../../core/navidrome';
import { flushProviderPlaylists, loadProviderPlaylists } from '../../core/musicPlaylists';
import { MUSIC_PLAYLIST_PANEL_EVENT, openPlaylistPanel } from '../../core/musicPlaylistPanel';
import { musicInfoFieldsFor, musicInfoLine } from '../../core/musicInfoFields';
import { isPlaceholderMetadata } from '../../core/musicLibraryIdentity';
import { currentPlayerLayout, resolveMiniPlayerLayout, miniInlineCapacity, playerElements, playerLayoutStyle, splitMiniPlayerParts, type PlayerElement } from '../../core/musicPlayerLayouts';
import { getOfflineProfileScope, offlineMusicManager } from '../../core/offlineMusic';
import { shellPartRef } from '../../core/shellInsets';
import { ActionSheet } from '../Common/Mobile';
import type { MusicConfig, NavView } from '../../core/types';
import { MusicArtwork } from '../../modules/music/MusicArtwork';
import '../../styles/music.css';

const LazyNowPlayingOverlay = lazy(() =>
  import('../../modules/music/NowPlayingOverlay').then(m => ({ default: m.NowPlayingOverlay }))
);
const LazyQuickRateModal = lazy(() =>
  import('../../modules/music/NowPlayingOverlay').then(m => ({ default: m.QuickRateModal }))
);
const LazyPlaylistPanel = lazy(() => import('../../modules/music/PlaylistQuickPanel').then(m => ({ default: m.PlaylistQuickPanel })));

const openPlaylist = openPlaylistPanel;

export const miniPlayerControlOptions = [
  ['artwork', 'Artwork'],
  ['progress', 'Progress and time'],
  ['favorite', 'Favorite'],
  ['rating', 'Song rating'],
  ['shuffle', 'Shuffle'],
  ['repeat', 'Repeat'],
  ['queue', 'Queue'],
] as const;

type MenuAction = { id: string; label: string; icon: React.ReactNode; action: () => void; pressed?: boolean };

/**
 * Prompt 2.1 (MUSIC-21-06/07): the mini player's More actions open a readable bottom sheet (full labels and icons,
 * one per row) instead of a narrow menu that clipped Download Song, Details and Statistics and covered controls.
 * Arrow keys move between actions; closing returns focus to the More button. The sheet is portalled to the document
 * so a hidden or scrolled player can never hide it.
 */
export const MiniOverflowMenu: React.FC<{ actions: MenuAction[]; title?: string; subtitle?: React.ReactNode }> = ({ actions, title = 'Song actions', subtitle }) => {
  const [open, setOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement | null>(null);
  if (!actions.length) return null;
  const close = () => {
    setOpen(false);
    toggle.current?.focus();
  };
  return <div className="dp-mini-more">
    <button ref={toggle} type="button" className="dp-music-icon-btn" aria-label="More actions" aria-haspopup="dialog" aria-expanded={open}
      onClick={() => setOpen(true)}><MoreHorizontal size={18} aria-hidden="true" /></button>
    {open && typeof document !== 'undefined' && createPortal(<ActionSheet open onClose={close} title={title} subtitle={subtitle}
      actions={actions.map(item => ({ id: item.id, label: item.label, icon: item.icon, pressed: item.pressed, onSelect: item.action }))} />, document.body)}
  </div>;
};

/** Whether the current song is saved for offline listening, and an action that saves it. */
function useCurrentDownload(track: NavidromeTrack | null, profileScope: string) {
  const { settings, pushToast } = useApp();
  const [offline, setOffline] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    setOffline(false);
    if (track) void offlineMusicManager.getOfflineRecord(profileScope, track.serverId, track.id).then(record => { if (live) setOffline(Boolean(record)); });
    return () => { live = false; };
  }, [track?.serverId, track?.id, profileScope]);
  const download = async () => {
    if (!track || busy) return;
    if (offline) { pushToast('Already saved for offline listening.'); return; }
    const music = settings.musicConfig;
    const server = getServersForActiveProfile(music?.servers ?? [], settings.activeProfileId).find(item => item.id === track.serverId);
    if (!server) { pushToast('The music server for this song is not configured.'); return; }
    setBusy(true);
    try {
      const result = await offlineMusicManager.downloadTrack(track, server, {
        profileScope, quality: music?.downloadQuality ?? 'original', wifiOnly: music?.wifiOnlyDownloads ?? true,
        maxStorageMb: music?.maxOfflineStorageMb ?? 2048, settings,
      });
      if (result.ok) setOffline(true);
      pushToast(result.ok ? result.alreadyDownloaded ? 'Already saved for offline listening.' : `Downloaded "${track.title}" for offline playback.` : result.error || 'Download failed.');
    } finally { setBusy(false); }
  };
  return { offline, busy, download };
}

export const defaultMiniPlayerControls: NonNullable<MusicConfig['miniPlayerControls']> =
  miniPlayerControlOptions.map(([control]) => control);

export const NowPlayingPortal: React.FC = React.memo(() => {
  const { settings, activeView, setActiveView } = useApp();
  const snap = useSyncExternalStore(musicPlayer.subscribe, musicPlayer.getSnapshot);
  const profileScope = getOfflineProfileScope(settings);
  const destination = settings.musicConfig?.mediaNotificationDestination ?? 'player';
  const currentTrackEntry = snap.currentTrack?.queueEntryId;
  const [playlistTrack, setPlaylistTrack] = useState<NavidromeTrack | null>(null);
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
    const open = (event: Event) => setPlaylistTrack((event as CustomEvent<NavidromeTrack>).detail);
    window.addEventListener(MUSIC_PLAYLIST_PANEL_EVENT, open);
    return () => window.removeEventListener(MUSIC_PLAYLIST_PANEL_EVENT, open);
  }, []);

  useEffect(() => {
    setPlaylistTrack(null);
  }, [profileScope]);

  useEffect(() => {
    const servers = getServersForActiveProfile(settings.musicConfig?.servers ?? [], settings.activeProfileId);
    const active = servers.find(server => server.id === snap.currentTrack?.serverId);
    if (!active) return;
    void import('../../modules/music/PlaylistQuickPanel');
    const sync = () => { void loadProviderPlaylists(active, settings).then(value => {
      if (value.pending.length) return flushProviderPlaylists(active, settings);
      return 0;
    }).catch(() => undefined); };
    sync();
    window.addEventListener('online', sync);
    return () => window.removeEventListener('online', sync);
  }, [settings, snap.currentTrack?.serverId]);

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

  if (!showOverlay && !showQuickRate && !playlistTrack) return null;
  return createPortal(
    <Suspense fallback={null}>
      {showOverlay && <LazyNowPlayingOverlay />}
      {showQuickRate && <LazyQuickRateModal />}
      {playlistTrack && <LazyPlaylistPanel track={playlistTrack} onClose={() => setPlaylistTrack(null)} />}
    </Suspense>,
    document.body
  );
});

function formatTime(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

/** Prompt 2.1: the thin, non-interactive progress line of the Compact and Collapsed layouts. */
const MiniPlayerLine: React.FC = React.memo(() => {
  const { durationSec, positionSec } = useSyncExternalStore(musicPlayer.subscribeProgress, musicPlayer.getSnapshot);
  const percent = durationSec > 0 ? Math.min(100, Math.max(0, (positionSec / durationSec) * 100)) : 0;
  return <span className="dp-mini-line" aria-hidden="true"><span style={{ width: `${percent}%` }} /></span>;
});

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
  const { settings, records, pushToast, devicePrefs, presentationMode } = useApp();
  const snap = useSyncExternalStore(musicPlayer.subscribe, musicPlayer.getSnapshot);
  useSyncExternalStore(musicRatings.subscribe, musicRatings.getVersion);
  // Prompt 2.1: the bottom player reports its measured height to the canonical shell insets.
  const region = slot === 'bottom' ? shellPartRef('player') : undefined;
  const music = settings.musicConfig;
  const position = music?.miniPlayerPosition ?? 'bottom';
  const layout = resolveMiniPlayerLayout(music, devicePrefs.miniPlayerLayoutByMode, presentationMode);
  const controls = music?.miniPlayerControls ?? defaultMiniPlayerControls;
  const custom = currentPlayerLayout(settings, records, 'mini');
  const profileScope = getOfflineProfileScope(settings);
  const track = snap.currentTrack;
  const currentDownload = useCurrentDownload(track, profileScope);
  const [width, setWidth] = useState(() => typeof window === 'undefined' ? 1024 : window.innerWidth);
  useEffect(() => {
    const resize = () => setWidth(window.innerWidth);
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, []);
  const sidebarFallback = position === 'sidebar' && slot === 'bottom';
  const hidden = position === 'hidden' && slot === 'topbar';
  const visible = Boolean(track) && !snap.nowPlayingOpen && (slot === position || sidebarFallback || hidden);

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

  if (custom) {
    const open = () => musicPlayer.setNowPlayingOpen(true);
    const button = (id: PlayerElement, glyph: React.ReactNode, action: () => void, label: string = playerElements[id], pressed?: boolean) =>
      <button type="button" className={`dp-music-icon-btn${id === 'play' || pressed ? ' primary' : ''}`} aria-label={label} aria-pressed={pressed} onClick={action}>
        {glyph}{custom.captions && <span>{label}</span>}
      </button>;
    const parts: Partial<Record<PlayerElement, React.ReactNode>> = {
      artwork: <button type="button" className="dp-mini-track" onClick={open} aria-label="Open Now Playing"><MusicArtwork
        profileScope={profileScope} server={server} settings={settings} track={track} resolvedOverride={snap.currentArtwork}
        variant="thumb" size={custom.artwork} iconKind="music" /></button>,
      title: <button type="button" className="dp-mini-track dp-custom-title" onClick={open} title={track.title}>{track.title}</button>,
      artist: <span className="dp-muted" title={track.artist}>{track.artist}</span>,
      playlist: button('playlist', <ListPlus size={18} />, () => openPlaylist(track)),
      previous: button('previous', <SkipBack size={17} />, () => void musicPlayer.previous()),
      play: button('play', isPlaying ? <Pause size={18} /> : <Play size={18} />, () => void musicPlayer.togglePlayPause(), isPlaying ? 'Pause music' : 'Play music'),
      next: button('next', <SkipForward size={17} />, () => void musicPlayer.next()),
      progress: <MiniPlayerProgress />,
      favorite: button('favorite', <Heart size={16} fill={track.starred ? 'currentColor' : 'none'} />, () => void toggleFavorite(), 'Favorite song', Boolean(track.starred)),
      rating: button('rating', <><Star size={16} fill={halfStars ? 'currentColor' : 'none'} />{halfStars > 0 && halfStars / 2}</>, () => musicPlayer.setQuickRateOpen(true)),
      shuffle: button('shuffle', <Shuffle size={16} />, () => musicPlayer.toggleShuffle(), 'Shuffle', snap.shuffle),
      repeat: button('repeat', snap.repeatMode === 'one' ? <Repeat1 size={16} /> : <Repeat size={16} />, () => musicPlayer.cycleRepeatMode(), `Repeat ${snap.repeatMode}`),
      queue: button('queue', <ListMusic size={16} />, () => musicPlayer.setNowPlayingOpen(true, 'queue'), 'Open playback queue'),
      download: button('download', currentDownload.offline ? <CheckCircle2 size={16} /> : <Download size={16} />, () => void currentDownload.download(),
        currentDownload.offline ? 'Available offline' : 'Download song', currentDownload.offline),
    };
    const menuEntry = (id: PlayerElement): MenuAction | null => {
      switch (id) {
        case 'playlist': return { id, label: 'Add to Playlist', icon: <ListPlus size={16} aria-hidden="true" />, action: () => openPlaylist(track) };
        case 'previous': return { id, label: 'Previous track', icon: <SkipBack size={16} aria-hidden="true" />, action: () => void musicPlayer.previous() };
        case 'next': return { id, label: 'Next track', icon: <SkipForward size={16} aria-hidden="true" />, action: () => void musicPlayer.next() };
        case 'favorite': return { id, label: 'Favorite song', icon: <Heart size={16} aria-hidden="true" />, action: () => void toggleFavorite(), pressed: Boolean(track.starred) };
        case 'rating': return { id, label: halfStars ? `Rate song, currently ${formatHalfStars(halfStars)}` : 'Rate song', icon: <Star size={16} aria-hidden="true" />, action: () => musicPlayer.setQuickRateOpen(true) };
        case 'download': return { id, label: currentDownload.offline ? 'Available offline' : 'Download song', icon: currentDownload.offline ? <CheckCircle2 size={16} aria-hidden="true" /> : <Download size={16} aria-hidden="true" />, action: () => void currentDownload.download() };
        case 'shuffle': return { id, label: 'Shuffle', icon: <Shuffle size={16} aria-hidden="true" />, action: () => musicPlayer.toggleShuffle(), pressed: snap.shuffle };
        case 'repeat': return { id, label: `Repeat ${snap.repeatMode}`, icon: snap.repeatMode === 'one' ? <Repeat1 size={16} aria-hidden="true" /> : <Repeat size={16} aria-hidden="true" />, action: () => musicPlayer.cycleRepeatMode() };
        case 'queue': return { id, label: 'Open playback queue', icon: <ListMusic size={16} aria-hidden="true" />, action: () => musicPlayer.setNowPlayingOpen(true, 'queue') };
        default: return null;
      }
    };
    const { inline, overflow } = splitMiniPlayerParts(custom.components.filter(item => parts[item.id]), slot === 'bottom'
      ? miniInlineCapacity(width, custom.buttons, custom.spacing) : Number.POSITIVE_INFINITY);
    const menu = overflow.map(item => menuEntry(item.id)).filter((item): item is MenuAction => Boolean(item));
    return <div ref={region} className={`dp-music-miniplayer dp-mini-custom pos-${slot}${sidebarFallback ? ' mobile-sidebar-fallback' : ''}`}
      style={playerLayoutStyle(custom)} data-background={custom.background} data-captions={custom.captions} role="region" aria-label="Music mini-player">
      {inline.map(item => <div className="dp-custom-item" key={item.id} data-part={item.id}
        style={{ '--player-part-scale': item.size / 100 } as React.CSSProperties}>{parts[item.id]}</div>)}
      {!!menu.length && <div className="dp-custom-item" data-part="more"><MiniOverflowMenu actions={menu} /></div>}
      {!custom.components.some(item => item.visible && (item.id === 'title' || item.id === 'artwork')) &&
        button('details', <Music2 size={17} />, open, 'Open Now Playing')}
    </div>;
  }

  // Prompt 2.1 (MUSIC-21-14): the built-in layouts. Each shows a fixed set of direct controls; every other action
  // stays one tap away in the More sheet, so nothing is clipped or lost at any width.
  const wide = layout === 'standard' || layout === 'expanded';
  const inline = (id: string) => layout === 'expanded' ? controls.includes(id as never) : layout === 'standard' && id === 'favorite' && controls.includes('favorite');
  const showArtwork = layout !== 'collapsed' && controls.includes('artwork');
  const moreActions: MenuAction[] = [
    ...(!wide ? [{ id: 'previous', label: 'Previous track', icon: <SkipBack size={18} aria-hidden="true" />, action: () => void musicPlayer.previous() }] : []),
    ...(layout === 'collapsed' ? [{ id: 'next', label: 'Next track', icon: <SkipForward size={18} aria-hidden="true" />, action: () => void musicPlayer.next() }] : []),
    ...(layout !== 'expanded' ? [{ id: 'playlist', label: 'Add to Playlist', icon: <ListPlus size={18} aria-hidden="true" />, action: () => openPlaylist(track) }] : []),
    ...(!inline('favorite') ? [{ id: 'favorite', label: track.starred ? 'Remove from favorites' : 'Add to favorites', icon: <Heart size={18} aria-hidden="true" />, action: () => void toggleFavorite(), pressed: Boolean(track.starred) }] : []),
    ...(!inline('rating') ? [{ id: 'rating', label: halfStars ? `Rate song (currently ${formatHalfStars(halfStars)})` : 'Rate song', icon: <Star size={18} aria-hidden="true" />, action: () => musicPlayer.setQuickRateOpen(true) }] : []),
    { id: 'download', label: currentDownload.offline ? 'Available offline' : 'Download song',
      icon: currentDownload.offline ? <CheckCircle2 size={18} aria-hidden="true" /> : <Download size={18} aria-hidden="true" />, action: () => void currentDownload.download() },
    ...(!inline('shuffle') ? [{ id: 'shuffle', label: 'Shuffle', icon: <Shuffle size={18} aria-hidden="true" />, action: () => musicPlayer.toggleShuffle(), pressed: snap.shuffle }] : []),
    ...(!inline('repeat') ? [{ id: 'repeat', label: `Repeat: ${snap.repeatMode === 'one' ? 'this song' : snap.repeatMode === 'all' ? 'all' : 'off'}`, icon: snap.repeatMode === 'one' ? <Repeat1 size={18} aria-hidden="true" /> : <Repeat size={18} aria-hidden="true" />, action: () => musicPlayer.cycleRepeatMode() }] : []),
    ...(!inline('queue') ? [{ id: 'queue', label: 'Queue', icon: <ListMusic size={18} aria-hidden="true" />, action: () => musicPlayer.setNowPlayingOpen(true, 'queue') }] : []),
    { id: 'details', label: 'Details', icon: <Music2 size={18} aria-hidden="true" />, action: () => musicPlayer.setNowPlayingOpen(true, 'details') },
    { id: 'stats', label: 'Statistics', icon: <BarChart3 size={18} aria-hidden="true" />, action: () => musicPlayer.setNowPlayingOpen(true, 'stats') },
  ];
  const more = <MiniOverflowMenu actions={moreActions} subtitle={<>{track.title} · {track.artist}</>} />;
  return (
    <div ref={region} className={`dp-music-miniplayer pos-${slot} layout-${layout}${sidebarFallback ? ' mobile-sidebar-fallback' : ''}`}
      role="region" aria-label="Music mini-player">
      {!wide && <MiniPlayerLine />}
      <button type="button" className="dp-mini-track" onClick={() => musicPlayer.setNowPlayingOpen(true)}
        aria-label={`Open Now Playing for ${track.title} by ${track.artist}`} title={`${track.title} — ${track.artist}`}>
        {showArtwork && <MusicArtwork
          profileScope={profileScope} server={server} settings={settings} track={track}
          resolvedOverride={snap.currentArtwork} variant="thumb" size={40} iconKind="music" />}
        <span className="dp-mini-track-text">
          <strong>{track.title}</strong>
          <span className="dp-muted">{musicInfoLine(musicInfoFieldsFor(music?.infoFields, 'mini'), track, {
            playingOffline: snap.playingOffline, downloaded: currentDownload.offline, pipeline: snap.pipelineInfo || undefined, serverName: server?.name, halfStars,
          }) || (isPlaceholderMetadata(track.artist) ? 'Unknown artist' : track.artist)}{snap.playingOffline ? ' · Offline' : ''}</span>
        </span>
      </button>
      <div className="dp-mini-transport">
        {layout === 'expanded' && <button type="button" className="dp-music-icon-btn" aria-label="Add to Playlist" onClick={() => openPlaylist(track)}><ListPlus size={18} /></button>}
        {wide && <button type="button" className="dp-music-icon-btn" aria-label="Previous track" onClick={() => void musicPlayer.previous()}><SkipBack size={17} /></button>}
        <button type="button" className="dp-music-icon-btn primary" aria-label={isPlaying ? 'Pause music' : 'Play music'} onClick={() => void musicPlayer.togglePlayPause()}>
          {isPlaying ? <Pause size={18} /> : <Play size={18} />}
        </button>
        {layout !== 'collapsed' && <button type="button" className="dp-music-icon-btn" aria-label="Next track" onClick={() => void musicPlayer.next()}><SkipForward size={17} /></button>}
        {layout === 'standard' && inline('favorite') && <button type="button" className="dp-music-icon-btn" aria-label="Favorite song" aria-pressed={Boolean(track.starred)} onClick={() => void toggleFavorite()}><Heart size={16} fill={track.starred ? 'currentColor' : 'none'} /></button>}
        {layout !== 'expanded' && more}
      </div>
      {wide && controls.includes('progress') && <MiniPlayerProgress />}
      {layout === 'expanded' && <div className="dp-mini-options">
        {inline('favorite') && <button type="button" className="dp-music-icon-btn" aria-label="Favorite song" aria-pressed={Boolean(track.starred)} onClick={() => void toggleFavorite()}><Heart size={16} fill={track.starred ? 'currentColor' : 'none'} /></button>}
        {inline('rating') && <button type="button" className="dp-music-icon-btn" aria-label={halfStars ? `Rate song, currently ${formatHalfStars(halfStars)}` : 'Rate song'}
          onClick={() => musicPlayer.setQuickRateOpen(true)}><Star size={16} fill={halfStars ? 'currentColor' : 'none'} />{halfStars > 0 && <span>{halfStars / 2}</span>}</button>}
        {inline('shuffle') && <button type="button" className={`dp-music-icon-btn${snap.shuffle ? ' primary' : ''}`} aria-label="Shuffle" aria-pressed={snap.shuffle} onClick={() => musicPlayer.toggleShuffle()}><Shuffle size={16} /></button>}
        {inline('repeat') && <button type="button" className={`dp-music-icon-btn${snap.repeatMode !== 'off' ? ' primary' : ''}`} aria-label={`Repeat ${snap.repeatMode}`} onClick={() => musicPlayer.cycleRepeatMode()}>
          {snap.repeatMode === 'one' ? <Repeat1 size={16} /> : <Repeat size={16} />}
        </button>}
        {inline('queue') && <button type="button" className="dp-music-icon-btn" aria-label="Open playback queue" onClick={() => musicPlayer.setNowPlayingOpen(true, 'queue')}><ListMusic size={16} /></button>}
        {more}
      </div>}
    </div>
  );
});
