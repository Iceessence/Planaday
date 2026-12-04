import { db, getStorageHealth, LOCAL_DATABASE_NAME, type DeviceLocalPrefs, type StorageHealth } from './db';
import { getAlarmDiagnostics } from './alarmAuthority';
import { detectRuntimePlatform, type NativeBridgeInfo } from './nativeAlarms';
import { offlineMusicDb } from './offlineMusic';
import { PLANADAY_RELEASE } from './releaseInfo';
import { extractReferencedBlobHashes, type ServerStorageInfo, type SyncStateSnapshot } from './sync';
import type { persistedTimeState } from './stopwatchService';
import type { AppSettings } from './types';

export type RuntimePlatform = NativeBridgeInfo['platform'];

export const EXPECTED_WINDOWS_LOCAL_ORIGIN = 'http://127.0.0.1:41932';
export const EXPECTED_ANDROID_LOCAL_ORIGIN = 'http://localhost';

export interface DesktopStorageIdentityBridge {
  expectedOrigin: string;
  actualOrigin: string | null;
  localPort: number;
  userDataDir: string;
  offlineMusicRootDir?: string;
  singleInstanceLockHeld?: boolean;
  userDataPinned?: boolean;
  userDataSource?: string;
  legacyProfiles?: Array<{ name: string; hasLocalDatabase: boolean }>;
  desktopVersion?: string;
  electronVersion?: string | null;
  chromiumVersion?: string | null;
  nodeVersion?: string | null;
  windowsBuild?: string | null;
  platform?: string;
}

export interface AndroidPackageIdentitySnapshot {
  packageName: string;
  versionName: string | null;
  versionCode: number | null;
  androidApi: number | null;
  signingCertificates: string[];
}

export interface MigrationDiagnostics {
  previousReleaseVersion: string | null;
  previousSchemaVersion: number | null;
  currentReleaseSince: string | null;
  credentialStorage: {
    status: string;
    backend: string;
    syncToken: string;
    pushTopic: string;
    migratedAt: string | null;
    lastError: string | null;
    legacyEntriesRemaining: number;
    legacySignInMayBeExposed: boolean;
    legacyNotificationMayBeExposed: boolean;
    rotatedAt: string | null;
  };
  restoreCheckpointAt: string | null;
  boundServer: string | null;
  syncEpoch: number | null;
  alarmScheduling: {
    nativeAvailable: boolean;
    notificationsEnabled: boolean | null;
    exactAlarmsAllowed: boolean | null;
    enabledAlarms: number;
    lastReconciledAt: string | null;
    inexactAlarmCount: number;
  };
  recoveryOptions: string[];
}

export interface StorageDiagnosticsSnapshot {
  collectedAt: string;
  platform: RuntimePlatform;
  releaseVersion: string;
  syncProtocolVersion: number;
  declaredSchemaVersion: number;
  liveSchemaVersion: number | null;
  databaseName: string;
  accountNamespaceLabel: string;
  expectedOrigin: string;
  actualOrigin: string;
  originMatches: boolean;
  originRoleExplanation: string;
  localProfileDir: string | null;
  localProfileDirUnavailableReason: string | null;
  offlineMusicDir: string | null;
  desktopSingleInstanceLockHeld: boolean | null;
  /** True when the desktop shell pinned its profile folder; false for a --user-data-dir override; null off desktop. */
  desktopProfilePinned: boolean | null;
  /** Profiles left by builds before the Planaday rebrand. Never read or deleted, only reported. */
  legacyDesktopProfiles: Array<{ name: string; hasLocalDatabase: boolean }>;
  /** Other Planaday databases on this storage origin (signed-out guest, other accounts, or the primary one). */
  otherLocalDatabases: Array<{ name: string; label: string }> | null;
  desktopVersion: string | null;
  androidIdentity: AndroidPackageIdentitySnapshot | null;
  technology?: Array<[string, string]>;
  storageHealth: {
    available: boolean;
    persisted: boolean | null;
    usageBytes: number | null;
    quotaBytes: number | null;
    percentUsed: number | null;
    isNearFull: boolean;
    statusLabel: string;
    error: string | null;
  };
  counts: {
    totalRecords: number;
    activeRecords: number;
    trashedRecords: number;
    blobs: number;
    unsyncedBlobs: number;
    revisions: number;
    timeLedger: number;
    drafts: number;
    pendingOutboxOps: number;
    outboxAwaitingConfirmation: number;
    outboxBlockedOtherAccount: number;
    missingAttachmentRefs: number;
    activeTimers: number;
    pausedTimers: number;
    stopwatches: number;
    unresolvedConflicts: number;
    offlineMusicDownloads: number | null;
    offlineMusicRatings: number | null;
    offlineMusicEvents: number | null;
  };
  backups: {
    backupFormatVersion: string;
    lastLocalBackupAt: string | null;
    lastLocalBackupFormat: 'zip' | 'json' | 'folder' | null;
    lastVerifiedBackupAt: string | null;
    lastVerifiedBackupSummary: string | null;
    lastRestoreAt: string | null;
    lastRestoreVerified: boolean | null;
    lastRestoreSummary: string | null;
    pendingRestoreJournal: { phase: string; startedAt: string; lastError: string | null } | null;
    lastServerBackupAt: string | null;
    lastServerBackupName: string | null;
    lastServerBackupCount: number | null;
    restoredFromBackupAt: string | null;
  };
  remoteServer: {
    operatingMode: AppSettings['operatingMode'];
    primaryUrl: string | null;
    fallbackUrls: string[];
    activeConnectedUrl: string | null;
    lastSyncAt: string | null;
    lastSyncSeq: number;
    signedInLabel: string;
  };
  /** Prompt 1.6: upgrade, credential and recovery state. Redacted: no tokens, paths or personal names. */
  migration?: MigrationDiagnostics;
}

