import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Compass,
  Copy,
  Disc3,
  Download,
  FileDown,
  FileText,
  FileUp,
  Folder,
  Heart,
  ImagePlus,
  Library,
  ListMusic,
  ListPlus,
  Loader2,
  Mic2,
  Music2,
  Pause,
  Play,
  Plus,
  Radio,
  RefreshCw,
  Search,
  Server,
  Shuffle,
  Sparkles,
  Star,
  Trash2,
  User,
  WifiOff,
  InfinityIcon,
  X,
} from 'lucide-react';
import { useApp } from '../../core/AppContext';
import { IntegerInput, PercentageInput } from '../../components/Common/Fields';
import { defaultMiniPlayerControls, miniPlayerControlOptions } from '../../components/Shell/MusicMiniPlayer';
import { MINI_PLAYER_LAYOUTS, resolveMiniPlayerLayout } from '../../core/musicPlayerLayouts';
import { presentationModeDefinition } from '../../core/presentationMode';
import { MUSIC_INFO_FIELDS, musicInfoFieldsFor } from '../../core/musicInfoFields';
import { createId, DEFAULT_MUSIC_CONFIG } from '../../core/db';
import { getBuildDistributionChannel, isFeatureEntitled } from '../../core/entitlements';
import { musicActionGuard } from '../../core/musicActionGuard';
import {
  enrichTrackForLibrary,
  musicCatalog,
  type EnrichedLibraryTrack,
  type MusicLibraryFilterCriteria,
  type MusicSortField,
} from '../../core/musicCatalog';
import { musicPlayer } from '../../core/musicPlayer';
import { musicArtworkManager } from '../../core/musicArtwork';
import { ensureLogicalLibraryId } from '../../core/musicLibraryIdentity';
import { musicAnalytics, recordLibraryGrowthSnapshot } from '../../core/musicAnalytics';
import { loadArtistAttribution, type ArtistAttribution } from '../../core/musicArtistAttribution';
import { ArtistCreditSettings, useArtistCreditRevision } from './MusicArtistCreditControls';
import { AudioDiagnosticsDetails, MusicSoundSettings } from './MusicSoundSettings';
import { managedMusicPlaylists, managedPlaylistTracks } from '../../core/musicPlaylists';
import { openPlaylistPanel } from '../../core/musicPlaylistPanel';
import { loadExcludedDuplicateIds, loadExcludedDuplicateKeys } from '../../core/musicDiagnostics';
import { ModalDialog } from '../../components/Common/ModalDialog';
import { ConfirmSheet } from '../../components/Common/Mobile';
import {
  computePlaylistStatistics,
  createOrGetMusicEntityNote,
  musicAnnotations,
} from '../../core/musicPlaylistStats';
import { DEFAULT_RADIO_PREFS, generateRadioTracks, type RadioSeed } from '../../core/musicRadio';
import { formatHalfStars, musicRatings } from '../../core/musicRatings';
import { loadStoredMusicSyncStatus } from '../../core/musicSync';
import {
  buildShuffledTracks, DEFAULT_SHUFFLE_WEIGHTS, getShuffleCycleProgress, loadFailedShuffleKeys, offlineDownloadSummary, shuffleTrackKey, SHUFFLE_MODE_CATALOG,
  type ShuffleCycleChoice, type ShuffleCycleProgress,
} from '../../core/musicShuffle';
import {
  deleteCustomSmartPlaylist,
  evaluateAutomaticRatingPlaylist,
  exportTracksToM3U,
  getAutomaticRatingPlaylists,
  getBuiltInExampleSmartPlaylists,
  listCustomSmartPlaylists,
  materializeSmartPlaylistToNavidrome,
  parseM3UEntries,
  runCustomSmartPlaylist,
  saveCustomSmartPlaylist,
  type SmartPlaylistRuleGroup,
  type SmartRuleCondition,
} from '../../core/musicSmartPlaylists';
import {
  createNavidromePlaylist,
  deleteNavidromePlaylist,
  fetchAlbumDetail,
  fetchAlbumList,
  fetchArtistDetail,
  fetchArtists,
  fetchGenres,
  fetchMusicFolders,
  fetchPlaylistDetail,
  fetchPlaylists,
  fetchStarred,
  getServersForActiveProfile,
  getStreamQualityParams,
  resolveNavidromeMediaUrl,
  saveListenBrainzToken,
  saveNavidromePassword,
  searchNavidromeLibrary,
  testNavidromeConnection,
  updateNavidromePlaylist,
  type AlbumListCategory,
  type NavidromeAlbum,
  type NavidromeArtist,
  type NavidromeCapabilities,
  type NavidromeFolder,
  type NavidromeGenre,
  type NavidromePlaylist,
  type NavidromeTrack,
} from '../../core/navidrome';
import {
  getOfflineProfileScope,
  offlineMusicDb,
  offlineMusicManager,
  type CustomSmartPlaylistRecord,
  type ListeningSessionEvent,
  type OfflineTrackRecord,
} from '../../core/offlineMusic';
import type {
  LifeRecord,
  MusicConfig,
  MusicShuffleMode,
  MusicStreamQuality,
  NavidromeServerConfig,
  NotePayload,
} from '../../core/types';
import { MusicLibraryView } from './MusicLibraryView';
import { ArtworkEditorModal, type ArtworkEditorTarget } from './ArtworkEditorModal';
import { MusicArtwork } from './MusicArtwork';
import { PlaylistManagerModal } from './PlaylistManagerModal';
import { SmartPlaylistBuilderModal } from './SmartPlaylistBuilderModal';
import { StarRatingControl } from './StarRatingControl';
import '../../styles/music.css';

// Lazy-loaded analytical, discovery, diagnostics & rating queue interfaces for crisp initial load
const MusicStatsView = React.lazy(() => import('./MusicStatsView').then((m) => ({ default: m.MusicStatsView })));
const MusicDiscoveryView = React.lazy(() => import('./MusicDiscoveryView').then((m) => ({ default: m.MusicDiscoveryView })));
const MusicDiagnosticsView = React.lazy(() => import('./MusicDiagnosticsView').then((m) => ({ default: m.MusicDiagnosticsView })));
const MusicRatingQueueView = React.lazy(() => import('./MusicRatingQueueView').then((m) => ({ default: m.MusicRatingQueueView })));
const PlaylistStatsPanel = React.lazy(() => import('./PlaylistStatsPanel').then((m) => ({ default: m.PlaylistStatsPanel })));

type MusicSection =
  | 'discover'
  | 'library'
  | 'albums'
  | 'artists'
  | 'playlists'
  | 'radio'
  | 'explore'
  | 'rating_queue'
  | 'diagnostics'
  | 'genres'
  | 'favorites'
  | 'stats'
  | 'downloads'
  | 'servers';

