/**
 * Software update state machine (Prompt 1.10C). One instance per running Planaday window; see softwareUpdate.ts for the
 * pure rules it applies and softwareUpdatePlatforms.ts for the Android and Windows adapters.
 */
import { PLANADAY_RELEASE } from './releaseInfo';
import {
  adviseServer, automaticDownloadBlocker, classifyUpdateError, computeNextCheckAt, createMemoryUpdateStore,
  decideUpdate, DEFAULT_UPDATE_PREFERENCES, EMPTY_UPDATE_STATE, fetchChannelDocument, formatBytes,
  MANUAL_CHECK_SPACING_MS, normalizePreferences, redactUpdateText, shouldCheckOnOpen, shouldNotify,
  SoftwareUpdateError, storageShortfall,
  type DownloadProgress, type InstallEvent, type InstalledApp, type PendingInstall, type PersistedUpdateState,
  type PlatformEnvironment, type ServerAdvice, type StagedUpdate, type UpdateDecision, type UpdateErrorKind,
  type UpdateHistoryEntry, type UpdateNotifier, type UpdatePhase, type UpdatePlatform, type UpdatePlatformAdapter,
  type UpdatePreferences, type UpdateStore,
} from './softwareUpdate';
import { compareReleaseVersions, verifyChannelDocument, type ReleaseManifest } from './updateSecurity';
import { UPDATE_TRUST, type UpdateTrustConfig } from './updateTrust';

/** A stored download counts only if it is exactly the artifact the current signed manifest names (version and SHA-256). */
function stagedMatches(staged: StagedUpdate | null | undefined, decision: UpdateDecision | null | undefined): staged is StagedUpdate {
  return !!staged && decision?.kind === 'available' && staged.version === decision.version && staged.sha256.toLowerCase() === decision.sha256;
}

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const ms = (iso: string | null | undefined) => {
  const value = Date.parse(iso ?? '');
  return Number.isFinite(value) ? value : 0;
};

export interface UpdateSnapshot {
  started: boolean;
  phase: UpdatePhase;
  platform: UpdatePlatform;
  installed: InstalledApp;
  preferences: UpdatePreferences;
  testTrust: boolean;
  channelUrl: string | null;
  manifest: ReleaseManifest | null;
  decision: UpdateDecision | null;
  skipped: boolean;
  remindUntil: string | null;
  serverVersion: string | null;
  serverAdvice: ServerAdvice | null;
  lastAttemptAt: string | null;
  lastSuccessAt: string | null;
  nextCheckAt: string | null;
  retryNotBefore: string | null;
  error: { kind: UpdateErrorKind; message: string } | null;
  notice: string | null;
  progress: DownloadProgress | null;
  staged: StagedUpdate | null;
  environment: PlatformEnvironment | null;
  lastInstalled: PersistedUpdateState['lastInstalled'];
  pendingInstall: PendingInstall | null;
  backgroundChecks: string;
}

export interface SoftwareUpdateManagerOptions {
  installed: InstalledApp;
  adapter: UpdatePlatformAdapter | null;
  store?: UpdateStore;
  trust?: UpdateTrustConfig;
  fetchImpl?: typeof fetch;
  notifier?: UpdateNotifier | null;
  now?: () => number;
  /** Called before installation so open editors can save. */
  beforeInstall?: () => Promise<void>;
}

/** The running web bundle, before a platform adapter reports anything better. */
export function webInstalledApp(version: string = PLANADAY_RELEASE.version): InstalledApp {
  return {
    platform: 'web', version, versionCode: null, arch: null, sdkInt: null, abis: [], packageId: null, signerSha256: [],
    distribution: 'web', canSelfUpdate: false, selfUpdateBlockedReason: 'The browser app is updated with the Planaday server.',
    canRequestPackageInstalls: null,
  };
}

