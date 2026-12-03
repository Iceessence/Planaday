import React, { useEffect, useState, useSyncExternalStore } from 'react';
import { Calendar, Music2, Pause, Play, SkipBack, SkipForward, WifiOff, X } from 'lucide-react';
import { useApp } from '../../core/AppContext';
import { getListeningDigestForDate, getLocalDateIso, type DateListeningDigest } from '../../core/musicAnalytics';
import { musicPlayer } from '../../core/musicPlayer';
import { formatHalfStars } from '../../core/musicRatings';
import { fetchPlaylistDetail, getServersForActiveProfile, type NavidromeTrack } from '../../core/navidrome';
import { getOfflineProfileScope, offlineMusicDb, offlineMusicManager } from '../../core/offlineMusic';
import { MusicArtwork } from '../../modules/music/MusicArtwork';

function openSavedMusicView(viewId: string, setActiveView: (v: 'music') => void) {
  try {
    window.sessionStorage?.setItem('planaday_pending_music_saved_view', viewId);
    window.dispatchEvent(new CustomEvent('planaday:open-music-saved-view', { detail: { viewId } }));
  } catch {
    // ignore storage limits
  }
  setActiveView('music');
}

export const MusicWidget: React.FC<{ title?: string; compact?: boolean; savedViewId?: string }> = React.memo(
  ({ title = 'Music & Listening', compact = false, savedViewId }) => {
    const { settings, setActiveView, pushToast } = useApp();
    const snap = useSyncExternalStore(musicPlayer.subscribe, musicPlayer.getSnapshot);
    const [offlineCount, setOfflineCount] = useState(0);
    const [todayMin, setTodayMin] = useState(0);

    const profileScope = getOfflineProfileScope(settings);
    const musicCfg = settings.musicConfig;
    const servers = getServersForActiveProfile(musicCfg?.servers ?? [], settings.activeProfileId);
    const activeServer = servers.find((s) => s.id === musicCfg?.activeServerId) ?? servers[0] ?? null;

    const allSavedViews = musicCfg?.librarySavedViews ?? [];
    const boundSavedView = savedViewId ? allSavedViews.find((v) => v.id === savedViewId) ?? null : null;
    const dashboardSavedViews = allSavedViews.filter((v) => v.pinnedToDashboard);

    useEffect(() => {
      const todayIso = getLocalDateIso();
      void Promise.all([
        offlineMusicManager.listOfflineTracks(profileScope),
        offlineMusicDb.listeningEvents.where('profileScope').equals(profileScope).filter((e) => e.dateIso === todayIso).toArray(),
      ]).then(([off, evs]) => {
        setOfflineCount(off.length);
        setTodayMin(Math.round(evs.reduce((s, h) => s + (h.listenedSec || 0), 0) / 60));
      });
    }, [profileScope, snap.currentTrack?.id]);

    const startRoutinePlaylist = async (playlistId: string | null | undefined, label: string) => {
      if (!activeServer || !playlistId) {
        setActiveView('music');
        return;
      }
      const detail = await fetchPlaylistDetail(activeServer, playlistId, { settings });
      if (detail?.entries?.length) {
        musicPlayer.setContext(activeServer, settings, profileScope);
        await musicPlayer.playQueue(detail.entries, 0, true, {
          playlistId: detail.id,
          playlistName: detail.name,
          queueSource: 'manual_playlist',
        });
        pushToast(`Playing ${label}: ${detail.name}`);
      } else {
        pushToast(`No tracks found for ${label}.`);
      }
    };

    return (
      <section className="dp-card dp-stack" style={{ gap: '0.55rem' }} aria-label={title}>
        <div className="dp-row-between">
          <strong style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
            <Music2 size={16} /> {title}
          </strong>
          <button type="button" className="dp-btn dp-btn-sm" onClick={() => setActiveView('music')}>
            Open Music
          </button>
        </div>

        {snap.currentTrack ? (
          <div className="dp-row-between" style={{ gap: '0.5rem', flexWrap: 'wrap' }}>
            <div className="dp-row" style={{ gap: '0.55rem', minWidth: 0, flex: 1, alignItems: 'center' }}>
              <MusicArtwork
                profileScope={profileScope}
                server={activeServer}
                settings={settings}
                track={snap.currentTrack}
                resolvedOverride={snap.currentArtwork}
                variant="thumb"
                size={42}
                iconKind="music"
              />
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ fontWeight: 700, fontSize: '0.9rem' }}>{snap.currentTrack.title}</div>
                <div className="dp-muted" style={{ fontSize: '0.78rem' }}>
                  {snap.currentTrack.artist} · {snap.currentTrack.album}
                </div>
              </div>
            </div>
            <div className="dp-row" style={{ gap: '0.25rem' }}>
              <button type="button" className="dp-btn dp-btn-sm" aria-label="Previous" onClick={() => void musicPlayer.previous()}>
                <SkipBack size={14} />
              </button>
              <button type="button" className="dp-btn dp-btn-sm primary" aria-label={snap.playing ? 'Pause' : 'Play'} onClick={() => void musicPlayer.togglePlayPause()}>
                {snap.playing ? <Pause size={14} /> : <Play size={14} />}
              </button>
              <button type="button" className="dp-btn dp-btn-sm" aria-label="Next" onClick={() => void musicPlayer.next()}>
                <SkipForward size={14} />
              </button>
            </div>
          </div>
        ) : (
          <div className="dp-muted" style={{ fontSize: '0.82rem' }}>
            {activeServer ? `Ready on ${activeServer.name}` : 'Connect Navidrome in Music to stream or download offline.'}
          </div>
        )}

        {/* Bound Saved View (Custom Tabs) or Dashboard-Pinned Saved Views */}
        {(boundSavedView || dashboardSavedViews.length > 0) && (
          <div className="dp-row" style={{ flexWrap: 'wrap', gap: '0.35rem' }}>
            {boundSavedView && (
              <button
                type="button"
                className="dp-btn dp-btn-sm dp-btn-primary"
                onClick={() => openSavedMusicView(boundSavedView.id, setActiveView)}
              >
                {boundSavedView.emoji || '📌'} Open View: {boundSavedView.name}
              </button>
            )}
            {!boundSavedView &&
              dashboardSavedViews.map((v) => (
                <button
                  key={v.id}
                  type="button"
                  className="dp-btn dp-btn-sm"
                  onClick={() => openSavedMusicView(v.id, setActiveView)}
                >
                  {v.emoji || '📌'} {v.name}
                </button>
              ))}
          </div>
        )}

        {!compact && (
          <div className="dp-row" style={{ flexWrap: 'wrap', gap: '0.35rem' }}>
            {musicCfg?.pomodoroPlaylistId && (
              <button type="button" className="dp-btn dp-btn-sm" onClick={() => void startRoutinePlaylist(musicCfg.pomodoroPlaylistId, 'Focus Playlist')}>
                🎯 Focus Mix
              </button>
            )}
            {musicCfg?.workoutPlaylistId && (
              <button type="button" className="dp-btn dp-btn-sm" onClick={() => void startRoutinePlaylist(musicCfg.workoutPlaylistId, 'Workout Playlist')}>
                🏋️ Workout Mix
              </button>
            )}
            {musicCfg?.relaxPlaylistId && (
              <button type="button" className="dp-btn dp-btn-sm" onClick={() => void startRoutinePlaylist(musicCfg.relaxPlaylistId, 'Relaxation Playlist')}>
                🌙 Relax Mix
              </button>
            )}
            {offlineCount > 0 && (
              <button
                type="button"
                className="dp-btn dp-btn-sm"
                onClick={async () => {
                  const off = await offlineMusicManager.listOfflineTracks(profileScope);
                  if (off.length) {
                    musicPlayer.setContext(activeServer, settings, profileScope);
                    void musicPlayer.playQueue(off.map((r) => r.track), 0, true);
                  }
                }}
              >
                <WifiOff size={13} /> Offline ({offlineCount})
              </button>
            )}
            {todayMin > 0 && <span className="dp-badge">🎧 {todayMin} min listened today</span>}
          </div>
        )}
      </section>
    );
  }
);

