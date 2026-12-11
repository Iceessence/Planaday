/**
 * Software update state machine (Prompt 1.10C). One instance per running Planaday window; see softwareUpdate.ts for the
 * pure rules it applies and softwareUpdatePlatforms.ts for the Android and Windows adapters.
 *
 * 2.4.1A1-M1 (owner policy amendment GOV-2026-12-07): the AI Verified report and grouped notes from the signed manifest
 * (releaseVerification.ts), the owner's optional Personally Verified records (personalVerification.ts), which only a
 * trusted user action can create, and automatic installation on Windows at start-up when the owner turns it on.
 */
import { PLANADAY_RELEASE } from './releaseInfo';
import {
  adviseServer, automaticDownloadBlocker, classifyUpdateError, computeNextCheckAt, createMemoryUpdateStore,
  decideUpdate, DEFAULT_UPDATE_PREFERENCES, EMPTY_UPDATE_STATE, fetchChannelDocument, formatBytes,
  MANUAL_CHECK_SPACING_MS, normalizePreferences, redactUpdateText, shouldCheckOnOpen, shouldNotify,
  SoftwareUpdateError, storageShortfall,
  type DownloadProgress, type InstallEvent, type InstallOutcome, type InstalledApp, type PendingInstall, type PersistedUpdateState,
  type PlatformEnvironment, type ServerAdvice, type StagedUpdate, type UpdateDecision, type UpdateErrorKind,
  type UpdateHistoryEntry, type UpdateNotifier, type UpdatePhase, type UpdatePlatform, type UpdatePlatformAdapter,
  type UpdatePreferences, type UpdateStore,
} from './softwareUpdate';
import { compareReleaseVersions, verifyChannelDocument, type ReleaseManifest } from './updateSecurity';
import { UPDATE_TRUST, type UpdateTrustConfig } from './updateTrust';
import { subscribeNetworkChanges } from './networkInfo';
import { extensionsFromVerifiedDocument, NO_EXTENSIONS, type ManifestExtensions } from './releaseVerification';
import {
  createPersonalRecord, isTrustedUserAction, revokePersonalRecord,
  type PersonalIdentity, type PersonalVerificationRecord,
} from './personalVerification';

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
  /** Verification report and grouped notes of the release in `manifest`, when its signed manifest carries them. */
  extensions: ManifestExtensions;
  /** This device's Personally Verified records, newest first, revoked ones included. */
  personal: PersonalVerificationRecord[];
  /** When an automatic Windows installation will start, while it can still be cancelled. */
  autoInstallAt: string | null;
}

export interface PersonalActionResult { ok: boolean; message: string }

const PLATFORM_NAMES: Record<UpdatePlatform, string> = { android: 'Android', windows: 'Windows', web: 'browser' };

/** Time to cancel an automatic Windows installation after start-up. */
export const AUTO_INSTALL_DELAY_MS = 30_000;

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
  /** Decides whether an event is a person's own action. Tests may replace it; the app never does. */
  isTrustedAction?: (event: unknown) => boolean;
  /** Pause before an automatic Windows installation starts at start-up, so it can be cancelled. */
  autoInstallDelayMs?: number;
  /**
   * Says why an automatic installation must wait (an alarm, unsaved text, music...), or null when nothing needs the
   * person. Without a guard, automatic installation never starts. The app registers one with its live state.
   */
  autoInstallGuard?: AutoInstallGuard;
}