/** Shortens a server identity for display (it is not a secret, but full ids are not needed to diagnose). */
export function shortServerId(id: string | null | undefined): string | null {
  if (!id) return null;
  return id.length > 14 ? `${id.slice(0, 10)}…${id.slice(-4)}` : id;
}

const FIELD_LABEL: Record<string, string> = {
  none: 'Not stored',
  protected: 'Protected',
  'plaintext-pending': 'Being protected',
  'plaintext-fallback': 'Unprotected fallback (vault unavailable)',
  unreadable: 'Unreadable here (sign in again)',
};

async function collectMigrationDiagnostics(settings: AppSettings): Promise<MigrationDiagnostics> {
  const [{ readReleaseHistory }, { getCredentialStorageSnapshot }, { getRestoreCheckpointSummary, getPendingRestoreJournal }] = await Promise.all([
    import('./releaseHistory'), import('./credentialStore'), import('./restore'),
  ]);
  const history = readReleaseHistory();
  const credentials = getCredentialStorageSnapshot(db.name);
  const [checkpoint, journal] = await Promise.all([
    getRestoreCheckpointSummary().catch(() => null),
    getPendingRestoreJournal().catch(() => null),
  ]);
  const enabledAlarms = await db.records.where('type').equals('alarm')
    .filter(record => !record.deletedAt && (record.payload as { enabled?: boolean })?.enabled !== false).count().catch(() => 0);
  const alarmDiag = getAlarmDiagnostics();
  let alarm: { nativeAvailable: boolean; notificationsEnabled?: boolean; canScheduleExactAlarms?: boolean } = { nativeAvailable: false };
  try {
    const { audioCoordinator } = await import('./audioCoordinator');
    alarm = await Promise.race([
      audioCoordinator.getNativeAudioDiagnostics(),
      new Promise<typeof alarm>(resolve => setTimeout(() => resolve({ nativeAvailable: false }), 1500)),
    ]);
  } catch {
    alarm = { nativeAvailable: false };
  }
  const recoveryOptions: string[] = [];
  if (journal) recoveryOptions.push(`An interrupted restore (${journal.phase}) was detected. Open Backup & Export to undo or review without resetting data.`);
  if (credentials.fields.syncAuthToken === 'unreadable') recoveryOptions.push('Sign in again to resume sync. Planner data and settings on this device are kept.');
  if (credentials.status === 'fallback') recoveryOptions.push('An older credential could not migrate. Reopen Planaday to retry protected storage.');
  if (credentials.legacySignInMayBeExposed) recoveryOptions.push('Replace this device’s sign-in from Sync settings. Existing system backups may still contain the old value.');
  if (credentials.legacyNotificationMayBeExposed) recoveryOptions.push('Review the previous notification destination with your relay provider.');
  if (checkpoint) recoveryOptions.push('Undo the most recent restore from Backup & Export.');
  recoveryOptions.push('Restore selected categories from a backup ZIP with preview (connections and sign-in are kept).');
  if (settings.syncServerUrl) recoveryOptions.push('Server SQLite backups can be restored by the server owner without touching this device.');
  return {
    previousReleaseVersion: history?.previousVersion ?? null,
    previousSchemaVersion: history?.previousSchema ?? null,
    currentReleaseSince: history?.currentSince || null,
    credentialStorage: {
      status: credentials.status,
      backend: credentials.backend,
      syncToken: FIELD_LABEL[credentials.fields.syncAuthToken] ?? credentials.fields.syncAuthToken,
      pushTopic: FIELD_LABEL[credentials.fields.ntfyPushUrl] ?? credentials.fields.ntfyPushUrl,
      migratedAt: credentials.migratedAt,
      lastError: credentials.lastError ? credentials.lastError.slice(0, 160) : null,
      legacyEntriesRemaining: credentials.legacyEntriesRemaining,
      legacySignInMayBeExposed: credentials.legacySignInMayBeExposed,
      legacyNotificationMayBeExposed: credentials.legacyNotificationMayBeExposed,
      rotatedAt: settings.credentialRotatedAt ?? null,
    },
    restoreCheckpointAt: checkpoint?.createdAt ?? null,
    boundServer: shortServerId(settings.signedInServerId ?? settings.lastSyncServerId),
    syncEpoch: typeof settings.lastSyncEpoch === 'number' ? settings.lastSyncEpoch : null,
    alarmScheduling: {
      nativeAvailable: alarm.nativeAvailable,
      notificationsEnabled: typeof alarm.notificationsEnabled === 'boolean' ? alarm.notificationsEnabled : null,
      exactAlarmsAllowed: typeof alarm.canScheduleExactAlarms === 'boolean' ? alarm.canScheduleExactAlarms : null,
      enabledAlarms,
      lastReconciledAt: alarmDiag.lastSuccessAt ?? null,
      inexactAlarmCount: alarmDiag.inexactAlarms.length,
    },
    recoveryOptions,
  };
}

