/**
 * Planaday software updates (Prompt 1.10C).
 *
 * One discovery path for every platform: the signed verified-channel document (see updateSecurity.ts) is fetched,
 * verified against the built-in trust anchors and the anti-rollback floors stored on this device, and turned into a
 * per-platform decision. Android and Windows then hand the same verified document to their native installer, which
 * re-checks the artifact itself (Android: SHA-256, package, version code and signer; Windows: the Electron main process
 * re-verifies the signed document and the SHA-256). Browsers served by the Docker server only show server guidance.
 *
 * State lives in its own IndexedDB database (`planaday-software-updates`), never in synced settings or backups, so an
 * update check can never touch planner data. Nothing here sends Planaday credentials anywhere: requests use
 * `credentials: 'omit'`, no custom headers and no referrer.
 *
 * Since owner policy amendment GOV-2026-12-07 (2.4.1A1-M1) the channel is shown as AI Verified, and the same database
 * keeps the owner's optional Personally Verified records (personalVerification.ts), which never leave this device.
 */
import Dexie, { type Table } from 'dexie';
import { redactSensitiveConnectionText } from './connectionManager';
import {
  compareReleaseVersions, UpdateVerificationError, verifyChannelDocument,
  type ReleaseManifest, type UpdateChannelId,
} from './updateSecurity';
import { UPDATE_TRUST, type UpdateTrustConfig } from './updateTrust';
import { normalizePersonalRecord, sortPersonalRecords, type PersonalVerificationRecord } from './personalVerification';
import { wifiOnlyHold, type NetworkStatus } from './networkInfo';

export type UpdatePlatform = 'android' | 'windows' | 'web';

export type UpdatePhase =
  | 'idle'
  | 'checking'
  | 'up_to_date'
  | 'available'
  | 'incompatible'
  | 'downloading'
  | 'verifying'
  | 'downloaded'
  | 'permission_required'
  | 'installing'
  | 'restarting'
  | 'installed'
  | 'cancelled'
  | 'failed';

export type UpdateErrorKind =
  | 'network'
  | 'offline'
  | 'timeout'
  | 'rate_limited'
  | 'invalid_metadata'
  | 'unsupported_schema'
  | 'signature'
  | 'expired'
  | 'rollback'
  | 'unauthorized_channel'
  | 'checksum'
  | 'size_mismatch'
  | 'wrong_platform'
  | 'wrong_architecture'
  | 'incompatible_sdk'
  | 'unsupported_package'
  | 'certificate_mismatch'
  | 'version_mismatch'
  | 'insufficient_storage'
  | 'permission_denied'
  | 'cancelled'
  | 'install_failed'
  | 'downgrade'
  | 'server_warning'
  | 'read_only_location'
  | 'busy'
  | 'unsupported'
  | 'unknown';

export const UPDATE_ERROR_LABELS: Readonly<Record<UpdateErrorKind, string>> = Object.freeze({
  network: 'Network error',
  offline: 'Offline',
  timeout: 'Timed out',
  rate_limited: 'GitHub rate limit',
  invalid_metadata: 'Invalid release information',
  unsupported_schema: 'Newer release format',
  signature: 'Signature check failed',
  expired: 'Release information expired',
  rollback: 'Older release information refused',
  unauthorized_channel: 'Unauthorised release channel',
  checksum: 'Checksum mismatch',
  size_mismatch: 'Size mismatch',
  wrong_platform: 'Wrong platform',
  wrong_architecture: 'Wrong architecture',
  incompatible_sdk: 'Android version too old',
  unsupported_package: 'Wrong Android package',
  certificate_mismatch: 'Signing certificate mismatch',
  version_mismatch: 'Version mismatch',
  insufficient_storage: 'Not enough storage',
  permission_denied: 'Permission denied',
  cancelled: 'Cancelled',
  install_failed: 'Installation failed',
  downgrade: 'Older version refused',
  server_warning: 'Server compatibility warning',
  read_only_location: 'Folder is read-only',
  busy: 'Another update is running',
  unsupported: 'Not supported here',
  unknown: 'Unexpected error',
});

export class SoftwareUpdateError extends Error {
  readonly kind: UpdateErrorKind;
  readonly retryAfterMs: number | null;
  constructor(kind: UpdateErrorKind, message: string, retryAfterMs: number | null = null) {
    super(message);
    this.name = 'SoftwareUpdateError';
    this.kind = kind;
    this.retryAfterMs = retryAfterMs;
  }
}

const VERIFICATION_KIND: Record<string, UpdateErrorKind> = {
  invalid_metadata: 'invalid_metadata',
  unsupported_schema: 'unsupported_schema',
  signature_invalid: 'signature',
  unknown_key: 'signature',
  key_revoked: 'signature',
  key_expired: 'signature',
  unauthorized_channel: 'unauthorized_channel',
  wrong_channel: 'unauthorized_channel',
  expired: 'expired',
  not_yet_valid: 'expired',
  keyset_rollback: 'rollback',
  rollback: 'rollback',
  replay_conflict: 'rollback',
  invalid_artifact: 'invalid_metadata',
};

const KNOWN_KINDS = new Set(Object.keys(UPDATE_ERROR_LABELS));

