import React, { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../../core/db';
import { readArtistCreditDefault, saveArtistCreditEdit, type ArtistAttribution } from '../../core/musicArtistAttribution';
import {
  LEGACY_ARTIST_POLICY, type ArtistAttributionMode, type ArtistCredit, type ArtistCreditPolicy, type ArtistCreditSource,
} from '../../core/musicArtistCredits';

const modes: Array<[ArtistAttributionMode, string, string]> = [
  ['legacy', 'Combined artist credits (legacy)', 'Groups by the original track artist credit.'],
  ['all', 'All credited artists', 'Credits each distinct performer on the track.'],
  ['main', 'Main artist only', 'Uses the designated lead or the first credited primary artist.'],
  ['separate', 'Separate featured statistics', 'Keeps primary, featured and unresolved roles available as separate views.'],
];

export function useArtistCreditDefault(profileScope: string) {
  return useLiveQuery(() => readArtistCreditDefault(profileScope), [profileScope], LEGACY_ARTIST_POLICY);
}

export function useArtistCreditRevision() {
  return useLiveQuery(() => db.records.where('type').equals('music_artist_credit').toArray(), [], []);
}

export function ArtistCreditControls({ value, onChange, title }: {
  value: ArtistCreditPolicy; onChange: (policy: ArtistCreditPolicy) => void; title: string;
}) {
  const multiple = value.mode === 'all' || value.mode === 'separate';
  return (
    <div className="dp-stack" style={{ gap: '0.3rem' }}>
      <div className="dp-row" style={{ flexWrap: 'wrap', gap: '0.6rem' }}>
        <label className="dp-stack">
          <span>{title}</span>
          <select className="dp-input" value={value.mode} onChange={(e) => onChange({ ...value, mode: e.target.value as ArtistAttributionMode })}>
            {modes.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        {multiple && <label className="dp-stack">
          <span>Credit allocation</span>
          <select className="dp-input" value={value.allocation} onChange={(e) => onChange({ ...value, allocation: e.target.value as ArtistCreditPolicy['allocation'] })}>
            <option value="full">Full credit</option>
            <option value="equal">Equal split</option>
          </select>
        </label>}
      </div>
      <small className="dp-muted">{modes.find(([mode]) => mode === value.mode)?.[2]}{' '}
        {multiple && (value.allocation === 'full'
          ? 'Artist rows can add up to more than overall listening.'
          : 'Time and play, completion and skip credits are fractional. Role views show their share of the same allocation.')}
      </small>
    </div>
  );
}

export function ArtistCreditSettings({ profileScope }: { profileScope: string }) {
  const current = useArtistCreditDefault(profileScope);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  return (
    <fieldset className="dp-stack" disabled={saving}>
      <ArtistCreditControls value={current} title="Default artist credit" onChange={(policy) => {
        setError('');
        setSaving(true);
        void saveArtistCreditEdit(profileScope, { kind: 'preference', policy })
          .catch((e: Error) => setError(e.message)).finally(() => setSaving(false));
      }} />
      {error && <small role="alert">{error}</small>}
    </fieldset>
  );
}

type EditableTrack = ArtistCreditSource & { serverId: string; trackId: string; title: string; logicalLibraryId?: string; imported?: boolean };
const emptyCredit: ArtistCredit = { name: '', role: 'unknown' };
export function ArtistCreditEditor({ attribution, profileScope, track, matchingListens, onClose }: {
  attribution: ArtistAttribution; profileScope: string; track: EditableTrack; matchingListens: number; onClose: () => void;
}) {
  const current = attribution.resolve(track);
  const version = current.correction?.changeId;
  const [draft, setDraft] = useState(current.resolved.credits);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { setDraft(current.resolved.credits); }, [version, track.trackId, track.serverId]);
  const submit = async (action: 'save' | 'reset' | 'undo') => {
    setSaving(true);
    setError('');
    try {
      await saveArtistCreditEdit(profileScope, { kind: 'correction', action, track, credits: draft, expectedChangeId: version });
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save the artist correction.');
    } finally {
      setSaving(false);
    }
  };
  return (
    <form className="dp-card dp-stack" onSubmit={(event) => { event.preventDefault(); void submit('save'); }}>
      <strong>Correct artist credits for {track.title}</strong>
      <small>Original credit: {track.artist || 'Unknown Artist'}. This changes one track and {matchingListens} listens in the current view.</small>
      {draft.map((credit, index) => (
        <div className="dp-row" style={{ flexWrap: 'wrap', gap: '0.5rem' }} key={index}>
          <input className="dp-input" aria-label={`Artist ${index + 1} name`} required maxLength={300} value={credit.name} onChange={(e) =>
            setDraft((prev) => prev.map((c, i) => i === index ? { name: e.target.value, role: c.role } : c))} />
          <select className="dp-input" aria-label={`Artist ${index + 1} role`} value={credit.role} onChange={(e) =>
            setDraft((prev) => prev.map((c, i) => i === index ? { ...c, role: e.target.value as ArtistCredit['role'] } : c))}>
            <option value="lead">Lead</option>
            <option value="co_primary">Co-primary</option>
            <option value="featured">Featured / Guest</option>
            <option value="unknown">Unresolved role</option>
          </select>
          <button type="button" className="dp-btn dp-btn-sm" disabled={draft.length < 2 || saving} onClick={() => setDraft((prev) => prev.filter((_, i) => i !== index))}>Remove artist</button>
        </div>
      ))}
      <div className="dp-row" style={{ flexWrap: 'wrap', gap: '0.4rem' }}>
        <button type="button" className="dp-btn dp-btn-sm" disabled={draft.length >= 64 || saving} onClick={() => setDraft((prev) => [...prev, emptyCredit])}>Add artist</button>
        <button type="submit" className="dp-btn dp-btn-primary" disabled={saving}>Save correction</button>
        <button type="button" className="dp-btn" disabled={saving || !current.correction} onClick={() => void submit('undo')}>Undo last correction</button>
        <button type="button" className="dp-btn" disabled={saving || !current.correction?.credits} onClick={() => void submit('reset')}>Reset to source</button>
        <button type="button" className="dp-btn" disabled={saving} onClick={onClose}>Close</button>
      </div>
      {error && <small role="alert">{error}</small>}
    </form>
  );
}