export function sanitizeDisplayUrl(raw?: string | null): string | null {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    return `${parsed.protocol}//${parsed.host}${parsed.pathname === '/' ? '' : parsed.pathname}`;
  } catch {
    return trimmed.replace(/\/\/[^/@]+@/, '//').split(/[?#]/)[0] || null;
  }
}

export function describeAccountNamespace(databaseName: string): string {
  if (databaseName === LOCAL_DATABASE_NAME) return 'Primary local / owner database';
  if (databaseName === `${LOCAL_DATABASE_NAME}.guest`) return 'Signed-out guest database';
  if (databaseName.startsWith(`${LOCAL_DATABASE_NAME}.account.`)) return 'Account-scoped database';
  return 'Custom database namespace';
}

/**
 * Lists the other Planaday IndexedDB databases on this origin. A database chosen by the active-account key
 * that differs from where the data actually lives would look like an empty profile, so diagnostics surface them.
 * Returns null when the browser cannot enumerate databases.
 */
export async function listOtherLocalDatabases(activeName: string): Promise<Array<{ name: string; label: string }> | null> {
  const factory = typeof indexedDB !== 'undefined' ? (indexedDB as IDBFactory & { databases?: () => Promise<Array<{ name?: string }>> }) : null;
  if (!factory?.databases) return null;
  try {
    const all = await factory.databases();
    return all
      .map(entry => entry.name ?? '')
      .filter(name => name && name !== activeName && (name === LOCAL_DATABASE_NAME || name.startsWith(`${LOCAL_DATABASE_NAME}.`)))
      .sort()
      .map(name => ({ name, label: describeAccountNamespace(name) }));
  } catch {
    return null;
  }
}

const TAILSCALE_HOST = /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3}$/;
const PRIVATE_HOST = /^(10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}|127\.\d{1,3}\.\d{1,3}\.\d{1,3}|localhost|\[::1\])$/i;

/** Describes a server address for a copied report without revealing its host name or IP address. */
export function describeServerForReport(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    const kind = TAILSCALE_HOST.test(host) || host.endsWith('.ts.net')
      ? 'Tailscale address'
      : PRIVATE_HOST.test(host) || host.endsWith('.local') || host.endsWith('.lan') || host.endsWith('.home.arpa')
        ? 'local network address'
        : 'internet address';
    return `${parsed.protocol}//[${kind}]${parsed.port ? `:${parsed.port}` : ''}`;
  } catch {
    return '[configured address]';
  }
}

export function formatByteSize(bytes: number | null | undefined): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return 'Unavailable';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function readDesktopBridge(): {
  getStorageIdentity?: () => Promise<DesktopStorageIdentityBridge>;
  version?: string;
} | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    dayplanaDesktop?: {
      getStorageIdentity?: () => Promise<DesktopStorageIdentityBridge>;
      version?: string;
    };
  };
  return win.dayplanaDesktop ?? null;
}

interface AndroidDiagnosticsBridge {
  getDeviceDiagnostics?: () => Promise<{
    packageName?: string;
    versionName?: string;
    versionCode?: number;
    androidApi?: number;
    signingCertificates?: string[];
    androidRelease?: string;
    compileSdk?: number;
    targetSdk?: number;
    media3Version?: string;
    webViewVersion?: string;
    nativePlaybackServiceActive?: boolean;
  }>;
}

function readAndroidDiagnosticsBridge(): AndroidDiagnosticsBridge | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    Capacitor?: {
      Plugins?: {
        PlanadayAlarmAudio?: AndroidDiagnosticsBridge;
      };
    };
  };
  return win.Capacitor?.Plugins?.PlanadayAlarmAudio ?? null;
}

