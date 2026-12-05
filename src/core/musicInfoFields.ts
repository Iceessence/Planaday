// Prompt 2.1 (MUSIC-21-18): the information a song can show, chosen per surface. Every value comes from the file's
// tags, the server, the player or the user's own ratings; nothing is invented. A value that is not known is omitted
// from compact surfaces and shown as "Not tagged" or "Not reported" in Details. Audio output is described, never
// claimed to be bit-perfect.

import { hasUnknownAlbumIdentity, isPlaceholderMetadata } from './musicLibraryIdentity';
import type { NavidromeTrack } from './navidrome';

export type MusicInfoFieldId =
  | 'artist' | 'featured' | 'albumArtist' | 'album' | 'genre' | 'year' | 'trackNumber' | 'duration'
  | 'format' | 'codec' | 'sampleRate' | 'bitDepth' | 'bitrate' | 'size'
  | 'server' | 'route' | 'download'
  | 'rating' | 'favorite' | 'plays';

export type MusicInfoSurface = 'mini' | 'expanded' | 'queue';

export type MusicInfoGroup = 'song' | 'technical' | 'source' | 'personal';

export const MUSIC_INFO_FIELDS: ReadonlyArray<{ id: MusicInfoFieldId; label: string; group: MusicInfoGroup }> = [
  { id: 'artist', label: 'Artist', group: 'song' },
  { id: 'featured', label: 'Featured artists', group: 'song' },
  { id: 'albumArtist', label: 'Album artist', group: 'song' },
  { id: 'album', label: 'Album', group: 'song' },
  { id: 'genre', label: 'Genre', group: 'song' },
  { id: 'year', label: 'Year', group: 'song' },
  { id: 'trackNumber', label: 'Track number', group: 'song' },
  { id: 'duration', label: 'Duration', group: 'song' },
  { id: 'format', label: 'Format', group: 'technical' },
  { id: 'codec', label: 'Codec', group: 'technical' },
  { id: 'sampleRate', label: 'Sample rate', group: 'technical' },
  { id: 'bitDepth', label: 'Bit depth', group: 'technical' },
  { id: 'bitrate', label: 'Bitrate', group: 'technical' },
  { id: 'size', label: 'File size', group: 'technical' },
  { id: 'server', label: 'Server', group: 'source' },
  { id: 'route', label: 'Playback route', group: 'source' },
  { id: 'download', label: 'Download', group: 'source' },
  { id: 'rating', label: 'Rating', group: 'personal' },
  { id: 'favorite', label: 'Favorite', group: 'personal' },
  { id: 'plays', label: 'Plays', group: 'personal' },
];

export const MUSIC_INFO_GROUP_LABELS: Record<MusicInfoGroup, string> = {
  song: 'Song', technical: 'Technical details', source: 'Source', personal: 'Your listening',
};

export const DEFAULT_MUSIC_INFO_FIELDS: Record<MusicInfoSurface, MusicInfoFieldId[]> = {
  mini: ['artist'],
  expanded: ['artist', 'album'],
  queue: ['artist', 'rating'],
};

export interface MusicInfoContext {
  /** The song is the current one and plays from a download on this device. */
  playingOffline?: boolean;
  /** The song has a verified download on this device. */
  downloaded?: boolean;
  /** The player's description of the stream, such as "Transcoded (MP3 320 kbps)" or "Original". */
  pipeline?: string;
  serverName?: string;
  /** The user's rating in half stars (0 = unrated). */
  halfStars?: number;
  plays?: number;
}

