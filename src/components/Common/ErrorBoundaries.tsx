// Prompt 2.0 (KI-114-2): layered error isolation. A failure is contained at the smallest practical level: one item, one
// module view, one part of the shell, and finally the whole app, which still offers a backup and recovery guidance.
// Errors are reported (console and on-screen sanitized diagnostics), never swallowed silently, and Retry is bounded so a
// failure that repeats cannot loop.
import React from 'react';
import { redactSensitiveConnectionText } from '../../core/connectionManager';
import { PLANADAY_RELEASE } from '../../core/releaseInfo';

const MAX_RETRIES = 3;

/** Error text without record contents, addresses, credentials or local paths. */
export function sanitizeErrorDiagnostics(error: unknown, area: string, componentStack?: string | null): string {
  const name = error instanceof Error && /^[A-Za-z]{1,40}$/.test(error.name) ? error.name : 'Error';
  const raw = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  const withoutQuoted = raw
    .replace(/(["'`])(?:(?!\1)[^\n]){0,400}\1/g, '"…"')
    .replace(/[A-Za-z]:\\[^\s"']+/g, '[path]')
    .replace(/(?:^|\s)\/(?:data|storage|home|Users|sdcard)\/[^\s"']+/g, ' [path]')
    .replace(/\b[\w.+-]+@[\w-]+\.[\w.-]+\b/g, '[email]')
    .replace(/\b[a-z][a-z0-9+.-]{1,20}:\/\/[^\s"'<>]+/gi, '[address]')
    .replace(/\b\d{1,3}(?:\.\d{1,3}){3}(?::\d{1,5})?\b/g, '[address]')
    .replace(/\[?\b(?:[0-9a-f]{1,4}:){3,7}[0-9a-f]{1,4}\b\]?/gi, '[address]')
    .replace(/[\r\n\t]+/g, ' ');
  const message = redactSensitiveConnectionText(withoutQuoted, 200) || '(no message)';
  const components = (componentStack ?? '')
    .split('\n')
    .map(line => line.trim().match(/^(?:at\s+)?([A-Z][A-Za-z0-9_$]{1,60})\b/)?.[1])
    .filter((item): item is string => Boolean(item))
    .slice(0, 8);
  return [
    `Area: ${area}`,
    `Planaday ${PLANADAY_RELEASE.version}`,
    `Error: ${name}: ${message}`,
    components.length ? `Components: ${components.join(' < ')}` : '',
    `Time: ${new Date().toISOString()}`,
  ].filter(Boolean).join('\n');
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard?.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** Full backup from the local database, usable even when the app state provider or Settings failed. */
export async function downloadFullBackup(): Promise<void> {
  const { exportFullZipBackup, triggerBrowserDownload } = await import('../../core/backup');
  const zip = await exportFullZipBackup();
  triggerBrowserDownload(zip, `planaday-recovery-backup-${new Date().toISOString().slice(0, 10)}.zip`, 'application/zip');
}

const firstErrorLine = (error: unknown, area: string) => sanitizeErrorDiagnostics(error, area).split('\n')[2] ?? 'unknown error';

interface BoundaryState {
  error: unknown;
  diagnostics: string;
  retries: number;
}

const initialState: BoundaryState = { error: null, diagnostics: '', retries: 0 };

abstract class BaseBoundary<P extends React.PropsWithChildren<{ area: string }>> extends React.Component<P, BoundaryState> {
  state: BoundaryState = initialState;
  static getDerivedStateFromError(error: unknown): Partial<BoundaryState> {
    return { error: error ?? new Error('Unknown rendering failure') };
  }
  componentDidCatch(error: unknown, info: React.ErrorInfo) {
    const diagnostics = sanitizeErrorDiagnostics(error, this.props.area, info?.componentStack);
    this.setState({ diagnostics });
    // Reported, not swallowed: the console keeps the original error for developer tools and packaged log capture.
    console.error(`Planaday: ${this.props.area} failed and was isolated`, error);
  }
  protected retry = () => {
    this.setState(state => ({ error: null, diagnostics: '', retries: Math.min(state.retries + 1, MAX_RETRIES) }));
  };
  protected get canRetry() {
    return this.state.retries < MAX_RETRIES;
  }
}

function DiagnosticsDetails({ text }: { text: string }) {
  const [copied, setCopied] = React.useState(false);
  if (!text) return null;
  return (
    <details>
      <summary>Technical details (no personal data)</summary>
      <pre style={{ whiteSpace: 'pre-wrap', fontSize: '0.78rem', margin: '6px 0' }}>{text}</pre>
      <button type="button" className="dp-btn dp-btn-sm" onClick={() => void copyText(text).then(setCopied)}>
        {copied ? 'Copied' : 'Copy details'}
      </button>
    </details>
  );
}

export interface ModuleRecoveryActions {
  goHome: () => void;
  homeLabel: string;
  openSettingsTab: (tab: 'sync' | 'export' | 'updates') => void;
  recordsNeedingRepair: number;
}

function BackupButton() {
  const [status, setStatus] = React.useState('');
  return (
    <>
      <button type="button" className="dp-btn" onClick={() => {
        setStatus('Preparing a full backup…');
        downloadFullBackup().then(() => setStatus('Backup downloaded.'), error => setStatus(`Backup failed: ${firstErrorLine(error, 'backup')}`));
      }}>Download full backup</button>
      {status && <span className="dp-muted" role="status">{status}</span>}
    </>
  );
}

/** Wraps the active workspace view. Navigation, Settings and every other module stay available when it fails. */
export class ModuleBoundary extends BaseBoundary<React.PropsWithChildren<{ area: string; moduleLabel: string; actions: ModuleRecoveryActions }>> {
  render() {
    if (!this.state.error) return this.props.children;
    const { moduleLabel, actions } = this.props;
    return (
      <div className="dp-card dp-stack" role="alert" data-testid="module-error" style={{ gap: 10 }}>
        <strong>{moduleLabel} could not be shown.</strong>
        <p style={{ margin: 0 }}>
          The rest of Planaday still works. Your data was not changed or deleted. Use the menu to open another view, or try again.
          {actions.recordsNeedingRepair > 0
            ? ` ${actions.recordsNeedingRepair} damaged item(s) are kept apart for repair in Settings → 3-Mode Sync & Storage.`
            : ''}
        </p>
        <div className="dp-row" style={{ gap: 8, flexWrap: 'wrap' }}>
          <button type="button" className="dp-btn dp-btn-primary" disabled={!this.canRetry} onClick={this.retry}>
            {this.canRetry ? 'Try again' : 'Try again (stopped after 3 attempts)'}
          </button>
          <button type="button" className="dp-btn" onClick={actions.goHome}>{actions.homeLabel}</button>
          <button type="button" className="dp-btn" onClick={() => actions.openSettingsTab('sync')}>Storage Diagnostics &amp; repair</button>
          <button type="button" className="dp-btn" onClick={() => actions.openSettingsTab('export')}>Backup &amp; Export</button>
          <button type="button" className="dp-btn" onClick={() => actions.openSettingsTab('updates')}>Software Updates</button>
          <BackupButton />
          <button type="button" className="dp-btn" onClick={() => window.location.reload()}>Reload app</button>
        </div>
        <DiagnosticsDetails text={this.state.diagnostics} />
      </div>
    );
  }
}

/** Wraps one part of the shell (navigation, top bar, overlays). A fallback keeps a way to move around. */
export class ShellPartBoundary extends BaseBoundary<React.PropsWithChildren<{ area: string; fallback?: React.ReactNode }>> {
  render() {
    if (!this.state.error) return this.props.children;
    return this.props.fallback ?? null;
  }
}

/** Wraps one item in a list, so a single damaged item is replaced by a notice instead of hiding the list. */
export class RecordBoundary extends BaseBoundary<React.PropsWithChildren<{ area: string; label?: string; onRepair?: () => void }>> {
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="dp-card" role="note" data-testid="record-error" style={{ padding: 10, borderColor: 'var(--dp-warn)' }}>
        <strong>{this.props.label ?? 'This item'} could not be shown.</strong>{' '}
        <span className="dp-muted">It was not changed. Other items are unaffected.</span>
        {this.props.onRepair && (
          <button type="button" className="dp-btn dp-btn-sm" style={{ marginLeft: 8 }} onClick={this.props.onRepair}>Repair tools</button>
        )}
      </div>
    );
  }
}

function DeferredRender({ render }: { render: () => React.ReactNode }) {
  return <>{render()}</>;
}

/**
 * Renders one list item inside its own RecordBoundary. The item's JSX is built by `render` during the child's render,
 * not the list's, so an exception while building it is contained to that item.
 */
export function IsolatedItem({ area, label, render, onRepair }: { area: string; label?: string; render: () => React.ReactNode; onRepair?: () => void }) {
  return (
    <RecordBoundary area={area} label={label} onRepair={onRepair}>
      <DeferredRender render={render} />
    </RecordBoundary>
  );
}

interface RootState extends BoundaryState {
  scan: { total: number; damaged: Array<{ type: string; issue: string }> } | null;
  busy: string;
}

/**
 * Last line of defence above the app state provider. It cannot use the app context, so its tools read the local
 * database directly: a full backup download and a read-only scan for damaged items.
 */
export class AppRecoveryBoundary extends React.Component<React.PropsWithChildren, RootState> {
  state: RootState = { ...initialState, scan: null, busy: '' };
  static getDerivedStateFromError(error: unknown): Partial<RootState> {
    return { error: error ?? new Error('Unknown start-up failure') };
  }
  componentDidCatch(error: unknown, info: React.ErrorInfo) {
    this.setState({ diagnostics: sanitizeErrorDiagnostics(error, 'Planaday app', info?.componentStack) });
    console.error('Planaday: the app failed and the recovery screen is shown', error);
  }
  private retry = () => this.setState(state => ({ error: null, diagnostics: '', retries: Math.min(state.retries + 1, MAX_RETRIES) }));
  private backup = async () => {
    this.setState({ busy: 'Preparing a full backup…' });
    try {
      await downloadFullBackup();
      this.setState({ busy: 'Backup downloaded.' });
    } catch (error) {
      this.setState({ busy: `Backup failed: ${firstErrorLine(error, 'backup')}` });
    }
  };
  private scan = async () => {
    this.setState({ busy: 'Checking stored items…' });
    try {
      const [{ db }, { recordRenderIssue, summarizeRecordIssue }] = await Promise.all([
        import('../../core/db'), import('../../core/recordValidation'),
      ]);
      const damaged: Array<{ type: string; issue: string }> = [];
      let total = 0;
      await db.records.each(record => {
        total++;
        const issue = recordRenderIssue(record);
        if (issue && damaged.length < 50) {
          const summary = summarizeRecordIssue(record, issue);
          damaged.push({ type: summary.type, issue });
        }
      });
      this.setState({ scan: { total, damaged }, busy: '' });
    } catch (error) {
      this.setState({ busy: `The check could not run: ${firstErrorLine(error, 'scan')}` });
    }
  };
  render() {
    if (!this.state.error) return this.props.children;
    const canRetry = this.state.retries < MAX_RETRIES;
    const { scan, busy } = this.state;
    return (
      <div style={{ minHeight: '100dvh', display: 'grid', placeItems: 'center', padding: 16 }}>
        <div className="dp-card dp-stack" role="alert" data-testid="app-recovery" style={{ maxWidth: 640, gap: 10 }}>
          <h2 style={{ margin: 0 }}>Planaday could not open normally</h2>
          <p style={{ margin: 0 }}>
            Your planner data is still stored on this device. Nothing was deleted. Try again, download a full backup, or check
            for damaged items. If this keeps happening, keep the backup and the technical details below.
          </p>
          <div className="dp-row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className="dp-btn dp-btn-primary" disabled={!canRetry} onClick={this.retry}>
              {canRetry ? 'Try again' : 'Try again (stopped after 3 attempts)'}
            </button>
            <button type="button" className="dp-btn" onClick={() => void this.backup()}>Download full backup</button>
            <button type="button" className="dp-btn" onClick={() => void this.scan()}>Check for damaged items</button>
            <button type="button" className="dp-btn" onClick={() => window.location.reload()}>Reload app</button>
          </div>
          {busy && <p className="dp-muted" role="status" style={{ margin: 0 }}>{busy}</p>}
          {scan && (
            <div role="status">
              <p style={{ margin: 0 }}>{scan.total} stored item(s) checked, {scan.damaged.length} damaged.</p>
              {scan.damaged.length > 0 && (
                <ul style={{ margin: '4px 0 0 18px' }}>
                  {scan.damaged.map((item, index) => <li key={index}>{item.type}: {item.issue}</li>)}
                </ul>
              )}
              {scan.damaged.length > 0 && (
                <p className="dp-muted" style={{ margin: '4px 0 0' }}>
                  Damaged items are kept apart from the views once Planaday opens. Repair them in Settings → 3-Mode Sync &amp; Storage.
                </p>
              )}
            </div>
          )}
          <DiagnosticsDetails text={this.state.diagnostics} />
        </div>
      </div>
    );
  }
}