const BACKGROUND_NOTE: Record<UpdatePlatform, string> = {
  android: 'Checks run when Planaday opens and while it is on screen. Android background checks are not used, so Planaday never wakes your phone just to look for updates.',
  windows: 'Checks run when Planaday opens and periodically while it runs, including from the tray.',
  web: 'Checks run when Planaday opens and while the tab is open.',
};

const OPERATION_PHASES: ReadonlySet<UpdatePhase> = new Set(['downloading', 'verifying', 'installing', 'restarting']);

type HistoryInput = Omit<UpdateHistoryEntry, 'at' | 'platform' | 'channel' | 'installedVersion' | 'installedBuild'>;

export class SoftwareUpdateManager {
  private readonly adapter: UpdatePlatformAdapter | null;
  private readonly store: UpdateStore;
  private readonly trust: UpdateTrustConfig;
  private readonly fetchImpl: typeof fetch | undefined;
  private readonly notifier: UpdateNotifier | null;
  private readonly now: () => number;
  private readonly beforeInstall: (() => Promise<void>) | undefined;
  private prefs: UpdatePreferences = { ...DEFAULT_UPDATE_PREFERENCES };
  private state: PersistedUpdateState = { ...EMPTY_UPDATE_STATE };
  private snapshot: UpdateSnapshot;
  private readonly listeners = new Set<() => void>();
  private checkInFlight: Promise<void> | null = null;
  private operation: 'download' | 'install' | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private resumeInstallAfterPermission = false;
  private unsubscribeInstall: (() => void) | null = null;
  private readonly onVisibility = () => {
    if (typeof document !== 'undefined' && document.visibilityState === 'visible') void this.onResume();
  };

  constructor(options: SoftwareUpdateManagerOptions) {
    this.adapter = options.adapter;
    this.store = options.store ?? createMemoryUpdateStore();
    this.trust = options.trust ?? UPDATE_TRUST;
    this.fetchImpl = options.fetchImpl;
    this.notifier = options.notifier ?? null;
    this.now = options.now ?? Date.now;
    this.beforeInstall = options.beforeInstall;
    this.snapshot = {
      started: false,
      phase: 'idle',
      platform: options.installed.platform,
      installed: options.installed,
      preferences: this.prefs,
      testTrust: this.trust.testTrust,
      channelUrl: this.trust.channelUrls.verified ?? null,
      manifest: null,
      decision: null,
      skipped: false,
      remindUntil: null,
      serverVersion: null,
      serverAdvice: null,
      lastAttemptAt: null,
      lastSuccessAt: null,
      nextCheckAt: null,
      retryNotBefore: null,
      error: null,
      notice: null,
      progress: null,
      staged: null,
      environment: null,
      lastInstalled: null,
      pendingInstall: null,
      backgroundChecks: BACKGROUND_NOTE[options.installed.platform],
    };
  }

  // -- subscription ---------------------------------------------------------------------------------------------------
  getSnapshot = (): UpdateSnapshot => this.snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  private set(patch: Partial<UpdateSnapshot>) {
    const prefs = this.prefs;
    const now = this.now();
    const decision = patch.decision !== undefined ? patch.decision : this.snapshot.decision;
    const next = computeNextCheckAt(prefs, this.state, now);
    this.snapshot = {
      ...this.snapshot,
      ...patch,
      preferences: prefs,
      skipped: !!decision && 'version' in decision && prefs.skippedVersion === decision.version,
      remindUntil: ms(prefs.remindAfter) > now ? prefs.remindAfter : null,
      lastAttemptAt: this.state.lastAttemptAt,
      lastSuccessAt: this.state.lastSuccessAt,
      retryNotBefore: ms(this.state.retryNotBefore) > now ? this.state.retryNotBefore : null,
      lastInstalled: this.state.lastInstalled,
      pendingInstall: this.state.pendingInstall,
      nextCheckAt: next === null ? null : new Date(next).toISOString(),
    };
    for (const listener of this.listeners) {
      try { listener(); } catch { /* a broken view must not break updates */ }
    }
  }

  private async persist() {
    await this.store.saveState(this.state).catch(() => undefined);
  }