function formatDuration(seconds: number): string {
  const whole = Math.max(0, Math.round(seconds));
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const rest = String(whole % 60).padStart(2, '0');
  return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${rest}` : `${minutes}:${rest}`;
}

function featuredArtists(track: NavidromeTrack): string | null {
  const credits = track.artistCredits ?? [];
  const primary = new Set(credits.filter(credit => credit.role === 'lead' || credit.role === 'co_primary').map(credit => credit.name.toLowerCase()));
  const featured = credits.filter(credit => credit.role === 'featured' && !primary.has(credit.name.toLowerCase())).map(credit => credit.name);
  return featured.length ? featured.join(', ') : null;
}

/** One field's value for a song, or null when it is not known. */
export function musicInfoValue(field: MusicInfoFieldId, track: NavidromeTrack, context: MusicInfoContext = {}): string | null {
  switch (field) {
    case 'artist': return isPlaceholderMetadata(track.artist) ? null : track.artistCreditDisplay || track.artist;
    case 'featured': return featuredArtists(track);
    case 'albumArtist': return track.albumArtist && !isPlaceholderMetadata(track.albumArtist) ? track.albumArtist : null;
    case 'album': return isPlaceholderMetadata(track.album) ? null : track.album;
    case 'genre': return track.genre && !isPlaceholderMetadata(track.genre) ? track.genre : null;
    case 'year': return track.year && track.year > 0 ? String(track.year) : null;
    case 'trackNumber': return track.track ? `${track.discNumber && track.discNumber > 1 ? `Disc ${track.discNumber} · ` : ''}Track ${track.track}` : null;
    case 'duration': return track.durationSec > 0 ? formatDuration(track.durationSec) : null;
    case 'format': return track.suffix ? track.suffix.toUpperCase() : null;
    case 'codec': return track.contentType || null;
    case 'sampleRate': return track.samplingRate ? `${(track.samplingRate / 1000).toLocaleString(undefined, { maximumFractionDigits: 1 })} kHz` : null;
    case 'bitDepth': return track.bitDepth ? `${track.bitDepth}-bit` : null;
    case 'bitrate': return track.bitRate ? `${track.bitRate.toLocaleString()} kbps` : null;
    case 'size': return track.sizeBytes ? `${(track.sizeBytes / (1024 * 1024)).toLocaleString(undefined, { maximumFractionDigits: 1 })} MB` : null;
    case 'server': return context.serverName || null;
    case 'route':
      if (context.playingOffline) return 'Downloaded file';
      if (context.pipeline?.startsWith('Transcoded')) return context.pipeline;
      return context.pipeline ? `Stream · ${context.pipeline}` : null;
    case 'download': return context.downloaded === undefined ? null : context.downloaded ? 'Saved on this device' : 'Not downloaded';
    case 'rating': return context.halfStars && context.halfStars > 0 ? `★ ${context.halfStars / 2}` : null;
    case 'favorite': return track.starred ? 'Favorite' : null;
    case 'plays': {
      const plays = context.plays ?? track.playCount;
      return typeof plays === 'number' && plays > 0 ? `${plays.toLocaleString()} ${plays === 1 ? 'play' : 'plays'}` : null;
    }
    default: return null;
  }
}

/** The chosen fields of one surface joined into a line, skipping unknown values. */
export function musicInfoLine(fields: readonly MusicInfoFieldId[], track: NavidromeTrack, context: MusicInfoContext = {}): string {
  return fields.map(field => musicInfoValue(field, track, context)).filter((value): value is string => Boolean(value)).join(' · ');
}

/** The fields a surface shows: the saved choice (unknown IDs dropped) or the default. */
export function musicInfoFieldsFor(
  saved: Partial<Record<MusicInfoSurface, readonly string[]>> | undefined,
  surface: MusicInfoSurface,
): MusicInfoFieldId[] {
  const known = new Set(MUSIC_INFO_FIELDS.map(field => field.id));
  const chosen = saved?.[surface];
  return Array.isArray(chosen) ? chosen.filter((id): id is MusicInfoFieldId => known.has(id as MusicInfoFieldId)) : [...DEFAULT_MUSIC_INFO_FIELDS[surface]];
}

export interface FileNameSuggestion {
  artist?: string;
  title?: string;
  /** Where the suggestion came from. It is never a tag. */
  from: 'file name' | 'title';
}

const SEPARATOR = /\s+[-–—]\s+/;

/**
 * Prompt 2.1 (MUSIC-21-17): when a file lacks artist or title tags, a suggestion read from its file name in the
 * form "Artist - Title". It is shown labelled as a suggestion and never saved as a tag.
 */
export function suggestMetadataFromFileName(track: Pick<NavidromeTrack, 'path' | 'title' | 'artist' | 'album' | 'albumArtist'>): FileNameSuggestion | null {
  const missingArtist = isPlaceholderMetadata(track.artist);
  const missingTitle = isPlaceholderMetadata(track.title);
  if (!missingArtist && !missingTitle && !hasUnknownAlbumIdentity(track)) return null;
  const parse = (value: string, from: FileNameSuggestion['from']): FileNameSuggestion | null => {
    const cleaned = value.replace(/^\s*(?:\d{1,3}\s*[-.)_]\s*)+/, '').trim();
    const parts = cleaned.split(SEPARATOR).map(part => part.trim()).filter(Boolean);
    if (parts.length < 2) return null;
    const suggestion: FileNameSuggestion = { from };
    if (missingArtist) suggestion.artist = parts[0];
    suggestion.title = parts.slice(1).join(' - ');
    return suggestion;
  };
  const base = track.path?.split(/[\\/]/).pop()?.replace(/\.[a-z0-9]{1,5}$/i, '');
  return (base ? parse(base, 'file name') : null) ?? (missingArtist && track.title ? parse(track.title, 'title') : null);
}