function fmtDur(sec: number): string {
  const s = Math.max(0, Math.floor(sec || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}

function fmtBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 MB';
  const mb = bytes / (1024 * 1024);
  return mb >= 1024 ? `${(mb / 1024).toFixed(2)} GB` : `${mb.toFixed(1)} MB`;
}

export const MusicView: React.FC = () => {
  const { settings, patchSettings, pushToast, records, setActiveView, setSelectedNoteId, devicePrefs, patchDevicePrefs, presentationMode } = useApp();
  const snap = useSyncExternalStore(musicPlayer.subscribe, musicPlayer.getSnapshot);
  const downloadJobs = useSyncExternalStore(offlineMusicManager.subscribe, offlineMusicManager.getJobsSnapshot);
  const playbackRevision = useSyncExternalStore(offlineMusicManager.subscribe, offlineMusicManager.getPlaybackRevision);
  const activeFlights = useSyncExternalStore(musicActionGuard.subscribe, musicActionGuard.getSnapshot);
  const ratingsVer = useSyncExternalStore(musicRatings.subscribe, musicRatings.getVersion);
  const analyticsVer = useSyncExternalStore(musicAnalytics.subscribe, musicAnalytics.getVersion);
  const catalogVer = useSyncExternalStore(musicCatalog.subscribe, musicCatalog.getVersion);
  const annotationsVer = useSyncExternalStore(musicAnnotations.subscribe, musicAnnotations.getVersion);
  const artworkVer = useSyncExternalStore(musicArtworkManager.subscribe, musicArtworkManager.getVersion);
  const artworkRepair = useSyncExternalStore(musicArtworkManager.subscribe, musicArtworkManager.getRepairProgress);

  const [excludedDuplicateIds, setExcludedDuplicateIds] = useState<Set<string>>(() => new Set());
  // Prompt 2.1: a partly heard No-Repeat cycle asks whether to continue it or start a new complete cycle.
  const [cycleChoice, setCycleChoice] = useState<{
    tracks: NavidromeTrack[]; scopeKey: string; label: string; mode: MusicShuffleMode; progress: ShuffleCycleProgress;
  } | null>(null);
  const [allListeningEvents, setAllListeningEvents] = useState<ListeningSessionEvent[]>([]);
  const [externalSavedViewId, setExternalSavedViewId] = useState<string | null>(null);
  const [manualSmartRefreshTick, setManualSmartRefreshTick] = useState(0);

  const musicCfg: MusicConfig = { ...DEFAULT_MUSIC_CONFIG, ...(settings.musicConfig ?? {}) };
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false);
  const [playbackSyncStatus, setPlaybackSyncStatus] = useState<Awaited<ReturnType<typeof loadStoredMusicSyncStatus>> | null>(null);

  useEffect(() => {
    if (!diagnosticsOpen) return;
    let active = true;
    setPlaybackSyncStatus(null);
    void loadStoredMusicSyncStatus(settings).then(value => { if (active) setPlaybackSyncStatus(value); }).catch(() => undefined);
    return () => { active = false; };
  }, [diagnosticsOpen, settings.signedInServerId, settings.signedInUserId]);
  const profileScope = getOfflineProfileScope(settings);
  const creditRevision = useArtistCreditRevision();
  const [artistAttribution, setArtistAttribution] = useState<ArtistAttribution>();
  const profileServers = useMemo(
    () => getServersForActiveProfile(musicCfg.servers, settings.activeProfileId),
    [musicCfg.servers, settings.activeProfileId]
  );
  const activeServer = useMemo(
    () => profileServers.find((s) => s.id === musicCfg.activeServerId) ?? profileServers[0] ?? null,
    [profileServers, musicCfg.activeServerId]
  );

  const entitled = getBuildDistributionChannel() !== 'play_store' || isFeatureEntitled(settings, 'music');

  const [section, setSection] = useState<MusicSection>(() => (activeServer ? 'discover' : 'servers'));
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<{ songs: NavidromeTrack[]; albums: NavidromeAlbum[]; artists: NavidromeArtist[] } | null>(null);
  const [searching, setSearching] = useState(false);

  // Library state
  const [recentAlbums, setRecentAlbums] = useState<NavidromeAlbum[]>([]);
  const [newestAlbums, setNewestAlbums] = useState<NavidromeAlbum[]>([]);
  const [frequentAlbums, setFrequentAlbums] = useState<NavidromeAlbum[]>([]);
  const [randomAlbums, setRandomAlbums] = useState<NavidromeAlbum[]>([]);
  const [albumsList, setAlbumsList] = useState<NavidromeAlbum[]>([]);
  const [albumCategory, setAlbumCategory] = useState<AlbumListCategory>('alphabeticalByName');
  const [albumOffset, setAlbumOffset] = useState(0);
  const [selectedGenre, setSelectedGenre] = useState('');
  const [yearFrom, setYearFrom] = useState(1990);
  const [yearTo, setYearTo] = useState(new Date().getFullYear());
  const [artistsList, setArtistsList] = useState<NavidromeArtist[]>([]);
  const [playlists, setPlaylists] = useState<NavidromePlaylist[]>([]);
  const [genres, setGenres] = useState<NavidromeGenre[]>([]);
  const [folders, setFolders] = useState<NavidromeFolder[]>([]);
  const [starred, setStarred] = useState<{ songs: NavidromeTrack[]; albums: NavidromeAlbum[]; artists: NavidromeArtist[] }>({
    songs: [],
    albums: [],
    artists: [],
  });
  const [selectedAlbum, setSelectedAlbum] = useState<NavidromeAlbum | null>(null);
  const [selectedArtist, setSelectedArtist] = useState<NavidromeArtist | null>(null);
  const [selectedPlaylist, setSelectedPlaylist] = useState<NavidromePlaylist | null>(null);
  const [playlistSearch, setPlaylistSearch] = useState('');
  const [renamePlaylistDraft, setRenamePlaylistDraft] = useState('');
  const [smartTracks, setSmartTracks] = useState<{ id: string; title: string; basis: string; tracks: NavidromeTrack[]; existingNavidromeId?: string | null } | null>(null);
  const [customSmartPlaylists, setCustomSmartPlaylists] = useState<CustomSmartPlaylistRecord[]>([]);
  const [builderModalOpen, setBuilderModalOpen] = useState(false);
  const [editingSmartPlaylist, setEditingSmartPlaylist] = useState<CustomSmartPlaylistRecord | null>(null);
  const [playlistModalState, setPlaylistModalState] = useState<{ open: boolean; tracks: NavidromeTrack[]; defaultName: string }>({
    open: false,
    tracks: [],
    defaultName: 'New Playlist',
  });
  const [selectedAlbumIds, setSelectedAlbumIds] = useState<Set<string>>(() => new Set());
  const [selectedArtistIds, setSelectedArtistIds] = useState<Set<string>>(() => new Set());
  const [artworkEditorTarget, setArtworkEditorTarget] = useState<ArtworkEditorTarget | null>(null);
  const [selectedOfflineArtworkIds, setSelectedOfflineArtworkIds] = useState<Set<string>>(() => new Set());
  const [coverUrls, setCoverUrls] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [catalogTracks, setCatalogTracks] = useState<NavidromeTrack[]>([]);

  // Offline state
  const [offlineRecords, setOfflineRecords] = useState<OfflineTrackRecord[]>([]);
  const [offlineUsage, setOfflineUsage] = useState<{ usedBytes: number; count: number; backend: string }>({
    usedBytes: 0,
    count: 0,
    backend: 'Local Storage',
  });
  // Prompt 2.1 (MUSIC-21-16): measured download counts and confirmation before clearing, removing or replacing.
  const [failedOfflineKeys, setFailedOfflineKeys] = useState<Set<string>>(() => new Set());
  const downloadSummary = useMemo(() => offlineDownloadSummary(offlineRecords, failedOfflineKeys), [offlineRecords, failedOfflineKeys]);
  const [downloadConfirm, setDownloadConfirm] = useState<null | { title: string; message: React.ReactNode; confirmLabel: string; tone?: 'default' | 'danger'; run: () => Promise<void> }>(null);
  const [downloadConfirmBusy, setDownloadConfirmBusy] = useState(false);
  const setConfirmClearDownloads = (open: boolean) => setDownloadConfirm(open ? {
    title: 'Clear all downloads for this profile?',
    message: <>
      <span>{downloadSummary.total.toLocaleString()} downloaded {downloadSummary.total === 1 ? 'song' : 'songs'} ({fmtBytes(offlineUsage.usedBytes)}) will be deleted from this device.</span>
      <span className="dp-muted">Songs on your music server, playlists, ratings and listening history are not changed. You can download the songs again later.</span>
    </>,
    confirmLabel: `Delete ${downloadSummary.total.toLocaleString()} ${downloadSummary.total === 1 ? 'download' : 'downloads'}`,
    run: async () => {
      await offlineMusicManager.clearAllProfileDownloads(profileScope);
      void refreshOffline();
      pushToast('Cleared all offline music files for this profile.');
    },
  } : null);

  // Playlist creation & M3U import
  const [newPlaylistName, setNewPlaylistName] = useState('');
  const [mergeSourceId, setMergeSourceId] = useState('');
  const m3uFileRef = useRef<HTMLInputElement | null>(null);

  // Server editor state
  const [srvName, setSrvName] = useState('Home Navidrome');
  const [srvLocalUrl, setSrvLocalUrl] = useState('');
  const [srvRemoteUrl, setSrvRemoteUrl] = useState('');
  const [srvUsername, setSrvUsername] = useState('');
  const [srvPassword, setSrvPassword] = useState('');
  const [srvProfileId, setSrvProfileId] = useState(settings.activeProfileId || 'all');
  const [srvUseProxy, setSrvUseProxy] = useState(true);
  const [srvTestStatus, setSrvTestStatus] = useState<string>('');
  const [srvTesting, setSrvTesting] = useState(false);
  const [srvCapabilities, setSrvCapabilities] = useState<NavidromeCapabilities | null>(null);
  const [lbTokenInput, setLbTokenInput] = useState('');
  const [decadePick, setDecadePick] = useState(2000);

  const searchAbortRef = useRef<AbortController | null>(null);

  const patchMusic = useCallback(
    (patch: Partial<MusicConfig>) => {
      void patchSettings({ musicConfig: { ...musicCfg, ...patch } });
    },
    [musicCfg, patchSettings]
  );

  // Synchronize player context, ratings, analytics & persisted catalog
  useEffect(() => {
    musicPlayer.setContext(activeServer, settings, profileScope);
  }, [activeServer, settings, profileScope]);

  useEffect(() => {
    void musicRatings.ensureScopeLoaded(profileScope);
    void musicAnalytics.ensureScopeLoaded(profileScope);
    void musicAnnotations.ensureScopeLoaded(profileScope);
    void loadExcludedDuplicateIds(profileScope).then(setExcludedDuplicateIds);
    void listCustomSmartPlaylists(profileScope).then(setCustomSmartPlaylists);
    if (activeServer) {
      void musicCatalog.loadCatalog(profileScope, activeServer.id).then(setCatalogTracks);
    } else {
      setCatalogTracks([]);
    }
  }, [profileScope, activeServer?.id]);

  // Listen for cross-app deep-links to open a specific Saved Library View from Dashboard or Custom Tabs
  useEffect(() => {
    const pendingId = window.sessionStorage?.getItem('planaday_pending_music_saved_view');
    if (pendingId) {
      window.sessionStorage.removeItem('planaday_pending_music_saved_view');
      setSection('library');
      setExternalSavedViewId(pendingId);
    }
    const onOpenSavedView = (ev: Event) => {
      const id = (ev as CustomEvent<{ viewId?: string }>).detail?.viewId;
      if (id) {
        setSection('library');
        setSelectedAlbum(null);
        setSelectedArtist(null);
        setSelectedPlaylist(null);
        setExternalSavedViewId(id);
      }
    };
    window.addEventListener('planaday:open-music-saved-view', onOpenSavedView);
    return () => window.removeEventListener('planaday:open-music-saved-view', onOpenSavedView);
  }, []);

  // Load listening events lazily when viewing Playlists stats or Stats tab
  useEffect(() => {
    if (section !== 'playlists' && section !== 'stats') return;
    void offlineMusicDb.listeningEvents.where('profileScope').equals(profileScope).toArray().then(setAllListeningEvents);
  }, [section, profileScope, analyticsVer]);

  useEffect(() => {
    if (activeServer) {
      setCatalogTracks(musicCatalog.getCachedTracks(profileScope, activeServer.id));
    }
  }, [catalogVer, profileScope, activeServer?.id]);

  const refreshOffline = useCallback(async () => {
    const [recs, usage, failed] = await Promise.all([
      offlineMusicManager.listOfflineTracks(profileScope),
      offlineMusicManager.getProfileStorageUsageBytes(profileScope),
      loadFailedShuffleKeys(profileScope),
    ]);
    setOfflineRecords(recs);
    setOfflineUsage(usage);
    setFailedOfflineKeys(failed);
  }, [profileScope]);

  useEffect(() => {
    void refreshOffline();
  }, [refreshOffline, downloadJobs.length, artworkVer, playbackRevision]);

  // Schedule bounded, non-blocking background backfill for legacy offline downloads missing local artwork
  useEffect(() => {
    if (!activeServer || offlineRecords.length === 0) return;
    musicArtworkManager.scheduleBackgroundLegacyRepair({
      profileScope,
      servers: profileServers,
      settings,
    });
  }, [activeServer?.id, offlineRecords.length, profileScope, profileServers, musicCfg.wifiOnlyDownloads]);

  const offlineTrackIdSet = useMemo(() => new Set(offlineRecords.map((r) => r.trackId)), [offlineRecords]);

  // Enrich full catalog + offline tracks cleanly for Library, Automatic Rating Playlists & Smart Playlists
  const enrichedCatalog = useMemo<EnrichedLibraryTrack[]>(() => {
    void ratingsVer;
    void analyticsVer;
    void annotationsVer;
    const map = new Map<string, NavidromeTrack>();
    for (const t of catalogTracks) map.set(`${t.serverId}:${t.id}`, t);
    for (const r of offlineRecords) {
      if (!activeServer || r.serverId === activeServer.id) {
        const k = `${r.serverId}:${r.trackId}`;
        if (!map.has(k)) map.set(k, r.track);
      }
    }
    const nowMs = Date.now();
    return Array.from(map.values()).map((t) => enrichTrackForLibrary(t, profileScope, offlineTrackIdSet, nowMs));
  }, [catalogTracks, offlineRecords, activeServer?.id, profileScope, offlineTrackIdSet, ratingsVer, analyticsVer, annotationsVer]);

  const allCustomTags = useMemo(() => {
    void annotationsVer;
    return musicAnnotations.getAllCustomTags(profileScope);
  }, [profileScope, annotationsVer]);

  useEffect(() => {
    if (!['playlists', 'explore', 'rating_queue'].includes(section)) return;
    let alive = true;
    void loadArtistAttribution(profileScope, { catalog: catalogTracks }).then((context) => {
      if (alive) setArtistAttribution(context);
    }).catch(() => { if (alive) setArtistAttribution(undefined); });
    return () => { alive = false; };
  }, [section, profileScope, creditRevision, catalogTracks, catalogVer]);
  useEffect(() => { setArtistAttribution(undefined); }, [profileScope]);

  const offlineByTrackId = useMemo(
    () => new Map(offlineRecords.map((r) => [r.trackId, r])),
    [offlineRecords]
  );

  // Comprehensive 20-metric statistics for all manual, custom smart & auto-rating playlists
  const playlistStatsList = useMemo(() => {
    if (section !== 'playlists') return [];
    void manualSmartRefreshTick;
    const dupFilter = musicCfg.excludeDuplicatesFromSmartPlaylists ? excludedDuplicateIds : undefined;
    const enrichedById = new Map(enrichedCatalog.map((e) => [e.track.id, e]));
    const out = [];

    for (const pl of playlists) {
      const memberTracks = (pl.entries ?? []).map(
        (t) => enrichedById.get(t.id) ?? enrichTrackForLibrary(t, profileScope, offlineTrackIdSet)
      );
      out.push(
        computePlaylistStatistics(
          {
            id: pl.id,
            name: pl.name,
            kind: 'manual',
            tracks: memberTracks,
            createdAt: pl.created,
            updatedAt: pl.changed ?? pl.created,
          },
          allListeningEvents,
          offlineByTrackId,
          artistAttribution,
        )
      );
    }
    for (const sp of [...customSmartPlaylists, ...getBuiltInExampleSmartPlaylists(profileScope)]) {
      const matched = runCustomSmartPlaylist(sp, enrichedCatalog, Date.now(), dupFilter, artistAttribution);
      out.push(
        computePlaylistStatistics(
          {
            id: sp.id,
            name: sp.name,
            kind: 'smart',
            tracks: matched,
            createdAt: sp.createdAt,
            updatedAt: sp.updatedAt,
          },
          allListeningEvents,
          offlineByTrackId,
          artistAttribution,
        )
      );
    }
    return out;
  }, [
    section,
    playlists,
    customSmartPlaylists,
    enrichedCatalog,
    allListeningEvents,
    artistAttribution,
    offlineByTrackId,
    profileScope,
    offlineTrackIdSet,
    excludedDuplicateIds,
    musicCfg.excludeDuplicatesFromSmartPlaylists,
    manualSmartRefreshTick,
  ]);

  const autoRatingPlaylists = useMemo(
    () => getAutomaticRatingPlaylists(Boolean(musicCfg.allowHalfStarMinimum)),
    [musicCfg.allowHalfStarMinimum]
  );

  const builtInSmartTemplates = useMemo(() => getBuiltInExampleSmartPlaylists(profileScope), [profileScope]);

  const resolveCoversBatch = useCallback(
    async (ids: Array<string | undefined>) => {
      if (!activeServer) return;
      const missing = Array.from(new Set(ids.filter((id): id is string => Boolean(id && !coverUrls[id])))).slice(0, 28);
      if (!missing.length) return;
      const resolved: Record<string, string> = {};
      await Promise.all(
        missing.map(async (id) => {
          const u = await resolveNavidromeMediaUrl(activeServer, 'getCoverArt', { id, size: 300 }, { settings }).catch(() => '');
          if (u) resolved[id] = u;
        })
      );
      if (Object.keys(resolved).length > 0) {
        setCoverUrls((prev) => ({ ...prev, ...resolved }));
      }
    },
    [activeServer, coverUrls, settings]
  );

  const loadDiscover = useCallback(async (forceRefresh = false) => {
    if (!activeServer) return;
    const cacheKey = `discover:${activeServer.id}`;
    if (!forceRefresh) {
      const cached = musicCatalog.getMetaCache<{ rec: NavidromeAlbum[]; newA: NavidromeAlbum[]; freq: NavidromeAlbum[]; rand: NavidromeAlbum[] }>(cacheKey);
      if (cached) {
        setRecentAlbums(cached.rec);
        setNewestAlbums(cached.newA);
        setFrequentAlbums(cached.freq);
        setRandomAlbums(cached.rand);
        void resolveCoversBatch([...cached.rec, ...cached.newA, ...cached.freq, ...cached.rand].map((a) => a.coverArt));
        return;
      }
    }
    setLoading(true);
    setErrorBanner(null);
    try {
      const [rec, newA, freq, rand] = await Promise.all([
        fetchAlbumList(activeServer, 'recent', { size: 12, settings }),
        fetchAlbumList(activeServer, 'newest', { size: 12, settings }),
        fetchAlbumList(activeServer, 'frequent', { size: 12, settings }),
        fetchAlbumList(activeServer, 'random', { size: 12, settings }),
      ]);
      musicCatalog.setMetaCache(cacheKey, { rec, newA, freq, rand }, 120_000);
      setRecentAlbums(rec);
      setNewestAlbums(newA);
      setFrequentAlbums(freq);
      setRandomAlbums(rand);
      void resolveCoversBatch([...rec, ...newA, ...freq, ...rand].map((a) => a.coverArt));
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to reach Navidrome. Your offline downloads remain playable!');
    } finally {
      setLoading(false);
    }
  }, [activeServer, settings, resolveCoversBatch]);

  const loadAlbumsPage = useCallback(
    async (reset = true) => {
      if (!activeServer) return;
      const nextOffset = reset ? 0 : albumOffset + 40;
      const cacheKey = `albums:${activeServer.id}:${albumCategory}:${selectedGenre}:${yearFrom}:${yearTo}:${nextOffset}`;
      if (reset) {
        const cached = musicCatalog.getMetaCache<NavidromeAlbum[]>(cacheKey);
        if (cached) {
          setAlbumsList(cached);
          setAlbumOffset(0);
          void resolveCoversBatch(cached.map((a) => a.coverArt));
          return;
        }
      }
      setLoading(true);
      setErrorBanner(null);
      try {
        const list = await fetchAlbumList(activeServer, albumCategory, {
          size: 40,
          offset: nextOffset,
          genre: albumCategory === 'byGenre' ? selectedGenre : undefined,
          fromYear: albumCategory === 'byYear' ? yearFrom : undefined,
          toYear: albumCategory === 'byYear' ? yearTo : undefined,
          settings,
        });
        if (reset) musicCatalog.setMetaCache(cacheKey, list, 120_000);
        setAlbumsList((prev) => (reset ? list : [...prev, ...list]));
        setAlbumOffset(nextOffset);
        void resolveCoversBatch(list.map((a) => a.coverArt));
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : 'Unable to load albums from Navidrome.');
      } finally {
        setLoading(false);
      }
    },
    [activeServer, albumCategory, albumOffset, selectedGenre, yearFrom, yearTo, settings, resolveCoversBatch]
  );

  useEffect(() => {
    if (!activeServer) return;
    if (section === 'discover') void loadDiscover();
    else if (section === 'albums') void loadAlbumsPage(true);
    else if (section === 'artists') {
      const cached = musicCatalog.getMetaCache<NavidromeArtist[]>(`artists:${activeServer.id}`);
      if (cached) {
        setArtistsList(cached);
        return;
      }
      setLoading(true);
      setErrorBanner(null);
      void fetchArtists(activeServer, { settings })
        .then((a) => {
          musicCatalog.setMetaCache(`artists:${activeServer.id}`, a, 180_000);
          setArtistsList(a);
        })
        .catch((err) => setErrorBanner(err instanceof Error ? err.message : 'Unable to load artists from Navidrome.'))
        .finally(() => setLoading(false));
    } else if (section === 'playlists') {
      setLoading(true);
      setErrorBanner(null);
      void fetchPlaylists(activeServer, { settings })
        .then((p) => setPlaylists(p))
        .catch((err) => setErrorBanner(err instanceof Error ? err.message : 'Unable to load playlists from Navidrome.'))
        .finally(() => setLoading(false));
    } else if (section === 'genres' || section === 'library' || section === 'radio') {
      const cachedG = musicCatalog.getMetaCache<NavidromeGenre[]>(`genres:${activeServer.id}`);
      if (cachedG) {
        setGenres(cachedG);
      } else {
        void Promise.all([fetchGenres(activeServer, { settings }), fetchMusicFolders(activeServer, { settings })])
          .then(([g, f]) => {
            musicCatalog.setMetaCache(`genres:${activeServer.id}`, g, 180_000);
            setGenres(g);
            setFolders(f);
          })
          .catch(() => undefined);
      }
    } else if (section === 'favorites') {
      setLoading(true);
      setErrorBanner(null);
      void fetchStarred(activeServer, { settings })
        .then((s) => {
          setStarred(s);
          void musicCatalog.upsertTracks(profileScope, s.songs);
          void resolveCoversBatch(s.albums.map((a) => a.coverArt));
        })
        .catch((err) => setErrorBanner(err instanceof Error ? err.message : 'Unable to load favorites from Navidrome.'))
        .finally(() => setLoading(false));
    } else if (section === 'downloads') {
      void refreshOffline();
    }
  }, [section, activeServer?.id, albumCategory, selectedGenre]);

  // Debounced live library search with AbortController cancellation
  useEffect(() => {
    const q = searchQuery.trim();
    if (!q || !activeServer) {
      searchAbortRef.current?.abort();
      searchAbortRef.current = null;
      setSearching(false);
      setSearchResults(null);
      return;
    }
    const timer = window.setTimeout(() => {
      searchAbortRef.current?.abort();
      const ctrl = new AbortController();
      searchAbortRef.current = ctrl;
      setSearching(true);
      void searchNavidromeLibrary(activeServer, q, { settings, signal: ctrl.signal })
        .then((res) => {
          if (!ctrl.signal.aborted) {
            setSearchResults(res);
            void musicCatalog.upsertTracks(profileScope, res.songs);
            void resolveCoversBatch(res.albums.map((a) => a.coverArt));
          }
        })
        .finally(() => {
          if (!ctrl.signal.aborted) setSearching(false);
        });
    }, 240);
    return () => {
      window.clearTimeout(timer);
      searchAbortRef.current?.abort();
    };
  }, [searchQuery, activeServer?.id]);

  // --- Single-Flight Guarded Async Actions (Section 3: Zero duplicate taps, Cancelable, Latest-Intent-Wins!) ---

  const handleSyncFullLibrary = useCallback(async () => {
    if (!activeServer) return;
    const res = await musicActionGuard.run(
      { lane: 'library_index', actionKey: `index:${activeServer.id}`, label: 'Indexing Navidrome library', timeoutMs: null },
      async ({ signal, setProgress }) => {
        const out = await musicCatalog.syncFullLibraryIndex(profileScope, activeServer, {
          settings,
          signal,
          onProgress: (p) => setProgress(p.phase),
        });
        return out;
      }
    );
    if (res.status === 'completed' && res.value) {
      const updated = musicCatalog.getCachedTracks(profileScope, activeServer.id).map((t) =>
        enrichTrackForLibrary(t, profileScope, offlineTrackIdSet)
      );
      void recordLibraryGrowthSnapshot(profileScope, activeServer.id, updated, offlineRecords);
      pushToast(`Indexed ${res.value.indexed.toLocaleString()} songs into local Planaday library cache!`);
    } else if (res.status === 'error' || res.status === 'timed_out') {
      pushToast(res.error || 'Library indexing failed.');
    }
  }, [activeServer, profileScope, settings, pushToast, offlineTrackIdSet, offlineRecords]);

  const handleStartRadio = useCallback(
    async (seed: RadioSeed) => {
      if (!activeServer) {
        pushToast('Connect a Navidrome server first to start Radio.');
        return;
      }
      const actionKey = `radio:${seed.kind}:${seed.artistId || seed.albumId || seed.trackId || seed.genre || seed.decade || 'mix'}`;
      const res = await musicActionGuard.run(
        { lane: 'playback_intent', actionKey, label: `Starting ${seed.label}`, timeoutMs: 20_000, policy: 'dedupe' },
        async ({ signal, isCurrent, setProgress }) => {
          let revision = musicPlayer.getQueueRevision();
          let started: Promise<void> | undefined;
          const starterIds = new Set<string>();
          const generated = await generateRadioTracks(activeServer, seed, {
            profileScope,
            prefs: musicCfg.radioPrefs ?? DEFAULT_RADIO_PREFS,
            settings,
            signal,
            onProgress: setProgress,
            onArtistStarter: tracks => {
              if (!isCurrent() || musicPlayer.getQueueRevision() !== revision) return;
              for (const track of tracks) starterIds.add(track.id);
              started = musicPlayer.playQueue(tracks, 0, true, { radioSeed: seed });
              revision = musicPlayer.getQueueRevision();
            },
          });
          if (!isCurrent() || musicPlayer.getQueueRevision() !== revision) return null;
          if (started) {
            await started;
            if (!isCurrent() || musicPlayer.getQueueRevision() !== revision) return null;
            musicPlayer.addToQueue(generated.tracks.filter(track => !starterIds.has(track.id)));
            return generated;
          }
          if (!generated.tracks.length) {
            throw new Error(`No matching tracks found for ${seed.label}.`);
          }
          setProgress(`Starting playback (${generated.tracks.length} tracks)…`);
          await musicPlayer.playQueue(generated.tracks, 0, true, { radioSeed: seed });
          return generated;
        }
      );
      if (res.status === 'completed' && res.value) {
        pushToast(`${seed.label}: ${res.value.tracks.length} tracks (${res.value.sourceDescription})`);
      } else if (res.status === 'error' || res.status === 'timed_out') {
        pushToast(res.error || `Unable to start ${seed.label}.`);
      }
    },
    [activeServer, profileScope, musicCfg.radioPrefs, settings, pushToast]
  );

  const handleShuffleTracks = useCallback(
    async (tracks: NavidromeTrack[], scopeKey: string, label: string, overrideMode?: MusicShuffleMode, cycle?: ShuffleCycleChoice) => {
      if (!tracks.length) {
        pushToast('No tracks available to shuffle.');
        return;
      }
      const mode = overrideMode ?? musicCfg.shuffleMode ?? 'no_repeat';
      // Prompt 2.1: Offline Downloads plays local files only, and duplicates are matched by server and track.
      const offlineOnly = scopeKey === 'offline';
      const excluded = musicCfg.excludeDuplicatesFromShuffle !== false
        ? await loadExcludedDuplicateKeys(profileScope).catch(() => undefined) : undefined;
      if (!cycle && mode === 'no_repeat') {
        const progress = await getShuffleCycleProgress(tracks, { profileScope, scopeKey, mode, excludedDuplicateIds: excluded });
        if (progress.partial) {
          setCycleChoice({ tracks, scopeKey, label, mode, progress });
          return;
        }
      }
      const res = await musicActionGuard.run(
        { lane: 'playback_intent', actionKey: `shuffle:${scopeKey}:${mode}`, label: `Shuffling ${label}`, timeoutMs: 15_000, policy: 'dedupe' },
        async ({ isCurrent }) => {
          const built = await buildShuffledTracks(tracks, {
            profileScope,
            scopeKey,
            mode,
            weights: musicCfg.shuffleWeights ?? DEFAULT_SHUFFLE_WEIGHTS,
            excludedDuplicateIds: excluded,
            cycle: cycle ?? 'continue',
          });
          if (!isCurrent() || !built.tracks.length) return null;
          await musicPlayer.playQueue(built.tracks, 0, true, {
            shuffleActive: true,
            shuffleScopeKey: scopeKey,
            queueSource: 'shuffle',
            unshuffledSource: tracks,
            offlineOnly,
            shuffleCycle: built.cycle,
          });
          return built;
        }
      );
      if (res.status === 'completed' && res.value) {
        const built = res.value;
        const modeMeta = SHUFFLE_MODE_CATALOG.find((m) => m.id === built.mode);
        const duplicates = built.excludedDuplicates ? ` · ${built.excludedDuplicates} duplicate${built.excludedDuplicates === 1 ? '' : 's'} left out` : '';
        const continuous = musicCfg.continuousShuffle ? ' · Continuous' : '';
        pushToast(built.continuedCycle
          ? `Continuing ${label}: ${built.tracks.length.toLocaleString()} of ${built.totalEligible.toLocaleString()} tracks left in cycle ${built.cycle}${continuous}`
          : `Shuffled ${label}: ${built.totalEligible.toLocaleString()} tracks · ${modeMeta?.label ?? mode}${duplicates}${continuous}`);
      } else if (res.status === 'error' || res.status === 'timed_out') {
        pushToast(res.error || 'Shuffle failed.');
      }
    },
    [musicCfg.shuffleMode, musicCfg.shuffleWeights, musicCfg.excludeDuplicatesFromShuffle, musicCfg.continuousShuffle, profileScope, pushToast]
  );

  const handleShuffleAllLibrary = useCallback(async () => {
    if (!activeServer) return;
    const res = await musicActionGuard.run(
      { lane: 'playback_intent', actionKey: `shuffle:all_library:${activeServer.id}`, label: 'Preparing entire library shuffle', timeoutMs: null },
      async ({ signal, isCurrent }) => {
        const indexing = await musicActionGuard.run(
          { lane: 'library_index', actionKey: `index:${activeServer.id}`, label: 'Indexing Navidrome library', timeoutMs: null },
          ({ signal: indexSignal, setProgress }) => musicCatalog.syncFullLibraryIndex(profileScope, activeServer, {
            settings, signal: indexSignal, useCompletedIndex: true, onProgress: info => setProgress(info.phase),
          }),
        );
        if (indexing.status === 'error') throw new Error(indexing.error);
        if (signal.aborted || !isCurrent() || !indexing.value) return null;
        return musicCatalog.loadCatalog(profileScope, activeServer.id);
      },
    );
    if (res.status === 'completed' && res.value) {
      if (!res.value.length) {
        pushToast('This music library has no tracks to shuffle.');
      } else {
        await handleShuffleTracks(res.value, 'all_library', 'Entire Library');
      }
    } else if (res.status === 'error') {
      pushToast(res.error || 'Could not prepare the library for shuffle.');
    }
  }, [activeServer, handleShuffleTracks, profileScope, settings, pushToast]);

  const collectTracksForArtists = async (artistIds: string[], signal?: AbortSignal): Promise<NavidromeTrack[]> => {
    if (!activeServer) return [];
    const out: NavidromeTrack[] = [];
    for (const aid of artistIds) {
      if (signal?.aborted) break;
      const detail = await fetchArtistDetail(activeServer, aid, { settings, signal }).catch(() => null);
      for (const al of detail?.albums ?? []) {
        if (signal?.aborted) break;
        const alDetail = await fetchAlbumDetail(activeServer, al.id, { settings, signal }).catch(() => null);
        if (alDetail?.songs?.length) out.push(...alDetail.songs);
      }
    }
    if (out.length) void musicCatalog.upsertTracks(profileScope, out);
    return out;
  };

  const collectTracksForAlbums = async (albumIds: string[], signal?: AbortSignal): Promise<NavidromeTrack[]> => {
    if (!activeServer) return [];
    const out: NavidromeTrack[] = [];
    for (const alId of albumIds) {
      if (signal?.aborted) break;
      const alDetail = await fetchAlbumDetail(activeServer, alId, { settings, signal }).catch(() => null);
      if (alDetail?.songs?.length) out.push(...alDetail.songs);
    }
    if (out.length) void musicCatalog.upsertTracks(profileScope, out);
    return out;
  };

  const handleOpenMusicNote = async (entityType: 'album' | 'artist', entityId: string, entityTitle: string, subtitle?: string) => {
    const existingNotes = records.filter((r) => r.type === 'note' && !r.deletedAt) as Array<LifeRecord<NotePayload>>;
    const note = await createOrGetMusicEntityNote({
      profileScope,
      serverId: activeServer?.id || 'local',
      entityType,
      entityId,
      entityTitle,
      subtitle,
      existingNotes,
    });
    setSelectedNoteId(note.id);
    setActiveView('notes');
    pushToast(`Opened canonical Planaday note for ${entityTitle}`);
  };

  const openAlbum = async (albumId: string) => {
    if (!activeServer) return;
    setLoading(true);
    try {
      const detail = await fetchAlbumDetail(activeServer, albumId, { settings });
      if (detail) {
        setSelectedAlbum(detail);
        setSelectedArtist(null);
        setSelectedPlaylist(null);
        if (detail.songs?.length) void musicCatalog.upsertTracks(profileScope, detail.songs);
        void resolveCoversBatch([detail.coverArt]);
      }
    } finally {
      setLoading(false);
    }
  };

  const openArtist = async (artistId: string, serverId?: string) => {
    const server = serverId ? profileServers.find((s) => s.id === serverId) : activeServer;
    if (!server) return;
    setLoading(true);
    try {
      const detail = await fetchArtistDetail(server, artistId, { settings });
      if (detail) {
        if (server.id !== activeServer?.id) patchMusic({ activeServerId: server.id });
        if (section === 'stats') setSection('artists');
        setSelectedArtist(detail);
        setSelectedAlbum(null);
        setSelectedPlaylist(null);
        void resolveCoversBatch((detail.albums ?? []).map((a) => a.coverArt));
      }
    } finally {
      setLoading(false);
    }
  };

  const openPlaylist = async (playlistId: string) => {
    if (!activeServer) return;
    setLoading(true);
    try {
      const detail = await fetchPlaylistDetail(activeServer, playlistId, { settings });
      if (detail) {
        setSelectedPlaylist(detail);
        setRenamePlaylistDraft(detail.name);
        setPlaylistSearch('');
        setSelectedAlbum(null);
        setSelectedArtist(null);
        if (detail.entries?.length) void musicCatalog.upsertTracks(profileScope, detail.entries);
      }
    } finally {
      setLoading(false);
    }
  };

  const handleRateTrack = useCallback(
    async (track: NavidromeTrack, halfStars: number) => {
      await musicRatings.setRating(profileScope, track, halfStars, {
        source: 'planaday',
        allowHalfStarMinimum: musicCfg.allowHalfStarMinimum,
        syncToNavidrome: musicCfg.syncRatingsToNavidrome,
        server: activeServer,
        settings,
      });
      if (snap.currentTrack?.id === track.id) {
        void musicPlayer.syncNativeCustomActions(track);
      }
    },
    [profileScope, musicCfg.allowHalfStarMinimum, musicCfg.syncRatingsToNavidrome, activeServer, settings, snap.currentTrack?.id]
  );

  const handleBulkRateTracks = useCallback(
    async (tracks: NavidromeTrack[], halfStars: number) => {
      const count = await musicRatings.bulkSetRating(profileScope, tracks, halfStars, {
        source: 'bulk',
        allowHalfStarMinimum: musicCfg.allowHalfStarMinimum,
        syncToNavidrome: musicCfg.syncRatingsToNavidrome,
        server: activeServer,
        settings,
      });
      pushToast(`Rated ${count} songs as ${formatHalfStars(halfStars)}!`);
    },
    [profileScope, musicCfg.allowHalfStarMinimum, musicCfg.syncRatingsToNavidrome, activeServer, settings, pushToast]
  );

  const handleSaveServer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (srvTesting) return;
    if (!srvLocalUrl.trim() && !srvRemoteUrl.trim()) {
      pushToast('Enter at least a Local LAN or Remote Navidrome URL.');
      return;
    }
    if (!srvUsername.trim() || !srvPassword.trim()) {
      pushToast('Enter your Navidrome username and password.');
      return;
    }
    const id = createId('navi');
    const newServer: NavidromeServerConfig = {
      id,
      name: srvName.trim() || 'Navidrome Server',
      localUrl: srvLocalUrl.trim().replace(/\/+$/, ''),
      remoteUrl: srvRemoteUrl.trim().replace(/\/+$/, ''),
      username: srvUsername.trim(),
      authMode: 'token',
      useServerProxy: srvUseProxy,
      profileId: srvProfileId,
      timeoutMs: 10000,
    };
    newServer.logicalLibraryId = ensureLogicalLibraryId(newServer);
    setSrvTesting(true);
    setSrvTestStatus('Testing connection & detecting OpenSubsonic extensions…');
    try {
      const test = await testNavidromeConnection(newServer, { settings, passwordOverride: srvPassword });
      if (!test.ok) {
        setSrvTestStatus(`Connection failed: ${test.error || 'Check URL and credentials'}`);
        return;
      }
      await saveNavidromePassword(id, srvPassword);
      newServer.lastServerVersion = test.capabilities?.serverVersion;
      newServer.openSubsonicExtensions = test.capabilities?.extensions;
      setSrvCapabilities(test.capabilities ?? null);
      setSrvPassword('');
      const nextServers = [...musicCfg.servers, newServer];
      patchMusic({ enabled: true, servers: nextServers, activeServerId: id });
      setSrvTestStatus(`Connected to ${test.capabilities?.type} ${test.capabilities?.serverVersion} via ${test.capabilities?.activeUrl}`);
      pushToast(`Connected Navidrome server "${newServer.name}"!`);
      setSection('discover');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to save Navidrome server credentials.';
      setSrvTestStatus(`Could not save server: ${msg}`);
      pushToast(msg);
    } finally {
      setSrvTesting(false);
    }
  };

  const handleDownloadTrack = async (track: NavidromeTrack, playlistId?: string) => {
    if (!activeServer) return;
    const res = await offlineMusicManager.downloadTrack(track, activeServer, {
      profileScope,
      quality: musicCfg.downloadQuality,
      wifiOnly: musicCfg.wifiOnlyDownloads,
      maxStorageMb: musicCfg.maxOfflineStorageMb,
      playlistId,
      settings,
    });
    pushToast(res.ok ? (res.alreadyDownloaded ? 'Already downloaded offline.' : `Downloaded "${track.title}"`) : res.error || 'Download failed');
    void refreshOffline();
  };

  const handleDownloadCollection = async (tracks: NavidromeTrack[], label: string, playlistId?: string) => {
    if (!activeServer || !tracks.length) return;
    pushToast(`Downloading ${tracks.length} tracks from ${label}…`);
    const res = await offlineMusicManager.downloadCollection(tracks, activeServer, {
      profileScope,
      quality: musicCfg.downloadQuality,
      wifiOnly: musicCfg.wifiOnlyDownloads,
      maxStorageMb: musicCfg.maxOfflineStorageMb,
      playlistId,
      settings,
    });
    pushToast(`${label}: ${res.downloaded} downloaded, ${res.skipped} already cached${res.failed ? `, ${res.failed} failed (${res.lastError || ''})` : ''}`);
    void refreshOffline();
  };

  const handleSaveFilterAsSmartPlaylist = (filter: MusicLibraryFilterCriteria, sortField: MusicSortField, sortDir: 'asc' | 'desc') => {
    const conditions: SmartRuleCondition[] = [];
    const add = (field: SmartRuleCondition['field'], operator: SmartRuleCondition['operator'], value?: string | number | boolean) =>
      conditions.push({ kind: 'condition', id: `c_${conditions.length}_${Date.now()}`, field, operator, value });

    if (filter.formats?.length) add('format', 'equals', filter.formats[0]);
    if (filter.losslessOnly) add('lossless', 'is_true');
    if (filter.genres?.length) add('genre', 'contains', filter.genres[0]);
    if (typeof filter.minRatingHalfStars === 'number' && filter.minRatingHalfStars > 0) add('rating', 'gte', filter.minRatingHalfStars / 2);
    if (typeof filter.maxRatingHalfStars === 'number' && filter.maxRatingHalfStars > 0) add('rating', 'lte', filter.maxRatingHalfStars / 2);
    if (filter.unratedOnly) add('rating', 'equals', 0);
    if (filter.starredOnly) add('starred', 'is_true');
    if (filter.offlineOnly) add('offline', 'is_true');
    if (typeof filter.minYear === 'number') add('year', 'gte', filter.minYear);
    if (typeof filter.maxYear === 'number') add('year', 'lte', filter.maxYear);
    if (typeof filter.minDurationSec === 'number') add('durationSec', 'gte', filter.minDurationSec);
    if (typeof filter.notPlayedInDays === 'number' && filter.notPlayedInDays > 0) add('daysSinceLastPlayed', 'gte', filter.notPlayedInDays);
    if (typeof filter.minAvgCompletionPct === 'number') add('avgCompletionPct', 'gte', filter.minAvgCompletionPct);
    if (typeof filter.maxSkipPct === 'number') add('skipPct', 'lte', filter.maxSkipPct);
    if (filter.neverPlayedOnly) add('playCount', 'equals', 0);

    const ruleGroup: SmartPlaylistRuleGroup = {
      kind: 'group',
      id: `g_${Date.now()}`,
      match: 'all',
      children: conditions.length ? conditions : [{ kind: 'condition', id: 'c0', field: 'rating', operator: 'gte', value: 8 }],
    };
    const now = new Date().toISOString();
    setEditingSmartPlaylist({
      id: `sp_${Date.now()}`,
      profileScope,
      name: 'Filtered Smart Playlist',
      emoji: '🎛️',
      description: 'Created from active library filters',
      ruleGroup,
      sortField,
      sortDir,
      maxTracks: 150,
      maxDurationMin: null,
      autoUpdate: true,
      createdAt: now,
      updatedAt: now,
    });
    setBuilderModalOpen(true);
  };

  const handleImportM3U = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !activeServer) return;
    const text = await file.text();
    const entries = parseM3UEntries(text);
    if (!entries.length) {
      pushToast('No tracks found in M3U file.');
      return;
    }
    const matched: NavidromeTrack[] = [];
    const byTitleArtist = new Map<string, NavidromeTrack>();
    for (const item of enrichedCatalog) {
      byTitleArtist.set(`${item.track.artist.toLowerCase()}::${item.track.title.toLowerCase()}`, item.track);
      byTitleArtist.set(item.track.title.toLowerCase(), item.track);
    }
    for (const ent of entries) {
      const hit =
        byTitleArtist.get(`${ent.artist.toLowerCase()}::${ent.title.toLowerCase()}`) ||
        byTitleArtist.get(ent.title.toLowerCase());
      if (hit) matched.push(hit);
    }
    if (!matched.length) {
      pushToast(`Parsed ${entries.length} M3U entries, but none matched your indexed catalog. Click "Index Full Library" in Songs first.`);
      return;
    }
    setPlaylistModalState({
      open: true,
      tracks: matched,
      defaultName: file.name.replace(/\.m3u8?$/i, ''),
    });
  };

  // --- Shared Renderers ---

  const renderAlbumGrid = (albums: NavidromeAlbum[], emptyMsg: string, selectable = false) => {
    if (!albums.length) return <p className="dp-muted">{emptyMsg}</p>;
    return (
      <div className={`dp-music-grid ${musicCfg.libraryViewStyle === 'compact' ? 'density-compact' : ''}`}>
        {albums.map((album, idx) => {
          const isSel = selectedAlbumIds.has(album.id);
          return (
            <div key={`${album.id}_${idx}`} className={`dp-music-album-card ${isSel ? 'is-selected' : ''} ${idx >= 8 ? 'dp-music-card-deferred' : ''}`}>
              {selectable && (
                <label style={{ position: 'absolute', top: 10, right: 10, zIndex: 2, background: 'var(--dp-paper)', borderRadius: 6, padding: '2px 4px', border: '1px solid var(--dp-border)' }}>
                  <input
                    type="checkbox"
                    aria-label={`Select album ${album.name}`}
                    checked={isSel}
                    onChange={() =>
                      setSelectedAlbumIds((prev) => {
                        const next = new Set(prev);
                        if (next.has(album.id)) next.delete(album.id);
                        else next.add(album.id);
                        return next;
                      })
                    }
                  />
                </label>
              )}
              <button
                type="button"
                style={{ all: 'unset', cursor: 'pointer', display: 'flex', flexDirection: 'column', gap: '0.4rem', width: '100%' }}
                onClick={() => void openAlbum(album.id)}
              >
                <MusicArtwork
                  profileScope={profileScope}
                  server={activeServer}
                  settings={settings}
                  album={album}
                  variant="card"
                  showSourceBadge
                  alt=""
                />
                <strong style={{ fontSize: '0.88rem', lineHeight: 1.25 }}>{album.name}</strong>
                <span className="dp-muted" style={{ fontSize: '0.78rem' }}>
                  {album.artist}
                  {album.year ? ` · ${album.year}` : ''}
                </span>
              </button>
            </div>
          );
        })}
      </div>
    );
  };

  const renderTrackList = (tracks: NavidromeTrack[], playlistId?: string) => {
    if (!tracks.length) return <p className="dp-muted">No tracks found.</p>;
    return (
      <div className="dp-stack" style={{ gap: '0.3rem' }}>
        {tracks.map((t, i) => {
          const isCurrent = snap.currentTrack?.id === t.id;
          const isOffline = offlineTrackIdSet.has(t.id);
          const halfStars = musicRatings.getCachedHalfStars(profileScope, t.serverId, t.id);
          return (
            <div key={`${t.id}_${i}`} className={`dp-music-track-row ${isCurrent ? 'is-playing' : ''} ${i >= 16 ? 'dp-music-track-row-deferred' : ''}`}>
              <button
                type="button"
                className="dp-music-icon-btn"
                aria-label={isCurrent && snap.playing ? `Pause ${t.title}` : `Play ${t.title}`}
                onClick={() => {
                  if (isCurrent) void musicPlayer.togglePlayPause();
                  else void musicPlayer.playQueue(tracks, i, true, { playlistId });
                }}
              >
                {isCurrent && snap.playing ? <Pause size={15} aria-hidden="true" /> : <Play size={15} aria-hidden="true" />}
              </button>
              <MusicArtwork
                profileScope={profileScope}
                server={activeServer}
                settings={settings}
                track={t}
                variant="thumb"
                size={36}
                iconKind="music"
              />
              <div style={{ flex: 1, minWidth: 150 }}>
                <div style={{ fontWeight: isCurrent ? 700 : 600, fontSize: '0.9rem' }}>
                  {t.track ? `${t.track}. ` : ''}
                  {t.title}
                </div>
                <div className="dp-muted" style={{ fontSize: '0.78rem' }}>
                  {t.artist} · {t.album}
                  {t.suffix ? ` · ${t.suffix.toUpperCase()}${t.bitRate ? ` ${t.bitRate}k` : ''}` : ''}
                </div>
              </div>
              <StarRatingControl
                mode="compact"
                halfStars={halfStars}
                allowHalfStarMinimum={musicCfg.allowHalfStarMinimum}
                showSlider={false}
                showQuickButtons={false}
                onChange={(h) => void handleRateTrack(t, h)}
              />
              <span className="dp-muted" style={{ fontSize: '0.78rem', fontVariantNumeric: 'tabular-nums' }}>{fmtDur(t.durationSec)}</span>
              {isOffline && (
                <span className="dp-badge" title="Verified offline file">
                  <CheckCircle2 size={12} aria-hidden="true" /> Offline
                </span>
              )}
              <button type="button" className="dp-btn dp-btn-sm" title="Edit Cover" aria-label={`Edit cover for ${t.title}`} onClick={() => setArtworkEditorTarget({ initialScope: 'track', track: t, albumTracks: tracks.filter((x) => (t.albumId && x.albumId === t.albumId) || x.album === t.album) })}>
                <ImagePlus size={13} aria-hidden="true" />
              </button>
              <button type="button" className="dp-btn dp-btn-sm" title="Track Radio" aria-label={`Track Radio for ${t.title}`} onClick={() => void handleStartRadio({ kind: 'track', label: `${t.title} Radio`, trackId: t.id, trackTitle: t.title, artistName: t.artist, genre: t.genre })}>
                <Radio size={13} aria-hidden="true" />
              </button>
              <button type="button" className="dp-btn dp-btn-sm" title="Add to Playlist" aria-label={`Add ${t.title} to playlist`} onClick={() => openPlaylistPanel(t)}>
                <ListPlus size={13} aria-hidden="true" />
              </button>
              <button type="button" className="dp-btn dp-btn-sm" title="Play Next" onClick={() => { musicPlayer.playNext(t); pushToast(`Queued "${t.title}" next`); }}>
                Next
              </button>
              {activeServer && (
                <>
                  <button
                    type="button"
                    className="dp-btn dp-btn-sm"
                    aria-label={t.starred ? 'Remove favorite' : 'Favorite track'}
                    onClick={() => void musicRatings.setFavorite(profileScope, t, !t.starred, { server: activeServer, settings }).then((r) => pushToast(
                      (t.starred ? 'Removed favorite' : 'Favorited!') + (r.providerSynced ? '' : ' Navidrome will be updated when it is reachable.')))}
                  >
                    <Heart size={13} fill={t.starred ? 'currentColor' : 'none'} aria-hidden="true" />
                  </button>
                  <button type="button" className="dp-btn dp-btn-sm" aria-label="Download offline" onClick={() => void handleDownloadTrack(t, playlistId)}>
                    <Download size={13} aria-hidden="true" />
                  </button>
                </>
              )}
            </div>
          );
        })}
      </div>
    );
  };

  const pendingPlayback = activeFlights.playback_intent;
  const pendingIndex = activeFlights.library_index;
  const radioPrefs = { ...DEFAULT_RADIO_PREFS, ...(musicCfg.radioPrefs ?? {}) };
  const shuffleWeights = { ...DEFAULT_SHUFFLE_WEIGHTS, ...(musicCfg.shuffleWeights ?? {}) };
  const currentShuffleMode = musicCfg.shuffleMode ?? 'no_repeat';

  return (
    <div className="dp-music-shell">
      <div className="dp-music-hero">
        <div>
          <h1 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: '0.5rem', textWrap: 'balance' }}>
            <Music2 size={24} aria-hidden="true" /> Planaday Music
          </h1>
          <div className="dp-muted" style={{ fontSize: '0.84rem', marginTop: '0.2rem' }}>
            {activeServer
              ? `${activeServer.name} (${activeServer.username}) · ${getStreamQualityParams(musicCfg.streamQuality).label} · ${enrichedCatalog.length.toLocaleString()} indexed`
              : 'Connect your self-hosted Navidrome server or play offline downloads'}
          </div>
        </div>

        <div className="dp-row" style={{ flexWrap: 'wrap', gap: '0.4rem' }}>
          {activeServer && (
            <button type="button" className="dp-btn dp-btn-sm" onClick={() => void handleShuffleAllLibrary()} disabled={Boolean(pendingPlayback)}>
              <Shuffle size={14} aria-hidden="true" /> Shuffle All
            </button>
          )}
          {offlineRecords.length > 0 && (
            <>
              <button
                type="button"
                className="dp-btn dp-btn-sm"
                onClick={() => void handleShuffleTracks(offlineRecords.map((r) => r.track), 'offline', 'Offline Downloads')}
              >
                <WifiOff size={14} aria-hidden="true" /> Shuffle Offline ({offlineRecords.length})
              </button>
              <ContinuousShuffleToggle enabled={Boolean(musicCfg.continuousShuffle)} onChange={(enabled) => patchMusic({ continuousShuffle: enabled })} />
            </>
          )}
          <button
            type="button"
            className="dp-btn dp-btn-sm"
            onClick={() => patchMusic({ layoutMode: musicCfg.layoutMode === 'simple' ? 'advanced' : 'simple' })}
          >
            Layout: {musicCfg.layoutMode === 'simple' ? 'Simple' : 'Advanced'}
          </button>
          {snap.currentTrack && (
            <button type="button" className="dp-btn dp-btn-sm dp-btn-primary" onClick={() => musicPlayer.setNowPlayingOpen(true)}>
              Now Playing
            </button>
          )}
        </div>
      </div>

      {/* Immediate Pending Action Banner with Cancel button (Section 3) */}
      {(pendingPlayback || pendingIndex) && (
        <div className="dp-music-pending-bar" role="status" aria-live="polite">
          <div className="dp-row" style={{ gap: '0.5rem', alignItems: 'center' }}>
            <Loader2 size={16} className="dp-music-spin" aria-hidden="true" />
            <strong>{(pendingPlayback || pendingIndex)!.progressText || (pendingPlayback || pendingIndex)!.label}</strong>
          </div>
          <button
            type="button"
            className="dp-btn dp-btn-sm"
            onClick={() => musicActionGuard.cancel((pendingPlayback || pendingIndex)!.lane)}
          >
            <X size={13} aria-hidden="true" /> Cancel
          </button>
        </div>
      )}

      {!entitled && (
        <div className="dp-banner" role="status">
          <span>
            Navidrome Music Player is an optional <strong>Planaday Pro</strong> module (self-hosted &amp; founder licenses include full access; users connect their own Navidrome server). Existing offline metadata stays readable.
          </span>
        </div>
      )}

      {snap.offlineOnly && (snap.error || snap.playbackNotice) && (
        <div className="dp-banner" role="status">{snap.error || snap.playbackNotice}</div>
      )}
      {errorBanner && (
        <div className="dp-banner danger" role="alert">
          <span>{errorBanner}</span>
          <button type="button" className="dp-btn dp-btn-sm" onClick={() => setSection('downloads')}>
            Open Offline Library
          </button>
        </div>
      )}

      {/* Search + Section Tabs */}
      <div className="dp-card dp-stack" style={{ gap: '0.65rem' }}>
        <div className="dp-row" style={{ gap: '0.5rem', flexWrap: 'wrap' }}>
          <div style={{ position: 'relative', flex: '1 1 240px' }}>
            <Search size={15} style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', opacity: 0.6 }} aria-hidden="true" />
            <input
              type="search"
              className="dp-input"
              style={{ paddingLeft: '2rem', width: '100%' }}
              placeholder="Search songs, albums, artists on Navidrome…"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>
          {profileServers.length > 1 && (
            <select
              className="dp-input"
              aria-label="Active Navidrome server"
              value={activeServer?.id || ''}
              onChange={(e) => {
                musicActionGuard.cancel('library_load');
                patchMusic({ activeServerId: e.target.value });
              }}
            >
              {profileServers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.username})
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="dp-music-tablist" role="tablist" aria-label="Music library sections">
          {(
            [
              ['discover', 'Discover', <Compass key="d" size={14} aria-hidden="true" />],
              ['library', `Songs (${enrichedCatalog.length})`, <Library key="lb" size={14} aria-hidden="true" />],
              ['albums', 'Albums', <Disc3 key="al" size={14} aria-hidden="true" />],
              ['artists', 'Artists', <User key="ar" size={14} aria-hidden="true" />],
              ['playlists', 'Playlists & Smart', <ListMusic key="pl" size={14} aria-hidden="true" />],
              ['radio', 'Radio & Shuffle', <Radio key="rd" size={14} aria-hidden="true" />],
              ['explore', 'Explore & Mixes', <Sparkles key="ex" size={14} aria-hidden="true" />],
              ['rating_queue', 'Rating Queue', <Star key="rq" size={14} aria-hidden="true" />],
              ['diagnostics', 'Health & Dupes', <AlertTriangle key="dg" size={14} aria-hidden="true" />],
              ...(musicCfg.layoutMode === 'advanced' ? [['genres', 'Genres & Folders', <Folder key="g" size={14} aria-hidden="true" />] as const] : []),
              ['favorites', 'Favorites', <Heart key="f" size={14} aria-hidden="true" />],
              ['stats', 'Stats & Wrapped', <BarChart3 key="st" size={14} aria-hidden="true" />],
              ['downloads', `Offline (${offlineRecords.length})`, <Download key="dl" size={14} aria-hidden="true" />],
              ['servers', 'Servers & Audio', <Server key="sv" size={14} aria-hidden="true" />],
            ] as Array<[MusicSection, string, React.ReactNode]>
          ).map(([id, label, icon]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={section === id}
              className="dp-music-tab"
              onClick={(e) => {
                setSection(id);
                setSelectedAlbum(null);
                setSelectedArtist(null);
                setSelectedPlaylist(null);
                e.currentTarget.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
              }}
            >
              {icon} {label}
            </button>
          ))}
        </div>

        {/* Pinned Saved Library Views in Music Navigation */}
        {(musicCfg.librarySavedViews ?? []).some((v) => v.pinnedToNav) && (
          <div className="dp-row" style={{ gap: '0.3rem', flexWrap: 'wrap', alignItems: 'center' }}>
            <span className="dp-muted" style={{ fontSize: '0.75rem' }}>Saved Views:</span>
            {(musicCfg.librarySavedViews ?? [])
              .filter((v) => v.pinnedToNav)
              .map((v) => (
                <button
                  key={v.id}
                  type="button"
                  className="dp-btn dp-btn-sm"
                  onClick={() => {
                    setSection('library');
                    setSelectedAlbum(null);
                    setSelectedArtist(null);
                    setSelectedPlaylist(null);
                    setExternalSavedViewId(v.id);
                  }}
                >
                  {v.emoji || '📌'} {v.name}
                </button>
              ))}
          </div>
        )}
      </div>

      {/* Live Search Results */}
      {searchQuery.trim() && (
        <div className="dp-card dp-stack">
          <div className="dp-row-between" style={{ flexWrap: 'wrap', gap: '0.4rem' }}>
            <strong>Search Results for "{searchQuery.trim()}"</strong>
            <div className="dp-row" style={{ gap: '0.35rem' }}>
              {searching && <span className="dp-muted">Searching…</span>}
              {searchResults && searchResults.songs.length > 0 && (
                <>
                  <button type="button" className="dp-btn dp-btn-sm" onClick={() => void handleShuffleTracks(searchResults.songs, `search_${searchQuery.trim()}`, 'Search Results')}>
                    <Shuffle size={13} aria-hidden="true" /> Shuffle Results
                  </button>
                  <button type="button" className="dp-btn dp-btn-sm" onClick={() => setPlaylistModalState({ open: true, tracks: searchResults.songs, defaultName: `Search · ${searchQuery.trim()}` })}>
                    <ListPlus size={13} aria-hidden="true" /> Playlist from Results
                  </button>
                </>
              )}
            </div>
          </div>
          {searchResults && (
            <>
              {searchResults.artists.length > 0 && (
                <div className="dp-row" style={{ flexWrap: 'wrap', gap: '0.4rem' }}>
                  {searchResults.artists.slice(0, 8).map((ar) => (
                    <button key={ar.id} type="button" className="dp-btn dp-btn-sm" onClick={() => void openArtist(ar.id)}>
                      <Mic2 size={13} aria-hidden="true" /> {ar.name}
                    </button>
                  ))}
                </div>
              )}
              {searchResults.albums.length > 0 && renderAlbumGrid(searchResults.albums.slice(0, 12), '')}
              {searchResults.songs.length > 0 && renderTrackList(searchResults.songs)}
              {!searchResults.songs.length && !searchResults.albums.length && !searchResults.artists.length && !searching && (
                <p className="dp-muted">No matching songs, albums, or artists found.</p>
              )}
            </>
          )}
        </div>
      )}

      {/* Detail Drill-Down Views (Album / Artist / Playlist) */}
      {selectedAlbum && (
        <div className="dp-card dp-stack">
          <div className="dp-row-between" style={{ flexWrap: 'wrap', gap: '0.75rem' }}>
            <div className="dp-row" style={{ gap: '0.85rem' }}>
              <MusicArtwork
                profileScope={profileScope}
                server={activeServer}
                settings={settings}
                album={selectedAlbum}
                variant="card"
                size={96}
                showSourceBadge
                alt={`${selectedAlbum.name} cover`}
              />
              <div>
                <h2 style={{ margin: 0 }}>{selectedAlbum.name}</h2>
                <div className="dp-muted">
                  {selectedAlbum.artist} · {selectedAlbum.songCount} tracks · {fmtDur(selectedAlbum.durationSec)}
                  {selectedAlbum.year ? ` · ${selectedAlbum.year}` : ''}
                </div>
                <div className="dp-row" style={{ gap: '0.4rem', marginTop: '0.5rem', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="dp-btn dp-btn-sm dp-btn-primary"
                    onClick={() => selectedAlbum.songs && void musicPlayer.playQueue(selectedAlbum.songs, 0, true)}
                  >
                    <Play size={14} aria-hidden="true" /> Play Album
                  </button>
                  <button
                    type="button"
                    className="dp-btn dp-btn-sm"
                    onClick={() =>
                      setArtworkEditorTarget({
                        initialScope: 'album',
                        album: selectedAlbum,
                        albumTracks: selectedAlbum.songs ?? [],
                      })
                    }
                  >
                    <ImagePlus size={14} aria-hidden="true" /> Change Cover
                  </button>
                  <button
                    type="button"
                    className="dp-btn dp-btn-sm"
                    onClick={() => selectedAlbum.songs && void handleShuffleTracks(selectedAlbum.songs, `album_${selectedAlbum.id}`, selectedAlbum.name)}
                  >
                    <Shuffle size={14} aria-hidden="true" /> Shuffle
                  </button>
                  <button
                    type="button"
                    className="dp-btn dp-btn-sm"
                    disabled={pendingPlayback?.actionKey === `radio:album:${selectedAlbum.id}`}
                    onClick={() =>
                      void handleStartRadio({
                        kind: 'album',
                        label: `${selectedAlbum.name} Radio`,
                        albumId: selectedAlbum.id,
                        albumName: selectedAlbum.name,
                        artistName: selectedAlbum.artist,
                        genre: selectedAlbum.genre,
                      })
                    }
                  >
                    <Radio size={14} aria-hidden="true" /> Album Radio
                  </button>
                  <button
                    type="button"
                    className="dp-btn dp-btn-sm"
                    onClick={() => selectedAlbum.songs && setPlaylistModalState({ open: true, tracks: selectedAlbum.songs, defaultName: selectedAlbum.name })}
                  >
                    <ListPlus size={14} aria-hidden="true" /> Add Album to Playlist
                  </button>
                  <button
                    type="button"
                    className="dp-btn dp-btn-sm"
                    onClick={() => selectedAlbum.songs && void handleDownloadCollection(selectedAlbum.songs, selectedAlbum.name)}
                  >
                    <Download size={14} aria-hidden="true" /> Download Album
                  </button>
                  <button
                    type="button"
                    className="dp-btn dp-btn-sm"
                    onClick={() => void handleOpenMusicNote('album', selectedAlbum.id, selectedAlbum.name, selectedAlbum.artist)}
                  >
                    <FileText size={14} aria-hidden="true" /> Album Note
                  </button>
                </div>
              </div>
            </div>
            <button type="button" className="dp-btn dp-btn-sm" onClick={() => setSelectedAlbum(null)}>
              Back
            </button>
          </div>
          {renderTrackList(selectedAlbum.songs ?? [])}
        </div>
      )}

      {selectedArtist && (
        <div className="dp-card dp-stack">
          <div className="dp-row-between" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
            <div>
              <h2 style={{ margin: 0 }}>{selectedArtist.name}</h2>
              {selectedArtist.biography && <p className="dp-muted" style={{ fontSize: '0.84rem', maxWidth: 680 }}>{selectedArtist.biography.slice(0, 320)}</p>}
            </div>
            <div className="dp-row" style={{ gap: '0.4rem', flexWrap: 'wrap' }}>
              {activeServer && (
                <>
                  <button
                    type="button"
                    className="dp-btn dp-btn-sm dp-btn-primary"
                    disabled={pendingPlayback?.actionKey === `radio:artist:${selectedArtist.id}`}
                    onClick={() =>
                      void handleStartRadio({
                        kind: 'artist',
                        label: `${selectedArtist.name} Radio`,
                        artistId: selectedArtist.id,
                        artistName: selectedArtist.name,
                      })
                    }
                  >
                    {pendingPlayback?.actionKey === `radio:artist:${selectedArtist.id}` ? (
                      <><Loader2 size={14} className="dp-music-spin" aria-hidden="true" /> Starting Radio…</>
                    ) : (
                      <><Sparkles size={14} aria-hidden="true" /> Artist Radio</>
                    )}
                  </button>
                  <button
                    type="button"
                    className="dp-btn dp-btn-sm"
                    onClick={async () => {
                      // Prompt 2.1: collected songs go through the shared shuffle, with its cycle choice and counts.
                      const artist = selectedArtist;
                      const res = await musicActionGuard.run(
                        { lane: 'playback_intent', actionKey: `shuffle_artist:${artist.id}`, label: `Loading ${artist.name} songs` },
                        async ({ signal, isCurrent }) => {
                          const tracks = await collectTracksForArtists([artist.id], signal);
                          return isCurrent() ? tracks : null;
                        }
                      );
                      if (res.status === 'completed' && res.value?.length) await handleShuffleTracks(res.value, `artist_${artist.id}`, artist.name);
                    }}
                  >
                    <Shuffle size={14} aria-hidden="true" /> Shuffle All Artist Songs
                  </button>
                  <button
                    type="button"
                    className="dp-btn dp-btn-sm"
                    onClick={async () => {
                      const tracks = await collectTracksForArtists([selectedArtist.id]);
                      if (tracks.length) setPlaylistModalState({ open: true, tracks, defaultName: `All of ${selectedArtist.name}` });
                    }}
                  >
                    <ListPlus size={14} aria-hidden="true" /> Add All to Playlist
                  </button>
                  <button
                    type="button"
                    className="dp-btn dp-btn-sm"
                    onClick={() => void handleOpenMusicNote('artist', selectedArtist.id, selectedArtist.name)}
                  >
                    <FileText size={14} aria-hidden="true" /> Artist Note
                  </button>
                </>
              )}
              <button type="button" className="dp-btn dp-btn-sm" onClick={() => setSelectedArtist(null)}>
                Back
              </button>
            </div>
          </div>
          {renderAlbumGrid(selectedArtist.albums ?? [], 'No albums for this artist.')}
        </div>
      )}

      {selectedPlaylist && (
        <div className="dp-card dp-stack">
          <div className="dp-row-between" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
            <div>
              <h2 style={{ margin: 0 }}>{selectedPlaylist.name}</h2>
              <div className="dp-muted">{selectedPlaylist.songCount} tracks · {fmtDur(selectedPlaylist.durationSec)}</div>
            </div>
            <div className="dp-row" style={{ gap: '0.35rem', flexWrap: 'wrap' }}>
              <button
                type="button"
                className="dp-btn dp-btn-sm dp-btn-primary"
                onClick={() =>
                  selectedPlaylist.entries &&
                  void musicPlayer.playQueue(selectedPlaylist.entries, 0, true, {
                    playlistId: selectedPlaylist.id,
                    playlistName: selectedPlaylist.name,
                    queueSource: 'manual_playlist',
                  })
                }
              >
                <Play size={14} aria-hidden="true" /> Play
              </button>
              <button
                type="button"
                className="dp-btn dp-btn-sm"
                onClick={() => selectedPlaylist.entries && void handleShuffleTracks(selectedPlaylist.entries, `pl_${selectedPlaylist.id}`, selectedPlaylist.name)}
              >
                <Shuffle size={14} aria-hidden="true" /> Shuffle
              </button>
              <button
                type="button"
                className="dp-btn dp-btn-sm"
                onClick={() => selectedPlaylist.entries && void handleDownloadCollection(selectedPlaylist.entries, selectedPlaylist.name, selectedPlaylist.id)}
              >
                <Download size={14} aria-hidden="true" /> Download
              </button>
              <button
                type="button"
                className="dp-btn dp-btn-sm"
                onClick={() => {
                  if (!selectedPlaylist.entries?.length) return;
                  const m3u = exportTracksToM3U(selectedPlaylist.name, selectedPlaylist.entries);
                  const blob = new Blob([m3u], { type: 'audio/x-mpegurl' });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = `${selectedPlaylist.name.replace(/[^a-zA-Z0-9_-]/g, '_')}.m3u`;
                  a.click();
                  setTimeout(() => URL.revokeObjectURL(url), 1000);
                }}
              >
                <FileDown size={14} aria-hidden="true" /> Export M3U
              </button>
              {activeServer && (
                <>
                  <button
                    type="button"
                    className="dp-btn dp-btn-sm"
                    onClick={async () => {
                      const entries = selectedPlaylist.entries ?? [];
                      const seen = new Set<string>();
                      const dupIndexes: number[] = [];
                      entries.forEach((tr, idx) => {
                        if (seen.has(tr.id)) dupIndexes.push(idx);
                        else seen.add(tr.id);
                      });
                      if (!dupIndexes.length) {
                        pushToast('No duplicate tracks in this playlist.');
                        return;
                      }
                      const res = await updateNavidromePlaylist(activeServer, selectedPlaylist.id, { songIndexToRemove: dupIndexes }, { settings });
                      if (res.ok) {
                        pushToast(`Removed ${dupIndexes.length} duplicate track(s).`);
                        void openPlaylist(selectedPlaylist.id);
                      }
                    }}
                  >
                    Remove Duplicates
                  </button>
                  <button
                    type="button"
                    className="dp-btn dp-btn-sm"
                    onClick={async () => {
                      const entries = selectedPlaylist.entries ?? [];
                      const ids = entries.map((x) => x.id);
                      const created = await createNavidromePlaylist(activeServer, `${selectedPlaylist.name} (Copy)`, ids.slice(0, 50), { settings });
                      if (created.ok && created.playlistId) {
                        for (let i = 50; i < ids.length; i += 50) {
                          await updateNavidromePlaylist(activeServer, created.playlistId, { songIdToAdd: ids.slice(i, i + 50) }, { settings });
                        }
                        setPlaylists(await fetchPlaylists(activeServer, { settings }));
                        pushToast(`Duplicated "${selectedPlaylist.name}"!`);
                      }
                    }}
                  >
                    <Copy size={13} aria-hidden="true" /> Duplicate
                  </button>
                </>
              )}
              <button
                type="button"
                className="dp-btn dp-btn-sm"
                onClick={() => {
                  patchMusic({ pomodoroPlaylistId: selectedPlaylist.id });
                  pushToast(`Set "${selectedPlaylist.name}" as Pomodoro Focus Playlist!`);
                }}
              >
                Set as Pomodoro
              </button>
              <button type="button" className="dp-btn dp-btn-sm" onClick={() => setSelectedPlaylist(null)}>
                Back
              </button>
            </div>
          </div>

          {/* Search within playlist, Rename, and Merge */}
          <div className="dp-row" style={{ gap: '0.45rem', flexWrap: 'wrap' }}>
            <input
              type="search"
              className="dp-input"
              placeholder="Search inside this playlist…"
              value={playlistSearch}
              onChange={(e) => setPlaylistSearch(e.target.value)}
            />
            {activeServer && (
              <>
                <input className="dp-input" value={renamePlaylistDraft} onChange={(e) => setRenamePlaylistDraft(e.target.value)} aria-label="Rename playlist" />
                <button
                  type="button"
                  className="dp-btn dp-btn-sm"
                  onClick={async () => {
                    if (!renamePlaylistDraft.trim()) return;
                    const res = await updateNavidromePlaylist(activeServer, selectedPlaylist.id, { name: renamePlaylistDraft.trim() }, { settings });
                    if (res.ok) {
                      setSelectedPlaylist({ ...selectedPlaylist, name: renamePlaylistDraft.trim() });
                      setPlaylists(await fetchPlaylists(activeServer, { settings }));
                      pushToast('Renamed playlist.');
                    }
                  }}
                >
                  Rename
                </button>
                {playlists.length > 1 && (
                  <>
                    <select className="dp-input" value={mergeSourceId} onChange={(e) => setMergeSourceId(e.target.value)} aria-label="Merge another playlist">
                      <option value="">Merge playlist into this…</option>
                      {playlists.filter((p) => p.id !== selectedPlaylist.id).map((p) => (
                        <option key={p.id} value={p.id}>{p.name} ({p.songCount})</option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className="dp-btn dp-btn-sm"
                      disabled={!mergeSourceId}
                      onClick={async () => {
                        const src = await fetchPlaylistDetail(activeServer, mergeSourceId, { settings });
                        const existing = new Set((selectedPlaylist.entries ?? []).map((x) => x.id));
                        const toAdd = (src?.entries ?? []).map((x) => x.id).filter((id) => !existing.has(id));
                        if (!toAdd.length) {
                          pushToast('No new tracks to merge.');
                          return;
                        }
                        for (let i = 0; i < toAdd.length; i += 50) {
                          await updateNavidromePlaylist(activeServer, selectedPlaylist.id, { songIdToAdd: toAdd.slice(i, i + 50) }, { settings });
                        }
                        pushToast(`Merged ${toAdd.length} tracks into "${selectedPlaylist.name}"!`);
                        setMergeSourceId('');
                        void openPlaylist(selectedPlaylist.id);
                      }}
                    >
                      Merge
                    </button>
                  </>
                )}
              </>
            )}
          </div>

          {renderTrackList(
            (selectedPlaylist.entries ?? []).filter((t) => {
              const q = playlistSearch.trim().toLowerCase();
              return !q || `${t.title} ${t.artist} ${t.album}`.toLowerCase().includes(q);
            }),
            selectedPlaylist.id
          )}
        </div>
      )}

      {/* Main Section Panels */}
      {!selectedAlbum && !selectedArtist && !selectedPlaylist && section === 'discover' && (
        <div className="dp-stack" style={{ gap: '1rem' }}>
          {!activeServer ? (
            <div className="dp-card dp-stack">
              <strong>Connect your Navidrome Server</strong>
              <p className="dp-muted">
                Mount your TrueNAS library read-only with <code>docker-compose.navidrome.yml</code>, then add your server in the <strong>Servers &amp; Audio</strong> tab.
              </p>
              <button type="button" className="dp-btn dp-btn-primary" onClick={() => setSection('servers')}>
                Configure Navidrome Server
              </button>
            </div>
          ) : (
            <>
              <div className="dp-card dp-stack">
                <div className="dp-row-between">
                  <strong>Recently Played</strong>
                  <button type="button" className="dp-btn dp-btn-sm" onClick={() => void loadDiscover(true)} disabled={loading}>
                    <RefreshCw size={13} aria-hidden="true" /> Refresh
                  </button>
                </div>
                {renderAlbumGrid(recentAlbums, loading ? 'Loading albums…' : 'No recently played albums yet.')}
              </div>
              <div className="dp-card dp-stack">
                <strong>Recently Added</strong>
                {renderAlbumGrid(newestAlbums, 'No recently added albums.')}
              </div>
              <div className="dp-card dp-stack">
                <strong>Most Played</strong>
                {renderAlbumGrid(frequentAlbums, 'Start listening to populate your most-played albums.')}
              </div>
              <div className="dp-card dp-stack">
                <strong>Random Album Discovery</strong>
                {renderAlbumGrid(randomAlbums, 'No albums found in library.')}
              </div>
            </>
          )}
        </div>
      )}

      {!selectedAlbum && !selectedArtist && !selectedPlaylist && section === 'library' && (
        <MusicLibraryView
          profileScope={profileScope}
          activeServer={activeServer}
          musicCfg={musicCfg}
          enrichedTracks={enrichedCatalog}
          allGenres={genres.map((g) => g.name)}
          allCustomTags={allCustomTags}
          externalSavedViewId={externalSavedViewId}
          indexingText={pendingIndex?.progressText || pendingIndex?.label}
          onPatchMusic={patchMusic}
          onSyncFullLibrary={() => void handleSyncFullLibrary()}
          onShuffleTracks={(tracks, scopeKey, label) => void handleShuffleTracks(tracks, scopeKey, label)}
          onOpenPlaylistModal={(tracks, defaultName) => setPlaylistModalState({ open: true, tracks, defaultName: defaultName || 'New Playlist' })}
          onSaveFilterAsSmartPlaylist={handleSaveFilterAsSmartPlaylist}
          onStartTrackRadio={(t) => void handleStartRadio({ kind: 'track', label: `${t.title} Radio`, trackId: t.id, trackTitle: t.title, artistName: t.artist, genre: t.genre })}
          onDownloadTracks={(tracks, label) => void handleDownloadCollection(tracks, label)}
          onToggleStar={(t) => activeServer && void musicRatings.setFavorite(profileScope, t, !t.starred, { server: activeServer, settings }).then((r) => pushToast(
            (t.starred ? 'Removed favorite' : 'Favorited!') + (r.providerSynced ? '' : ' Navidrome will be updated when it is reachable.')))}
          onRateTrack={(t, h) => void handleRateTrack(t, h)}
          onBulkRateTracks={(tracks, h) => void handleBulkRateTracks(tracks, h)}
          onOpenAlbum={(alId) => void openAlbum(alId)}
          onOpenArtist={(arId) => void openArtist(arId)}
        />
      )}

      {!selectedAlbum && section === 'albums' && (
        <div className="dp-card dp-stack">
          <div className="dp-row-between" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
            <div className="dp-row" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
              <select
                className="dp-input"
                aria-label="Album sort/filter"
                value={albumCategory}
                onChange={(e) => setAlbumCategory(e.target.value as AlbumListCategory)}
              >
                <option value="alphabeticalByName">A–Z by Album</option>
                <option value="alphabeticalByArtist">A–Z by Artist</option>
                <option value="newest">Recently Added</option>
                <option value="recent">Recently Played</option>
                <option value="frequent">Most Played</option>
                <option value="highest">Highest Rated</option>
                <option value="starred">Favorited Albums</option>
                <option value="random">Random Discovery</option>
                <option value="byYear">Filter by Release Years</option>
                <option value="byGenre">Filter by Genre</option>
              </select>
              {albumCategory === 'byYear' && (
                <div className="dp-row" style={{ gap: '0.35rem', alignItems: 'flex-end' }}>
                  <div style={{ width: 96 }}>
                    <IntegerInput label="Release year from" hideLabel min={1900} max={2100} value={yearFrom} onCommit={(v) => { if (v !== null) setYearFrom(v); }} />
                  </div>
                  <span style={{ paddingBottom: 10 }}>to</span>
                  <div style={{ width: 96 }}>
                    <IntegerInput label="Release year to" hideLabel min={1900} max={2100} value={yearTo} onCommit={(v) => { if (v !== null) setYearTo(v); }} />
                  </div>
                  <button type="button" className="dp-btn dp-btn-sm" onClick={() => void loadAlbumsPage(true)}>
                    Apply
                  </button>
                </div>
              )}
            </div>

            {selectedAlbumIds.size > 0 && (
              <div className="dp-row" style={{ gap: '0.35rem', flexWrap: 'wrap' }}>
                <span className="dp-badge">{selectedAlbumIds.size} albums selected</span>
                <button
                  type="button"
                  className="dp-btn dp-btn-sm dp-btn-primary"
                  onClick={async () => {
                    const count = selectedAlbumIds.size;
                    const res = await musicActionGuard.run(
                      { lane: 'playback_intent', actionKey: `shuffle_albums:${count}`, label: 'Loading selected albums' },
                      async ({ signal, isCurrent }) => {
                        const tracks = await collectTracksForAlbums(Array.from(selectedAlbumIds), signal);
                        return isCurrent() ? tracks : null;
                      }
                    );
                    if (res.status === 'completed' && res.value?.length) await handleShuffleTracks(res.value, 'selected_albums', `${count} selected albums`);
                  }}
                >
                  <Shuffle size={13} aria-hidden="true" /> Shuffle Selected Albums
                </button>
                <button
                  type="button"
                  className="dp-btn dp-btn-sm"
                  onClick={async () => {
                    const tracks = await collectTracksForAlbums(Array.from(selectedAlbumIds));
                    if (tracks.length) setPlaylistModalState({ open: true, tracks, defaultName: `${selectedAlbumIds.size} Albums Mix` });
                  }}
                >
                  <ListPlus size={13} aria-hidden="true" /> Add to Playlist
                </button>
                <button type="button" className="dp-btn dp-btn-sm" onClick={() => setSelectedAlbumIds(new Set())}>Clear</button>
              </div>
            )}
          </div>
          {renderAlbumGrid(albumsList, loading ? 'Loading albums…' : 'No albums loaded.', true)}
          {albumsList.length >= 40 && (
            <button type="button" className="dp-btn" onClick={() => void loadAlbumsPage(false)} disabled={loading}>
              Load More Albums
            </button>
          )}
        </div>
      )}

      {!selectedArtist && section === 'artists' && (
        <div className="dp-card dp-stack">
          <div className="dp-row-between" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
            <strong>Artists &amp; Album Artists ({artistsList.length})</strong>
            {selectedArtistIds.size > 0 && (
              <div className="dp-row" style={{ gap: '0.35rem', flexWrap: 'wrap' }}>
                <span className="dp-badge">{selectedArtistIds.size} artists selected</span>
                <button
                  type="button"
                  className="dp-btn dp-btn-sm dp-btn-primary"
                  onClick={async () => {
                    const count = selectedArtistIds.size;
                    const res = await musicActionGuard.run(
                      { lane: 'playback_intent', actionKey: `shuffle_artists:${count}`, label: 'Loading selected artists' },
                      async ({ signal, isCurrent }) => {
                        const tracks = await collectTracksForArtists(Array.from(selectedArtistIds), signal);
                        return isCurrent() ? tracks : null;
                      }
                    );
                    if (res.status === 'completed' && res.value?.length) await handleShuffleTracks(res.value, 'selected_artists', `${count} selected artists`);
                  }}
                >
                  <Shuffle size={13} aria-hidden="true" /> Shuffle Selected Artists
                </button>
                <button
                  type="button"
                  className="dp-btn dp-btn-sm"
                  onClick={async () => {
                    const tracks = await collectTracksForArtists(Array.from(selectedArtistIds));
                    if (tracks.length) setPlaylistModalState({ open: true, tracks, defaultName: `${selectedArtistIds.size} Artists Mix` });
                  }}
                >
                  <ListPlus size={13} aria-hidden="true" /> Add to Playlist
                </button>
                <button type="button" className="dp-btn dp-btn-sm" onClick={() => setSelectedArtistIds(new Set())}>Clear</button>
              </div>
            )}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(215px, 1fr))', gap: '0.5rem' }}>
            {artistsList.map((ar, idx) => {
              const isSel = selectedArtistIds.has(ar.id);
              return (
                <div key={ar.id} className={`dp-row ${idx >= 24 ? 'dp-music-track-row-deferred' : ''}`} style={{ gap: 4 }}>
                  <input
                    type="checkbox"
                    aria-label={`Select artist ${ar.name}`}
                    checked={isSel}
                    onChange={() =>
                      setSelectedArtistIds((prev) => {
                        const next = new Set(prev);
                        if (next.has(ar.id)) next.delete(ar.id);
                        else next.add(ar.id);
                        return next;
                      })
                    }
                  />
                  <button
                    type="button"
                    className="dp-btn"
                    style={{ flex: 1, justifyContent: 'space-between', minWidth: 0 }}
                    onClick={() => void openArtist(ar.id)}
                  >
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{ar.name}</span>
                    <span className="dp-muted" style={{ fontSize: '0.76rem' }}>{ar.albumCount ?? 0}</span>
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {!selectedPlaylist && section === 'playlists' && (
        <div className="dp-stack" style={{ gap: '1rem' }}>
          <div className="dp-card dp-stack">
            <strong>Planaday Playlists</strong>
            {managedMusicPlaylists(records).map(playlist => {
              const tracks = managedPlaylistTracks(records, playlist.id, profileServers);
              return <div key={playlist.id} className="dp-row-between">
                <span>{playlist.title} · {tracks.length.toLocaleString()} songs</span>
                <button type="button" className="dp-btn dp-btn-sm" disabled={!tracks.length}
                  onClick={() => void musicPlayer.playQueue(tracks)}>Play playlist</button>
              </div>;
            })}
          </div>
          {/* Manual Navidrome Playlists + M3U Import */}
          <div className="dp-card dp-stack">
            <div className="dp-row-between" style={{ flexWrap: 'wrap', gap: '0.45rem' }}>
              <strong>Your Navidrome Playlists ({playlists.length})</strong>
              {activeServer && (
                <div className="dp-row" style={{ gap: '0.35rem', flexWrap: 'wrap' }}>
                  <input
                    className="dp-input"
                    placeholder="New playlist name…"
                    value={newPlaylistName}
                    onChange={(e) => setNewPlaylistName(e.target.value)}
                  />
                  <button
                    type="button"
                    className="dp-btn dp-btn-sm dp-btn-primary"
                    onClick={async () => {
                      if (!newPlaylistName.trim()) return;
                      const res = await createNavidromePlaylist(activeServer, newPlaylistName.trim(), [], { settings });
                      if (res.ok) {
                        setNewPlaylistName('');
                        setPlaylists(await fetchPlaylists(activeServer, { settings }));
                        pushToast('Created Navidrome playlist!');
                      } else {
                        pushToast(res.error || 'Could not create playlist.');
                      }
                    }}
                  >
                    <Plus size={14} aria-hidden="true" /> Create
                  </button>
                  <button type="button" className="dp-btn dp-btn-sm" onClick={() => m3uFileRef.current?.click()}>
                    <FileUp size={14} aria-hidden="true" /> Import M3U
                  </button>
                  <input ref={m3uFileRef} type="file" accept=".m3u,.m3u8,text/plain" style={{ display: 'none' }} onChange={(e) => void handleImportM3U(e)} />
                </div>
              )}
            </div>
            {playlists.length === 0 ? (
              <p className="dp-muted">No playlists on this Navidrome account yet.</p>
            ) : (
              <div className="dp-stack" style={{ gap: '0.4rem' }}>
                {playlists.map((pl) => (
                  <div key={pl.id} className="dp-music-track-row">
                    <button
                      type="button"
                      className="dp-btn dp-btn-sm"
                      style={{ flex: 1, justifyContent: 'flex-start' }}
                      onClick={() => void openPlaylist(pl.id)}
                    >
                      <ListMusic size={14} aria-hidden="true" /> <strong>{pl.name}</strong>
                      <span className="dp-muted" style={{ marginLeft: '0.5rem' }}>
                        {pl.songCount} songs · {fmtDur(pl.durationSec)}
                      </span>
                    </button>
                    {activeServer && (
                      <button
                        type="button"
                        className="dp-btn dp-btn-sm"
                        aria-label={`Delete playlist ${pl.name}`}
                        onClick={async () => {
                          const ok = await deleteNavidromePlaylist(activeServer, pl.id, { settings });
                          if (ok.ok) {
                            setPlaylists((prev) => prev.filter((x) => x.id !== pl.id));
                            pushToast(`Deleted playlist "${pl.name}"`);
                          }
                        }}
                      >
                        <Trash2 size={13} aria-hidden="true" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Automatic Half-Star Rating-Based Smart Playlists (Section 8) */}
          <div className="dp-card dp-stack">
            <div className="dp-row-between" style={{ flexWrap: 'wrap', gap: '0.45rem' }}>
              <div>
                <strong>Automatic Rating Playlists (1.0★ – 10.0★ Half-Step + Ranges)</strong>
                <div className="dp-muted" style={{ fontSize: '0.78rem' }}>
                  Maintained automatically whenever you rate any song — zero manual updates needed!
                </div>
              </div>
              {activeServer && enrichedCatalog.length === 0 && (
                <button type="button" className="dp-btn dp-btn-sm" onClick={() => void handleSyncFullLibrary()}>
                  <RefreshCw size={13} aria-hidden="true" /> Index Library
                </button>
              )}
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(175px, 1fr))', gap: '0.45rem' }}>
              {autoRatingPlaylists.map((def) => {
                const matched = evaluateAutomaticRatingPlaylist(def, enrichedCatalog);
                return (
                  <button
                    key={def.id}
                    type="button"
                    className="dp-card"
                    style={{ textAlign: 'left', cursor: 'pointer', padding: '0.55rem 0.65rem' }}
                    onClick={() =>
                      setSmartTracks({
                        id: def.id,
                        title: `${def.emoji} ${def.name}`,
                        basis: 'Automatic Live Planaday Rating Playlist',
                        tracks: matched.map((x) => x.track),
                      })
                    }
                  >
                    <div className="dp-row-between">
                      <strong style={{ fontSize: '0.84rem' }}>{def.emoji} {def.name}</strong>
                      <span className="dp-badge">{matched.length}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Advanced Custom Smart Playlist Builder + 9 Curated Templates (Section 9) */}
          <div className="dp-card dp-stack">
            <div className="dp-row-between" style={{ flexWrap: 'wrap', gap: '0.45rem' }}>
              <div>
                <strong>Advanced Rule-Based Smart Playlists ({customSmartPlaylists.length} Custom + {builtInSmartTemplates.length} Templates)</strong>
                <div className="dp-muted" style={{ fontSize: '0.78rem' }}>
                  Combine nested AND/OR rules across 25 fields (ratings, plays, skip %, completion %, format, year, offline, dates).
                </div>
              </div>
              <div className="dp-row" style={{ gap: '0.35rem', flexWrap: 'wrap' }}>
                <select
                  className="dp-input"
                  aria-label="Smart playlist refresh mode"
                  value={musicCfg.smartPlaylistRefreshMode || 'reactive'}
                  onChange={(e) => patchMusic({ smartPlaylistRefreshMode: e.target.value as MusicConfig['smartPlaylistRefreshMode'] })}
                >
                  <option value="reactive">Auto-Refresh: Instant</option>
                  <option value="on_open">Auto-Refresh: On Open</option>
                  <option value="manual">Auto-Refresh: Manual</option>
                </select>
                {musicCfg.smartPlaylistRefreshMode === 'manual' && (
                  <button type="button" className="dp-btn dp-btn-sm" onClick={() => setManualSmartRefreshTick((t) => t + 1)}>
                    <RefreshCw size={13} /> Refresh Now
                  </button>
                )}
                <button
                  type="button"
                  className="dp-btn dp-btn-primary dp-btn-sm"
                  onClick={() => {
                    setEditingSmartPlaylist(null);
                    setBuilderModalOpen(true);
                  }}
                >
                  <Plus size={14} aria-hidden="true" /> Build Smart Playlist
                </button>
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))', gap: '0.5rem' }}>
              {[...customSmartPlaylists, ...builtInSmartTemplates].map((sp) => {
                const isCustom = customSmartPlaylists.some((c) => c.id === sp.id);
                const matched = runCustomSmartPlaylist(
                  sp,
                  enrichedCatalog,
                  Date.now(),
                  musicCfg.excludeDuplicatesFromSmartPlaylists ? excludedDuplicateIds : undefined,
                  artistAttribution,
                );
                return (
                  <div key={sp.id} className="dp-card dp-stack" style={{ padding: '0.65rem', gap: '0.35rem' }}>
                    <div className="dp-row-between">
                      <strong>{sp.emoji || '✨'} {sp.name}</strong>
                      <span className="dp-badge">{matched.length}</span>
                    </div>
                    {sp.description && <div className="dp-muted" style={{ fontSize: '0.76rem' }}>{sp.description}</div>}
                    <div className="dp-row" style={{ gap: '0.3rem', flexWrap: 'wrap', marginTop: 'auto' }}>
                      <button
                        type="button"
                        className="dp-btn dp-btn-sm dp-btn-primary"
                        onClick={() =>
                          setSmartTracks({
                            id: sp.id,
                            title: `${sp.emoji || '✨'} ${sp.name}`,
                            basis: isCustom ? 'Custom Nested Rule Smart Playlist' : 'Built-in Rule Template',
                            tracks: matched.map((x) => x.track),
                            existingNavidromeId: sp.materializedNavidromeId,
                          })
                        }
                      >
                        Open
                      </button>
                      <button
                        type="button"
                        className="dp-btn dp-btn-sm"
                        onClick={() => {
                          setEditingSmartPlaylist(isCustom ? sp : { ...sp, id: `sp_${Date.now()}`, name: `${sp.name} (Custom)` });
                          setBuilderModalOpen(true);
                        }}
                      >
                        {isCustom ? 'Edit' : 'Customize'}
                      </button>
                      {isCustom && (
                        <>
                          <button
                            type="button"
                            className="dp-btn dp-btn-sm"
                            aria-label={`Duplicate ${sp.name}`}
                            onClick={async () => {
                              const copy: CustomSmartPlaylistRecord = {
                                ...sp,
                                id: `sp_${Date.now()}`,
                                name: `${sp.name} (Copy)`,
                                materializedNavidromeId: null,
                                createdAt: new Date().toISOString(),
                                updatedAt: new Date().toISOString(),
                              };
                              await saveCustomSmartPlaylist(copy);
                              setCustomSmartPlaylists(await listCustomSmartPlaylists(profileScope));
                              pushToast(`Duplicated "${sp.name}"`);
                            }}
                          >
                            <Copy size={12} aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            className="dp-btn dp-btn-sm"
                            aria-label={`Delete ${sp.name}`}
                            onClick={async () => {
                              await deleteCustomSmartPlaylist(sp.id);
                              setCustomSmartPlaylists(await listCustomSmartPlaylists(profileScope));
                            }}
                          >
                            <Trash2 size={12} aria-hidden="true" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {smartTracks && (
              <div className="dp-stack" style={{ marginTop: '0.75rem', borderTop: '1px solid var(--dp-border)', paddingTop: '0.75rem' }}>
                <div className="dp-row-between" style={{ flexWrap: 'wrap', gap: '0.45rem' }}>
                  <div>
                    <strong>{smartTracks.title}</strong> <span className="dp-badge">{smartTracks.basis}</span>
                  </div>
                  <div className="dp-row" style={{ gap: '0.35rem', flexWrap: 'wrap' }}>
                    {smartTracks.tracks.length > 0 && (
                      <>
                        <button
                          type="button"
                          className="dp-btn dp-btn-sm dp-btn-primary"
                          onClick={() =>
                            void musicPlayer.playQueue(smartTracks.tracks, 0, true, {
                              playlistId: smartTracks.id,
                              playlistName: smartTracks.title,
                              queueSource: 'smart_playlist',
                            })
                          }
                        >
                          <Play size={13} aria-hidden="true" /> Play All ({smartTracks.tracks.length})
                        </button>
                        <button type="button" className="dp-btn dp-btn-sm" onClick={() => void handleShuffleTracks(smartTracks.tracks, smartTracks.id, smartTracks.title)}>
                          <Shuffle size={13} aria-hidden="true" /> Shuffle
                        </button>
                        <button type="button" className="dp-btn dp-btn-sm" onClick={() => void handleDownloadCollection(smartTracks.tracks, smartTracks.title, smartTracks.id)}>
                          <Download size={13} aria-hidden="true" /> Download Smart Playlist
                        </button>
                        {activeServer && (
                          <button
                            type="button"
                            className="dp-btn dp-btn-sm"
                            onClick={async () => {
                              const res = await materializeSmartPlaylistToNavidrome(activeServer, smartTracks.title, smartTracks.tracks, {
                                existingNavidromeId: smartTracks.existingNavidromeId,
                                settings,
                              });
                              if (res.ok && res.playlistId) {
                                const custom = customSmartPlaylists.find((c) => c.id === smartTracks.id);
                                if (custom) {
                                  await saveCustomSmartPlaylist({ ...custom, materializedNavidromeId: res.playlistId, materializedServerId: activeServer.id });
                                  setCustomSmartPlaylists(await listCustomSmartPlaylists(profileScope));
                                }
                                setPlaylists(await fetchPlaylists(activeServer, { settings }));
                                pushToast(`Materialized "${smartTracks.title}" (${res.trackCount} songs) to Navidrome!`);
                              } else {
                                pushToast(res.error || 'Could not materialize playlist to Navidrome.');
                              }
                            }}
                          >
                            Sync to Navidrome Playlist
                          </button>
                        )}
                      </>
                    )}
                    <button type="button" className="dp-btn dp-btn-sm" onClick={() => setSmartTracks(null)}>Close</button>
                  </div>
                </div>
                {renderTrackList(smartTracks.tracks)}
              </div>
            )}
          </div>

          {/* Comprehensive 20-Metric Playlist Statistics & Side-by-Side Comparison */}
          <Suspense fallback={<div className="dp-card dp-muted">Loading playlist statistics…</div>}>
            <PlaylistStatsPanel
              statsList={playlistStatsList}
              onSelectPlaylist={(id) => {
                if (playlists.some((p) => p.id === id)) void openPlaylist(id);
              }}
            />
          </Suspense>
        </div>
      )}

      {/* Dedicated Radio & Shuffle Control Center (Sections 10 & 11) */}
      {!selectedAlbum && !selectedArtist && !selectedPlaylist && section === 'radio' && (
        <div className="dp-stack" style={{ gap: '1rem' }}>
          <div className="dp-card dp-stack" style={{ gap: '0.65rem' }}>
            <strong>Radio &amp; Discovery Stations</strong>
            <p className="dp-muted" style={{ fontSize: '0.8rem', margin: 0 }}>
              Uses Navidrome recommendations APIs when available, with transparent metadata &amp; listening-history fallback (never misrepresented as waveform similarity).
            </p>
            <div className="dp-row" style={{ gap: '0.45rem', flexWrap: 'wrap' }}>
              <button type="button" className="dp-btn dp-btn-primary dp-btn-sm" onClick={() => void handleStartRadio({ kind: 'discovery', label: 'Discovery Radio' })}>
                <Sparkles size={14} aria-hidden="true" /> Discovery Radio
              </button>
              <button type="button" className="dp-btn dp-btn-sm" onClick={() => void handleStartRadio({ kind: 'favorites', label: 'Favorite Music Radio' })}>
                <Heart size={14} aria-hidden="true" /> Favorite Music Radio
              </button>
              <button type="button" className="dp-btn dp-btn-sm" onClick={() => void handleStartRadio({ kind: 'highly_rated', label: 'Highly Rated (8★+) Radio' })}>
                🏆 Highly Rated Radio
              </button>
              <button type="button" className="dp-btn dp-btn-sm" onClick={() => void handleStartRadio({ kind: 'forgotten_favorites', label: 'Forgotten Favorites Radio' })}>
                🕰️ Forgotten Favorites Radio
              </button>
              <div className="dp-row" style={{ gap: 4 }}>
                <select className="dp-input" value={decadePick} onChange={(e) => setDecadePick(Number(e.target.value))} aria-label="Decade">
                  {[1960, 1970, 1980, 1990, 2000, 2010, 2020].map((d) => <option key={d} value={d}>{d}s</option>)}
                </select>
                <button type="button" className="dp-btn dp-btn-sm" onClick={() => void handleStartRadio({ kind: 'decade', label: `${decadePick}s Radio`, decade: decadePick })}>
                  <Radio size={14} aria-hidden="true" /> Decade Radio
                </button>
              </div>
              {snap.currentTrack && (
                <button
                  type="button"
                  className="dp-btn dp-btn-sm"
                  onClick={() =>
                    void handleStartRadio({
                      kind: 'track',
                      label: `${snap.currentTrack!.title} Radio`,
                      trackId: snap.currentTrack!.id,
                      trackTitle: snap.currentTrack!.title,
                      artistName: snap.currentTrack!.artist,
                      genre: snap.currentTrack!.genre,
                    })
                  }
                >
                  🎵 Current Track Radio
                </button>
              )}
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: '0.6rem' }}>
              <label className="dp-stack" style={{ gap: 2, fontSize: '0.8rem' }}>
                <span>Radio Size ({radioPrefs.size} songs)</span>
                <input type="range" min={15} max={150} step={5} value={radioPrefs.size} onChange={(e) => patchMusic({ radioPrefs: { ...radioPrefs, size: Number(e.target.value) } })} />
              </label>
              <label className="dp-stack" style={{ gap: 2, fontSize: '0.8rem' }}>
                <span>Artist Diversity ({Math.round(radioPrefs.artistDiversity * 100)}%)</span>
                <input type="range" min={0} max={100} value={Math.round(radioPrefs.artistDiversity * 100)} onChange={(e) => patchMusic({ radioPrefs: { ...radioPrefs, artistDiversity: Number(e.target.value) / 100 } })} />
              </label>
              <label className="dp-stack" style={{ gap: 2, fontSize: '0.8rem' }}>
                <span>Discovery Weight ({Math.round(radioPrefs.discoveryWeight * 100)}%)</span>
                <input type="range" min={0} max={100} value={Math.round(radioPrefs.discoveryWeight * 100)} onChange={(e) => patchMusic({ radioPrefs: { ...radioPrefs, discoveryWeight: Number(e.target.value) / 100 } })} />
              </label>
              <IntegerInput
                label="Exclude Recently Played (days)"
                min={0}
                max={180}
                value={radioPrefs.excludeRecentlyPlayedDays}
                onCommit={(v) => {
                  if (v !== null) patchMusic({ radioPrefs: { ...radioPrefs, excludeRecentlyPlayedDays: v } });
                }}
              />
              <label className="dp-stack" style={{ gap: 2, fontSize: '0.8rem' }}>
                <span>Minimum Rating</span>
                <select className="dp-input" value={radioPrefs.minRatingHalfStars} onChange={(e) => patchMusic({ radioPrefs: { ...radioPrefs, minRatingHalfStars: Number(e.target.value) } })}>
                  <option value={0}>Any Rating</option>
                  {[12, 14, 16, 17, 18, 19, 20].map((h) => <option key={h} value={h}>{formatHalfStars(h)}+</option>)}
                </select>
              </label>
            </div>
            <div className="dp-row" style={{ gap: '0.85rem', flexWrap: 'wrap', fontSize: '0.82rem' }}>
              <label className="dp-row" style={{ gap: 5 }}><input type="checkbox" checked={radioPrefs.includeUnrated} onChange={(e) => patchMusic({ radioPrefs: { ...radioPrefs, includeUnrated: e.target.checked } })} /> Include unrated songs</label>
              <label className="dp-row" style={{ gap: 5 }}><input type="checkbox" checked={radioPrefs.continuousExtension} onChange={(e) => patchMusic({ radioPrefs: { ...radioPrefs, continuousExtension: e.target.checked } })} /> Continuous infinite queue extension</label>
            </div>
          </div>

          {/* 12 Configurable Shuffle Modes (Random vs Weighted Intelligent) */}
          <div className="dp-card dp-stack" style={{ gap: '0.65rem' }}>
            <div className="dp-row-between" style={{ flexWrap: 'wrap', gap: '0.45rem' }}>
              <div>
                <strong>Shuffle Modes (True Random vs Weighted Intelligent)</strong>
                <div className="dp-muted" style={{ fontSize: '0.78rem' }}>
                  Shuffled queues persist across restarts and never re-roll when pausing or navigating.
                </div>
              </div>
              <button type="button" className="dp-btn dp-btn-primary dp-btn-sm" onClick={() => void handleShuffleAllLibrary()}>
                <Shuffle size={14} aria-hidden="true" /> Launch Active Shuffle Mode
              </button>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(230px, 1fr))', gap: '0.5rem' }}>
              {SHUFFLE_MODE_CATALOG.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  className={`dp-card ${currentShuffleMode === m.id ? 'is-selected' : ''}`}
                  style={{
                    textAlign: 'left',
                    cursor: 'pointer',
                    padding: '0.6rem',
                    borderColor: currentShuffleMode === m.id ? 'var(--dp-accent)' : undefined,
                  }}
                  onClick={() => patchMusic({ shuffleMode: m.id })}
                >
                  <div className="dp-row-between">
                    <strong style={{ fontSize: '0.85rem' }}>{m.label}</strong>
                    <span className="dp-badge">{m.category === 'random' ? 'Random' : 'Weighted'}</span>
                  </div>
                  <div className="dp-muted" style={{ fontSize: '0.75rem', marginTop: 4 }}>{m.description}</div>
                </button>
              ))}
            </div>

            {currentShuffleMode === 'balanced_discovery' && (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))', gap: '0.5rem' }}>
                <label className="dp-stack" style={{ gap: 2, fontSize: '0.78rem' }}>
                  <span>High-Rating Weight ({Math.round(shuffleWeights.ratingWeight * 100)}%)</span>
                  <input type="range" min={0} max={100} value={Math.round(shuffleWeights.ratingWeight * 100)} onChange={(e) => patchMusic({ shuffleWeights: { ...shuffleWeights, ratingWeight: Number(e.target.value) / 100 } })} />
                </label>
                <label className="dp-stack" style={{ gap: 2, fontSize: '0.78rem' }}>
                  <span>Less-Played Weight ({Math.round(shuffleWeights.lessPlayedWeight * 100)}%)</span>
                  <input type="range" min={0} max={100} value={Math.round(shuffleWeights.lessPlayedWeight * 100)} onChange={(e) => patchMusic({ shuffleWeights: { ...shuffleWeights, lessPlayedWeight: Number(e.target.value) / 100 } })} />
                </label>
                <label className="dp-stack" style={{ gap: 2, fontSize: '0.78rem' }}>
                  <span>Forgotten Weight ({Math.round(shuffleWeights.forgottenWeight * 100)}%)</span>
                  <input type="range" min={0} max={100} value={Math.round(shuffleWeights.forgottenWeight * 100)} onChange={(e) => patchMusic({ shuffleWeights: { ...shuffleWeights, forgottenWeight: Number(e.target.value) / 100 } })} />
                </label>
                <label className="dp-stack" style={{ gap: 2, fontSize: '0.78rem' }}>
                  <span>Skip Penalty ({Math.round(shuffleWeights.skipPenaltyWeight * 100)}%)</span>
                  <input type="range" min={0} max={100} value={Math.round(shuffleWeights.skipPenaltyWeight * 100)} onChange={(e) => patchMusic({ shuffleWeights: { ...shuffleWeights, skipPenaltyWeight: Number(e.target.value) / 100 } })} />
                </label>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Explore, Forgotten Favorites, Never-Played, Completion & Daily/Weekly Mixes */}
      {!selectedAlbum && !selectedArtist && !selectedPlaylist && section === 'explore' && (
        <Suspense fallback={<div className="dp-card dp-muted">Loading Discovery &amp; Mixes…</div>}>
          <MusicDiscoveryView
            artistAttribution={artistAttribution}
            musicCfg={musicCfg}
            enrichedTracks={enrichedCatalog}
            excludedDuplicateIds={excludedDuplicateIds}
            onPatchMusic={patchMusic}
            onPlayTracks={(tracks, label, queueSource) => {
              void musicPlayer.playQueue(tracks, 0, true, { queueSource: queueSource || 'direct' });
              if (label) pushToast(`Playing ${label} (${tracks.length} tracks)`);
            }}
            onShuffleTracks={(tracks, scopeKey, label) => void handleShuffleTracks(tracks, scopeKey, label)}
            onStartForgottenRadio={() => void handleStartRadio({ kind: 'forgotten_favorites', label: 'Forgotten Favorites Radio' })}
            onOpenPlaylistModal={(tracks, defaultName) => setPlaylistModalState({ open: true, tracks, defaultName: defaultName || 'New Playlist' })}
            onOpenAlbum={(alId) => void openAlbum(alId)}
            onOpenArtist={(arId, serverId) => void openArtist(arId, serverId)}
            onOpenRatingQueue={() => setSection('rating_queue')}
          />
        </Suspense>
      )}

      {/* Dedicated Rating Queue */}
      {!selectedAlbum && !selectedArtist && !selectedPlaylist && section === 'rating_queue' && (
        <Suspense fallback={<div className="dp-card dp-muted">Loading Rating Queue…</div>}>
          <MusicRatingQueueView
            artistAttribution={artistAttribution}
            profileScope={profileScope}
            musicCfg={musicCfg}
            enrichedTracks={enrichedCatalog}
            allGenres={genres.map((g) => g.name)}
            onPatchMusic={patchMusic}
            onRateTrack={async (track, halfStars) => {
              await handleRateTrack(track, halfStars);
            }}
            onPlayQueueTracks={(tracks, idx = 0) =>
              void musicPlayer.playQueue(tracks, idx, true, { queueSource: 'rating_queue' })
            }
            onToast={(m) => pushToast(m)}
          />
        </Suspense>
      )}

      {/* Library Health Diagnostics & Duplicate Song Detector */}
      {!selectedAlbum && !selectedArtist && !selectedPlaylist && section === 'diagnostics' && (
        <Suspense fallback={<div className="dp-card dp-muted">Scanning library diagnostics…</div>}>
          <MusicDiagnosticsView
            profileScope={profileScope}
            activeServer={activeServer}
            profileServers={profileServers}
            settings={settings}
            musicCfg={musicCfg}
            enrichedTracks={enrichedCatalog}
            offlineRecords={offlineRecords}
            downloadJobs={downloadJobs}
            excludedDuplicateIds={excludedDuplicateIds}
            onExcludedDuplicatesChanged={() => void loadExcludedDuplicateIds(profileScope).then(setExcludedDuplicateIds)}
            onPatchMusic={patchMusic}
            onPlayTrack={(t) => void musicPlayer.playQueue([t], 0, true)}
            onRefreshOffline={() => void refreshOffline()}
            onToast={(m) => pushToast(m)}
          />
        </Suspense>
      )}

      {section === 'genres' && (
        <div className="dp-stack" style={{ gap: '1rem' }}>
          <div className="dp-card dp-stack">
            <strong>Genres ({genres.length}) — Click to Browse, Shuffle, or Start Genre Radio</strong>
            <div className="dp-row" style={{ flexWrap: 'wrap', gap: '0.45rem' }}>
              {genres.map((g) => (
                <div key={g.name} className="dp-row" style={{ gap: 2 }}>
                  <button
                    type="button"
                    className="dp-btn dp-btn-sm"
                    onClick={() => {
                      setSelectedGenre(g.name);
                      setAlbumCategory('byGenre');
                      setSection('albums');
                    }}
                  >
                    {g.name} ({g.songCount})
                  </button>
                  <button
                    type="button"
                    className="dp-btn dp-btn-sm"
                    title={`${g.name} Radio`}
                    aria-label={`Start ${g.name} Radio`}
                    onClick={() => void handleStartRadio({ kind: 'genre', label: `${g.name} Radio`, genre: g.name })}
                  >
                    <Radio size={12} aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>
          </div>
          <div className="dp-card dp-stack">
            <strong>Music Folders ({folders.length})</strong>
            {folders.length === 0 ? (
              <p className="dp-muted">No separate music folders reported by Navidrome.</p>
            ) : (
              <div className="dp-row" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
                {folders.map((f) => (
                  <span key={f.id} className="dp-badge">
                    <Folder size={13} aria-hidden="true" /> {f.name}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {section === 'favorites' && (
        <div className="dp-card dp-stack">
          <div className="dp-row-between" style={{ flexWrap: 'wrap', gap: '0.45rem' }}>
            <strong>Starred Favorites ({starred.songs.length} songs · {starred.albums.length} albums)</strong>
            {starred.songs.length > 0 && (
              <div className="dp-row" style={{ gap: '0.35rem', flexWrap: 'wrap' }}>
                <button type="button" className="dp-btn dp-btn-sm dp-btn-primary" onClick={() => void musicPlayer.playQueue(starred.songs, 0, true)}>
                  <Play size={13} aria-hidden="true" /> Play Favorites
                </button>
                <button type="button" className="dp-btn dp-btn-sm" onClick={() => void handleShuffleTracks(starred.songs, 'favorites', 'Favorites')}>
                  <Shuffle size={13} aria-hidden="true" /> Shuffle Favorites
                </button>
                <button type="button" className="dp-btn dp-btn-sm" onClick={() => void handleDownloadCollection(starred.songs, 'Favorites')}>
                  <Download size={13} aria-hidden="true" /> Download All Favorites
                </button>
              </div>
            )}
          </div>
          {starred.albums.length > 0 && renderAlbumGrid(starred.albums, '')}
          {renderTrackList(starred.songs)}
        </div>
      )}

      {section === 'stats' && (
        <Suspense fallback={<div className="dp-card dp-muted">Loading Listening Analytics &amp; Wrapped…</div>}>
          <MusicStatsView
            profileScope={profileScope}
            musicCfg={musicCfg}
            servers={profileServers}
            enrichedTracks={enrichedCatalog}
            offlineRecords={offlineRecords}
            onPatchMusic={patchMusic}
            onPlayTrackById={(serverId, trackId) => {
              const match = enrichedCatalog.find((t) => t.track.serverId === serverId && t.track.id === trackId);
              if (match) void musicPlayer.playQueue([match.track], 0, true);
              else pushToast('Index your library in Songs to play directly from historical stats.');
            }}
            onPlayTracks={(tracks, label) => {
              void musicPlayer.playQueue(tracks, 0, true);
              if (label) pushToast(`Replaying ${label}`);
            }}
            onOpenPlaylistModal={(tracks, defaultName) =>
              setPlaylistModalState({ open: true, tracks, defaultName: defaultName || 'Listening History Playlist' })
            }
            onOpenAlbum={(alId) => void openAlbum(alId)}
            onOpenArtist={(arId, serverId) => void openArtist(arId, serverId)}
            onToast={(m) => pushToast(m)}
          />
        </Suspense>
      )}

      {section === 'downloads' && (
        <div className="dp-card dp-stack">
          <div className="dp-row-between" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
            <div>
              <strong>Offline Music Downloads</strong>
              {/* Prompt 2.1 (MUSIC-21-16): measured counts, kept apart. */}
              <div className="dp-download-counts" role="group" aria-label="Download counts">
                <span><strong>{downloadSummary.verified.toLocaleString()}</strong> verified</span>
                <span><strong>{downloadSummary.playable.toLocaleString()}</strong> playable</span>
                {downloadSummary.failedPlayback > 0 && <span><strong>{downloadSummary.failedPlayback.toLocaleString()}</strong> failed to play</span>}
                {downloadSummary.unverified > 0 && <span><strong>{downloadSummary.unverified.toLocaleString()}</strong> incomplete</span>}
              </div>
              <div className="dp-muted" style={{ fontSize: '0.8rem' }}>
                Storage: {fmtBytes(offlineUsage.usedBytes)} used of {Number(musicCfg.maxOfflineStorageMb).toLocaleString()} MB · {offlineUsage.backend}.
                Downloaded audio stays on this device: it is not included in Planaday backups or sync.
              </div>
            </div>
            <div className="dp-row" style={{ gap: '0.4rem', flexWrap: 'wrap' }}>
              {offlineRecords.length > 0 && (
                <>
                  <button
                    type="button"
                    className="dp-btn dp-btn-sm dp-btn-primary"
                    onClick={() => void musicPlayer.playQueue(offlineRecords.map((r) => r.track), 0, true, { offlineOnly: true, queueSource: 'direct' })}
                  >
                    <Play size={13} aria-hidden="true" /> Play All Offline
                  </button>
                  <button
                    type="button"
                    className="dp-btn dp-btn-sm"
                    onClick={() => void handleShuffleTracks(offlineRecords.map((r) => r.track), 'offline', 'Offline Downloads')}
                  >
                    <Shuffle size={13} aria-hidden="true" /> Shuffle Offline
                  </button>
                  <ContinuousShuffleToggle enabled={Boolean(musicCfg.continuousShuffle)} onChange={(enabled) => patchMusic({ continuousShuffle: enabled })} />
                  <button
                    type="button"
                    className="dp-btn dp-btn-sm"
                    onClick={() => setConfirmClearDownloads(true)}
                  >
                    <Trash2 size={13} aria-hidden="true" /> Clear Profile Downloads…
                  </button>
                </>
              )}
            </div>
          </div>

          <div className="dp-row" style={{ flexWrap: 'wrap', gap: '0.75rem' }}>
            <label className="dp-row" style={{ gap: '0.35rem' }}>
              <input
                type="checkbox"
                checked={musicCfg.wifiOnlyDownloads}
                onChange={(e) => patchMusic({ wifiOnlyDownloads: e.target.checked })}
              />
              Wi-Fi-only downloads
            </label>
            <label className="dp-row" style={{ gap: '0.35rem' }}>
              Download Quality:
              <select
                className="dp-input"
                value={musicCfg.downloadQuality}
                onChange={(e) => patchMusic({ downloadQuality: e.target.value as MusicStreamQuality })}
              >
                <option value="original">Original File (FLAC/MP3/ALAC/Opus)</option>
                <option value="high_320">High 320 kbps MP3</option>
                <option value="balanced_192">Balanced 192 kbps MP3</option>
                <option value="saver_128">Compact 128 kbps MP3</option>
                <option value="opus_96">Ultra-Compact 96 kbps Opus</option>
              </select>
            </label>
            <div style={{ width: 148 }}>
              <IntegerInput
                label="Storage Cap"
                min={128}
                max={65536}
                unit="MB"
                value={musicCfg.maxOfflineStorageMb}
                onCommit={(next) => { if (next !== null) patchMusic({ maxOfflineStorageMb: next }); }}
              />
            </div>
          </div>

          {downloadJobs.length > 0 && (
            <div className="dp-stack" style={{ gap: '0.35rem' }}>
              <div className="dp-row-between">
                <strong>Download Queue Activity</strong>
                <button type="button" className="dp-btn dp-btn-sm" onClick={() => offlineMusicManager.clearFinishedJobs()}>
                  Clear Finished
                </button>
              </div>
              {downloadJobs.map((job) => (
                <div key={job.trackId} className="dp-row-between" style={{ fontSize: '0.82rem' }}>
                  <span>
                    {job.title} — <span className="dp-muted">{job.status} ({job.percent}%)</span>
                    {job.error ? ` · ${job.error}` : ''}
                  </span>
                  {job.status === 'downloading' && (
                    <button
                      type="button"
                      className="dp-btn dp-btn-sm"
                      onClick={() => void offlineMusicManager.cancelDownload(job.trackId, profileScope, false)}
                    >
                      Pause / Cancel
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* Prompt 1.7 (MUSIC-ARTWORK-001): Non-Destructive Offline Artwork Backfill & Repair Panel */}
          {offlineRecords.length > 0 && (() => {
            const coversSaved = offlineRecords.filter((r) => r.artworkStatus === 'saved').length;
            const coversMissing = offlineRecords.filter((r) => !r.artworkStatus || r.artworkStatus === 'missing' || r.artworkStatus === 'pending' || r.artworkStatus === 'corrupted' || r.artworkStatus === 'failed').length;
            const coversUnavailable = offlineRecords.filter((r) => r.artworkStatus === 'unavailable_from_source').length;
            const selectedTracksForRefresh = offlineRecords.filter((r) => selectedOfflineArtworkIds.has(r.trackId));
            return (
              <div className="dp-artwork-repair-panel" role="region" aria-label="Offline Artwork Backfill and Repair">
                <div className="dp-row-between" style={{ flexWrap: 'wrap', gap: '0.45rem' }}>
                  <div>
                    <strong style={{ fontSize: '0.88rem' }}>Offline Album Artwork</strong>
                    <div className="dp-muted" style={{ fontSize: '0.78rem' }}>
                      {coversSaved} saved offline · {coversMissing} missing/pending · {coversUnavailable} unavailable upstream (audio files are never re-downloaded or altered)
                    </div>
                  </div>
                  <div className="dp-row" style={{ gap: '0.35rem', flexWrap: 'wrap' }}>
                    {!artworkRepair.running ? (
                      <>
                        <button
                          type="button"
                          className="dp-btn dp-btn-sm dp-btn-primary"
                          onClick={() => setDownloadConfirm({
                            title: 'Repair missing album covers?',
                            message: <>
                              <span>Planaday will look up covers for {coversMissing.toLocaleString()} downloaded {coversMissing === 1 ? 'song' : 'songs'} without a saved cover, using this device's connection even on mobile data.</span>
                              <span className="dp-muted">Covers already saved, including ones you chose yourself, are kept. Audio files are never downloaded again or changed.</span>
                            </>,
                            confirmLabel: 'Repair covers',
                            tone: 'default',
                            run: async () => {
                              const res = await musicArtworkManager.repairOfflineArtwork({
                                profileScope,
                                servers: profileServers,
                                settings,
                                forceRefresh: false,
                                respectWifiPreference: false,
                              });
                              void refreshOffline();
                              pushToast(
                                res.cancelled
                                  ? `Artwork repair cancelled (${res.repaired} repaired, ${res.alreadyValid} already valid).`
                                  : `Artwork repair complete: ${res.repaired} repaired, ${res.alreadyValid} valid, ${res.unavailableUpstream} unavailable upstream${res.failed ? `, ${res.failed} failed` : ''}.`
                              );
                            },
                          })}
                        >
                          <RefreshCw size={13} aria-hidden="true" /> Repair Missing Album Covers…
                        </button>
                        {selectedTracksForRefresh.length > 0 && (
                          <button
                            type="button"
                            className="dp-btn dp-btn-sm"
                            onClick={() => setDownloadConfirm({
                              title: 'Replace the selected covers?',
                              message: <>
                                <span>The saved covers of {selectedTracksForRefresh.length.toLocaleString()} selected {selectedTracksForRefresh.length === 1 ? 'song' : 'songs'} will be replaced with the cover your music server provides now.</span>
                                <span className="dp-muted">A cover you chose yourself is replaced too. Audio files are never downloaded again or changed.</span>
                              </>,
                              confirmLabel: `Replace ${selectedTracksForRefresh.length.toLocaleString()} ${selectedTracksForRefresh.length === 1 ? 'cover' : 'covers'}`,
                              run: async () => {
                                const res = await musicArtworkManager.repairOfflineArtwork({
                                  profileScope,
                                  servers: profileServers,
                                  settings,
                                  forceRefresh: true,
                                  trackKeys: Array.from(selectedOfflineArtworkIds),
                                  respectWifiPreference: false,
                                });
                                setSelectedOfflineArtworkIds(new Set());
                                void refreshOffline();
                                pushToast(`Refreshed ${res.processedTracks} selected track cover(s): ${res.repaired} updated, ${res.failed} failed.`);
                              },
                            })}
                          >
                            <RefreshCw size={13} aria-hidden="true" /> Refresh Selected ({selectedTracksForRefresh.length})…
                          </button>
                        )}
                      </>
                    ) : (
                      <button
                        type="button"
                        className="dp-btn dp-btn-sm"
                        onClick={() => musicArtworkManager.cancelArtworkRepair()}
                      >
                        <X size={13} aria-hidden="true" /> Cancel Repair
                      </button>
                    )}
                  </div>
                </div>
                {(artworkRepair.running || artworkRepair.phase === 'completed' || artworkRepair.phase === 'cancelled' || artworkRepair.phase === 'paused_offline') && artworkRepair.totalTracks > 0 && (
                  <div className="dp-stack" style={{ gap: '0.25rem' }} role="status" aria-live="polite">
                    <progress
                      max={Math.max(1, artworkRepair.totalTracks)}
                      value={artworkRepair.processedTracks}
                      style={{ width: '100%', height: 8 }}
                    />
                    <div className="dp-muted" style={{ fontSize: '0.76rem' }}>
                      {artworkRepair.running ? `Repairing: ${artworkRepair.currentLabel || 'Scanning…'} · ` : `Status: ${artworkRepair.phase} · `}
                      {artworkRepair.processedTracks}/{artworkRepair.totalTracks} tracks · {artworkRepair.repaired} repaired · {artworkRepair.alreadyValid} valid · {artworkRepair.unavailableUpstream} unavailable · {artworkRepair.failed} failed
                      {artworkRepair.skippedOffline ? ` · ${artworkRepair.skippedOffline} skipped offline` : ''}
                    </div>
                  </div>
                )}
              </div>
            );
          })()}

          {offlineRecords.length === 0 ? (
            <p className="dp-muted">
              No downloaded songs yet for this profile. Click the Download icon on any song, album, playlist, Smart Playlist, or Favorites to make it playable in airplane mode!
            </p>
          ) : (
            <div className="dp-stack" style={{ gap: '0.3rem' }}>
              {offlineRecords.map((rec, idx) => {
                const artStatus = rec.artworkStatus ?? (rec.artworkHash ? 'saved' : 'missing');
                const artLabel =
                  rec.artworkSource === 'manual_track'
                    ? 'Cover: Custom Track'
                    : rec.artworkSource === 'manual_album'
                      ? 'Cover: Custom Album'
                      : artStatus === 'saved'
                        ? rec.artworkSource === 'embedded_audio'
                          ? 'Cover: Embedded'
                          : 'Cover: Saved Offline'
                        : artStatus === 'unavailable_from_source'
                          ? 'Cover: Unavailable Upstream'
                          : artStatus === 'corrupted'
                            ? 'Cover: Corrupted'
                            : artStatus === 'failed'
                              ? 'Cover: Retry Needed'
                              : 'Cover: Missing';
                const recServer = profileServers.find((s) => s.id === rec.serverId) ?? activeServer;
                const isArtSelected = selectedOfflineArtworkIds.has(rec.trackId);
                return (
                  <div key={rec.key} className="dp-music-track-row">
                    <input
                      type="checkbox"
                      aria-label={`Select ${rec.track.title} for cover refresh`}
                      checked={isArtSelected}
                      onChange={() =>
                        setSelectedOfflineArtworkIds((prev) => {
                          const next = new Set(prev);
                          if (next.has(rec.trackId)) next.delete(rec.trackId);
                          else next.add(rec.trackId);
                          return next;
                        })
                      }
                    />
                    <button
                      type="button"
                      className="dp-music-icon-btn"
                      aria-label={`Play offline track ${rec.track.title}`}
                      onClick={() => void musicPlayer.playQueue(offlineRecords.map((x) => x.track), idx, true, { offlineOnly: true, queueSource: 'direct' })}
                    >
                      <Play size={14} aria-hidden="true" />
                    </button>
                    <MusicArtwork
                      profileScope={profileScope}
                      server={recServer}
                      settings={settings}
                      track={rec.track}
                      variant="thumb"
                      size={40}
                      allowRemoteFetch={false}
                      iconKind="music"
                    />
                    <div style={{ flex: 1, minWidth: 160 }}>
                      <strong>{rec.track.title}</strong>
                      <div className="dp-muted" style={{ fontSize: '0.78rem' }}>
                        {rec.track.artist} · {rec.track.album} · {fmtBytes(rec.sizeBytes)} · {rec.quality}
                      </div>
                      <div className="dp-row" style={{ gap: '0.3rem', flexWrap: 'wrap', marginTop: 3 }}>
                        <span className="dp-artwork-status-pill">
                          Audio: {!rec.verified || !rec.fileUri || rec.sizeBytes <= 0 ? 'Incomplete'
                            : (rec.playbackFailed ?? failedOfflineKeys.has(shuffleTrackKey(rec.track))) ? 'Failed to play' : 'Offline Ready'}
                        </span>
                        <span className={`dp-artwork-status-pill ${artStatus !== 'saved' ? 'is-warn' : ''}`}>{artLabel}</span>
                      </div>
                    </div>
                    <StarRatingControl
                      mode="compact"
                      halfStars={musicRatings.getCachedHalfStars(profileScope, rec.serverId, rec.trackId)}
                      allowHalfStarMinimum={musicCfg.allowHalfStarMinimum}
                      showSlider={false}
                      showQuickButtons={false}
                      onChange={(h) => void handleRateTrack(rec.track, h)}
                    />
                    <button
                      type="button"
                      className="dp-btn dp-btn-sm"
                      title="Add or change cover"
                      aria-label={`Edit cover for ${rec.track.title}`}
                      onClick={() =>
                        setArtworkEditorTarget({
                          initialScope: 'album',
                          track: rec.track,
                          albumTracks: offlineRecords
                            .filter((x) => (rec.albumId && x.albumId === rec.albumId) || x.track.album === rec.track.album)
                            .map((x) => x.track),
                        })
                      }
                    >
                      <ImagePlus size={13} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="dp-btn dp-btn-sm"
                      title="Refresh cover for this track"
                      aria-label={`Refresh cover for ${rec.track.title}`}
                      onClick={async () => {
                        const res = await musicArtworkManager.repairOfflineArtwork({
                          profileScope,
                          servers: profileServers,
                          settings,
                          forceRefresh: true,
                          trackKeys: [rec.trackId],
                          respectWifiPreference: false,
                        });
                        void refreshOffline();
                        pushToast(res.repaired > 0 ? `Updated cover for "${rec.track.title}".` : `Cover status: ${res.unavailableUpstream ? 'unavailable from server' : res.alreadyValid ? 'already up to date' : 'could not fetch'}`);
                      }}
                    >
                      <RefreshCw size={13} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="dp-btn dp-btn-sm"
                      aria-label={`Remove offline track ${rec.track.title}`}
                      onClick={() => setDownloadConfirm({
                        title: 'Remove this download?',
                        message: <span>“{rec.track.title}” by {rec.track.artist} will be deleted from this device. It stays on your music server and in your playlists.</span>,
                        confirmLabel: 'Remove download',
                        run: async () => {
                          await offlineMusicManager.removeDownloadedTrack(profileScope, rec.serverId, rec.trackId);
                          void refreshOffline();
                        },
                      })}
                    >
                      <Trash2 size={13} aria-hidden="true" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
          <ConfirmSheet open={Boolean(downloadConfirm)} title={downloadConfirm?.title ?? ''} message={downloadConfirm?.message}
            confirmLabel={downloadConfirm?.confirmLabel ?? 'Confirm'} tone={downloadConfirm?.tone ?? 'danger'} busy={downloadConfirmBusy}
            onCancel={() => setDownloadConfirm(null)}
            onConfirm={() => {
              const run = downloadConfirm?.run;
              if (!run) return;
              setDownloadConfirmBusy(true);
              void run().catch(() => pushToast('The operation did not finish. Nothing else was changed.')).finally(() => {
                setDownloadConfirmBusy(false);
                setDownloadConfirm(null);
              });
            }} />
        </div>
      )}

      {section === 'servers' && (
        <div className="dp-stack" style={{ gap: '1rem' }}>
          <form className="dp-card dp-stack" onSubmit={(e) => void handleSaveServer(e)}>
            <strong>Connect Navidrome / OpenSubsonic Server</strong>
            <p className="dp-muted" style={{ fontSize: '0.8rem', margin: 0 }}>
              Passwords are encrypted on-device and NEVER included in backups, logs, or planner sync payloads. Each family profile can connect its own Navidrome account!
            </p>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '0.6rem' }}>
              <label className="dp-stack" style={{ gap: '0.2rem' }}>
                <span>Server Label</span>
                <input className="dp-input" value={srvName} onChange={(e) => setSrvName(e.target.value)} required />
              </label>
              <label className="dp-stack" style={{ gap: '0.2rem' }}>
                <span>Primary Local URL (LAN)</span>
                <input className="dp-input" value={srvLocalUrl} onChange={(e) => setSrvLocalUrl(e.target.value)} placeholder="http://music.example:4533" />
              </label>
              <label className="dp-stack" style={{ gap: '0.2rem' }}>
                <span>Remote / Tailscale Fallback URL</span>
                <input className="dp-input" value={srvRemoteUrl} onChange={(e) => setSrvRemoteUrl(e.target.value)} placeholder="https://music.example" />
              </label>
              <label className="dp-stack" style={{ gap: '0.2rem' }}>
                <span>Navidrome Username</span>
                <input className="dp-input" value={srvUsername} onChange={(e) => setSrvUsername(e.target.value)} required />
              </label>
              <label className="dp-stack" style={{ gap: '0.2rem' }}>
                <span>Navidrome Password (Encrypted)</span>
                <input type="password" className="dp-input" value={srvPassword} onChange={(e) => setSrvPassword(e.target.value)} required />
              </label>
              <label className="dp-stack" style={{ gap: '0.2rem' }}>
                <span>Bound Planaday Profile</span>
                <select className="dp-input" value={srvProfileId} onChange={(e) => setSrvProfileId(e.target.value)}>
                  <option value="all">All Profiles</option>
                  {settings.familyProfiles.map((fp) => (
                    <option key={fp.id} value={fp.id}>
                      {fp.emoji} {fp.name} (Private Music Account)
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <label className="dp-row" style={{ gap: '0.4rem' }}>
              <input type="checkbox" checked={srvUseProxy} onChange={(e) => setSrvUseProxy(e.target.checked)} />
              Route browser requests through authenticated Planaday Docker proxy (prevents CORS &amp; keeps credentials out of media URLs)
            </label>
            <div className="dp-row" style={{ gap: '0.5rem', flexWrap: 'wrap' }}>
              <button type="submit" className="dp-btn dp-btn-primary" disabled={srvTesting}>
                {srvTesting ? 'Testing & Saving…' : 'Test & Save Navidrome Server'}
              </button>
              {srvTestStatus && <span className="dp-muted" style={{ fontSize: '0.82rem' }}>{srvTestStatus}</span>}
            </div>
            {srvCapabilities && (
              <div className="dp-badge" style={{ alignSelf: 'flex-start' }}>
                Detected: {srvCapabilities.type} {srvCapabilities.serverVersion} · OpenSubsonic: {srvCapabilities.openSubsonic ? 'Yes' : 'Legacy Subsonic'} · Extensions: {srvCapabilities.extensions.join(', ') || 'standard'}
              </div>
            )}
          </form>

          {musicCfg.servers.length > 0 && (
            <div className="dp-card dp-stack">
              <strong>Configured Music Servers ({musicCfg.servers.length})</strong>
              {musicCfg.servers.map((s) => (
                <div key={s.id} className="dp-row-between" style={{ padding: '0.45rem 0', borderBottom: '1px solid var(--dp-border)' }}>
                  <div>
                    <strong>{s.name}</strong> ({s.username}) · <span className="dp-muted">{s.localUrl || s.remoteUrl}</span>
                    {s.profileId && s.profileId !== 'all' && <span className="dp-badge" style={{ marginLeft: '0.4rem' }}>Profile Scoped</span>}
                  </div>
                  <div className="dp-row" style={{ gap: '0.35rem' }}>
                    <button
                      type="button"
                      className={`dp-btn dp-btn-sm ${activeServer?.id === s.id ? 'dp-btn-primary' : ''}`}
                      onClick={() => patchMusic({ activeServerId: s.id })}
                    >
                      {activeServer?.id === s.id ? 'Active' : 'Use'}
                    </button>
                    <button
                      type="button"
                      className="dp-btn dp-btn-sm"
                      aria-label={`Remove server ${s.name}`}
                      onClick={async () => {
                        await saveNavidromePassword(s.id, '');
                        const remaining = musicCfg.servers.filter((x) => x.id !== s.id);
                        patchMusic({ servers: remaining, activeServerId: remaining[0]?.id ?? null });
                        pushToast(`Removed server "${s.name}" and erased encrypted password.`);
                      }}
                    >
                      <Trash2 size={13} aria-hidden="true" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Streaming, Ratings, Analytics Thresholds & Android Media Notification Preferences */}
          <details className="dp-card" onToggle={e => setDiagnosticsOpen(e.currentTarget.open)}>
            <summary>Playback diagnostics</summary>
            {diagnosticsOpen && (() => {
              const diagnostic = musicPlayer.getPlaybackDiagnostics();
              return <div className="dp-stack">
                <p>{diagnostic.engine === 'android_media3' ? 'Android Media3' : 'Web Audio'} · {diagnostic.state} · {diagnostic.source}</p>
                <p>{diagnostic.format || 'Audio format pending'} · Route {diagnostic.route} · {diagnostic.queue} queued</p>
                <p>Volume {diagnostic.volume}% · ReplayGain {diagnostic.replayGain} · Equalizer {diagnostic.equalizer ? 'on' : 'off'} · Normalization {diagnostic.normalization ? 'on' : 'off'}</p>
                <p>{diagnostic.backgroundJournal ? 'Native journal available' : diagnostic.listeningSession ? 'Listening session active' : 'Listening session idle'}</p>
                <AudioDiagnosticsDetails />
                {playbackSyncStatus && <p>Music sync {playbackSyncStatus.phase} · {playbackSyncStatus.pendingEvents} listens pending</p>}
                {diagnostic.events.length > 0 && <ul>
                  {diagnostic.events.map(({ time, event }, index) => <li key={`${time}-${index}`}>{new Date(time).toLocaleTimeString()} · {event}</li>)}
                </ul>}
              </div>;
            })()}
          </details>
          <MusicSoundSettings musicCfg={musicCfg} onPatch={patchMusic} />
          <div className="dp-card dp-stack">
            <strong>Ratings, Statistics Thresholds &amp; Mini-Player Preferences</strong>
            <ArtistCreditSettings profileScope={profileScope} />
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '0.6rem' }}>
              <label className="dp-stack" style={{ gap: '0.2rem' }}>
                <span>Global Mini-Player Position</span>
                <select
                  className="dp-input"
                  value={musicCfg.miniPlayerPosition}
                  onChange={(e) => patchMusic({ miniPlayerPosition: e.target.value as MusicConfig['miniPlayerPosition'] })}
                >
                  <option value="bottom">Bottom Bar (Above Android Nav)</option>
                  <option value="sidebar">Desktop Sidebar Card</option>
                  <option value="topbar">Top Toolbar Compact Bar</option>
                  <option value="hidden">Hidden (Now Playing shortcut)</option>
                </select>
              </label>

              <label className="dp-stack">
                <span>Mini-player layout</span>
                <select className="dp-input" aria-describedby="dp-mini-layout-scope"
                  value={resolveMiniPlayerLayout(musicCfg, devicePrefs.miniPlayerLayoutByMode, presentationMode)}
                  onChange={e => void patchDevicePrefs({ miniPlayerLayoutByMode: {
                    ...devicePrefs.miniPlayerLayoutByMode, [presentationMode]: e.target.value as MusicConfig['miniPlayerLayout'],
                  } })}>
                  {MINI_PLAYER_LAYOUTS.map(layout => <option key={layout.id} value={layout.id}>{layout.label}</option>)}
                </select>
                <small id="dp-mini-layout-scope" className="dp-muted">
                  {MINI_PLAYER_LAYOUTS.find(layout => layout.id === resolveMiniPlayerLayout(musicCfg, devicePrefs.miniPlayerLayoutByMode, presentationMode))?.description}{' '}
                  Saved on this device for {presentationModeDefinition(presentationMode).label} mode; other modes and devices keep their own choice.
                </small>
              </label>
              <label className="dp-stack">
                <span>Audio source preference</span>
                <select className="dp-input" value={musicCfg.playbackSource ?? 'prefer_download'}
                  onChange={e => patchMusic({ playbackSource: e.target.value as MusicConfig['playbackSource'] })}>
                  <option value="prefer_download">Prefer downloads</option>
                  <option value="prefer_stream">Prefer stream when connected</option>
                </select>
              </label>
              <label className="dp-row">
                <input type="checkbox" checked={musicCfg.swipeArtworkToSkip === true}
                  onChange={e => patchMusic({ swipeArtworkToSkip: e.target.checked })} />
                Swipe artwork to change tracks
              </label>
              <fieldset className="dp-stack">
                <legend>Mini-player controls</legend>
                {miniPlayerControlOptions.map(([id, label]) => {
                  const controls = musicCfg.miniPlayerControls ?? defaultMiniPlayerControls;
                  return <label className="dp-row" key={id}>
                    <input type="checkbox" checked={controls.includes(id)}
                      onChange={e => patchMusic({ miniPlayerControls: e.target.checked ? [...controls, id] : controls.filter(control => control !== id) })} />
                    {label}
                  </label>;
                })}
              </fieldset>
              {/* Prompt 2.1 (MUSIC-21-18): the song information each surface shows. Unknown values are never filled in. */}
              {(['mini', 'expanded', 'queue'] as const).map(surface => {
                const chosen = musicInfoFieldsFor(musicCfg.infoFields, surface);
                return <fieldset className="dp-stack dp-music-info-choice" key={surface}>
                  <legend>{surface === 'mini' ? 'Mini player shows' : surface === 'expanded' ? 'Expanded player shows' : 'Queue rows show'}</legend>
                  {MUSIC_INFO_FIELDS.map(field => <label className="dp-row" key={field.id}>
                    <input type="checkbox" checked={chosen.includes(field.id)}
                      onChange={e => patchMusic({ infoFields: { ...musicCfg.infoFields, [surface]: e.target.checked
                        ? MUSIC_INFO_FIELDS.map(item => item.id).filter(id => id === field.id || chosen.includes(id))
                        : chosen.filter(id => id !== field.id) } })} />
                    {field.label}
                  </label>)}
                </fieldset>;
              })}
              {musicPlayer.getSnapshot().backend === 'android_media3' && <label className="dp-stack">
                <span>Tap music notification to open</span>
                <select className="dp-input" value={musicCfg.mediaNotificationDestination ?? 'player'}
                  onChange={e => patchMusic({ mediaNotificationDestination: e.target.value as MusicConfig['mediaNotificationDestination'] })}>
                  <option value="player">Expanded player</option>
                  <option value="track">Current song in Music</option>
                  <option value="details">Song details</option>
                  <option value="rating">Song rating</option>
                  <option value="music">Music</option>
                  <option value="previous">Previous Planaday page</option>
                </select>
              </label>}

              <label className="dp-stack" style={{ gap: '0.2rem' }}>
                <span>Audio Visualizer Style</span>
                <select
                  className="dp-input"
                  value={musicCfg.visualizerStyle}
                  onChange={(e) => patchMusic({ visualizerStyle: e.target.value as MusicConfig['visualizerStyle'] })}
                >
                  <option value="bars">Spectrum Bars</option>
                  <option value="wave">Oscilloscope Wave</option>
                  <option value="ambient">Ambient Pulse</option>
                </select>
              </label>

              <IntegerInput
                label="Qualified Play Min Seconds"
                min={5}
                max={240}
                unit="s"
                value={musicCfg.statsThresholds?.qualifiedPlayMinSec ?? 30}
                onCommit={(v) => {
                  if (v !== null) {
                    patchMusic({
                      statsThresholds: {
                        ...(musicCfg.statsThresholds ?? DEFAULT_MUSIC_CONFIG.statsThresholds!),
                        qualifiedPlayMinSec: v,
                      },
                    });
                  }
                }}
              />

              <PercentageInput
                label="Completed Song Min Coverage"
                min={50}
                max={100}
                value={musicCfg.statsThresholds?.completedMinPct ?? 80}
                onCommit={(v) => {
                  if (v !== null) {
                    patchMusic({
                      statsThresholds: {
                        ...(musicCfg.statsThresholds ?? DEFAULT_MUSIC_CONFIG.statsThresholds!),
                        completedMinPct: v,
                      },
                    });
                  }
                }}
              />
            </div>

            <div className="dp-stack" style={{ gap: '0.3rem' }}>
              <label className="dp-field-inline">
                <span>Ratings across devices</span>
                <select
                  className="dp-input"
                  value={musicCfg.ratingScope === 'device' ? 'device' : 'shared'}
                  onChange={(e) => patchMusic({ ratingScope: e.target.value === 'device' ? 'device' : 'shared' })}
                  aria-label="Ratings across devices"
                >
                  <option value="shared">One rating per song on all my devices</option>
                  <option value="device">A separate rating on this device</option>
                </select>
              </label>
              <div className="dp-muted" style={{ fontSize: '0.76rem' }}>
                Shared ratings sync to your other signed-in devices, and the most recent change wins. A separate rating applies only to this device; where this device has not rated a song, the shared rating is shown. Switching never deletes or merges either kind of rating.
              </div>
            </div>

            <div className="dp-row" style={{ flexWrap: 'wrap', gap: '0.85rem' }}>
              <label className="dp-row" style={{ gap: '0.35rem' }}>
                <input type="checkbox" checked={Boolean(musicCfg.syncRatingsToNavidrome)} onChange={(e) => patchMusic({ syncRatingsToNavidrome: e.target.checked })} />
                Sync approximate 1–5★ ratings to Navidrome (keeps Planaday 10★ precision intact)
              </label>
              <label className="dp-row" style={{ gap: '0.35rem' }}>
                <input type="checkbox" checked={Boolean(musicCfg.allowHalfStarMinimum)} onChange={(e) => patchMusic({ allowHalfStarMinimum: e.target.checked })} />
                Allow 0.5★ minimum ratings
              </label>
              <label className="dp-row" style={{ gap: '0.35rem' }}>
                <input type="checkbox" checked={musicCfg.visualizerEnabled} onChange={(e) => patchMusic({ visualizerEnabled: e.target.checked })} />
                Now Playing Visualizer
              </label>
              <label className="dp-row" style={{ gap: '0.35rem' }}>
                <input type="checkbox" checked={musicCfg.showOnToday} onChange={(e) => patchMusic({ showOnToday: e.target.checked })} />
                Show Music Widget on Today
              </label>
              <label className="dp-row" style={{ gap: '0.35rem' }}>
                <input type="checkbox" checked={musicCfg.showOnHome} onChange={(e) => patchMusic({ showOnHome: e.target.checked })} />
                Show Music Widget on Home
              </label>
              <label className="dp-row" style={{ gap: '0.35rem' }}>
                <input type="checkbox" checked={musicCfg.scrobbleNavidrome} onChange={(e) => patchMusic({ scrobbleNavidrome: e.target.checked })} />
                Scrobble to Navidrome
              </label>
              <label className="dp-row" style={{ gap: '0.35rem' }}>
                <input type="checkbox" checked={musicCfg.scrobbleListenBrainz} onChange={(e) => patchMusic({ scrobbleListenBrainz: e.target.checked })} />
                Scrobble to ListenBrainz
              </label>
            </div>

            {musicCfg.scrobbleListenBrainz && (
              <div className="dp-row" style={{ gap: '0.4rem' }}>
                <input
                  type="password"
                  className="dp-input"
                  placeholder="ListenBrainz User Token (encrypted on-device)…"
                  value={lbTokenInput}
                  onChange={(e) => setLbTokenInput(e.target.value)}
                />
                <button
                  type="button"
                  className="dp-btn dp-btn-sm"
                  onClick={async () => {
                    try {
                      await saveListenBrainzToken(lbTokenInput);
                      setLbTokenInput('');
                      pushToast('Saved encrypted ListenBrainz scrobble token.');
                    } catch (err) {
                      pushToast(err instanceof Error ? err.message : 'Unable to save ListenBrainz token.');
                    }
                  }}
                >
                  Save Token
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Modals: Smart Playlist Rule Builder & Manual Playlist Manager */}
      <SmartPlaylistBuilderModal
        artistAttribution={artistAttribution}
        open={builderModalOpen}
        profileScope={profileScope}
        initial={editingSmartPlaylist}
        allTracks={enrichedCatalog}
        onClose={() => setBuilderModalOpen(false)}
        onSave={async (rec) => {
          await saveCustomSmartPlaylist(rec);
          setCustomSmartPlaylists(await listCustomSmartPlaylists(profileScope));
          setBuilderModalOpen(false);
          pushToast(`Saved Smart Playlist "${rec.name}"!`);
          if (rec.autoDownloadOffline && activeServer) {
            const matched = runCustomSmartPlaylist(rec, enrichedCatalog, undefined, undefined, artistAttribution).map((x) => x.track);
            if (matched.length) void handleDownloadCollection(matched, rec.name, rec.id);
          }
        }}
      />

      <PlaylistManagerModal
        open={playlistModalState.open}
        server={activeServer}
        settings={settings}
        tracks={playlistModalState.tracks}
        defaultName={playlistModalState.defaultName}
        existingPlaylists={playlists}
        onClose={() => setPlaylistModalState((s) => ({ ...s, open: false }))}
        onCompleted={async (msg) => {
          setPlaylistModalState((s) => ({ ...s, open: false }));
          pushToast(msg);
          if (activeServer) setPlaylists(await fetchPlaylists(activeServer, { settings }).catch(() => playlists));
        }}
      />

      <ArtworkEditorModal
        open={Boolean(artworkEditorTarget)}
        target={artworkEditorTarget}
        profileScope={profileScope}
        server={activeServer}
        settings={settings}
        onClose={() => setArtworkEditorTarget(null)}
        onSaved={() => void refreshOffline()}
        onToast={(msg) => pushToast(msg)}
      />

      <ModalDialog
        open={Boolean(cycleChoice)}
        sheet
        title="Continue this shuffle?"
        onClose={() => setCycleChoice(null)}
        footer={cycleChoice && (
          <>
            <button type="button" className="dp-btn" onClick={() => setCycleChoice(null)}>Cancel</button>
            <button
              type="button"
              className="dp-btn"
              onClick={() => {
                const choice = cycleChoice;
                setCycleChoice(null);
                void handleShuffleTracks(choice.tracks, choice.scopeKey, choice.label, choice.mode, 'new');
              }}
            >
              Start new cycle ({cycleTotalLabel(cycleChoice)})
            </button>
            <button
              type="button"
              className="dp-btn dp-btn-primary"
              onClick={() => {
                const choice = cycleChoice;
                setCycleChoice(null);
                void handleShuffleTracks(choice.tracks, choice.scopeKey, choice.label, choice.mode, 'continue');
              }}
            >
              Continue cycle ({cycleChoice.progress.remaining.toLocaleString()} left)
            </button>
          </>
        )}
      >
        {cycleChoice && (
          <p style={{ margin: 0 }}>
            You have heard {cycleChoice.progress.heard.toLocaleString()} of {cycleChoice.progress.total.toLocaleString()} tracks
            in {cycleChoice.label} in No-Repeat cycle {cycleChoice.progress.cycle}. Continue plays the
            {' '}{cycleChoice.progress.remaining.toLocaleString()} you have not heard. A new cycle plays all
            {' '}{cycleChoice.progress.total.toLocaleString()} again.
            {musicCfg.continuousShuffle ? ' Continuous Shuffle then carries on with new complete cycles.' : ''}
          </p>
        )}
      </ModalDialog>
    </div>
  );
};

function cycleTotalLabel(choice: { progress: ShuffleCycleProgress }): string {
  return `all ${choice.progress.total.toLocaleString()}`;
}

/** Prompt 2.1: Continuous Shuffle on or off. It is a saved preference shared by every shuffle queue on this device. */
const ContinuousShuffleToggle: React.FC<{ enabled: boolean; onChange: (enabled: boolean) => void }> = ({ enabled, onChange }) => (
  <button
    type="button"
    className={`dp-btn dp-btn-sm${enabled ? ' dp-btn-primary' : ''}`}
    aria-pressed={enabled}
    title="When a shuffle ends, start a new complete cycle of the same tracks. Works offline."
    onClick={() => onChange(!enabled)}
  >
    <InfinityIcon size={14} aria-hidden="true" /> Continuous {enabled ? 'on' : 'off'}
  </button>
);
