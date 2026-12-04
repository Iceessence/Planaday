import { useEffect, useMemo, useRef, useState } from 'react';
import { ListPlus, Star, X } from 'lucide-react';
import { useApp } from '../../core/AppContext';
import { resolveLogicalLibraryId } from '../../core/musicLibraryIdentity';
import { musicPlayer } from '../../core/musicPlayer';
import { createNavidromePlaylist, getServersForActiveProfile, type NavidromeTrack } from '../../core/navidrome';
import { isRecordReadOnly } from '../../core/recordVisibility';
import {
  cachedProviderPlaylists, canEditProviderPlaylist, createManagedPlaylist, flushProviderPlaylists,
  loadProviderPlaylists, managedContains, managedMusicPlaylists, managedPlaylistTracks, providerContains,
  queueProviderMembership, refreshProviderMembership, refreshProviderPlaylists, setManagedMembership,
  setManagedPlaylistFavorite, toggleProviderPlaylistFavorite,
} from '../../core/musicPlaylists';

type QuickPlaylist = {
  id: string; name: string; description: string; editable: boolean; included?: boolean;
  favorite: boolean; recent: number;
  setIncluded: (include: boolean) => Promise<void>;
  toggleFavorite: () => Promise<void>;
  play?: () => void;
  inspect?: () => Promise<void>;
};

