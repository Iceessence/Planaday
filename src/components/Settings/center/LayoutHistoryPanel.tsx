// Prompt 2.4.1A4 (Checkpoint N 17.1): Settings → Layout history & recovery.
//
// Lists the recovery snapshots taken before each layout change (layoutHistory.ts) and restores one after a
// confirmation; restoring is itself snapshotted, so it can be undone. Shows what this version could not read in the
// stored layout (kept unchanged), what changes replaced (the quarantine) and the format migrations applied, and offers
// the whole stored layout and its history as a file for recovery or support. A layout saved by a newer version that this
// one may not change is shown read-only here and everywhere else.

import React, { useEffect, useMemo, useState } from 'react';
import { Download, History, RotateCcw } from 'lucide-react';
import { useApp } from '../../../core/AppContext';
import { triggerBrowserDownload } from '../../../core/backup';
import { inspectLayoutDocument, LAYOUT_DOCUMENT_VERSION } from '../../../core/layout/layoutDocument';
import { LAYOUT_HISTORY_LIMITS, planHistoryRestore, readLayoutHistory, type LayoutChangeKind, type LayoutHistoryEntry } from '../../../core/layout/layoutHistory';
import { useLayout } from '../../../core/layout/useLayout';
import { PLANADAY_RELEASE } from '../../../core/releaseInfo';
import { ModalDialog } from '../../Common/ModalDialog';
import { StateMessage } from '../../Common/Mobile';

const KIND_LABELS: Record<LayoutChangeKind, string> = {
  layout: 'Layout change',
  customization: 'Screen customization',
  workspace: 'Workspace adjustment',
  profiles: 'Layout profiles',
  restore: 'Restore',
  recovery: 'Recovery',
};