/** Bounded, credential-free text for the UI and history. */
export function redactUpdateText(input: unknown, maxLen = 220): string {
  const text = typeof input === 'string' ? input : input instanceof Error ? input.message : '';
  // Drop query strings and fragments from any URL so signed CDN parameters never reach history.
  const withoutQueries = text.replace(/(https?:\/\/[^\s?#"']+)[?#][^\s"']*/gi, '$1');
  // Local paths say nothing useful and may contain a Windows account name.
  const withoutPaths = withoutQueries
    .replace(/[A-Za-z]:\\[^\s"']+/g, '[path]')
    .replace(/(?:^|\s)\/(?:data|storage|home|Users|sdcard)\/[^\s"']+/g, ' [path]');
  return redactSensitiveConnectionText(withoutPaths.replace(/[\r\n\t]+/g, ' ').trim(), maxLen);
}

export function classifyUpdateError(error: unknown): { kind: UpdateErrorKind; message: string } {
  if (error instanceof SoftwareUpdateError) return { kind: error.kind, message: redactUpdateText(error.message) };
  if (error instanceof UpdateVerificationError) {
    return { kind: VERIFICATION_KIND[error.code] ?? 'invalid_metadata', message: redactUpdateText(error.message) };
  }
  // Native plugins reject with { code, message }; the Windows bridge returns { kind, message }.
  const shaped = error as { code?: unknown; kind?: unknown; message?: unknown; name?: unknown } | null;
  const code = typeof shaped?.kind === 'string' ? shaped.kind : typeof shaped?.code === 'string' ? shaped.code : '';
  if (code && KNOWN_KINDS.has(code)) {
    return { kind: code as UpdateErrorKind, message: redactUpdateText(String(shaped?.message ?? UPDATE_ERROR_LABELS[code as UpdateErrorKind])) };
  }
  if (shaped?.name === 'AbortError') return { kind: 'cancelled', message: 'The request was cancelled.' };
  if (error instanceof TypeError) return { kind: 'network', message: 'GitHub could not be reached.' };
  return { kind: 'unknown', message: redactUpdateText(shaped?.message ?? String(error ?? '')) || 'Unexpected error.' };
}

// ---------------------------------------------------------------------------------------------------------------------
// Installed application, environment and platform adapters.

export interface InstalledApp {
  platform: UpdatePlatform;
  version: string;
  /** Android version code; null elsewhere. */
  versionCode: number | null;
  /** Windows: 'x64'. Android: primary ABI. Web: null. */
  arch: string | null;
  sdkInt: number | null;
  abis: string[];
  packageId: string | null;
  /** SHA-256 of the installed Android signing certificate(s), lowercase hex. */
  signerSha256: string[];
  distribution: 'direct' | 'play' | 'web';
  canSelfUpdate: boolean;
  selfUpdateBlockedReason: string | null;
  /** Android: whether "Install unknown apps" is allowed for Planaday. */
  canRequestPackageInstalls: boolean | null;
}

export interface PlatformEnvironment {
  freeBytes: number | null;
  /** 'other': a known connection that is neither Wi-Fi, Ethernet nor mobile data (for example tethering). Since 5.1.12. */
  network: 'wifi' | 'ethernet' | 'cellular' | 'other' | 'none' | 'unknown';
  /** Prompt 2.4.1A4 (D-A3-002): whether the platform reported the type, and why not. Absent from older adapters. */
  networkStatus?: NetworkStatus;
  networkReason?: string;
  metered: boolean | null;
  batteryPercent: number | null;
  charging: boolean | null;
}

export interface DownloadProgress { receivedBytes: number; totalBytes: number }

export interface StagedUpdate {
  version: string;
  versionCode: number | null;
  tag: string;
  sha256: string;
  size: number;
  verifiedAt: string;
}

export type InstallOutcome =
  | { status: 'confirmation_shown' }
  | { status: 'permission_required' }
  | { status: 'restarting' }
  | { status: 'deferred'; message: string }
  | { status: 'failed'; kind: UpdateErrorKind; message: string };

export interface InstallEvent { status: 'success' | 'failure' | 'aborted' | 'pending_user'; kind?: UpdateErrorKind; message?: string }

export interface UpdatePlatformAdapter {
  readonly platform: 'android' | 'windows';
  installedApp(): Promise<InstalledApp>;
  environment(): Promise<PlatformEnvironment>;
  /** Downloads and verifies the platform artifact named by the signed document. Resolves only once verified. */
  download(input: { document: string; channel: UpdateChannelId; manifest: ReleaseManifest }, onProgress: (p: DownloadProgress) => void): Promise<StagedUpdate>;
  cancelDownload(): Promise<void>;
  stagedUpdate(): Promise<StagedUpdate | null>;
  discardStaged(): Promise<void>;
  install(staged: StagedUpdate, checkCommit?: () => Promise<string | null>): Promise<InstallOutcome>;
  openInstallPermissionSettings?(): Promise<void>;
  openReleasePage(url: string): Promise<void>;
  onInstallEvent?(listener: (event: InstallEvent) => void): () => void;
  /** Result the platform recorded across a restart (Windows helper, Android receiver), consumed once. */
  takeLastInstallResult?(): Promise<{ status: 'success' | 'rolled_back' | 'failed' | 'aborted'; version: string | null; message: string | null } | null>;
}

// ---------------------------------------------------------------------------------------------------------------------
// Preferences and decisions.

export const CHECK_INTERVAL_HOURS = [6, 12, 24, 72, 168] as const;
export type CheckIntervalHours = typeof CHECK_INTERVAL_HOURS[number];

export interface UpdatePreferences {
  channel: UpdateChannelId;
  automaticChecks: boolean;
  checkOnOpen: boolean;
  checkIntervalHours: CheckIntervalHours;
  notifications: boolean;
  automaticDownloads: boolean;
  wifiOnly: boolean;
  allowMetered: boolean;
  minBatteryPercent: number;
  skippedVersion: string | null;
  remindAfter: string | null;
  /** Windows only: install a verified download the next time Planaday starts. Android always asks the user. */
  automaticInstall: boolean;
  /** Notify once when an automatic download is verified and ready to install. */
  notifyDownloadReady: boolean;
  /** Wait for the owner: no automatic download or installation; updates are offered and installed by hand. */
  preferPersonallyVerified: boolean;
  /** Advanced: list published releases that never reached the AI Verified channel in the release history. */
  showPrereleases: boolean;
  /** Show the verification report in the confirmation before installing. */
  showReportBeforeInstall: boolean;
}

export const DEFAULT_UPDATE_PREFERENCES: Readonly<UpdatePreferences> = Object.freeze({
  channel: 'verified',
  automaticChecks: true,
  checkOnOpen: true,
  checkIntervalHours: 24,
  notifications: true,
  automaticDownloads: false,
  wifiOnly: true,
  allowMetered: false,
  minBatteryPercent: 30,
  skippedVersion: null,
  remindAfter: null,
  automaticInstall: false,
  notifyDownloadReady: true,
  preferPersonallyVerified: false,
  showPrereleases: false,
  showReportBeforeInstall: false,
});

export function normalizePreferences(input: unknown): UpdatePreferences {
  const raw = (input && typeof input === 'object' ? input : {}) as Partial<UpdatePreferences>;
  const bool = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d);
  const d = DEFAULT_UPDATE_PREFERENCES;
  const interval = CHECK_INTERVAL_HOURS.includes(raw.checkIntervalHours as CheckIntervalHours)
    ? (raw.checkIntervalHours as CheckIntervalHours) : d.checkIntervalHours;
  const battery = Number.isFinite(raw.minBatteryPercent) ? Math.min(80, Math.max(0, Math.round(Number(raw.minBatteryPercent)))) : d.minBatteryPercent;
  return {
    // Only the verified channel is offered today; other channel ids are architecture only.
    channel: 'verified',
    automaticChecks: bool(raw.automaticChecks, d.automaticChecks),
    checkOnOpen: bool(raw.checkOnOpen, d.checkOnOpen),
    checkIntervalHours: interval,
    notifications: bool(raw.notifications, d.notifications),
    automaticDownloads: bool(raw.automaticDownloads, d.automaticDownloads),
    wifiOnly: bool(raw.wifiOnly, d.wifiOnly),
    allowMetered: bool(raw.allowMetered, d.allowMetered),
    minBatteryPercent: battery,
    skippedVersion: typeof raw.skippedVersion === 'string' && /^\d+\.\d+\.\d+$/.test(raw.skippedVersion) ? raw.skippedVersion : null,
    remindAfter: typeof raw.remindAfter === 'string' && Number.isFinite(Date.parse(raw.remindAfter)) ? raw.remindAfter : null,
    // Added in 5.1.9; preferences saved by earlier versions get these defaults and keep everything else.
    automaticInstall: bool(raw.automaticInstall, d.automaticInstall),
    notifyDownloadReady: bool(raw.notifyDownloadReady, d.notifyDownloadReady),
    preferPersonallyVerified: bool(raw.preferPersonallyVerified, d.preferPersonallyVerified),
    showPrereleases: bool(raw.showPrereleases, d.showPrereleases),
    showReportBeforeInstall: bool(raw.showReportBeforeInstall, d.showReportBeforeInstall),
  };
}

export type UpdateDecision =
  // sha256: the artifact the signed manifest names. A stored download counts only if it is exactly that file.
  | { kind: 'available'; version: string; versionCode: number | null; sizeBytes: number | null; tag: string; sha256: string }
  | { kind: 'up_to_date'; version: string; newerInstalled: boolean }
  | { kind: 'incompatible'; version: string; errorKind: UpdateErrorKind; message: string }
  | { kind: 'self_update_unavailable'; version: string; message: string }
  | { kind: 'server_update'; version: string };

function abiSupported(published: string[], device: string[]): boolean {
  if (!published.length || published.includes('universal')) return true;
  if (!device.length) return true;
  return published.some((abi) => device.includes(abi));
}

/** Pure decision for one platform from a verified manifest. Compares Android version codes, never display strings. */
export function decideUpdate(manifest: ReleaseManifest, installed: InstalledApp): UpdateDecision {
  const version = manifest.release.version;
  const tag = manifest.release.tag;
  const incompatible = (errorKind: UpdateErrorKind, message: string): UpdateDecision => ({ kind: 'incompatible', version, errorKind, message });
  if (installed.platform === 'web') {
    const cmp = compareReleaseVersions(version, installed.version);
    return cmp > 0 ? { kind: 'server_update', version } : { kind: 'up_to_date', version, newerInstalled: cmp < 0 };
  }
  if (installed.platform === 'android') {
    const apk = manifest.android;
    if (!apk) return incompatible('wrong_platform', 'This release does not include an Android package.');
    if (installed.packageId && apk.packageId !== installed.packageId) {
      return incompatible('unsupported_package', `The release is for ${apk.packageId}, not this app.`);
    }
    if (installed.versionCode === null) return incompatible('unsupported', 'The installed build number could not be read.');
    if (apk.versionCode <= installed.versionCode) {
      return { kind: 'up_to_date', version, newerInstalled: apk.versionCode < installed.versionCode };
    }
    if (installed.sdkInt !== null && apk.minSdk > installed.sdkInt) {
      return incompatible('incompatible_sdk', `This release needs Android API ${apk.minSdk}. This device has API ${installed.sdkInt}.`);
    }
    if (!abiSupported(apk.abis, installed.abis)) {
      return incompatible('wrong_architecture', `This release supports ${apk.abis.join(', ')}, not this device.`);
    }
    if (installed.signerSha256.length && !installed.signerSha256.includes(apk.certificateSha256.toLowerCase())) {
      return incompatible('certificate_mismatch', 'The release is signed with a different certificate than this app.');
    }
    if (installed.distribution === 'play') {
      return { kind: 'self_update_unavailable', version, message: 'This edition is updated through Google Play.' };
    }
    if (!installed.canSelfUpdate) {
      return { kind: 'self_update_unavailable', version, message: installed.selfUpdateBlockedReason ?? 'In-app installation is not available.' };
    }
    return { kind: 'available', version, versionCode: apk.versionCode, sizeBytes: apk.size, tag, sha256: apk.sha256.toLowerCase() };
  }
  const exe = manifest.windows;
  if (!exe) return incompatible('wrong_platform', 'This release does not include a Windows package.');
  const cmp = compareReleaseVersions(version, installed.version);
  if (cmp <= 0) return { kind: 'up_to_date', version, newerInstalled: cmp < 0 };
  if (installed.arch && exe.arch !== installed.arch) {
    return incompatible('wrong_architecture', `This release is for Windows ${exe.arch}; this app is ${installed.arch}.`);
  }
  if (!installed.canSelfUpdate) {
    return { kind: 'self_update_unavailable', version, message: installed.selfUpdateBlockedReason ?? 'In-app replacement is not available.' };
  }
  return { kind: 'available', version, versionCode: null, sizeBytes: exe.size, tag, sha256: exe.sha256.toLowerCase() };
}

export interface ServerAdvice { level: 'info' | 'warning'; message: string; serverFirst: boolean }

/** Guidance about the connected Docker server. Mismatches are only warnings unless the release names a minimum. */
export function adviseServer(manifest: ReleaseManifest | null, serverVersion: string | null, platform: UpdatePlatform): ServerAdvice | null {
  if (!manifest || !serverVersion || !/^\d+\.\d+\.\d+$/.test(serverVersion)) return null;
  const latest = manifest.docker?.versionTag ?? manifest.release.version;
  const min = manifest.compatibility.minServerVersion;
  if (min && compareReleaseVersions(serverVersion, min) < 0) {
    return {
      level: 'warning',
      serverFirst: true,
      message: `Your Planaday server is running ${serverVersion}. ${manifest.release.version} needs server ${min} or newer to sync. Update the server first; this device keeps working offline meanwhile.`,
    };
  }
  if (compareReleaseVersions(latest, serverVersion) > 0) {
    const order = manifest.compatibility.updateServerFirst && platform !== 'web' ? ' Update the server before this app.' : '';
    return {
      level: 'info',
      serverFirst: manifest.compatibility.updateServerFirst,
      message: `Your Planaday server is running ${serverVersion}. A newer verified release (${latest}) is available.${order}`,
    };
  }
  return null;
}

/** Free storage needed before downloading: the artifact twice (download plus install or staging) and a reserve. */
export function requiredFreeBytes(artifactBytes: number): number {
  return artifactBytes * 2 + 200 * 1024 * 1024;
}

export function storageShortfall(env: PlatformEnvironment | null, artifactBytes: number | null): number {
  if (!env || env.freeBytes === null || !artifactBytes) return 0;
  return Math.max(0, requiredFreeBytes(artifactBytes) - env.freeBytes);
}

/** Why an automatic download should wait, or null when it may start. Manual downloads only enforce storage. */
export function automaticDownloadBlocker(prefs: UpdatePreferences, env: PlatformEnvironment | null, artifactBytes: number | null): string | null {
  if (!prefs.automaticDownloads) return 'Automatic downloads are off.';
  if (prefs.preferPersonallyVerified) return 'You chose to install updates yourself after your own testing.';
  if (!env) return 'Waiting for device status.';
  if (env.network === 'none') return 'Offline.';
  if (prefs.wifiOnly) {
    // Prompt 2.4.1A4 (D-A3-002): an unknown connection is never taken for Wi-Fi; the reason says what the platform
    // reported and what the person can do now, and the restriction stays on.
    const hold = wifiOnlyHold({ kind: env.network, status: env.networkStatus ?? (env.network === 'unknown' ? 'unknown' : 'known'), reason: env.networkReason });
    if (hold) return env.network === 'unknown' ? `${hold} Download it now, or allow automatic downloads on other connections.` : hold;
  }
  if (!prefs.allowMetered && env.metered === true) return 'Waiting for an unmetered connection.';
  if (env.batteryPercent !== null && env.charging !== true && env.batteryPercent < prefs.minBatteryPercent) {
    return `Waiting for the battery to reach ${prefs.minBatteryPercent}% or for charging.`;
  }
  if (storageShortfall(env, artifactBytes) > 0) return 'Not enough free storage.';
  return null;
}

// ---------------------------------------------------------------------------------------------------------------------
// Pre-install protection.

export interface PreInstallContext {
  platform: UpdatePlatform;
  now: number;
  lastBackupAt: string | null;
  pendingSyncCount: number;
  unsavedEdits: boolean;
  runningTimers: number;
  stopwatchRunning: boolean;
  timingStateUnknown?: boolean;
  nextAlarmAtMs: number | null;
  alarmRinging: boolean;
  musicPlaying: boolean;
  manifest: ReleaseManifest;
  /** A synchronization pass (records, attachments or the music library) is running right now. */
  syncInProgress?: boolean;
  /** Music downloads for offline listening that are queued or running. They are not resumed after a restart. */
  offlineDownloadsActive?: number;
  /** A backup restore, or its undo, is being applied. */
  restoreInProgress?: boolean;
}

export interface PreInstallWarning { id: string; level: 'info' | 'warning' | 'block'; message: string }

export const RECENT_BACKUP_MS = 7 * 24 * 60 * 60 * 1000;
export const IMMINENT_ALARM_MS = 15 * 60 * 1000;

export function preInstallWarnings(ctx: PreInstallContext): PreInstallWarning[] {
  const out: PreInstallWarning[] = [];
  const restartWord = ctx.platform === 'android' ? 'Android replaces Planaday and closes it' : 'Planaday closes and restarts';
  if (ctx.restoreInProgress) out.push({ id: 'restore', level: 'block', message: 'A backup restore is being applied. Wait until it finishes before updating.' });
  if (ctx.alarmRinging) out.push({ id: 'alarm-ringing', level: 'block', message: 'An alarm is ringing. Dismiss or snooze it before updating.' });
  if (ctx.nextAlarmAtMs !== null && ctx.nextAlarmAtMs - ctx.now <= IMMINENT_ALARM_MS && ctx.nextAlarmAtMs >= ctx.now) {
    const at = new Date(ctx.nextAlarmAtMs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    out.push({
      id: 'alarm-imminent', level: 'warning',
      message: ctx.platform === 'android'
        ? `An alarm is due at ${at}. Android keeps it scheduled, but consider updating after it rings.`
        : `An alarm is due at ${at}. ${restartWord}; consider updating after it rings.`,
    });
  }
  const lastBackup = Date.parse(ctx.lastBackupAt ?? '');
  if (ctx.manifest.backup.recommended && (!Number.isFinite(lastBackup) || ctx.now - lastBackup > RECENT_BACKUP_MS)) {
    out.push({ id: 'backup', level: 'warning', message: Number.isFinite(lastBackup)
      ? `Your last Full ZIP backup is more than 7 days old. Create one before updating.`
      : 'No Full ZIP backup is recorded on this device. Create one before updating.' });
  }
  if (ctx.unsavedEdits) out.push({ id: 'unsaved', level: 'warning', message: 'A note or text field still has unsaved changes. Planaday saves them first, but check your work before updating.' });
  if (ctx.pendingSyncCount > 0) {
    out.push({ id: 'pending-sync', level: 'warning', message: `${ctx.pendingSyncCount} change${ctx.pendingSyncCount === 1 ? '' : 's'} have not synced yet. They stay on this device and sync after the update.` });
  }
  if (ctx.manifest.migration.schemaChanges) {
    out.push({ id: 'migration', level: 'warning', message: ['This release upgrades the local database.', ...ctx.manifest.migration.notes].join(' ') });
  }
  if (ctx.runningTimers > 0 || ctx.stopwatchRunning) {
    out.push({ id: 'timers', level: 'info', message: 'Running timers and stopwatches are saved by their start time and continue after the update.' });
  }
  if (ctx.timingStateUnknown) out.push({ id: 'timing-unknown', level: 'warning', message: 'Planaday could not verify that timing activity is saved.' });
  if (ctx.musicPlaying) out.push({ id: 'music', level: 'warning', message: `Music playback stops while ${restartWord}. Your queue and downloads are kept.` });
  const downloads = ctx.offlineDownloadsActive ?? 0;
  if (downloads > 0) {
    out.push({ id: 'downloads', level: 'warning', message: `${downloads} music download${downloads === 1 ? ' is' : 's are'} still running. Finished downloads are kept; unfinished ones stop and must be started again.` });
  }
  if (ctx.syncInProgress) {
    out.push({ id: 'sync-active', level: 'info', message: 'Planaday is synchronizing right now. Changes the server has not confirmed stay on this device and sync after the update.' });
  }
  return out;
}

/**
 * Automatic installation (Windows, opt-in) starts only when a manual installation would show nothing that needs the
 * person, apart from the backup and sync reminders: never while an alarm rings or is due within 15 minutes, while text
 * is unsaved, while a timer, stopwatch or music runs, while a synchronization pass, a music download or a backup
 * restore is under way, or for a release that upgrades stored data. Returns why it waits.
 */
const AUTO_INSTALL_REASONS: Record<string, string> = {
  'alarm-ringing': 'an alarm is ringing',
  'alarm-imminent': 'an alarm is due within 15 minutes',
  unsaved: 'a text field has unsaved changes',
  migration: 'this release upgrades stored data, so you install it yourself',
  timers: 'a timer or stopwatch is running',
  'timing-unknown': 'Planaday could not verify that timing activity is saved',
  music: 'music is playing',
  downloads: 'music is downloading for offline listening',
  'sync-active': 'Planaday is synchronizing',
  restore: 'a backup restore is being applied',
};
const AUTO_INSTALL_ALLOWED = new Set(['backup', 'pending-sync']);

export function automaticInstallBlocker(ctx: PreInstallContext): string | null {
  const item = preInstallWarnings(ctx).find((w) => !AUTO_INSTALL_ALLOWED.has(w.id));
  return item ? (AUTO_INSTALL_REASONS[item.id] ?? item.message) : null;
}

// ---------------------------------------------------------------------------------------------------------------------
// Channel document retrieval. Small, cacheable, bounded, credential-free.

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
export const CHECK_TIMEOUT_MS = 15_000;
export const MAX_CHANNEL_DOCUMENT_BYTES = 256 * 1024;
export const MIN_AUTOMATIC_CHECK_SPACING_MS = 30 * MINUTE;
export const MANUAL_CHECK_SPACING_MS = 10 * 1000;
export const DEFAULT_RATE_LIMIT_WAIT_MS = HOUR;
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '10.0.2.2']);

/** HTTPS only. Plain HTTP is accepted for loopback test channels in builds that carry test trust. */
export function isAllowedChannelUrl(url: string, trust: Pick<UpdateTrustConfig, 'testTrust'>): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.username || parsed.password || parsed.hash) return false;
    if (parsed.protocol === 'https:') return true;
    return trust.testTrust && parsed.protocol === 'http:' && LOOPBACK_HOSTS.has(parsed.hostname);
  } catch {
    return false;
  }
}

function parseRetryAfter(response: Response, now: number): number {
  const retryAfter = response.headers.get('retry-after');
  if (retryAfter) {
    const seconds = Number(retryAfter);
    if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds * 1000, 24 * HOUR);
    const at = Date.parse(retryAfter);
    if (Number.isFinite(at)) return Math.min(Math.max(0, at - now), 24 * HOUR);
  }
  const reset = Number(response.headers.get('x-ratelimit-reset'));
  if (Number.isFinite(reset) && reset > 0) return Math.min(Math.max(0, reset * 1000 - now), 24 * HOUR);
  return DEFAULT_RATE_LIMIT_WAIT_MS;
}

async function readBoundedText(response: Response, maxBytes: number): Promise<string> {
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new SoftwareUpdateError('invalid_metadata', 'The release information is unexpectedly large.');
  }
  const body = response.body as ReadableStream<Uint8Array> | null;
  if (!body || typeof body.getReader !== 'function') {
    const text = await response.text();
    if (text.length > maxBytes) throw new SoftwareUpdateError('invalid_metadata', 'The release information is unexpectedly large.');
    return text;
  }
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new SoftwareUpdateError('invalid_metadata', 'The release information is unexpectedly large.');
    }
    chunks.push(value);
  }
  const joined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { joined.set(chunk, offset); offset += chunk.byteLength; }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(joined);
  } catch {
    throw new SoftwareUpdateError('invalid_metadata', 'The release information is not valid text.');
  }
}