export async function collectStorageDiagnostics(input: {
  settings: AppSettings;
  devicePrefs?: DeviceLocalPrefs | null;
  syncState?: SyncStateSnapshot | null;
  serverStorage?: ServerStorageInfo | null;
  fallbackStorageHealth?: StorageHealth | null;
}): Promise<StorageDiagnosticsSnapshot> {
  const collectedAt = new Date().toISOString();
  const runtime = detectRuntimePlatform();
  const platform = runtime.platform;
  const actualOrigin = typeof window !== 'undefined' && window.location?.origin ? window.location.origin : 'Unavailable';

  // Read desktop storage identity when running inside Electron
  let desktopIdentity: DesktopStorageIdentityBridge | null = null;
  const desktopBridge = readDesktopBridge();
  if (platform === 'electron-desktop' && desktopBridge?.getStorageIdentity) {
    try {
      desktopIdentity = await desktopBridge.getStorageIdentity();
    } catch {
      desktopIdentity = null;
    }
  }

  // Read Android package & signing identity when running inside Capacitor native
  let androidIdentity: AndroidPackageIdentitySnapshot | null = null;
  const technology: Array<[string, string]> = [['Planaday', PLANADAY_RELEASE.version]];
  function addVersion(label: string, version: string | number | null | undefined) {
    if (version != null && /^\d+(?:\.\d+){0,4}(?:-[A-Za-z0-9.]+)?$/.test(String(version))) {
      technology.push([label, String(version)]);
    }
  }
  addVersion('Electron', desktopIdentity?.electronVersion);
  addVersion('Chromium', desktopIdentity?.chromiumVersion);
  addVersion('Node.js', desktopIdentity?.nodeVersion);
  addVersion('Windows build', desktopIdentity?.windowsBuild);
  addVersion('Connected Planaday server', input.serverStorage?.version);
  if (platform === 'capacitor-native') {
    const androidBridge = readAndroidDiagnosticsBridge();
    if (androidBridge?.getDeviceDiagnostics) {
      try {
        const diag = await androidBridge.getDeviceDiagnostics();
        addVersion('Android', diag?.androidRelease);
        addVersion('Android API level', diag?.androidApi);
        addVersion('Compile SDK', diag?.compileSdk);
        addVersion('Target SDK', diag?.targetSdk);
        addVersion('Android System WebView', diag?.webViewVersion);
        addVersion('Media3 (ExoPlayer)', diag?.media3Version);
        if (typeof diag?.nativePlaybackServiceActive === 'boolean') {
          technology.push(['Native playback service', diag.nativePlaybackServiceActive ? 'Active' : 'Idle']);
        }
        if (diag?.packageName) {
          androidIdentity = {
            packageName: diag.packageName,
            versionName: diag.versionName ?? null,
            versionCode: typeof diag.versionCode === 'number' ? diag.versionCode : null,
            androidApi: typeof diag.androidApi === 'number' ? diag.androidApi : null,
            signingCertificates: Array.isArray(diag.signingCertificates) ? diag.signingCertificates : [],
          };
        }
      } catch {
        androidIdentity = null;
      }
    }
  }

  let expectedOrigin = actualOrigin;
  let originRoleExplanation =
    'Your browser origin stores Planaday’s local IndexedDB database. Cross-device sync connects separately to your configured remote Docker server.';
  if (platform === 'electron-desktop') {
    expectedOrigin = desktopIdentity?.expectedOrigin || EXPECTED_WINDOWS_LOCAL_ORIGIN;
    originRoleExplanation =
      'http://127.0.0.1:41932 is Planaday Desktop’s internal local storage origin. It keeps your Windows IndexedDB profile stable across restarts and updates, is NOT intended to be opened in a separate web browser, and is completely separate from your remote Docker sync server address.';
  } else if (platform === 'capacitor-native') {
    expectedOrigin = EXPECTED_ANDROID_LOCAL_ORIGIN;
    originRoleExplanation =
      'http://localhost is Planaday Android’s internal packaged WebView storage origin for on-device IndexedDB data. It is completely separate from your remote Docker sync server address.';
  }

  const normalizedActualOrigin = desktopIdentity?.actualOrigin || actualOrigin;
  const originMatches =
    normalizedActualOrigin !== 'Unavailable' &&
    expectedOrigin !== 'Unavailable' &&
    normalizedActualOrigin === expectedOrigin;

  // Lightweight on-demand IndexedDB counts (never modifies records or settings)
  const [
    allRecords,
    blobKeys,
    unsyncedBlobs,
    revisions,
    timeLedger,
    drafts,
    allOutboxOps,
    unresolvedConflicts,
    stopwatchDoc,
    restoreJournal,
    storageEstimateResult,
  ] = await Promise.all([
    db.records.toArray(),
    db.blobs.toCollection().primaryKeys(),
    db.blobs.filter((b) => !b.synced).count(),
    db.revisions.count(),
    db.timeLedger.count(),
    db.drafts.count(),
    db.outbox.toArray(),
    db.syncConflicts.filter((c) => !c.resolved).count(),
    db.settings.get('device-stopwatches') as Promise<{ state?: typeof persistedTimeState } | undefined>,
    import('./restore').then((m) => m.getPendingRestoreJournal()).catch(() => null),
    (async (): Promise<StorageHealth | null> => {
      if (typeof navigator === 'undefined' || !navigator.storage?.estimate) {
        return input.fallbackStorageHealth ?? null;
      }
      return getStorageHealth();
    })(),
  ]);
  const totalRecords = allRecords.length;
  const trashedRecords = allRecords.filter((r) => Boolean(r.deletedAt)).length;
  const blobs = blobKeys.length;
  const pendingOutboxOps = allOutboxOps.length;
  const outboxAwaitingConfirmation = allOutboxOps.filter((op) => Boolean(op.requiresServerConfirmation)).length;
  const outboxBlockedOtherAccount = allOutboxOps.filter(
    (op) => Boolean(input.settings.signedInUserId && op.originUserId && op.originUserId !== input.settings.signedInUserId)
  ).length;
  const presentBlobSet = new Set(blobKeys.map((k) => String(k).toLowerCase()));
  const missingBlobRefs = new Set<string>();
  let activeTimers = 0;
  let pausedTimers = 0;
  for (const r of allRecords) {
    if (r.deletedAt) continue;
    for (const h of extractReferencedBlobHashes(r)) {
      if (!presentBlobSet.has(h.toLowerCase())) missingBlobRefs.add(h.toLowerCase());
    }
    if (r.type === 'timer' && r.status === 'active') {
      const p = r.payload as { kind?: string; targetEndMs?: number | null } | undefined;
      if (p?.kind !== 'stopwatch') {
        if (p?.targetEndMs === null || p?.targetEndMs === undefined) pausedTimers++;
        else activeTimers++;
      }
    }
  }
  for (const op of allOutboxOps) {
    for (const h of op.referencedBlobHashes ?? []) {
      if (!presentBlobSet.has(h.toLowerCase())) missingBlobRefs.add(h.toLowerCase());
    }
  }
  const missingAttachmentRefs = missingBlobRefs.size;
  const swState = stopwatchDoc?.state;
  const stopwatches =
    (swState && (swState.swRunning || swState.swBaseMs > 0 || (swState.swLaps?.length ?? 0) > 0) ? 1 : 0) +
    (swState?.extraStopwatches?.length ?? 0);

  let offlineMusicDownloads: number | null = null;
  let offlineMusicRatings: number | null = null;
  let offlineMusicEvents: number | null = null;
  try {
    const [dlCount, ratingCount, eventCount] = await Promise.all([
      offlineMusicDb.downloads.count(),
      offlineMusicDb.ratings.count(),
      offlineMusicDb.listeningEvents.count(),
    ]);
    offlineMusicDownloads = dlCount;
    offlineMusicRatings = ratingCount;
    offlineMusicEvents = eventCount;
  } catch {
    offlineMusicDownloads = null;
    offlineMusicRatings = null;
    offlineMusicEvents = null;
  }

  const healthAvailable =
    storageEstimateResult !== null &&
    !storageEstimateResult.error &&
    (typeof navigator !== 'undefined' ? Boolean(navigator.storage?.estimate) : true);

  const storageHealthStatusLabel = !healthAvailable
    ? 'Unavailable'
    : storageEstimateResult.isNearFull
      ? 'Near Full (>90% quota)'
      : storageEstimateResult.persisted
        ? 'Healthy (Persistent storage granted)'
        : 'Healthy (Best-effort browser/WebView quota)';

  // Latest server SQLite backup (if server info was fetched)
  const sortedServerBackups = [...(input.serverStorage?.backups ?? [])].sort((a, b) =>
    String(b.modifiedAt || '').localeCompare(String(a.modifiedAt || ''))
  );
  const latestServerBackup = sortedServerBackups[0] ?? null;

  const fallbackUrls: string[] = [];
  const primaryUrl = sanitizeDisplayUrl(input.settings.syncServerUrl);
  const secondaryUrl = sanitizeDisplayUrl(input.settings.syncFallbackUrl);
  if (secondaryUrl && secondaryUrl !== primaryUrl) fallbackUrls.push(secondaryUrl);
  for (const extra of input.settings.syncFallbackEndpoints ?? []) {
    if (extra.enabled === false) continue;
    const cleaned = sanitizeDisplayUrl(extra.url);
    if (cleaned && cleaned !== primaryUrl && !fallbackUrls.includes(cleaned)) {
      fallbackUrls.push(cleaned);
    }
  }

  const signedInLabel = input.settings.signedInUserId
    ? `${input.settings.signedInDisplayName || input.settings.signedInUsername || input.settings.signedInUserId} (${input.settings.signedInRole || 'member'})`
    : 'Local / offline profile (no remote account signed in)';

  return {
    collectedAt,
    platform,
    releaseVersion: PLANADAY_RELEASE.version,
    syncProtocolVersion: PLANADAY_RELEASE.syncProtocolVersion,
    declaredSchemaVersion: PLANADAY_RELEASE.indexedDbSchemaVersion,
    liveSchemaVersion: typeof db.verno === 'number' && db.verno > 0 ? db.verno : null,
    databaseName: db.name,
    accountNamespaceLabel: describeAccountNamespace(db.name),
    expectedOrigin,
    actualOrigin: normalizedActualOrigin,
    originMatches,
    originRoleExplanation,
    localProfileDir: desktopIdentity?.userDataDir ?? null,
    localProfileDirUnavailableReason:
      desktopIdentity?.userDataDir
        ? null
        : platform === 'electron-desktop'
          ? 'Unavailable (desktop bridge did not report userData directory)'
          : 'Unavailable on this platform (managed inside OS/browser sandbox)',
    offlineMusicDir: desktopIdentity?.offlineMusicRootDir ?? null,
    desktopSingleInstanceLockHeld:
      typeof desktopIdentity?.singleInstanceLockHeld === 'boolean'
        ? desktopIdentity.singleInstanceLockHeld
        : null,
    desktopProfilePinned: typeof desktopIdentity?.userDataPinned === 'boolean' ? desktopIdentity.userDataPinned : null,
    legacyDesktopProfiles: Array.isArray(desktopIdentity?.legacyProfiles) ? desktopIdentity.legacyProfiles : [],
    otherLocalDatabases: await listOtherLocalDatabases(db.name),
    desktopVersion: desktopIdentity?.desktopVersion ?? desktopBridge?.version ?? null,
    androidIdentity,
    technology,
    storageHealth: {
      available: healthAvailable,
      persisted: healthAvailable ? storageEstimateResult.persisted : null,
      usageBytes: healthAvailable ? storageEstimateResult.usageBytes : null,
      quotaBytes: healthAvailable ? storageEstimateResult.quotaBytes : null,
      percentUsed: healthAvailable ? storageEstimateResult.percentUsed : null,
      isNearFull: healthAvailable ? storageEstimateResult.isNearFull : false,
      statusLabel: storageHealthStatusLabel,
      error: storageEstimateResult?.error ?? null,
    },
    counts: {
      totalRecords,
      activeRecords: Math.max(0, totalRecords - trashedRecords),
      trashedRecords,
      blobs,
      unsyncedBlobs,
      revisions,
      timeLedger,
      drafts,
      pendingOutboxOps,
      outboxAwaitingConfirmation,
      outboxBlockedOtherAccount,
      missingAttachmentRefs,
      activeTimers,
      pausedTimers,
      stopwatches,
      unresolvedConflicts,
      offlineMusicDownloads,
      offlineMusicRatings,
      offlineMusicEvents,
    },
    backups: {
      backupFormatVersion: 'dayplana-backup-v2 (ZIP manifest v3)',
      lastLocalBackupAt: input.devicePrefs?.lastLocalBackupAt ?? null,
      lastLocalBackupFormat: input.devicePrefs?.lastLocalBackupFormat ?? null,
      lastVerifiedBackupAt: input.devicePrefs?.lastVerifiedBackupAt ?? null,
      lastVerifiedBackupSummary: input.devicePrefs?.lastVerifiedBackupSummary ?? null,
      lastRestoreAt: input.devicePrefs?.lastRestoreAt ?? null,
      lastRestoreVerified: typeof input.devicePrefs?.lastRestoreVerified === 'boolean' ? input.devicePrefs.lastRestoreVerified : null,
      lastRestoreSummary: input.devicePrefs?.lastRestoreSummary ?? null,
      pendingRestoreJournal: restoreJournal
        ? { phase: restoreJournal.phase, startedAt: restoreJournal.startedAt, lastError: restoreJournal.lastError ?? null }
        : null,
      lastServerBackupAt: latestServerBackup?.modifiedAt ?? null,
      lastServerBackupName: latestServerBackup?.name ?? null,
      lastServerBackupCount: input.serverStorage ? input.serverStorage.backups.length : null,
      restoredFromBackupAt: input.settings.restoredFromBackupAt ?? null,
    },
    remoteServer: {
      operatingMode: input.settings.operatingMode,
      primaryUrl,
      fallbackUrls,
      activeConnectedUrl: sanitizeDisplayUrl(input.syncState?.activeServerUrl),
      lastSyncAt: input.settings.lastSyncAt ?? null,
      lastSyncSeq: input.settings.lastSyncSeq ?? 0,
      signedInLabel,
    },
    migration: await collectMigrationDiagnostics(input.settings).catch(() => undefined),
  };
}