function when(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

export const LayoutReadOnlyNotice: React.FC = () => {
  const layout = useLayout();
  if (layout.access.editable) return null;
  return (
    <div className="dp-card" role="status" style={{ padding: 12 }} data-testid="layout-read-only">
      <strong>Layouts are read-only on this version.</strong> {layout.access.readOnlyReason}
    </div>
  );
};

export const LayoutHistoryPanel: React.FC = () => {
  const layout = useLayout();
  const { devicePrefs, settings } = useApp();
  const [entries, setEntries] = useState<LayoutHistoryEntry[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [restoring, setRestoring] = useState<LayoutHistoryEntry | null>(null);
  const info = useMemo(() => inspectLayoutDocument(devicePrefs.layout), [devicePrefs.layout]);

  useEffect(() => {
    let live = true;
    readLayoutHistory().then(list => { if (live) { setEntries(list); setFailed(false); } }).catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [devicePrefs.layout, devicePrefs.presentationMode, settings.layoutProfiles]);

  const plan = restoring ? planHistoryRestore(restoring, layout.profiles) : null;
  const format = info.state === 'absent' ? 'No layout changes saved yet; Planaday’s defaults apply.'
    : info.state === 'legacy' ? `Format ${info.version ?? 1}, from Planaday 5.1.11 or earlier. It is updated to format ${LAYOUT_DOCUMENT_VERSION} at your next layout change, and the update changes none of your choices.`
      : info.state === 'current' ? `Format ${LAYOUT_DOCUMENT_VERSION}, current.`
        : info.state === 'newer_editable' ? `Format ${info.version}, from a newer Planaday. This version keeps what it cannot read whenever you change a layout.`
          : info.state === 'newer_read_only' ? `Format ${info.version}, from a newer Planaday. Read-only on this version.`
            : 'The stored layout could not be read. The default layout applies; the stored value is kept until you change a layout.';

  const download = () => {
    triggerBrowserDownload(JSON.stringify({
      format: 'planaday-layout-recovery', version: 1, exportedAt: new Date().toISOString(), appVersion: PLANADAY_RELEASE.version,
      layout: devicePrefs.layout ?? null, presentationMode: devicePrefs.presentationMode ?? null, history: entries ?? [],
    }, null, 2), `planaday-layout-data-${new Date().toISOString().slice(0, 10)}.json`);
  };

  return (
    <div className="dp-stack" data-testid="layout-history-panel">
      <LayoutReadOnlyNotice />
      <section className="dp-card dp-stack" style={{ padding: 14 }} aria-labelledby="layout-history-title">
        <h3 id="layout-history-title" style={{ margin: 0 }}><History size={16} aria-hidden="true" /> Layout history</h3>
        <p className="dp-muted" style={{ margin: 0 }}>
          Before each layout change, Planaday keeps a copy of your layout on this device so you can go back. It keeps the {LAYOUT_HISTORY_LIMITS.entries} most recent copies; frequent panel and tab adjustments are copied at most every {LAYOUT_HISTORY_LIMITS.workspaceSpacingMs / 60_000} minutes. Records and settings are never part of it.
        </p>
        {failed && <StateMessage kind="error" title="The layout history could not be read" detail="Your layout is unaffected. Try again later." />}
        {!failed && entries === null && <p className="dp-muted" style={{ margin: 0 }}>Loading…</p>}
        {entries?.length === 0 && <p className="dp-muted" style={{ margin: 0 }} data-testid="layout-history-empty">No copies yet. One is kept before your next layout change.</p>}
        {entries && entries.length > 0 && (
          <ol className="dp-stack" style={{ gap: 6, listStyle: 'none', padding: 0, margin: 0 }} aria-label="Layout copies, newest first">
            {[...entries].reverse().map(entry => (
              <li key={entry.id} className="dp-setting-row" data-history-entry={entry.id}>
                <div className="dp-setting-text">
                  <span className="dp-setting-label">Before: {entry.summary}</span>
                  <span className="dp-setting-description">
                    {when(entry.at)} · {KIND_LABELS[entry.kind] ?? entry.kind} · Planaday {entry.appVersion}
                    {entry.migrations?.length ? ` · layout format updated to ${entry.migrations[entry.migrations.length - 1].to}` : ''}
                  </span>
                </div>
                <div className="dp-setting-field">
                  <button type="button" className="dp-btn dp-btn-sm" disabled={!layout.access.editable} onClick={() => setRestoring(entry)}
                    aria-label={`Restore the layout from before: ${entry.summary}`}>
                    <RotateCcw size={14} aria-hidden="true" /> Restore…
                  </button>
                </div>
              </li>
            ))}
          </ol>
        )}
      </section>

      <section className="dp-card dp-stack" style={{ padding: 14 }} aria-labelledby="layout-recovery-title" data-testid="layout-recovery">
        <h3 id="layout-recovery-title" style={{ margin: 0 }}>Layout data on this device</h3>
        <p style={{ margin: 0 }} data-testid="layout-format">{format}</p>
        <p className="dp-muted" style={{ margin: 0 }} data-testid="layout-unreadable-count">
          {info.unreadableCount === 0
            ? 'This version can read every stored layout choice.'
            : `${info.unreadableCount} stored value${info.unreadableCount === 1 ? '' : 's'} this version cannot use ${info.unreadableCount === 1 ? 'is' : 'are'} kept unchanged, for a newer version or a module this one does not have.`}
        </p>
        {info.unreadable.length > 0 && (
          <details>
            <summary>Show them</summary>
            <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
              {info.unreadable.map(item => <li key={item.path}><code>{item.path || '(whole layout)'}</code>: {item.reason}</li>)}
            </ul>
          </details>
        )}
        {info.quarantine.length > 0 && (
          <details data-testid="layout-quarantine">
            <summary>{info.quarantine.length} value{info.quarantine.length === 1 ? '' : 's'} kept after your changes replaced {info.quarantine.length === 1 ? 'it' : 'them'}</summary>
            <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
              {info.quarantine.map((item, index) => <li key={`${item.path}-${index}`}><code>{item.path || '(whole layout)'}</code> · {when(item.at)}: {item.reason}</li>)}
            </ul>
          </details>
        )}
        {info.migrations.length > 0 && (
          <ul style={{ margin: 0, paddingLeft: 18 }} aria-label="Layout format updates">
            {info.migrations.map(item => <li key={`${item.from}-${item.to}-${item.at}`}>{when(item.at)}: format {item.from} → {item.to}. {item.summary}</li>)}
          </ul>
        )}
        <div className="dp-row" style={{ gap: 8, flexWrap: 'wrap' }}>
          <button type="button" className="dp-btn dp-btn-sm" onClick={download}><Download size={14} aria-hidden="true" /> Download layout data</button>
        </div>
      </section>

      <ModalDialog open={Boolean(restoring)} title="Restore this layout?" onClose={() => setRestoring(null)} footer={(
        <>
          <button type="button" className="dp-btn" onClick={() => setRestoring(null)}>Cancel</button>
          <button type="button" className="dp-btn dp-btn-primary" data-testid="confirm-layout-restore" onClick={() => {
            if (restoring) void layout.restoreFromHistory(restoring).then(() => setRestoring(null));
          }}>Restore</button>
        </>
      )}>
        {restoring && plan && (
          <div className="dp-stack" style={{ gap: 6 }}>
            <p style={{ margin: 0 }}>Your layouts go back to how they were on {when(restoring.at)}, before “{restoring.summary}”.</p>
            <p className="dp-muted" style={{ margin: 0 }}>Your current layout is kept in the history first, so you can undo this. Records and settings stay as they are{plan.profilesToAdd.length ? `; ${plan.profilesToAdd.length} deleted layout profile${plan.profilesToAdd.length === 1 ? '' : 's'} come${plan.profilesToAdd.length === 1 ? 's' : ''} back and no other profile changes` : ''}.</p>
          </div>
        )}
      </ModalDialog>
    </div>
  );
};
