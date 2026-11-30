import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  CheckCircle2,
  Compass,
  Disc3,
  Download,
  Folder,
  Heart,
  History,
  LayoutGrid,
  List,
  ListMusic,
  Mic2,
  Music2,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Search,
  Server,
  Shuffle,
  Sliders,
  Sparkles,
  Trash2,
  User,
  WifiOff,
} from 'lucide-react';
import { useApp } from '../../core/AppContext';
import { createId, DEFAULT_MUSIC_CONFIG } from '../../core/db';
import { getBuildDistributionChannel, isFeatureEntitled } from '../../core/entitlements';
import { musicPlayer } from '../../core/musicPlayer';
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
  fetchRandomSongs,
  fetchSimilarSongs,
  fetchStarred,
  filterSmartPlaylistFromPool,
  getServersForActiveProfile,
  getStreamQualityParams,
  resolveNavidromeMediaUrl,
  saveListenBrainzToken,
  saveNavidromePassword,
  searchNavidromeLibrary,
  SMART_PLAYLIST_CATALOG,
  testNavidromeConnection,
  toggleTrackStar,
  type AlbumListCategory,
  type NavidromeAlbum,
  type NavidromeArtist,
  type NavidromeCapabilities,
  type NavidromeFolder,
  type NavidromeGenre,
  type NavidromePlaylist,
  type NavidromeTrack,
  type SmartPlaylistKind,
} from '../../core/navidrome';
import {
  getOfflineProfileScope,
  offlineMusicDb,
  offlineMusicManager,
  type ListeningHistoryEntry,
  type OfflineTrackRecord,
} from '../../core/offlineMusic';
import type { MusicConfig, MusicStreamQuality, NavidromeServerConfig } from '../../core/types';
import '../../styles/music.css';