export const ListeningStatsSummary: React.FC<{ days?: number; dateIso?: string; label?: string }> = React.memo(
  ({ days = 7, dateIso, label = 'Listening' }) => {
    const { settings, pushToast } = useApp();
    const [stats, setStats] = useState<{
      plays: number;
      minutes: number;
      topArtist: string;
      events: NavidromeTrack[];
    } | null>(null);
    const [openDigest, setOpenDigest] = useState(false);
    const [digest, setDigest] = useState<DateListeningDigest | null>(null);
    const profileScope = getOfflineProfileScope(settings);
    const targetDate = dateIso || getLocalDateIso();

    useEffect(() => {
      if (settings.musicConfig?.showStatsInSpreads === false) {
        setStats(null);
        return;
      }
      const [y, m, d] = targetDate.split('-').map(Number);
      const endDt = new Date(Date.UTC(y || 2026, (m || 1) - 1, d || 1));
      const startDt = new Date(endDt.getTime() - Math.max(0, days - 1) * 86_400_000);
      const fromIso = startDt.toISOString().slice(0, 10);
      const toIso = endDt.toISOString().slice(0, 10);

      void offlineMusicDb.listeningEvents
        .where('profileScope')
        .equals(profileScope)
        .filter((e) => e.dateIso >= fromIso && e.dateIso <= toIso)
        .toArray()
        .then(async (list) => {
          if (!list.length) {
            setStats(null);
            return;
          }
          const totalMin = Math.round(list.reduce((s, h) => s + (h.listenedSec || 0), 0) / 60);
          const byArtist = new Map<string, number>();
          for (const h of list) byArtist.set(h.artist, (byArtist.get(h.artist) ?? 0) + (h.listenedSec || 0));
          const top = Array.from(byArtist.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] || '';
          const tracks: NavidromeTrack[] = list.map((ev) => ({
            id: ev.trackId,
            serverId: ev.serverId,
            title: ev.title,
            artist: ev.artist,
            album: ev.album,
            durationSec: ev.durationSec,
          }));
          setStats({
            plays: list.filter((e) => e.qualifiedPlay).length || list.length,
            minutes: totalMin,
            topArtist: top,
            events: tracks,
          });
        });
    }, [days, targetDate, profileScope, settings.musicConfig?.showStatsInSpreads]);

    useEffect(() => {
      if (!openDigest) return;
      void getListeningDigestForDate(profileScope, targetDate).then(setDigest);
    }, [openDigest, profileScope, targetDate]);

    if (!stats) return null;

    return (
      <div style={{ display: 'inline-flex', flexDirection: 'column', gap: '0.35rem' }}>
        <button
          type="button"
          className="dp-badge"
          style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', cursor: 'pointer', border: '1px solid var(--dp-border)' }}
          onClick={() => setOpenDigest((v) => !v)}
          title="Click to view songs played, sessions, rating changes, and replay"
        >
          <Music2 size={13} /> {label}: {stats.plays} plays ({stats.minutes}m{stats.topArtist ? ` · Top: ${stats.topArtist}` : ''})
        </button>

        {openDigest && digest && (
          <div className="dp-card dp-stack" style={{ padding: '0.6rem', gap: '0.4rem', minWidth: 260, maxWidth: 420 }}>
            <div className="dp-row-between">
              <strong style={{ fontSize: '0.82rem' }}><Calendar size={13} style={{ verticalAlign: '-2px' }} /> Music on {digest.dateIso}</strong>
              <button type="button" className="dp-btn dp-btn-sm" onClick={() => setOpenDigest(false)} aria-label="Close music summary">
                <X size={12} />
              </button>
            </div>
            <div className="dp-muted" style={{ fontSize: '0.75rem' }}>
              {digest.totalMinutes} min · {digest.sessions.length} session(s) · {digest.uniqueArtists.length} artists · {digest.newDiscoveries.length} discoveries · {digest.ratingChanges.length} rating change(s)
            </div>
            {digest.events.slice(0, 6).map((ev) => (
              <div key={ev.id} className="dp-row-between" style={{ fontSize: '0.76rem' }}>
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {ev.startedAt.slice(11, 16)} · <strong>{ev.title}</strong> ({ev.artist})
                </span>
                <span className="dp-muted">{Math.round(ev.listenedSec)}s</span>
              </div>
            ))}
            {digest.ratingChanges.length > 0 && (
              <div className="dp-muted" style={{ fontSize: '0.73rem' }}>
                Rated: {digest.ratingChanges.slice(0, 3).map((rc) => `${rc.title} (${formatHalfStars(rc.newHalfStars)})`).join(', ')}
              </div>
            )}
            {stats.events.length > 0 && (
              <button
                type="button"
                className="dp-btn dp-btn-sm dp-btn-primary"
                onClick={() => {
                  const servers = getServersForActiveProfile(settings.musicConfig?.servers ?? [], settings.activeProfileId);
                  const activeServer = servers.find((s) => s.id === settings.musicConfig?.activeServerId) ?? servers[0] ?? null;
                  musicPlayer.setContext(activeServer, settings, profileScope);
                  void musicPlayer.playQueue(stats.events, 0, true);
                  pushToast(`Replaying ${stats.events.length} songs from ${label}`);
                }}
              >
                <Play size={12} /> Replay Period ({stats.events.length} tracks)
              </button>
            )}
          </div>
        )}
      </div>
    );
  }
);
