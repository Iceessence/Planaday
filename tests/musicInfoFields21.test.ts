// Prompt 2.1 (MUSIC-21-17, MUSIC-21-18): truthful song information and album identity for untagged files.
import { describe, expect, it } from 'vitest';
import {
  hasUnknownAlbumIdentity, isPlaceholderMetadata, isUntrustedAlbumCover, resolveCanonicalAlbumKey, trustedTrackCoverArtId,
} from '../src/core/musicLibraryIdentity';
import {
  DEFAULT_MUSIC_INFO_FIELDS, MUSIC_INFO_FIELDS, musicInfoFieldsFor, musicInfoLine, musicInfoValue, suggestMetadataFromFileName,
} from '../src/core/musicInfoFields';
import type { NavidromeTrack } from '../src/core/navidrome';

const track = (patch: Partial<NavidromeTrack> = {}): NavidromeTrack => ({
  id: 't1', serverId: 's', title: 'Song', artist: 'Artist', album: 'Album', albumId: 'al1', durationSec: 245, ...patch,
});

describe('Prompt 2.1 album identity of untagged files', () => {
  it('treats server and Planaday placeholders as unknown, not as an identity', () => {
    for (const value of ['[Unknown Album]', 'Unknown Album', 'unknown artist', '', '  ', '(Unknown)']) expect(isPlaceholderMetadata(value), value).toBe(true);
    for (const value of ['Unknown Pleasures', 'The Unknown', 'Untitled Unmastered.']) expect(isPlaceholderMetadata(value), value).toBe(false);
    expect(hasUnknownAlbumIdentity({ album: '[Unknown Album]', artist: 'Someone' })).toBe(true);
    expect(hasUnknownAlbumIdentity({ album: 'Album', artist: '[Unknown Artist]', albumArtist: undefined })).toBe(true);
    expect(hasUnknownAlbumIdentity({ album: 'Album', artist: '[Unknown Artist]', albumArtist: 'Band' })).toBe(false);
    // Omitted names say nothing: an album page that only knows the album ID keeps its identity.
    expect(hasUnknownAlbumIdentity({})).toBe(false);
    expect(resolveCanonicalAlbumKey({ albumId: 'al1' })).toBe('album_id:al1');
  });

  it('gives untagged songs no shared album key and only their own cover', () => {
    expect(resolveCanonicalAlbumKey({ albumId: 'al_unknown', album: '[Unknown Album]', artist: '[Unknown Artist]' })).toBeNull();
    expect(resolveCanonicalAlbumKey({ album: 'Unknown Album', artist: 'Unknown Artist' })).toBeNull();
    expect(resolveCanonicalAlbumKey({ albumId: 'al1', album: 'Album', artist: 'Artist' })).toBe('album_id:al1');
    const untagged = { album: '[Unknown Album]', albumId: 'al_unknown', artist: '[Unknown Artist]' };
    expect(trustedTrackCoverArtId({ ...untagged, coverArt: 'al-al_unknown_5f3a' })).toBeUndefined();
    expect(trustedTrackCoverArtId({ ...untagged, coverArt: 'al_unknown' })).toBeUndefined();
    expect(trustedTrackCoverArtId({ ...untagged, coverArt: 'mf-t1_5f3a' })).toBe('mf-t1_5f3a');
    expect(trustedTrackCoverArtId({ album: 'Album', albumId: 'al1', artist: 'Artist', coverArt: 'al-al1' })).toBe('al-al1');
    expect(isUntrustedAlbumCover(undefined, untagged)).toBe(false);
  });
});

describe('Prompt 2.1 song information', () => {
  it('reports only known values and never fills in missing tags', () => {
    const full = track({ genre: 'Pop', year: 2019, track: 4, discNumber: 2, suffix: 'flac', samplingRate: 44100, bitDepth: 16, bitRate: 1011,
      sizeBytes: 31_457_280, starred: true, playCount: 12, contentType: 'audio/flac' });
    expect(musicInfoValue('trackNumber', full)).toBe('Disc 2 · Track 4');
    expect(musicInfoValue('duration', full)).toBe('4:05');
    expect(musicInfoValue('sampleRate', full)).toBe('44.1 kHz');
    expect(musicInfoValue('format', full)).toBe('FLAC');
    expect(musicInfoValue('route', full, { playingOffline: true })).toBe('Downloaded file');
    expect(musicInfoValue('route', full, { pipeline: 'Transcoded (MP3 320 kbps)' })).toBe('Transcoded (MP3 320 kbps)');
    expect(musicInfoValue('plays', full)).toBe('12 plays');
    const bare = track({ artist: '[Unknown Artist]', album: '[Unknown Album]', durationSec: 0 });
    for (const field of MUSIC_INFO_FIELDS) {
      if (field.id === 'download') continue;
      expect(musicInfoValue(field.id, bare), field.id).toBeNull();
    }
    expect(musicInfoLine(['artist', 'album', 'year'], bare)).toBe('');
    expect(musicInfoLine(['artist', 'album', 'year'], full)).toBe('Artist · Album · 2019');
  });

  it('keeps chosen fields per surface, drops unknown IDs and falls back to the defaults', () => {
    expect(musicInfoFieldsFor(undefined, 'queue')).toEqual(DEFAULT_MUSIC_INFO_FIELDS.queue);
    expect(musicInfoFieldsFor({ mini: ['album', 'nonsense', 'year'] }, 'mini')).toEqual(['album', 'year']);
    expect(musicInfoFieldsFor({ mini: [] }, 'mini')).toEqual([]);
  });

  it('labels a file-name suggestion as a suggestion and only offers it for untagged files', () => {
    expect(suggestMetadataFromFileName(track({ path: 'Music/Holiday/01 - Some Singer - Winter Song.flac' }))).toBeNull();
    const fromPath = suggestMetadataFromFileName(track({ artist: '[Unknown Artist]', album: '[Unknown Album]', title: 'Winter Song',
      path: 'Music/Holiday/01 - Some Singer - Winter Song.flac' }));
    expect(fromPath).toEqual({ from: 'file name', artist: 'Some Singer', title: 'Winter Song' });
    const fromTitle = suggestMetadataFromFileName(track({ artist: '[Unknown Artist]', album: '[Unknown Album]', title: 'Some Singer – Winter Song' }));
    expect(fromTitle).toEqual({ from: 'title', artist: 'Some Singer', title: 'Winter Song' });
    expect(suggestMetadataFromFileName(track({ artist: '[Unknown Artist]', album: '[Unknown Album]', title: 'Winter Song' }))).toBeNull();
  });
});
