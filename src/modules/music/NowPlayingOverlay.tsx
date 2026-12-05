import React, { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  ArrowDown,
  ArrowUp,
  BarChart3,
  Bookmark,
  CheckCircle2,
  ChevronDown,
  Download,
  FileText,
  Heart,
  ImagePlus,
  ListMusic,
  ListPlus,
  Gauge,
  Mic2,
  Moon,
  Music2,
  SlidersHorizontal,
  Speaker,
  Pause,
  Play,
  RefreshCw,
  Repeat,
  Repeat1,
  Save,
  Shuffle,
  SkipBack,
  SkipForward,
  Star,
  Tag,
  Trash2,
  Volume2,
  Waves,
  X,
} from 'lucide-react';
import { useApp } from '../../core/AppContext';
import { musicPlayer } from '../../core/musicPlayer';
import { setLayerBackStep } from '../../core/backNavigation';
import { AudioModeSwitch, AudioProcessingStages, AudioQualityPanel, EqualizerEditor } from './MusicSoundSettings';
import { MusicPerformanceSettings, PlaybackPerformance } from './MusicPerformanceSettings';
import { openPlaylistPanel } from '../../core/musicPlaylistPanel';
import { currentPlayerLayout, playerButtonElements, playerElements, playerLayoutStyle, type PlayerElement, type PlayerSurface } from '../../core/musicPlayerLayouts';
import { musicArtworkManager } from '../../core/musicArtwork';
import { formatHalfStars, musicRatings } from '../../core/musicRatings';
import { deriveTrackMetrics, musicAnalytics } from '../../core/musicAnalytics';
import {
  createOrGetMusicEntityNote,
  deleteSavedPlaybackQueue,
  listSavedPlaybackQueues,
  musicAnnotations,
  savePlaybackQueue,
} from '../../core/musicPlaylistStats';
import {
  createNavidromePlaylist,
  fetchTrackLyrics,
  getServersForActiveProfile,
  type NavidromeLyrics,
} from '../../core/navidrome';
import {
  getOfflineProfileScope,
  offlineMusicManager,
  type SavedPlaybackQueueRecord,
} from '../../core/offlineMusic';
import type { LifeRecord, MusicConfig, NotePayload } from '../../core/types';
import { callHomeAssistantService, fetchHomeAssistantStates, type HaEntityState } from '../../core/homeAssistant';
import { AudioVisualizer } from './AudioVisualizer';
import { ArtworkEditorModal, type ArtworkEditorTarget } from './ArtworkEditorModal';
import { MusicArtwork } from './MusicArtwork';
import { StarRatingControl } from './StarRatingControl';
import '../../styles/music.css';

function formatTrackTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}

const QUEUE_PAGE_SIZE = 50;
const ignoreProgress = () => () => undefined;
const compactQueueCount = new Intl.NumberFormat(undefined, { notation: 'compact' });
type PlayerTab = 'player' | 'details' | 'stats' | 'lyrics' | 'queue' | 'audio' | 'performance' | 'speakers';

/** Prompt 2.1 (MUSIC-21-11): direct destinations in place of the former "Player" dropdown. */
const NOW_PLAYING_TABS: ReadonlyArray<{ id: PlayerTab; label: string; icon: React.ReactNode }> = [
  { id: 'player', label: 'Now Playing', icon: <Music2 size={16} aria-hidden="true" /> },
  { id: 'queue', label: 'Queue', icon: <ListMusic size={16} aria-hidden="true" /> },
  { id: 'lyrics', label: 'Lyrics', icon: <Mic2 size={16} aria-hidden="true" /> },
  { id: 'details', label: 'Details', icon: <FileText size={16} aria-hidden="true" /> },
  { id: 'stats', label: 'Statistics', icon: <BarChart3 size={16} aria-hidden="true" /> },
  { id: 'audio', label: 'Audio Settings', icon: <SlidersHorizontal size={16} aria-hidden="true" /> },
  { id: 'performance', label: 'Performance', icon: <Gauge size={16} aria-hidden="true" /> },
  { id: 'speakers', label: 'Speakers', icon: <Speaker size={16} aria-hidden="true" /> },
];
type PlayerDisplay = NonNullable<MusicConfig['playerDisplay']>;

const PlayerSeek: React.FC<Pick<PlayerDisplay, 'showElapsed' | 'showRemaining'>> = React.memo(({ showElapsed, showRemaining }) => {
  const snapshot = useSyncExternalStore(musicPlayer.subscribeProgress, musicPlayer.getSnapshot);
  const duration = Math.max(1, snapshot.durationSec || snapshot.currentTrack?.durationSec || 1);
  const position = Math.min(duration, Math.max(0, snapshot.positionSec));
  return <div>
    <input type="range" className="dp-music-slider" aria-label="Seek track position"
      aria-valuetext={`${formatTrackTime(position)} of ${formatTrackTime(duration)}`}
      min={0} max={duration} step={1} value={position}
      style={{ '--attr-min': 0, '--attr-max': duration, '--control-value': position } as React.CSSProperties}
      onChange={event => void musicPlayer.seekTo(Number(event.target.value))} />
    {(showElapsed !== false || showRemaining !== false) && <div className="dp-now-playing-time dp-muted">
      <span>{showElapsed !== false && formatTrackTime(position)}</span>
      <span>{showRemaining !== false && `−${formatTrackTime(duration - position)}`}</span>
    </div>}
  </div>;
});

function PlayerTime({ part }: { part: 'elapsed' | 'remaining' | 'duration' }) {
  const snapshot = useSyncExternalStore(musicPlayer.subscribeProgress, musicPlayer.getSnapshot);
  const duration = snapshot.durationSec || snapshot.currentTrack?.durationSec || 0;
  const position = Math.min(duration, snapshot.positionSec);
  return <small className="dp-muted" aria-label={playerElements[part]}>
    {part === 'elapsed' ? formatTrackTime(position) : part === 'remaining' ? `−${formatTrackTime(duration - position)}` : formatTrackTime(duration)}
  </small>;
}

