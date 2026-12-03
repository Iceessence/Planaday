import React, { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Download,
  EyeOff,
  Image as ImageIcon,
  Play,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import type { EnrichedLibraryTrack } from '../../core/musicCatalog';
import { musicArtworkManager, type ArtworkDiagnosticsSummary } from '../../core/musicArtwork';
import {
  buildLibraryHealthReport,
  detectDuplicateTracks,
  excludeNonPreferredDuplicatesInGroups,
  exportLibraryHealthCsv,
  setDuplicateExcluded,
  type DuplicateClassification,
  type LibraryHealthIssueCategory,
} from '../../core/musicDiagnostics';
import { getLocalDateIso } from '../../core/musicAnalytics';
import { formatHalfStars } from '../../core/musicRatings';
import type { NavidromeTrack } from '../../core/navidrome';
import type { DownloadJobProgress, OfflineTrackRecord } from '../../core/offlineMusic';
import type { AppSettings, MusicConfig, NavidromeServerConfig } from '../../core/types';

interface MusicDiagnosticsViewProps {
  profileScope: string;
  activeServer?: NavidromeServerConfig | null;
  profileServers?: NavidromeServerConfig[];
  settings?: AppSettings | null;
  musicCfg: MusicConfig;
  enrichedTracks: EnrichedLibraryTrack[];
  offlineRecords: OfflineTrackRecord[];
  downloadJobs: DownloadJobProgress[];
  excludedDuplicateIds: ReadonlySet<string>;
  onExcludedDuplicatesChanged: () => void;
  onPatchMusic: (patch: Partial<MusicConfig>) => void;
  onPlayTrack: (track: NavidromeTrack) => void;
  onRefreshOffline?: () => void;
  onToast: (msg: string) => void;
}

const CATEGORY_LABELS: Record<LibraryHealthIssueCategory, string> = {
  missing_artwork: 'Missing Artwork',
  missing_artist: 'Missing Artist',
  missing_album: 'Missing Album',
  missing_track_number: 'Missing Track #',
  missing_year: 'Missing Year',
  missing_genre: 'Missing Genre',
  inconsistent_artist_name: 'Inconsistent Artist',
  inconsistent_album_name: 'Inconsistent Album',
  incomplete_album: 'Incomplete Album',
  potential_duplicate: 'Potential Duplicate',
  invalid_duration: 'Invalid Duration',
  unsupported_format: 'Unsupported Format',
  unavailable_file: 'Unavailable File',
  failed_download: 'Failed Download',
  inconsistent_metadata: 'Inconsistent Metadata',
  low_audio_quality: 'Low Audio Quality',
};

const DUP_BADGE_LABELS: Record<DuplicateClassification, string> = {
  exact_duplicate: 'Exact Duplicate',
  remaster: 'Remaster',
  live_performance: 'Live Performance',
  acoustic_version: 'Acoustic',
  cover_version: 'Cover Version',
  radio_edit: 'Radio / Single Edit',
  remix: 'Remix',
  demo: 'Demo / Outtake',
  alternate_recording: 'Alternate Recording',
};

function downloadFile(filename: string, text: string, mime: string) {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const MusicDiagnosticsView: React.FC<MusicDiagnosticsViewProps> = ({
  profileScope,
  activeServer = null,
  profileServers = [],
  settings = null,
  musicCfg,
  enrichedTracks,
  offlineRecords,
  downloadJobs,
  excludedDuplicateIds,
  onExcludedDuplicatesChanged,
  onPatchMusic,
  onPlayTrack,
  onRefreshOffline,
  onToast,
}) => {
  const [subTab, setSubTab] = useState<'health' | 'duplicates' | 'artwork'>('health');
  const [catFilter, setCatFilter] = useState<LibraryHealthIssueCategory | 'all'>('all');
  const [sevFilter, setSevFilter] = useState<'all' | 'error' | 'warning' | 'info'>('all');
  const [search, setSearch] = useState('');
  const [dupFilter, setDupFilter] = useState<'all' | 'exact' | 'variants'>('all');
  const artworkVer = useSyncExternalStore(musicArtworkManager.subscribe, musicArtworkManager.getVersion);
  const repairState = useSyncExternalStore(musicArtworkManager.subscribe, musicArtworkManager.getRepairProgress);
  const [artworkDiag, setArtworkDiag] = useState<ArtworkDiagnosticsSummary | null>(null);

  useEffect(() => {
    if (subTab !== 'artwork') return;
    let cancelled = false;
    void musicArtworkManager.getDiagnosticsSummary(profileScope, settings).then((summary) => {
      if (!cancelled) setArtworkDiag(summary);
    });
    return () => {
      cancelled = true;
    };
  }, [subTab, profileScope, settings, artworkVer, offlineRecords.length]);

  const health = useMemo(
    () =>
      buildLibraryHealthReport(enrichedTracks, {
        offlineRecords,
        downloadJobs,
        excludedDuplicateIds,
      }),
    [enrichedTracks, offlineRecords, downloadJobs, excludedDuplicateIds]
  );

  const dupGroups = useMemo(
    () => detectDuplicateTracks(enrichedTracks, excludedDuplicateIds),
    [enrichedTracks, excludedDuplicateIds]
  );

  const filteredIssues = useMemo(() => {
    const q = search.trim().toLowerCase();
    return health.issues.filter((i) => {
      if (catFilter !== 'all' && i.category !== catFilter) return false;
      if (sevFilter !== 'all' && i.severity !== sevFilter) return false;
      if (q && !`${i.title} ${i.artist} ${i.album} ${i.details}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [health.issues, catFilter, sevFilter, search]);

  const filteredDupGroups = useMemo(() => {
    const q = search.trim().toLowerCase();
    return dupGroups.filter((g) => {
      if (dupFilter === 'exact' && !g.hasExactDuplicates) return false;
      if (dupFilter === 'variants' && g.hasExactDuplicates) return false;
      if (q && !`${g.canonicalTitle} ${g.canonicalArtist}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [dupGroups, dupFilter, search]);

  const handleToggleExclude = async (track: NavidromeTrack, groupId: string, currentlyExcluded: boolean, reason: string) => {
    await setDuplicateExcluded(profileScope, track, groupId, !currentlyExcluded, reason);
    onExcludedDuplicatesChanged();
    onToast(!currentlyExcluded ? `Excluded "${track.title}" from shuffle/smart playlists (file untouched)` : `Restored "${track.title}"`);
  };

  const handleBulkExcludeExact = async () => {
    const count = await excludeNonPreferredDuplicatesInGroups(profileScope, dupGroups, true);
    onExcludedDuplicatesChanged();
    onToast(`Excluded ${count} non-preferred exact duplicate(s). Original library files were NOT modified.`);
  };

  return (
    <div className="dp-stack" style={{ gap: '0.85rem' }}>
      <div className="dp-music-tablist" role="tablist" aria-label="Library Diagnostics Views">
        <button type="button" role="tab" aria-selected={subTab === 'health'} className="dp-music-tab" onClick={() => setSubTab('health')}>
          Library Health Report ({health.totalIssues} issues · {health.healthScorePct}%)
        </button>
        <button type="button" role="tab" aria-selected={subTab === 'duplicates'} className="dp-music-tab" onClick={() => setSubTab('duplicates')}>
          Duplicate Detector ({dupGroups.length} groups · {excludedDuplicateIds.size} excluded)
        </button>
        <button type="button" role="tab" aria-selected={subTab === 'artwork'} className="dp-music-tab" onClick={() => setSubTab('artwork')}>
          <ImageIcon size={13} aria-hidden="true" /> Artwork Diagnostics ({offlineRecords.length})
        </button>
      </div>

      {/* Read-Only Safety Banner */}
      <div className="dp-badge" style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', padding: '0.5rem 0.75rem' }}>
        <ShieldCheck size={16} />
        <span>
          <strong>Read-Only Library Safe:</strong> Planaday never deletes or alters files in your Navidrome music folders. All corrections are advisory and duplicate exclusions live strictly in Planaday’s playback engine.
        </span>
      </div>

      {subTab === 'health' && (
        <div className="dp-card dp-stack" style={{ gap: '0.75rem' }}>
          <div className="dp-row-between" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
            <div>
              <strong><AlertTriangle size={15} style={{ verticalAlign: '-2px' }} /> Music Library Health Report</strong>
              <div className="dp-muted" style={{ fontSize: '0.78rem' }}>
                Scanned {health.scannedTracks.toLocaleString()} indexed tracks · Health Score: <strong>{health.healthScorePct}%</strong>
              </div>
            </div>
            <div className="dp-row" style={{ gap: '0.35rem' }}>
              <button
                type="button"
                className="dp-btn dp-btn-sm"
                onClick={() => downloadFile(`planaday-library-health-${getLocalDateIso()}.csv`, exportLibraryHealthCsv(health), 'text/csv;charset=utf-8')}
              >
                <Download size={13} /> Export CSV
              </button>
              <button
                type="button"
                className="dp-btn dp-btn-sm"
                onClick={() => downloadFile(`planaday-library-health-${getLocalDateIso()}.json`, JSON.stringify(health, null, 2), 'application/json')}
              >
                <Download size={13} /> Export JSON
              </button>
            </div>
          </div>

          {/* 16 Category Chips */}
          <div className="dp-row" style={{ flexWrap: 'wrap', gap: '0.3rem' }}>
            <button type="button" className={`dp-btn dp-btn-sm ${catFilter === 'all' ? 'dp-btn-primary' : ''}`} onClick={() => setCatFilter('all')}>
              All ({health.totalIssues})
            </button>
            {(Object.keys(CATEGORY_LABELS) as LibraryHealthIssueCategory[]).map((cat) => {
              const cnt = health.countsByCategory[cat];
              if (cnt === 0) return null;
              return (
                <button
                  key={cat}
                  type="button"
                  className={`dp-btn dp-btn-sm ${catFilter === cat ? 'dp-btn-primary' : ''}`}
                  onClick={() => setCatFilter(cat)}
                >
                  {CATEGORY_LABELS[cat]} ({cnt})
                </button>
              );
            })}
          </div>

          <div className="dp-row" style={{ gap: '0.45rem', flexWrap: 'wrap' }}>
            <input
              className="dp-input"
              style={{ flex: 1, minWidth: 180 }}
              placeholder="Filter issues by song, artist, album, or detail…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <select className="dp-input dp-music-compact-select" value={sevFilter} onChange={(e) => setSevFilter(e.target.value as typeof sevFilter)} aria-label="Filter by severity">
              <option value="all">All Severities</option>
              <option value="error">Errors Only</option>
              <option value="warning">Warnings Only</option>
              <option value="info">Info Only</option>
            </select>
          </div>

          {filteredIssues.length === 0 ? (
            <div className="dp-row" style={{ gap: '0.4rem', color: 'var(--dp-accent)' }}>
              <CheckCircle2 size={16} /> No issues match the current filter!
            </div>
          ) : (
            <div className="dp-music-track-list">
              {filteredIssues.slice(0, 120).map((issue) => (
                <div key={issue.id} className="dp-music-completion-row">
                  <div className="dp-row-between" style={{ gap: '0.4rem', flexWrap: 'wrap' }}>
                    <strong>{issue.title}</strong>
                    <div className="dp-row" style={{ gap: '0.3rem' }}>
                      <span className="dp-badge">{CATEGORY_LABELS[issue.category]}</span>
                      <span className="dp-badge">{issue.severity.toUpperCase()}</span>
                    </div>
                  </div>
                  <div className="dp-muted" style={{ fontSize: '0.77rem' }}>
                    {issue.artist} · {issue.album} — {issue.details}
                  </div>
                  <div style={{ fontSize: '0.76rem', color: 'var(--dp-accent)' }}>
                    💡 Suggested fix: {issue.suggestedCorrection}
                  </div>
                </div>
              ))}
              {filteredIssues.length > 120 && (
                <div className="dp-muted" style={{ fontSize: '0.78rem' }}>
                  Showing first 120 of {filteredIssues.length} matching issues (export CSV for full report).
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {subTab === 'duplicates' && (
        <div className="dp-card dp-stack" style={{ gap: '0.75rem' }}>
          <div className="dp-row-between" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
            <div>
              <strong><Copy size={15} style={{ verticalAlign: '-2px' }} /> Duplicate Song Detection</strong>
              <div className="dp-muted" style={{ fontSize: '0.78rem' }}>
                Distinguishes exact duplicates from remasters, live recordings, acoustic takes, covers, radio edits, and remixes.
              </div>
            </div>
            <button
              type="button"
              className="dp-btn dp-btn-sm dp-btn-primary"
              disabled={health.exactDuplicateGroupsCount === 0}
              onClick={() => void handleBulkExcludeExact()}
            >
              <EyeOff size={13} /> Exclude Lower-Quality Exact Duplicates
            </button>
          </div>

          <div className="dp-row" style={{ gap: '0.75rem', flexWrap: 'wrap', fontSize: '0.82rem' }}>
            <label className="dp-row" style={{ gap: '0.35rem' }}>
              <input
                type="checkbox"
                checked={musicCfg.excludeDuplicatesFromShuffle !== false}
                onChange={(e) => onPatchMusic({ excludeDuplicatesFromShuffle: e.target.checked })}
              />
              Exclude marked duplicates from Shuffle
            </label>
            <label className="dp-row" style={{ gap: '0.35rem' }}>
              <input
                type="checkbox"
                checked={Boolean(musicCfg.excludeDuplicatesFromSmartPlaylists)}
                onChange={(e) => onPatchMusic({ excludeDuplicatesFromSmartPlaylists: e.target.checked })}
              />
              Exclude marked duplicates from Smart Playlists
            </label>
          </div>

          <div className="dp-row" style={{ gap: '0.35rem', flexWrap: 'wrap' }}>
            <button type="button" className={`dp-btn dp-btn-sm ${dupFilter === 'all' ? 'dp-btn-primary' : ''}`} onClick={() => setDupFilter('all')}>
              All Groups ({dupGroups.length})
            </button>
            <button type="button" className={`dp-btn dp-btn-sm ${dupFilter === 'exact' ? 'dp-btn-primary' : ''}`} onClick={() => setDupFilter('exact')}>
              Exact Duplicates ({health.exactDuplicateGroupsCount})
            </button>
            <button type="button" className={`dp-btn dp-btn-sm ${dupFilter === 'variants' ? 'dp-btn-primary' : ''}`} onClick={() => setDupFilter('variants')}>
              Remasters / Live / Alternate Variants ({dupGroups.length - health.exactDuplicateGroupsCount})
            </button>
          </div>

          {filteredDupGroups.length === 0 ? (
            <div className="dp-muted" style={{ fontSize: '0.84rem' }}>No duplicate groups detected in the current view.</div>
          ) : (
            <div className="dp-stack" style={{ gap: '0.65rem' }}>
              {filteredDupGroups.slice(0, 60).map((g) => (
                <div key={g.groupId} className="dp-music-completion-row">
                  <div className="dp-row-between" style={{ gap: '0.4rem', flexWrap: 'wrap' }}>
                    <strong>{g.canonicalTitle} — {g.canonicalArtist}</strong>
                    <span className="dp-badge">Matched by {g.matchReason.replace('_', ' ')}</span>
                  </div>
                  <div className="dp-stack" style={{ gap: '0.3rem', marginTop: '0.35rem' }}>
                    {g.candidates.map((c) => (
                      <div key={c.track.id} className="dp-music-track-row">
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ fontWeight: 600 }}>
                            {c.track.title} {c.isPreferredKeeper ? '⭐ (Best Copy)' : ''}
                          </div>
                          <div className="dp-muted" style={{ fontSize: '0.75rem' }}>
                            {c.track.artist} · {c.track.album} · {(c.track.suffix || '?').toUpperCase()} {c.track.bitRate ? `${c.track.bitRate}kbps` : ''} · {c.track.durationSec}s · {formatHalfStars(c.enriched.ratingHalfStars)}
                          </div>
                          <div className="dp-muted" style={{ fontSize: '0.73rem' }}>{c.classificationReason}</div>
                        </div>
                        <span className="dp-badge">{DUP_BADGE_LABELS[c.classification]}</span>
                        <button type="button" className="dp-btn dp-btn-sm" onClick={() => onPlayTrack(c.track)} aria-label={`Play ${c.track.title}`}>
                          <Play size={12} />
                        </button>
                        <button
                          type="button"
                          className={`dp-btn dp-btn-sm ${c.isExcluded ? 'dp-btn-primary' : ''}`}
                          onClick={() => void handleToggleExclude(c.track, g.groupId, c.isExcluded, c.classificationReason)}
                        >
                          {c.isExcluded ? 'Excluded (Restore)' : 'Exclude Copy'}
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {subTab === 'artwork' && (
        <div className="dp-card dp-stack" style={{ gap: '0.75rem' }}>
          <div className="dp-row-between" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
            <div>
              <strong><ImageIcon size={15} style={{ verticalAlign: '-2px' }} aria-hidden="true" /> Offline Artwork &amp; Manual Cover Diagnostics</strong>
              <div className="dp-muted" style={{ fontSize: '0.78rem' }}>
                Privacy-safe diagnostics: tokens, passwords, authenticated URLs, and private filesystem paths are never included.
              </div>
            </div>
            <div className="dp-row" style={{ gap: '0.35rem', flexWrap: 'wrap' }}>
              {!repairState.running ? (
                <button
                  type="button"
                  className="dp-btn dp-btn-sm dp-btn-primary"
                  onClick={async () => {
                    const servers = profileServers.length ? profileServers : activeServer ? [activeServer] : [];
                    const res = await musicArtworkManager.repairOfflineArtwork({
                      profileScope,
                      servers,
                      settings,
                      forceRefresh: false,
                      respectWifiPreference: false,
                    });
                    onRefreshOffline?.();
                    onToast(`Artwork repair finished: ${res.repaired} repaired, ${res.alreadyValid} valid, ${res.unavailableUpstream} unavailable upstream.`);
                  }}
                >
                  <RefreshCw size={13} aria-hidden="true" /> Repair Missing Covers
                </button>
              ) : (
                <button type="button" className="dp-btn dp-btn-sm" onClick={() => musicArtworkManager.cancelArtworkRepair()}>
                  <X size={13} aria-hidden="true" /> Cancel Repair
                </button>
              )}
              {artworkDiag && (
                <>
                  <button
                    type="button"
                    className="dp-btn dp-btn-sm"
                    onClick={async () => {
                      const text = musicArtworkManager.formatSanitizedDiagnosticsText(artworkDiag);
                      try {
                        await navigator.clipboard?.writeText(text);
                        onToast('Copied sanitized artwork diagnostics to clipboard.');
                      } catch {
                        downloadFile(`planaday-artwork-diagnostics-${getLocalDateIso()}.txt`, text, 'text/plain;charset=utf-8');
                      }
                    }}
                  >
                    <Copy size={13} aria-hidden="true" /> Copy Sanitized Summary
                  </button>
                  <button
                    type="button"
                    className="dp-btn dp-btn-sm"
                    onClick={() =>
                      downloadFile(
                        `planaday-artwork-diagnostics-${getLocalDateIso()}.json`,
                        JSON.stringify(artworkDiag, null, 2),
                        'application/json'
                      )
                    }
                  >
                    <Download size={13} aria-hidden="true" /> Export JSON
                  </button>
                </>
              )}
            </div>
          </div>

          {artworkDiag ? (
            <>
              <div className="dp-stats-kpi-grid">
                <div className="dp-stats-kpi"><span className="dp-muted">Offline Tracks</span><strong>{artworkDiag.offlineTracksTotal}</strong></div>
                <div className="dp-stats-kpi"><span className="dp-muted">Covers Saved</span><strong>{artworkDiag.coversSaved}</strong></div>
                <div className="dp-stats-kpi"><span className="dp-muted">Missing / Pending</span><strong>{artworkDiag.coversMissing + artworkDiag.coversPending}</strong></div>
                <div className="dp-stats-kpi"><span className="dp-muted">Unavailable Upstream</span><strong>{artworkDiag.coversUnavailableUpstream}</strong></div>
                <div className="dp-stats-kpi"><span className="dp-muted">Failed / Corrupted</span><strong>{artworkDiag.coversFailed + artworkDiag.coversCorrupted}</strong></div>
                <div className="dp-stats-kpi"><span className="dp-muted">Manual Overrides</span><strong>{artworkDiag.manualOverridesActive} ({artworkDiag.manualAlbumOverrides} album · {artworkDiag.manualTrackOverrides} track)</strong></div>
                <div className="dp-stats-kpi"><span className="dp-muted">Pinned Artwork</span><strong>{artworkDiag.pinnedAssetCount} ({(artworkDiag.pinnedAssetBytes / 1024).toFixed(1)} KB)</strong></div>
                <div className="dp-stats-kpi"><span className="dp-muted">Unpinned Cache</span><strong>{artworkDiag.cachedAssetCount} ({(artworkDiag.cachedAssetBytes / 1024).toFixed(1)} KB)</strong></div>
              </div>

              <div className="dp-muted" style={{ fontSize: '0.76rem' }}>
                <strong>Precedence:</strong> {artworkDiag.precedence.join(' → ')}
              </div>

              {artworkDiag.tracks.length > 0 && (
                <div className="dp-stack" style={{ gap: '0.3rem' }}>
                  <strong style={{ fontSize: '0.84rem' }}>Offline Track Artwork Status ({artworkDiag.tracks.length})</strong>
                  {artworkDiag.tracks.slice(0, 80).map((t) => (
                    <div key={`${t.logicalLibraryId}:${t.trackId}`} className="dp-music-completion-row">
                      <div className="dp-row-between" style={{ gap: '0.4rem', flexWrap: 'wrap' }}>
                        <strong>{t.title} — <span className="dp-muted">{t.album}</span></strong>
                        <div className="dp-row" style={{ gap: '0.3rem', flexWrap: 'wrap' }}>
                          <span className="dp-badge">Audio: {t.audioDownloaded ? 'Downloaded' : 'Unverified'}</span>
                          <span className="dp-badge">Source: {t.artworkSource}</span>
                          <span className="dp-badge">Status: {t.artworkStatus}</span>
                        </div>
                      </div>
                      <div className="dp-muted" style={{ fontSize: '0.74rem' }}>
                        Local: {t.localAvailable ? 'Yes' : 'No'} · Dimensions: {t.dimensions} · Size: {(t.sizeBytes / 1024).toFixed(1)} KB · Rev: {t.cacheRevision} · Hash: {t.hashPrefix}
                        {t.lastSuccessAt ? ` · Last OK: ${new Date(t.lastSuccessAt).toLocaleString()}` : ''}
                      </div>
                      {t.lastError && (
                        <div className="dp-muted" style={{ fontSize: '0.73rem', color: 'var(--dp-danger, #b3261e)' }}>
                          Last error (sanitized): {t.lastError}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </>
          ) : (
            <div className="dp-muted">Loading artwork diagnostics…</div>
          )}
        </div>
      )}
    </div>
  );
};