export type AutoInstallGuard = (manifest: ReleaseManifest) => string | null;
type AutoInstallFinalGuard = (manifest: ReleaseManifest) => Promise<{ hold: string | null; release?: () => void }>;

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
  private readonly isTrustedAction: (event: unknown) => boolean;
  private readonly autoInstallDelayMs: number;
  private autoInstallTimer: ReturnType<typeof setTimeout> | null = null;
  private autoInstallPreparing = false;
  private autoInstallGuard: AutoInstallGuard | null = null;
  private autoInstallFinalGuard: AutoInstallFinalGuard | null = null;
  /**
   * 2.4.1A3 (A2-FIX-1, D-A2-003): automatic installation is decided once per start, as soon as BOTH the stored update
   * state is restored and the app's readiness guard is registered, whichever comes last. Before, it was decided only at
   * the end of start(), so opening Software Updates before the guard existed skipped it for the whole session.
   */
  private startPromise: Promise<void> | null = null;
  private restored = false;
  private autoInstallDecided = false;
  /** The person cancelled the countdown in this start; nothing brings it back until Planaday starts again. */
  private autoInstallCancelled = false;
  private ranHereCache: string[] | null = null;
  private prefs: UpdatePreferences = { ...DEFAULT_UPDATE_PREFERENCES };
  private state: PersistedUpdateState = { ...EMPTY_UPDATE_STATE };
  private snapshot: UpdateSnapshot;
  private readonly listeners = new Set<() => void>();
  private checkInFlight: Promise<void> | null = null;
  private operation: 'download' | 'install' | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private resumeInstallAfterPermission = false;
  private unsubscribeInstall: (() => void) | null = null;
  private unsubscribeNetwork: (() => void) | null = null;
  private networkTimer: ReturnType<typeof setTimeout> | null = null;
  /**
   * Prompt 2.4.1A4 (D-A3-002): a waiting automatic download decides again when the connection changes (online,
   * offline or the platform's connection-change event), once things settle. Event-driven; nothing polls.
   */
  private readonly onNetworkChange = () => {
    if (this.networkTimer) clearTimeout(this.networkTimer);
    this.networkTimer = setTimeout(() => {
      this.networkTimer = null;
      if (this.snapshot.decision?.kind === 'available' && !this.snapshot.staged && !this.operation) void this.maybeAutoDownload();
    }, 1500);
  };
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
    this.isTrustedAction = options.isTrustedAction ?? isTrustedUserAction;
    this.autoInstallDelayMs = Math.max(0, options.autoInstallDelayMs ?? AUTO_INSTALL_DELAY_MS);
    this.autoInstallGuard = options.autoInstallGuard ?? null;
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
      extensions: { ...NO_EXTENSIONS },
      personal: [],
      autoInstallAt: null,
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
  /** Starts the manager once. Every later or concurrent call returns the same start (2.4.1A3: idempotent). */
  start(): Promise<void> {
    this.startPromise ??= this.startOnce();
    return this.startPromise;
  }

  private async startOnce(): Promise<void> {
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
    await this.loadPersonal();
    await this.versionsRunHere();
    await this.reconcileInstall();
    await this.restoreCachedDocument();
    await this.refreshStaged();
    this.restored = true;
    this.decideAutoInstall();
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', this.onVisibility);
    this.unsubscribeNetwork?.();
    this.unsubscribeNetwork = subscribeNetworkChanges(this.onNetworkChange);
    if (shouldCheckOnOpen(this.prefs, this.state, this.now())) void this.check({ manual: false });
    else this.schedule();
  }

  stop() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    // Closing Planaday during a countdown installs nothing; the next start decides again.
    if (this.autoInstallPreparing) this.autoInstallCancelled = true;
    this.clearAutoInstallCountdown(null);
    this.unsubscribeInstall?.();
    this.unsubscribeInstall = null;
    this.unsubscribeNetwork?.();
    this.unsubscribeNetwork = null;
    if (this.networkTimer) clearTimeout(this.networkTimer);
    this.networkTimer = null;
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
      this.state.lastInstalled = {
        version: installed.version, versionCode: installed.versionCode, at: new Date(this.now()).toISOString(), sha256: pending.sha256 ?? null,
      };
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
      this.applyManifest(verified.manifest, false, extensionsFromVerifiedDocument(this.state.lastDocument, verified.manifest.release));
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

  private applyManifest(manifest: ReleaseManifest, fromCheck: boolean, extensions: ManifestExtensions = NO_EXTENSIONS): UpdateDecision {
    const decision = decideUpdate(manifest, this.snapshot.installed);
    const serverAdvice = adviseServer(manifest, this.snapshot.serverVersion, this.snapshot.platform);
    const current = this.snapshot.phase;
    const keep = OPERATION_PHASES.has(current) || current === 'permission_required'
      || (!fromCheck && ['installed', 'failed', 'cancelled'].includes(current))
      || (current === 'installed' && decision.kind === 'up_to_date');
    this.set({ manifest, decision, serverAdvice, extensions: { ...extensions }, phase: keep ? current : this.phaseFor(decision) });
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
    // Turning automatic installation off, or preferring one's own verification, stops a countdown at once.
    if (this.autoInstallTimer && (!this.prefs.automaticInstall || this.prefs.preferPersonallyVerified)) {
      this.clearAutoInstallCountdown('Automatic installation stopped: Install automatically on Windows is off. The verified download is kept.');
    }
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
      const decision = this.applyManifest(verified.manifest, true, extensionsFromVerifiedDocument(text, verified.manifest.release));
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
    if (!(await this.download({ automatic: true }))) return;
    const ready = this.snapshot.decision;
    if (ready?.kind !== 'available') return;
    if (this.snapshot.platform === 'windows' && this.prefs.automaticInstall) {
      this.set({ notice: `Downloaded and verified. Planaday installs ${ready.version} automatically the next time it starts.` });
    }
    if (this.notifier && this.prefs.notifyDownloadReady && this.state.readyNotifiedVersion !== ready.version) {
      const shown = await this.notifier.notify({
        version: ready.version, channel: this.prefs.channel, sizeBytes: ready.sizeBytes, platform: this.snapshot.platform,
        summary: [this.snapshot.platform === 'windows' && this.prefs.automaticInstall
          ? 'Downloaded and verified. It installs the next time Planaday starts.'
          : 'Downloaded and verified. Ready to install from Settings, Software Updates.'],
      }).catch(() => false);
      if (shown) {
        this.state.readyNotifiedVersion = ready.version;
        await this.persist();
      }
    }
  }

  // -- automatic installation (Windows only; Android always asks the user) ----------------------------------------------
  /**
   * Decides about automatic installation once per start, when the stored state is restored AND the readiness guard is
   * registered (2.4.1A3, A2-FIX-1). Called from both events, so their order no longer matters, and never again in the
   * same start once it has decided: a repeated registration, a second start() or a re-render cannot start a second
   * countdown, and a cancelled countdown stays cancelled.
   */
  private decideAutoInstall() {
    if (!this.restored || !this.autoInstallGuard || this.autoInstallDecided || this.autoInstallCancelled) return;
    this.autoInstallDecided = true;
    this.maybeScheduleAutoInstall();
  }

  /** The conditions an automatic installation of `version` needs, apart from the readiness guard. */
  private autoInstallEligible(version: string | null): version is string {
    const decision = this.snapshot.decision;
    if (this.snapshot.platform !== 'windows' || !this.adapter || !version) return false;
    if (!this.prefs.automaticInstall || this.prefs.preferPersonallyVerified) return false;
    if (decision?.kind !== 'available' || decision.version !== version || this.snapshot.phase !== 'downloaded' || !stagedMatches(this.snapshot.staged, decision)) return false;
    if (this.prefs.skippedVersion === version || ms(this.prefs.remindAfter) > this.now()) return false;
    // One automatic attempt per version: a failed or rolled-back installation is never retried automatically.
    return this.state.autoInstallAttempt?.version !== version;
  }

  private maybeScheduleAutoInstall() {
    const decision = this.snapshot.decision;
    const version = decision?.kind === 'available' ? decision.version : null;
    if (this.autoInstallTimer || !this.autoInstallEligible(version)) return;
    if (!this.autoInstallWaits(version)) return;
    const at = this.now() + this.autoInstallDelayMs;
    this.set({
      autoInstallAt: new Date(at).toISOString(),
      notice: `Installing the verified update ${version} automatically. Planaday closes and reopens once.`,
    });
    this.autoInstallTimer = setTimeout(() => { void this.runAutoInstall(version); }, this.autoInstallDelayMs);
  }

  private async runAutoInstall(version: string) {
    this.autoInstallTimer = null;
    this.autoInstallPreparing = true;
    try {
      await this.commitAutoInstall(version);
    } finally {
      this.autoInstallPreparing = false;
      this.set({ autoInstallAt: null });
    }
  }

  private async commitAutoInstall(version: string) {
    if (this.autoInstallCancelled || !this.autoInstallEligible(version)) return;
    // Checked again: an alarm may have started, or text been typed, during the countdown.
    if (!this.autoInstallWaits(version)) return;
    await this.install({ automaticVersion: version });
  }

  /**
   * Registers what automatic installation must wait for (the app's live state), or removes it. Registering decides at
   * once if the stored state is already restored, so Software Updates may start the manager before or after this call.
   * Removing it stops a countdown that has not ended (without a guard nothing may install), and a later registration,
   * such as a remount, decides again unless the person cancelled.
   */
  setAutoInstallGuard(guard: AutoInstallGuard | null, finalGuard: AutoInstallFinalGuard | null = null) {
    this.autoInstallGuard = guard;
    this.autoInstallFinalGuard = guard ? finalGuard : null;
    if (!guard) {
      if (this.autoInstallTimer) {
        this.clearAutoInstallCountdown(null);
        this.autoInstallDecided = false;
      }
      return;
    }
    this.decideAutoInstall();
  }

  /** True when automatic installation may proceed now; otherwise says why it waits (nothing is recorded). */
  private autoInstallWaits(version: string): boolean {
    const manifest = this.snapshot.manifest;
    if (!this.autoInstallGuard || !manifest || manifest.release.version !== version) return false;
    let reason: string | null;
    try { reason = this.autoInstallGuard(manifest); } catch { reason = 'Planaday could not check alarms and unsaved work'; }
    if (reason === null) return true;
    this.noticeAutoInstallHold(version, reason);
    return false;
  }

  private noticeAutoInstallHold(version: string, reason: string) {
    this.set({ notice: `Automatic installation of ${version} waits because ${reason}. It tries again the next time Planaday starts, or install it here when you are ready.` });
  }

  /** Clears a pending countdown without installing. `notice` replaces the countdown notice when given. */
  private clearAutoInstallCountdown(notice: string | null) {
    if (!this.autoInstallTimer) return;
    clearTimeout(this.autoInstallTimer);
    this.autoInstallTimer = null;
    this.set(notice === null ? { autoInstallAt: null } : { autoInstallAt: null, notice });
  }

  /** Stops a pending automatic installation for this start. The verified download is kept. */
  cancelAutoInstall() {
    if (!this.autoInstallTimer && !this.autoInstallPreparing) return;
    this.autoInstallCancelled = true;
    const notice = 'Automatic installation cancelled. The verified download is kept; install it when you are ready.';
    if (this.autoInstallTimer) this.clearAutoInstallCountdown(notice);
    else this.set({ autoInstallAt: null, notice });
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
  async install({ automaticVersion }: { automaticVersion?: string } = {}): Promise<boolean> {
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
    let releaseFence: (() => void) | undefined;
    let awaitingCommit = true;
    let restarting = false;
    try {
      await this.beforeInstall?.().catch(() => undefined);
      if (automaticVersion && !this.autoInstallEligible(automaticVersion)) return false;
      this.state.pendingInstall = {
        version: staged.version, versionCode: staged.versionCode, tag: staged.tag, startedAt: new Date(this.now()).toISOString(), sha256: staged.sha256.toLowerCase(),
      };
      if (automaticVersion) this.state.autoInstallAttempt = { version: automaticVersion, at: this.state.pendingInstall.startedAt };
      await this.persist();
      const checkCommit = automaticVersion ? async () => {
        const paused = () => !awaitingCommit || this.autoInstallCancelled || !this.prefs.automaticInstall || this.prefs.preferPersonallyVerified;
        if (paused() || !this.autoInstallWaits(automaticVersion)) return 'Planaday is no longer ready for an automatic restart';
        const manifest = this.snapshot.manifest;
        if (!manifest || manifest.release.version !== automaticVersion) return 'the verified update changed';
        const finalGuard = this.autoInstallFinalGuard;
        if (!finalGuard) return 'Planaday could not verify saved timing activity';
        const checked = await finalGuard(manifest);
        releaseFence = checked.release;
        if (paused() || !this.autoInstallWaits(automaticVersion) || checked.hold) {
          releaseFence?.();
          return checked.hold ?? 'Planaday is no longer ready for an automatic restart';
        }
        this.autoInstallPreparing = false;
        this.set({ autoInstallAt: null });
        return null;
      } : undefined;
      // Real Windows adapters call this again through main-process IPC after verifying the staged executable.
      let outcome: InstallOutcome;
      if (automaticVersion && (this.autoInstallCancelled || !this.autoInstallWaits(automaticVersion))) {
        outcome = { status: 'deferred', message: this.autoInstallCancelled ? 'automatic installation was cancelled' : this.snapshot.notice ?? 'work is active' };
      } else {
        if (!automaticVersion) this.set({ phase: this.snapshot.platform === 'windows' ? 'restarting' : 'installing', error: null, notice: null });
        outcome = await this.adapter.install(staged, checkCommit);
      }
      awaitingCommit = false;
      restarting = automaticVersion !== undefined && outcome.status === 'restarting';
      if (!restarting) releaseFence?.();
      if (outcome.status === 'deferred') {
        this.state.pendingInstall = null;
        this.state.autoInstallAttempt = null;
        await this.persist();
        this.set({ phase: 'downloaded', autoInstallAt: null });
        if (!this.autoInstallCancelled && !outcome.message.startsWith('Automatic installation of ')) this.noticeAutoInstallHold(staged.version, outcome.message);
        return false;
      }
      if (automaticVersion && outcome.status === 'restarting') {
        this.history({
          event: 'auto-install', outcome: 'info', availableVersion: automaticVersion, releaseTag: decision.tag, sourceCommit: null, decision: 'available', errorKind: null,
          message: 'Automatic installation started (Install automatically on Windows is on).',
        });
        this.set({ phase: 'restarting', error: null });
      }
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
      awaitingCommit = false;
      if (!restarting) releaseFence?.();
      const { kind, message } = classifyUpdateError(error);
      this.state.pendingInstall = null;
      await this.persist();
      this.history({ event: 'install', outcome: 'failed', availableVersion: staged.version, releaseTag: staged.tag, sourceCommit: null, decision: 'available', errorKind: kind, message });
      this.set({ phase: 'failed', error: { kind, message } });
      return false;
    } finally {
      awaitingCommit = false;
      if (!restarting) releaseFence?.();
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
    this.clearAutoInstallCountdown(null);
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
    this.clearAutoInstallCountdown(null);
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

  // -- Personally Verified (the owner's own record; never created without a person's action) --------------------------
  private async loadPersonal() {
    const personal = (await this.store.listPersonal?.().catch(() => [])) ?? [];
    this.set({ personal });
  }

  /** Versions that ran on this device: the installed one and those the update history recorded. */
  async versionsRunHere(): Promise<string[]> {
    const versions = new Set<string>([this.snapshot.installed.version]);
    if (this.state.lastInstalled) versions.add(this.state.lastInstalled.version);
    for (const entry of await this.store.listHistory().catch(() => [])) {
      versions.add(entry.installedVersion);
      if (entry.event === 'installed' && entry.outcome === 'ok' && entry.availableVersion) versions.add(entry.availableVersion);
    }
    const list = [...versions].filter((v) => /^\d+\.\d+\.\d+$/.test(v));
    this.ranHereCache = list;
    return list;
  }

  /** The list versionsRunHere() last produced (filled when the manager starts), so the page can show it at once. */
  cachedVersionsRunHere(): string[] | null {
    return this.ranHereCache;
  }

  /** What a record for `version` would state about this device: only what Planaday knows, never more. */
  personalIdentity(version: string): PersonalIdentity {
    const installed = this.snapshot.installed;
    const manifest = this.snapshot.manifest;
    const sameAsChannel = manifest?.release.version === version;
    const current = version === installed.version;
    let artifactSha256: string | null = null;
    if (current && this.state.lastInstalled?.version === version && this.state.lastInstalled.sha256) {
      artifactSha256 = this.state.lastInstalled.sha256;
    } else if (current && sameAsChannel && installed.platform === 'android' && manifest?.android
      && installed.versionCode !== null && manifest.android.versionCode === installed.versionCode) {
      // Published Android builds have unique version codes, so this build is the package the signed release names.
      artifactSha256 = manifest.android.sha256.toLowerCase();
    }
    const revision = typeof PLANADAY_RELEASE.revision === 'string' && /^[0-9a-f]{7,40}$/.test(PLANADAY_RELEASE.revision) ? PLANADAY_RELEASE.revision : null;
    const device = [PLATFORM_NAMES[installed.platform][0].toUpperCase() + PLATFORM_NAMES[installed.platform].slice(1)];
    if (installed.platform === 'android' && installed.sdkInt) device.push(`API ${installed.sdkInt}`);
    if (installed.arch) device.push(installed.arch);
    return {
      version,
      platform: installed.platform,
      versionCode: current ? installed.versionCode : null,
      artifactSha256,
      sourceCommit: current && revision ? revision : sameAsChannel && manifest ? manifest.release.sourceCommit : null,
      releaseTag: sameAsChannel && manifest ? manifest.release.tag : null,
      deviceLabel: device.join(' · '),
    };
  }

  /**
   * Records that the owner tested `version` on this device. `userEvent` must be the click (or key press) that confirmed
   * it; anything a script produced is refused. Works offline and never affects updates.
   */
  async markPersonallyVerified(input: { version: string; notes?: string }, userEvent: unknown): Promise<PersonalActionResult> {
    if (!this.isTrustedAction(userEvent)) {
      return { ok: false, message: 'Only you can mark a release as Personally Verified, by pressing the button yourself.' };
    }
    if (!this.store.savePersonal) return { ok: false, message: 'Personally Verified records are not available here.' };
    const platformName = PLATFORM_NAMES[this.snapshot.installed.platform];
    if (!(await this.versionsRunHere()).includes(input.version)) {
      return { ok: false, message: `${input.version} has not run on this ${platformName} device, so it cannot be personally verified here.` };
    }
    const identity = this.personalIdentity(input.version);
    try {
      await this.store.savePersonal(createPersonalRecord(identity, input.notes, this.now()));
    } catch {
      return { ok: false, message: 'The record could not be saved on this device. Nothing was changed.' };
    }
    this.history({
      event: 'personal-verified', outcome: 'ok', availableVersion: input.version, releaseTag: identity.releaseTag, sourceCommit: identity.sourceCommit,
      decision: null, errorKind: null, message: `Marked ${input.version} as Personally Verified on this ${platformName} device.`,
    });
    await this.loadPersonal();
    return { ok: true, message: `${input.version} is Personally Verified on this ${platformName} device.` };
  }

  /** Revokes a record and keeps it, with the revocation, in this device's history. */
  async revokePersonalVerification(id: string, note: string, userEvent: unknown): Promise<PersonalActionResult> {
    if (!this.isTrustedAction(userEvent)) {
      return { ok: false, message: 'Only you can revoke a Personally Verified record, by pressing the button yourself.' };
    }
    const record = this.snapshot.personal.find((r) => r.id === id);
    if (!record || !this.store.savePersonal) return { ok: false, message: 'That record was not found on this device.' };
    if (record.revokedAt) return { ok: true, message: 'That record was already revoked.' };
    try {
      await this.store.savePersonal(revokePersonalRecord(record, note, this.now()));
    } catch {
      return { ok: false, message: 'The change could not be saved on this device. Nothing was changed.' };
    }
    this.history({
      event: 'personal-revoked', outcome: 'info', availableVersion: record.version, releaseTag: record.releaseTag, sourceCommit: record.sourceCommit,
      decision: null, errorKind: null, message: `Revoked Personally Verified for ${record.version} on this ${PLATFORM_NAMES[record.platform]} device.`,
    });
    await this.loadPersonal();
    return { ok: true, message: `Personally Verified for ${record.version} was revoked. The record stays in the history.` };
  }
}