type MusicSection =
  | 'discover'
  | 'albums'
  | 'artists'
  | 'playlists'
  | 'genres'
  | 'favorites'
  | 'history'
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
  const { settings, patchSettings, pushToast } = useApp();
  const snap = useSyncExternalStore(musicPlayer.subscribe, musicPlayer.getSnapshot);
  const downloadJobs = useSyncExternalStore(offlineMusicManager.subscribe, offlineMusicManager.getJobsSnapshot);

  const musicCfg: MusicConfig = { ...DEFAULT_MUSIC_CONFIG, ...(settings.musicConfig ?? {}) };
  const profileScope = getOfflineProfileScope(settings);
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
  const [smartTracks, setSmartTracks] = useState<{ title: string; basis: string; tracks: NavidromeTrack[] } | null>(null);
  const [coverUrls, setCoverUrls] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  // Offline & History state
  const [offlineRecords, setOfflineRecords] = useState<OfflineTrackRecord[]>([]);
  const [offlineUsage, setOfflineUsage] = useState<{ usedBytes: number; count: number; backend: string }>({
    usedBytes: 0,
    count: 0,
    backend: 'Local Storage',
  });
  const [historyEntries, setHistoryEntries] = useState<ListeningHistoryEntry[]>([]);

  // Playlist creation form
  const [newPlaylistName, setNewPlaylistName] = useState('');

  // Server editor state
  const [srvName, setSrvName] = useState('Home Navidrome');
  const [srvLocalUrl, setSrvLocalUrl] = useState('http://192.168.88.31:4533');
  const [srvRemoteUrl, setSrvRemoteUrl] = useState('');
  const [srvUsername, setSrvUsername] = useState('');
  const [srvPassword, setSrvPassword] = useState('');
  const [srvProfileId, setSrvProfileId] = useState(settings.activeProfileId || 'all');
  const [srvUseProxy, setSrvUseProxy] = useState(true);
  const [srvTestStatus, setSrvTestStatus] = useState<string>('');
  const [srvTesting, setSrvTesting] = useState(false);
  const [srvCapabilities, setSrvCapabilities] = useState<NavidromeCapabilities | null>(null);
  const [lbTokenInput, setLbTokenInput] = useState('');

  const searchAbortRef = useRef<AbortController | null>(null);

  const patchMusic = useCallback(
    (patch: Partial<MusicConfig>) => {
      void patchSettings({ musicConfig: { ...musicCfg, ...patch } });
    },
    [musicCfg, patchSettings]
  );

  // Keep player store context synchronized with active server & profile scope
  useEffect(() => {
    musicPlayer.setContext(activeServer, settings, profileScope);
  }, [activeServer, settings, profileScope]);

  const refreshOfflineAndHistory = useCallback(async () => {
    const [recs, usage, hist] = await Promise.all([
      offlineMusicManager.listOfflineTracks(profileScope),
      offlineMusicManager.getProfileStorageUsageBytes(profileScope),
      offlineMusicDb.history.where('profileScope').equals(profileScope).reverse().limit(120).toArray(),
    ]);
    setOfflineRecords(recs);
    setOfflineUsage(usage);
    setHistoryEntries(hist);
  }, [profileScope]);

  useEffect(() => {
    void refreshOfflineAndHistory();
  }, [refreshOfflineAndHistory, downloadJobs.length]);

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

  const loadDiscover = useCallback(async () => {
    if (!activeServer) return;
    setLoading(true);
    setErrorBanner(null);
    try {
      const [rec, newA, freq, rand] = await Promise.all([
        fetchAlbumList(activeServer, 'recent', { size: 12, settings }),
        fetchAlbumList(activeServer, 'newest', { size: 12, settings }),
        fetchAlbumList(activeServer, 'frequent', { size: 12, settings }),
        fetchAlbumList(activeServer, 'random', { size: 12, settings }),
      ]);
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
      setLoading(true);
      setErrorBanner(null);
      const nextOffset = reset ? 0 : albumOffset + 40;
      try {
        const list = await fetchAlbumList(activeServer, albumCategory, {
          size: 40,
          offset: nextOffset,
          genre: albumCategory === 'byGenre' ? selectedGenre : undefined,
          fromYear: albumCategory === 'byYear' ? yearFrom : undefined,
          toYear: albumCategory === 'byYear' ? yearTo : undefined,
          settings,
        });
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
      setLoading(true);
      setErrorBanner(null);
      void fetchArtists(activeServer, { settings })
        .then((a) => setArtistsList(a))
        .catch((err) => setErrorBanner(err instanceof Error ? err.message : 'Unable to load artists from Navidrome.'))
        .finally(() => setLoading(false));
    } else if (section === 'playlists') {
      setLoading(true);
      setErrorBanner(null);
      void fetchPlaylists(activeServer, { settings })
        .then((p) => setPlaylists(p))
        .catch((err) => setErrorBanner(err instanceof Error ? err.message : 'Unable to load playlists from Navidrome.'))
        .finally(() => setLoading(false));
    } else if (section === 'genres') {
      setLoading(true);
      setErrorBanner(null);
      void Promise.all([fetchGenres(activeServer, { settings }), fetchMusicFolders(activeServer, { settings })])
        .then(([g, f]) => {
          setGenres(g);
          setFolders(f);
        })
        .catch((err) => setErrorBanner(err instanceof Error ? err.message : 'Unable to load genres from Navidrome.'))
        .finally(() => setLoading(false));
    } else if (section === 'favorites') {
      setLoading(true);
      setErrorBanner(null);
      void fetchStarred(activeServer, { settings })
        .then((s) => {
          setStarred(s);
          void resolveCoversBatch(s.albums.map((a) => a.coverArt));
        })
        .catch((err) => setErrorBanner(err instanceof Error ? err.message : 'Unable to load favorites from Navidrome.'))
        .finally(() => setLoading(false));
    } else if (section === 'downloads' || section === 'history') {
      void refreshOfflineAndHistory();
    }
  }, [section, activeServer?.id, albumCategory, selectedGenre]);

  // Debounced live library search with AbortController cancellation
  useEffect(() => {
    const q = searchQuery.trim();
    if (!q || !activeServer) {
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
            void resolveCoversBatch(res.albums.map((a) => a.coverArt));
          }
        })
        .finally(() => {
          if (!ctrl.signal.aborted) setSearching(false);
        });
    }, 260);
    return () => window.clearTimeout(timer);
  }, [searchQuery, activeServer?.id]);

  const offlineTrackIdSet = useMemo(() => new Set(offlineRecords.map((r) => r.trackId)), [offlineRecords]);

  const openAlbum = async (albumId: string) => {
    if (!activeServer) return;
    setLoading(true);
    try {
      const detail = await fetchAlbumDetail(activeServer, albumId, { settings });
      if (detail) {
        setSelectedAlbum(detail);
        setSelectedArtist(null);
        setSelectedPlaylist(null);
        void resolveCoversBatch([detail.coverArt]);
      }
    } finally {
      setLoading(false);
    }
  };

  const openArtist = async (artistId: string) => {
    if (!activeServer) return;
    setLoading(true);
    try {
      const detail = await fetchArtistDetail(activeServer, artistId, { settings });
      if (detail) {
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
        setSelectedAlbum(null);
        setSelectedArtist(null);
      }
    } finally {
      setLoading(false);
    }
  };

  const runSmartPlaylist = async (kind: SmartPlaylistKind) => {
    if (!activeServer) return;
    setLoading(true);
    try {
      const def = SMART_PLAYLIST_CATALOG.find((x) => x.id === kind)!;
      let tracks: NavidromeTrack[] = [];
      if (kind === 'random_album_discovery') {
        const rand = await fetchAlbumList(activeServer, 'random', { size: 1, settings });
        if (rand[0]) {
          const full = await fetchAlbumDetail(activeServer, rand[0].id, { settings });
          tracks = full?.songs ?? [];
        }
      } else if (kind === 'decade_90s' || kind === 'decade_2000s') {
        tracks = await fetchRandomSongs(activeServer, {
          size: 50,
          fromYear: kind === 'decade_90s' ? 1990 : 2000,
          toYear: kind === 'decade_90s' ? 1999 : 2009,
          settings,
        });
      } else {
        const [pool, favs] = await Promise.all([
          fetchRandomSongs(activeServer, { size: 120, settings }),
          fetchStarred(activeServer, { settings }),
        ]);
        const mergedMap = new Map<string, NavidromeTrack>();
        for (const t of [...favs.songs, ...pool]) mergedMap.set(t.id, t);
        tracks = filterSmartPlaylistFromPool(kind, Array.from(mergedMap.values()));
      }
      setSmartTracks({
        title: `${def.emoji} ${def.name}`,
        basis: def.matchBasis === 'metadata_and_history' ? 'Metadata & Listening History Rule' : 'Server Recommendation API',
        tracks,
      });
    } finally {
      setLoading(false);
    }
  };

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
    void refreshOfflineAndHistory();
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
    void refreshOfflineAndHistory();
  };

  const renderAlbumGrid = (albums: NavidromeAlbum[], emptyMsg: string) => {
    if (!albums.length) return <p className="dp-muted">{emptyMsg}</p>;
    return (
      <div className={`dp-music-grid ${musicCfg.libraryViewStyle === 'compact' ? 'density-compact' : ''}`}>
        {albums.map((album, idx) => (
          <button
            key={`${album.id}_${idx}`}
            type="button"
            className={`dp-music-album-card ${idx >= 8 ? 'dp-music-card-deferred' : ''}`}
            onClick={() => void openAlbum(album.id)}
          >
            <div className="dp-music-art-box">
              {album.coverArt && coverUrls[album.coverArt] ? (
                <img src={coverUrls[album.coverArt]} alt={`${album.name} artwork`} loading="lazy" />
              ) : (
                <Disc3 size={34} />
              )}
            </div>
            <strong style={{ fontSize: '0.88rem', lineHeight: 1.25 }}>{album.name}</strong>
            <span className="dp-muted" style={{ fontSize: '0.78rem' }}>
              {album.artist}
              {album.year ? ` · ${album.year}` : ''}
            </span>
          </button>
        ))}
      </div>
    );
  };

  const renderTrackList = (tracks: NavidromeTrack[], playlistId?: string) => {
    if (!tracks.length) return <p className="dp-muted">No tracks found.</p>;
    return (
      <div className="dp-stack" style={{ gap: '0.25rem' }}>
        {tracks.map((t, i) => {
          const isCurrent = snap.currentTrack?.id === t.id;
          const isOffline = offlineTrackIdSet.has(t.id);
          return (
            <div key={`${t.id}_${i}`} className={`dp-music-track-row ${isCurrent ? 'is-playing' : ''} ${i >= 12 ? 'dp-music-track-row-deferred' : ''}`}>
              <button
                type="button"
                className="dp-music-icon-btn"
                aria-label={isCurrent && snap.playing ? `Pause ${t.title}` : `Play ${t.title}`}
                onClick={() => {
                  if (isCurrent) void musicPlayer.togglePlayPause();
                  else void musicPlayer.playQueue(tracks, i, true);
                }}
              >
                {isCurrent && snap.playing ? <Pause size={15} /> : <Play size={15} />}
              </button>
              <div style={{ flex: 1, minWidth: 160 }}>
                <div style={{ fontWeight: isCurrent ? 700 : 600, fontSize: '0.9rem' }}>
                  {t.track ? `${t.track}. ` : ''}
                  {t.title}
                </div>
                <div className="dp-muted" style={{ fontSize: '0.78rem' }}>
                  {t.artist} · {t.album}
                  {musicCfg.libraryViewStyle === 'detailed' && t.suffix ? ` · ${t.suffix.toUpperCase()} ${t.bitRate || ''}kbps` : ''}
                </div>
              </div>
              <span className="dp-muted" style={{ fontSize: '0.78rem' }}>{fmtDur(t.durationSec)}</span>
              {isOffline && (
                <span className="dp-badge" title="Verified offline file">
                  <CheckCircle2 size={12} /> Offline
                </span>
              )}
              <button type="button" className="dp-btn dp-btn-sm" title="Play Next" onClick={() => { musicPlayer.playNext(t); pushToast(`Queued "${t.title}" next`); }}>
                Next
              </button>
              <button type="button" className="dp-btn dp-btn-sm" title="Add to Queue" onClick={() => { musicPlayer.addToQueue(t); pushToast(`Added "${t.title}" to queue`); }}>
                +Q
              </button>
              {activeServer && (
                <>
                  <button
                    type="button"
                    className="dp-btn dp-btn-sm"
                    aria-label={t.starred ? 'Remove favorite' : 'Favorite track'}
                    onClick={() => void toggleTrackStar(activeServer, t.id, !t.starred, { settings }).then(() => pushToast(t.starred ? 'Removed favorite' : 'Favorited!'))}
                  >
                    <Heart size={13} fill={t.starred ? 'currentColor' : 'none'} />
                  </button>
                  <button type="button" className="dp-btn dp-btn-sm" aria-label="Download offline" onClick={() => void handleDownloadTrack(t, playlistId)}>
                    <Download size={13} />
                  </button>
                </>
              )}
            </div>
          );
        })}
      </div>
    );
  };

  // Listening analytics summary
  const analytics = useMemo(() => {
    const totalSec = historyEntries.reduce((s, h) => s + (h.listenedSec || h.durationSec || 0), 0);
    const byArtist = new Map<string, number>();
    const byGenre = new Map<string, number>();
    for (const h of historyEntries) {
      byArtist.set(h.artist, (byArtist.get(h.artist) ?? 0) + 1);
      if (h.genre) byGenre.set(h.genre, (byGenre.get(h.genre) ?? 0) + 1);
    }
    const topArtists = Array.from(byArtist.entries()).sort((a, b) => b[1] - a[1]).slice(0, 6);
    const topGenres = Array.from(byGenre.entries()).sort((a, b) => b[1] - a[1]).slice(0, 6);
    return { totalMin: Math.round(totalSec / 60), plays: historyEntries.length, topArtists, topGenres };
  }, [historyEntries]);

  return (
    <div className="dp-music-shell">
      <div className="dp-music-hero">
        <div>
          <h1 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: '0.5rem', textWrap: 'balance' }}>
            <Music2 size={24} /> Planaday Music
          </h1>
          <div className="dp-muted" style={{ fontSize: '0.84rem', marginTop: '0.2rem' }}>
            {activeServer
              ? `${activeServer.name} (${activeServer.username}) · ${getStreamQualityParams(musicCfg.streamQuality).label}`
              : 'Connect your self-hosted Navidrome server or play offline downloads'}
          </div>
        </div>

        <div className="dp-row" style={{ flexWrap: 'wrap', gap: '0.4rem' }}>
          {offlineRecords.length > 0 && (
            <button
              type="button"
              className="dp-btn dp-btn-sm"
              onClick={() => void musicPlayer.playQueue(offlineRecords.map((r) => r.track), 0, true)}
            >
              <WifiOff size={14} /> Play Offline ({offlineRecords.length})
            </button>
          )}
          <button
            type="button"
            className="dp-btn dp-btn-sm"
            onClick={() => patchMusic({ layoutMode: musicCfg.layoutMode === 'simple' ? 'advanced' : 'simple' })}
          >
            Layout: {musicCfg.layoutMode === 'simple' ? 'Simple' : 'Advanced'}
          </button>
          {snap.currentTrack && (
            <button type="button" className="dp-btn dp-btn-sm primary" onClick={() => musicPlayer.setNowPlayingOpen(true)}>
              Now Playing
            </button>
          )}
        </div>
      </div>

      {!entitled && (
        <div className="dp-banner" role="status">
          <span>
            Navidrome Music Player is an optional <strong>Planaday Pro</strong> module (self-hosted & founder licenses include full access; users connect their own Navidrome server). Existing offline metadata stays readable.
          </span>
        </div>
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
            <Search size={15} style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', opacity: 0.6 }} />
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
              onChange={(e) => patchMusic({ activeServerId: e.target.value })}
            >
              {profileServers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.username})
                </option>
              ))}
            </select>
          )}
          <div className="dp-row" style={{ gap: '0.25rem' }}>
            <button
              type="button"
              className={`dp-btn dp-btn-sm ${musicCfg.libraryViewStyle === 'grid' ? 'primary' : ''}`}
              aria-label="Grid layout"
              onClick={() => patchMusic({ libraryViewStyle: 'grid' })}
            >
              <LayoutGrid size={14} />
            </button>
            <button
              type="button"
              className={`dp-btn dp-btn-sm ${musicCfg.libraryViewStyle === 'list' ? 'primary' : ''}`}
              aria-label="List layout"
              onClick={() => patchMusic({ libraryViewStyle: 'list' })}
            >
              <List size={14} />
            </button>
            <button
              type="button"
              className={`dp-btn dp-btn-sm ${musicCfg.libraryViewStyle === 'detailed' ? 'primary' : ''}`}
              aria-label="Detailed technical layout"
              onClick={() => patchMusic({ libraryViewStyle: 'detailed' })}
            >
              <Sliders size={14} />
            </button>
          </div>
        </div>

        <div className="dp-music-tabs" role="tablist" aria-label="Music library sections">
          {(
            [
              ['discover', 'Discover', <Compass key="d" size={14} />],
              ['albums', 'Albums', <Disc3 key="al" size={14} />],
              ['artists', 'Artists', <User key="ar" size={14} />],
              ['playlists', 'Playlists & Smart', <ListMusic key="pl" size={14} />],
              ...(musicCfg.layoutMode === 'advanced' ? [['genres', 'Genres & Folders', <Folder key="g" size={14} />] as const] : []),
              ['favorites', 'Favorites', <Heart key="f" size={14} />],
              ...(musicCfg.layoutMode === 'advanced' ? [['history', 'History & Stats', <History key="h" size={14} />] as const] : []),
              ['downloads', `Offline (${offlineRecords.length})`, <Download key="dl" size={14} />],
              ['servers', 'Servers & Audio', <Server key="sv" size={14} />],
            ] as Array<[MusicSection, string, React.ReactNode]>
          ).map(([id, label, icon]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={section === id}
              className={`dp-btn dp-btn-sm ${section === id ? 'primary' : ''}`}
              onClick={() => {
                setSection(id);
                setSelectedAlbum(null);
                setSelectedArtist(null);
                setSelectedPlaylist(null);
              }}
            >
              {icon} {label}
            </button>
          ))}
        </div>
      </div>

      {/* Live Search Results */}
      {searchQuery.trim() && (
        <div className="dp-card dp-stack">
          <div className="dp-row-between">
            <strong>Search Results for "{searchQuery.trim()}"</strong>
            {searching && <span className="dp-muted">Searching…</span>}
          </div>
          {searchResults && (
            <>
              {searchResults.artists.length > 0 && (
                <div className="dp-row" style={{ flexWrap: 'wrap', gap: '0.4rem' }}>
                  {searchResults.artists.slice(0, 8).map((ar) => (
                    <button key={ar.id} type="button" className="dp-btn dp-btn-sm" onClick={() => void openArtist(ar.id)}>
                      <Mic2 size={13} /> {ar.name}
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
              <div className="dp-music-art-box" style={{ width: 96, height: 96 }}>
                {selectedAlbum.coverArt && coverUrls[selectedAlbum.coverArt] ? (
                  <img src={coverUrls[selectedAlbum.coverArt]} alt={selectedAlbum.name} />
                ) : (
                  <Disc3 size={36} />
                )}
              </div>
              <div>
                <h2 style={{ margin: 0 }}>{selectedAlbum.name}</h2>
                <div className="dp-muted">
                  {selectedAlbum.artist} · {selectedAlbum.songCount} tracks · {fmtDur(selectedAlbum.durationSec)}
                  {selectedAlbum.year ? ` · ${selectedAlbum.year}` : ''}
                </div>
                <div className="dp-row" style={{ gap: '0.4rem', marginTop: '0.5rem', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="dp-btn dp-btn-sm primary"
                    onClick={() => selectedAlbum.songs && void musicPlayer.playQueue(selectedAlbum.songs, 0, true)}
                  >
                    <Play size={14} /> Play Album
                  </button>
                  <button
                    type="button"
                    className="dp-btn dp-btn-sm"
                    onClick={() => {
                      if (!selectedAlbum.songs?.length) return;
                      const shuffled = [...selectedAlbum.songs].sort(() => Math.random() - 0.5);
                      void musicPlayer.playQueue(shuffled, 0, true);
                    }}
                  >
                    <Shuffle size={14} /> Shuffle
                  </button>
                  <button
                    type="button"
                    className="dp-btn dp-btn-sm"
                    onClick={() => selectedAlbum.songs && void handleDownloadCollection(selectedAlbum.songs, selectedAlbum.name)}
                  >
                    <Download size={14} /> Download Album Offline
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
          <div className="dp-row-between">
            <div>
              <h2 style={{ margin: 0 }}>{selectedArtist.name}</h2>
              {selectedArtist.biography && <p className="dp-muted" style={{ fontSize: '0.84rem', maxWidth: 680 }}>{selectedArtist.biography.slice(0, 320)}</p>}
            </div>
            <div className="dp-row" style={{ gap: '0.4rem' }}>
              {activeServer && (
                <button
                  type="button"
                  className="dp-btn dp-btn-sm"
                  onClick={async () => {
                    const sim = await fetchSimilarSongs(activeServer, selectedArtist.id, 25, { settings });
                    if (sim.length) {
                      void musicPlayer.playQueue(sim, 0, true);
                      pushToast(`Playing ${sim.length} similar tracks via Navidrome recommendations`);
                    } else {
                      pushToast('Server returned no similar tracks for this artist.');
                    }
                  }}
                >
                  <Sparkles size={14} /> Artist Radio
                </button>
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
            <div className="dp-row" style={{ gap: '0.4rem', flexWrap: 'wrap' }}>
              <button
                type="button"
                className="dp-btn dp-btn-sm primary"
                onClick={() => selectedPlaylist.entries && void musicPlayer.playQueue(selectedPlaylist.entries, 0, true)}
              >
                <Play size={14} /> Play Playlist
              </button>
              <button
                type="button"
                className="dp-btn dp-btn-sm"
                onClick={() =>
                  selectedPlaylist.entries &&
                  void handleDownloadCollection(selectedPlaylist.entries, selectedPlaylist.name, selectedPlaylist.id)
                }
              >
                <Download size={14} /> Download Playlist Offline
              </button>
              <button
                type="button"
                className="dp-btn dp-btn-sm"
                onClick={() => {
                  patchMusic({ pomodoroPlaylistId: selectedPlaylist.id });
                  pushToast(`Set "${selectedPlaylist.name}" as Pomodoro Focus Playlist!`);
                }}
              >
                Set as Pomodoro Playlist
              </button>
              <button type="button" className="dp-btn dp-btn-sm" onClick={() => setSelectedPlaylist(null)}>
                Back
              </button>
            </div>
          </div>
          {renderTrackList(selectedPlaylist.entries ?? [], selectedPlaylist.id)}
        </div>
      )}

      {/* Main Section Panels */}
      {!selectedAlbum && !selectedArtist && !selectedPlaylist && section === 'discover' && (
        <div className="dp-stack" style={{ gap: '1rem' }}>
          {!activeServer ? (
            <div className="dp-card dp-stack">
              <strong>Connect your Navidrome Server</strong>
              <p className="dp-muted">
                Mount your TrueNAS library read-only with <code>docker-compose.navidrome.yml</code>, then add your server in the <strong>Servers & Audio</strong> tab.
              </p>
              <button type="button" className="dp-btn primary" onClick={() => setSection('servers')}>
                Configure Navidrome Server
              </button>
            </div>
          ) : (
            <>
              <div className="dp-card dp-stack">
                <div className="dp-row-between">
                  <strong>Recently Played</strong>
                  <button type="button" className="dp-btn dp-btn-sm" onClick={() => void loadDiscover()} disabled={loading}>
                    <RefreshCw size={13} /> Refresh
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

      {!selectedAlbum && section === 'albums' && (
        <div className="dp-card dp-stack">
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
              <div className="dp-row" style={{ gap: '0.35rem' }}>
                <input type="number" className="dp-input" style={{ width: 88 }} value={yearFrom} onChange={(e) => setYearFrom(Number(e.target.value))} />
                <span>to</span>
                <input type="number" className="dp-input" style={{ width: 88 }} value={yearTo} onChange={(e) => setYearTo(Number(e.target.value))} />
                <button type="button" className="dp-btn dp-btn-sm" onClick={() => void loadAlbumsPage(true)}>
                  Apply
                </button>
              </div>
            )}
          </div>
          {renderAlbumGrid(albumsList, loading ? 'Loading albums…' : 'No albums loaded.')}
          {albumsList.length >= 40 && (
            <button type="button" className="dp-btn" onClick={() => void loadAlbumsPage(false)} disabled={loading}>
              Load More Albums
            </button>
          )}
        </div>
      )}

      {!selectedArtist && section === 'artists' && (
        <div className="dp-card dp-stack">
          <strong>Artists & Album Artists ({artistsList.length})</strong>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))', gap: '0.5rem' }}>
            {artistsList.map((ar, idx) => (
              <button
                key={ar.id}
                type="button"
                className={`dp-btn ${idx >= 24 ? 'dp-music-track-row-deferred' : ''}`}
                style={{ justifyContent: 'space-between' }}
                onClick={() => void openArtist(ar.id)}
              >
                <span>{ar.name}</span>
                <span className="dp-muted" style={{ fontSize: '0.76rem' }}>{ar.albumCount ?? 0}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {!selectedPlaylist && section === 'playlists' && (
        <div className="dp-stack" style={{ gap: '1rem' }}>
          <div className="dp-card dp-stack">
            <div className="dp-row-between">
              <strong>Your Navidrome Playlists ({playlists.length})</strong>
              {activeServer && (
                <div className="dp-row" style={{ gap: '0.35rem' }}>
                  <input
                    className="dp-input"
                    placeholder="New playlist name…"
                    value={newPlaylistName}
                    onChange={(e) => setNewPlaylistName(e.target.value)}
                  />
                  <button
                    type="button"
                    className="dp-btn dp-btn-sm primary"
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
                    <Plus size={14} /> Create
                  </button>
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
                      <ListMusic size={14} /> <strong>{pl.name}</strong>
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
                        <Trash2 size={13} />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="dp-card dp-stack">
            <strong>Smart Playlists (Metadata & Listening History Rules)</strong>
            <p className="dp-muted" style={{ fontSize: '0.8rem', margin: 0 }}>
              Built from Navidrome tags, ratings, play counts, release years, and dates — clearly distinguished from audio-waveform similarity.
            </p>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: '0.5rem' }}>
              {SMART_PLAYLIST_CATALOG.map((sp) => (
                <button
                  key={sp.id}
                  type="button"
                  className="dp-card"
                  style={{ textAlign: 'left', cursor: 'pointer', padding: '0.65rem' }}
                  onClick={() => void runSmartPlaylist(sp.id)}
                >
                  <strong>
                    {sp.emoji} {sp.name}
                  </strong>
                  <div className="dp-muted" style={{ fontSize: '0.76rem', marginTop: '0.2rem' }}>{sp.description}</div>
                </button>
              ))}
            </div>
            {smartTracks && (
              <div className="dp-stack" style={{ marginTop: '0.75rem' }}>
                <div className="dp-row-between">
                  <div>
                    <strong>{smartTracks.title}</strong> <span className="dp-badge">{smartTracks.basis}</span>
                  </div>
                  {smartTracks.tracks.length > 0 && (
                    <button type="button" className="dp-btn dp-btn-sm primary" onClick={() => void musicPlayer.playQueue(smartTracks.tracks, 0, true)}>
                      <Play size={13} /> Play All ({smartTracks.tracks.length})
                    </button>
                  )}
                </div>
                {renderTrackList(smartTracks.tracks)}
              </div>
            )}
          </div>
        </div>
      )}

      {section === 'genres' && (
        <div className="dp-stack" style={{ gap: '1rem' }}>
          <div className="dp-card dp-stack">
            <strong>Genres ({genres.length})</strong>
            <div className="dp-row" style={{ flexWrap: 'wrap', gap: '0.4rem' }}>
              {genres.map((g) => (
                <button
                  key={g.name}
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
                    <Folder size={13} /> {f.name}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {section === 'favorites' && (
        <div className="dp-card dp-stack">
          <div className="dp-row-between">
            <strong>Starred Favorites ({starred.songs.length} songs · {starred.albums.length} albums)</strong>
            {starred.songs.length > 0 && (
              <div className="dp-row" style={{ gap: '0.35rem' }}>
                <button type="button" className="dp-btn dp-btn-sm primary" onClick={() => void musicPlayer.playQueue(starred.songs, 0, true)}>
                  <Play size={13} /> Play Favorites
                </button>
                <button type="button" className="dp-btn dp-btn-sm" onClick={() => void handleDownloadCollection(starred.songs, 'Favorites')}>
                  <Download size={13} /> Download All Favorites
                </button>
              </div>
            )}
          </div>
          {starred.albums.length > 0 && renderAlbumGrid(starred.albums, '')}
          {renderTrackList(starred.songs)}
        </div>
      )}

      {section === 'history' && (
        <div className="dp-card dp-stack">
          <strong>Listening History & Personal Stats ({analytics.plays} plays · {analytics.totalMin} min)</strong>
          <div className="dp-row" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
            {analytics.topArtists.map(([artist, count]) => (
              <span key={artist} className="dp-badge">
                {artist}: {count} plays
              </span>
            ))}
          </div>
          <div className="dp-stack" style={{ gap: '0.3rem', maxHeight: 420, overflowY: 'auto' }}>
            {historyEntries.map((h) => (
              <div key={h.id} className="dp-row-between" style={{ padding: '0.35rem 0.5rem', borderBottom: '1px solid var(--dp-border)' }}>
                <div>
                  <strong>{h.title}</strong> · <span className="dp-muted">{h.artist}</span>
                </div>
                <span className="dp-muted" style={{ fontSize: '0.75rem' }}>{new Date(h.playedAt).toLocaleString()}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {section === 'downloads' && (
        <div className="dp-card dp-stack">
          <div className="dp-row-between" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
            <div>
              <strong>Offline Music Downloads ({offlineUsage.count} verified tracks)</strong>
              <div className="dp-muted" style={{ fontSize: '0.8rem' }}>
                Used: {fmtBytes(offlineUsage.usedBytes)} / {musicCfg.maxOfflineStorageMb} MB · Backend: {offlineUsage.backend} (excluded from Planaday backups & sync!)
              </div>
            </div>
            <div className="dp-row" style={{ gap: '0.4rem', flexWrap: 'wrap' }}>
              {offlineRecords.length > 0 && (
                <>
                  <button
                    type="button"
                    className="dp-btn dp-btn-sm primary"
                    onClick={() => void musicPlayer.playQueue(offlineRecords.map((r) => r.track), 0, true)}
                  >
                    <Play size={13} /> Play All Offline
                  </button>
                  <button
                    type="button"
                    className="dp-btn dp-btn-sm"
                    onClick={async () => {
                      await offlineMusicManager.clearAllProfileDownloads(profileScope);
                      void refreshOfflineAndHistory();
                      pushToast('Cleared all offline music files for this profile.');
                    }}
                  >
                    <Trash2 size={13} /> Clear Profile Downloads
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
            <label className="dp-row" style={{ gap: '0.35rem' }}>
              Storage Cap (MB):
              <input
                type="number"
                className="dp-input"
                style={{ width: 96 }}
                min={128}
                max={65536}
                value={musicCfg.maxOfflineStorageMb}
                onChange={(e) => patchMusic({ maxOfflineStorageMb: Math.max(128, Number(e.target.value) || 2048) })}
              />
            </label>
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

          {offlineRecords.length === 0 ? (
            <p className="dp-muted">
              No downloaded songs yet for this profile. Click the Download icon on any song, album, playlist, or Favorites to make it playable in airplane mode!
            </p>
          ) : (
            <div className="dp-stack" style={{ gap: '0.3rem' }}>
              {offlineRecords.map((rec, idx) => (
                <div key={rec.key} className="dp-music-track-row">
                  <button
                    type="button"
                    className="dp-music-icon-btn"
                    aria-label={`Play offline track ${rec.track.title}`}
                    onClick={() => void musicPlayer.playQueue(offlineRecords.map((x) => x.track), idx, true)}
                  >
                    <Play size={14} />
                  </button>
                  <div style={{ flex: 1 }}>
                    <strong>{rec.track.title}</strong>
                    <div className="dp-muted" style={{ fontSize: '0.78rem' }}>
                      {rec.track.artist} · {rec.track.album} · {fmtBytes(rec.sizeBytes)} · {rec.quality}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="dp-btn dp-btn-sm"
                    aria-label={`Remove offline track ${rec.track.title}`}
                    onClick={async () => {
                      await offlineMusicManager.removeDownloadedTrack(profileScope, rec.serverId, rec.trackId);
                      void refreshOfflineAndHistory();
                    }}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {section === 'servers' && (
        <div className="dp-stack" style={{ gap: '1rem' }}>
          <form className="dp-card dp-stack" onSubmit={(e) => void handleSaveServer(e)}>
            <strong>Connect Navidrome / OpenSubsonic Server</strong>
            <p className="dp-muted" style={{ fontSize: '0.8rem', margin: 0 }}>
              Passwords are encrypted on-device with Web Crypto AES-GCM and NEVER included in backups, logs, or planner sync payloads. Each family profile can connect its own Navidrome account!
            </p>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '0.6rem' }}>
              <label className="dp-stack" style={{ gap: '0.2rem' }}>
                <span>Server Label</span>
                <input className="dp-input" value={srvName} onChange={(e) => setSrvName(e.target.value)} required />
              </label>
              <label className="dp-stack" style={{ gap: '0.2rem' }}>
                <span>Primary Local URL (LAN)</span>
                <input className="dp-input" value={srvLocalUrl} onChange={(e) => setSrvLocalUrl(e.target.value)} placeholder="http://192.168.88.31:4533" />
              </label>
              <label className="dp-stack" style={{ gap: '0.2rem' }}>
                <span>Remote / Tailscale Fallback URL</span>
                <input className="dp-input" value={srvRemoteUrl} onChange={(e) => setSrvRemoteUrl(e.target.value)} placeholder="http://100.96.52.82:4533 or https://..." />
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
              Route browser requests through authenticated Planaday Docker proxy (prevents CORS & keeps credentials out of media URLs)
            </label>
            <div className="dp-row" style={{ gap: '0.5rem', flexWrap: 'wrap' }}>
              <button type="submit" className="dp-btn primary" disabled={srvTesting}>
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
                      className={`dp-btn dp-btn-sm ${activeServer?.id === s.id ? 'primary' : ''}`}
                      onClick={() => patchMusic({ activeServerId: s.id })}
                    >
                      {activeServer?.id === s.id ? 'Active' : 'Use'}
                    </button>
                    <button
                      type="button"
                      className="dp-btn dp-btn-sm"
                      onClick={async () => {
                        await saveNavidromePassword(s.id, '');
                        const remaining = musicCfg.servers.filter((x) => x.id !== s.id);
                        patchMusic({ servers: remaining, activeServerId: remaining[0]?.id ?? null });
                        pushToast(`Removed server "${s.name}" and erased encrypted password.`);
                      }}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="dp-card dp-stack">
            <strong>Streaming Quality, Mini-Player & Scrobbling Preferences</strong>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '0.6rem' }}>
              <label className="dp-stack" style={{ gap: '0.2rem' }}>
                <span>Streaming Quality</span>
                <select
                  className="dp-input"
                  value={musicCfg.streamQuality}
                  onChange={(e) => patchMusic({ streamQuality: e.target.value as MusicStreamQuality })}
                >
                  <option value="original">Original Quality (Direct FLAC/MP3/ALAC/Opus)</option>
                  <option value="high_320">High (320 kbps MP3)</option>
                  <option value="balanced_192">Balanced (192 kbps MP3)</option>
                  <option value="saver_128">Data Saver (128 kbps MP3)</option>
                  <option value="opus_96">Mobile Bandwidth Saver (96 kbps Opus)</option>
                </select>
              </label>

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
                  <option value="hidden">Hidden (Music Tab Only)</option>
                </select>
              </label>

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
            </div>

            <div className="dp-row" style={{ flexWrap: 'wrap', gap: '0.85rem' }}>
              <label className="dp-row" style={{ gap: '0.35rem' }}>
                <input type="checkbox" checked={musicCfg.gaplessEnabled} onChange={(e) => patchMusic({ gaplessEnabled: e.target.checked })} />
                Gapless Playback
              </label>
              <label className="dp-row" style={{ gap: '0.35rem' }}>
                <input type="checkbox" checked={musicCfg.normalizeVolume} onChange={(e) => patchMusic({ normalizeVolume: e.target.checked })} />
                Volume Normalization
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
    </div>
  );
};
