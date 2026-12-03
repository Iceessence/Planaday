import React, { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../../core/db';
import { readArtistCreditDefault, saveArtistCreditEdit, type ArtistAttribution } from '../../core/musicArtistAttribution';
import {
  isSplitAllocation, LEGACY_ARTIST_POLICY, shareWeights, type ArtistAttributionMode, type ArtistCredit, type ArtistCreditAllocation,
  type ArtistCreditPolicy, type ArtistCreditRole, type ArtistCreditSource,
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

const allocations: Array<[ArtistCreditAllocation, string, string]> = [
  ['full', 'Full credit', 'Every credited artist receives full statistical credit. Artist rows can add up to more than your overall listening.'],
  ['equal', 'Equal split', 'Statistical credit is divided equally among the credited artists.'],
  ['role_weighted', 'Role-weighted credit (2:1)', 'Each main artist receives twice the credit of each featured artist, and the credit for each listen totals 100%. Artists with an unresolved role count as 1.'],
];

/** Percentages for a sample collaboration, computed by the same engine that drives every statistic. */
function previewShares(allocation: ArtistCreditAllocation, mains: number, featured: number): string {
  const roles: ArtistCreditRole[] = [...Array(mains).fill('lead'), ...Array(featured).fill('featured')];
  const weights = shareWeights(roles, allocation);
  const pct = (w: number) => `${Number((w * 100).toFixed(2))}%`;
  const parts = [`each main artist ${pct(weights[0])}`];
  if (featured) parts.push(`each featured artist ${pct(weights[mains])}`);
  return `${mains} main + ${featured} featured: ${parts.join(', ')}`;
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
          {/* Changing the mode keeps the saved allocation, so returning to a multi-artist mode restores it. */}
          <select className="dp-input" value={value.mode} onChange={(e) => onChange({ ...value, mode: e.target.value as ArtistAttributionMode })}>
            {modes.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        {multiple && <label className="dp-stack">
          <span>Credit allocation</span>
          <select className="dp-input" value={value.allocation} onChange={(e) => onChange({ ...value, allocation: e.target.value as ArtistCreditAllocation })}>
            {allocations.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>}
      </div>
      <small className="dp-muted">{modes.find(([mode]) => mode === value.mode)?.[2]}{' '}
        {multiple
          ? allocations.find(([id]) => id === value.allocation)?.[2]
          : `Credit allocation does not apply here because each listen credits one entry. Your ${allocations.find(([id]) => id === value.allocation)?.[1].toLowerCase()} choice is kept for the multi-artist modes.`}
      </small>
      {multiple && isSplitAllocation(value.allocation) && (
        <small className="dp-muted" data-testid="artist-credit-preview">
          Example: {previewShares(value.allocation, 1, 1)}; {previewShares(value.allocation, 2, 1)}. Fractional play, completion and skip credits are
          derived statistics, not partly recorded listens; your overall listening time and plays stay unchanged. Role views show their share of the same allocation.
        </small>
      )}
    </div>
  );
}

/** How one track's credit is calculated under a policy. */
export function ArtistCreditBreakdown({ attribution, track }: { attribution: ArtistAttribution; track: ArtistCreditSource & { serverId: string; trackId?: string } }) {
  const shares = attribution.shares(track, 'combined');
  const { resolved } = attribution.resolve(track);
  const label = allocations.find(([id]) => id === attribution.policy.allocation)?.[1] ?? attribution.policy.allocation;
  return (
    <div className="dp-stack" style={{ gap: '0.2rem' }} aria-label="Artist credit calculation">
      <small><strong>Credit calculation</strong> ({modes.find(([m]) => m === attribution.policy.mode)?.[1]}, {label.toLowerCase()})</small>
      <ul style={{ margin: 0, paddingInlineStart: '1.1rem' }}>
        {shares.map((share) => (
          <li key={share.key}><small>{share.label}{share.role ? ` (${share.role})` : ''}: {Number((share.weight * 100).toFixed(4))}%</small></li>
        ))}
      </ul>
      {resolved.unresolved && <small className="dp-muted">Some roles are unresolved. Correct them below to apply main and featured weighting.</small>}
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
      <ArtistCreditBreakdown attribution={attribution} track={track} />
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