export interface FetchChannelOptions {
  trust: Pick<UpdateTrustConfig, 'testTrust'>;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  signal?: AbortSignal;
  now?: number;
}

/**
 * GET the channel document. The browser HTTP cache revalidates with the ETag (`cache: 'no-cache'`), so an unchanged
 * document costs a 304. Redirects are refused: the channel URL is fixed and never needs one.
 */
export async function fetchChannelDocument(url: string, options: FetchChannelOptions): Promise<string> {
  if (!isAllowedChannelUrl(url, options.trust)) {
    throw new SoftwareUpdateError('invalid_metadata', 'The update channel address is not allowed.');
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new SoftwareUpdateError('offline', 'This device is offline. Planaday keeps working; updates are checked later.');
  }
  const fetchImpl = options.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timeoutMs = options.timeoutMs ?? CHECK_TIMEOUT_MS;
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
  const onAbort = () => controller.abort();
  options.signal?.addEventListener('abort', onAbort);
  try {
    let response: Response;
    try {
      response = await fetchImpl(url, {
        method: 'GET',
        credentials: 'omit',
        cache: 'no-cache',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
        mode: 'cors',
        signal: controller.signal,
      });
    } catch {
      if (timedOut) throw new SoftwareUpdateError('timeout', `GitHub did not answer within ${Math.round(timeoutMs / 1000)} seconds.`);
      if (options.signal?.aborted) throw new SoftwareUpdateError('cancelled', 'The check was cancelled.');
      throw new SoftwareUpdateError('network', 'GitHub could not be reached. Check the connection, DNS or secure-connection settings.');
    }
    if (response.status === 429 || response.status === 403) {
      const waitMs = parseRetryAfter(response, options.now ?? Date.now());
      throw new SoftwareUpdateError('rate_limited', 'GitHub asked Planaday to wait before checking again.', waitMs);
    }
    if (response.status === 404) throw new SoftwareUpdateError('invalid_metadata', 'The verified channel is not published yet.');
    if (!response.ok) throw new SoftwareUpdateError('network', `GitHub answered with status ${response.status}.`);
    try {
      return await readBoundedText(response, MAX_CHANNEL_DOCUMENT_BYTES);
    } catch (error) {
      if (error instanceof SoftwareUpdateError) throw error;
      if (timedOut) throw new SoftwareUpdateError('timeout', 'The release information download timed out.');
      throw new SoftwareUpdateError('network', 'The release information download was interrupted.');
    }
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', onAbort);
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Scheduling.

export interface CheckBookkeeping {
  lastAttemptAt: string | null;
  lastSuccessAt: string | null;
  consecutiveFailures: number;
  retryNotBefore: string | null;
}

const ms = (iso: string | null | undefined) => {
  const value = Date.parse(iso ?? '');
  return Number.isFinite(value) ? value : 0;
};

/** When the next automatic check is due, or null when automatic checks are off. Failures back off from 15 minutes. */
export function computeNextCheckAt(prefs: UpdatePreferences, book: CheckBookkeeping, now: number): number | null {
  if (!prefs.automaticChecks) return null;
  const last = ms(book.lastAttemptAt);
  const interval = prefs.checkIntervalHours * HOUR;
  let due = last ? last + interval : now;
  if (last && book.consecutiveFailures > 0) {
    due = last + Math.min(interval, 15 * MINUTE * 2 ** Math.min(book.consecutiveFailures - 1, 8));
  }
  const spacing = last ? last + MIN_AUTOMATIC_CHECK_SPACING_MS : 0;
  return Math.max(due, spacing, ms(book.retryNotBefore));
}

export function shouldCheckOnOpen(prefs: UpdatePreferences, book: CheckBookkeeping, now: number): boolean {
  if (!prefs.automaticChecks || !prefs.checkOnOpen) return false;
  const last = ms(book.lastAttemptAt);
  if (ms(book.retryNotBefore) > now) return false;
  if (last && now - last < MIN_AUTOMATIC_CHECK_SPACING_MS) return false;
  if (last && book.consecutiveFailures > 0) return (computeNextCheckAt(prefs, book, now) ?? Infinity) <= now;
  return true;
}

// ---------------------------------------------------------------------------------------------------------------------
// Device-local persistence: preferences, anti-rollback floors, last verified document and bounded history.

export interface PendingInstall { version: string; versionCode: number | null; tag: string; startedAt: string; sha256?: string | null }

export interface PersistedUpdateState extends CheckBookkeeping {
  lastErrorKind: UpdateErrorKind | null;
  lastErrorMessage: string | null;
  /** Highest manifest sequence and key-set version accepted on this device (replay and rollback floors). */
  lastSequence: number;
  lastPayloadSha256: string | null;
  keysetVersionFloor: number;
  /** The last verified channel document, re-verified (including expiry) every time it is used. */
  lastDocument: string | null;
  notifiedVersion: string | null;
  pendingInstall: PendingInstall | null;
  /** sha256: the verified file this device installed, when Planaday installed it (5.1.9 and later). */
  lastInstalled: { version: string; versionCode: number | null; at: string; sha256?: string | null } | null;
  lastDecisionKey: string | null;
  /** Loop guard for automatic installation: one automatic attempt per version. */
  autoInstallAttempt: { version: string; at: string } | null;
  readyNotifiedVersion: string | null;
}

export const EMPTY_UPDATE_STATE: Readonly<PersistedUpdateState> = Object.freeze({
  lastAttemptAt: null,
  lastSuccessAt: null,
  consecutiveFailures: 0,
  retryNotBefore: null,
  lastErrorKind: null,
  lastErrorMessage: null,
  lastSequence: 0,
  lastPayloadSha256: null,
  keysetVersionFloor: 0,
  lastDocument: null,
  notifiedVersion: null,
  pendingInstall: null,
  lastInstalled: null,
  lastDecisionKey: null,
  autoInstallAttempt: null,
  readyNotifiedVersion: null,
});

export interface UpdateHistoryEntry {
  id?: number;
  at: string;
  event: 'check' | 'download' | 'verify' | 'install' | 'installed' | 'skip' | 'remind' | 'cancel' | 'rollback'
    | 'personal-verified' | 'personal-revoked' | 'auto-install';
  outcome: 'ok' | 'failed' | 'info';
  platform: UpdatePlatform;
  channel: UpdateChannelId;
  installedVersion: string;
  installedBuild: number | null;
  availableVersion: string | null;
  releaseTag: string | null;
  sourceCommit: string | null;
  decision: UpdateDecision['kind'] | null;
  errorKind: UpdateErrorKind | null;
  message: string;
}

export const MAX_UPDATE_HISTORY = 100;

export interface UpdateStore {
  loadPreferences(): Promise<UpdatePreferences>;
  savePreferences(prefs: UpdatePreferences): Promise<void>;
  loadState(): Promise<PersistedUpdateState>;
  saveState(state: PersistedUpdateState): Promise<void>;
  appendHistory(entry: UpdateHistoryEntry): Promise<void>;
  listHistory(limit?: number): Promise<UpdateHistoryEntry[]>;
  clearHistory(): Promise<void>;
  /** Personally Verified records of this device (5.1.9 and later). Clearing the history never removes them. */
  listPersonal?(): Promise<PersonalVerificationRecord[]>;
  savePersonal?(record: PersonalVerificationRecord): Promise<void>;
}

function sanitizeEntry(entry: UpdateHistoryEntry): UpdateHistoryEntry {
  const { id: _id, ...rest } = entry;
  return {
    ...rest,
    message: redactUpdateText(entry.message),
    sourceCommit: entry.sourceCommit && /^[0-9a-f]{7,40}$/.test(entry.sourceCommit) ? entry.sourceCommit.slice(0, 12) : null,
  };
}

export function createMemoryUpdateStore(): UpdateStore {
  let prefs: UpdatePreferences = { ...DEFAULT_UPDATE_PREFERENCES };
  let state: PersistedUpdateState = { ...EMPTY_UPDATE_STATE };
  let history: UpdateHistoryEntry[] = [];
  let personal: PersonalVerificationRecord[] = [];
  let nextId = 1;
  return {
    loadPreferences: async () => ({ ...prefs }),
    savePreferences: async (p) => { prefs = { ...p }; },
    loadState: async () => ({ ...state }),
    saveState: async (s) => { state = { ...s }; },
    appendHistory: async (e) => {
      history.push({ ...sanitizeEntry(e), id: nextId++ });
      if (history.length > MAX_UPDATE_HISTORY) history = history.slice(-MAX_UPDATE_HISTORY);
    },
    listHistory: async (limit = MAX_UPDATE_HISTORY) => history.slice(-limit).reverse(),
    clearHistory: async () => { history = []; },
    listPersonal: async () => sortPersonalRecords(personal),
    savePersonal: async (record) => {
      const clean = normalizePersonalRecord(record);
      if (!clean) throw new Error('Invalid verification record.');
      personal = sortPersonalRecords([...personal.filter((r) => r.id !== clean.id), clean]);
    },
  };
}

class SoftwareUpdateDb extends Dexie {
  kv!: Table<{ id: string; value: unknown }, string>;
  history!: Table<UpdateHistoryEntry, number>;
  personal!: Table<PersonalVerificationRecord, string>;
  constructor(name: string) {
    super(name);
    this.version(1).stores({ kv: 'id', history: '++id, at' });
    // 5.1.9: Personally Verified records. Adding a table keeps every preference, state and history entry of version 1.
    this.version(2).stores({ kv: 'id', history: '++id, at', personal: 'id, version, platform, verifiedAt' });
  }
}

/** IndexedDB store. Every failure degrades to defaults so a broken database never blocks Planaday start-up. */
export function createIndexedDbUpdateStore(name = 'planaday-software-updates'): UpdateStore {
  let database: SoftwareUpdateDb | null = null;
  const dbOrNull = () => {
    if (typeof indexedDB === 'undefined') return null;
    try {
      database ??= new SoftwareUpdateDb(name);
      return database;
    } catch {
      return null;
    }
  };
  const get = async (id: string) => {
    try { return (await dbOrNull()?.kv.get(id))?.value; } catch { return undefined; }
  };
  const put = async (id: string, value: unknown) => {
    try { await dbOrNull()?.kv.put({ id, value }); } catch { /* diagnostics must never break the app */ }
  };
  return {
    loadPreferences: async () => normalizePreferences(await get('preferences')),
    savePreferences: (p) => put('preferences', normalizePreferences(p)),
    loadState: async () => {
      const value = (await get('state')) as Partial<PersistedUpdateState> | undefined;
      return { ...EMPTY_UPDATE_STATE, ...(value && typeof value === 'object' ? value : {}) };
    },
    saveState: (s) => put('state', s),
    appendHistory: async (e) => {
      try {
        const table = dbOrNull()?.history;
        if (!table) return;
        await table.add(sanitizeEntry(e));
        const count = await table.count();
        if (count > MAX_UPDATE_HISTORY) {
          const excess = await table.orderBy('id').limit(count - MAX_UPDATE_HISTORY).primaryKeys();
          await table.bulkDelete(excess);
        }
      } catch { /* ignore */ }
    },
    listHistory: async (limit = MAX_UPDATE_HISTORY) => {
      try { return (await dbOrNull()?.history.orderBy('id').reverse().limit(limit).toArray()) ?? []; } catch { return []; }
    },
    clearHistory: async () => {
      try { await dbOrNull()?.history.clear(); } catch { /* ignore */ }
    },
    listPersonal: async () => {
      try {
        const rows = (await dbOrNull()?.personal.toArray()) ?? [];
        return sortPersonalRecords(rows.map(normalizePersonalRecord).filter((r): r is PersonalVerificationRecord => r !== null));
      } catch { return []; }
    },
    // Unlike diagnostics, a failure here is reported: the person must know if their record was not saved.
    savePersonal: async (record) => {
      const clean = normalizePersonalRecord(record);
      const db = dbOrNull();
      if (!clean || !db) throw new Error('The verification record could not be saved on this device.');
      await db.personal.put(clean);
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Notifications: once per version, never for skipped versions, never while "remind me later" is active.

export interface UpdateNotifier {
  notify(input: { version: string; channel: UpdateChannelId; summary: string[]; sizeBytes: number | null; platform: UpdatePlatform }): Promise<boolean>;
}

export function shouldNotify(prefs: UpdatePreferences, state: Pick<PersistedUpdateState, 'notifiedVersion'>, decision: UpdateDecision | null, now: number): boolean {
  if (!prefs.notifications || !decision || decision.kind !== 'available') return false;
  if (prefs.skippedVersion === decision.version) return false;
  if (ms(prefs.remindAfter) > now) return false;
  return state.notifiedVersion !== decision.version;
}

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes) || bytes < 0) return 'Unknown';
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit += 1; }
  return `${value >= 100 ? value.toFixed(0) : value.toFixed(1)} ${units[unit]}`;
}
