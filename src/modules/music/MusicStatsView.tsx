import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  Award,
  Calendar,
  Download,
  History,
  ListPlus,
  Play,
  Plus,
  RotateCcw,
  Target,
  Trash2,
  TrendingDown,
  TrendingUp,
  Upload,
} from 'lucide-react';
import { useApp } from '../../core/AppContext';
import { IntegerInput } from '../../components/Common/Fields';
import { createId } from '../../core/db';
import {
  buildEntityRankings,
  buildListeningDashboardReport,
  computeListeningDiversity,
  describeMusicDeviceKey,
  deviceKeyMatchesFilter,
  exportListeningHistoryCsv,
  exportListeningStatsJson,
  getListeningDigestForDate,
  getLocalDateIso,
  groupEventsIntoSessions,
  importHistoricalListeningData,
  listLibraryGrowthSnapshots,
  musicAnalytics,
  type DateListeningDigest,
  type EntityRankingMetric,
  type EntityRankingRow,
  type ListeningDashboardReport,
} from '../../core/musicAnalytics';
import type { EnrichedLibraryTrack } from '../../core/musicCatalog';
import {
  createMusicDiscoveryGoal,
  evaluateMusicDiscoveryGoal,
  evaluateMusicMilestones,
  MUSIC_GOAL_TEMPLATES,
} from '../../core/musicPlaylistStats';
import { formatHalfStars, musicRatings } from '../../core/musicRatings';
import type { NavidromeTrack } from '../../core/navidrome';
import type { LibraryGrowthSnapshotRecord, MusicDeviceRecord, OfflineTrackRecord } from '../../core/offlineMusic';
import { getLocalInstallationIds } from '../../core/musicDeviceIdentity';
import { listKnownMusicDevices } from '../../core/musicSync';
import type {
  GoalPayload,
  LifeRecord,
  MusicConfig,
  MusicCustomMilestoneDef,
  MusicDiscoveryGoalConfig,
  NavidromeServerConfig,
} from '../../core/types';
import { MusicHeatmapsPanel } from './MusicHeatmapsPanel';
import { MusicWrappedPanel } from './MusicWrappedPanel';
import { MusicSyncPanel } from './MusicSyncPanel';
import { ArtistCreditControls, ArtistCreditEditor, useArtistCreditDefault, useArtistCreditRevision } from './MusicArtistCreditControls';
import { backfillArtistCredits, readArtistBackfill, type ArtistBackfillProgress } from '../../core/musicArtistAttribution';
import type { ArtistCreditPolicy, ArtistRoleView } from '../../core/musicArtistCredits';

const DEVICE_BUCKET_TOKENS = new Set(['this_device', 'legacy', 'external', 'unverified']);

interface MusicStatsViewProps {
  profileScope: string;
  musicCfg: MusicConfig;
  servers: NavidromeServerConfig[];
  enrichedTracks: EnrichedLibraryTrack[];
  offlineRecords: OfflineTrackRecord[];
  onPatchMusic: (patch: Partial<MusicConfig>) => void;
  onPlayTrackById: (serverId: string, trackId: string) => void;
  onPlayTracks: (tracks: NavidromeTrack[], label?: string) => void;
  onOpenPlaylistModal?: (tracks: NavidromeTrack[], defaultName?: string) => void;
  onOpenAlbum?: (albumId: string) => void;
  onOpenArtist?: (artistId: string, serverId: string) => void;
  onToast?: (msg: string) => void;
}

type StatsSubTab = 'overview' | 'heatmaps' | 'rankings' | 'wrapped' | 'sessions' | 'goals' | 'rating_history';

