import React, { useEffect, useState, useSyncExternalStore } from 'react';
import { Music2, Pause, Play, SkipBack, SkipForward, WifiOff } from 'lucide-react';
import { useApp } from '../../core/AppContext';
import { musicPlayer } from '../../core/musicPlayer';
import { fetchPlaylistDetail, getServersForActiveProfile } from '../../core/navidrome';
import { getOfflineProfileScope, offlineMusicDb, offlineMusicManager } from '../../core/offlineMusic';

export const MusicWidget: React.FC<{ title?: string; compact?: boolean }> = React.memo(({ title = 'Music & Listening', compact = false }) => {
  const { settings, setActiveView, pushToast } = useApp();
  const snap = useSyncExternalStore(musicPlayer.subscribe, musicPlayer.getSnapshot);
  const [offlineCount, setOfflineCount] = useState(0);
  const [todayMin, setTodayMin] = useState(0);

  const profileScope = getOfflineProfileScope(settings);
  const musicCfg = settings.musicConfig;
  const servers = getServersForActiveProfile(musicCfg?.servers ?? [], settings.activeProfileId);
  const activeServer = servers.find((s) => s.id === musicCfg?.activeServerId) ?? servers[0] ?? null;

  useEffect(() => {
    const now = new Date();
    const todayIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    void Promise.all([
      offlineMusicManager.listOfflineTracks(profileScope),
      offlineMusicDb.history.where('dateIso').equals(todayIso).filter((h) => h.profileScope === profileScope).toArray(),
    ]).then(([off, hist]) => {
      setOfflineCount(off.length);
      setTodayMin(Math.round(hist.reduce((s, h) => s + (h.listenedSec || h.durationSec || 0), 0) / 60));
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
      await musicPlayer.playQueue(detail.entries, 0, true);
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
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ fontWeight: 700, fontSize: '0.9rem' }}>{snap.currentTrack.title}</div>
            <div className="dp-muted" style={{ fontSize: '0.78rem' }}>
              {snap.currentTrack.artist} · {snap.currentTrack.album}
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
});

export const ListeningStatsSummary: React.FC<{ days?: number; label?: string }> = React.memo(({ days = 7, label = 'Listening' }) => {
  const { settings } = useApp();
  const [stats, setStats] = useState<{ plays: number; minutes: number; topArtist: string } | null>(null);
  const profileScope = getOfflineProfileScope(settings);

  useEffect(() => {
    if (settings.musicConfig?.showStatsInSpreads === false) {
      setStats(null);
      return;
    }
    const cutoff = Date.now() - days * 86400_000;
    void offlineMusicDb.history
      .where('profileScope')
      .equals(profileScope)
      .filter((h) => Date.parse(h.playedAt) >= cutoff)
      .toArray()
      .then((list) => {
        if (!list.length) {
          setStats(null);
          return;
        }
        const totalMin = Math.round(list.reduce((s, h) => s + (h.listenedSec || h.durationSec || 0), 0) / 60);
        const byArtist = new Map<string, number>();
        for (const h of list) byArtist.set(h.artist, (byArtist.get(h.artist) ?? 0) + 1);
        const top = Array.from(byArtist.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] || '';
        setStats({ plays: list.length, minutes: totalMin, topArtist: top });
      });
  }, [days, profileScope, settings.musicConfig?.showStatsInSpreads]);

  if (!stats) return null;
  return (
    <div className="dp-badge" style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}>
      <Music2 size={13} /> {label}: {stats.plays} plays ({stats.minutes}m{stats.topArtist ? ` · Top: ${stats.topArtist}` : ''})
    </div>
  );
});
