import { db } from './db';
import { resolveLogicalLibraryId } from './musicLibraryIdentity';
import { fetchPlaylistDetail, fetchPlaylists, updateNavidromePlaylist, type NavidromePlaylist, type NavidromeTrack } from './navidrome';
import { getOfflineProfileScope, offlineMusicDb } from './offlineMusic';
import { sha256Bytes } from './portableCrypto';
import { isRecordReadOnly } from './recordVisibility';
import { createRecord, updateRecord } from './repository';
import type { AppSettings, LifeRecord, NavidromeServerConfig } from './types';

const LIST = 'planaday.music.playlist';
const MEMBER = 'planaday.music.playlist.member';

type ManagedPlaylist = { kind: typeof LIST; favorite?: boolean };
type ManagedMembership = {
  kind: typeof MEMBER;
  playlistId: string;
  libraryId: string;
  track: NavidromeTrack;
  included: boolean;
};

export function managedMusicPlaylists(records: LifeRecord[]): Array<LifeRecord<ManagedPlaylist>> {
  return records.filter((r): r is LifeRecord<ManagedPlaylist> => r.type === 'saved_view' && !r.deletedAt && r.payload?.kind === LIST);
}

function membershipId(playlistId: string, libraryId: string, songId: string): string {
  const hash = sha256Bytes(new TextEncoder().encode(JSON.stringify([playlistId, libraryId, songId])));
  return `music_membership_${Array.from(hash, v => v.toString(16).padStart(2, '0')).join('')}`;
}

function managedMemberships(records: LifeRecord[], playlistId: string): Array<LifeRecord<ManagedMembership>> {
  return records.filter((r): r is LifeRecord<ManagedMembership> =>
    r.type === 'saved_view' && !r.deletedAt && r.payload?.kind === MEMBER && r.payload.playlistId === playlistId);
}

export function managedContains(records: LifeRecord[], playlistId: string, libraryId: string, songId: string): boolean {
  return Boolean(records.find(r => r.id === membershipId(playlistId, libraryId, songId) && !r.deletedAt && r.payload?.included));
}

export function managedPlaylistTracks(records: LifeRecord[], playlistId: string, servers: NavidromeServerConfig[]): NavidromeTrack[] {
  const byLibrary = new Map(servers.map(server => [resolveLogicalLibraryId(server), server.id]));
  return managedMemberships(records, playlistId).filter(r => r.payload.included)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
    .map(r => ({ ...r.payload.track, serverId: byLibrary.get(r.payload.libraryId) ?? r.payload.track.serverId }));
}

export async function createManagedPlaylist(name: string) {
  const title = name.trim().slice(0, 150);
  if (!title) throw new Error('Enter a playlist name.');
  return createRecord<ManagedPlaylist>('saved_view', title, { kind: LIST }, { category: 'Music playlists' });
}

export async function setManagedPlaylistFavorite(record: LifeRecord<ManagedPlaylist>, favorite: boolean) {
  return updateRecord<ManagedPlaylist>(record.id, current => ({ ...current, payload: { ...current.payload, favorite } }));
}

export async function setManagedMembership(
  playlist: LifeRecord<ManagedPlaylist>, libraryId: string, track: NavidromeTrack, included: boolean,
) {
  if (isRecordReadOnly(playlist)) throw new Error('This playlist is read-only.');
  const id = membershipId(playlist.id, libraryId, track.id);
  const existing = await db.records.get(id);
  if (!existing && !included) return;
  const label = included ? 'Add song to playlist' : 'Remove song from playlist';
  if (existing) {
    const changed = await updateRecord<ManagedMembership>(id, r => ({ ...r, deletedAt: null, payload: { ...r.payload, included } }), { undoLabel: label });
    if (!changed) throw new Error('The playlist membership is read-only.');
    return;
  }
  const { queueEntryId, path, ...portableTrack } = track;
  await createRecord<ManagedMembership>('saved_view', track.title, {
    kind: MEMBER, playlistId: playlist.id, libraryId, track: portableTrack, included,
  }, { id, workspaceId: playlist.workspaceId, category: 'Music playlist members',
    ownerProfileId: playlist.ownerProfileId, sharedWithAll: playlist.sharedWithAll,
    sharedWithProfileIds: playlist.sharedWithProfileIds }, { undoLabel: label });
}

interface MembershipIntent {
  playlistId: string;
  trackId: string;
  included: boolean;
  revision: string;
}
export interface ProviderPlaylistsState {
  playlists: NavidromePlaylist[];
  members: Record<string, string[]>;
  favorites: string[];
  recent: string[];
  pending: MembershipIntent[];
}

const empty = (): ProviderPlaylistsState => ({ playlists: [], members: {}, favorites: [], recent: [], pending: [] });
const reads = new Map<string, ProviderPlaylistsState>();
const playbackFlushes = new Map<string, Promise<number>>();
const keyFor = (server: NavidromeServerConfig, settings: AppSettings) =>
  `music-playlists:${getOfflineProfileScope(settings)}:${server.id}`;

