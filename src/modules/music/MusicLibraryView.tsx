import React, { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import {
  CheckSquare,
  Columns3,
  Download,
  Filter,
  Heart,
  ListPlus,
  Play,
  Radio,
  RefreshCw,
  Save,
  Shuffle,
  Square,
  Star,
  X,
} from 'lucide-react';
import {
  countActiveFilters,
  filterAndSortLibraryTracks,
  MUSIC_SORT_FIELDS,
  type EnrichedLibraryTrack,
  type MusicLibraryFilterCriteria,
  type MusicSortField,
} from '../../core/musicCatalog';
import { musicPlayer } from '../../core/musicPlayer';
import { formatHalfStars, musicRatings } from '../../core/musicRatings';
import type { NavidromeTrack } from '../../core/navidrome';
import type { MusicConfig, MusicSavedLibraryView, NavidromeServerConfig } from '../../core/types';
import { MusicArtwork } from './MusicArtwork';
import { StarRatingControl } from './StarRatingControl';
import { openPlaylistPanel } from '../../core/musicPlaylistPanel';

function fmtDur(sec: number): string {
  const s = Math.max(0, Math.floor(sec || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function fmtSize(bytes?: number): string {
  if (!bytes) return '—';
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

interface MusicLibraryViewProps {
  profileScope: string;
  activeServer: NavidromeServerConfig | null;
  musicCfg: MusicConfig;
  enrichedTracks: EnrichedLibraryTrack[];
  allGenres: string[];
  allCustomTags?: string[];
  externalSavedViewId?: string | null;
  indexingText?: string;
  onPatchMusic: (patch: Partial<MusicConfig>) => void;
  onSyncFullLibrary: () => void;
  onShuffleTracks: (tracks: NavidromeTrack[], scopeKey: string, label: string) => void;
  onOpenPlaylistModal: (tracks: NavidromeTrack[], defaultName?: string) => void;
  onSaveFilterAsSmartPlaylist: (filter: MusicLibraryFilterCriteria, sortField: MusicSortField, sortDir: 'asc' | 'desc') => void;
  onStartTrackRadio: (track: NavidromeTrack) => void;
  onDownloadTracks: (tracks: NavidromeTrack[], label: string) => void;
  onToggleStar: (track: NavidromeTrack) => void;
  onRateTrack: (track: NavidromeTrack, halfStars: number) => void;
  onBulkRateTracks: (tracks: NavidromeTrack[], halfStars: number) => void;
  onOpenAlbum?: (albumId: string) => void;
  onOpenArtist?: (artistId: string) => void;
}

const DEFAULT_COLUMNS: MusicSortField[] = [
  'title',
  'artist',
  'album',
  'durationSec',
  'rating',
  'playCount',
  'skipPct',
  'avgCompletionPct',
];

export const MusicLibraryView: React.FC<MusicLibraryViewProps> = ({
  profileScope,
  activeServer,
  musicCfg,
  enrichedTracks,
  allGenres,
  allCustomTags = [],
  externalSavedViewId = null,
  indexingText,
  onPatchMusic,
  onSyncFullLibrary,
  onShuffleTracks,
  onOpenPlaylistModal,
  onSaveFilterAsSmartPlaylist,
  onStartTrackRadio,
  onDownloadTracks,
  onToggleStar,
  onRateTrack,
  onBulkRateTracks,
  onOpenAlbum,
  onOpenArtist,
}) => {
  const snap = useSyncExternalStore(musicPlayer.subscribe, musicPlayer.getSnapshot);
  useSyncExternalStore(musicRatings.subscribe, musicRatings.getVersion);

  const [filter, setFilter] = useState<MusicLibraryFilterCriteria>({});
  const [showFilters, setShowFilters] = useState(false);
  const [showColPicker, setShowColPicker] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [bulkRatingOpen, setBulkRatingOpen] = useState(false);
  const [bulkHalfStars, setBulkHalfStars] = useState(16); // 8.0★ default
  const [pageLimit, setPageLimit] = useState(120);
  const [sortStatusMsg, setSortStatusMsg] = useState('');
  const [expandedRowId, setExpandedRowId] = useState<string | null>(null);
  const [viewNameDraft, setViewNameDraft] = useState('');

  const sortField = (musicCfg.librarySortField as MusicSortField) || 'title';
  const sortDir = musicCfg.librarySortDir || 'asc';
  const secondarySort = (musicCfg.librarySecondarySortField as MusicSortField) || 'artist';
  const visibleColumns = (musicCfg.libraryVisibleColumns?.length ? musicCfg.libraryVisibleColumns : DEFAULT_COLUMNS) as MusicSortField[];
  const viewStyle = !musicCfg.libraryViewStyle || musicCfg.libraryViewStyle === 'grid' ? 'table' : musicCfg.libraryViewStyle;
  const savedViews = musicCfg.librarySavedViews ?? [];

  const filteredAndSorted = useMemo(
    () => filterAndSortLibraryTracks(enrichedTracks, filter, sortField, sortDir, secondarySort),
    [enrichedTracks, filter, sortField, sortDir, secondarySort]
  );

  const activeFilterCount = useMemo(() => countActiveFilters(filter), [filter]);
  const visibleSlice = useMemo(() => filteredAndSorted.slice(0, pageLimit), [filteredAndSorted, pageLimit]);

  const selectedTracks = useMemo(() => {
    if (!selectedIds.size) return [];
    return filteredAndSorted.filter((x) => selectedIds.has(x.track.id)).map((x) => x.track);
  }, [filteredAndSorted, selectedIds]);

  const handleSortHeader = (field: MusicSortField, label: string) => {
    const nextDir: 'asc' | 'desc' = sortField === field ? (sortDir === 'asc' ? 'desc' : 'asc') : (MUSIC_SORT_FIELDS.find((f) => f.field === field)?.defaultDir ?? 'asc');
    onPatchMusic({ librarySortField: field, librarySortDir: nextDir });
    setSortStatusMsg(`Sorted by ${label}, ${nextDir === 'asc' ? 'ascending' : 'descending'}, ${filteredAndSorted.length} songs`);
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAllMatching = () => {
    if (selectedIds.size === filteredAndSorted.length && filteredAndSorted.length > 0) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(filteredAndSorted.map((x) => x.track.id)));
    }
  };

  const toggleColumn = (field: MusicSortField) => {
    const exists = visibleColumns.includes(field);
    const next = exists ? visibleColumns.filter((c) => c !== field) : [...visibleColumns, field];
    if (next.length > 0) onPatchMusic({ libraryVisibleColumns: next });
  };

  const moveColumn = (field: MusicSortField, delta: -1 | 1) => {
    const idx = visibleColumns.indexOf(field);
    if (idx < 0) return;
    const to = idx + delta;
    if (to < 0 || to >= visibleColumns.length) return;
    const next = [...visibleColumns];
    const [m] = next.splice(idx, 1);
    next.splice(to, 0, m);
    onPatchMusic({ libraryVisibleColumns: next });
  };

  const applySavedView = (v: MusicSavedLibraryView) => {
    setFilter((v.filters || {}) as MusicLibraryFilterCriteria);
    onPatchMusic({
      librarySortField: v.sortField,
      librarySortDir: v.sortDir,
      librarySecondarySortField: v.secondarySortField,
      ...(v.visibleColumns?.length ? { libraryVisibleColumns: v.visibleColumns } : {}),
      ...(v.viewStyle ? { libraryViewStyle: v.viewStyle } : {}),
    });
  };

  useEffect(() => {
    if (!externalSavedViewId) return;
    const found = savedViews.find((v) => v.id === externalSavedViewId);
    if (found) applySavedView(found);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [externalSavedViewId]);

  const saveReusableView = () => {
    const name = viewNameDraft.trim();
    if (!name) return;
    const entry: MusicSavedLibraryView = {
      id: `view_${Date.now()}`,
      name,
      sortField,
      sortDir,
      secondarySortField: secondarySort,
      visibleColumns: [...visibleColumns],
      viewStyle,
      pinnedToNav: true,
      pinnedToDashboard: false,
      filters: filter as Record<string, unknown>,
    };
    onPatchMusic({ librarySavedViews: [...savedViews, entry] });
    setViewNameDraft('');
  };

  const toggleSavedViewPin = (id: string, field: 'pinnedToNav' | 'pinnedToDashboard') => {
    onPatchMusic({
      librarySavedViews: savedViews.map((v) => (v.id === id ? { ...v, [field]: !v[field] } : v)),
    });
  };

  const renderCellValue = (item: EnrichedLibraryTrack, col: MusicSortField) => {
    const t = item.track;
    switch (col) {
      case 'title':
        return (
          <div>
            <strong>{t.title}</strong>
            {item.offline && <span className="dp-badge" style={{ marginLeft: 6, fontSize: '0.68rem' }}>Offline</span>}
          </div>
        );
      case 'artist':
        return t.artistId && onOpenArtist ? (
          <button type="button" className="dp-btn dp-btn-ghost dp-btn-sm" style={{ padding: '1px 4px' }} onClick={() => onOpenArtist(t.artistId!)}>
            {t.artist}
          </button>
        ) : (
          t.artist
        );
      case 'albumArtist':
        return t.albumArtist || t.artist;
      case 'album':
        return t.albumId && onOpenAlbum ? (
          <button type="button" className="dp-btn dp-btn-ghost dp-btn-sm" style={{ padding: '1px 4px' }} onClick={() => onOpenAlbum(t.albumId!)}>
            {t.album}
          </button>
        ) : (
          t.album
        );
      case 'track': return t.track ?? '—';
      case 'discNumber': return t.discNumber ?? 1;
      case 'genre': return t.genre || '—';
      case 'year': return t.year || '—';
      case 'durationSec': return fmtDur(t.durationSec);
      case 'rating':
        return (
          <StarRatingControl
            mode="compact"
            halfStars={item.ratingHalfStars}
            allowHalfStarMinimum={musicCfg.allowHalfStarMinimum}
            showSlider={false}
            showQuickButtons={false}
            onChange={(h) => onRateTrack(t, h)}
          />
        );
      case 'playCount': return `${item.playCount}${item.measuredPlays === 0 && item.importedNavidromePlays > 0 ? ' (ND)' : ''}`;
      case 'skipCount': return item.skipCount;
      case 'skipPct': return `${Math.round(item.skipPct)}%`;
      case 'avgCompletionPct': return `${Math.round(item.avgCompletionPct)}%`;
      case 'totalListeningSec': return `${(item.totalListeningSec / 60).toFixed(1)}m`;
      case 'lastPlayedAt': return item.lastPlayedMs ? new Date(item.lastPlayedMs).toLocaleDateString() : 'Never';
      case 'firstPlayedAt': return item.firstPlayedMs ? new Date(item.firstPlayedMs).toLocaleDateString() : '—';
      case 'dateAdded': return item.dateAddedMs ? new Date(item.dateAddedMs).toLocaleDateString() : '—';
      case 'starred':
        return (
          <button type="button" className="dp-btn dp-btn-sm" aria-label={t.starred ? 'Unfavorite' : 'Favorite'} onClick={() => onToggleStar(t)}>
            <Heart size={13} fill={t.starred ? 'currentColor' : 'none'} aria-hidden="true" />
          </button>
        );
      case 'sizeBytes': return fmtSize(t.sizeBytes);
      case 'bitRate': return t.bitRate ? `${t.bitRate}k` : '—';
      case 'samplingRate': return t.samplingRate ? `${(t.samplingRate / 1000).toFixed(1)}kHz` : '—';
      case 'bitDepth': return t.bitDepth ? `${t.bitDepth}b` : '—';
      case 'format': return (t.suffix || '—').toUpperCase();
      case 'offline': return item.offline ? 'Downloaded' : 'Stream';
      default: return '—';
    }
  };

  return (
    <div className="dp-stack" style={{ gap: '0.85rem' }}>
      {/* Live accessible sort announcement */}
      <div className="dp-music-sr-status" role="status" aria-live="polite">
        {sortStatusMsg}
      </div>

      {/* Top Library Controls Toolbar */}
      <div className="dp-card dp-stack" style={{ gap: '0.65rem' }}>
        <div className="dp-row-between" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
          <div>
            <strong>Full Song Library ({filteredAndSorted.length.toLocaleString()} / {enrichedTracks.length.toLocaleString()} indexed)</strong>
            <div className="dp-muted" style={{ fontSize: '0.78rem' }}>
              Sorting &amp; filtering apply across the entire matching indexed library — not just the current page.
            </div>
          </div>

          <div className="dp-row" style={{ gap: '0.35rem', flexWrap: 'wrap' }}>
            {activeServer && (
              <button type="button" className="dp-btn dp-btn-sm" onClick={onSyncFullLibrary} disabled={Boolean(indexingText)}>
                <RefreshCw size={13} className={indexingText ? 'dp-music-spin' : ''} aria-hidden="true" />{' '}
                {indexingText || 'Index Full Library'}
              </button>
            )}
            <button
              type="button"
              className="dp-btn dp-btn-sm dp-btn-primary"
              disabled={!filteredAndSorted.length}
              onClick={() => void musicPlayer.playQueue(filteredAndSorted.map((x) => x.track), 0, true)}
            >
              <Play size={13} aria-hidden="true" /> Play All
            </button>
            <button
              type="button"
              className="dp-btn dp-btn-sm"
              disabled={!filteredAndSorted.length}
              onClick={() => onShuffleTracks(filteredAndSorted.map((x) => x.track), `library_${activeFilterCount}`, `Filtered Songs (${filteredAndSorted.length})`)}
            >
              <Shuffle size={13} aria-hidden="true" /> Shuffle Matching
            </button>
            <button
              type="button"
              className="dp-btn dp-btn-sm"
              disabled={!filteredAndSorted.length}
              onClick={() => onOpenPlaylistModal(filteredAndSorted.map((x) => x.track), `Filtered Selection (${filteredAndSorted.length})`)}
            >
              <ListPlus size={13} aria-hidden="true" /> Playlist from Results
            </button>
          </div>
        </div>

        {/* Search, Sort, Layout & Filter Toggle Row */}
        <div className="dp-row" style={{ gap: '0.45rem', flexWrap: 'wrap', alignItems: 'center' }}>
          <input
            type="search"
            className="dp-input"
            style={{ flex: '1 1 200px' }}
            placeholder="Instant filter by song, artist, album, genre…"
            value={filter.query || ''}
            onChange={(e) => setFilter((f) => ({ ...f, query: e.target.value }))}
          />
          <label className="dp-row" style={{ gap: '0.3rem', fontSize: '0.82rem' }}>
            <span>Sort:</span>
            <select
              className="dp-input"
              aria-label="Primary sort field"
              value={sortField}
              onChange={(e) => onPatchMusic({ librarySortField: e.target.value })}
            >
              {MUSIC_SORT_FIELDS.map((sf) => (
                <option key={sf.field} value={sf.field}>{sf.label}</option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="dp-btn dp-btn-sm"
            onClick={() => onPatchMusic({ librarySortDir: sortDir === 'asc' ? 'desc' : 'asc' })}
          >
            {sortDir === 'asc' ? 'Asc ↑' : 'Desc ↓'}
          </button>
          <label className="dp-row" style={{ gap: '0.3rem', fontSize: '0.82rem' }}>
            <span>Then:</span>
            <select
              className="dp-input"
              aria-label="Secondary sort field"
              value={secondarySort}
              onChange={(e) => onPatchMusic({ librarySecondarySortField: e.target.value })}
            >
              {MUSIC_SORT_FIELDS.map((sf) => (
                <option key={sf.field} value={sf.field}>{sf.shortLabel}</option>
              ))}
            </select>
          </label>

          <select
            className="dp-input"
            aria-label="Library view layout"
            value={viewStyle}
            onChange={(e) => onPatchMusic({ libraryViewStyle: e.target.value as MusicConfig['libraryViewStyle'] })}
          >
            <option value="table">Spreadsheet Table</option>
            <option value="detailed">Detailed Rows</option>
            <option value="compact">Compact Rows</option>
            <option value="list">Artwork List</option>
          </select>

          <button
            type="button"
            className={`dp-btn dp-btn-sm ${showFilters || activeFilterCount > 0 ? 'dp-btn-primary' : ''}`}
            onClick={() => setShowFilters((v) => !v)}
          >
            <Filter size={13} aria-hidden="true" /> Filters {activeFilterCount > 0 ? `(${activeFilterCount})` : ''}
          </button>

          {viewStyle === 'table' && (
            <button type="button" className="dp-btn dp-btn-sm" onClick={() => setShowColPicker((v) => !v)}>
              <Columns3 size={13} aria-hidden="true" /> Columns
            </button>
          )}
        </div>

        {/* Saved Reusable Library Views */}
        {savedViews.length > 0 && (
          <div className="dp-row" style={{ gap: '0.35rem', flexWrap: 'wrap', alignItems: 'center' }}>
            <span className="dp-muted" style={{ fontSize: '0.78rem' }}>Saved Views:</span>
            {savedViews.map((v) => (
              <span key={v.id} className="dp-row" style={{ gap: 2 }}>
                <button
                  type="button"
                  className="dp-btn dp-btn-sm"
                  onClick={() => applySavedView(v)}
                >
                  {v.emoji || '📌'} {v.name}
                </button>
                <button
                  type="button"
                  className={`dp-btn dp-btn-sm ${v.pinnedToNav ? 'dp-btn-primary' : ''}`}
                  title="Pin to Music Navigation"
                  onClick={() => toggleSavedViewPin(v.id, 'pinnedToNav')}
                >
                  Nav
                </button>
                <button
                  type="button"
                  className={`dp-btn dp-btn-sm ${v.pinnedToDashboard ? 'dp-btn-primary' : ''}`}
                  title="Pin to Home & Custom Tab Music Widgets"
                  onClick={() => toggleSavedViewPin(v.id, 'pinnedToDashboard')}
                >
                  Widget
                </button>
                <button
                  type="button"
                  className="dp-btn dp-btn-sm"
                  title="Convert saved view into an automatically updating smart playlist"
                  onClick={() =>
                    onSaveFilterAsSmartPlaylist(
                      (v.filters || {}) as MusicLibraryFilterCriteria,
                      (v.sortField as MusicSortField) || 'rating',
                      v.sortDir || 'desc'
                    )
                  }
                >
                  → Smart
                </button>
                <button
                  type="button"
                  className="dp-btn dp-btn-sm"
                  aria-label={`Remove saved view ${v.name}`}
                  onClick={() => onPatchMusic({ librarySavedViews: savedViews.filter((x) => x.id !== v.id) })}
                >
                  <X size={11} aria-hidden="true" />
                </button>
              </span>
            ))}
          </div>
        )}

        {/* Column Visibility & Ordering Picker */}
        {showColPicker && (
          <div className="dp-card dp-stack" style={{ gap: '0.5rem', background: 'var(--dp-surface-2)' }}>
            <div className="dp-row-between">
              <strong style={{ fontSize: '0.84rem' }}>Customize &amp; Reorder Table Columns</strong>
              <button type="button" className="dp-btn dp-btn-sm" onClick={() => onPatchMusic({ libraryVisibleColumns: DEFAULT_COLUMNS })}>
                Reset Defaults
              </button>
            </div>
            <div className="dp-row" style={{ flexWrap: 'wrap', gap: '0.35rem' }}>
              {MUSIC_SORT_FIELDS.map((sf) => {
                const active = visibleColumns.includes(sf.field);
                return (
                  <span key={sf.field} className="dp-row" style={{ gap: 2 }}>
                    <button
                      type="button"
                      className={`dp-btn dp-btn-sm ${active ? 'dp-btn-primary' : ''}`}
                      onClick={() => toggleColumn(sf.field)}
                    >
                      {sf.shortLabel}
                    </button>
                    {active && (
                      <>
                        <button type="button" className="dp-btn dp-btn-sm" style={{ padding: '2px 5px' }} aria-label={`Move ${sf.label} left`} onClick={() => moveColumn(sf.field, -1)}>←</button>
                        <button type="button" className="dp-btn dp-btn-sm" style={{ padding: '2px 5px' }} aria-label={`Move ${sf.label} right`} onClick={() => moveColumn(sf.field, 1)}>→</button>
                      </>
                    )}
                  </span>
                );
              })}
            </div>
          </div>
        )}

        {/* Multi-Criteria Filter Panel */}
        {showFilters && (
          <div className="dp-card dp-stack" style={{ gap: '0.65rem', background: 'var(--dp-surface-2)' }}>
            <div className="dp-row-between">
              <strong style={{ fontSize: '0.88rem' }}>Combine Multiple Library Filters</strong>
              <div className="dp-row" style={{ gap: '0.35rem' }}>
                {activeFilterCount > 0 && (
                  <button type="button" className="dp-btn dp-btn-sm" onClick={() => setFilter({})}>
                    <X size={13} aria-hidden="true" /> Clear All
                  </button>
                )}
                <button
                  type="button"
                  className="dp-btn dp-btn-sm"
                  onClick={() => onSaveFilterAsSmartPlaylist(filter, sortField, sortDir)}
                >
                  <Save size={13} aria-hidden="true" /> Save as Smart Playlist
                </button>
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(165px, 1fr))', gap: '0.5rem' }}>
              <label className="dp-stack" style={{ gap: 2, fontSize: '0.8rem' }}>
                <span>Audio Format</span>
                <select
                  className="dp-input"
                  value={filter.formats?.[0] || ''}
                  onChange={(e) => setFilter((f) => ({ ...f, formats: e.target.value ? [e.target.value] : undefined }))}
                >
                  <option value="">Any format</option>
                  <option value="flac">FLAC</option>
                  <option value="alac">ALAC</option>
                  <option value="mp3">MP3</option>
                  <option value="opus">Opus</option>
                  <option value="m4a">M4A / AAC</option>
                  <option value="wav">WAV</option>
                </select>
              </label>

              <label className="dp-stack" style={{ gap: 2, fontSize: '0.8rem' }}>
                <span>Genre</span>
                <select
                  className="dp-input"
                  value={filter.genres?.[0] || ''}
                  onChange={(e) => setFilter((f) => ({ ...f, genres: e.target.value ? [e.target.value] : undefined }))}
                >
                  <option value="">Any genre</option>
                  {allGenres.map((g) => <option key={g} value={g}>{g}</option>)}
                </select>
              </label>

              <label className="dp-stack" style={{ gap: 2, fontSize: '0.8rem' }}>
                <span>Min Rating (★)</span>
                <select
                  className="dp-input"
                  value={filter.minRatingHalfStars ?? ''}
                  onChange={(e) => setFilter((f) => ({ ...f, minRatingHalfStars: e.target.value ? Number(e.target.value) : null }))}
                >
                  <option value="">Any</option>
                  {Array.from({ length: 19 }, (_, i) => 20 - i).map((h) => (
                    <option key={h} value={h}>{formatHalfStars(h)}+</option>
                  ))}
                </select>
              </label>

              <label className="dp-stack" style={{ gap: 2, fontSize: '0.8rem' }}>
                <span>Max Rating (★)</span>
                <select
                  className="dp-input"
                  value={filter.maxRatingHalfStars ?? ''}
                  onChange={(e) => setFilter((f) => ({ ...f, maxRatingHalfStars: e.target.value ? Number(e.target.value) : null }))}
                >
                  <option value="">Any</option>
                  {Array.from({ length: 19 }, (_, i) => 20 - i).map((h) => (
                    <option key={h} value={h}>≤ {formatHalfStars(h)}</option>
                  ))}
                </select>
              </label>

              <label className="dp-stack" style={{ gap: 2, fontSize: '0.8rem' }}>
                <span>Released After Year</span>
                <input
                  type="number"
                  className="dp-input"
                  placeholder="e.g. 2010"
                  value={filter.minYear ?? ''}
                  onChange={(e) => setFilter((f) => ({ ...f, minYear: e.target.value ? Number(e.target.value) : null }))}
                />
              </label>

              <label className="dp-stack" style={{ gap: 2, fontSize: '0.8rem' }}>
                <span>Released Before Year</span>
                <input
                  type="number"
                  className="dp-input"
                  placeholder="e.g. 2024"
                  value={filter.maxYear ?? ''}
                  onChange={(e) => setFilter((f) => ({ ...f, maxYear: e.target.value ? Number(e.target.value) : null }))}
                />
              </label>

              <label className="dp-stack" style={{ gap: 2, fontSize: '0.8rem' }}>
                <span>Min Duration (sec)</span>
                <input
                  type="number"
                  className="dp-input"
                  placeholder="e.g. 180"
                  value={filter.minDurationSec ?? ''}
                  onChange={(e) => setFilter((f) => ({ ...f, minDurationSec: e.target.value ? Number(e.target.value) : null }))}
                />
              </label>

              <label className="dp-stack" style={{ gap: 2, fontSize: '0.8rem' }}>
                <span>Not Played In (days)</span>
                <input
                  type="number"
                  className="dp-input"
                  placeholder="e.g. 30"
                  value={filter.notPlayedInDays ?? ''}
                  onChange={(e) => setFilter((f) => ({ ...f, notPlayedInDays: e.target.value ? Number(e.target.value) : null }))}
                />
              </label>

              <label className="dp-stack" style={{ gap: 2, fontSize: '0.8rem' }}>
                <span>Min Avg Completion %</span>
                <input
                  type="number"
                  className="dp-input"
                  placeholder="e.g. 90"
                  value={filter.minAvgCompletionPct ?? ''}
                  onChange={(e) => setFilter((f) => ({ ...f, minAvgCompletionPct: e.target.value ? Number(e.target.value) : null }))}
                />
              </label>

              <label className="dp-stack" style={{ gap: 2, fontSize: '0.8rem' }}>
                <span>Max Skip %</span>
                <input
                  type="number"
                  className="dp-input"
                  placeholder="e.g. 20"
                  value={filter.maxSkipPct ?? ''}
                  onChange={(e) => setFilter((f) => ({ ...f, maxSkipPct: e.target.value ? Number(e.target.value) : null }))}
                />
              </label>

              {allCustomTags.length > 0 && (
                <label className="dp-stack" style={{ gap: 2, fontSize: '0.8rem' }}>
                  <span>Custom Tag</span>
                  <select
                    className="dp-input"
                    value={filter.customTags?.[0] || ''}
                    onChange={(e) => setFilter((f) => ({ ...f, customTags: e.target.value ? [e.target.value] : undefined }))}
                  >
                    <option value="">Any custom tag</option>
                    {allCustomTags.map((tg) => (
                      <option key={tg} value={tg}>#{tg}</option>
                    ))}
                  </select>
                </label>
              )}
            </div>

            <div className="dp-row" style={{ gap: '0.75rem', flexWrap: 'wrap', fontSize: '0.82rem' }}>
              <label className="dp-row" style={{ gap: 5 }}><input type="checkbox" checked={Boolean(filter.losslessOnly)} onChange={(e) => setFilter((f) => ({ ...f, losslessOnly: e.target.checked || undefined }))} /> Lossless Only</label>
              <label className="dp-row" style={{ gap: 5 }}><input type="checkbox" checked={Boolean(filter.offlineOnly)} onChange={(e) => setFilter((f) => ({ ...f, offlineOnly: e.target.checked || undefined }))} /> Downloaded Offline</label>
              <label className="dp-row" style={{ gap: 5 }}><input type="checkbox" checked={Boolean(filter.starredOnly)} onChange={(e) => setFilter((f) => ({ ...f, starredOnly: e.target.checked || undefined }))} /> Favorites Only</label>
              <label className="dp-row" style={{ gap: 5 }}><input type="checkbox" checked={Boolean(filter.unratedOnly)} onChange={(e) => setFilter((f) => ({ ...f, unratedOnly: e.target.checked || undefined }))} /> Unrated Only</label>
              <label className="dp-row" style={{ gap: 5 }}><input type="checkbox" checked={Boolean(filter.neverPlayedOnly)} onChange={(e) => setFilter((f) => ({ ...f, neverPlayedOnly: e.target.checked || undefined }))} /> Never Played</label>
            </div>

            <div className="dp-row" style={{ gap: '0.4rem', flexWrap: 'wrap' }}>
              <input
                className="dp-input"
                placeholder="Save this filter & sort as view name…"
                value={viewNameDraft}
                onChange={(e) => setViewNameDraft(e.target.value)}
              />
              <button type="button" className="dp-btn dp-btn-sm" disabled={!viewNameDraft.trim()} onClick={saveReusableView}>
                Save View
              </button>
            </div>
          </div>
        )}

        {/* Multi-Select Bulk Action Bar */}
        {selectedTracks.length > 0 && (
          <div className="dp-music-pending-bar" style={{ flexWrap: 'wrap' }}>
            <strong>{selectedTracks.length} selected</strong>
            <div className="dp-row" style={{ gap: '0.35rem', flexWrap: 'wrap' }}>
              <button type="button" className="dp-btn dp-btn-sm dp-btn-primary" onClick={() => void musicPlayer.playQueue(selectedTracks, 0, true)}>
                <Play size={13} aria-hidden="true" /> Play
              </button>
              <button type="button" className="dp-btn dp-btn-sm" onClick={() => onShuffleTracks(selectedTracks, 'selected', `Selected (${selectedTracks.length})`)}>
                <Shuffle size={13} aria-hidden="true" /> Shuffle
              </button>
              <button type="button" className="dp-btn dp-btn-sm" onClick={() => onOpenPlaylistModal(selectedTracks, `Selection (${selectedTracks.length})`)}>
                <ListPlus size={13} aria-hidden="true" /> Playlist
              </button>
              <button type="button" className="dp-btn dp-btn-sm" onClick={() => setBulkRatingOpen((v) => !v)}>
                <Star size={13} aria-hidden="true" /> Bulk Rate
              </button>
              <button type="button" className="dp-btn dp-btn-sm" onClick={() => onDownloadTracks(selectedTracks, `${selectedTracks.length} selected tracks`)}>
                <Download size={13} aria-hidden="true" /> Download
              </button>
              <button type="button" className="dp-btn dp-btn-sm" onClick={() => setSelectedIds(new Set())}>
                Clear Selection
              </button>
            </div>
          </div>
        )}

        {bulkRatingOpen && selectedTracks.length > 0 && (
          <div className="dp-card dp-stack" style={{ gap: '0.5rem', background: 'var(--dp-surface-2)' }}>
            <strong>Bulk Rate {selectedTracks.length} Selected Songs</strong>
            <StarRatingControl
              halfStars={bulkHalfStars}
              allowHalfStarMinimum={musicCfg.allowHalfStarMinimum}
              onChange={(h) => setBulkHalfStars(h)}
            />
            <div className="dp-row" style={{ gap: '0.4rem' }}>
              <button
                type="button"
                className="dp-btn dp-btn-primary dp-btn-sm"
                onClick={() => {
                  onBulkRateTracks(selectedTracks, bulkHalfStars);
                  setBulkRatingOpen(false);
                }}
              >
                Apply {formatHalfStars(bulkHalfStars)} to {selectedTracks.length} Songs
              </button>
              <button type="button" className="dp-btn dp-btn-sm" onClick={() => setBulkRatingOpen(false)}>Cancel</button>
            </div>
          </div>
        )}
      </div>

      {/* Main Song Library Display */}
      {filteredAndSorted.length === 0 ? (
        <div className="dp-card dp-stack">
          <strong>No indexed songs match the current filters.</strong>
          <p className="dp-muted" style={{ margin: 0 }}>
            {enrichedTracks.length === 0
              ? 'Click "Index Full Library" above (or browse Albums/Artists) to cache your Navidrome song catalog locally for instant full-library sorting, filtering, and smart playlists.'
              : 'Try clearing or relaxing one of your active filters.'}
          </p>
        </div>
      ) : viewStyle === 'table' ? (
        <div className="dp-music-table-region" role="region" aria-label="Full music library table" tabIndex={0}>
          <table className="dp-music-table">
            <caption>
              Showing {visibleSlice.length.toLocaleString()} of {filteredAndSorted.length.toLocaleString()} matching songs
            </caption>
            <thead>
              <tr>
                <th scope="col" style={{ width: 34 }}>
                  <button
                    type="button"
                    aria-label={selectedIds.size === filteredAndSorted.length ? 'Deselect all matching songs' : 'Select all matching songs'}
                    onClick={toggleSelectAllMatching}
                  >
                    {selectedIds.size === filteredAndSorted.length && filteredAndSorted.length > 0 ? <CheckSquare size={15} aria-hidden="true" /> : <Square size={15} aria-hidden="true" />}
                  </button>
                </th>
                <th scope="col" style={{ width: 42 }}>Play</th>
                {visibleColumns.map((col) => {
                  const def = MUSIC_SORT_FIELDS.find((f) => f.field === col);
                  if (!def) return null;
                  const isSorted = sortField === col;
                  return (
                    <th
                      key={col}
                      scope="col"
                      aria-sort={isSorted ? (sortDir === 'asc' ? 'ascending' : 'descending') : undefined}
                    >
                      <button type="button" onClick={() => handleSortHeader(col, def.label)}>
                        <span>{def.shortLabel}</span>
                        <span className="sort-indicator" aria-hidden="true" />
                      </button>
                    </th>
                  );
                })}
                <th scope="col">Actions</th>
              </tr>
            </thead>
            <tbody>
              {visibleSlice.map((item, idx) => {
                const t = item.track;
                const isCurrent = snap.currentTrack?.id === t.id;
                const isSelected = selectedIds.has(t.id);
                return (
                  <tr key={`${t.serverId}:${t.id}`} className={`${isCurrent ? 'is-playing' : ''} ${isSelected ? 'is-selected' : ''}`}>
                    <td>
                      <input
                        type="checkbox"
                        aria-label={`Select ${t.title}`}
                        checked={isSelected}
                        onChange={() => toggleSelect(t.id)}
                      />
                    </td>
                    <td>
                      <button
                        type="button"
                        className="dp-music-icon-btn"
                        aria-label={`Play ${t.title}`}
                        onClick={() => void musicPlayer.playQueue(filteredAndSorted.map((x) => x.track), idx, true)}
                      >
                        <Play size={13} aria-hidden="true" />
                      </button>
                    </td>
                    {visibleColumns.map((col) => (
                      <td key={col}>{renderCellValue(item, col)}</td>
                    ))}
                    <td>
                      <div className="dp-row" style={{ gap: '0.25rem', flexWrap: 'nowrap' }}>
                        <button type="button" className="dp-btn dp-btn-sm" title="Track Radio" aria-label={`Start Track Radio for ${t.title}`} onClick={() => onStartTrackRadio(t)}>
                          <Radio size={12} aria-hidden="true" />
                        </button>
                        <button type="button" className="dp-btn dp-btn-sm" title="Add to Playlist" aria-label={`Add ${t.title} to playlist`} onClick={() => openPlaylistPanel(t)}>
                          <ListPlus size={12} aria-hidden="true" />
                        </button>
                        <button type="button" className="dp-btn dp-btn-sm" title="Download Offline" aria-label={`Download ${t.title}`} onClick={() => onDownloadTracks([t], t.title)}>
                          <Download size={12} aria-hidden="true" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="dp-stack" style={{ gap: '0.35rem' }}>
          {visibleSlice.map((item, idx) => {
            const t = item.track;
            const isCurrent = snap.currentTrack?.id === t.id;
            const isSelected = selectedIds.has(t.id);
            const isExpanded = expandedRowId === t.id;
            return (
              <div
                key={`${t.serverId}:${t.id}`}
                className={`dp-music-track-row ${isCurrent ? 'is-playing' : ''} ${isSelected ? 'is-selected' : ''} ${idx >= 20 ? 'dp-music-track-row-deferred' : ''}`}
              >
                <input
                  type="checkbox"
                  aria-label={`Select ${t.title}`}
                  checked={isSelected}
                  onChange={() => toggleSelect(t.id)}
                />
                <button
                  type="button"
                  className="dp-music-icon-btn"
                  aria-label={`Play ${t.title}`}
                  onClick={() => void musicPlayer.playQueue(filteredAndSorted.map((x) => x.track), idx, true)}
                >
                  <Play size={14} aria-hidden="true" />
                </button>
                {(viewStyle === 'list' || viewStyle === 'detailed') && (
                  <MusicArtwork
                    profileScope={profileScope}
                    server={activeServer}
                    track={t}
                    variant="thumb"
                    size={36}
                    iconKind="music"
                  />
                )}
                <div style={{ flex: 1, minWidth: 160, cursor: 'pointer' }} onClick={() => setExpandedRowId(isExpanded ? null : t.id)}>
                  <div style={{ fontWeight: isCurrent ? 700 : 600, fontSize: '0.9rem' }}>
                    {t.title}
                    {item.offline && <span className="dp-badge" style={{ marginLeft: 6, fontSize: '0.68rem' }}>Offline</span>}
                  </div>
                  <div className="dp-muted" style={{ fontSize: '0.78rem' }}>
                    {t.artist} · {t.album} · {fmtDur(t.durationSec)}
                    {viewStyle === 'detailed' && ` · ${item.playCount} plays · ${Math.round(item.skipPct)}% skip · ${Math.round(item.avgCompletionPct)}% comp`}
                  </div>
                  {isExpanded && (
                    <div className="dp-muted" style={{ fontSize: '0.74rem', marginTop: 4 }}>
                      {(t.suffix || 'AUDIO').toUpperCase()} {t.bitRate ? `${t.bitRate} kbps` : ''} {t.samplingRate ? `· ${(t.samplingRate / 1000).toFixed(1)} kHz` : ''} {t.bitDepth ? `· ${t.bitDepth}-bit` : ''} · {fmtSize(t.sizeBytes)} · Listened: {(item.totalListeningSec / 60).toFixed(1)} min
                    </div>
                  )}
                </div>
                <StarRatingControl
                  mode="compact"
                  halfStars={item.ratingHalfStars}
                  allowHalfStarMinimum={musicCfg.allowHalfStarMinimum}
                  showSlider={false}
                  showQuickButtons={false}
                  onChange={(h) => onRateTrack(t, h)}
                />
                <button type="button" className="dp-btn dp-btn-sm" aria-label={`Track Radio for ${t.title}`} onClick={() => onStartTrackRadio(t)}>
                  <Radio size={13} aria-hidden="true" />
                </button>
                <button type="button" className="dp-btn dp-btn-sm" aria-label={`Add ${t.title} to playlist`} onClick={() => openPlaylistPanel(t)}>
                  <ListPlus size={13} aria-hidden="true" />
                </button>
              </div>
            );
          })}
        </div>
      )}

      {filteredAndSorted.length > pageLimit && (
        <button type="button" className="dp-btn" onClick={() => setPageLimit((p) => p + 200)}>
          Show More ({pageLimit.toLocaleString()} / {filteredAndSorted.length.toLocaleString()} loaded)
        </button>
      )}
    </div>
  );
};