  private history(entry: HistoryInput) {
    const installed = this.snapshot.installed;
    void this.store.appendHistory({
      at: new Date(this.now()).toISOString(),
      platform: installed.platform,
      channel: this.prefs.channel,
      installedVersion: installed.version,
      installedBuild: installed.versionCode,
      ...entry,
    }).catch(() => undefined);
  }

  listHistory(limit?: number) { return this.store.listHistory(limit); }
  clearHistory() { return this.store.clearHistory(); }

  // -- lifecycle ------------------------------------------------------------------------------------------------------
  async start(): Promise<void> {
    if (this.snapshot.started) return;
    try {
      this.prefs = await this.store.loadPreferences();
      this.state = await this.store.loadState();
    } catch {
      this.prefs = { ...DEFAULT_UPDATE_PREFERENCES };
      this.state = { ...EMPTY_UPDATE_STATE };
    }
    if (this.adapter) {
      try {
        this.set({ installed: await this.adapter.installedApp() });
      } catch {
        this.set({ installed: { ...this.snapshot.installed, canSelfUpdate: false, selfUpdateBlockedReason: 'The native updater did not respond.' } });
      }
      this.unsubscribeInstall = this.adapter.onInstallEvent?.((event) => { void this.onInstallEvent(event); }) ?? null;
    }
    this.set({ started: true });
    await this.reconcileInstall();
    await this.restoreCachedDocument();
    await this.refreshStaged();
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', this.onVisibility);
    if (shouldCheckOnOpen(this.prefs, this.state, this.now())) void this.check({ manual: false });
    else this.schedule();
  }

