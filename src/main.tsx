import React from 'react';
import ReactDOM from 'react-dom/client';
import './styles/tokens.css';
import './styles/shell.css';
import './styles/modules.css';
import './styles/presentation.css';
import './styles/layers.css';
import './styles/print.css';
import { activeLayoutPreview, installLayoutPreviewSandbox } from './core/layout/previewSandbox';
import { prepareLayoutPreview, showLayoutPreviewBadge } from './core/layout/previewBoot';
import { ensureTemporal } from './core/temporal';
import { checkAccountAtStartup, LegacyAccountRecoveryError, openLegacyRecoverySignIn } from './core/accountSession';
import { ACCOUNT_DATABASE_KEY, db, getActiveDatabaseName } from './core/db';
import { initCredentialStore } from './core/credentialStore';
import { installKeyboardInsets } from './core/keyboardInsets';
import { recordReleaseHistory } from './core/releaseHistory';
import { loadStopwatches } from './core/stopwatchService';
import { App } from './App';
import { sanitizeErrorDiagnostics } from './components/Common/ErrorBoundaries';

// Prompt 2.4: a Layout Explorer live preview frame is sealed off from the user's data before anything else runs.
installLayoutPreviewSandbox();

const rootErrorOptions: NonNullable<Parameters<typeof ReactDOM.createRoot>[1]> = {
  // The application boundaries report caught failures with their own area and recovery actions.
  onCaughtError: () => undefined,
  onUncaughtError: (error, info) => console.error(sanitizeErrorDiagnostics(error, 'Planaday app', info.componentStack)),
  onRecoverableError: (error, info) => console.warn(sanitizeErrorDiagnostics(error, 'Planaday rendering', info.componentStack)),
};

/** A live preview: sample data in storage of its own, no sign-in, no sync, no service worker. */
async function bootstrapLayoutPreview(root: HTMLElement) {
  const preview = activeLayoutPreview()!;
  await ensureTemporal();
  await prepareLayoutPreview(preview);
  ReactDOM.createRoot(root, rootErrorOptions).render(<App />);
  showLayoutPreviewBadge(preview);
}

async function bootstrap() {
  if (activeLayoutPreview()) {
    const root = document.getElementById('root');
    if (!root) throw new Error('Planaday root element is missing');
    await bootstrapLayoutPreview(root);
    return;
  }
  // Feature-detect native Temporal; dynamically load offline bundled polyfill if needed
  recordReleaseHistory();
  // Credentials must be joined back onto settings before anything reads them (Prompt 1.6). A vault problem
  // never blocks startup: the store falls back or asks for sign-in again, and planner data is untouched.
  const [, accountReady] = await Promise.all([
    ensureTemporal(),
    initCredentialStore(db).catch(error => console.warn(sanitizeErrorDiagnostics(error, 'Credential storage'))).then(() => checkAccountAtStartup()),
  ]);
  if (!accountReady) return;
  await loadStopwatches();
  const root = document.getElementById('root');
  if (!root) throw new Error('Planaday root element is missing');
  window.addEventListener('storage', event => {
    if (event.key === ACCOUNT_DATABASE_KEY && getActiveDatabaseName() !== db.name) {
      root.setAttribute('hidden', '');
      window.location.reload();
    }
  });

  // Register Offline-First PWA Service Worker
  if ('serviceWorker' in navigator && import.meta.env.PROD) {
    const register = () => { void navigator.serviceWorker.register('/sw.js').catch((err) => console.warn('Offline service worker unavailable', err)); };
    if (document.readyState === 'complete') register();
    else window.addEventListener('load', register, { once: true });
  }

  // Prompt 2.2: dialogs and sheets stay above the on-screen keyboard on edge-to-edge Android.
  installKeyboardInsets();

  ReactDOM.createRoot(root, rootErrorOptions).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>
  );
}

void bootstrap().catch((error) => {
  console.error(sanitizeErrorDiagnostics(error, 'Planaday startup'));
  const root = document.getElementById('root');
  if (root) {
    ReactDOM.createRoot(root, rootErrorOptions).render(
      <main className="dp-paper-sheet dp-stack" style={{ maxWidth: 540, margin: '2rem auto', padding: '1.5rem' }}>
        <h1>Planaday recovery</h1>
        <p role="alert">{error instanceof LegacyAccountRecoveryError
          ? error.message
          : 'Planaday could not open your workspace. Keep the installed app and its storage intact, then retry.'}</p>
        <button type="button" className="dp-btn dp-btn-primary" onClick={() => window.location.reload()}>Retry opening Planaday</button>
        {error instanceof LegacyAccountRecoveryError && (
          <button type="button" className="dp-btn" onClick={event => {
            const button = event.currentTarget;
            button.disabled = true;
            void openLegacyRecoverySignIn().catch(() => {
              button.disabled = false;
              button.textContent = 'Could not open sign-in. Try again';
            });
          }}>Open sign-in</button>
        )}
      </main>,
    );
  }
});
