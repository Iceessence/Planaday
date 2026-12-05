// Prompt 2.1 (MUSIC-21-17, MUSIC-21-18): every known fact about a song, grouped, with technical details expandable.
// Missing tags are stated as missing; a suggestion read from the file name is labelled as a suggestion and is never
// saved as a tag.

import React from 'react';
import { hasUnknownAlbumIdentity, isPlaceholderMetadata } from '../../core/musicLibraryIdentity';
import {
  MUSIC_INFO_FIELDS, MUSIC_INFO_GROUP_LABELS, musicInfoValue, suggestMetadataFromFileName,
  type MusicInfoContext, type MusicInfoGroup,
} from '../../core/musicInfoFields';
import type { NavidromeTrack } from '../../core/navidrome';

const NOT_KNOWN: Record<MusicInfoGroup, string> = { song: 'Not tagged', technical: 'Not reported', source: 'Not reported', personal: '—' };

function Group({ group, track, context }: { group: MusicInfoGroup; track: NavidromeTrack; context: MusicInfoContext }) {
  return (
    <dl className="dp-music-info-list">
      {MUSIC_INFO_FIELDS.filter(field => field.group === group).map(field => {
        const value = musicInfoValue(field.id, track, context);
        return <div key={field.id} className={value ? undefined : 'is-unknown'}>
          <dt>{field.label}</dt>
          <dd>{value ?? NOT_KNOWN[group]}</dd>
        </div>;
      })}
    </dl>
  );
}

export const MusicInfoDetails: React.FC<{ track: NavidromeTrack; context: MusicInfoContext }> = ({ track, context }) => {
  const untagged = hasUnknownAlbumIdentity(track) || isPlaceholderMetadata(track.artist) || isPlaceholderMetadata(track.title);
  const suggestion = untagged ? suggestMetadataFromFileName(track) : null;
  return (
    <div className="dp-music-info">
      <div className="dp-music-info-title">
        <span className="dp-muted">Title</span>
        <strong>{track.title}</strong>
      </div>
      {untagged && <div className="dp-music-info-notice" role="note">
        <strong>Some tags are missing in this file.</strong>
        <span>Missing values are shown as not tagged, and a neutral cover is used unless the file has its own artwork.</span>
        {suggestion && <span>
          Suggested from the {suggestion.from} (not a tag): {[suggestion.artist, suggestion.title].filter(Boolean).join(' – ')}
        </span>}
      </div>}
      <section aria-label={MUSIC_INFO_GROUP_LABELS.song}>
        <h3>{MUSIC_INFO_GROUP_LABELS.song}</h3>
        <Group group="song" track={track} context={context} />
      </section>
      <details>
        <summary>{MUSIC_INFO_GROUP_LABELS.technical}</summary>
        <Group group="technical" track={track} context={context} />
        <p className="dp-muted dp-music-info-footnote">These values describe the file as the server reports it. What reaches your speakers also depends on the playback route and the device's audio output.</p>
      </details>
      <details>
        <summary>{MUSIC_INFO_GROUP_LABELS.source}</summary>
        <Group group="source" track={track} context={context} />
      </details>
      <section aria-label={MUSIC_INFO_GROUP_LABELS.personal}>
        <h3>{MUSIC_INFO_GROUP_LABELS.personal}</h3>
        <Group group="personal" track={track} context={context} />
      </section>
    </div>
  );
};