  stop() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.unsubscribeInstall?.();
    this.unsubscribeInstall = null;
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', this.onVisibility);
  }

  private schedule() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const next = computeNextCheckAt(this.prefs, this.state, this.now());
    this.set({});
    if (next === null || !this.snapshot.started) return;
    // Re-evaluate at least every 6 hours so clock changes and sleep are tolerated.
    const delay = Math.min(Math.max(next - this.now(), 1000), 6 * HOUR);
    this.timer = setTimeout(() => {
      this.timer = null;
      const due = computeNextCheckAt(this.prefs, this.state, this.now());
      const hiddenAndroid = this.snapshot.platform === 'android' && typeof document !== 'undefined' && document.visibilityState === 'hidden';
      if (due !== null && due <= this.now() && !hiddenAndroid) void this.check({ manual: false });
      else this.schedule();
    }, delay);
  }

  private async onResume() {
    if (this.snapshot.phase === 'permission_required' && this.adapter) {
      try {
        const installed = await this.adapter.installedApp();
        this.set({ installed });
        if (installed.canRequestPackageInstalls) {
          this.set({ phase: 'downloaded', error: null, notice: 'Permission granted. The verified download is ready.' });
          if (this.resumeInstallAfterPermission) {
            this.resumeInstallAfterPermission = false;
            void this.install();
          }
        }
      } catch { /* stay in permission_required */ }
    }
    const due = computeNextCheckAt(this.prefs, this.state, this.now());
    if (due !== null && due <= this.now()) void this.check({ manual: false });
  }

  // -- reconciliation after a restart ---------------------------------------------------------------------------------
  private async reconcileInstall() {
    const installed = this.snapshot.installed;
    const platformResult = (await this.adapter?.takeLastInstallResult?.().catch(() => null)) ?? null;
    const pending = this.state.pendingInstall;
    if (!pending) {
      if (platformResult?.status === 'rolled_back') {
        const message = platformResult.message ?? 'The new version did not start, so the previous version was restored.';
        this.history({ event: 'rollback', outcome: 'failed', availableVersion: platformResult.version, releaseTag: null, sourceCommit: null, decision: null, errorKind: 'install_failed', message });
        this.set({ phase: 'failed', error: { kind: 'install_failed', message } });
      }
      return;
    }
    const reached = installed.platform === 'android'
      ? pending.versionCode !== null && installed.versionCode !== null && installed.versionCode >= pending.versionCode
      : compareReleaseVersions(installed.version, pending.version) >= 0;
    if (reached) {
      this.state.lastInstalled = { version: installed.version, versionCode: installed.versionCode, at: new Date(this.now()).toISOString() };
      this.state.pendingInstall = null;
      this.history({
        event: 'installed', outcome: 'ok', availableVersion: pending.version, releaseTag: pending.tag, sourceCommit: null, decision: 'up_to_date', errorKind: null,
        message: `Verified after restart: running ${installed.version}${installed.versionCode ? ` (build ${installed.versionCode})` : ''}.`,
      });
      await this.persist();
      await this.adapter?.discardStaged().catch(() => undefined);
      this.set({ phase: 'installed', error: null, notice: `Planaday ${installed.version} is installed and running.` });
      return;
    }
    const failedResult = !!platformResult && platformResult.status !== 'success';
    const stale = this.now() - ms(pending.startedAt) > 30 * MINUTE;
    if (failedResult || stale) {
      const kind: UpdateErrorKind = platformResult?.status === 'aborted' ? 'cancelled' : 'install_failed';
      const message = platformResult?.message
        ?? (stale ? 'The installation did not complete. The current version keeps running.' : 'The installation did not complete.');
      this.state.pendingInstall = null;
      this.history({ event: platformResult?.status === 'rolled_back' ? 'rollback' : 'install', outcome: 'failed', availableVersion: pending.version, releaseTag: pending.tag, sourceCommit: null, decision: null, errorKind: kind, message });
      await this.persist();
      this.set({ phase: kind === 'cancelled' ? 'cancelled' : 'failed', error: { kind, message } });
    }
  }

  private async restoreCachedDocument() {
    if (!this.state.lastDocument) return;
    try {
      const verified = await verifyChannelDocument(JSON.parse(this.state.lastDocument), this.verifyOptions());
      this.applyManifest(verified.manifest, false);
    } catch (error) {
      // Never use an expired or no-longer-trusted copy. The next check fetches a fresh one.
      const { kind } = classifyUpdateError(error);
      this.state.lastDocument = null;
      await this.persist();
      if (kind === 'expired') this.set({ notice: 'The saved release information has expired. Check for updates to refresh it.' });
    }
  }

  private async refreshStaged() {
    if (!this.adapter) return;
    const staged = await this.adapter.stagedUpdate().catch(() => null);
    const decision = this.snapshot.decision;
    if (staged && stagedMatches(staged, decision)) {
      const keep = OPERATION_PHASES.has(this.snapshot.phase) || ['installed', 'permission_required', 'failed'].includes(this.snapshot.phase);
      this.set(keep ? { staged } : { staged, phase: 'downloaded' });
    } else if (staged && decision) {
      // A staged file for any other version or another file of the same version is useless now; remove it so it cannot
      // be installed by mistake.
      await this.adapter.discardStaged().catch(() => undefined);
      this.set({ staged: null });
    }
  }

  private verifyOptions() {
    return {
      channel: this.prefs.channel,
      rootKeys: this.trust.rootKeys,
      now: this.now(),
      minKeysetVersion: Math.max(this.trust.minKeysetVersion, this.state.keysetVersionFloor),
      lastSequence: this.state.lastSequence,
      lastPayloadSha256: this.state.lastPayloadSha256,
      releaseDownloadPrefix: this.trust.releaseDownloadPrefix,
    };
  }

  private phaseFor(decision: UpdateDecision): UpdatePhase {
    if (decision.kind === 'available') return stagedMatches(this.snapshot.staged, decision) ? 'downloaded' : 'available';
    if (decision.kind === 'incompatible') return 'incompatible';
    if (decision.kind === 'up_to_date') return 'up_to_date';
    return 'available';
  }

  private applyManifest(manifest: ReleaseManifest, fromCheck: boolean): UpdateDecision {
    const decision = decideUpdate(manifest, this.snapshot.installed);
    const serverAdvice = adviseServer(manifest, this.snapshot.serverVersion, this.snapshot.platform);
    const current = this.snapshot.phase;
    const keep = OPERATION_PHASES.has(current) || current === 'permission_required'
      || (!fromCheck && ['installed', 'failed', 'cancelled'].includes(current))
      || (current === 'installed' && decision.kind === 'up_to_date');
    this.set({ manifest, decision, serverAdvice, phase: keep ? current : this.phaseFor(decision) });
    return decision;
  }

  // -- public actions -------------------------------------------------------------------------------------------------
  setServerVersion(version: string | null | undefined) {
    const clean = typeof version === 'string' && /^\d+\.\d+\.\d+$/.test(version) ? version : null;
    if (clean === this.snapshot.serverVersion) return;
    this.set({ serverVersion: clean, serverAdvice: adviseServer(this.snapshot.manifest, clean, this.snapshot.platform) });
  }

  async setPreferences(patch: Partial<UpdatePreferences>) {
    this.prefs = normalizePreferences({ ...this.prefs, ...patch });
    await this.store.savePreferences(this.prefs).catch(() => undefined);
    this.schedule();
  }

  async refreshEnvironment(): Promise<PlatformEnvironment | null> {
    if (!this.adapter) return null;
    try {
      const environment = await this.adapter.environment();
      this.set({ environment });
      return environment;
    } catch {
      return null;
    }
  }

  check(options: { manual: boolean } = { manual: true }): Promise<void> {
    if (this.checkInFlight) return this.checkInFlight;
    const run = this.runCheck(options.manual).finally(() => { this.checkInFlight = null; });
    this.checkInFlight = run;
    return run;
  }

  private async runCheck(manual: boolean) {
    const now = this.now();
    const url = this.trust.channelUrls[this.prefs.channel];
    if (!url) {
      this.set({ error: { kind: 'unsupported', message: 'This release channel is not available.' } });
      return;
    }
    const last = ms(this.state.lastAttemptAt);
    if (manual && last && now - last < MANUAL_CHECK_SPACING_MS && this.snapshot.decision) return;
    if (ms(this.state.retryNotBefore) > now) {
      const at = new Date(ms(this.state.retryNotBefore)).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      if (manual) this.set({ error: { kind: 'rate_limited', message: `GitHub asked Planaday to wait. Try again after ${at}.` } });
      this.schedule();
      return;
    }
    const busy = OPERATION_PHASES.has(this.snapshot.phase) || this.snapshot.phase === 'permission_required';
    const previousPhase = this.snapshot.phase;
    if (!busy) this.set({ phase: 'checking', error: null, notice: null });
    this.state.lastAttemptAt = new Date(now).toISOString();
    try {
      const text = await fetchChannelDocument(url, { trust: this.trust, fetchImpl: this.fetchImpl, now });
      let parsed: unknown;
      try { parsed = JSON.parse(text); } catch { throw new SoftwareUpdateError('invalid_metadata', 'The release information is not valid JSON.'); }
      const verified = await verifyChannelDocument(parsed, this.verifyOptions());
      this.state.lastSequence = Math.max(this.state.lastSequence, verified.sequence);
      this.state.lastPayloadSha256 = verified.manifestSha256;
      this.state.keysetVersionFloor = Math.max(this.state.keysetVersionFloor, verified.keysetVersion);
      this.state.lastDocument = text;
      this.state.lastSuccessAt = new Date(now).toISOString();
      this.state.consecutiveFailures = 0;
      this.state.retryNotBefore = null;
      this.state.lastErrorKind = null;
      this.state.lastErrorMessage = null;
      const decision = this.applyManifest(verified.manifest, true);
      await this.refreshStaged();
      const decisionKey = `${decision.kind}:${decision.version}`;
      if (manual || decisionKey !== this.state.lastDecisionKey) {
        this.history({
          event: 'check', outcome: decision.kind === 'incompatible' ? 'failed' : 'ok', availableVersion: verified.manifest.release.version,
          releaseTag: verified.manifest.release.tag, sourceCommit: verified.manifest.release.sourceCommit, decision: decision.kind,
          errorKind: decision.kind === 'incompatible' ? decision.errorKind : this.snapshot.serverAdvice?.level === 'warning' ? 'server_warning' : null,
          message: decision.kind === 'incompatible' ? decision.message : `Verified ${verified.manifest.release.tag} (sequence ${verified.sequence}).`,
        });
      }
      this.state.lastDecisionKey = decisionKey;
      if (decision.kind === 'available' && this.notifier && shouldNotify(this.prefs, this.state, decision, now)) {
        const shown = await this.notifier.notify({
          version: decision.version, channel: this.prefs.channel, summary: verified.manifest.release.summary.slice(0, 3),
          sizeBytes: decision.sizeBytes, platform: this.snapshot.platform,
        }).catch(() => false);
        if (shown) this.state.notifiedVersion = decision.version;
      }
      await this.persist();
      this.schedule();
      if (decision.kind === 'available' && !manual) void this.maybeAutoDownload();
    } catch (error) {
      const { kind, message } = classifyUpdateError(error);
      this.state.consecutiveFailures += 1;
      this.state.lastErrorKind = kind;
      this.state.lastErrorMessage = message;
      if (error instanceof SoftwareUpdateError && error.retryAfterMs) {
        this.state.retryNotBefore = new Date(now + error.retryAfterMs).toISOString();
      }
      if (manual || this.state.consecutiveFailures === 1 || (kind !== 'network' && kind !== 'offline' && kind !== 'timeout')) {
        this.history({ event: 'check', outcome: 'failed', availableVersion: null, releaseTag: null, sourceCommit: null, decision: null, errorKind: kind, message });
      }
      await this.persist();
      const fallback: UpdatePhase = busy ? previousPhase : this.snapshot.decision ? this.phaseFor(this.snapshot.decision) : 'failed';
      this.set({ phase: fallback, error: { kind, message } });
      this.schedule();
    }
  }

  private async maybeAutoDownload() {
    const decision = this.snapshot.decision;
    if (!this.adapter || decision?.kind !== 'available' || this.snapshot.staged || this.operation) return;
    if (this.prefs.skippedVersion === decision.version || ms(this.prefs.remindAfter) > this.now()) return;
    if (!this.prefs.automaticDownloads) return;
    const environment = await this.refreshEnvironment();
    const blocker = automaticDownloadBlocker(this.prefs, environment, decision.sizeBytes);
    if (blocker) {
      this.set({ notice: `Automatic download waiting: ${blocker}` });
      return;
    }
    await this.download({ automatic: true });
  }

  /** Download and verify the platform artifact. Resolves true once verified; errors are recorded in the snapshot. */
  async download(options: { automatic?: boolean } = {}): Promise<boolean> {
    const decision = this.snapshot.decision;
    if (!this.adapter || decision?.kind !== 'available' || !this.state.lastDocument) {
      this.set({ error: { kind: 'unsupported', message: 'There is no verified update to download.' } });
      return false;
    }
    if (this.operation) {
      this.set({ error: { kind: 'busy', message: 'An update download or installation is already running.' } });
      return false;
    }
    this.operation = 'download';
    try {
      // Re-verify the stored document right before use, so an expired or rolled-back copy is never downloaded.
      const verified = await verifyChannelDocument(JSON.parse(this.state.lastDocument), this.verifyOptions());
      if (verified.manifest.release.version !== decision.version) {
        throw new SoftwareUpdateError('version_mismatch', 'The release information changed. Check again.');
      }
      const environment = await this.refreshEnvironment();
      const shortfall = storageShortfall(environment, decision.sizeBytes);
      if (shortfall > 0) throw new SoftwareUpdateError('insufficient_storage', `Free at least ${formatBytes(shortfall)} more storage, then retry.`);
      this.set({
        phase: 'downloading', progress: { receivedBytes: 0, totalBytes: decision.sizeBytes ?? 0 }, error: null,
        notice: options.automatic ? 'Downloading automatically.' : null,
      });
      const staged = await this.adapter.download(
        { document: this.state.lastDocument, channel: this.prefs.channel, manifest: verified.manifest },
        (progress) => {
          const done = progress.totalBytes > 0 && progress.receivedBytes >= progress.totalBytes;
          this.set({ progress, phase: done ? 'verifying' : 'downloading' });
        },
      );
      if (!stagedMatches(staged, decision)) throw new SoftwareUpdateError('version_mismatch', 'The verified file is not the one the release information names.');
      this.history({
        event: 'verify', outcome: 'ok', availableVersion: staged.version, releaseTag: staged.tag, sourceCommit: verified.manifest.release.sourceCommit,
        decision: 'available', errorKind: null, message: `Downloaded ${formatBytes(staged.size)}; SHA-256 and package identity verified.`,
      });
      this.set({ phase: 'downloaded', staged, progress: null, notice: null });
      return true;
    } catch (error) {
      const { kind, message } = classifyUpdateError(error);
      const cancelled = kind === 'cancelled';
      this.history({ event: cancelled ? 'cancel' : 'download', outcome: cancelled ? 'info' : 'failed', availableVersion: decision.version, releaseTag: decision.tag, sourceCommit: null, decision: 'available', errorKind: kind, message });
      this.set({ phase: cancelled ? 'cancelled' : 'failed', progress: null, error: { kind, message } });
      return false;
    } finally {
      this.operation = null;
    }
  }

  async cancelDownload() {
    if (this.operation !== 'download' || !this.adapter) return;
    await this.adapter.cancelDownload().catch(() => undefined);
  }

  async retry() {
    if (this.snapshot.decision?.kind === 'available') return this.download();
    return this.check({ manual: true });
  }

  /** Install the staged, verified update. Android shows its own confirmation; Windows closes and restarts Planaday. */
  async install(): Promise<boolean> {
    const decision = this.snapshot.decision;
    if (!this.adapter || decision?.kind !== 'available') return false;
    if (this.operation) {
      this.set({ error: { kind: 'busy', message: 'An update download or installation is already running.' } });
      return false;
    }
    const staged = this.snapshot.staged ?? (await this.adapter.stagedUpdate().catch(() => null));
    if (!stagedMatches(staged, decision)) {
      this.set({ phase: 'available', staged: null, error: { kind: 'unsupported', message: 'Download and verify the update first.' } });
      return false;
    }
    this.operation = 'install';
    try {
      await this.beforeInstall?.().catch(() => undefined);
      this.state.pendingInstall = { version: staged.version, versionCode: staged.versionCode, tag: staged.tag, startedAt: new Date(this.now()).toISOString() };
      await this.persist();
      this.set({ phase: this.snapshot.platform === 'windows' ? 'restarting' : 'installing', error: null, notice: null });
      const outcome = await this.adapter.install(staged);
      if (outcome.status === 'permission_required') {
        this.state.pendingInstall = null;
        await this.persist();
        this.resumeInstallAfterPermission = true;
        this.set({ phase: 'permission_required', notice: 'Allow Planaday to install apps from this source, then come back. The verified download is kept.' });
        return false;
      }
      if (outcome.status === 'failed') throw new SoftwareUpdateError(outcome.kind, outcome.message);
      this.history({
        event: 'install', outcome: 'info', availableVersion: staged.version, releaseTag: staged.tag, sourceCommit: null, decision: 'available', errorKind: null,
        message: outcome.status === 'restarting' ? 'Restarting into the new version.' : 'Android installation confirmation shown.',
      });
      this.set({
        notice: outcome.status === 'restarting'
          ? 'Planaday is closing to finish the update and will reopen.'
          : 'Confirm the installation in the Android dialog. Planaday closes while Android installs it.',
      });
      return true;
    } catch (error) {
      const { kind, message } = classifyUpdateError(error);
      this.state.pendingInstall = null;
      await this.persist();
      this.history({ event: 'install', outcome: 'failed', availableVersion: staged.version, releaseTag: staged.tag, sourceCommit: null, decision: 'available', errorKind: kind, message });
      this.set({ phase: 'failed', error: { kind, message } });
      return false;
    } finally {
      this.operation = null;
    }
  }

  async downloadAndInstall() {
    const decision = this.snapshot.decision;
    const ready = stagedMatches(this.snapshot.staged, decision);
    if (ready || (await this.download())) await this.install();
  }

  private async onInstallEvent(event: InstallEvent) {
    const pending = this.state.pendingInstall;
    if (event.status === 'pending_user') {
      this.set({ phase: 'installing', notice: 'Confirm the installation in the Android dialog.' });
      return;
    }
    if (event.status === 'success') {
      // Success is only reported once the new version is running (reconcileInstall after the restart).
      this.set({ phase: 'restarting', notice: 'Android installed the update. Planaday restarts into the new version.' });
      return;
    }
    this.state.pendingInstall = null;
    await this.persist();
    const aborted = event.status === 'aborted';
    const kind: UpdateErrorKind = aborted ? 'cancelled' : event.kind ?? 'install_failed';
    const message = redactUpdateText(event.message ?? (aborted ? 'Installation cancelled. The verified download is kept.' : 'Android could not install the update.'));
    this.history({ event: 'install', outcome: aborted ? 'info' : 'failed', availableVersion: pending?.version ?? null, releaseTag: pending?.tag ?? null, sourceCommit: null, decision: 'available', errorKind: kind, message });
    this.set({ phase: aborted && this.snapshot.staged ? 'downloaded' : 'failed', error: { kind, message } });
  }

  async openInstallPermissionSettings() {
    this.resumeInstallAfterPermission = true;
    await this.adapter?.openInstallPermissionSettings?.();
  }

  async openReleasePage(url?: string) {
    const target = url ?? this.snapshot.manifest?.release.notesUrl;
    if (!target) return;
    if (this.adapter) await this.adapter.openReleasePage(target).catch(() => undefined);
    else if (typeof window !== 'undefined') window.open(target, '_blank', 'noopener,noreferrer');
  }

  async remindLater(hours = 24) {
    const decision = this.snapshot.decision;
    this.prefs = normalizePreferences({ ...this.prefs, remindAfter: new Date(this.now() + hours * HOUR).toISOString() });
    this.state.notifiedVersion = null;
    await this.store.savePreferences(this.prefs).catch(() => undefined);
    await this.persist();
    this.history({ event: 'remind', outcome: 'info', availableVersion: decision?.version ?? null, releaseTag: null, sourceCommit: null, decision: decision?.kind ?? null, errorKind: null, message: `Reminder set for ${hours} hours.` });
    this.set({});
  }

  async skipVersion() {
    const decision = this.snapshot.decision;
    if (!decision) return;
    this.prefs = normalizePreferences({ ...this.prefs, skippedVersion: decision.version });
    await this.store.savePreferences(this.prefs).catch(() => undefined);
    if (this.snapshot.staged?.version === decision.version) {
      await this.adapter?.discardStaged().catch(() => undefined);
      this.set({ staged: null, phase: this.phaseFor(decision) === 'downloaded' ? 'available' : this.phaseFor(decision) });
    }
    this.history({ event: 'skip', outcome: 'info', availableVersion: decision.version, releaseTag: null, sourceCommit: null, decision: decision.kind, errorKind: null, message: `Skipped ${decision.version}. Later versions are still offered.` });
    this.set({});
  }

  async unskip() {
    this.prefs = normalizePreferences({ ...this.prefs, skippedVersion: null, remindAfter: null });
    await this.store.savePreferences(this.prefs).catch(() => undefined);
    this.set({});
  }

  async discardDownload() {
    await this.adapter?.discardStaged().catch(() => undefined);
    const decision = this.snapshot.decision;
    this.set({ staged: null, phase: decision?.kind === 'available' ? 'available' : this.snapshot.phase });
  }
}