export function cachedProviderPlaylists(server: NavidromeServerConfig | null, settings: AppSettings) {
  return server ? reads.get(keyFor(server, settings)) ?? empty() : empty();
}

export async function loadProviderPlaylists(server: NavidromeServerConfig, settings: AppSettings) {
  const id = keyFor(server, settings);
  const stored = await offlineMusicDb.musicSyncMeta.get(id);
  const state = (stored?.value as ProviderPlaylistsState | undefined) ?? empty();
  reads.set(id, state);
  return state;
}

async function changeProviderState(server: NavidromeServerConfig, settings: AppSettings, mutate: (s: ProviderPlaylistsState) => void) {
  const id = keyFor(server, settings);
  return offlineMusicDb.transaction('rw', offlineMusicDb.musicSyncMeta, async () => {
    const state = await loadProviderPlaylists(server, settings);
    mutate(state);
    await offlineMusicDb.musicSyncMeta.put({ id, value: state });
    reads.set(id, state);
    return state;
  });
}

export function canEditProviderPlaylist(playlist: NavidromePlaylist, server: NavidromeServerConfig) {
  return Boolean(playlist.owner && playlist.owner.trim().toLowerCase() === server.username.trim().toLowerCase());
}

export async function refreshProviderPlaylists(server: NavidromeServerConfig, settings: AppSettings) {
  const playlists = await fetchPlaylists(server, { settings, requireSuccess: true });
  return changeProviderState(server, settings, value => { value.playlists = playlists; });
}

export async function refreshProviderMembership(server: NavidromeServerConfig, settings: AppSettings, playlistId: string) {
  const detail = await fetchPlaylistDetail(server, playlistId, { settings });
  if (!detail) return loadProviderPlaylists(server, settings);
  return changeProviderState(server, settings, value => { value.members[playlistId] = (detail.entries ?? []).map(track => track.id); });
}

export async function toggleProviderPlaylistFavorite(server: NavidromeServerConfig, settings: AppSettings, playlistId: string) {
  return changeProviderState(server, settings, value => {
    value.favorites = value.favorites.includes(playlistId) ? value.favorites.filter(id => id !== playlistId) : [...value.favorites, playlistId];
  });
}

export function providerContains(state: ProviderPlaylistsState, playlistId: string, trackId: string): boolean | undefined {
  const change = state.pending.find(intent => intent.playlistId === playlistId && intent.trackId === trackId);
  return change?.included ?? state.members[playlistId]?.includes(trackId);
}

export async function queueProviderMembership(
  server: NavidromeServerConfig, settings: AppSettings, playlist: NavidromePlaylist, trackId: string, included: boolean,
) {
  if (!canEditProviderPlaylist(playlist, server)) throw new Error('This Navidrome playlist is read-only.');
  return changeProviderState(server, settings, state => {
    state.pending = [
      ...state.pending.filter(intent => intent.playlistId !== playlist.id || intent.trackId !== trackId),
      { playlistId: playlist.id, trackId, included, revision: globalThis.crypto?.randomUUID?.() ?? String(Date.now() + Math.random()) },
    ];
    state.recent = [playlist.id, ...state.recent.filter(id => id !== playlist.id)].slice(0, 15);
  });
}

export function flushProviderPlaylists(server: NavidromeServerConfig, settings: AppSettings): Promise<number> {
  const key = keyFor(server, settings);
  const existing = playbackFlushes.get(key);
  if (existing) return existing;
  const flush = (async () => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) return 0;
    let applied = 0;
    const { pending } = await loadProviderPlaylists(server, settings);
    for (const intent of pending) {
      const current = await loadProviderPlaylists(server, settings);
      if (!current.pending.some(item => item.revision === intent.revision)) continue;
      const playlist = await fetchPlaylistDetail(server, intent.playlistId, { settings }).catch(() => null);
      if (!playlist || !canEditProviderPlaylist(playlist, server)) continue;
      const ids = (playlist.entries ?? []).map(track => track.id);
      const matches = ids.flatMap((id, index) => id === intent.trackId ? [index] : []);
      if (intent.included !== (matches.length > 0)) {
        const result = await updateNavidromePlaylist(server, intent.playlistId, intent.included
          ? { songIdToAdd: [intent.trackId] } : { songIndexToRemove: matches }, { settings }).catch(() => ({ ok: false }));
        if (!result.ok) continue;
      }
      await changeProviderState(server, settings, state => {
        state.members[intent.playlistId] = intent.included
          ? matches.length ? ids : [...ids, intent.trackId]
          : ids.filter(id => id !== intent.trackId);
        state.pending = state.pending.filter(item => item.revision !== intent.revision);
      });
      applied++;
    }
    return applied;
  })().finally(() => { playbackFlushes.delete(key); });
  playbackFlushes.set(key, flush);
  return flush;
}
