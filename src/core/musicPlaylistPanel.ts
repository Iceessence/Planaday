import type { NavidromeTrack } from './navidrome';

/** Prompt 1.10E: opens the shared Add to Playlist panel for one song from anywhere in Planaday, without changing playback. */
export const MUSIC_PLAYLIST_PANEL_EVENT = 'planaday:music-playlist';

export function openPlaylistPanel(track: NavidromeTrack): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(MUSIC_PLAYLIST_PANEL_EVENT, { detail: track }));
}