export function PlaylistQuickPanel({ track, onClose }: { track: NavidromeTrack; onClose: () => void }) {
  const { settings, records } = useApp();
  const servers = useMemo(() => getServersForActiveProfile(settings.musicConfig?.servers ?? [], settings.activeProfileId), [settings]);
  const server = servers.find(item => item.id === track.serverId) ?? null;
  const library = resolveLogicalLibraryId(server, track.serverId);
  const dialog = useRef<HTMLDialogElement>(null);
  const [provider, setProvider] = useState(() => cachedProviderPlaylists(server, settings));
  const [term, setTerm] = useState('');
  const [name, setName] = useState('');
  const [destination, setDestination] = useState('planaday');
  const [selection, setSelection] = useState<string[]>([]);
  const [undo, setUndo] = useState<Array<{ row: QuickPlaylist; previous: boolean }>>([]);
  const [recent, setRecent] = useState<string[]>([]);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  useEffect(() => {
    if (!server) return;
    let active = true;
    const update = async () => {
      const cached = await loadProviderPlaylists(server, settings);
      if (active) setProvider(cached);
      if (!navigator.onLine) return;
      await flushProviderPlaylists(server, settings);
      const live = await refreshProviderPlaylists(server, settings);
      if (active) setProvider(live);
      // An unopened playlist can be inspected on demand. Warm favorites, recents and the first few rows.
      const ids = [...new Set([...live.recent, ...live.favorites, ...live.playlists.map(item => item.id)])].slice(0, 12);
      for (const id of ids) {
        if (!active) return;
        const state = await refreshProviderMembership(server, settings, id);
        if (active) setProvider(state);
      }
    };
    const refresh = () => { void update().catch(() => undefined); };
    refresh();
    window.addEventListener('online', refresh);
    return () => { active = false; window.removeEventListener('online', refresh); };
  }, [server, settings]);

  const flush = () => {
    if (!server) return;
    void flushProviderPlaylists(server, settings).then(() => loadProviderPlaylists(server, settings)).then(setProvider).catch(() => undefined);
  };

  const planaday: QuickPlaylist[] = managedMusicPlaylists(records).map(item => ({
    id: item.id, name: item.title, description: 'Planaday', editable: !isRecordReadOnly(item),
    included: managedContains(records, item.id, library, track.id), favorite: Boolean(item.payload.favorite),
    recent: recent.indexOf(item.id),
    setIncluded: async include => { await setManagedMembership(item, library, track, include); },
    toggleFavorite: async () => { await setManagedPlaylistFavorite(item, !item.payload.favorite); },
    play: () => { void musicPlayer.playQueue(managedPlaylistTracks(records, item.id, servers)); },
  }));
  const navidrome: QuickPlaylist[] = server ? provider.playlists.map(item => ({
    id: `provider:${item.id}`, name: item.name, description: item.owner ? `Navidrome · ${item.owner}` : 'Navidrome',
    editable: canEditProviderPlaylist(item, server), included: providerContains(provider, item.id, track.id),
    favorite: provider.favorites.includes(item.id), recent: provider.recent.indexOf(item.id),
    setIncluded: async include => { setProvider(await queueProviderMembership(server, settings, item, track.id, include)); },
    toggleFavorite: async () => setProvider(await toggleProviderPlaylistFavorite(server, settings, item.id)),
    inspect: async () => setProvider(await refreshProviderMembership(server, settings, item.id)),
  })) : [];
  const rows = [...planaday, ...navidrome].filter(row => row.name.toLocaleLowerCase().includes(term.trim().toLocaleLowerCase()))
    .sort((a, b) => Number(b.favorite) - Number(a.favorite) || (a.recent < 0 ? 100 : a.recent) - (b.recent < 0 ? 100 : b.recent) || a.name.localeCompare(b.name));

  const apply = async (include: boolean) => {
    setBusy(true);
    const completed: typeof undo = [];
    let changed = 0;
    try {
      for (const row of rows) {
        if (!row.editable || !selection.includes(row.id) || row.included === include) continue;
        await row.setIncluded(include);
        if (row.included !== undefined) completed.push({ row, previous: row.included });
        changed++;
      }
      setRecent(value => [...new Set([...selection, ...value])].slice(0, 15));
      setSelection([]);
      setNotice(changed ? `${include ? 'Added to' : 'Removed from'} ${changed} ${changed === 1 ? 'playlist' : 'playlists'}. Navidrome changes sync when reachable.` : 'The selected playlists already match this choice.');
    } catch { setNotice('Some playlists could not be updated.'); }
    finally { setUndo(completed); setBusy(false); flush(); }
  };

  return <dialog ref={dialog} className="dp-card dp-playlist-quick" aria-labelledby="dp-playlist-quick-title"
    onClose={onClose} onCancel={event => { event.preventDefault(); onClose(); }}>
    <div className="dp-stack" style={{ gap: '0.65rem' }}>
      <header className="dp-row dp-between"><h2 id="dp-playlist-quick-title">Add to Playlist</h2>
        <button type="button" className="dp-music-icon-btn" aria-label="Close playlists" onClick={onClose}><X size={19} /></button></header>
      <p className="dp-muted">{track.title} · {track.artist}</p>
      <input className="dp-input" aria-label="Search playlists" type="search" placeholder="Search playlists" value={term} onChange={event => setTerm(event.target.value)} />
      <div className="dp-playlist-quick-list">
        {!rows.length && <p className="dp-muted">{term ? 'No matching playlists.' : 'No playlists available yet.'}</p>}
        {rows.map(row => <div className="dp-playlist-quick-row" key={row.id}>
          <label><input type="checkbox" checked={selection.includes(row.id)} disabled={!row.editable || busy}
            onChange={event => setSelection(value => event.target.checked ? [...value, row.id] : value.filter(id => id !== row.id))} />
            <span><strong>{row.name}</strong><small className="dp-muted">{row.description} · {row.editable ? 'Can edit' : 'Read-only'}{row.included ? ' · Contains this song' : ''}</small></span></label>
          {row.inspect && row.included === undefined && <button type="button" className="dp-btn dp-btn-sm" onClick={() => void row.inspect?.().catch(() => setNotice('Playlist membership is unavailable offline.'))}>Check</button>}
          {row.play && row.included && <button type="button" className="dp-btn dp-btn-sm" onClick={row.play}>Play playlist</button>}
          <button type="button" className="dp-music-icon-btn" aria-label={`Favorite ${row.name}`} aria-pressed={row.favorite}
            disabled={!row.editable && !row.inspect} onClick={() => void row.toggleFavorite().catch(() => setNotice('Could not save favorite.'))}><Star size={16} fill={row.favorite ? 'currentColor' : 'none'} /></button>
        </div>)}
      </div>
      <div className="dp-row dp-playlist-quick-actions">
        <button type="button" className="dp-btn primary" disabled={busy || !selection.length} onClick={() => void apply(true)}>Add selected</button>
        <button type="button" className="dp-btn" disabled={busy || !selection.length} onClick={() => void apply(false)}>Remove selected</button>
        {!!undo.length && <button type="button" className="dp-btn" disabled={busy} onClick={async () => {
          setBusy(true);
          try { for (const item of undo) await item.row.setIncluded(item.previous); setUndo([]); setNotice('Playlist change undone.'); }
          catch { setNotice('The playlist change could not be fully undone.'); }
          finally { setBusy(false); flush(); }
        }}>Undo</button>}
      </div>
      <form className="dp-row dp-playlist-quick-actions" onSubmit={async event => {
        event.preventDefault(); setBusy(true);
        try {
          if (destination === 'provider' && server) {
            const result = await createNavidromePlaylist(server, name.slice(0, 150), [track.id], { settings });
            if (!result.ok) throw new Error('Playlist creation failed.');
            setProvider(await refreshProviderPlaylists(server, settings));
          } else {
            const item = await createManagedPlaylist(name);
            await setManagedMembership(item, library, track, true);
          }
          setName(''); setNotice('Playlist created with this song.');
        } catch { setNotice('Could not create the playlist. Check the connection and your permissions.'); }
        finally { setBusy(false); }
      }}>
        <input className="dp-input" aria-label="New playlist name" placeholder="New playlist name" maxLength={150} value={name} onChange={event => setName(event.target.value)} />
        <select className="dp-input" aria-label="New playlist service" value={destination} onChange={event => setDestination(event.target.value)}>
          <option value="planaday">Planaday</option>{server && <option value="provider">Navidrome</option>}
        </select>
        <button className="dp-btn" disabled={busy || !name.trim()} type="submit"><ListPlus size={17} /> Create and add</button>
      </form>
      {notice && <p role="status" className="dp-muted">{notice}</p>}
    </div>
  </dialog>;
}
