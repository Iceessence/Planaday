import React, { useState } from 'react';
import { ListPlus, X } from 'lucide-react';
import {
  createNavidromePlaylist,
  fetchPlaylistDetail,
  updateNavidromePlaylist,
  type NavidromePlaylist,
  type NavidromeTrack,
} from '../../core/navidrome';
import type { AppSettings, NavidromeServerConfig } from '../../core/types';

interface PlaylistManagerModalProps {
  open: boolean;
  server: NavidromeServerConfig | null;
  settings: Pick<AppSettings, 'operatingMode' | 'syncServerUrl' | 'syncFallbackUrl' | 'syncAuthToken'>;
  tracks: NavidromeTrack[];
  defaultName?: string;
  existingPlaylists: NavidromePlaylist[];
  onClose: () => void;
  onCompleted: (msg: string) => void;
}

export const PlaylistManagerModal: React.FC<PlaylistManagerModalProps> = ({
  open,
  server,
  settings,
  tracks,
  defaultName = 'New Playlist',
  existingPlaylists,
  onClose,
  onCompleted,
}) => {
  const [mode, setMode] = useState<'new' | 'existing'>(existingPlaylists.length > 0 ? 'existing' : 'new');
  const [newName, setNewName] = useState(defaultName);
  const [targetPlaylistId, setTargetPlaylistId] = useState(existingPlaylists[0]?.id || '');
  const [allowDuplicates, setAllowDuplicates] = useState(false);
  const [busyText, setBusyText] = useState('');
  const [errorText, setErrorText] = useState('');

  if (!open || !server) return null;

  const eligible = tracks.filter((t) => t.serverId === server.id);

  const handleApply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!eligible.length || busyText) return;
    setErrorText('');

    const rawIds = eligible.map((t) => t.id);
    const idsToAdd = allowDuplicates ? rawIds : Array.from(new Set(rawIds));

    try {
      if (mode === 'new') {
        const cleanName = newName.trim() || 'New Playlist';
        setBusyText(`Creating "${cleanName}" (${idsToAdd.length} tracks)…`);
        const first = idsToAdd.slice(0, 50);
        const created = await createNavidromePlaylist(server, cleanName, first, { settings });
        if (!created.ok || !created.playlistId) {
          throw new Error(created.error || 'Could not create playlist.');
        }
        for (let i = 50; i < idsToAdd.length; i += 50) {
          setBusyText(`Adding ${Math.min(i + 50, idsToAdd.length)} / ${idsToAdd.length} tracks…`);
          const up = await updateNavidromePlaylist(server, created.playlistId, { songIdToAdd: idsToAdd.slice(i, i + 50) }, { settings });
          if (!up.ok) throw new Error(up.error || 'Batch update failed mid-way.');
        }
        onCompleted(`Created playlist "${cleanName}" with ${idsToAdd.length} tracks.`);
      } else {
        const pid = targetPlaylistId || existingPlaylists[0]?.id;
        if (!pid) throw new Error('Select a destination playlist.');
        let finalIds = idsToAdd;
        if (!allowDuplicates) {
          setBusyText('Checking existing tracks to prevent duplicates…');
          const detail = await fetchPlaylistDetail(server, pid, { settings }).catch(() => null);
          const already = new Set((detail?.entries ?? []).map((x) => x.id));
          finalIds = idsToAdd.filter((id) => !already.has(id));
        }
        if (!finalIds.length) {
          onCompleted('All selected tracks are already in that playlist (duplicates skipped).');
          return;
        }
        for (let i = 0; i < finalIds.length; i += 50) {
          setBusyText(`Adding ${Math.min(i + 50, finalIds.length)} / ${finalIds.length} tracks…`);
          const up = await updateNavidromePlaylist(server, pid, { songIdToAdd: finalIds.slice(i, i + 50) }, { settings });
          if (!up.ok) throw new Error(up.error || 'Could not append tracks.');
        }
        const targetName = existingPlaylists.find((p) => p.id === pid)?.name || 'playlist';
        onCompleted(`Added ${finalIds.length} tracks to "${targetName}".`);
      }
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : 'Playlist operation failed.');
    } finally {
      setBusyText('');
    }
  };

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 960,
        background: 'rgb(15 15 22 / 0.68)',
        display: 'grid',
        placeItems: 'center',
        padding: '1rem',
      }}
      role="dialog"
      aria-modal="true"
      aria-label="Add to or Create Playlist"
    >
      <form
        className="dp-card dp-stack"
        style={{ width: 'min(94vw, 500px)', backgroundColor: 'var(--dp-paper)', gap: '0.75rem' }}
        onSubmit={(e) => void handleApply(e)}
      >
        <div className="dp-row-between">
          <strong>
            <ListPlus size={16} style={{ verticalAlign: '-2px' }} aria-hidden="true" /> Playlist Action ({eligible.length} tracks)
          </strong>
          <button type="button" className="dp-btn dp-btn-sm" aria-label="Close" onClick={onClose}>
            <X size={15} aria-hidden="true" />
          </button>
        </div>

        <div className="dp-row" style={{ gap: '0.4rem' }}>
          <button type="button" className={`dp-btn dp-btn-sm ${mode === 'new' ? 'dp-btn-primary' : ''}`} onClick={() => setMode('new')}>
            Create New Playlist
          </button>
          {existingPlaylists.length > 0 && (
            <button type="button" className={`dp-btn dp-btn-sm ${mode === 'existing' ? 'dp-btn-primary' : ''}`} onClick={() => setMode('existing')}>
              Add to Existing ({existingPlaylists.length})
            </button>
          )}
        </div>

        {mode === 'new' ? (
          <label className="dp-stack" style={{ gap: 4 }}>
            <span>Playlist Name</span>
            <input className="dp-input" value={newName} onChange={(e) => setNewName(e.target.value)} required />
          </label>
        ) : (
          <label className="dp-stack" style={{ gap: 4 }}>
            <span>Destination Playlist</span>
            <select className="dp-input" value={targetPlaylistId} onChange={(e) => setTargetPlaylistId(e.target.value)}>
              {existingPlaylists.map((p) => (
                <option key={p.id} value={p.id}>{p.name} ({p.songCount} songs)</option>
              ))}
            </select>
          </label>
        )}

        <label className="dp-row" style={{ gap: 6, fontSize: '0.82rem' }}>
          <input type="checkbox" checked={allowDuplicates} onChange={(e) => setAllowDuplicates(e.target.checked)} />
          Allow duplicate tracks in playlist
        </label>

        {busyText && <div className="dp-music-pending-bar">{busyText}</div>}
        {errorText && <div className="dp-banner danger" style={{ margin: 0 }}>{errorText}</div>}

        <div className="dp-row-between">
          <button type="button" className="dp-btn" onClick={onClose} disabled={Boolean(busyText)}>Cancel</button>
          <button type="submit" className="dp-btn dp-btn-primary" disabled={Boolean(busyText) || !eligible.length}>
            {mode === 'new' ? 'Create Playlist' : 'Add Tracks'}
          </button>
        </div>
      </form>
    </div>
  );
};