/**
 * Formats a share-safe plain-text diagnostics summary.
 * Redacts private local filesystem paths and never includes tokens, secrets, or credentials.
 */
export function formatSanitizedDiagnosticsReport(snapshot: StorageDiagnosticsSnapshot): string {
  const lines = [
    `Planaday Storage Diagnostics (read-only)`,
    `Collected: ${snapshot.collectedAt}`,
    `Platform: ${snapshot.platform} | Release: v${snapshot.releaseVersion}${snapshot.desktopVersion ? ` (Desktop shell v${snapshot.desktopVersion})` : ''}`,
    `Expected local storage origin: ${snapshot.expectedOrigin}`,
    `Actual local storage origin: ${snapshot.actualOrigin} (${snapshot.originMatches ? 'MATCH' : 'MISMATCH'})`,
    `Local profile directory: ${snapshot.localProfileDir ? '[redacted local path]' : 'Unavailable'}`,
    `Database: ${snapshot.databaseName.startsWith(`${LOCAL_DATABASE_NAME}.account.`) ? `${LOCAL_DATABASE_NAME}.account.[redacted]` : snapshot.databaseName} (${snapshot.accountNamespaceLabel})`,
    `Schema version: Dexie v${snapshot.declaredSchemaVersion}${snapshot.liveSchemaVersion !== null ? ` (live v${snapshot.liveSchemaVersion})` : ' (live version unavailable)'} | Sync protocol v${snapshot.syncProtocolVersion}`,
  ];
  for (const [label, value] of snapshot.technology ?? []) lines.push(`${label}: ${value}`);

  if (snapshot.desktopSingleInstanceLockHeld !== null) {
    lines.push(`Desktop single-instance lock: ${snapshot.desktopSingleInstanceLockHeld ? 'Active' : 'Inactive'}`);
  }
  if (snapshot.desktopProfilePinned !== null) {
    lines.push(`Desktop profile folder: ${snapshot.desktopProfilePinned ? 'Pinned (planaday-desktop)' : 'Command-line override (isolated profile)'}`);
  }
  if (snapshot.legacyDesktopProfiles.length > 0) {
    lines.push(`Legacy desktop profiles kept (not used): ${snapshot.legacyDesktopProfiles
      .map(p => `${p.name}${p.hasLocalDatabase ? ' (has local data)' : ''}`).join(', ')}`);
  }
  if (snapshot.otherLocalDatabases !== null) {
    lines.push(`Other Planaday databases on this device: ${snapshot.otherLocalDatabases.length
      ? snapshot.otherLocalDatabases.map(d => d.label).join(', ')
      : 'None'}`);
  }
  if (snapshot.androidIdentity) {
    lines.push(
      `Android package: ${snapshot.androidIdentity.packageName} v${snapshot.androidIdentity.versionName ?? 'unknown'} (code ${snapshot.androidIdentity.versionCode ?? 'unknown'}, API ${snapshot.androidIdentity.androidApi ?? 'unknown'})`
    );
    if (snapshot.androidIdentity.signingCertificates.length > 0) {
      lines.push(`Android APK certificate SHA-256: ${snapshot.androidIdentity.signingCertificates.join(', ')}`);
    }
  }

  lines.push(
    `Storage health: ${snapshot.storageHealth.statusLabel}`,
    `Estimated local storage: ${
      snapshot.storageHealth.available
        ? `${formatByteSize(snapshot.storageHealth.usageBytes)} / ${formatByteSize(snapshot.storageHealth.quotaBytes)} (${(snapshot.storageHealth.percentUsed ?? 0).toFixed(2)}%)`
        : 'Unavailable'
    }`,
    `Records: ${snapshot.counts.totalRecords} total (${snapshot.counts.activeRecords} active, ${snapshot.counts.trashedRecords} trashed) | Blobs: ${snapshot.counts.blobs} (${snapshot.counts.unsyncedBlobs} unsynced, ${snapshot.counts.missingAttachmentRefs} missing refs) | Revisions: ${snapshot.counts.revisions} | Time ledger: ${snapshot.counts.timeLedger} | Drafts: ${snapshot.counts.drafts}`,
    `Pending unsynchronized operations: ${snapshot.counts.pendingOutboxOps} outbox ops (${snapshot.counts.outboxAwaitingConfirmation} awaiting server confirmation, ${snapshot.counts.outboxBlockedOtherAccount} blocked other-account) | Unresolved conflicts: ${snapshot.counts.unresolvedConflicts}`,
    `Native timers & stopwatches: ${snapshot.counts.activeTimers} active timer(s), ${snapshot.counts.pausedTimers} paused timer(s), ${snapshot.counts.stopwatches} stopwatch(es)`,
    `Offline music metadata: ${
      snapshot.counts.offlineMusicDownloads !== null
        ? `${snapshot.counts.offlineMusicDownloads} downloads, ${snapshot.counts.offlineMusicRatings ?? 0} ratings, ${snapshot.counts.offlineMusicEvents ?? 0} listening events`
        : 'Unavailable'
    }`,
    `Backup format: ${snapshot.backups.backupFormatVersion}`,
    `Last local backup: ${
      snapshot.backups.lastLocalBackupAt
        ? `${snapshot.backups.lastLocalBackupAt}${snapshot.backups.lastLocalBackupFormat ? ` (${snapshot.backups.lastLocalBackupFormat.toUpperCase()})` : ''}`
        : 'None recorded on this device'
    }`,
    `Last verified backup: ${
      snapshot.backups.lastVerifiedBackupAt
        ? `${snapshot.backups.lastVerifiedBackupAt}${snapshot.backups.lastVerifiedBackupSummary ? ` (${snapshot.backups.lastVerifiedBackupSummary})` : ''}`
        : 'None verified on this device'
    }`,
    `Last restore: ${
      snapshot.backups.lastRestoreAt
        ? `${snapshot.backups.lastRestoreAt} (${snapshot.backups.lastRestoreVerified ? 'verified' : 'had issues'}${snapshot.backups.lastRestoreSummary ? ` — ${snapshot.backups.lastRestoreSummary}` : ''})`
        : 'None recorded on this device'
    }`,
    ...(snapshot.backups.pendingRestoreJournal
      ? [`Interrupted restore journal: phase=${snapshot.backups.pendingRestoreJournal.phase}, started=${snapshot.backups.pendingRestoreJournal.startedAt}`]
      : []),
    `Last server SQLite backup: ${
      snapshot.backups.lastServerBackupAt
        ? `${snapshot.backups.lastServerBackupAt} (${snapshot.backups.lastServerBackupCount ?? 0} saved)`
        : 'Unavailable (server offline or not connected)'
    }`,
    `Operating mode: ${snapshot.remoteServer.operatingMode}`,
    `Remote sync server: ${describeServerForReport(snapshot.remoteServer.primaryUrl) ?? 'None configured (local-only)'}${
      snapshot.remoteServer.fallbackUrls.length ? ` | Alternates: ${snapshot.remoteServer.fallbackUrls.map(describeServerForReport).join(', ')}` : ''
    }`,
    `Active connected sync endpoint: ${describeServerForReport(snapshot.remoteServer.activeConnectedUrl) ?? 'Not connected'}`,
    `Last sync: ${snapshot.remoteServer.lastSyncAt ?? 'Never'} (seq ${snapshot.remoteServer.lastSyncSeq})`,
    `Account: ${snapshot.remoteServer.signedInLabel.startsWith('Local / offline') ? snapshot.remoteServer.signedInLabel : 'Signed in (name omitted)'}`
  );
  const m = snapshot.migration;
  if (m) {
    lines.push(
      `Previous release on this device: ${m.previousReleaseVersion ? `v${m.previousReleaseVersion} (schema v${m.previousSchemaVersion ?? '?'})` : 'Unknown (first run or not recorded)'}${m.currentReleaseSince ? ` | Current since ${m.currentReleaseSince}` : ''}`,
      `Credential storage: ${m.credentialStorage.status} via ${m.credentialStorage.backend} | Sync sign-in: ${m.credentialStorage.syncToken} | Push topic: ${m.credentialStorage.pushTopic}${m.credentialStorage.legacyEntriesRemaining > 0 ? ` | Older vault entries pending: ${m.credentialStorage.legacyEntriesRemaining}` : ''}`,
      `Credential migration: ${m.credentialStorage.migratedAt ?? 'No migration needed this session'}${m.credentialStorage.lastError ? ` | Last error: ${m.credentialStorage.lastError}` : ''}`,
      `Previous backup exposure: ${m.credentialStorage.legacySignInMayBeExposed ? 'Replace this device’s sign-in' : 'Review older authorizations as needed'} | Relay review: ${m.credentialStorage.legacyNotificationMayBeExposed ? 'Recommended' : 'No legacy topic detected'}`,
      `Bound sync server: ${m.boundServer ?? 'None'}${m.syncEpoch !== null ? ` (epoch ${m.syncEpoch})` : ''}`,
      `Alarm scheduling: ${m.alarmScheduling.enabledAlarms} enabled alarm(s) | Last reconciled: ${m.alarmScheduling.lastReconciledAt ?? 'Not yet'} | Inexact warnings: ${m.alarmScheduling.inexactAlarmCount} | Native scheduler: ${m.alarmScheduling.nativeAvailable ? 'Available' : 'Not available on this platform'}${m.alarmScheduling.notificationsEnabled === null ? '' : ` | Notifications: ${m.alarmScheduling.notificationsEnabled ? 'Allowed' : 'Blocked'}`}${m.alarmScheduling.exactAlarmsAllowed === null ? '' : ` | Exact alarms: ${m.alarmScheduling.exactAlarmsAllowed ? 'Allowed' : 'Not allowed'}`}`,
      `Last restore checkpoint: ${m.restoreCheckpointAt ?? 'None'}`,
      `Recovery options: ${m.recoveryOptions.join(' / ')}`,
    );
  }

  return lines.join('\n');
}