function downloadTextFile(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function fmtBytes(bytes: number): string {
  if (!bytes) return '0 MB';
  const mb = bytes / (1024 * 1024);
  return mb >= 1024 ? `${(mb / 1024).toFixed(2)} GB` : `${mb.toFixed(1)} MB`;
}

export const MusicStatsView: React.FC<MusicStatsViewProps> = ({
  profileScope,
  musicCfg,
  servers,
  enrichedTracks,
  offlineRecords,
  onPatchMusic,
  onPlayTrackById,
  onPlayTracks,
  onOpenPlaylistModal,
  onOpenAlbum,
  onOpenArtist,
  onToast,
}) => {
  const { records, pushToast, setActiveView } = useApp();
  const notify = onToast ?? ((m: string) => pushToast(m));
  const analyticsVer = useSyncExternalStore(musicAnalytics.subscribe, musicAnalytics.getVersion);
  const ratingsVer = useSyncExternalStore(musicRatings.subscribe, musicRatings.getVersion);
  const creditDefault = useArtistCreditDefault(profileScope);
  const creditRevision = useArtistCreditRevision();
  const [creditOverride, setCreditOverride] = useState<{ profileScope: string; policy: ArtistCreditPolicy }>();
  const creditPolicy = creditOverride?.profileScope === profileScope ? creditOverride.policy : creditDefault;
  const [creditRole, setCreditRole] = useState<ArtistRoleView>('combined');
  const [backfill, setBackfill] = useState<ArtistBackfillProgress>();
  const [reviewing, setReviewing] = useState(false);
  const reviewAbort = useRef<AbortController | null>(null);
  const [editTrack, setEditTrack] = useState<{ serverId: string; trackId: string }>();

  const [subTab, setSubTab] = useState<StatsSubTab>('overview');
  const [rangePreset, setRangePreset] = useState<'today' | '7d' | '30d' | '90d' | 'year' | 'all' | 'custom'>('all');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [serverFilter, setServerFilter] = useState('');
  const [modeFilter, setModeFilter] = useState<'all' | 'offline' | 'streamed'>('all');
  // Prompt 1.8: device filter (empty = All My Devices), persisted with the music settings.
  const [deviceFilter, setDeviceFilterState] = useState<string[]>(() => musicCfg.statsDeviceFilter ?? []);
  const [knownDevices, setKnownDevices] = useState<MusicDeviceRecord[]>([]);
  const setDeviceFilter = (next: string[]) => {
    setDeviceFilterState(next);
    onPatchMusic({ statsDeviceFilter: next });
  };
  const [report, setReport] = useState<ListeningDashboardReport | null>(null);
  const [allTimeReport, setAllTimeReport] = useState<ListeningDashboardReport | null>(null);
  const [growthSnaps, setGrowthSnaps] = useState<LibraryGrowthSnapshotRecord[]>([]);
  const [showDefinitions, setShowDefinitions] = useState(false);

  // Rankings state
  const [rankEntity, setRankEntity] = useState<'artist' | 'album' | 'genre'>('artist');
  const [rankMetric, setRankMetric] = useState<EntityRankingMetric>('totalListenedSec');
  const [inspectedRank, setInspectedRank] = useState<EntityRankingRow | null>(null);
  const [rankPage, setRankPage] = useState(0);

  // Calendar / Sessions state
  const [selectedCalDate, setSelectedCalDate] = useState(getLocalDateIso());
  const [dayDigest, setDayDigest] = useState<DateListeningDigest | null>(null);

  // Goals & Milestones forms
  const [newGoalTitle, setNewGoalTitle] = useState('');
  const [newGoalKind, setNewGoalKind] = useState<MusicDiscoveryGoalConfig['kind']>('new_songs');
  const [newGoalPeriod, setNewGoalPeriod] = useState<MusicDiscoveryGoalConfig['period']>('week');
  const [newGoalTarget, setNewGoalTarget] = useState(10);
  const [newGoalExtra, setNewGoalExtra] = useState('');
  const [newMsTitle, setNewMsTitle] = useState('');
  const [newMsMetric, setNewMsMetric] = useState<MusicCustomMilestoneDef['metric']>('hours');
  const [newMsTarget, setNewMsTarget] = useState(50);
  // Prompt 2.2: a target holding an invalid draft blocks its Create button.
  const [targetInvalid, setTargetInvalid] = useState<{ goal?: boolean; milestone?: boolean }>({});

  // Rating History state
  const [rhDir, setRhDir] = useState<'all' | 'increased' | 'decreased'>('all');

  // Historical Import state
  const [importFormat, setImportFormat] = useState<'planaday_json' | 'listenbrainz_json' | 'lastfm_csv' | 'spotify_json'>('planaday_json');

  const dateBounds = useMemo(() => {
    const now = new Date();
    const toDateIso = getLocalDateIso(now);
    if (rangePreset === 'all') return { fromDateIso: undefined, toDateIso: undefined };
    if (rangePreset === 'today') return { fromDateIso: toDateIso, toDateIso };
    if (rangePreset === 'custom') return { fromDateIso: customFrom || undefined, toDateIso: customTo || undefined };
    if (rangePreset === 'year') return { fromDateIso: `${now.getFullYear()}-01-01`, toDateIso };
    const days = rangePreset === '7d' ? 7 : rangePreset === '30d' ? 30 : 90;
    const from = new Date(now.getTime() - days * 86_400_000);
    return { fromDateIso: getLocalDateIso(from), toDateIso };
  }, [rangePreset, customFrom, customTo]);

  useEffect(() => {
    let alive = true;
    void buildListeningDashboardReport({
        profileScope,
        fromDateIso: dateBounds.fromDateIso,
        toDateIso: dateBounds.toDateIso,
        serverId: serverFilter || undefined,
        playbackMode: modeFilter,
        deviceIds: deviceFilter,
        artistPolicy: creditPolicy,
        artistRole: creditPolicy.mode === 'separate' ? creditRole : 'combined',
      }).then(async (r) => {
      if (!alive) return;
      setReport(r);
      const [allR, snaps, devices] = await Promise.all([
        buildListeningDashboardReport({ profileScope, artistAttribution: r.artistAttribution }),
        listLibraryGrowthSnapshots(profileScope, serverFilter || undefined),
        listKnownMusicDevices().catch(() => [] as MusicDeviceRecord[]),
      ]);
      if (alive) {
        setAllTimeReport(allR);
        setGrowthSnaps(snaps);
        setKnownDevices(devices);
      }
    }).catch(() => { if (alive) setReport(null); });
    return () => { alive = false; };
  }, [profileScope, dateBounds.fromDateIso, dateBounds.toDateIso, serverFilter, modeFilter, deviceFilter, analyticsVer, ratingsVer, creditPolicy, creditRole, creditRevision, enrichedTracks]);

  useEffect(() => {
    let alive = true;
    setBackfill(undefined);
    setReviewing(false);
    setEditTrack(undefined);
    void readArtistBackfill(profileScope).then((p) => { if (alive) setBackfill(p); });
    return () => { alive = false; reviewAbort.current?.abort(); };
  }, [profileScope]);

  const reviewHistory = () => {
    const controller = new AbortController();
    reviewAbort.current = controller;
    setReviewing(true);
    void backfillArtistCredits(profileScope, { signal: controller.signal, restart: backfill?.done, onProgress: (p) => {
      if (reviewAbort.current === controller) setBackfill(p);
    } }).catch(() => notify('Artist credit review could not save its progress.')).finally(() => {
      if (reviewAbort.current === controller) setReviewing(false);
    });
  };

  const localInstallationIds = getLocalInstallationIds();
  const deviceLabelMap = useMemo(() => new Map(knownDevices.map((d) => [d.deviceId, d])), [knownDevices]);
  const deviceOptions = useMemo(() => {
    const opts: Array<{ value: string; label: string }> = [{ value: 'this_device', label: 'This Device' }];
    const seen = new Set<string>();
    const keys = [...knownDevices.map((d) => d.deviceId), ...(allTimeReport?.byDevice ?? []).map((row) => row.key)];
    let hasLegacy = false;
    let hasExternal = false;
    let hasUnverified = false;
    for (const key of keys) {
      if (key.startsWith('legacy:')) { hasLegacy = true; continue; }
      if (key.startsWith('external:')) { hasExternal = true; continue; }
      if (key === 'unverified') { hasUnverified = true; continue; }
      if (seen.has(key) || localInstallationIds.includes(key)) continue;
      seen.add(key);
      opts.push({ value: key, label: describeMusicDeviceKey(key, deviceLabelMap, localInstallationIds) });
    }
    if (hasLegacy) opts.push({ value: 'legacy', label: 'Earlier history without device attribution' });
    if (hasExternal) opts.push({ value: 'external', label: 'Imported history' });
    if (hasUnverified) opts.push({ value: 'unverified', label: 'Unverified devices' });
    return opts;
  }, [knownDevices, allTimeReport, deviceLabelMap, localInstallationIds.join('|')]);
  const deviceFilterLabel = deviceFilter.length === 0
    ? 'All My Devices'
    : deviceFilter.length === 1
      ? deviceOptions.find((o) => o.value === deviceFilter[0])?.label ?? (DEVICE_BUCKET_TOKENS.has(deviceFilter[0]) ? deviceFilter[0] : describeMusicDeviceKey(deviceFilter[0], deviceLabelMap, localInstallationIds))
      : `${deviceFilter.length} devices`;
  const toggleDeviceFilter = (value: string) => {
    setDeviceFilter(deviceFilter.includes(value) ? deviceFilter.filter((v) => v !== value) : [...deviceFilter, value]);
  };

  useEffect(() => {
    if (subTab !== 'sessions' || !report) return;
    let alive = true;
    void getListeningDigestForDate(profileScope, selectedCalDate, deviceFilter, {
      artistAttribution: report.artistAttribution, serverId: serverFilter || undefined, playbackMode: modeFilter,
    }).then((d) => {
      if (alive) setDayDigest(d);
    });
    return () => { alive = false; };
  }, [subTab, profileScope, selectedCalDate, deviceFilter, ratingsVer, report, serverFilter, modeFilter]);

  const trackById = useMemo(() => {
    const m = new Map<string, NavidromeTrack>();
    for (const e of enrichedTracks) m.set(`${e.track.serverId}:${e.track.id}`, e.track);
    return m;
  }, [enrichedTracks]);

  const resolveEventsToTracks = (events: Array<{ serverId: string; trackId: string; title: string; artist: string; album: string; durationSec: number }>): NavidromeTrack[] =>
    events.map((ev) =>
      trackById.get(`${ev.serverId}:${ev.trackId}`) ?? {
        id: ev.trackId,
        serverId: ev.serverId,
        title: ev.title,
        artist: ev.artist,
        album: ev.album,
        durationSec: ev.durationSec || 0,
      }
    );

  const diversity = useMemo(() => (report ? computeListeningDiversity(report) : null), [report]);
  const rankings = useMemo(
    () =>
      report
        ? buildEntityRankings(report.events, profileScope, rankEntity, rankMetric, {
          catalogTracks: serverFilter ? enrichedTracks.filter((t) => t.track.serverId === serverFilter) : enrichedTracks,
          artistAttribution: report.artistAttribution, deviceIds: deviceFilter,
        })
        : [],
    [report, profileScope, rankEntity, rankMetric, enrichedTracks, serverFilter, deviceFilter]
  );
  useEffect(() => { setRankPage(0); setInspectedRank(null); }, [rankings]);
  const creditEvents = useMemo(() => {
    const map = new Map<string, { event: NonNullable<typeof report>['events'][number]; count: number }>();
    for (const e of report?.events ?? []) {
      const key = JSON.stringify([e.serverId, e.trackId]);
      const row = map.get(key);
      if (row) row.count++;
      else map.set(key, { event: e, count: 1 });
    }
    return map;
  }, [report]);
  const matchingEdit = editTrack && creditEvents.get(JSON.stringify([editTrack.serverId, editTrack.trackId]));
  const catalogEdit = editTrack && enrichedTracks.find((t) => t.track.serverId === editTrack.serverId && t.track.id === editTrack.trackId);
  const editableTrack = matchingEdit?.event ?? (catalogEdit ? { ...catalogEdit.track, trackId: catalogEdit.track.id } : undefined);
  const sessions = useMemo(() => (report ? groupEventsIntoSessions(report.events) : []), [report]);

  const ratingTimeline = useMemo(
    () =>
      musicRatings.getRatingHistoryTimeline(profileScope, {
        direction: rhDir,
        deviceMatches: deviceFilter.length ? (id) => deviceKeyMatchesFilter(id, deviceFilter, localInstallationIds) : undefined,
      }),
    [profileScope, rhDir, ratingsVer, deviceFilter, localInstallationIds.join('|')]
  );
  const ratingTrends = useMemo(() => musicRatings.getRatingTrends(profileScope), [profileScope, ratingsVer]);

  // Music Discovery Goals (integrated directly with Planaday's canonical `goal` records!)
  const musicGoalRecords = useMemo(
    () =>
      (records.filter((r) => r.type === 'goal' && !r.deletedAt && Boolean((r.payload as GoalPayload)?.musicGoal)) as Array<
        LifeRecord<GoalPayload>
      >),
    [records]
  );
  const evaluatedGoals = useMemo(() => {
    const allEvs = allTimeReport?.events ?? [];
    return musicGoalRecords
      .map((g) => evaluateMusicDiscoveryGoal(g, { profileScope, allEvents: allEvs, enrichedTracks, artistAttribution: allTimeReport?.artistAttribution }))
      .filter((x): x is NonNullable<typeof x> => Boolean(x));
  }, [musicGoalRecords, allTimeReport, profileScope, enrichedTracks, ratingsVer]);

  // Listening Milestones & Achievements
  const milestones = useMemo(
    () =>
      evaluateMusicMilestones({
        artistAttribution: allTimeReport?.artistAttribution,
        profileScope,
        allEvents: allTimeReport?.events ?? [],
        enrichedTracks,
        customMilestones: musicCfg.customMilestones,
      }),
    [profileScope, allTimeReport, enrichedTracks, musicCfg.customMilestones, ratingsVer]
  );

  // Audio Quality & Download Storage Analytics
  const libraryBreakdown = useMemo(() => {
    const formatCounts = new Map<string, number>();
    let totalLibSec = 0;
    let losslessCount = 0;
    for (const t of enrichedTracks) {
      totalLibSec += t.track.durationSec || 0;
      const fmt = (t.formatLower || 'other').toUpperCase();
      formatCounts.set(fmt, (formatCounts.get(fmt) ?? 0) + 1);
      if (['FLAC', 'ALAC', 'WAV', 'AIFF', 'DSF', 'WV'].includes(fmt)) losslessCount++;
    }
    const downloadBytes = offlineRecords.reduce((s, r) => s + (r.sizeBytes || 0), 0);
    return {
      totalTracks: enrichedTracks.length,
      losslessCount,
      losslessPct: enrichedTracks.length ? Math.round((losslessCount / enrichedTracks.length) * 1000) / 10 : 0,
      totalLibHours: totalLibSec / 3600,
      formats: Array.from(formatCounts.entries()).sort((a, b) => b[1] - a[1]),
      downloadCount: offlineRecords.length,
      downloadBytes,
      quotaBytes: (musicCfg.maxOfflineStorageMb || 2048) * 1024 * 1024,
    };
  }, [enrichedTracks, offlineRecords, musicCfg.maxOfflineStorageMb]);

  const handleImportHistoryFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const res = await importHistoricalListeningData(profileScope, text, importFormat, servers[0]?.id || 'imported_history');
    notify(`Imported ${res.importedCount} historical play(s) (${res.skippedDuplicates} duplicates skipped, ${res.errors} errors).`);
    e.target.value = '';
  };

  const handleCreateGoal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (targetInvalid.goal) return;
    const title = newGoalTitle.trim() || `Music Goal (${newGoalKind.replace(/_/g, ' ')})`;
    const cfg: MusicDiscoveryGoalConfig = {
      kind: newGoalKind,
      period: newGoalPeriod,
      targetCount: Math.max(1, newGoalTarget),
      targetGenre: newGoalKind === 'explore_genre' ? newGoalExtra.trim() || 'Rock' : undefined,
      targetArtistName: newGoalKind === 'complete_artist_discography' ? newGoalExtra.trim() : undefined,
      targetPlaylistName: newGoalKind === 'complete_playlist' ? newGoalExtra.trim() : undefined,
      autoTrack: true,
    };
    await createMusicDiscoveryGoal(title, cfg);
    setNewGoalTitle('');
    setNewGoalExtra('');
    notify(`Created Planaday Goal: "${title}" (visible in Goals & Music)`);
  };

  const handleAddCustomMilestone = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newMsTitle.trim() || targetInvalid.milestone) return;
    const next: MusicCustomMilestoneDef = {
      id: createId('cms'),
      title: newMsTitle.trim(),
      metric: newMsMetric,
      target: Math.max(1, newMsTarget),
      notify: true,
    };
    onPatchMusic({ customMilestones: [...(musicCfg.customMilestones ?? []), next] });
    setNewMsTitle('');
    notify(`Added custom milestone "${next.title}"`);
  };

  const handleDeleteCustomMilestone = (id: string) => {
    onPatchMusic({ customMilestones: (musicCfg.customMilestones ?? []).filter((m) => m.id !== id) });
  };

  const maxRatingBucket = Math.max(1, ...ratingTrends.distribution.map((d) => d.count));

  return (
    <div className="dp-stack" style={{ gap: '0.9rem' }}>
      {/* Header & Global Date/Server/Mode Filters */}
      <div className="dp-card dp-stack" style={{ gap: '0.65rem' }}>
        <div className="dp-row-between" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
          <div>
            <strong>Listening Analytics, Heatmaps, Rankings &amp; Music Wrapped</strong>
            <div className="dp-muted" style={{ fontSize: '0.78rem' }}>
              Single shared telemetry core across Desktop &amp; Android (pauses, buffering &amp; forward seeks excluded; unique song coverage capped at 100%).
            </div>
          </div>
          <div className="dp-row" style={{ gap: '0.3rem', flexWrap: 'wrap' }}>
            <button type="button" className="dp-btn dp-btn-sm" onClick={() => setShowDefinitions((v) => !v)}>
              {showDefinitions ? 'Hide Definitions' : 'Metric Definitions'}
            </button>
            <button
              type="button"
              className="dp-btn dp-btn-sm"
              disabled={!report}
              onClick={() => report && downloadTextFile(`planaday-music-history-${getLocalDateIso()}.csv`, exportListeningHistoryCsv(report.events, report.artistAttribution), 'text/csv;charset=utf-8')}
            >
              <Download size={13} /> CSV
            </button>
            <button
              type="button"
              className="dp-btn dp-btn-sm"
              disabled={!report}
              onClick={() => report && downloadTextFile(`planaday-music-stats-${getLocalDateIso()}.json`, exportListeningStatsJson(report), 'application/json')}
            >
              <Download size={13} /> JSON
            </button>
          </div>
        </div>

        <div className="dp-row" style={{ gap: '0.35rem', flexWrap: 'wrap', alignItems: 'center' }}>
          {([
            ['today', 'Daily'],
            ['7d', 'Weekly'],
            ['30d', 'Monthly'],
            ['90d', '90 Days'],
            ['year', 'Yearly'],
            ['all', 'Lifetime'],
            ['custom', 'Custom'],
          ] as const).map(([p, lbl]) => (
            <button key={p} type="button" className={`dp-btn dp-btn-sm ${rangePreset === p ? 'dp-btn-primary' : ''}`} onClick={() => setRangePreset(p)}>
              {lbl}
            </button>
          ))}
          {rangePreset === 'custom' && (
            <>
              <input type="date" className="dp-input" value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} aria-label="From date" />
              <span className="dp-muted">to</span>
              <input type="date" className="dp-input" value={customTo} onChange={(e) => setCustomTo(e.target.value)} aria-label="To date" />
            </>
          )}
          {servers.length > 1 && (
            <select className="dp-input dp-music-compact-select" value={serverFilter} onChange={(e) => setServerFilter(e.target.value)} aria-label="Filter by server">
              <option value="">All Servers</option>
              {servers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          )}
          <select className="dp-input dp-music-compact-select" value={modeFilter} onChange={(e) => setModeFilter(e.target.value as typeof modeFilter)} aria-label="Playback mode filter">
            <option value="all">Online + Offline</option>
            <option value="offline">Offline Only</option>
            <option value="streamed">Streamed Only</option>
          </select>
          <details className="dp-music-device-filter" style={{ position: 'relative' }}>
            <summary className="dp-btn dp-btn-sm" aria-label="Filter by device">Devices: {deviceFilterLabel}</summary>
            <div className="dp-card dp-stack" role="group" aria-label="Devices to include" style={{ position: 'absolute', zIndex: 20, gap: '0.3rem', minWidth: 240, marginTop: 4 }}>
              <label className="dp-row" style={{ gap: '0.35rem', fontSize: '0.8rem' }}>
                <input type="checkbox" checked={deviceFilter.length === 0} onChange={() => setDeviceFilter([])} />
                All My Devices
              </label>
              {deviceOptions.map((o) => (
                <label key={o.value} className="dp-row" style={{ gap: '0.35rem', fontSize: '0.8rem' }}>
                  <input type="checkbox" checked={deviceFilter.includes(o.value)} onChange={() => toggleDeviceFilter(o.value)} />
                  {o.label}
                </label>
              ))}
            </div>
          </details>
        </div>

        <ArtistCreditControls title="Artist credit / attribution" value={creditPolicy}
          onChange={(policy) => setCreditOverride({ profileScope, policy })} />
        <div className="dp-row" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
          {creditPolicy.mode === 'separate' && <label className="dp-field-inline">
            <span>Artist role</span>
            <select className="dp-input" value={creditRole} onChange={(e) => setCreditRole(e.target.value as ArtistRoleView)}>
              <option value="combined">Combined roles</option>
              <option value="primary">Main / Primary</option>
              <option value="featured">Featured / Guest</option>
              <option value="unknown">Unknown / Unresolved</option>
            </select>
          </label>}
          <button className="dp-btn dp-btn-sm" type="button" disabled={!creditOverride && creditRole === 'combined'} onClick={() => { setCreditOverride(undefined); setCreditRole('combined'); }}>Use Music Settings default</button>
        </div>
        <details>
          <summary>Artist credit diagnostics</summary>
          {report && <p>{report.artistDiagnostics.resolved} resolved and {report.artistDiagnostics.unresolved} unresolved listens in this view. {report.artistDiagnostics.corrected} use corrections.</p>}
          {backfill && <p role="status">History review v{backfill.version} · {backfill.resolved + backfill.unresolved} listens reviewed · {backfill.unresolved} unresolved · {backfill.corrected} corrected · {backfill.done ? 'Complete' : reviewing ? 'Reviewing' : 'Paused'}. {backfill.error}</p>}
          {reviewing
            ? <button type="button" className="dp-btn dp-btn-sm" onClick={() => reviewAbort.current?.abort()}>Pause history review</button>
            : <button type="button" className="dp-btn dp-btn-sm" onClick={reviewHistory}>{backfill?.done ? 'Review history again' : backfill ? 'Resume history review' : 'Review listening history'}</button>}
        </details>
        {editableTrack && report && (
          <ArtistCreditEditor key={JSON.stringify([editableTrack.serverId, editableTrack.trackId])} track={editableTrack}
            attribution={report.artistAttribution} profileScope={profileScope} matchingListens={matchingEdit?.count ?? 0} onClose={() => setEditTrack(undefined)} />
        )}
        {showDefinitions && (
          <div className="dp-muted" style={{ fontSize: '0.78rem', padding: '0.5rem 0.65rem', borderRadius: 8, background: 'var(--dp-surface-2)' }}>
            <strong>Metric Definitions:</strong> <em>Qualified Play</em> = a completed play, or listened &ge;{musicCfg.statsThresholds?.qualifiedPlayMinSec ?? 30}s or &ge;{musicCfg.statsThresholds?.qualifiedPlayMinPct ?? 50}% unique song coverage.{' '}
            <em>Completed Play</em> = &ge;{musicCfg.statsThresholds?.completedMinPct ?? 80}% unique coverage, or a natural finish with at least {Math.min(50, musicCfg.statsThresholds?.completedMinPct ?? 80)}% unique coverage. Automatic advances never count as skips.{' '}
            <em>Unique Song Coverage</em> merges disjoint audio segments so replays add listened time while unique coverage stays &le;100%.{' '}
            <em>Diversity</em> = normalized Shannon entropy (0–100%).
          </div>
        )}
      </div>

      {/* Single-Row Scrollable Analytics Sub-Tablist */}
      <div className="dp-music-tablist" role="tablist" aria-label="Music Analytics Sections">
        {([
          ['overview', 'Overview & Diversity'],
          ['heatmaps', 'Heatmaps'],
          ['rankings', 'Artist / Album / Genre Rankings'],
          ['wrapped', 'Music Wrapped'],
          ['sessions', 'Sessions & Calendar'],
          ['goals', `Goals & Milestones (${evaluatedGoals.length})`],
          ['rating_history', `Rating History (${ratingTimeline.length})`],
        ] as Array<[StatsSubTab, string]>).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={subTab === id}
            className="dp-music-tab"
            onClick={(e) => {
              setSubTab(id);
              e.currentTarget.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
            }}
          >
            {label}
          </button>
        ))}
      </div>

      {/* TAB 1: OVERVIEW, DIVERSITY, RATINGS DISTRIBUTION, QUALITY, STORAGE, GROWTH & IMPORT */}
      {subTab === 'overview' && report && (
        <div className="dp-stack" style={{ gap: '0.85rem' }}>
          <div className="dp-music-kpi-grid">
            <div className="dp-music-kpi"><span>Listening Time</span><strong>{report.totalHours.toFixed(1)}h ({Math.round(report.totalMinutes)}m)</strong></div>
            <div className="dp-music-kpi"><span>Qualified / Completed</span><strong>{report.qualifiedPlays} / {report.completedPlays}</strong></div>
            <div className="dp-music-kpi"><span>Avg Completion / Skip</span><strong>{report.avgCompletionPct.toFixed(0)}% / {report.skipPct.toFixed(1)}%</strong></div>
            <div className="dp-music-kpi"><span>Unique Songs / Artists</span><strong>{report.uniqueTracksPlayed} / {report.uniqueArtistsPlayed}</strong></div>
            <div className="dp-music-kpi"><span>Current / Longest Streak</span><strong>{report.currentStreakDays}d / {report.longestStreakDays}d</strong></div>
            <div className="dp-music-kpi"><span>Artist / Genre Diversity</span><strong>{diversity?.artistDiversityPct.toFixed(0)}% / {diversity?.genreDiversityPct.toFixed(0)}%</strong></div>
          </div>

          <MusicSyncPanel devices={knownDevices} notify={notify} />

          {report.byDevice.length > 0 && (
            <div className="dp-card dp-stack" style={{ gap: '0.45rem' }}>
              <strong>Listening by Device</strong>
              <div className="dp-music-table-scroll" role="region" aria-label="Listening by device" tabIndex={0}>
                <table className="dp-music-table">
                  <thead>
                    <tr>
                      <th scope="col">Device</th>
                      <th scope="col">Time</th>
                      <th scope="col">Plays</th>
                      <th scope="col">Completed</th>
                      <th scope="col">Unique Songs</th>
                      <th scope="col">Skip %</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.byDevice.map((row) => (
                      <tr key={row.key}>
                        <td>{describeMusicDeviceKey(row.key, deviceLabelMap, localInstallationIds)}</td>
                        <td>{(row.totalListenedSec / 60).toFixed(1)}m</td>
                        <td>{row.qualifiedPlays}</td>
                        <td>{row.completedPlays}</td>
                        <td>{row.uniqueTracks}</td>
                        <td>{row.skipPct.toFixed(1)}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Rating Distribution Chart (0.5★..10★) */}
          <div className="dp-card dp-stack" style={{ gap: '0.5rem' }}>
            <div className="dp-row-between">
              <strong>10-Star Rating Distribution ({ratingTrends.ratedCount} rated · Avg {(ratingTrends.avgHalfStars / 2).toFixed(2)}★)</strong>
            </div>
            <div className="dp-music-rating-bars" aria-label="Rating Distribution Chart">
              {ratingTrends.distribution.map((d) => (
                <div key={d.halfStars} className="dp-music-vbar-col" title={`${d.label}: ${d.count} songs`}>
                  <div className="dp-music-vbar-track">
                    <div className="dp-music-vbar-fill" style={{ height: `${Math.round((d.count / maxRatingBucket) * 100)}%` }} />
                  </div>
                  <span style={{ fontSize: '0.64rem' }}>{d.halfStars % 2 === 0 ? d.halfStars / 2 : ''}</span>
                </div>
              ))}
            </div>
          </div>

          {/* Audio Quality Breakdown & Download Storage Analytics */}
          <div className="dp-music-grid-2">
            <div className="dp-card dp-stack" style={{ gap: '0.45rem' }}>
              <strong>Audio Quality Breakdown ({libraryBreakdown.totalTracks.toLocaleString()} indexed)</strong>
              <div className="dp-muted" style={{ fontSize: '0.78rem' }}>
                Lossless: <strong>{libraryBreakdown.losslessCount.toLocaleString()}</strong> ({libraryBreakdown.losslessPct}%) · Total runtime: <strong>{libraryBreakdown.totalLibHours.toFixed(1)} hrs</strong>
              </div>
              {libraryBreakdown.formats.slice(0, 8).map(([fmt, cnt]) => (
                <div key={fmt} className="dp-row-between" style={{ fontSize: '0.8rem' }}>
                  <span>{fmt}</span>
                  <span>{cnt.toLocaleString()} ({libraryBreakdown.totalTracks ? Math.round((cnt / libraryBreakdown.totalTracks) * 100) : 0}%)</span>
                </div>
              ))}
            </div>

            <div className="dp-card dp-stack" style={{ gap: '0.45rem' }}>
              <strong>Offline Download Storage &amp; Library Growth</strong>
              <div className="dp-muted" style={{ fontSize: '0.78rem' }}>
                Downloaded: <strong>{libraryBreakdown.downloadCount} tracks</strong> · Using <strong>{fmtBytes(libraryBreakdown.downloadBytes)}</strong> of {fmtBytes(libraryBreakdown.quotaBytes)} cap
              </div>
              <div className="dp-music-progress-bar">
                <div style={{ width: `${Math.min(100, (libraryBreakdown.downloadBytes / Math.max(1, libraryBreakdown.quotaBytes)) * 100)}%` }} />
              </div>
              {growthSnaps.length > 0 ? (
                <div className="dp-stack" style={{ gap: '0.2rem', marginTop: '0.35rem' }}>
                  <strong style={{ fontSize: '0.8rem' }}>Library Growth History ({growthSnaps.length} snapshots)</strong>
                  {growthSnaps.slice(-5).map((sn) => (
                    <div key={sn.id} className="dp-row-between" style={{ fontSize: '0.75rem' }}>
                      <span>{sn.dateIso}</span>
                      <span>{sn.totalTracks} tracks · {sn.totalAlbums} albums · {sn.ratedCount} rated</span>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="dp-muted" style={{ fontSize: '0.76rem' }}>
                  Sync your catalog in Songs to record daily library growth snapshots automatically.
                </div>
              )}
            </div>
          </div>

          {/* Import Historical Listening Data */}
          <div className="dp-card dp-stack" style={{ gap: '0.5rem' }}>
            <div className="dp-row-between" style={{ flexWrap: 'wrap', gap: '0.4rem' }}>
              <div>
                <strong><Upload size={14} style={{ verticalAlign: '-2px' }} /> Import Historical Listening Data</strong>
                <div className="dp-muted" style={{ fontSize: '0.76rem' }}>
                  Safely imports external history (tagged as imported &amp; deduplicated — never invents Planaday milestones).
                </div>
              </div>
              <div className="dp-row" style={{ gap: '0.4rem', flexWrap: 'wrap' }}>
                <select className="dp-input" value={importFormat} onChange={(e) => setImportFormat(e.target.value as typeof importFormat)}>
                  <option value="planaday_json">Planaday Export JSON</option>
                  <option value="listenbrainz_json">ListenBrainz JSON</option>
                  <option value="lastfm_csv">Last.fm CSV</option>
                  <option value="spotify_json">Spotify Streaming History JSON</option>
                </select>
                <label className="dp-btn dp-btn-sm dp-btn-primary" style={{ cursor: 'pointer' }}>
                  <Upload size={13} /> Choose File
                  <input type="file" accept=".json,.csv" style={{ display: 'none' }} onChange={(e) => void handleImportHistoryFile(e)} />
                </label>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: INTERACTIVE LISTENING HEATMAPS */}
      {subTab === 'heatmaps' && (
        <MusicHeatmapsPanel
          events={report?.events ?? []}
          artistAttribution={report?.artistAttribution}
          onPlayTrackById={onPlayTrackById}
        />
      )}

      {/* TAB 3: CUSTOMIZABLE ARTIST, ALBUM & GENRE RANKINGS */}
      {subTab === 'rankings' && (
        <div className="dp-card dp-stack" style={{ gap: '0.75rem' }}>
          <div className="dp-row-between" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
            <div className="dp-row" style={{ gap: '0.3rem' }}>
              {(['artist', 'album', 'genre'] as const).map((et) => (
                <button key={et} type="button" className={`dp-btn dp-btn-sm ${rankEntity === et ? 'dp-btn-primary' : ''}`} onClick={() => { setRankEntity(et); setInspectedRank(null); }}>
                  {et === 'artist' ? 'Artists' : et === 'album' ? 'Albums' : 'Genres'}
                </button>
              ))}
            </div>
            <label className="dp-field-inline">
              <span>Rank By</span>
              <select className="dp-input" value={rankMetric} onChange={(e) => setRankMetric(e.target.value as EntityRankingMetric)}>
                <option value="totalListenedSec">Total Listening Time</option>
                <option value="qualifiedPlays">Qualified Plays</option>
                <option value="completedPlays">Completed Plays</option>
                <option value="avgRatingHalfStars">Average Rating (10★)</option>
                <option value="avgCompletionPct">Average Song Completion %</option>
                <option value="uniqueSongsExplored">Unique Songs Explored</option>
                <option value="listeningFrequencyPerMonth">Listening Frequency (/mo)</option>
                <option value="recentActivityScore">Recent Listening Activity (14d)</option>
                <option value="skipPct">Skip Percentage</option>
              </select>
            </label>
          </div>

          {rankings.length === 0 ? (
            <div className="dp-muted" style={{ fontSize: '0.84rem' }}>No measured listening data in this date range yet.</div>
          ) : (
            <div className="dp-music-table-scroll" role="region" aria-label="Customizable Music Rankings" tabIndex={0}>
              <table className="dp-music-table">
                <thead>
                  <tr>
                    <th scope="col">#</th>
                    <th scope="col">{rankEntity === 'artist' ? 'Artist' : rankEntity === 'album' ? 'Album' : 'Genre'}</th>
                    <th scope="col">Time</th>
                    <th scope="col">Plays</th>
                    <th scope="col">Completed</th>
                    <th scope="col">Avg ★</th>
                    <th scope="col">Comp %</th>
                    <th scope="col">Unique Songs</th>
                    <th scope="col">Freq/mo</th>
                    <th scope="col">Skip %</th>
                  </tr>
                </thead>
                <tbody>
                  {rankings.slice(rankPage * 60, (rankPage + 1) * 60).map((row, idx) => (
                    <tr
                      key={row.key}
                      className={inspectedRank?.key === row.key ? 'is-selected' : undefined}
                      onClick={() => setInspectedRank(row)}
                    >
                      <td>{rankPage * 60 + idx + 1}</td>
                      <td>
                        <button type="button" className="dp-btn dp-btn-ghost dp-btn-sm" onClick={() => setInspectedRank(row)}>{row.label}</button>
                        {row.subtitle && <div className="dp-muted" style={{ fontSize: '0.73rem' }}>{row.subtitle}</div>}
                      </td>
                      <td>{(row.totalListenedSec / 60).toFixed(1)}m</td>
                      <td>{Number(row.qualifiedPlays.toFixed(2))}</td>
                      <td>{Number(row.completedPlays.toFixed(2))}</td>
                      <td>{row.avgRatingHalfStars > 0 ? `${(row.avgRatingHalfStars / 2).toFixed(1)}★` : '—'}</td>
                      <td>{row.avgCompletionPct.toFixed(0)}%</td>
                      <td>{row.uniqueSongsExplored}/{row.catalogTracksCount}</td>
                      <td>{row.listeningFrequencyPerMonth.toFixed(1)}</td>
                      <td>{row.skipPct.toFixed(1)}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {rankings.length > 60 && <div className="dp-row" style={{ gap: '0.5rem' }}>
            <button type="button" className="dp-btn dp-btn-sm" disabled={!rankPage} onClick={() => setRankPage(rankPage - 1)}>Previous</button>
            <span>Page {rankPage + 1} of {Math.ceil(rankings.length / 60)}</span>
            <button type="button" className="dp-btn dp-btn-sm" disabled={(rankPage + 1) * 60 >= rankings.length} onClick={() => setRankPage(rankPage + 1)}>Next</button>
          </div>}

          {inspectedRank && (
            <div className="dp-music-completion-row">
              <div className="dp-row-between" style={{ flexWrap: 'wrap', gap: '0.4rem' }}>
                <strong>{inspectedRank.label} — Underlying Statistics</strong>
                <div className="dp-row" style={{ gap: '0.3rem' }}>
                  {inspectedRank.entityType === 'album' && inspectedRank.entityId && onOpenAlbum && (
                    <button type="button" className="dp-btn dp-btn-sm" onClick={() => onOpenAlbum(inspectedRank.entityId!)}>Open Album</button>
                  )}
                  {inspectedRank.entityType === 'artist' && inspectedRank.entityId && onOpenArtist && (
                    <button type="button" className="dp-btn dp-btn-sm" onClick={() => onOpenArtist(inspectedRank.entityId!, inspectedRank.serverId!)}>Open Artist</button>
                  )}
                </div>
              </div>
              <div className="dp-muted" style={{ fontSize: '0.78rem' }}>
                First played: {inspectedRank.firstPlayedAt?.slice(0, 10) || '—'} · Last played: {inspectedRank.lastPlayedAt?.slice(0, 10) || '—'} · Recent 14d score: {inspectedRank.recentActivityScore} · Rated tracks: {inspectedRank.ratedTracksCount}
              </div>
              {inspectedRank.topTrackTitles.length > 0 && (
                <div style={{ fontSize: '0.78rem' }}>
                  <strong>Top Tracks:</strong> {inspectedRank.topTrackTitles.join(' · ')}
                </div>
              )}
              {inspectedRank.entityType === 'artist' && <details>
                <summary>Tracks ({inspectedRank.tracks.length})</summary>
                <div className="dp-stack" style={{ maxHeight: '18rem', overflow: 'auto' }}>
                  {inspectedRank.tracks.map((track) => <div key={JSON.stringify([track.serverId, track.trackId])} className="dp-row" style={{ flexWrap: 'wrap' }}>
                    <button type="button" className="dp-btn dp-btn-sm" onClick={() => onPlayTrackById(track.serverId, track.trackId)}>{track.title}</button>
                    <button type="button" className="dp-btn dp-btn-sm" onClick={() => setEditTrack(track)}>Correct artist credits</button>
                  </div>)}
                </div>
              </details>}
            </div>
          )}
        </div>
      )}

      {/* TAB 4: PERSONAL MUSIC WRAPPED & PERIOD COMPARISON */}
      {subTab === 'wrapped' && (
        <MusicWrappedPanel
          profileScope={profileScope}
          serverId={serverFilter || undefined}
          deviceIds={deviceFilter}
          playbackMode={modeFilter}
          artistAttribution={report?.artistAttribution}
          refreshKey={analyticsVer + ratingsVer}
          onPlayTrackById={onPlayTrackById}
          onToast={notify}
        />
      )}

      {/* TAB 5: LISTENING SESSIONS & INTERACTIVE LISTENING CALENDAR */}
      {subTab === 'sessions' && (
        <div className="dp-stack" style={{ gap: '0.85rem' }}>
          {/* Interactive Listening History Calendar Day Inspector */}
          <div className="dp-card dp-stack" style={{ gap: '0.65rem' }}>
            <div className="dp-row-between" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
              <div>
                <strong><Calendar size={15} style={{ verticalAlign: '-2px' }} /> Listening History Calendar</strong>
                <div className="dp-muted" style={{ fontSize: '0.78rem' }}>
                  Select any date to inspect exact listening sessions, artists, rating changes, discoveries, and replay the entire day.
                </div>
              </div>
              <div className="dp-row" style={{ gap: '0.35rem', flexWrap: 'wrap' }}>
                <input type="date" className="dp-input" value={selectedCalDate} onChange={(e) => setSelectedCalDate(e.target.value)} aria-label="Select history date" />
                {dayDigest && dayDigest.events.length > 0 && (
                  <>
                    <button
                      type="button"
                      className="dp-btn dp-btn-sm dp-btn-primary"
                      onClick={() => onPlayTracks(resolveEventsToTracks(dayDigest.events), `Listening on ${selectedCalDate}`)}
                    >
                      <Play size={13} /> Replay Day ({dayDigest.events.length})
                    </button>
                    {onOpenPlaylistModal && (
                      <button
                        type="button"
                        className="dp-btn dp-btn-sm"
                        onClick={() => onOpenPlaylistModal(resolveEventsToTracks(dayDigest.events), `Listening ${selectedCalDate}`)}
                      >
                        <ListPlus size={13} /> Playlist from Day
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>

            {dayDigest && (
              <div className="dp-stack" style={{ gap: '0.55rem' }}>
                <div className="dp-music-kpi-grid">
                  <div className="dp-music-kpi"><span>Total Time</span><strong>{dayDigest.totalMinutes} min</strong></div>
                  <div className="dp-music-kpi"><span>Sessions / Plays</span><strong>{dayDigest.sessions.length} / {dayDigest.qualifiedPlays}</strong></div>
                  <div className="dp-music-kpi"><span>Artists / Albums</span><strong>{dayDigest.uniqueArtists.length} / {dayDigest.uniqueAlbums.length}</strong></div>
                  <div className="dp-music-kpi"><span>Discoveries / Skips</span><strong>{dayDigest.newDiscoveries.length} / {dayDigest.skippedCount}</strong></div>
                  <div className="dp-music-kpi"><span>Ratings Changed</span><strong>{dayDigest.ratingChanges.length}</strong></div>
                </div>
                {dayDigest.events.length === 0 && dayDigest.ratingChanges.length === 0 ? (
                  <div className="dp-muted" style={{ fontSize: '0.82rem' }}>No measured listening or rating changes on {selectedCalDate}.</div>
                ) : (
                  <div className="dp-music-track-list" style={{ maxHeight: 240, overflowY: 'auto' }}>
                    {dayDigest.events.map((ev) => (
                      <div key={ev.id} className="dp-music-track-row">
                        <span className="dp-muted" style={{ width: 44 }}>{ev.startedAt.slice(11, 16)}</span>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ fontWeight: 600 }}>{ev.title}</div>
                          <div className="dp-muted" style={{ fontSize: '0.75rem' }}>{ev.artist} · {ev.album} · {Math.round(ev.listenedSec)}s ({ev.uniqueCoveragePct.toFixed(0)}%)</div>
                        </div>
                        <span className="dp-badge">{ev.outcome.replace('_', ' ')}</span>
                        <button aria-label="Play song" title="Play song" type="button" className="dp-btn dp-btn-sm" onClick={() => onPlayTrackById(ev.serverId, ev.trackId)}><Play size={12} /></button>
                      </div>
                    ))}
                  </div>
                )}
                {dayDigest.ratingChanges.length > 0 && (
                  <div className="dp-muted" style={{ fontSize: '0.78rem' }}>
                    <strong>Ratings changed on {selectedCalDate}:</strong>{' '}
                    {dayDigest.ratingChanges.map((rc) => `${rc.title} (${formatHalfStars(rc.previousHalfStars)} → ${formatHalfStars(rc.newHalfStars)})`).join(' · ')}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Complete Chronological Listening Sessions */}
          <div className="dp-card dp-stack" style={{ gap: '0.6rem' }}>
            <div className="dp-row-between" style={{ flexWrap: 'wrap', gap: '0.4rem' }}>
              <strong><History size={15} style={{ verticalAlign: '-2px' }} /> Listening Session History ({sessions.length} sessions)</strong>
              {onOpenPlaylistModal && report && report.events.length > 0 && (
                <button
                  type="button"
                  className="dp-btn dp-btn-sm"
                  onClick={() => onOpenPlaylistModal(resolveEventsToTracks(report.events.slice(0, 100)), `Listening History (${rangePreset})`)}
                >
                  <ListPlus size={13} /> Playlist from Period
                </button>
              )}
            </div>
            {sessions.length === 0 ? (
              <div className="dp-muted" style={{ fontSize: '0.82rem' }}>Play songs to record grouped listening sessions with exact track sequences.</div>
            ) : (
              <div className="dp-stack" style={{ gap: '0.5rem' }}>
                {sessions.slice(0, 25).map((sess) => (
                  <div key={sess.sessionGroupId} className="dp-music-completion-row">
                    <div className="dp-row-between" style={{ gap: '0.4rem', flexWrap: 'wrap' }}>
                      <div>
                        <strong>{sess.dateIso} · {sess.startedAt.slice(11, 16)}–{sess.endedAt.slice(11, 16)}</strong>{' '}
                        {sess.playlistName && <span className="dp-badge">Via {sess.playlistName}</span>}
                      </div>
                      <div className="dp-row" style={{ gap: '0.3rem' }}>
                        <button
                          type="button"
                          className="dp-btn dp-btn-sm dp-btn-primary"
                          onClick={() => onPlayTracks(resolveEventsToTracks(sess.events), `Session ${sess.dateIso}`)}
                        >
                          <Play size={12} /> Replay Session ({sess.events.length})
                        </button>
                        {onOpenPlaylistModal && (
                          <button
                            type="button"
                            className="dp-btn dp-btn-sm"
                            onClick={() => onOpenPlaylistModal(resolveEventsToTracks(sess.events), `Session ${sess.dateIso}`)}
                          >
                            <ListPlus size={12} /> Save
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="dp-muted" style={{ fontSize: '0.76rem' }}>
                      {(sess.totalListenedSec / 60).toFixed(1)} min · {sess.qualifiedPlays} plays · {sess.completedPlays} completed · {sess.skipCount} skips · {sess.deviceId}
                    </div>
                    <div className="dp-muted" style={{ fontSize: '0.74rem' }}>
                      Sequence: {sess.events.slice(0, 8).map((e) => e.title).join(' → ')}{sess.events.length > 8 ? ` (+${sess.events.length - 8} more)` : ''}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 6: MUSIC DISCOVERY GOALS & LISTENING MILESTONES */}
      {subTab === 'goals' && (
        <div className="dp-stack" style={{ gap: '0.85rem' }}>
          {/* Discovery Goals synced with Planaday Goals */}
          <div className="dp-card dp-stack" style={{ gap: '0.7rem' }}>
            <div className="dp-row-between" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
              <div>
                <strong><Target size={15} style={{ verticalAlign: '-2px' }} /> Music Discovery Goals (Synced with Planaday Goals)</strong>
                <div className="dp-muted" style={{ fontSize: '0.78rem' }}>
                  Progress updates automatically from actual listening and rating events — zero manual check-offs needed.
                </div>
              </div>
              <button type="button" className="dp-btn dp-btn-sm" onClick={() => setActiveView('goals')}>
                Open Goals Tab
              </button>
            </div>

            <div className="dp-row" style={{ gap: '0.3rem', flexWrap: 'wrap' }}>
              {MUSIC_GOAL_TEMPLATES.map((tpl) => (
                <button
                  key={tpl.title}
                  type="button"
                  className="dp-btn dp-btn-sm"
                  onClick={async () => {
                    await createMusicDiscoveryGoal(tpl.title, tpl.config);
                    notify(`Added Goal: ${tpl.title}`);
                  }}
                >
                  <Plus size={12} /> {tpl.title}
                </button>
              ))}
            </div>

            <form className="dp-music-inline-filters" onSubmit={(e) => void handleCreateGoal(e)}>
              <input className="dp-input" placeholder="Custom goal title…" value={newGoalTitle} onChange={(e) => setNewGoalTitle(e.target.value)} style={{ flex: 1, minWidth: 160 }} />
              <select className="dp-input" value={newGoalKind} onChange={(e) => setNewGoalKind(e.target.value as MusicDiscoveryGoalConfig['kind'])}>
                <option value="new_songs">New Songs Heard</option>
                <option value="new_artists">New Artists Discovered</option>
                <option value="complete_albums">Complete Full Albums</option>
                <option value="rate_songs">Rate Songs</option>
                <option value="explore_genre">Explore Genre</option>
                <option value="complete_playlist">Complete Playlist</option>
                <option value="complete_artist_discography">Artist Discography</option>
              </select>
              <select className="dp-input" value={newGoalPeriod} onChange={(e) => setNewGoalPeriod(e.target.value as MusicDiscoveryGoalConfig['period'])}>
                <option value="week">Weekly</option>
                <option value="month">Monthly</option>
                <option value="year">Yearly</option>
                <option value="lifetime">Lifetime</option>
              </select>
              <IntegerInput className="dp-field-compact dp-field-xs" label="Goal target" hideLabel min={1} max={10000} value={newGoalTarget}
                onCommit={(next) => { if (next !== null) setNewGoalTarget(next); }} onValidityChange={(ok) => setTargetInvalid(prev => ({ ...prev, goal: !ok }))} />
              {(newGoalKind === 'explore_genre' || newGoalKind === 'complete_artist_discography' || newGoalKind === 'complete_playlist') && (
                <input
                  className="dp-input"
                  placeholder={newGoalKind === 'explore_genre' ? 'Genre name…' : newGoalKind === 'complete_artist_discography' ? 'Artist name…' : 'Playlist name…'}
                  value={newGoalExtra}
                  onChange={(e) => setNewGoalExtra(e.target.value)}
                />
              )}
              <button type="submit" className="dp-btn dp-btn-sm dp-btn-primary" disabled={Boolean(targetInvalid.goal)}>Create Goal</button>
            </form>

            {evaluatedGoals.length === 0 ? (
              <div className="dp-muted" style={{ fontSize: '0.82rem' }}>No music discovery goals yet — pick a preset above or create your own.</div>
            ) : (
              <div className="dp-stack" style={{ gap: '0.45rem' }}>
                {evaluatedGoals.map((g) => (
                  <div key={g.goalId} className="dp-music-completion-row">
                    <div className="dp-row-between">
                      <strong>{g.completed ? '✅ ' : '🎯 '}{g.title}</strong>
                      <span className="dp-badge">{g.percent}% ({g.windowLabel})</span>
                    </div>
                    <div className="dp-music-progress-bar">
                      <div style={{ width: `${g.percent}%` }} />
                    </div>
                    <div className="dp-muted" style={{ fontSize: '0.76rem' }}>{g.detailText}</div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Listening Milestones & Achievements */}
          <div className="dp-card dp-stack" style={{ gap: '0.7rem' }}>
            <div className="dp-row-between" style={{ flexWrap: 'wrap', gap: '0.4rem' }}>
              <div>
                <strong><Award size={15} style={{ verticalAlign: '-2px' }} /> Listening Milestones &amp; Achievements</strong>
                <div className="dp-muted" style={{ fontSize: '0.78rem' }}>
                  Strictly computed from verified Planaday playback &amp; ratings — never invented from missing history.
                </div>
              </div>
              <label className="dp-row" style={{ gap: '0.35rem', fontSize: '0.8rem' }}>
                <input
                  type="checkbox"
                  checked={musicCfg.milestoneNotificationsEnabled !== false}
                  onChange={(e) => onPatchMusic({ milestoneNotificationsEnabled: e.target.checked })}
                />
                Milestone notifications
              </label>
            </div>

            <form className="dp-music-inline-filters" onSubmit={handleAddCustomMilestone}>
              <input className="dp-input" placeholder="Custom milestone title…" value={newMsTitle} onChange={(e) => setNewMsTitle(e.target.value)} style={{ flex: 1, minWidth: 160 }} />
              <select className="dp-input" value={newMsMetric} onChange={(e) => setNewMsMetric(e.target.value as MusicCustomMilestoneDef['metric'])}>
                <option value="hours">Listening Hours</option>
                <option value="unique_songs">Unique Songs</option>
                <option value="qualified_plays">Qualified Plays</option>
                <option value="artists">Artists Explored</option>
                <option value="rated_songs">Songs Rated</option>
                <option value="completed_albums">Completed Albums</option>
                <option value="streak_days">Streak Days</option>
                <option value="genres">Genres Explored</option>
              </select>
              <IntegerInput className="dp-field-compact dp-field-xs" label="Milestone target" hideLabel min={1} max={10_000_000} value={newMsTarget}
                onCommit={(next) => { if (next !== null) setNewMsTarget(next); }} onValidityChange={(ok) => setTargetInvalid(prev => ({ ...prev, milestone: !ok }))} />
              <button type="submit" className="dp-btn dp-btn-sm dp-btn-primary" disabled={Boolean(targetInvalid.milestone)}><Plus size={12} /> Add Milestone</button>
            </form>

            <div className="dp-music-grid-2">
              {milestones.map((m) => (
                <div key={m.id} className={`dp-music-completion-row ${m.achieved ? 'is-achieved' : ''}`}>
                  <div className="dp-row-between">
                    <strong>{m.emoji} {m.title}</strong>
                    <div className="dp-row" style={{ gap: '0.3rem' }}>
                      <span className="dp-badge">{m.achieved ? `Unlocked ${m.achievedDateIso || ''}` : `${m.percent}%`}</span>
                      {m.isCustom && (
                        <button type="button" className="dp-btn dp-btn-sm" onClick={() => handleDeleteCustomMilestone(m.id)} aria-label="Delete milestone">
                          <Trash2 size={12} />
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="dp-music-progress-bar">
                    <div style={{ width: `${m.percent}%` }} />
                  </div>
                  <div className="dp-muted" style={{ fontSize: '0.75rem' }}>
                    {m.currentValue} / {m.targetValue} {m.unit} · {m.description}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB 7: COMPLETE RATING HISTORY & TRENDS */}
      {subTab === 'rating_history' && (
        <div className="dp-stack" style={{ gap: '0.85rem' }}>
          <div className="dp-music-grid-2">
            <div className="dp-card dp-stack" style={{ gap: '0.45rem' }}>
              <strong><TrendingUp size={14} style={{ verticalAlign: '-2px' }} /> Biggest Rating Risers ({ratingTrends.risers.length})</strong>
              {ratingTrends.risers.length === 0 ? (
                <div className="dp-muted" style={{ fontSize: '0.8rem' }}>No songs have increased in rating yet.</div>
              ) : (
                ratingTrends.risers.slice(0, 8).map((r) => (
                  <div key={r.trackId} className="dp-row-between" style={{ fontSize: '0.8rem' }}>
                    <span><strong>{r.title}</strong> <span className="dp-muted">— {r.artist}</span></span>
                    <span className="dp-badge">{formatHalfStars(r.firstHalfStars)} → {formatHalfStars(r.currentHalfStars)} (+{(r.netDeltaHalfStars / 2).toFixed(1)}★)</span>
                  </div>
                ))
              )}
            </div>

            <div className="dp-card dp-stack" style={{ gap: '0.45rem' }}>
              <strong><TrendingDown size={14} style={{ verticalAlign: '-2px' }} /> Biggest Rating Drops ({ratingTrends.fallers.length})</strong>
              {ratingTrends.fallers.length === 0 ? (
                <div className="dp-muted" style={{ fontSize: '0.8rem' }}>No songs have decreased in rating yet.</div>
              ) : (
                ratingTrends.fallers.slice(0, 8).map((r) => (
                  <div key={r.trackId} className="dp-row-between" style={{ fontSize: '0.8rem' }}>
                    <span><strong>{r.title}</strong> <span className="dp-muted">— {r.artist}</span></span>
                    <span className="dp-badge">{formatHalfStars(r.firstHalfStars)} → {formatHalfStars(r.currentHalfStars)} ({(r.netDeltaHalfStars / 2).toFixed(1)}★)</span>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="dp-card dp-stack" style={{ gap: '0.6rem' }}>
            <div className="dp-row-between" style={{ flexWrap: 'wrap', gap: '0.4rem' }}>
              <strong>Complete Rating Change History ({ratingTimeline.length})</strong>
              <div className="dp-row" style={{ gap: '0.3rem' }}>
                {(['all', 'increased', 'decreased'] as const).map((d) => (
                  <button key={d} type="button" className={`dp-btn dp-btn-sm ${rhDir === d ? 'dp-btn-primary' : ''}`} onClick={() => setRhDir(d)}>
                    {d === 'all' ? 'All Changes' : d === 'increased' ? 'Increased' : 'Decreased'}
                  </button>
                ))}
              </div>
            </div>

            {ratingTimeline.length === 0 ? (
              <div className="dp-muted" style={{ fontSize: '0.82rem' }}>Rate songs to build a full audit log with 1-click rating restore.</div>
            ) : (
              <div className="dp-music-track-list" style={{ maxHeight: 360, overflowY: 'auto' }}>
                {ratingTimeline.slice(0, 100).map((entry) => (
                  <div key={entry.id} className="dp-music-track-row">
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontWeight: 600 }}>{entry.title}</div>
                      <div className="dp-muted" style={{ fontSize: '0.75rem' }}>
                        {entry.artist} · {entry.album} · {entry.dateIso} {entry.ratedAt.slice(11, 16)} ({entry.source}) · {describeMusicDeviceKey(entry.deviceId ?? 'legacy', deviceLabelMap, localInstallationIds)}
                      </div>
                    </div>
                    <span className="dp-badge">
                      {formatHalfStars(entry.previousHalfStars)} → {formatHalfStars(entry.newHalfStars)}
                    </span>
                    {entry.currentHalfStars !== entry.previousHalfStars && (
                      <button
                        type="button"
                        className="dp-btn dp-btn-sm"
                        onClick={async () => {
                          await musicRatings.restorePreviousRating(profileScope, entry.serverId, entry.trackId, entry.previousHalfStars);
                          notify(`Restored "${entry.title}" to ${formatHalfStars(entry.previousHalfStars)} (Smart Playlists updated)`);
                        }}
                      >
                        <RotateCcw size={12} /> Restore {formatHalfStars(entry.previousHalfStars)}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
