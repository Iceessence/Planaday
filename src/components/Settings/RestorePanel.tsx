// Prompt 1.6 (AUDIT-019): restore with a preview, per-category choices, a result report and undo.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useApp } from '../../core/AppContext';
import {
  applyBackupRestore,
  defaultRestoreCategories,
  getRestoreCheckpointSummary,
  prepareBackupRestore,
  undoLastRestore,
  type PreparedRestore,
  type RestoreCategory,
  type RestoreMergeMode,
  type RestoreReport,
} from '../../core/restore';
import { formatByteSize } from '../../core/storageDiagnostics';

const MODE_LABELS: Record<RestoreMergeMode, { label: string; help: string }> = {
  merge: { label: 'Merge (recommended)', help: 'Adds missing items and updates older ones. Newer changes on this device are kept.' },
  'skip-existing': { label: 'Only add missing items', help: 'Never changes anything that already exists on this device.' },
  replace: { label: 'Replace matching items', help: 'Backup copies replace matching items, even newer ones. Items not in the backup are kept.' },
};

export function RestorePanel({ disabled }: { disabled?: boolean }) {
  const { pushToast } = useApp();
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [busy, setBusy] = useState(false);
  const [fileName, setFileName] = useState('');
  const [prepared, setPrepared] = useState<PreparedRestore | null>(null);
  const [categories, setCategories] = useState<RestoreCategory[]>([]);
  const [mode, setMode] = useState<RestoreMergeMode>('merge');
  const [report, setReport] = useState<RestoreReport | null>(null);
  const [checkpoint, setCheckpoint] = useState<Awaited<ReturnType<typeof getRestoreCheckpointSummary>>>(null);
  const [error, setError] = useState('');

  const refreshCheckpoint = useCallback(() => {
    void getRestoreCheckpointSummary().then(setCheckpoint).catch(() => setCheckpoint(null));
  }, []);
  useEffect(refreshCheckpoint, [refreshCheckpoint]);

  const choose = async (file: File) => {
    setBusy(true);
    setError('');
    setReport(null);
    setPrepared(null);
    setFileName(file.name);
    try {
      const next = await prepareBackupRestore(file);
      setPrepared(next);
      setCategories(defaultRestoreCategories(next.preview));
      setMode('merge');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'This file could not be read as a Planaday backup.');
    } finally {
      setBusy(false);
    }
  };

  const restore = async () => {
    if (!prepared) return;
    setBusy(true);
    setError('');
    try {
      const result = await applyBackupRestore(prepared, { categories, mode });
      setReport(result);
      setPrepared(null);
      refreshCheckpoint();
      if (result.verified) pushToast('Restore finished and verified.');
      else pushToast('Restore finished. Review the report.', { tone: 'warn' });
    } catch (err) {
      setError(`${err instanceof Error ? err.message : 'The restore failed.'} Nothing on this device was changed.`);
    } finally {
      setBusy(false);
    }
  };

  const undo = async () => {
    setBusy(true);
    try {
      const result = await undoLastRestore();
      pushToast(`Undid the last restore: ${result.recordsReverted} item(s) put back, ${result.recordsTrashed} moved to Trash${result.skippedChangedSince ? `, ${result.skippedChangedSince} left as you changed them` : ''}.`);
      setReport(null);
      refreshCheckpoint();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not undo the restore.', { tone: 'warn' });
    } finally {
      setBusy(false);
    }
  };

  const preview = prepared?.preview;
  const toggle = (id: RestoreCategory, on: boolean) => setCategories(list => on ? [...new Set([...list, id])] : list.filter(entry => entry !== id));

  return (
    <div className="dp-card dp-stack" aria-busy={busy}>
      <h4>Restore from a backup</h4>
      <p className="dp-muted" style={{ margin: 0, fontSize: '0.86rem' }}>
        Choose a Planaday ZIP or JSON backup to see what it contains before anything changes. Your server addresses, sign-in,
        integrations and notification settings stay as they are unless you choose otherwise.
      </p>
      <div className="dp-row" style={{ flexWrap: 'wrap', gap: 8 }}>
        <button type="button" className="dp-btn" disabled={disabled || busy} onClick={() => fileRef.current?.click()}>
          Choose backup to preview
        </button>
        {checkpoint && (
          <button type="button" className="dp-btn" disabled={disabled || busy} onClick={() => void undo()}>
            Undo last restore ({new Date(checkpoint.createdAt).toLocaleString()})
          </button>
        )}
        <input ref={fileRef} type="file" accept=".json,.zip" hidden onChange={event => {
          const file = event.target.files?.[0];
          if (file) void choose(file);
          event.target.value = '';
        }} />
      </div>
      {busy && <p role="status" className="dp-muted">Working…</p>}
      {error && <p role="alert" className="dp-muted" style={{ color: 'var(--dp-danger, #b3261e)' }}>{error}</p>}

      {preview && (
        <section className="dp-stack" aria-label="Backup preview" style={{ gap: 10 }}>
          <h5 style={{ margin: 0 }}>Preview of {fileName}</h5>
          <dl className="dp-kv" style={{ margin: 0, fontSize: '0.86rem' }}>
            <dt>Created</dt><dd>{preview.createdAt ? new Date(preview.createdAt).toLocaleString() : 'Unknown'}</dd>
            <dt>Made by</dt><dd>Planaday {preview.appVersion ?? 'unknown version'}{preview.platform ? ` on ${preview.platform}` : ''} · format {preview.fileKind.toUpperCase()}{preview.manifestVersion ? ` v${preview.manifestVersion}` : ''}{preview.schemaVersion !== null ? ` · schema v${preview.schemaVersion}` : ''}</dd>
            <dt>Integrity</dt><dd>{preview.integrity.dataDigestVerified ? 'Verified (SHA-256)' : preview.integrity.legacyDigest ? 'Older checksum format' : 'No checksum (JSON)'}{preview.integrity.attachmentsVerified ? ` · ${preview.integrity.attachmentsVerified} attachment(s) verified` : ''}</dd>
            <dt>Records</dt><dd>{preview.records.valid} valid of {preview.records.total}: {preview.records.newOnThisDevice} new, {preview.records.newerInBackup} newer in backup, {preview.records.newerOnThisDevice} newer here, {preview.records.identical} identical{preview.records.conflicting ? `, ${preview.records.conflicting} conflicting` : ''}</dd>
            <dt>By type</dt><dd>{Object.entries(preview.records.byType).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([type, count]) => `${type} ${count}`).join(' · ') || 'None'}</dd>
            <dt>History</dt><dd>{preview.revisions.valid} revision(s), {preview.timeLedger.valid} time entries</dd>
            <dt>Attachments</dt><dd>{preview.attachments.included} file(s), {formatByteSize(preview.attachments.bytes)}{preview.attachments.alreadyOnThisDevice ? ` (${preview.attachments.alreadyOnThisDevice} already here)` : ''}{preview.attachments.missing ? ` · ${preview.attachments.missing} missing` : ''}{preview.attachments.invalid ? ` · ${preview.attachments.invalid} damaged` : ''}</dd>
            {preview.musicArtwork.overrides > 0 && (
              <>
                <dt>Manual music covers</dt>
                <dd>{preview.musicArtwork.activeOverrides} active override(s){preview.musicArtwork.removedOverrides ? `, ${preview.musicArtwork.removedOverrides} removed` : ''} · {preview.musicArtwork.assetsIncluded} cover image(s) ({formatByteSize(preview.musicArtwork.assetsBytes)})</dd>
              </>
            )}
            {preview.musicData && (
              <>
                <dt>Music history</dt>
                <dd>{preview.musicData.events} listen(s) ({preview.musicData.newEvents} new here) · {preview.musicData.ratings} rating(s) · {preview.musicData.deviceRatings} device rating(s){preview.musicData.pendingOperations ? ` · ${preview.musicData.pendingOperations} change(s) that had not synced yet` : ''}{preview.musicData.otherAccountRows ? ` · ${preview.musicData.otherAccountRows} from another account (not restored)` : ''}</dd>
              </>
            )}
            <dt>Estimated size</dt><dd>{formatByteSize(preview.estimatedBytes)}{preview.storage.availableBytes !== null ? ` · ${formatByteSize(preview.storage.availableBytes)} free` : ''}</dd>
            <dt>Credentials</dt><dd>{preview.credentials.includedInBackup ? `Found ${preview.credentials.fieldsFound.join(', ')} from an older release. They will not be restored.` : 'None in this backup. This device keeps its own sign-in.'}</dd>
            {preview.records.alarmsKeptOff > 0 && <><dt>Alarms</dt><dd>{preview.records.alarmsKeptOff} restored alarm(s) stay off until you turn them on.</dd></>}
          </dl>

          {[...preview.unsupported, ...preview.warnings].length > 0 && (
            <ul style={{ margin: 0, paddingLeft: 18, fontSize: '0.85rem' }}>
              {[...preview.unsupported, ...preview.warnings].map(text => <li key={text}>{text}</li>)}
            </ul>
          )}
          {preview.invalidEntryCount > 0 && (
            <details>
              <summary>{preview.invalidEntryCount} invalid entr{preview.invalidEntryCount === 1 ? 'y' : 'ies'} will be skipped</summary>
              <ul style={{ margin: 0, paddingLeft: 18, fontSize: '0.82rem' }}>
                {preview.invalidEntries.map((issue, index) => <li key={index}>{issue.kind}{issue.ref ? ` ${issue.ref}` : ''}: {issue.reason}</li>)}
              </ul>
            </details>
          )}

          <fieldset className="dp-stack" style={{ gap: 6, border: 'none', padding: 0, margin: 0 }}>
            <legend style={{ fontWeight: 600 }}>What to restore</legend>
            {preview.categories.map(category => (
              <label key={category.id} className="dp-row" style={{ gap: 8, alignItems: 'flex-start', opacity: category.available ? 1 : 0.55 }}>
                <input type="checkbox" disabled={!category.available || busy} checked={categories.includes(category.id)}
                  onChange={event => toggle(category.id, event.target.checked)} />
                <span>
                  <strong>{category.label}</strong>{category.sensitive ? ' (changes how this device connects)' : ''}
                  <br /><span className="dp-muted" style={{ fontSize: '0.82rem' }}>{category.available ? category.description : 'Not in this backup.'}</span>
                </span>
              </label>
            ))}
          </fieldset>
          <label className="dp-stack" style={{ gap: 4 }}>
            <span style={{ fontWeight: 600 }}>When an item already exists</span>
            <select value={mode} disabled={busy} onChange={event => setMode(event.target.value as RestoreMergeMode)}>
              {(Object.keys(MODE_LABELS) as RestoreMergeMode[]).map(key => <option key={key} value={key}>{MODE_LABELS[key].label}</option>)}
            </select>
            <span className="dp-muted" style={{ fontSize: '0.82rem' }}>{MODE_LABELS[mode].help}</span>
          </label>
          <details>
            <summary>Never restored from a backup</summary>
            <ul style={{ margin: 0, paddingLeft: 18, fontSize: '0.82rem' }}>
              {preview.neverRestored.map(item => <li key={item.id}><strong>{item.label}:</strong> {item.reason}</li>)}
            </ul>
          </details>
          <div className="dp-row" style={{ gap: 8 }}>
            <button type="button" className="dp-btn dp-btn-primary" disabled={busy || !preview.canRestore || categories.length === 0}
              onClick={() => void restore()}>
              Restore selected
            </button>
            <button type="button" className="dp-btn" disabled={busy} onClick={() => setPrepared(null)}>Cancel</button>
          </div>
          {!preview.canRestore && <p role="alert">{preview.blockingReason}</p>}
        </section>
      )}

      {report && (
        <section className="dp-stack" aria-label="Restore report" style={{ gap: 6, fontSize: '0.86rem' }}>
          <h5 style={{ margin: 0 }}>{report.verified ? 'Restore complete and verified' : 'Restore complete with problems'}</h5>
          <p style={{ margin: 0 }}>
            Records: {report.records.added} added, {report.records.updated} updated, {report.records.replaced} replaced,
            {' '}{report.records.keptNewerOnDevice} kept because this device was newer, {report.records.unchanged} unchanged
            {report.records.conflictsKeptLocal ? `, ${report.records.conflictsKeptLocal} conflicts kept as on this device` : ''}.
            {report.records.alarmsKeptOff ? ` ${report.records.alarmsKeptOff} alarm(s) left off.` : ''}
          </p>
          <p style={{ margin: 0 }}>History: {report.revisionsAdded} revision(s), {report.timeLedgerAdded} time entries added. Attachments: {report.attachments.added} added, {report.attachments.alreadyPresent} already here{report.attachments.invalid ? `, ${report.attachments.invalid} damaged and skipped` : ''}{report.attachments.missing ? `, ${report.attachments.missing} missing from the backup` : ''}.</p>
          {report.musicData && (
            <p style={{ margin: 0 }}>
              Music: {report.musicData.eventsAdded} listen(s) added, {report.musicData.eventsAlreadyPresent} already here · {report.musicData.ratingsAdded} rating(s) added, {report.musicData.ratingsUpdated} updated, {report.musicData.ratingsKeptOnDevice} kept as on this device · {report.musicData.deviceRatingsAdded + report.musicData.deviceRatingsUpdated} device rating(s) · {report.musicData.queuedForSync} queued for music sync.
            </p>
          )}
          <p style={{ margin: 0 }}>Settings changed: {report.settingsKeysChanged.length ? report.settingsKeysChanged.join(', ') : 'none'}.</p>
          <p style={{ margin: 0 }}>{report.credentials} {report.connection}</p>
          {report.categoriesSkipped.length > 0 && (
            <ul style={{ margin: 0, paddingLeft: 18 }}>
              {report.categoriesSkipped.map(skip => <li key={skip.id}>{skip.id}: {skip.reason}</li>)}
            </ul>
          )}
          {report.verificationProblems.map(problem => <p key={problem} role="alert" style={{ margin: 0 }}>{problem}</p>)}
        </section>
      )}
    </div>
  );
}