function expandedSurface(): PlayerSurface {
  const app = (window as Window & { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  if (!app?.isNativePlatform?.() && !/Android|iPhone|iPad/i.test(navigator.userAgent)) return window.innerWidth >= 760 ? 'desktop' : 'phone';
  if (window.innerWidth > window.innerHeight) return 'landscape';
  return window.innerWidth >= 650 ? 'tablet' : 'phone';
}

export const QuickRateModal: React.FC = () => {
  const { settings, pushToast } = useApp();
  const snap = useSyncExternalStore(musicPlayer.subscribe, musicPlayer.getSnapshot);
  useSyncExternalStore(musicRatings.subscribe, musicRatings.getVersion);
  const dialogRef = useRef<HTMLDialogElement | null>(null);

  const track = snap.currentTrack;
  const profileScope = getOfflineProfileScope(settings);
  const musicCfg = settings.musicConfig;
  const servers = getServersForActiveProfile(musicCfg?.servers ?? [], settings.activeProfileId);
  const activeServer = servers.find((s) => s.id === track?.serverId) ?? servers[0] ?? null;

  useEffect(() => {
    const el = dialogRef.current;
    if (!el || !snap.quickRateOpen || !track) return;
    if (typeof el.showModal === 'function' && !el.open) {
      try { el.showModal(); } catch { /* jsdom/already open */ }
    }
    return () => {
      if (el.open) {
        try { el.close(); } catch { /* ignore */ }
      }
    };
  }, [snap.quickRateOpen, track?.id]);

  if (!snap.quickRateOpen || !track) return null;
  const halfStars = musicRatings.getCachedHalfStars(profileScope, track.serverId, track.id);

  const handleSaveHalfStars = async (nextHalf: number) => {
    await musicRatings.setRating(profileScope, track, nextHalf, {
      source: 'planaday',
      allowHalfStarMinimum: musicCfg?.allowHalfStarMinimum,
      syncToNavidrome: musicCfg?.syncRatingsToNavidrome,
      server: activeServer,
      settings,
    });
    void musicPlayer.syncNativeCustomActions(track);
    pushToast(nextHalf > 0 ? `Rated "${track.title}" ${formatHalfStars(nextHalf)}` : `Cleared rating for "${track.title}"`);
  };

  return (
    <dialog
      ref={dialogRef}
      className="dp-quick-rate-dialog"
      aria-label="Quick Rate Song"
      onCancel={(e) => {
        e.preventDefault();
        musicPlayer.setQuickRateOpen(false);
      }}
      onClick={(e) => {
        if (e.target === dialogRef.current) musicPlayer.setQuickRateOpen(false);
      }}
    >
      <div className="dp-stack" style={{ gap: '0.85rem' }}>
        <div className="dp-row-between">
          <div>
            <strong>Rate Song (1–10★)</strong>
            <div className="dp-muted" style={{ fontSize: '0.82rem' }}>
              {track.title} · {track.artist}
            </div>
          </div>
          <button
            type="button"
            className="dp-btn dp-btn-sm"
            aria-label="Close Quick Rate"
            onClick={() => musicPlayer.setQuickRateOpen(false)}
          >
            <X size={15} aria-hidden="true" />
          </button>
        </div>

        <StarRatingControl
          halfStars={halfStars}
          allowHalfStarMinimum={musicCfg?.allowHalfStarMinimum}
          onChange={handleSaveHalfStars}
        />

        <div className="dp-row-between">
          <span className="dp-muted" style={{ fontSize: '0.76rem' }}>
            Stored in exact half-star units in Planaday{musicCfg?.syncRatingsToNavidrome ? ' (approximate 5★ sync enabled)' : ''}.
          </span>
          <button type="button" className="dp-btn dp-btn-primary dp-btn-sm" onClick={() => musicPlayer.setQuickRateOpen(false)}>
            Done
          </button>
        </div>
      </div>
    </dialog>
  );
};

export const NowPlayingOverlay: React.FC = () => {
  const { settings, patchSettings, pushToast, records, setActiveView, setSelectedNoteId } = useApp();
  const snap = useSyncExternalStore(musicPlayer.subscribe, musicPlayer.getSnapshot);
  useSyncExternalStore(musicRatings.subscribe, musicRatings.getVersion);
  useSyncExternalStore(musicAnalytics.subscribe, musicAnalytics.getVersion);
  useSyncExternalStore(musicAnnotations.subscribe, musicAnnotations.getVersion);

  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const positions = useRef<Partial<Record<PlayerTab, number>>>({});
  const [volumeOpen, setVolumeOpen] = useState(false);
  const [surface, setSurface] = useState(expandedSurface);
  const [nativeInsets, setNativeInsets] = useState<Awaited<ReturnType<typeof musicPlayer.getViewportInsets>>>();
  const [tab, setTab] = useState<PlayerTab>(
    snap.queueDrawerOpen ? 'queue' : snap.nowPlayingDetails ? 'details' : 'player'
  );
  const lyricPosition = useSyncExternalStore(tab === 'lyrics' ? musicPlayer.subscribeProgress : ignoreProgress,
    () => tab === 'lyrics' ? musicPlayer.getSnapshot().positionSec : 0);
  const [lyrics, setLyrics] = useState<NavidromeLyrics | null>(null);
  const [loadingLyrics, setLoadingLyrics] = useState(false);
  const [haPlayers, setHaPlayers] = useState<HaEntityState[]>([]);
  const [isOfflineReady, setIsOfflineReady] = useState(false);
  const [artAccentHex, setArtAccentHex] = useState<string | null>(null);
  const [tagDraft, setTagDraft] = useState('');
  const [bookmarkLabelDraft, setBookmarkLabelDraft] = useState('');
  const [savedQueues, setSavedQueues] = useState<SavedPlaybackQueueRecord[]>([]);
  const [queueNameDraft, setQueueNameDraft] = useState('');
  const [queuePage, setQueuePage] = useState(0);
  const [artworkEditorTarget, setArtworkEditorTarget] = useState<ArtworkEditorTarget | null>(null);
  const touchStartRef = useRef<{ x: number; y: number; touchId: number; queueEntryId?: string } | null>(null);

  const musicCfg = settings.musicConfig;
  const display = musicCfg?.playerDisplay ?? {};
  const layout = currentPlayerLayout(settings, records, surface);
  useEffect(() => {
    const resize = () => setSurface(expandedSurface());
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, []);
  const profileScope = getOfflineProfileScope(settings);
  const servers = getServersForActiveProfile(musicCfg?.servers ?? [], settings.activeProfileId);
  const activeServer = servers.find((s) => s.id === snap.currentTrack?.serverId) ?? servers.find((s) => s.id === musicCfg?.activeServerId) ?? servers[0] ?? null;
  const track = snap.currentTrack;
  const lastQueuePage = Math.max(0, Math.ceil(snap.queue.length / QUEUE_PAGE_SIZE) - 1);
  const activeQueuePage = Math.min(queuePage, lastQueuePage);
  const firstQueueIndex = activeQueuePage * QUEUE_PAGE_SIZE;
  const currentTrackPage = Math.max(0, Math.floor(snap.currentIndex / QUEUE_PAGE_SIZE));

  useLayoutEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = positions.current[tab] ?? 0;
  }, [tab, snap.nowPlayingOpen]);

  useEffect(() => {
    if (!snap.nowPlayingOpen) return;
    let active = true;
    let revision = 0;
    const update = async () => {
      const request = ++revision;
      const insets = await musicPlayer.getViewportInsets();
      if (active && request === revision) setNativeInsets(insets);
    };
    void update();
    window.addEventListener('resize', update);
    return () => {
      active = false;
      window.removeEventListener('resize', update);
    };
  }, [snap.nowPlayingOpen]);

  useEffect(() => {
    if (snap.queueDrawerOpen) {
      setTab('queue');
      setQueuePage(Math.max(0, Math.floor(musicPlayer.getSnapshot().currentIndex / QUEUE_PAGE_SIZE)));
    } else if (snap.nowPlayingDetails) {
      setTab('details');
    }
  }, [snap.queueDrawerOpen, snap.nowPlayingDetails]);

  // Promote fullscreen Now Playing into the browser Top Layer via native <dialog>.showModal()
  // so underlying content is marked inert and scroll chaining is blocked cleanly without mutating html/body overflow!
  useEffect(() => {
    const el = dialogRef.current;
    if (!el || !snap.nowPlayingOpen || !track) return;
    if (typeof el.showModal === 'function' && !el.open) {
      try {
        el.showModal();
      } catch {
        // Fallback when showModal is unsupported or already open (e.g., jsdom)
        el.setAttribute('open', 'true');
      }
    } else if (!el.open) {
      el.setAttribute('open', 'true');
    }
    return () => {
      if (el.open) {
        try {
          el.close();
        } catch {
          el.removeAttribute('open');
        }
      }
    };
  }, [snap.nowPlayingOpen, Boolean(track)]);

  // Prompt 2.1 (NAV-02): Back from Queue, Lyrics, Details, Statistics and the settings views returns to the player
  // first; Back from the player closes Now Playing and returns to the screen it was opened from.
  const tabRef = useRef(tab);
  tabRef.current = tab;
  useEffect(() => {
    const el = dialogRef.current;
    if (!el || !snap.nowPlayingOpen) return;
    setLayerBackStep(el, () => {
      if (tabRef.current === 'player') return false;
      setTab('player');
      return true;
    });
    return () => setLayerBackStep(el, null);
  }, [snap.nowPlayingOpen, Boolean(track)]);

  useEffect(() => {
    if (!snap.nowPlayingOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') musicPlayer.setNowPlayingOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [snap.nowPlayingOpen]);

  useEffect(() => {
    if (!track) {
      setIsOfflineReady(false);
      return;
    }
    void offlineMusicManager.getOfflineRecord(profileScope, track.serverId, track.id).then((rec) => {
      setIsOfflineReady(Boolean(rec));
    });
    void musicAnnotations.ensureScopeLoaded(profileScope);
  }, [track?.id, profileScope]);

  useEffect(() => {
    if (tab !== 'queue' || !snap.nowPlayingOpen) return;
    void listSavedPlaybackQueues(profileScope).then(setSavedQueues);
  }, [tab, snap.nowPlayingOpen, profileScope]);

  // Extract subtle accent color from album artwork (only tints the opaque theme canvas)
  useEffect(() => {
    if (!musicCfg?.albumArtAccent || !snap.currentCoverUrl || typeof Image === 'undefined') {
      setArtAccentHex(null);
      return;
    }
    let alive = true;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (!alive) return;
      try {
        const c = document.createElement('canvas');
        c.width = 8;
        c.height = 8;
        const ctx = c.getContext('2d');
        if (!ctx) return;
        ctx.drawImage(img, 0, 0, 8, 8);
        const data = ctx.getImageData(0, 0, 8, 8).data;
        let r = 0, g = 0, b = 0, n = 0;
        for (let i = 0; i < data.length; i += 4) {
          r += data[i]; g += data[i + 1]; b += data[i + 2]; n++;
        }
        if (n > 0) {
          const hex = `#${[r / n, g / n, b / n].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
          setArtAccentHex(hex);
        }
      } catch {
        setArtAccentHex(null);
      }
    };
    img.onerror = () => { if (alive) setArtAccentHex(null); };
    img.src = snap.currentCoverUrl;
    return () => { alive = false; };
  }, [snap.currentCoverUrl, musicCfg?.albumArtAccent]);

  useEffect(() => {
    if (tab !== 'lyrics' || !track || !activeServer) return;
    let alive = true;
    setLoadingLyrics(true);
    void fetchTrackLyrics(activeServer, track, { settings })
      .then((res) => {
        if (alive) setLyrics(res);
      })
      .finally(() => {
        if (alive) setLoadingLyrics(false);
      });
    return () => {
      alive = false;
    };
  }, [tab, track?.id, activeServer?.id]);

  useEffect(() => {
    if (tab !== 'speakers' || !settings.homeAssistantConfig?.enabled) return;
    void fetchHomeAssistantStates(settings.homeAssistantConfig, settings).then((res) => {
      if (res.ok) {
        setHaPlayers(res.states.filter((e) => e.entity_id.startsWith('media_player.')));
      }
    });
  }, [tab, settings.homeAssistantConfig?.enabled]);

  if (!snap.nowPlayingOpen || !track) return null;

  const ratingRec = musicRatings.getCachedRecord(profileScope, track.serverId, track.id);
  // Prompt 1.8: honours the per-device rating preference (shared rating unless this device has its own).
  const halfStars = musicRatings.getCachedHalfStars(profileScope, track.serverId, track.id);
  const ratingSource = musicRatings.describeDisplayedRating(profileScope, track.serverId, track.id);
  const sharedHalfStars = musicRatings.getSharedHalfStars(profileScope, track.serverId, track.id);
  const rawTrackStats = musicAnalytics.getCachedStats(profileScope, track.serverId, track.id);
  const trackMetrics = rawTrackStats ? deriveTrackMetrics(rawTrackStats, halfStars) : null;

  const handleTouchStart = (e: React.TouchEvent) => {
    touchStartRef.current = null;
    if (!musicCfg?.swipeArtworkToSkip || e.touches.length !== 1 ||
        (e.target instanceof Element && e.target.closest('button, input, a, [role="button"]'))) return;
    const t = e.touches[0];
    touchStartRef.current = { x: t.clientX, y: t.clientY, touchId: t.identifier, queueEntryId: track.queueEntryId };
  };
  const handleTouchEnd = (e: React.TouchEvent) => {
    const start = touchStartRef.current;
    touchStartRef.current = null;
    if (!start || !musicCfg?.swipeArtworkToSkip || e.touches.length ||
        start.queueEntryId !== musicPlayer.getSnapshot().currentTrack?.queueEntryId) return;
    const t = Array.from(e.changedTouches).find(touch => touch.identifier === start.touchId);
    if (!t) return;
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    if (Math.abs(dx) < 85 || Math.abs(dy) > Math.abs(dx) / 3) return;
    if (dx < 0) void musicPlayer.next();
    else void musicPlayer.previous();
  };

  const handleToggleFavorite = async () => {
    if (!activeServer) return;
    const nextStar = !track.starred;
    musicPlayer.updateCurrentTrackMeta({ starred: nextStar });
    // Prompt 1.8: saved in Planaday first, so an offline change is kept, reaches other devices and is retried.
    const result = await musicRatings.setFavorite(profileScope, track, nextStar, { server: activeServer, settings }).catch(() => null);
    if (!result) {
      if (profileScope === getOfflineProfileScope(settings) &&
          musicPlayer.getSnapshot().currentTrack?.queueEntryId === track.queueEntryId) {
        musicPlayer.updateCurrentTrackMeta({ starred: !nextStar });
      }
      pushToast('Could not save this favorite.');
      return;
    }
    if (!result.providerSynced) pushToast('Favorite saved. Navidrome will be updated when it is reachable.');
    void musicPlayer.syncNativeCustomActions({ ...track, starred: nextStar });
  };

  const handleHalfStarRating = async (nextHalfStars: number) => {
    await musicRatings.setRating(profileScope, track, nextHalfStars, {
      source: 'planaday',
      allowHalfStarMinimum: musicCfg?.allowHalfStarMinimum,
      syncToNavidrome: musicCfg?.syncRatingsToNavidrome,
      server: activeServer,
      settings,
    });
    void musicPlayer.syncNativeCustomActions(track);
    pushToast(nextHalfStars > 0 ? `Rated "${track.title}" ${formatHalfStars(nextHalfStars)}` : `Cleared rating for "${track.title}"`);
  };

  const handleDownloadCurrent = async () => {
    if (!activeServer) return;
    const res = await offlineMusicManager.downloadTrack(track, activeServer, {
      profileScope,
      quality: musicCfg?.downloadQuality ?? 'original',
      wifiOnly: musicCfg?.wifiOnlyDownloads ?? true,
      maxStorageMb: musicCfg?.maxOfflineStorageMb ?? 2048,
      settings,
    });
    if (res.ok) {
      setIsOfflineReady(true);
      pushToast(res.alreadyDownloaded ? 'Already saved for offline listening.' : `Downloaded "${track.title}" for offline playback.`);
    } else {
      pushToast(res.error || 'Download failed.');
    }
  };

  const handleSaveQueueSnapshot = async () => {
    if (!snap.queue.length) return;
    const saved = await savePlaybackQueue({
      profileScope,
      name: queueNameDraft.trim() || `Queue · ${track.title} (${snap.queue.length})`,
      serverId: activeServer?.id ?? track.serverId,
      tracks: snap.queue,
      currentIndex: snap.currentIndex,
      positionSec: musicPlayer.getSnapshot().positionSec,
    });
    setQueueNameDraft('');
    setSavedQueues((prev) => [saved, ...prev.filter((x) => x.id !== saved.id)]);
    pushToast(`Saved playback queue "${saved.name}"`);
  };

  const handleOpenEntityNote = async (entityType: 'track' | 'album' | 'artist') => {
    const existingNotes = records.filter((r) => r.type === 'note' && !r.deletedAt) as Array<LifeRecord<NotePayload>>;
    const entityId =
      entityType === 'track'
        ? track.id
        : entityType === 'album'
          ? track.albumId || track.album
          : track.artistId || track.artist;
    const entityTitle =
      entityType === 'track' ? track.title : entityType === 'album' ? track.album : track.artist;
    const subtitle =
      entityType === 'track' ? `${track.artist} — ${track.album}` : entityType === 'album' ? track.artist : undefined;
    const note = await createOrGetMusicEntityNote({
      profileScope,
      serverId: track.serverId,
      entityType,
      entityId,
      entityTitle,
      subtitle,
      existingNotes,
    });
    musicPlayer.setNowPlayingOpen(false);
    setSelectedNoteId(note.id);
    setActiveView('notes');
    pushToast(`Opened canonical Planaday note for ${entityTitle}`);
  };

  const trackAnnotation = musicAnnotations.getCached(profileScope, track.serverId, 'track', track.id);

  const handleSaveQueueAsPlaylist = async () => {
    if (!activeServer || !snap.queue.length) return;
    const name = `Queue · ${new Date().toLocaleDateString()} ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
    const ids = snap.queue.filter((t) => t.serverId === activeServer.id).map((t) => t.id);
    if (!ids.length) return;
    const res = await createNavidromePlaylist(activeServer, name, ids.slice(0, 50), { settings });
    pushToast(res.ok ? `Saved queue as Navidrome playlist "${name}"` : res.error || 'Could not save queue as playlist.');
  };

  // Prompt 1.10B: audio settings patch the latest saved music settings, so quick changes never overwrite each other.
  const patchAudio = (patch: Partial<MusicConfig>) => {
    if (!musicCfg) return;
    void patchSettings({ musicConfig: { ...musicCfg, ...patch } });
  };
  const patchDisplay = (patch: PlayerDisplay) => patchAudio({ playerDisplay: { ...display, ...patch } });
  const openConnections = () => {
    try { window.sessionStorage.setItem('planaday.pending-settings-tab', 'connections'); } catch { /* session storage is optional */ }
    window.dispatchEvent(new CustomEvent('planaday:open-settings-tab', { detail: 'connections' }));
    musicPlayer.setNowPlayingOpen(false);
    setActiveView('settings');
  };
  const transcoded = !snap.playingOffline && snap.pipelineInfo.startsWith('Transcoded (');
  const openPlaylist = () => openPlaylistPanel(track);
  const sourceLabel = snap.buffering ? 'Buffering' : snap.playingOffline ? 'Downloaded' : 'Navidrome';
  const layoutPlayer = tab === 'player' ? layout : undefined;

  const renderCustomPart = (id: PlayerElement): React.ReactNode => {
    const button = (glyph: React.ReactNode, action: () => void, pressed?: boolean, label: string = playerElements[id]) =>
      <button className={`dp-music-icon-btn${pressed ? ' primary' : ''}`} type="button" aria-label={label} aria-pressed={pressed} onClick={action}>
        {glyph}{layoutPlayer?.captions && <span>{label}</span>}
      </button>;
    switch (id) {
      case 'artwork': return <div className="dp-custom-artwork" onTouchStart={handleTouchStart} onTouchEnd={handleTouchEnd}>
        <MusicArtwork profileScope={profileScope} server={activeServer} settings={settings} track={track} resolvedOverride={snap.currentArtwork}
          variant="full" priority="high" iconKind="music" alt={`${track.album} artwork`} />
      </div>;
      case 'title': return <strong className="dp-custom-title" title={track.title}>{track.title}</strong>;
      case 'artist': return <span title={track.artist}>{track.artist}</span>;
      case 'album': return <span className="dp-muted" title={track.album}>{track.album}{track.year ? ` · ${track.year}` : ''}</span>;
      case 'quality': return <button className="dp-badge dp-now-playing-quality" type="button" onClick={() => setTab('details')}>
        {transcoded ? 'Transcoded audio' : [track.suffix?.toUpperCase(), /^(flac|alac|wav|aif|aiff|aifc)$/i.test(track.suffix ?? '') ? 'Lossless' : ''].filter(Boolean).join(' · ') || 'Audio quality'}
      </button>;
      case 'favorite': return button(<Heart size={18} fill={track.starred ? 'currentColor' : 'none'} />, () => void handleToggleFavorite(), track.starred);
      case 'playlist': return button(<ListPlus size={18} />, openPlaylist);
      case 'rating': return button(<><Star size={18} />{halfStars > 0 && halfStars / 2}</>, () => musicPlayer.setQuickRateOpen(true));
      case 'download': return button(isOfflineReady ? <CheckCircle2 size={18} /> : <Download size={18} />, () => void handleDownloadCurrent(), undefined, isOfflineReady ? 'Available offline' : 'Download');
      case 'editArt': return button(<ImagePlus size={18} />, () => setArtworkEditorTarget({ initialScope: 'album', track }));
      case 'statistics': return button(<BarChart3 size={18} />, () => setTab('stats'));
      case 'visualizer':
      case 'waveform': return musicPlayer.getAnalyserNode() ? <AudioVisualizer playing={snap.playing}
        styleMode={id === 'waveform' ? 'wave' : musicCfg?.visualizerStyle ?? 'bars'} accentColor={artAccentHex || '#a97434'} /> : null;
      case 'progress': return <PlayerSeek showElapsed={false} showRemaining={false} />;
      case 'elapsed': case 'remaining': case 'duration': return <PlayerTime part={id} />;
      case 'shuffle': return button(<Shuffle size={18} />, () => musicPlayer.toggleShuffle(), snap.shuffle);
      case 'previous': return button(<SkipBack size={20} />, () => void musicPlayer.previous());
      case 'play': return button(snap.playing || snap.buffering ? <Pause size={22} /> : <Play size={22} />, () => void musicPlayer.togglePlayPause(), undefined, snap.playing || snap.buffering ? 'Pause' : 'Play');
      case 'next': return button(<SkipForward size={20} />, () => void musicPlayer.next());
      case 'repeat': return button(snap.repeatMode === 'one' ? <Repeat1 size={18} /> : <Repeat size={18} />, () => musicPlayer.cycleRepeatMode(), snap.repeatMode !== 'off', `Repeat ${snap.repeatMode}`);
      case 'volume': return <label className="dp-now-playing-volume"><Volume2 size={17} /><input type="range" className="dp-music-slider" aria-label="Music playback volume"
        min={0} max={100} value={Math.round(snap.volume * 100)} onChange={event => musicPlayer.setVolume(Number(event.target.value) / 100)} /></label>;
      case 'equalizer': return button(<SlidersHorizontal size={18} />, () => setTab('audio'));
      case 'audio': return button(<Waves size={18} />, () => setTab('audio'));
      case 'performance': return button(<Gauge size={18} />, () => setTab('performance'));
      case 'queue': return button(<ListMusic size={18} />, () => setTab('queue'));
      case 'lyrics': return button(<Mic2 size={18} />, () => setTab('lyrics'));
      case 'details': return button(<BarChart3 size={18} />, () => setTab('details'));
      case 'connection': return <small className="dp-muted">{sourceLabel} · {musicPlayer.getPlaybackDiagnostics().route ?? 'Route unavailable'}</small>;
      case 'buffer': return <PlaybackPerformance compact />;
      case 'diagnostics': return button(<Gauge size={18} />, () => setTab('details'));
    }
  };

  const handleHaPlayerControl = async (entityId: string, service: string, extra: Record<string, unknown> = {}) => {
    if (!settings.homeAssistantConfig?.enabled) return;
    const res = await callHomeAssistantService(settings.homeAssistantConfig, settings, 'media_player', service, {
      entity_id: entityId,
      ...extra,
    });
    pushToast(res.ok ? `Sent ${service} to ${entityId}` : res.error || 'Home Assistant speaker command failed.');
  };


  return (
    <dialog
      ref={dialogRef}
      className={`dp-now-playing-dialog dp-now-playing-backdrop${layoutPlayer ? ' dp-now-playing-custom' : ''}`}
      aria-label="Now Playing"
      style={{
        ...(layoutPlayer ? playerLayoutStyle(layoutPlayer) : {}),
        '--dp-music-accent': artAccentHex || undefined,
        '--dp-player-native-top': `${nativeInsets?.top ?? 0}px`,
        '--dp-player-native-right': `${nativeInsets?.right ?? 0}px`,
        '--dp-player-native-bottom': `${nativeInsets?.bottom ?? 0}px`,
        '--dp-player-native-left': `${nativeInsets?.left ?? 0}px`,
      } as React.CSSProperties}
      onCancel={(e) => {
        e.preventDefault();
        musicPlayer.setNowPlayingOpen(false);
      }}
    >

      <header className="dp-now-playing-header">
        <button type="button" className="dp-music-icon-btn" onClick={() => musicPlayer.setNowPlayingOpen(false)} aria-label="Minimize Now Playing">
          <ChevronDown size={22} aria-hidden="true" />
        </button>
        <span className="dp-now-playing-source" role="status">
          <span data-offline={Boolean(snap.error)} aria-hidden="true" />
          {sourceLabel}
        </span>
      </header>
      <nav className="dp-now-playing-tabs" role="tablist" aria-label="Now Playing views">
        {NOW_PLAYING_TABS.map(item => <button key={item.id} type="button" role="tab" aria-selected={tab === item.id}
          className={`dp-now-playing-tab${tab === item.id ? ' active' : ''}`} onClick={() => setTab(item.id)}>
          {item.icon}<span>{item.label}</span>
        </button>)}
      </nav>

      <div ref={scrollRef} className={`dp-now-playing-scroll ${tab === 'player' ? 'dp-now-playing-body' : ''}`}
        onScroll={event => { positions.current[tab] = event.currentTarget.scrollTop; }}>
        <div className="dp-now-playing-inner">
          {layoutPlayer && <div className="dp-custom-player" data-background={layoutPlayer.background} data-captions={layoutPlayer.captions}
            data-scroll={layoutPlayer.scrolling} data-fit={layoutPlayer.autoFit}>
            {layoutPlayer.components.filter(item => item.visible).map(item => {
              const content = renderCustomPart(item.id);
              return content === null ? null : <div key={item.id} data-part={item.id}
                className={`dp-custom-item${playerButtonElements.includes(item.id) ? ' dp-custom-action' : ''}`}
                style={{ '--player-part-scale': item.size / 100 } as React.CSSProperties}>{content}</div>;
            })}
            {snap.error && <div className="dp-now-playing-error" role="alert"><span>{snap.error}</span>
              <button type="button" className="dp-btn dp-btn-sm" onClick={() => void musicPlayer.play()}>Retry</button>
              <button type="button" className="dp-btn dp-btn-sm" onClick={openConnections}>Connections</button></div>}
          </div>}
          {tab === 'performance' && musicCfg && <MusicPerformanceSettings musicCfg={musicCfg} onPatch={patchAudio} />}
          {tab === 'player' && !layoutPlayer && (
            <div className="dp-now-playing-stage" data-layout={display.layout ?? 'balanced'} data-art-size={display.artworkSize}>
              <div className="dp-now-playing-art-wrap" onTouchStart={handleTouchStart} onTouchEnd={handleTouchEnd}>
                <MusicArtwork profileScope={profileScope} server={activeServer} settings={settings} track={track}
                  resolvedOverride={snap.currentArtwork} variant="full" priority="high" iconKind="music"
                  alt={`${track.album} artwork`} />
              </div>
              <div className="dp-now-playing-track">
                <h2 title={track.title}>{track.title}</h2>
                <div className="dp-now-playing-artist" title={track.artist}>{track.artist}</div>
                {display.showAlbum !== false && <div className="dp-muted dp-now-playing-album" title={track.album}>
                  {track.album}{track.year ? ` · ${track.year}` : ''}
                </div>}
                <div className="dp-now-playing-track-actions">
                  <button type="button" className="dp-music-icon-btn" aria-label="Add to Playlist" onClick={openPlaylist}>
                    <ListPlus size={18} aria-hidden="true" />
                  </button>
                  {display.showQuality !== false && track.suffix && <button type="button" className="dp-badge dp-now-playing-quality"
                    onClick={() => setTab('details')}>
                    {transcoded ? 'Transcoded audio' : track.suffix.toUpperCase()}
                    {!transcoded && display.layout !== 'compact' && <span className="dp-now-playing-quality-details">
                      {/^(flac|alac|wav|aif|aiff)$/i.test(track.suffix) && ' · Lossless'}
                      {track.bitDepth && track.samplingRate
                        ? ` · ${track.bitDepth}-bit / ${Number((track.samplingRate / 1000).toFixed(1))} kHz` : ''}
                    </span>}
                  </button>}
                  {display.showRating !== false && <button type="button" className="dp-music-icon-btn" aria-label="Rate track"
                    title={formatHalfStars(halfStars)} onClick={() => musicPlayer.setQuickRateOpen(true)}>
                    <Star size={17} aria-hidden="true" /> {halfStars > 0 ? halfStars / 2 : ''}
                  </button>}
                  {display.showActions !== false && <>
                    <button type="button" className="dp-music-icon-btn" onClick={() => void handleToggleFavorite()}
                      aria-label="Favorite track" aria-pressed={track.starred}>
                      <Heart size={18} fill={track.starred ? 'currentColor' : 'none'} aria-hidden="true" />
                    </button>
                    <button type="button" className="dp-music-icon-btn" onClick={() => void handleDownloadCurrent()}
                      aria-label={isOfflineReady ? 'Available offline' : 'Download offline'}>
                      {isOfflineReady ? <CheckCircle2 size={18} aria-hidden="true" /> : <Download size={18} aria-hidden="true" />}
                    </button>
                  </>}
                </div>
                {display.layout === 'advanced' && <p className="dp-muted dp-now-playing-summary">{snap.pipelineInfo}</p>}
                {musicCfg?.visualizerEnabled !== false && snap.backend !== 'android_media3' && musicPlayer.getAnalyserNode() && (
                  <AudioVisualizer playing={snap.playing} styleMode={musicCfg?.visualizerStyle ?? 'bars'}
                    accentColor={artAccentHex || settings.customTokens?.primaryAccent || '#a97434'} />
                )}
                {snap.error && <div className="dp-now-playing-error" role="alert">
                  <span>{snap.error}</span>
                  <button type="button" className="dp-btn dp-btn-sm" onClick={() => void musicPlayer.play()}>Retry</button>
                  <button type="button" className="dp-btn dp-btn-sm" onClick={() => setTab('details')}>Diagnostics</button>
                  <button type="button" className="dp-btn dp-btn-sm" onClick={openConnections}>Connections</button>
                </div>}
              </div>
            </div>
          )}

          {(tab === 'details' || tab === 'stats') && (
            <div className="dp-stack" style={{ gap: '0.85rem' }}>
              {tab === 'details' && <div className="dp-card dp-stack" style={{ gap: '0.65rem' }}>
                <strong>Song Details & Technical Metadata</strong>
                <div className="dp-stats-kpi-grid">
                  <div className="dp-stats-kpi"><span className="dp-muted">Format</span><strong>{(track.suffix || 'Unknown').toUpperCase()}</strong></div>
                  <div className="dp-stats-kpi"><span className="dp-muted">Bitrate</span><strong>{track.bitRate ? `${track.bitRate} kbps` : '—'}</strong></div>
                  <div className="dp-stats-kpi"><span className="dp-muted">Audio Type</span><strong>{track.contentType || '—'}{track.channelCount ? ` · ${track.channelCount} ch` : ''}</strong></div>
                  <div className="dp-stats-kpi"><span className="dp-muted">Sample / Depth</span><strong>{track.samplingRate ? `${(track.samplingRate / 1000).toFixed(1)} kHz` : '—'}{track.bitDepth ? ` / ${track.bitDepth}-bit` : ''}</strong></div>
                  <div className="dp-stats-kpi"><span className="dp-muted">File Size</span><strong>{track.sizeBytes ? `${(track.sizeBytes / (1024 * 1024)).toFixed(1)} MB` : '—'}</strong></div>
                  <div className="dp-stats-kpi"><span className="dp-muted">Genre / Year</span><strong>{track.genre || 'Untagged'}{track.year ? ` · ${track.year}` : ''}</strong></div>
                  <div className="dp-stats-kpi"><span className="dp-muted">Playback Source</span><strong>{snap.playingOffline ? 'Offline Local File' : 'Navidrome Stream'}</strong></div>
                  <div className="dp-stats-kpi"><span className="dp-muted">Artwork Source</span><strong>{snap.currentArtworkSource}</strong></div>
                  <div className="dp-stats-kpi"><span className="dp-muted">Cover Status</span><strong>{snap.currentArtworkStatus}{snap.currentArtwork?.localAvailable ? ' (Local)' : ''}</strong></div>
                  <div className="dp-stats-kpi"><span className="dp-muted">Cover Resolution</span><strong>{snap.currentArtwork?.width && snap.currentArtwork?.height ? `${snap.currentArtwork.width}×${snap.currentArtwork.height}` : '—'}</strong></div>
                </div>
                <details>
                  <summary>Playback diagnostics</summary>
                  <AudioQualityPanel />
                  <PlaybackPerformance />
                  <ul>{musicPlayer.getPlaybackDiagnostics().events.slice(-8).map(({ time, event }, index) =>
                    <li key={`${time}-${index}`}>{event}</li>)}</ul>
                  <button type="button" className="dp-btn dp-btn-sm" onClick={() => {
                    void musicPlayer.getPerformanceDiagnostics().then(report => navigator.clipboard.writeText(JSON.stringify(report, null, 2)))
                      .then(() => pushToast('Playback diagnostics copied.'), () => pushToast('Clipboard is unavailable.'));
                  }}>Copy playback diagnostics</button>
                </details>
                <div className="dp-row" style={{ gap: '0.4rem', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="dp-btn dp-btn-sm"
                    onClick={() =>
                      setArtworkEditorTarget({
                        initialScope: 'album',
                        track,
                        albumTracks: snap.queue.filter(
                          (q) => (track.albumId && q.albumId === track.albumId) || q.album === track.album
                        ),
                      })
                    }
                  >
                    <ImagePlus size={13} aria-hidden="true" /> Manage Album / Track Cover
                  </button>
                  <button
                    type="button"
                    className="dp-btn dp-btn-sm"
                    onClick={() => {
                      musicArtworkManager.notifyOverridesChanged('Manual artwork refresh from Song Details');
                      pushToast('Refreshing artwork for current song…');
                    }}
                  >
                    <RefreshCw size={13} aria-hidden="true" /> Refresh Cover
                  </button>
                </div>
                <StarRatingControl
                  halfStars={halfStars}
                  allowHalfStarMinimum={musicCfg?.allowHalfStarMinimum}
                  onChange={handleHalfStarRating}
                />
              </div>}

              {tab === 'stats' && <div className="dp-card dp-stack" style={{ gap: '0.65rem' }}>
                <strong>Planaday Listening Statistics — {track.title}</strong>
                {trackMetrics ? (
                  <div className="dp-stats-kpi-grid">
                    <div className="dp-stats-kpi"><span className="dp-muted">Qualified Plays</span><span className="dp-stats-kpi-value">{trackMetrics.qualifiedPlays}</span></div>
                    <div className="dp-stats-kpi"><span className="dp-muted">Completed / Starts</span><span className="dp-stats-kpi-value">{trackMetrics.completedPlays} / {trackMetrics.totalStarts}</span></div>
                    <div className="dp-stats-kpi"><span className="dp-muted">Time Listened</span><span className="dp-stats-kpi-value">{trackMetrics.totalMinutesListened.toFixed(1)}m</span></div>
                    <div className="dp-stats-kpi"><span className="dp-muted">Avg Song Played</span><span className="dp-stats-kpi-value">{Math.round(trackMetrics.avgPlayedPct)}%</span></div>
                    <div className="dp-stats-kpi"><span className="dp-muted">Skips (Early / Late)</span><span className="dp-stats-kpi-value">{trackMetrics.skipCount} ({trackMetrics.earlySkipCount}/{trackMetrics.lateSkipCount})</span></div>
                    <div className="dp-stats-kpi"><span className="dp-muted">Skip Rate</span><span className="dp-stats-kpi-value">{Math.round(trackMetrics.skipPct)}%</span></div>
                    <div className="dp-stats-kpi"><span className="dp-muted">Repeats</span><span className="dp-stats-kpi-value">{trackMetrics.repeatCount}</span></div>
                    <div className="dp-stats-kpi"><span className="dp-muted">Offline / Streamed</span><span className="dp-stats-kpi-value">{trackMetrics.offlinePlays} / {trackMetrics.streamedPlays}</span></div>
                    <div className="dp-stats-kpi"><span className="dp-muted">First Played</span><strong>{trackMetrics.firstPlayedAt ? new Date(trackMetrics.firstPlayedAt).toLocaleDateString() : '—'}</strong></div>
                    <div className="dp-stats-kpi"><span className="dp-muted">Last Played</span><strong>{trackMetrics.lastPlayedAt ? new Date(trackMetrics.lastPlayedAt).toLocaleString() : '—'}</strong></div>
                    <div className="dp-stats-kpi"><span className="dp-muted">Imported Navidrome Plays</span><strong>{trackMetrics.importedNavidromePlayCount}</strong></div>
                  </div>
                ) : (
                  <p className="dp-muted">No finalized Planaday playback sessions recorded for this song yet (imported Navidrome play count: {track.playCount ?? 0}).</p>
                )}

                {ratingRec?.history?.length ? (
                  <div className="dp-stack" style={{ gap: '0.25rem' }}>
                    <strong style={{ fontSize: '0.86rem' }}>Rating History</strong>
                    {ratingRec.history.slice(-8).reverse().map((h, i) => (
                      <div key={i} className="dp-row-between dp-muted" style={{ fontSize: '0.78rem' }}>
                        <span>{formatHalfStars(h.halfStars)} ({h.source})</span>
                        <span>{new Date(h.ratedAt).toLocaleString()}</span>
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>}

              {/* Custom Song Tags, Favorite Song Sections (Bookmarks) & Canonical Planaday Notes */}
              {tab === 'details' && <div className="dp-card dp-stack" style={{ gap: '0.65rem' }}>
                <strong><Tag size={14} style={{ verticalAlign: '-2px' }} /> Custom Tags, Favorite Sections &amp; Personal Notes</strong>

                {/* Personal Song, Album & Artist Notes linked with Planaday Notes */}
                <div className="dp-row" style={{ gap: '0.35rem', flexWrap: 'wrap' }}>
                  <button type="button" className="dp-btn dp-btn-sm" onClick={() => void handleOpenEntityNote('track')}>
                    <FileText size={13} /> Song Note
                  </button>
                  <button type="button" className="dp-btn dp-btn-sm" onClick={() => void handleOpenEntityNote('album')}>
                    <FileText size={13} /> Album Note
                  </button>
                  <button type="button" className="dp-btn dp-btn-sm" onClick={() => void handleOpenEntityNote('artist')}>
                    <FileText size={13} /> Artist Note
                  </button>
                </div>

                {/* Custom Tags */}
                <div className="dp-stack" style={{ gap: '0.35rem' }}>
                  <div className="dp-row" style={{ gap: '0.35rem', flexWrap: 'wrap' }}>
                    {(trackAnnotation?.customTags ?? []).map((tg) => (
                      <span key={tg} className="dp-badge" style={{ display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}>
                        #{tg}
                        <button
                          type="button"
                          aria-label={`Remove tag ${tg}`}
                          style={{ background: 'none', border: 0, cursor: 'pointer', color: 'inherit', padding: 0 }}
                          onClick={() =>
                            void musicAnnotations.setCustomTags(
                              profileScope,
                              track.serverId,
                              'track',
                              track.id,
                              track.title,
                              (trackAnnotation?.customTags ?? []).filter((x) => x !== tg)
                            )
                          }
                        >
                          ×
                        </button>
                      </span>
                    ))}
                  </div>
                  <div className="dp-row" style={{ gap: '0.35rem' }}>
                    <input
                      className="dp-input"
                      style={{ flex: 1 }}
                      placeholder="Add custom tag (e.g. workout, late-night, bassline)…"
                      value={tagDraft}
                      onChange={(e) => setTagDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && tagDraft.trim()) {
                          e.preventDefault();
                          void musicAnnotations.setCustomTags(
                            profileScope,
                            track.serverId,
                            'track',
                            track.id,
                            track.title,
                            [...(trackAnnotation?.customTags ?? []), tagDraft.trim()]
                          );
                          setTagDraft('');
                        }
                      }}
                    />
                    <button
                      type="button"
                      className="dp-btn dp-btn-sm"
                      disabled={!tagDraft.trim()}
                      onClick={() => {
                        void musicAnnotations.setCustomTags(
                          profileScope,
                          track.serverId,
                          'track',
                          track.id,
                          track.title,
                          [...(trackAnnotation?.customTags ?? []), tagDraft.trim()]
                        );
                        setTagDraft('');
                      }}
                    >
                      Add Tag
                    </button>
                  </div>
                </div>

                {/* Favorite Song Sections / Timestamp Bookmarks */}
                <div className="dp-stack" style={{ gap: '0.35rem' }}>
                  <div className="dp-row" style={{ gap: '0.35rem', flexWrap: 'wrap' }}>
                    <input
                      className="dp-input"
                      style={{ flex: 1, minWidth: 160 }}
                      placeholder="Bookmark current moment"
                      value={bookmarkLabelDraft}
                      onChange={(e) => setBookmarkLabelDraft(e.target.value)}
                    />
                    <button
                      type="button"
                      className="dp-btn dp-btn-sm dp-btn-primary"
                      onClick={async () => {
                        await musicAnnotations.addSongBookmark(profileScope, track, {
                          label: bookmarkLabelDraft.trim() || `Favorite Moment @ ${formatTrackTime(musicPlayer.getSnapshot().positionSec)}`,
                          startSec: musicPlayer.getSnapshot().positionSec,
                        });
                        setBookmarkLabelDraft('');
                        pushToast('Saved song bookmark');
                      }}
                    >
                      <Bookmark size={13} /> Save Section
                    </button>
                  </div>
                  {(trackAnnotation?.bookmarks ?? []).length > 0 && (
                    <div className="dp-row" style={{ gap: '0.3rem', flexWrap: 'wrap' }}>
                      {(trackAnnotation?.bookmarks ?? []).map((bm) => (
                        <span key={bm.id} className="dp-row" style={{ gap: 2 }}>
                          <button
                            type="button"
                            className="dp-btn dp-btn-sm"
                            onClick={() => void musicPlayer.seekTo(bm.startSec)}
                          >
                            ⏱ {formatTrackTime(bm.startSec)} · {bm.label}
                          </button>
                          <button
                            type="button"
                            className="dp-btn dp-btn-sm"
                            aria-label={`Delete bookmark ${bm.label}`}
                            onClick={() => void musicAnnotations.removeSongBookmark(profileScope, track.serverId, track.id, bm.id)}
                          >
                            <X size={11} />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>}
            </div>
          )}

          {tab === 'lyrics' && (
            <div className="dp-card dp-stack">
              <div className="dp-row-between">
                <strong>Lyrics — {track.title}</strong>
                {lyrics && <span className="dp-badge">{lyrics.synced ? 'Synced LRC' : lyrics.source === 'none' ? 'Unavailable' : 'Unsynced'}</span>}
              </div>
              {loadingLyrics ? (
                <p className="dp-muted">Fetching lyrics from Navidrome…</p>
              ) : lyrics && lyrics.lines.length > 0 ? (
                <div className="dp-stack" style={{ gap: '0.45rem' }}>
                  {lyrics.lines.map((line, i) => {
                    const nextMs = lyrics.lines[i + 1]?.startMs;
                    const curMs = lyricPosition * 1000;
                    const active =
                      lyrics.synced &&
                      typeof line.startMs === 'number' &&
                      curMs >= line.startMs &&
                      (typeof nextMs !== 'number' || curMs < nextMs);
                    return (
                      <div
                        key={i}
                        style={{
                          fontSize: active ? '1.12rem' : '0.95rem',
                          fontWeight: active ? 700 : 400,
                          color: active ? 'var(--dp-accent)' : 'var(--dp-ink)',
                          cursor: typeof line.startMs === 'number' ? 'pointer' : 'default',
                        }}
                        onClick={() => {
                          if (typeof line.startMs === 'number') void musicPlayer.seekTo(line.startMs / 1000);
                        }}
                      >
                        {line.text || '♪'}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="dp-muted">No embedded or OpenSubsonic lyrics found for this track on your Navidrome server.</p>
              )}
            </div>
          )}

          {tab === 'queue' && (
            <div className="dp-card dp-stack">
              <div className="dp-row-between" style={{ flexWrap: 'wrap', gap: '0.45rem' }}>
                <strong>Playback Queue ({snap.queue.length} tracks)</strong>
                <div className="dp-row" style={{ gap: '0.35rem', flexWrap: 'wrap' }}>
                  {activeServer && snap.queue.length > 0 && (
                    <>
                      <button type="button" className="dp-btn dp-btn-sm" onClick={() => void handleSaveQueueAsPlaylist()}>
                        <ListPlus size={14} aria-hidden="true" /> Save as Playlist
                      </button>
                      <button
                        type="button"
                        className="dp-btn dp-btn-sm"
                        onClick={async () => {
                          const res = await offlineMusicManager.downloadCollection(snap.queue, activeServer, {
                            profileScope,
                            quality: musicCfg?.downloadQuality ?? 'original',
                            wifiOnly: musicCfg?.wifiOnlyDownloads ?? true,
                            maxStorageMb: musicCfg?.maxOfflineStorageMb ?? 2048,
                            settings,
                          });
                          pushToast(`Queue download: ${res.downloaded} saved, ${res.skipped} cached${res.failed ? `, ${res.failed} failed` : ''}`);
                        }}
                      >
                        <Download size={14} aria-hidden="true" /> Download Queue
                      </button>
                    </>
                  )}
                  {snap.queue.length > 1 && (
                    <button type="button" className="dp-btn dp-btn-sm" onClick={() => musicPlayer.clearQueue()}>
                      Clear Upcoming
                    </button>
                  )}
                </div>
              </div>

              {/* Save / Load Playback Queues */}
              <div className="dp-row" style={{ gap: '0.35rem', flexWrap: 'wrap' }}>
                <input
                  className="dp-input"
                  style={{ flex: 1, minWidth: 160 }}
                  placeholder="Name this playback queue to save for later…"
                  value={queueNameDraft}
                  onChange={(e) => setQueueNameDraft(e.target.value)}
                />
                <button type="button" className="dp-btn dp-btn-sm dp-btn-primary" disabled={!snap.queue.length} onClick={() => void handleSaveQueueSnapshot()}>
                  <Save size={13} /> Save Queue
                </button>
              </div>
              {savedQueues.length > 0 && (
                <div className="dp-stack" style={{ gap: '0.25rem', padding: '0.45rem', borderRadius: 8, background: 'var(--dp-surface-2)' }}>
                  <strong style={{ fontSize: '0.78rem' }}>Saved Queues ({savedQueues.length})</strong>
                  {savedQueues.map((sq) => (
                    <div key={sq.id} className="dp-row-between" style={{ gap: '0.35rem', fontSize: '0.78rem' }}>
                      <span>{sq.name} ({sq.tracks.length} tracks)</span>
                      <div className="dp-row" style={{ gap: '0.25rem' }}>
                        <button
                          type="button"
                          className="dp-btn dp-btn-sm"
                          onClick={() => {
                            void musicPlayer.playQueue(sq.tracks, sq.currentIndex, true, { startPositionSec: sq.positionSec });
                            pushToast(`Restored saved queue "${sq.name}"`);
                          }}
                        >
                          <Play size={11} /> Restore
                        </button>
                        <button
                          type="button"
                          className="dp-btn dp-btn-sm"
                          aria-label={`Delete saved queue ${sq.name}`}
                          onClick={async () => {
                            await deleteSavedPlaybackQueue(sq.id);
                            setSavedQueues((prev) => prev.filter((x) => x.id !== sq.id));
                          }}
                        >
                          <Trash2 size={11} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
              <div className="dp-stack" style={{ gap: '0.35rem' }}>
                {lastQueuePage > 0 && (
                  <div className="dp-row" style={{ gap: '0.4rem', flexWrap: 'wrap' }} aria-label="Queue pages">
                    <button type="button" className="dp-btn dp-btn-sm" disabled={activeQueuePage === 0}
                      onClick={() => setQueuePage(activeQueuePage - 1)}>Previous tracks</button>
                    <span className="dp-muted" role="status">{(firstQueueIndex + 1).toLocaleString()}–{Math.min(firstQueueIndex + QUEUE_PAGE_SIZE, snap.queue.length).toLocaleString()} of {snap.queue.length.toLocaleString()}</span>
                    <button type="button" className="dp-btn dp-btn-sm" disabled={activeQueuePage === lastQueuePage}
                      onClick={() => setQueuePage(activeQueuePage + 1)}>Next tracks</button>
                    <button type="button" className="dp-btn dp-btn-sm" disabled={activeQueuePage === currentTrackPage}
                      onClick={() => setQueuePage(currentTrackPage)}>Current track</button>
                  </div>
                )}
                {snap.queue.slice(firstQueueIndex, firstQueueIndex + QUEUE_PAGE_SIZE).map((qt, offset) => {
                  const idx = firstQueueIndex + offset;
                  const qRating = musicRatings.getCachedHalfStars(profileScope, qt.serverId, qt.id);
                  return (
                    <div key={qt.queueEntryId ?? `${qt.id}_${idx}`} className={`dp-music-track-row ${idx === snap.currentIndex ? 'is-playing' : ''}`}>
                      <MusicArtwork
                        profileScope={profileScope}
                        server={activeServer}
                        settings={settings}
                        track={qt}
                        variant="thumb"
                        size={34}
                        iconKind="music"
                      />
                      <button
                        type="button"
                        className="dp-btn dp-btn-sm"
                        style={{ flex: 1, justifyContent: 'flex-start', textAlign: 'left', minWidth: 150 }}
                        onClick={() => void musicPlayer.playQueuedTrack(idx)}
                      >
                        <span>
                          {idx === snap.currentIndex ? '▶ ' : `${idx + 1}. `}
                          <strong>{qt.title}</strong> · <span className="dp-muted">{qt.artist}</span>
                        </span>
                      </button>
                      <StarRatingControl
                        mode="compact"
                        halfStars={qRating}
                        allowHalfStarMinimum={musicCfg?.allowHalfStarMinimum}
                        showSlider={false}
                        showQuickButtons={false}
                        onChange={(nextH) =>
                          void musicRatings.setRating(profileScope, qt, nextH, {
                            source: 'planaday',
                            allowHalfStarMinimum: musicCfg?.allowHalfStarMinimum,
                            syncToNavidrome: musicCfg?.syncRatingsToNavidrome,
                            server: activeServer,
                            settings,
                          })
                        }
                      />
                      <button type="button" className="dp-btn dp-btn-sm" aria-label="Move up" disabled={idx === 0} onClick={() => musicPlayer.moveQueueItem(idx, idx - 1)}>
                        <ArrowUp size={13} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className="dp-btn dp-btn-sm"
                        aria-label="Move down"
                        disabled={idx === snap.queue.length - 1}
                        onClick={() => musicPlayer.moveQueueItem(idx, idx + 1)}
                      >
                        <ArrowDown size={13} aria-hidden="true" />
                      </button>
                      <button type="button" className="dp-btn dp-btn-sm" aria-label={`Add ${qt.title} to playlist`} onClick={() => openPlaylistPanel(qt)}>
                        <ListPlus size={13} aria-hidden="true" />
                      </button>
                      <button type="button" className="dp-btn dp-btn-sm" aria-label="Remove from queue" onClick={() => musicPlayer.removeQueueItem(idx)}>
                        <Trash2 size={13} aria-hidden="true" />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {tab === 'audio' && musicCfg && (
            <div className="dp-card dp-stack">
              <strong>Player Display</strong>
              <div className="dp-now-playing-preferences">
                <label>Layout <select className="dp-input" value={display.layout ?? 'balanced'}
                  onChange={event => patchDisplay({ layout: event.target.value as PlayerDisplay['layout'] })}>
                  <option value="compact">Compact</option><option value="balanced">Balanced</option>
                  <option value="artwork">Artwork Focused</option><option value="advanced">Advanced</option>
                </select></label>
                <label>Artwork size <select className="dp-input" value={display.artworkSize ?? ''}
                  onChange={event => patchDisplay({ artworkSize: (event.target.value || undefined) as PlayerDisplay['artworkSize'] })}>
                  <option value="">Follow layout</option><option value="small">Small</option>
                  <option value="medium">Medium</option><option value="large">Large</option>
                </select></label>
                <label>Playback controls <select className="dp-input" value={display.controlSize ?? 'standard'}
                  onChange={event => patchDisplay({ controlSize: event.target.value as PlayerDisplay['controlSize'] })}>
                  <option value="standard">Standard</option><option value="large">Large</option>
                </select></label>
                {([
                  ['showVolume', 'Show volume slider', false],
                  ['showRating', 'Show rating', true],
                  ['showAlbum', 'Show album', true],
                  ['showQuality', 'Show audio quality', true],
                  ['showActions', 'Show favorite and download', true],
                  ['showElapsed', 'Show elapsed time', true],
                  ['showRemaining', 'Show remaining time', true],
                ] as const).map(([key, label, fallback]) => <label key={key} className="dp-row">
                  <input type="checkbox" checked={display[key] ?? fallback}
                    onChange={event => patchDisplay({ [key]: event.target.checked })} /> {label}
                </label>)}
                <label className="dp-row"><input type="checkbox" checked={musicCfg.visualizerEnabled}
                  onChange={event => patchAudio({ visualizerEnabled: event.target.checked })} /> Show audio visualizer on web and Windows</label>
              </div>
              <strong>Sound, Sleep Timer & Playback Speed</strong>
              <AudioModeSwitch musicCfg={musicCfg} onPatch={patchAudio} />
              <div className="dp-row" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
                <label className="dp-row" style={{ gap: '0.35rem' }}>
                  <Moon size={15} aria-hidden="true" /> Sleep Timer:
                  <select
                    className="dp-input"
                    value={snap.sleepTimerEndsAtMs ? 'active' : 'off'}
                    onChange={(e) => musicPlayer.setSleepTimer(e.target.value === 'off' ? null : Number(e.target.value))}
                  >
                    <option value="off">Off</option>
                    {snap.sleepTimerEndsAtMs && <option value="active">Active ({Math.max(1, Math.ceil((snap.sleepTimerEndsAtMs - Date.now()) / 60000))}m left)</option>}
                    <option value="15">15 minutes</option>
                    <option value="30">30 minutes</option>
                    <option value="45">45 minutes</option>
                    <option value="60">60 minutes</option>
                  </select>
                </label>

                <label className="dp-row" style={{ gap: '0.35rem' }}>
                  Speed:
                  <select className="dp-input" value={musicCfg.audioMode === 'pure' ? '1' : String(snap.speed)} disabled={musicCfg.audioMode === 'pure'}
                    title={musicCfg.audioMode === 'pure' ? 'Pure Audio plays at 1x' : undefined}
                    onChange={(e) => musicPlayer.setSpeed(Number(e.target.value))}>
                    {[0.75, 0.9, 1, 1.1, 1.25, 1.5, 2].map((sp) => (
                      <option key={sp} value={String(sp)}>
                        {sp}×
                      </option>
                    ))}
                  </select>
                </label>

                <label className="dp-row" style={{ gap: '0.35rem' }}>
                  ReplayGain:
                  <select
                    className="dp-input"
                    value={musicCfg.replayGainMode}
                    disabled={musicCfg.audioMode === 'pure'}
                    onChange={(e) => patchAudio({ replayGainMode: e.target.value as 'off' | 'track' | 'album' })}
                  >
                    <option value="off">Off</option>
                    <option value="track">Track Gain</option>
                    <option value="album">Album Gain</option>
                  </select>
                </label>
              </div>

              {/* Prompt 1.10B: the same ten-band equalizer, quality layers and processing list as Music settings. */}
              <EqualizerEditor musicCfg={musicCfg} onPatch={patchAudio} />
              <details>
                <summary>What you are hearing</summary>
                <div className="dp-stack" style={{ gap: '0.5rem', marginTop: '0.4rem' }}>
                  <AudioQualityPanel />
                  <AudioProcessingStages musicCfg={musicCfg} />
                </div>
              </details>
            </div>
          )}

          {tab === 'speakers' && (
            <div className="dp-card dp-stack">
              <strong>Home Assistant Speakers & Music Assistant</strong>
              {!settings.homeAssistantConfig?.enabled ? (
                <p className="dp-muted">
                  Enable Home Assistant in Smart Home to control compatible speakers, multiroom volume, or Music Assistant destinations.
                </p>
              ) : haPlayers.length === 0 ? (
                <p className="dp-muted">No `media_player.*` entities found on your Home Assistant server.</p>
              ) : (
                <div className="dp-stack" style={{ gap: '0.5rem' }}>
                  {haPlayers.map((mp) => {
                    const vol = typeof mp.attributes.volume_level === 'number' ? Math.round(mp.attributes.volume_level * 100) : 50;
                    const isMass = Boolean(mp.attributes.mass_player_type || mp.entity_id.includes('mass'));
                    return (
                      <div key={mp.entity_id} className="dp-card" style={{ padding: '0.65rem' }}>
                        <div className="dp-row-between">
                          <div>
                            <strong>{String(mp.attributes.friendly_name || mp.entity_id)}</strong>
                            {isMass && <span className="dp-badge" style={{ marginLeft: '0.4rem' }}>Music Assistant</span>}
                            <div className="dp-muted" style={{ fontSize: '0.78rem' }}>
                              State: {mp.state}
                              {mp.attributes.media_title ? ` · ${String(mp.attributes.media_title)}` : ''}
                            </div>
                          </div>
                          <div className="dp-row" style={{ gap: '0.3rem' }}>
                            <button type="button" className="dp-btn dp-btn-sm" aria-label="Speaker previous" onClick={() => void handleHaPlayerControl(mp.entity_id, 'media_previous_track')}>
                              ⏮
                            </button>
                            <button type="button" className="dp-btn dp-btn-sm" aria-label="Speaker play pause" onClick={() => void handleHaPlayerControl(mp.entity_id, 'media_play_pause')}>
                              ⏯
                            </button>
                            <button type="button" className="dp-btn dp-btn-sm" aria-label="Speaker next" onClick={() => void handleHaPlayerControl(mp.entity_id, 'media_next_track')}>
                              ⏭
                            </button>
                          </div>
                        </div>
                        <div className="dp-row" style={{ gap: '0.5rem', marginTop: '0.4rem', alignItems: 'center' }}>
                          <span className="dp-muted" style={{ fontSize: '0.76rem' }}>Vol {vol}%</span>
                          <input
                            type="range"
                            className="dp-music-slider"
                            min={0}
                            max={100}
                            value={vol}
                            aria-label={`Volume for ${mp.entity_id}`}
                            style={{ '--attr-min': 0, '--attr-max': 100, '--control-value': vol } as React.CSSProperties}
                            onChange={(e) =>
                              void handleHaPlayerControl(mp.entity_id, 'volume_set', { volume_level: Number(e.target.value) / 100 })
                            }
                          />
                        </div>
                      </div>
                    );
                  })}
                  <p className="dp-muted" style={{ fontSize: '0.76rem', margin: 0 }}>
                    Note: Not all Home Assistant media players accept direct authenticated Navidrome stream URLs; for seamless multiroom Navidrome casting, pair Home Assistant with the optional Music Assistant add-on.
                  </p>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {!layoutPlayer && <footer className="dp-now-playing-footer" data-control-size={display.controlSize ?? 'standard'}>
        <PlayerSeek showElapsed={display.showElapsed} showRemaining={display.showRemaining} />
        <div className="dp-now-playing-transport">
          <button type="button" className={`dp-music-icon-btn ${snap.shuffle ? 'primary' : ''}`} aria-label="Shuffle"
            aria-pressed={snap.shuffle} title={`Shuffle (${snap.shuffleMode})`} onClick={() => musicPlayer.toggleShuffle()}>
            <Shuffle size={19} aria-hidden="true" />
          </button>
          <button type="button" className="dp-music-icon-btn" aria-label="Previous track" onClick={() => void musicPlayer.previous()}>
            <SkipBack size={21} aria-hidden="true" />
          </button>
          <button type="button" className="dp-music-icon-btn dp-now-playing-play primary"
            aria-label={snap.playing || snap.buffering ? 'Pause' : 'Play'} onClick={() => void musicPlayer.togglePlayPause()}>
            {snap.playing || snap.buffering ? <Pause size={25} aria-hidden="true" /> : <Play size={25} aria-hidden="true" />}
          </button>
          <button type="button" className="dp-music-icon-btn" aria-label="Next track" onClick={() => void musicPlayer.next()}>
            <SkipForward size={21} aria-hidden="true" />
          </button>
          <button type="button" className={`dp-music-icon-btn ${snap.repeatMode !== 'off' ? 'primary' : ''}`}
            aria-label={`Repeat mode: ${snap.repeatMode}`} onClick={() => musicPlayer.cycleRepeatMode()}>
            {snap.repeatMode === 'one' ? <Repeat1 size={19} aria-hidden="true" /> : <Repeat size={19} aria-hidden="true" />}
          </button>
        </div>
        {(display.showVolume || volumeOpen) && <div className="dp-now-playing-volume">
          <Volume2 size={17} aria-hidden="true" />
          <input type="range" className="dp-music-slider" aria-label="Music playback volume" min={0} max={100}
            value={Math.round(snap.volume * 100)} onChange={event => musicPlayer.setVolume(Number(event.target.value) / 100)} />
          <span>{Math.round(snap.volume * 100)}%</span>
        </div>}
        <nav className="dp-now-playing-shortcuts" aria-label="Playback shortcuts">
          {!display.showVolume && <button type="button" className="dp-music-icon-btn" aria-label="Volume"
            aria-expanded={volumeOpen} onClick={() => setVolumeOpen(value => !value)}><Volume2 size={18} aria-hidden="true" /></button>}
          <button type="button" className="dp-music-icon-btn" aria-pressed={tab === 'queue'}
            aria-label={`Queue (${snap.queue.length.toLocaleString()})`} onClick={() => setTab(tab === 'queue' ? 'player' : 'queue')}>
            <ListMusic size={18} aria-hidden="true" />
            <span>{compactQueueCount.format(snap.queue.length)}</span>
          </button>
          <button type="button" className="dp-music-icon-btn" aria-label="Lyrics" aria-pressed={tab === 'lyrics'}
            onClick={() => setTab(tab === 'lyrics' ? 'player' : 'lyrics')}><Mic2 size={18} aria-hidden="true" /></button>
          <button type="button" className="dp-music-icon-btn" aria-label="Details & Stats" aria-pressed={tab === 'details'}
            onClick={() => setTab(tab === 'details' ? 'player' : 'details')}><BarChart3 size={18} aria-hidden="true" /></button>
        </nav>
      </footer>}
      <ArtworkEditorModal
        open={Boolean(artworkEditorTarget)}
        target={artworkEditorTarget}
        profileScope={profileScope}
        server={activeServer}
        settings={settings}
        onClose={() => setArtworkEditorTarget(null)}
        onToast={(msg) => pushToast(msg)}
      />
    </dialog>
  );
};
