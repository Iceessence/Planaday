import {
  blobToArrayBuffer,
  createId,
  db,
  DEFAULT_SYNC_POLICY,
  getOrInitSettings,
  sha256Hex,
  updateSettings,
} from './db';
import { detectRuntimePlatform } from './nativeAlarms';
import { getBuildDistributionChannel, isFeatureEntitled } from './entitlements';
import { blobUrlCache } from './blobCache';
import { announceUndoStackTop, compactOutbox, runOrphanBlobGC, subscribeRepository } from './repository';
import { mergeMusicArtworkOverrideRecords } from './musicArtworkOverrides';
import { compareArtistCreditChanges, readArtistCreditRecord } from './musicArtistCredits';
import {
  latestCompletion,
  mergeChoreCompletionListsDetailed,
  mergeChoreDeletedCompletions,
  reanchorMergedChore,
} from './choreEngine';
import {
  classifyEndpointType,
  connectionManager,
  DEFAULT_CONNECTION_TIMEOUTS,
  endpointTypeToIndicator,
  getServiceProfile,
  sortServiceEndpoints,
} from './connectionManager';
import { endpointProofTokenHash, requestEndpointProof } from './syncEndpointProof';
import { alarmScheduleRevision, mergeAlarmSkipState } from './alarmSchedule';
import { mergeAlarmOccurrenceFields } from '../../server/alarmOccurrenceState.js';
import { replayApprovedAlarms } from './alarmRecovery';
import { notifyRevokedRecords, purgeRevokedDraftsFromDb } from './draftKeys';
import { pendingOperationIssue, preservedJson, recordRenderIssue, validRecordId } from './recordValidation';
import { isLayoutPreview } from './layout/previewSandbox';
import { lastNetwork, readNetwork, wifiOnlyHold, type NetworkKind } from './networkInfo';
import type {
  AppSettings,
  ChoreCompletionEntry,
  ChoreDeletedCompletionEntry,
  ChorePayload,
  ConnectionManagerConfig,
  ConnectionStatusIndicator,
  EndpointNetworkType,
  LifeRecord,
  OperatingMode,
  OutboxOp,
  SyncConflict,
  SyncFallbackEndpoint,
  SyncMode,
  SyncPolicyConfig,
} from './types';

export type SyncStatus = 'idle' | 'syncing' | 'synced' | 'offline' | 'error' | 'standalone' | 'deferred';

export interface BlobTransferReceipt {
  hash: string;
  direction: 'upload' | 'download';
  status: 'verified' | 'pending' | 'failed';
  error?: string;
  at: string;
}

export interface SyncStateSnapshot {
  status: SyncStatus;
  pendingCount: number;
  pendingBlobUploads?: number;
  pendingBlobDownloads?: number;
  failedBlobTransfers?: number;
  blobReceipts?: BlobTransferReceipt[];
  conflictCount: number;
  lastSyncAt: string | null;
  errorMessage?: string;
  serverReachable: boolean;
  activeServerUrl?: string;
  activeEndpointType?: EndpointNetworkType | null;
  connectionIndicator?: ConnectionStatusIndicator;
  serverId?: string;
  syncEpoch?: number;
  lastSyncDurationMs?: number;
  lastSyncedOpsCount?: number;
  queueBytesEstimate?: number;
  compactedOpsTotal?: number;
  // v4.2.0 §3 Activity-Aware Offline-First Sync Telemetry
  syncMode?: SyncMode;
  syncDeferredReason?: string;
  nextAutoSyncAt?: string | null;
  userActive?: boolean;
  yieldedBlobTransfers?: number;
}

export interface ServerStorageInfo {
  ok: boolean;
  app: string;
  version?: string;
  revision?: string;
  syncProtocolVersion?: number;
  serverId?: string;
  syncEpoch?: number;
  authEnabled?: boolean;
  dataDir: string;
  sqlitePath: string;
  sqliteSizeBytes: number;
  blobsDir: string;
  blobCount: number;
  blobTotalBytes: number;
  recordCount: number;
  seq: number;
  sseClientCount: number;
  uptimeSec: number;
  backupsDir: string;
  backups: Array<{ name: string; sizeBytes: number; modifiedAt: string }>;
}

type SyncListener = (state: SyncStateSnapshot) => void;
const syncListeners = new Set<SyncListener>();
let syncArtworkHook: ((reason: string) => void) | null = null;

/** Non-circular hook so musicArtworkManager reacts immediately when sync pulls/updates manual cover overrides. */
export function registerSyncArtworkHook(cb: ((reason: string) => void) | null): void {
  syncArtworkHook = cb;
}

let currentState: SyncStateSnapshot = {
  status: 'standalone',
  pendingCount: 0,
  pendingBlobUploads: 0,
  pendingBlobDownloads: 0,
  failedBlobTransfers: 0,
  blobReceipts: [],
  conflictCount: 0,
  lastSyncAt: null,
  serverReachable: false,
  compactedOpsTotal: 0,
};

let eventStream: AbortController | null = null;
let activeSseBase: string | null = null;
let daemonRunning = false;
let syncTimer: number | null = null;
let debouncedSyncTimer: number | null = null;
let unsubRepo: (() => void) | null = null;
let visibilityHandler: (() => void) | null = null;
let networkChangeHandler: (() => void) | null = null;
let activityCleanup: (() => void) | null = null;
let syncInFlight: Promise<SyncStateSnapshot> | null = null;
let totalCompactedOps = 0;

// v4.2.0 §3 Activity-Aware Intelligent Sync tracking state
let lastUserActivityAtMs = 0;
let firstPendingChangeAtMs: number | null = null;
let nextAutoSyncAtMs: number | null = null;
let cachedBatteryCharging: boolean | null = null;
let envOverride: { connectionType?: string | null; charging?: boolean | null } | null = null;
let lastPointerMoveStamp = 0;
let daemonGeneration = 0;
let pendingCountTimer: number | null = null;

const PUSH_BATCH_SIZE = 50;

export interface SyncPolicyEvaluation {
  allowed: boolean;
  reason?: string;
  deferMs?: number;
}

export function setSyncEnvironmentOverrides(
  overrides: { connectionType?: string | null; charging?: boolean | null } | null
): void {
  envOverride = overrides;
}

/**
 * The connection type for the Wi-Fi Only rule, or null when it is not known. Prompt 2.4.1A4 (D-A3-002): the browser's
 * report when it has one, otherwise the platform's last answer (Windows asks Windows), read on connection changes and
 * at start-up rather than on every cycle.
 */
export function getEffectiveConnectionType(): string | null {
  if (envOverride && envOverride.connectionType !== undefined) return envOverride.connectionType;
  const network = lastNetwork();
  return network?.status === 'known' ? network.kind : null;
}

const WIFI_ONLY_KINDS: readonly string[] = ['wifi', 'ethernet', 'cellular', 'other', 'none'];

export function getEffectiveChargingState(): boolean | null {
  if (envOverride && envOverride.charging !== undefined) return envOverride.charging;
  return cachedBatteryCharging;
}

export function markUserActivity(nowMs = Date.now()): void {
  lastUserActivityAtMs = nowMs;
  if (currentState.userActive !== true) {
    emitSyncState({ userActive: true });
  }
}

export function resetSyncActivityState(): void {
  lastUserActivityAtMs = 0;
  firstPendingChangeAtMs = null;
  nextAutoSyncAtMs = null;
  envOverride = null;
}

export function isUserActivelyInteracting(windowMs = 2500, nowMs = Date.now()): boolean {
  return lastUserActivityAtMs > 0 && nowMs - lastUserActivityAtMs < windowMs;
}

export function getUserActivitySnapshot(nowMs = Date.now()): {
  isUserActive: boolean;
  lastActivityAtMs: number;
  msSinceLastActivity: number;
  firstPendingChangeAtMs: number | null;
  nextAutoSyncAtMs: number | null;
} {
  const msSince = lastUserActivityAtMs > 0 ? Math.max(0, nowMs - lastUserActivityAtMs) : Number.POSITIVE_INFINITY;
  return {
    isUserActive: msSince < 2500,
    lastActivityAtMs: lastUserActivityAtMs,
    msSinceLastActivity: msSince,
    firstPendingChangeAtMs,
    nextAutoSyncAtMs,
  };
}

/**
 * Pure policy evaluator governing Activity-Aware, Offline-First Sync (§3).
 * Never blocks local IndexedDB writes; controls ONLY when network sync runs.
 */
export function evaluateSyncPolicy(
  rawPolicy: Partial<SyncPolicyConfig> | undefined,
  opts: {
    manual: boolean;
    operatingMode: OperatingMode;
    nowMs?: number;
    lastUserActivityMs?: number;
    firstPendingMs?: number | null;
    lastSyncAtMs?: number | null;
    connectionType?: string | null;
    charging?: boolean | null;
  }
): SyncPolicyEvaluation {
  const policy: SyncPolicyConfig = { ...DEFAULT_SYNC_POLICY, ...(rawPolicy ?? {}) };
  const nowMs = opts.nowMs ?? Date.now();
  const lastActivity = opts.lastUserActivityMs ?? lastUserActivityAtMs;
  const firstPending = opts.firstPendingMs !== undefined ? opts.firstPendingMs : firstPendingChangeAtMs;
  const connType = opts.connectionType !== undefined ? opts.connectionType : getEffectiveConnectionType();
  const charging = opts.charging !== undefined ? opts.charging : getEffectiveChargingState();

  if (opts.operatingMode !== 'docker-sync' || policy.mode === 'offline') {
    return {
      allowed: false,
      reason: 'Offline-only mode active — all changes are saved safely on device.',
    };
  }

  // Manual "Sync Now" explicitly bypasses inactivity/schedule/network deferrals
  if (opts.manual) {
    return { allowed: true };
  }

  if (policy.mode === 'manual') {
    return {
      allowed: false,
      reason: 'Manual sync mode — changes saved locally; tap "Sync Now" whenever ready.',
    };
  }

  // Prompt 2.4.1A4 (D-A3-002): only Wi-Fi or Ethernet satisfies Wi-Fi Only; an unknown connection is not taken for
  // Wi-Fi (until 5.1.11 only mobile data was held, so Windows, which never reported a type, always synced).
  if (policy.wifiOnly && connType !== 'wifi' && connType !== 'ethernet') {
    const kind = (connType && WIFI_ONLY_KINDS.includes(connType) ? connType : 'unknown') as NetworkKind;
    const hold = wifiOnlyHold({ kind, status: kind === 'unknown' ? 'unknown' : 'known' }) ?? 'Waiting for Wi-Fi.';
    return {
      allowed: false,
      reason: `Deferred — ${hold.replace(/.$/, '')} (Wi-Fi Only sync policy). Sync Now still syncs.`,
      deferMs: 30_000,
    };
  }

  if (policy.chargingOnly && charging === false) {
    return {
      allowed: false,
      reason: 'Deferred — waiting for device power/charging (Charging Only sync policy).',
      deferMs: 30_000,
    };
  }

  if (policy.mode === 'smart') {
    const inactivityMs = Math.max(1000, (policy.inactivityDelaySec ?? 10) * 1000);
    const maxDelayMs = Math.max(inactivityMs, (policy.maxDelaySec ?? 120) * 1000);
    const idleMs = lastActivity > 0 ? Math.max(0, nowMs - lastActivity) : Number.POSITIVE_INFINITY;
    const pendingAgeMs = firstPending ? Math.max(0, nowMs - firstPending) : 0;

    if (idleMs < inactivityMs && pendingAgeMs < maxDelayMs) {
      const waitIdle = inactivityMs - idleMs;
      const waitCap = firstPending ? Math.max(0, maxDelayMs - pendingAgeMs) : waitIdle;
      const deferMs = Math.max(500, Math.min(waitIdle, waitCap));
      return {
        allowed: false,
        reason: `Paused while you are actively working — auto-syncing in ~${Math.ceil(deferMs / 1000)}s of inactivity.`,
        deferMs,
      };
    }
  }

  if (policy.mode === 'scheduled') {
    const intervalMs = Math.max(60_000, (policy.scheduledIntervalMin ?? 15) * 60_000);
    if (opts.lastSyncAtMs && nowMs - opts.lastSyncAtMs < intervalMs) {
      const deferMs = intervalMs - (nowMs - opts.lastSyncAtMs);
      return {
        allowed: false,
        reason: `Scheduled sync every ${policy.scheduledIntervalMin}m — next sync in ~${Math.ceil(deferMs / 60_000)}m.`,
        deferMs,
      };
    }
  }

  return { allowed: true };
}

function emitSyncState(patch: Partial<SyncStateSnapshot>) {
  if (Object.entries(patch).every(([key, value]) => Object.is(currentState[key as keyof SyncStateSnapshot], value))) return;
  currentState = { ...currentState, ...patch };
  for (const fn of syncListeners) { try { fn(currentState); } catch (error) { console.error("Sync listener failed", error); } }
}

export function subscribeSyncState(fn: SyncListener): () => void {
  syncListeners.add(fn);
  fn(currentState);
  return () => syncListeners.delete(fn);
}

export function getSyncState(): SyncStateSnapshot {
  return currentState;
}

function buildAuthHeaders(token?: string | null, extra: Record<string, string> = {}): Record<string, string> {
  const headers: Record<string, string> = { ...extra };
  if (token && token.trim()) {
    headers.Authorization = `Bearer ${token.trim()}`;
  }
  return headers;
}

/**
 * Recursively extracts every SHA-256 / content-addressed blob hash referenced by a LifeRecord (PD-002).
 */
export function extractReferencedBlobHashes(record: LifeRecord): string[] {
  const hashes = new Set<string>();
  const isHash = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{16,128}$/i.test(v);

  const visit = (obj: unknown, keyHint = ''): void => {
    if (!obj) return;
    if (typeof obj === 'string') {
      if (/^blob:[a-f0-9]{16,128}$/i.test(obj)) hashes.add(obj.slice(5).toLowerCase());
      if (/(blob|hash)/i.test(keyHint) && isHash(obj)) {
        hashes.add(obj.toLowerCase());
      }
      return;
    }
    if (Array.isArray(obj)) {
      for (const item of obj) {
        if (typeof item === 'string' && /(blob|hash)/i.test(keyHint) && isHash(item)) {
          hashes.add(item.toLowerCase());
        } else if (item && typeof item === 'object') {
          visit(item, keyHint);
        }
      }
      return;
    }
    if (typeof obj === 'object') {
      for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
        visit(v, k);
      }
    }
  };

  visit(record.payload);
  return Array.from(hashes);
}

export function normalizeServerUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  let url = trimmed.replace(/\/api(?:\/.*)?$/i, '').replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(url)) {
    const looksLikeTsHttps = /\.ts\.net$/i.test(url) && !url.includes(':');
    url = `${looksLikeTsHttps ? 'https' : 'http'}://${url}`;
  }
  return url;
}

export function validateSyncAddress(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) return '';
  if (/^[a-z][a-z\d+.-]*:\/\//i.test(trimmed) && !/^https?:\/\//i.test(trimmed))
    throw new Error('Use an HTTP or HTTPS server address.');
  const url = normalizeServerUrl(trimmed);
  const parsed = new URL(url);
  if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password || parsed.search || parsed.hash)
    throw new Error('Use an HTTP(S) server address without credentials, query parameters, or fragments.');
  return url;
}

export function describeSyncAddress(address: string): string {
  if (!address || address === 'Same-Origin Docker') return 'Same origin';
  try {
    const host = new URL(address).hostname.toLowerCase();
    const [first, second] = host.split('.').map(Number);
    if (host.endsWith('.ts.net') || (first === 100 && second >= 64 && second <= 127)) return 'Tailscale';
    if (host === 'localhost' || host.endsWith('.local') || first === 10 || first === 127 ||
      (first === 192 && second === 168) || (first === 172 && second >= 16 && second <= 31)) return 'Local network';
    return 'Configured server';
  } catch {
    return 'Server address';
  }
}

export interface ServerTestResult {
  ok: boolean;
  normalizedUrl: string;
  latencyMs: number;
  version?: string;
  revision?: string;
  syncProtocolVersion?: number;
  syncEpoch?: number;
  reachable?: boolean;
  serverId?: string;
  authEnabled?: boolean;
  setupRequired?: boolean;
  recordCount?: number;
  /** 1 when the server answers POST /api/auth/endpoint-proof (5.0.19 and later). */
  endpointProof?: number;
  error?: string;
}

export function formatServerTestResult(result: ServerTestResult): string {
  const address = result.normalizedUrl || 'Same origin';
  if (!result.ok) return `✕ ${address} — ${result.error}`;
  const details = [`${result.latencyMs}ms`];
  if (result.version) details.push(`Planaday ${result.version}`);
  if (result.setupRequired) details.push('Owner setup needed');
  else if (result.authEnabled) details.push('Authentication on');
  if (result.recordCount !== undefined) details.push(`${result.recordCount} records`);
  return `✓ ${address} — Connected (${details.join(' · ')})`;
}

export async function testServerConnection(
  rawUrl: string,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 5500
): Promise<ServerTestResult> {
  const normalizedUrl = normalizeServerUrl(rawUrl);
  const started = Date.now();
  const controller = new AbortController();
  let timerId: ReturnType<typeof setTimeout> | null = null;
  const boundedTimeoutMs = Math.max(400, Math.min(15_000, timeoutMs));
  try {
    const fetchWithSignalFallback = async (): Promise<Response> => {
      try {
        return await fetchImpl(`${normalizedUrl}/api/health`, { signal: controller.signal, credentials: 'omit', redirect: 'error' });
      } catch (err) {
        // Cross-realm AbortSignal mismatch (e.g., jsdom AbortController passed to Node fetch)
        if (!controller.signal.aborted && err instanceof TypeError && /AbortSignal|signal/i.test(err.message)) {
          return await fetchImpl(`${normalizedUrl}/api/health`, { credentials: 'omit', redirect: 'error' });
        }
        throw err;
      }
    };
    const timeout = new Promise<never>((_, reject) => {
      timerId = setTimeout(() => {
        const err = new Error('Connection timed out');
        err.name = 'TimeoutError';
        reject(err);
        controller.abort();
      }, boundedTimeoutMs);
    });
    const res = await Promise.race([fetchWithSignalFallback(), timeout]);
    const contentType = res.headers?.get?.('content-type') ?? 'application/json';
    if (res.status === 503 && contentType.includes('json')) {
      const body = await Promise.race([res.json(), timeout]) as {
        app?: string; ready?: boolean; databaseAvailable?: boolean; storageAvailable?: boolean;
      };
      if (body.app === 'planaday' && body.ready === false) {
        return {
          ok: false, reachable: true, normalizedUrl, latencyMs: Date.now() - started,
          error: body.databaseAvailable === false ? 'Planaday is reachable. Its database is unavailable.'
            : body.storageAvailable === false ? 'Planaday is reachable. Its attachment storage is unavailable.'
            : 'Planaday is reachable and is still getting ready.',
        };
      }
    }
    if (!res.ok) {
      return {
        ok: false,
        normalizedUrl,
        latencyMs: Date.now() - started,
        error: `Server responded with HTTP ${res.status}. Include the configured server port (e.g., http://planner.example:3000).`,
      };
    }
    if (contentType && !contentType.includes('json')) {
      return {
        ok: false,
        normalizedUrl,
        latencyMs: Date.now() - started,
        error: 'Target returned HTML instead of Planaday Sync API — check that you included port :3000 (not Dockge port 5001).',
      };
    }
    const json = (await Promise.race([res.json(), timeout])) as {
      ok?: boolean;
      app?: string;
      legacyApp?: string;
      version?: string;
      revision?: string;
      syncProtocolVersion?: number;
      syncEpoch?: number;
      serverId?: string;
      authEnabled?: boolean;
      setupRequired?: boolean;
      recordCount?: number;
      endpointProof?: number;
    };
    const isPlanaday = json.app === 'planaday' || json.app === 'dayplana' || json.legacyApp === 'dayplana';
    if (!json.ok || !isPlanaday) {
      return {
        ok: false,
        normalizedUrl,
        latencyMs: Date.now() - started,
        error: 'Reached a server, but it is not a Planaday Sync Server.',
      };
    }
    return {
      ok: true,
      reachable: true,
      normalizedUrl,
      latencyMs: Date.now() - started,
      version: json.version,
      revision: json.revision,
      syncProtocolVersion: json.syncProtocolVersion,
      syncEpoch: json.syncEpoch,
      serverId: json.serverId,
      authEnabled: json.authEnabled,
      setupRequired: json.setupRequired,
      recordCount: json.recordCount,
      endpointProof: typeof json.endpointProof === 'number' ? json.endpointProof : undefined,
    };
  } catch (err) {
    return {
      ok: false,
      normalizedUrl,
      latencyMs: Date.now() - started,
      error:
        err instanceof Error && err.name === 'TimeoutError'
          ? 'Connection timed out — if away from home Wi-Fi, use your Docker host Tailscale URL (http://100.x.y.z:3000).'
          : `Could not reach ${normalizedUrl || 'same-origin server'} — verify Docker is running and use http://LAN_IP:3000 or Tailscale http://100.x.y.z:3000.`,
    };
  } finally {
    if (timerId) clearTimeout(timerId);
  }
}

export async function prepareSyncAddressChange(
  settings: AppSettings,
  primaryInput: string,
  fallbackInput: string,
  options: { extra?: SyncFallbackEndpoint[]; fetchImpl?: typeof fetch } = {},
): Promise<{ patch: Partial<AppSettings>; checks: ServerTestResult[] }> {
  const primary = validateSyncAddress(primaryInput);
  let fallback = validateSyncAddress(fallbackInput);
  let extra = options.extra?.map(endpoint => ({ ...endpoint, url: validateSyncAddress(endpoint.url) })).filter(endpoint => endpoint.url);
  const previous = normalizeServerUrl(settings.syncServerUrl);
  const primaryChanged = primary !== previous;
  const enabledTargets = getCandidateServerBases({ ...settings, syncServerUrl: primary, syncFallbackUrl: fallback,
    syncFallbackEndpoints: extra ?? settings.syncFallbackEndpoints });
  const targets = [...new Set([
    ...enabledTargets,
    ...(extra ?? []).filter(endpoint => !endpoint.enabled).map(endpoint => endpoint.url),
  ])];
  const checks = await Promise.all((targets.length ? targets : ['']).map(url => testServerConnection(url, options.fetchImpl)));
  const primaryId = checks.find(check => check.normalizedUrl === primary && check.ok)?.serverId;
  const expected = settings.signedInServerId ?? (!primaryChanged ? settings.lastSyncServerId : undefined) ??
    primaryId ?? checks.find(check => check.ok && check.serverId)?.serverId;
  if (settings.signedInServerId && primaryChanged && primaryId !== settings.signedInServerId)
    throw new Error('The new primary address must verify as your signed-in Planaday server. Existing settings were kept.');
  if (expected && checks.some(check => check.normalizedUrl !== primary && enabledTargets.includes(check.normalizedUrl) &&
    check.ok && check.serverId && check.serverId !== expected))
    throw new Error('The fallback belongs to a different Planaday server. Existing addresses and sign-in were kept.');
  const boundId = settings.signedInServerId ?? settings.lastSyncServerId;
  const sameServer = Boolean(primaryId && primaryId === boundId);
  if (primaryChanged && sameServer && previous) {
    if (!fallback || fallback === primary) fallback = previous;
    else if (fallback !== previous) {
      const alternates = extra ?? settings.syncFallbackEndpoints ?? [];
      if (!alternates.some(endpoint => normalizeServerUrl(endpoint.url) === previous)) {
        extra = [...alternates, { url: previous, enabled: true }];
      }
    }
  }
  return {
    patch: {
      operatingMode: 'docker-sync',
      syncServerUrl: primaryChanged ? primary : settings.syncServerUrl,
      syncFallbackUrl: fallback,
      ...(extra === undefined ? {} : { syncFallbackEndpoints: extra }),
      ...(!primaryChanged || sameServer ? {} : { syncAuthToken: '' }),
    },
    checks,
  };
}

export async function fetchServerStorageInfo(fetchImpl: typeof fetch = fetch): Promise<ServerStorageInfo | null> {
  const settings = await getOrInitSettings();
  const storageProfile = getServiceProfile(settings, 'planaday_storage');
  const candidates = getCandidateServerBases(settings);
  const headers = buildAuthHeaders(settings.syncAuthToken);
  for await (const base of authorizedSyncBases(settings, candidates, fetchImpl)) {
    const started = Date.now();
    try {
      const res = await fetchImpl(`${base}/api/storage/info`, { headers, redirect: 'error' });
      if (res.ok) {
        const json = (await res.json()) as ServerStorageInfo;
        if (json.ok) {
          if (storageProfile) {
            connectionManager.recordRequestSuccess(storageProfile, base, {
              latencyMs: Date.now() - started,
              authVerified: Boolean(settings.syncAuthToken),
              identity: json.serverId,
            });
          }
          return json;
        }
      }
      if (storageProfile && (res.status === 401 || res.status === 403)) {
        connectionManager.recordRequestFailure(storageProfile, base, { reason: `HTTP ${res.status}`, authRequired: true });
      }
    } catch (err) {
      if (storageProfile) {
        connectionManager.recordRequestFailure(storageProfile, base, {
          reason: err instanceof Error ? err.message : 'Storage info request failed',
        });
      }
    }
  }
  return null;
}

export async function triggerServerSqliteBackup(
  fetchImpl: typeof fetch = fetch
): Promise<{ ok: boolean; filePath?: string; sizeBytes?: number; error?: string }> {
  const settings = await getOrInitSettings();
  const storageProfile = getServiceProfile(settings, 'planaday_storage');
  const candidates = getCandidateServerBases(settings);
  const headers = buildAuthHeaders(settings.syncAuthToken);
  for await (const base of authorizedSyncBases(settings, candidates, fetchImpl)) {
    const started = Date.now();
    try {
      const res = await fetchImpl(`${base}/api/storage/backup`, { method: 'POST', headers, redirect: 'error' });
      const json = (await res.json()) as { ok?: boolean; filePath?: string; sizeBytes?: number; error?: string };
      if (res.ok && json.ok) {
        if (storageProfile) {
          connectionManager.recordRequestSuccess(storageProfile, base, {
            latencyMs: Date.now() - started,
            authVerified: Boolean(settings.syncAuthToken),
          });
        }
        return { ok: true, filePath: json.filePath, sizeBytes: json.sizeBytes };
      }
      if (storageProfile && (res.status === 401 || res.status === 403)) {
        connectionManager.recordRequestFailure(storageProfile, base, { reason: json.error || `HTTP ${res.status}`, authRequired: true });
      }
      return { ok: false, error: json.error || `HTTP ${res.status}` };
    } catch (err) {
      if (storageProfile) {
        connectionManager.recordRequestFailure(storageProfile, base, {
          reason: err instanceof Error ? err.message : 'Server backup request failed',
        });
      }
    }
  }
  return { ok: false, error: 'Could not reach Planaday sync server.' };
}

export type SyncConnectionSettings = Pick<AppSettings, 'operatingMode' | 'syncServerUrl' | 'syncFallbackUrl' |
  'syncFallbackEndpoints' | 'syncAuthToken' | 'signedInServerId' | 'lastSyncServerId'> & {
  syncEndpointProofServerIds?: string[];
  connectionManagerConfig?: ConnectionManagerConfig;
};

export function getCandidateServerBases(
  settings: Pick<SyncConnectionSettings, 'syncServerUrl' | 'syncFallbackUrl' | 'syncFallbackEndpoints' | 'connectionManagerConfig'>
): string[] {
  const profile = getServiceProfile(settings, 'planaday_sync');
  if (profile && profile.endpoints.length > 0) {
    const sorted = sortServiceEndpoints(profile, { includeDisabled: false, includeQuarantined: false });
    const urls = sorted.map((ep) => ep.url);
    if (urls.length > 0) return [...new Set(urls)];
  }
  const runtime = detectRuntimePlatform();
  const primary = normalizeServerUrl(settings.syncServerUrl);
  const list: string[] = [];

  if (primary) list.push(primary);
  else if (runtime.platform === 'web-pwa') list.push('');

  const alternates = [settings.syncFallbackUrl, ...(settings.syncFallbackEndpoints ?? [])
    .filter(endpoint => endpoint.enabled).map(endpoint => endpoint.url)];
  return [...new Set([...list, ...alternates.map(normalizeServerUrl).filter(Boolean)])];
}

// ------------------------------------------------------------------ Endpoint verification (independent 1.10 review)

export type SyncEndpointCheck =
  | { ok: true; serverId: string; proven: boolean; latencyMs: number }
  | { ok: false; error: string; identityMismatch?: boolean; authRequired?: boolean; serverUnavailable?: boolean };

/** A successful check stands for one network epoch, and at most this long within it. */
const SYNC_ENDPOINT_CHECK_TTL_MS = 10 * 60_000;
const syncEndpointChecks = new Map<string, {
  key: string; epoch: number; fetchImpl: typeof fetch; at: number; promise: Promise<SyncEndpointCheck>;
}>();
/** Server IDs proved during this session, before the settings write lands. */
const sessionProvenServerIds = new Set<string>();

export function forgetSyncEndpointCheck(base?: string): void {
  if (base === undefined) syncEndpointChecks.clear();
  else syncEndpointChecks.delete(base);
}

export function resetSyncEndpointVerificationForTests(): void {
  syncEndpointChecks.clear();
  sessionProvenServerIds.clear();
}

/** Strict: only an explicit HTTP 401/403 or a sign-in instruction is an authentication failure. */
export function isSyncAuthError(message: string): boolean {
  return /\bHTTP (401|403)\b/.test(message) || /^Sign in again\b/.test(message) || /\bdevice revoked\b/i.test(message);
}

async function rememberProvenServer(serverId: string): Promise<void> {
  if (sessionProvenServerIds.has(serverId)) return;
  sessionProvenServerIds.add(serverId);
  try {
    const latest = await getOrInitSettings();
    const known = latest.syncEndpointProofServerIds ?? [];
    if (!known.includes(serverId)) await updateSettings({ syncEndpointProofServerIds: [...known, serverId].slice(-20) });
  } catch {
    // The in-memory set still protects this session.
  }
}

async function runSyncEndpointCheck(
  base: string,
  o: { token: string; expected?: string; isPrimary: boolean; stickyIds: readonly string[]; fetchImpl: typeof fetch; timeoutMs: number }
): Promise<SyncEndpointCheck> {
  const health = await testServerConnection(base, o.fetchImpl, o.timeoutMs);
  if (!health.ok) {
    return { ok: false, error: health.error || 'Health check failed', serverUnavailable: Boolean(health.reachable) };
  }
  const serverId = health.serverId;
  if (!serverId) return { ok: false, error: 'The address answered without a Planaday server identity. Credentials were not sent.' };
  if (o.expected && serverId !== o.expected) {
    return { ok: false, identityMismatch: true, error: 'Endpoint responded with a different Planaday server identity. Credentials were not sent.' };
  }
  if (!o.token) return { ok: true, serverId, proven: false, latencyMs: health.latencyMs };
  // Once a server has proved itself, or advertises the proof, a missing or wrong proof is impersonation.
  const proofRequired = health.endpointProof === 1 || o.stickyIds.includes(serverId) || sessionProvenServerIds.has(serverId);
  const outcome = await requestEndpointProof(base, o.token, serverId, o.fetchImpl, o.timeoutMs);
  if (outcome === 'proven') {
    void rememberProvenServer(serverId);
    return { ok: true, serverId, proven: true, latencyMs: health.latencyMs };
  }
  if (outcome === 'unsupported' && !proofRequired) {
    // Servers before 5.0.19 cannot prove possession. Keep the earlier rule for them: the signed-in server ID,
    // or the primary address the owner entered.
    if (o.expected || o.isPrimary) return { ok: true, serverId, proven: false, latencyMs: health.latencyMs };
    return { ok: false, error: 'This address could not be verified as your Planaday server. Credentials were not sent.' };
  }
  if (outcome === 'unsupported' || outcome === 'invalid') {
    return { ok: false, identityMismatch: true, error: 'This address did not prove it is your Planaday server. Credentials were not sent.' };
  }
  if (outcome === 'rejected') {
    return { ok: false, authRequired: true, error: 'This server does not accept this device sign-in (HTTP 401). Sign in again.' };
  }
  return { ok: false, error: 'The identity check did not complete. Credentials were not sent.' };
}

/** Single-flight, per-epoch verification of one base. Concurrent callers share one probe. */
function checkSyncEndpoint(
  base: string,
  settings: SyncConnectionSettings,
  expected: string | undefined,
  isPrimary: boolean,
  fetchImpl: typeof fetch,
  timeoutMs: number
): Promise<SyncEndpointCheck> {
  const token = (settings.syncAuthToken || '').trim();
  const epoch = connectionManager.getNetworkEpoch();
  const key = `${expected ?? ''}|${isPrimary ? 'p' : 'a'}|${token ? endpointProofTokenHash(token) : ''}`;
  const existing = syncEndpointChecks.get(base);
  if (existing && existing.epoch === epoch && existing.key === key && existing.fetchImpl === fetchImpl &&
      Date.now() - existing.at < SYNC_ENDPOINT_CHECK_TTL_MS) {
    return existing.promise;
  }
  const entry = {
    key, epoch, fetchImpl, at: Date.now(),
    promise: runSyncEndpointCheck(base, {
      token, expected, isPrimary, fetchImpl, timeoutMs, stickyIds: settings.syncEndpointProofServerIds ?? [],
    }).catch((err): SyncEndpointCheck => ({ ok: false, error: err instanceof Error ? err.message : 'Identity check failed' })),
  };
  syncEndpointChecks.set(base, entry);
  void entry.promise.then((result) => {
    // Failures are not cached beyond the in-flight probe, so the next attempt checks again.
    if (!result.ok && syncEndpointChecks.get(base) === entry) syncEndpointChecks.delete(base);
  });
  return entry.promise;
}

function expectedServerFor(settings: SyncConnectionSettings, base: string): { expected?: string; isPrimary: boolean } {
  const isPrimary = base === normalizeServerUrl(settings.syncServerUrl);
  const token = (settings.syncAuthToken || '').trim();
  // With a token, a device bound only by an earlier sync (not a sign-in) keeps the earlier rule for its entered
  // primary address and needs a proof there instead of a server-ID match. Every other address must match the bound
  // server, and with a token it must also prove possession (servers before 5.0.19: the server-ID match only).
  const expected = token
    ? settings.signedInServerId ?? (isPrimary ? undefined : settings.lastSyncServerId)
    : settings.signedInServerId ?? settings.lastSyncServerId;
  return { expected, isPrimary };
}

/**
 * Runs the same identity check that sync uses, now, without the per-network cache. Used by the connection settings
 * "Test" action. Sends no token; never changes the active route.
 */
export async function verifySyncEndpointNow(
  settings: SyncConnectionSettings,
  base: string,
  fetchImpl: typeof fetch = fetch
): Promise<SyncEndpointCheck> {
  const normalized = normalizeServerUrl(base);
  forgetSyncEndpointCheck(normalized);
  const { expected, isPrimary } = expectedServerFor(settings, normalized);
  const profile = getServiceProfile(settings, 'planaday_sync');
  return checkSyncEndpoint(normalized, settings, expected, isPrimary, fetchImpl,
    profile?.probeTimeoutMs ?? DEFAULT_CONNECTION_TIMEOUTS.probeTimeoutMs);
}

async function* authorizedSyncBases(settings: SyncConnectionSettings, candidates: string[], fetchImpl: typeof fetch) {
  const primary = normalizeServerUrl(settings.syncServerUrl);
  const token = (settings.syncAuthToken || '').trim();
  const syncProfile = getServiceProfile(settings, 'planaday_sync');
  if (syncProfile) {
    connectionManager.syncFetchContext('planaday_sync', syncProfile, fetchImpl);
  }
  const eligibleCandidates = candidates.filter((base) => !connectionManager.isEndpointQuarantined('planaday_sync', base));
  if (!eligibleCandidates.length) return;
  const probeTimeoutMs = syncProfile?.probeTimeoutMs ?? DEFAULT_CONNECTION_TIMEOUTS.probeTimeoutMs;

  const verify = async (base: string): Promise<string | null> => {
    // Without a token there is nothing to prove possession of. An unsigned device keeps the earlier behaviour and
    // uses the primary address the owner entered (open servers and same-origin web installs).
    if (!token && !settings.signedInServerId && base === primary) return base;
    const { expected, isPrimary } = expectedServerFor(settings, base);
    const check = await checkSyncEndpoint(base, settings, expected, isPrimary, fetchImpl, probeTimeoutMs);
    if (check.ok) {
      if (syncProfile) connectionManager.recordProbeHealth(syncProfile, base, { ok: true, latencyMs: check.latencyMs });
      return base;
    }
    if (check.identityMismatch) {
      connectionManager.quarantineRuntimeEndpoint('planaday_sync', base, check.error, 'planaday_sync');
      return null;
    }
    if (syncProfile) {
      connectionManager.recordRequestFailure(syncProfile, base, {
        reason: check.error,
        authRequired: check.authRequired,
        serverUnavailable: check.serverUnavailable,
      });
    }
    return null;
  };

  // The cached route for this network goes first. It is still verified, which costs nothing when it was already
  // verified in this network epoch.
  const cached = syncProfile ? connectionManager.getCachedRouteForService(syncProfile, { fetchIdentity: fetchImpl }) : null;
  const useCached = Boolean(cached && eligibleCandidates.includes(cached.url) && !cached.shouldCheckHigherPriority);
  if (useCached && cached) {
    const verified = await verify(cached.url);
    if (verified !== null) yield verified;
  }
  const remainingCandidates = useCached && cached ? eligibleCandidates.filter((b) => b !== cached.url) : eligibleCandidates;
  if (!remainingCandidates.length) return;

  const probes = remainingCandidates.map((base) => verify(base));
  // Start fallback verification immediately. Prefer the top-priority endpoint when it responds promptly.
  let preferenceTimer: ReturnType<typeof setTimeout> | undefined;
  const first = await Promise.race([
    probes[0] ?? Promise.resolve(null),
    new Promise<null>(resolve => { preferenceTimer = setTimeout(() => resolve(null), DEFAULT_CONNECTION_TIMEOUTS.primaryPreferenceMs); }),
  ]);
  if (preferenceTimer) clearTimeout(preferenceTimer);
  if (first !== null) yield first;
  const pending = new Map(probes.map((probe, index) => [index, probe.then(base => ({ base, index }))]));
  if (first !== null) pending.delete(0);
  while (pending.size) {
    const { base, index } = await Promise.race(pending.values());
    pending.delete(index);
    if (base !== null) yield base;
  }
}

export async function selectStoredSyncEndpoint(settings: SyncConnectionSettings, fetchImpl: typeof fetch = fetch): Promise<string | null> {
  const candidates = getCandidateServerBases(settings);
  for await (const base of authorizedSyncBases(settings, candidates, fetchImpl)) return base;
  return null;
}

export async function resolveSyncAuthenticationBase(settings: SyncConnectionSettings, fetchImpl: typeof fetch = fetch): Promise<string> {
  const expected = settings.signedInServerId ?? settings.lastSyncServerId;
  // No token and no known server: first sign-in or pairing goes to the address the owner entered.
  if (!expected && !(settings.syncAuthToken || '').trim()) return normalizeServerUrl(settings.syncServerUrl);
  const base = await selectStoredSyncEndpoint(expected ? { ...settings, signedInServerId: expected } : settings, fetchImpl);
  if (base === null) throw new Error('No saved address could be verified for this Planaday server.');
  return base;
}

export async function resolvePlanadayProxyConnection(settings: SyncConnectionSettings | null | undefined, fetchImpl: typeof fetch) {
  if (settings?.operatingMode !== 'docker-sync') return null;
  const base = await selectStoredSyncEndpoint(settings, fetchImpl);
  return base === null ? null : { base, headers: buildAuthHeaders(settings.syncAuthToken, { 'Content-Type': 'application/json' }) };
}

function restartSseStreamForActiveBase(base: string, settings: AppSettings, policy: SyncPolicyConfig): void {
  if (!daemonRunning || typeof window === 'undefined' || policy.mode === 'manual' || typeof TextDecoderStream === 'undefined') {
    return;
  }
  if (eventStream && activeSseBase === base) return;
  if (eventStream) {
    eventStream.abort();
    eventStream = null;
  }
  activeSseBase = base;
  eventStream = new AbortController();
  void listenForSyncChanges(base, settings, eventStream.signal, () => {
    const delay = policy.mode === 'continuous' ? 350 : Math.max(2000, (policy.inactivityDelaySec ?? 10) * 1000);
    scheduleDebouncedSync(delay);
  });
}

function stopSseStream(): void {
  if (eventStream) {
    eventStream.abort();
    eventStream = null;
  }
  activeSseBase = null;
}

/** The event stream reconnects with the token, so every reconnect needs a base verified on the current network. */
async function sseBaseStillTrusted(base: string, settings: AppSettings): Promise<boolean> {
  const latest = await getOrInitSettings();
  if (latest.operatingMode !== 'docker-sync' || (latest.syncAuthToken ?? '') !== (settings.syncAuthToken ?? '')) return false;
  for await (const verified of authorizedSyncBases(latest, [base], fetch)) return verified === base;
  return false;
}

async function listenForSyncChanges(base: string, settings: AppSettings, signal: AbortSignal, onUpdate: () => void) {
  while (!signal.aborted) {
    if (!(await sseBaseStillTrusted(base, settings).catch(() => false))) {
      if (!signal.aborted && activeSseBase === base) stopSseStream();
      return;
    }
    if (signal.aborted) return;
    try {
      const response = await fetch(`${base}/api/sync/events?deviceId=${encodeURIComponent(settings.deviceId)}`, {
        headers: buildAuthHeaders(settings.syncAuthToken, { Accept: 'text/event-stream' }),
        credentials: 'omit', cache: 'no-store', redirect: 'error', signal,
      });
      if (response.status === 401 || response.status === 403) return;
      if (response.ok && response.body) {
        const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
        let buffer = '';
        try {
          while (!signal.aborted) {
            const { done, value } = await reader.read();
            if (done) break;
            buffer += value;
            let end: number;
            while ((end = buffer.indexOf('\n\n')) !== -1) {
              const event = buffer.slice(0, end);
              buffer = buffer.slice(end + 2);
              if (event.startsWith('event: sync-update\n')) onUpdate();
            }
            if (buffer.length > 8192) break;
          }
        } finally {
          await reader.cancel().catch(() => undefined);
          reader.releaseLock();
        }
      }
    } catch { /* Connection losses are retried. Polling continues independently. */ }
    if (!signal.aborted) await new Promise(resolve => setTimeout(resolve, 4000));
  }
}

/**
 * Field-level non-overlapping record merger (Section 15.05).
 */
export function mergeRecordsSafely(
  local: LifeRecord,
  remote: LifeRecord
): { merged: LifeRecord; hasConflict: boolean } {
  if (local.type === 'music_artist_credit' && remote.type === 'music_artist_credit' && !local.deletedAt && !remote.deletedAt) {
    const a = readArtistCreditRecord(local.payload);
    const b = readArtistCreditRecord(remote.payload);
    if (a && b) {
      const winner = compareArtistCreditChanges(a, b) > 0 ? local : remote;
      return { merged: { ...winner, rev: Math.max(local.rev, remote.rev) }, hasConflict: false };
    }
  }
  if (local.deviceId === remote.deviceId) {
    return { merged: remote.rev >= local.rev ? remote : local, hasConflict: false };
  }
  if (local.type === 'music_artwork_override' && remote.type === 'music_artwork_override') {
    return mergeMusicArtworkOverrideRecords(local, remote);
  }

  const localFields = local.fieldUpdatedAt ?? {};
  const remoteFields = remote.fieldUpdatedAt ?? {};

  const localPayload = (local.payload ?? {}) as Record<string, unknown>;
  const remotePayload = (remote.payload ?? {}) as Record<string, unknown>;
  const textKeys = ['content', 'narrative', 'dailyNotes', 'notes'];
  let textConflict = false;
  for (const tk of textKeys) {
    if (
      typeof localPayload[tk] === 'string' &&
      typeof remotePayload[tk] === 'string' &&
      localPayload[tk] !== remotePayload[tk] &&
      true
    ) {
      textConflict = true;
    }
  }

  const merged: LifeRecord = structuredClone(local);
  const topKeys: Array<keyof LifeRecord> = [
    'title',
    'status',
    'deletedAt',
    'dueDate',
    'doDate',
    'priority',
    'estimateMin',
    'energy',
    'category',
    'color',
    'assigneeId',
    'ownerProfileId',
    'sharedWithAll',
    'sharedWithProfileIds',
    'isImportant',
    'tags',
    'links',
    'recurrence',
  ];

  for (const k of topKeys) {
    const lTs = localFields[k];
    const rTs = remoteFields[k];
    const remoteWins =
      lTs && rTs
        ? rTs > lTs
        : rTs && !lTs
          ? true
          : lTs && !rTs
            ? false
            : remote.updatedAt > local.updatedAt;
    if (remoteWins) {
      (merged as unknown as Record<string, unknown>)[k] = structuredClone(remote[k]);
    }
  }

  const mergedPayload: Record<string, unknown> = { ...localPayload };
  for (const [pk, rv] of Object.entries(remotePayload)) {
    if (!(pk in localPayload) || localPayload[pk] === undefined || localPayload[pk] === null) {
      mergedPayload[pk] = structuredClone(rv);
    } else if (JSON.stringify(localPayload[pk]) !== JSON.stringify(rv)) {
      if (remote.updatedAt > local.updatedAt && !textKeys.includes(pk)) {
        mergedPayload[pk] = structuredClone(rv);
      }
    }
  }
  if (local.type === 'alarm') keepAlarmCancellation(local, remote, merged, mergedPayload);
  merged.payload = mergedPayload;
  merged.fieldUpdatedAt = { ...localFields };
  for (const [key, stamp] of Object.entries(remoteFields)) {
    if (!merged.fieldUpdatedAt[key] || stamp > merged.fieldUpdatedAt[key]) merged.fieldUpdatedAt[key] = stamp;
  }
  merged.rev = Math.max(local.rev, remote.rev) + 1;
  merged.updatedAt = new Date().toISOString();

  // Prompt 2.4-F1: mixed-version sync preservation for Chores multi-unit recurrence & snooze override.
  // If an older pre-5.1.6 client sent a newer `updatedAt` without changing `intervalDays` (and lacking
  // `intervalUnit`/`intervalValue`/`snoozeMode`), preserve the 5.1.6+ unit & snooze metadata cleanly.
  if (local.type === 'chore') {
    const localHasNonDays = typeof localPayload.intervalUnit === 'string' && localPayload.intervalUnit !== 'days';
    const remoteHasUnit = typeof remotePayload.intervalUnit === 'string';
    if (localHasNonDays && !remoteHasUnit && localPayload.intervalDays === remotePayload.intervalDays) {
      mergedPayload.intervalUnit = localPayload.intervalUnit;
      mergedPayload.intervalValue = localPayload.intervalValue;
      if (localPayload.recurrenceAnchorDay !== undefined) mergedPayload.recurrenceAnchorDay = localPayload.recurrenceAnchorDay;
    }
    const remoteHasNonDays = typeof remotePayload.intervalUnit === 'string' && remotePayload.intervalUnit !== 'days';
    const localHasAnyUnit = typeof localPayload.intervalUnit === 'string';
    if (remoteHasNonDays && !localHasAnyUnit && localPayload.intervalDays === remotePayload.intervalDays) {
      mergedPayload.intervalUnit = remotePayload.intervalUnit;
      mergedPayload.intervalValue = remotePayload.intervalValue;
      if (remotePayload.recurrenceAnchorDay !== undefined) mergedPayload.recurrenceAnchorDay = remotePayload.recurrenceAnchorDay;
    }
    if (localPayload.snoozeMode === 'custom' && remotePayload.snoozeMode === undefined) {
      mergedPayload.snoozeMode = localPayload.snoozeMode;
      mergedPayload.snoozeValue = localPayload.snoozeValue;
      mergedPayload.snoozeUnit = localPayload.snoozeUnit;
    } else if (remotePayload.snoozeMode === 'custom' && localPayload.snoozeMode === undefined) {
      mergedPayload.snoozeMode = remotePayload.snoozeMode;
      mergedPayload.snoozeValue = remotePayload.snoozeValue;
      mergedPayload.snoozeUnit = remotePayload.snoozeUnit;
    }
    if (localPayload.lastSnoozeRequestId && localPayload.lastSnoozeRequestId === remotePayload.lastSnoozeRequestId) {
      mergedPayload.snoozedUntil = remote.updatedAt > local.updatedAt ? remotePayload.snoozedUntil : localPayload.snoozedUntil;
    }
  }

  // Merge chore completions with deletion tombstones (Problem A) and recurring occurrence conflict detection
  // (Problem B) so offline edits never resurrect deleted completions or duplicate the same scheduled occurrence.
  let choreOccurrenceConflict = false;
  if (local.type === 'chore' && Array.isArray(localPayload.completions) && Array.isArray(remotePayload.completions)) {
    const localComps = localPayload.completions as ChoreCompletionEntry[];
    const remoteComps = remotePayload.completions as ChoreCompletionEntry[];
    const mergedDeleted = mergeChoreDeletedCompletions(
      Array.isArray(localPayload.deletedCompletions) ? (localPayload.deletedCompletions as ChoreDeletedCompletionEntry[]) : undefined,
      Array.isArray(remotePayload.deletedCompletions) ? (remotePayload.deletedCompletions as ChoreDeletedCompletionEntry[]) : undefined
    );
    const deletedIds = new Set(mergedDeleted.map(d => d.id));
    const { completions: combined, occurrenceConflicts } = mergeChoreCompletionListsDetailed(
      localComps,
      remoteComps,
      remote.updatedAt > local.updatedAt,
      mergedDeleted
    );
    choreOccurrenceConflict = occurrenceConflicts.length > 0;
    const mergedChoreBase = merged.payload as unknown as ChorePayload;
    const preMergeLatest = latestCompletion([...localComps, ...remoteComps]);
    const removedAnchorDueDate =
      preMergeLatest && deletedIds.has(preMergeLatest.id)
        ? (preMergeLatest.scheduledDueDate ?? null)
        : null;
    merged.payload = reanchorMergedChore(
      {
        ...mergedChoreBase,
        completions: combined,
        ...(mergedDeleted.length ? { deletedCompletions: mergedDeleted } : {}),
      },
      removedAnchorDueDate
    ) as unknown as LifeRecord['payload'];
  }

  return { merged, hasConflict: textConflict || choreOccurrenceConflict };
}

interface SyncPassResult {
  seq: number;
  serverId?: string;
  syncEpoch?: number;
  pushedCount: number;
  failedUploads: BlobTransferReceipt[];
  failedDownloads: BlobTransferReceipt[];
  verifiedReceipts: BlobTransferReceipt[];
  reboundReplacementServer: boolean;
  yieldedBlobTransfers: number;
}

async function collectReferencedBlobHashes(workspaceIds: string[], includeDeleted: boolean): Promise<Set<string>> {
  const records = workspaceIds.length ? db.records.where('workspaceId').anyOf(workspaceIds) : db.records.toCollection();
  const hashes = new Set<string>();
  await records.each(record => {
    if (!includeDeleted && record.deletedAt) return;
    for (const hash of extractReferencedBlobHashes(record)) hashes.add(hash);
  });
  return hashes;
}

async function selectedBlobHashes(policy?: Partial<SyncPolicyConfig>): Promise<Set<string> | null> {
  const workspaceIds = policy?.selectiveWorkspaceIds ?? [];
  return workspaceIds.length ? collectReferencedBlobHashes(workspaceIds, true) : null;
}

async function uploadUnsyncedBlobs(
  base: string,
  authToken: string | undefined,
  fetchImpl: typeof fetch,
  allowYieldOnActivity = false,
  scopeHashes: Set<string> | null = null
): Promise<{ verified: BlobTransferReceipt[]; failed: BlobTransferReceipt[]; yielded: number }> {
  const verified: BlobTransferReceipt[] = [];
  const failed: BlobTransferReceipt[] = [];
  let yielded = 0;
  // Keep the queue as keys. Large attachments are read individually just before upload.
  const unsyncedHashes = await db.blobs
    .filter(b => !b.synced && (!scopeHashes || scopeHashes.has(b.hash.toLowerCase())))
    .primaryKeys();

  // Attribute each uploaded blob to its referencing record's workspace (required for allowedWorkspaces ACLs)
  const hashToWorkspace = new Map<string, string>();
  if (unsyncedHashes.length > 0) {
    const unsyncedSet = new Set(unsyncedHashes.map((h) => h.toLowerCase()));
    await db.records.each((record) => {
      if (!record.workspaceId) return;
      for (const h of extractReferencedBlobHashes(record)) {
        const lower = h.toLowerCase();
        if (unsyncedSet.has(lower) && !hashToWorkspace.has(lower)) {
          hashToWorkspace.set(lower, record.workspaceId);
        }
      }
    });
  }

  for (let i = 0; i < unsyncedHashes.length; i++) {
    // §3: Deprioritize/yield non-urgent heavy blob uploads if the user resumes active interaction
    if (allowYieldOnActivity && i > 0 && isUserActivelyInteracting(2500)) {
      yielded = unsyncedHashes.length - i;
      break;
    }
    const hash = unsyncedHashes[i];
    const now = new Date().toISOString();
    try {
      const blobRec = await db.blobs.get(hash);
      if (!blobRec || blobRec.synced) continue;
      const buf = blobRec.data
        ? await blobToArrayBuffer(blobRec.data)
        : blobRec.blob
          ? await blobToArrayBuffer(blobRec.blob)
          : new ArrayBuffer(0);
      const wsId = hashToWorkspace.get(blobRec.hash.toLowerCase());
      const res = await fetchImpl(`${base}/api/blobs/${blobRec.hash}`, {
        method: 'PUT',
        headers: buildAuthHeaders(authToken, {
          'Content-Type': blobRec.mimeType || 'application/octet-stream',
          'X-Blob-Name': encodeURIComponent(blobRec.name || 'attachment'),
          ...(wsId ? { 'X-Workspace-Id': wsId } : {}),
        }),
        body: buf,
      });
      if (res.ok) {
        await db.transaction('rw', db.blobs, async () => {
          const current = await db.blobs.get(hash);
          // Keep a newer local entry's metadata and avoid recreating a locally removed attachment.
          if (current && !current.synced) await db.blobs.put({ ...current, data: buf, synced: true });
        });
        verified.push({ hash: blobRec.hash, direction: 'upload', status: 'verified', at: now });
      } else {
        failed.push({
          hash: blobRec.hash,
          direction: 'upload',
          status: 'failed',
          error: `Blob upload rejected (HTTP ${res.status})`,
          at: now,
        });
      }
    } catch (err) {
      failed.push({
        hash,
        direction: 'upload',
        status: 'failed',
        error: err instanceof Error ? err.message : 'Blob upload network failure',
        at: now,
      });
    }
  }
  return { verified, failed, yielded };
}

async function downloadMissingReferencedBlobs(
  base: string,
  authToken: string | undefined,
  fetchImpl: typeof fetch,
  allowYieldOnActivity = false,
  workspaceIds: string[] = []
): Promise<{ verified: BlobTransferReceipt[]; failed: BlobTransferReceipt[]; yielded: number }> {
  const verified: BlobTransferReceipt[] = [];
  const failed: BlobTransferReceipt[] = [];
  let yielded = 0;

  const hashList = Array.from(await collectReferencedBlobHashes(workspaceIds, false));
  let downloadedThisPass = 0;
  for (let i = 0; i < hashList.length; i++) {
    const hash = hashList[i];
    const localExisting = await db.blobs.get(hash);
    if (localExisting && (localExisting.data || localExisting.blob)) continue;

    if (allowYieldOnActivity && downloadedThisPass > 0 && isUserActivelyInteracting(2500)) {
      yielded = hashList.length - i;
      break;
    }

    const now = new Date().toISOString();
    try {
      const res = await fetchImpl(`${base}/api/blobs/${hash}`, {
        headers: buildAuthHeaders(authToken),
      });
      if (!res.ok) {
        failed.push({
          hash,
          direction: 'download',
          status: 'failed',
          error: `Attachment download failed (HTTP ${res.status})`,
          at: now,
        });
        continue;
      }
      const ab = await res.arrayBuffer();
      if (hash.length === 64) {
        const computed = await sha256Hex(ab);
        if (computed !== hash.toLowerCase()) {
          failed.push({
            hash,
            direction: 'download',
            status: 'failed',
            error: `Downloaded attachment SHA-256 mismatch (${computed.slice(0, 10)}… != ${hash.slice(0, 10)}…)`,
            at: now,
          });
          continue;
        }
      }
      const mimeType = (res.headers?.get?.('content-type') || 'application/octet-stream').split(';')[0].trim();
      await db.blobs.put({
        hash,
        mimeType,
        name: `attachment-${hash.slice(0, 8)}`,
        size: ab.byteLength,
        data: ab,
        createdAt: now,
        synced: true,
      });
      verified.push({ hash, direction: 'download', status: 'verified', at: now });
      downloadedThisPass++;
    } catch (err) {
      failed.push({
        hash,
        direction: 'download',
        status: 'failed',
        error: err instanceof Error ? err.message : 'Attachment download network error',
        at: now,
      });
    }
  }

  return { verified, failed, yielded };
}

/** Concurrent edits converge on the cancellation. Only an explicit restore or a later use of the switch brings it back. */
function keepAlarmCancellation(local: LifeRecord, remote: LifeRecord, merged: LifeRecord, payload: Record<string, unknown>): void {
  const left = local.payload as Record<string, unknown>;
  const right = remote.payload as Record<string, unknown>;
  if (Boolean(local.deletedAt) !== Boolean(remote.deletedAt)) {
    const removed = (local.deletedAt ?? remote.deletedAt)!;
    const live = local.deletedAt ? right : left;
    const restoredAt = typeof live.restoredAtMs === 'number' ? live.restoredAtMs : 0;
    merged.deletedAt = restoredAt > Date.parse(removed) ? null : removed;
  }
  if ((left.enabled !== false) !== (right.enabled !== false)) {
    const stamp = (value: Record<string, unknown>) => typeof value.enabledChangedAtMs === 'number' ? value.enabledChangedAtMs : 0;
    const winner = stamp(left) === stamp(right) ? (left.enabled === false ? left : right) : stamp(left) > stamp(right) ? left : right;
    payload.enabled = winner.enabled !== false;
    payload.enabledChangedAtMs = winner.enabledChangedAtMs;
    payload.completedAtMs = winner.completedAtMs;
  }
  // Prompt 2.4-F1: merge per-occurrence skips with deterministic LWW-per-key (ties favor skip)
  // so late offline sync never resurrects a skipped alarm occurrence.
  const rev = alarmScheduleRevision(payload);
  const mergedSkips = mergeAlarmSkipState(left, right, rev);
  Object.assign(payload, mergeAlarmOccurrenceFields(left, right));
  if (mergedSkips.skippedOccurrences?.length) payload.skippedOccurrences = mergedSkips.skippedOccurrences;
  else delete payload.skippedOccurrences;
  if (mergedSkips.unskippedOccurrences?.length) payload.unskippedOccurrences = mergedSkips.unskippedOccurrences;
  else delete payload.unskippedOccurrences;
}

/** Prompt 2.0: a restored alarm change held for review is never removed by automatic conflict handling. */
async function deleteReplaceableOps(recordId: string): Promise<void> {
  await db.outbox.where('recordId').equals(recordId).filter(op => !op.alarmRecovery).delete();
}

async function applyRemoteConflict(local: LifeRecord, remote: LifeRecord, deviceId: string): Promise<void> {
  // Prompt 2.0 (KI-114-2): a damaged server copy is never merged automatically. It waits for review beside the local copy.
  const { merged, hasConflict } = recordRenderIssue(remote) || recordRenderIssue(local)
    ? { merged: local, hasConflict: true }
    : mergeRecordsSafely(local, remote);
  if (hasConflict) {
    const prior = await db.syncConflicts.where('recordId').equals(local.id).toArray();
    const existing = prior.find(c => !c.resolved);
    await db.syncConflicts.put({ id: existing?.id ?? createId('conf'), recordId: local.id,
      localRecord: local, remoteRecord: remote, createdAt: existing?.createdAt ?? new Date().toISOString(), resolved: false });
    // Stop automatic retries for this conflict until the user chooses a resolution.
    await deleteReplaceableOps(local.id);
    return;
  }
  const record = { ...merged, deviceId };
  await db.records.put(record);
  await deleteReplaceableOps(local.id);
  await db.outbox.put({ opId: createId('op'), recordId: local.id, operation: 'upsert', record,
    baseRev: remote.rev, createdAt: new Date().toISOString(), attempts: 0 });
}

/** Label of a history entry that keeps a damaged copy received from the server (Prompt 2.0, KI-114-2). */
export const SYNC_INVALID_REVISION_LABEL = 'Sync recovery: damaged incoming copy';

const safeJson = preservedJson;

function toWireOutboxOp(op: OutboxOp) {
  return {
    opId: op.opId,
    recordId: op.recordId,
    operation: op.operation,
    ...(op.record !== undefined ? { record: op.record } : {}),
    baseRev: op.baseRev,
    createdAt: op.createdAt,
    attempts: op.attempts,
  };
}

/**
 * Prompt 1.12: Explicitly approve replaying restored pending offline operations onto the currently
 * bound replacement server (clears `requiresServerConfirmation` and updates `originServerId`).
 */
export async function confirmRestoredOutboxForCurrentServer(): Promise<number> {
  const settings = await getOrInitSettings();
  const targetServerId = settings.signedInServerId ?? settings.lastSyncServerId ?? null;
  // Approval binds the held changes to a specific server identity; without one there is nothing to approve.
  if (!targetServerId) return 0;
  let updated = 0;
  await db.transaction('rw', db.outbox, async () => {
    const ops = await db.outbox.toArray();
    for (const op of ops) {
      if (!op.requiresServerConfirmation || op.alarmRecovery) continue;
      if (settings.signedInUserId && op.originUserId && op.originUserId !== settings.signedInUserId) continue;
      await db.outbox.put({
        ...op,
        originServerId: targetServerId,
        requiresServerConfirmation: false,
        lastError: undefined,
      });
      updated++;
    }
  });
  return updated;
}

/** Prompt 1.12: restored pending operations held until the user approves replay to the current server. */
export async function countOutboxAwaitingServerConfirmation(): Promise<number> {
  return db.outbox.filter(op => Boolean(op.requiresServerConfirmation)).count();
}

async function pushPendingOperations(
  base: string,
  settings: Awaited<ReturnType<typeof getOrInitSettings>>,
  pendingOps: OutboxOp[],
  fetchImpl: typeof fetch
): Promise<{ pushedCount: number; serverId?: string; syncEpoch?: number }> {
  let pushedCount = 0;
  let serverId: string | undefined;
  let syncEpoch: number | undefined;

  for (let offset = 0; offset < pendingOps.length; offset += PUSH_BATCH_SIZE) {
    const chunk = pendingOps.slice(offset, offset + PUSH_BATCH_SIZE);
    const pushRes = await fetchImpl(`${base}/api/sync/push`, {
      method: 'POST',
      headers: buildAuthHeaders(settings.syncAuthToken, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        deviceId: settings.deviceId,
        operations: chunk.map(toWireOutboxOp),
      }),
    });
    if (!pushRes.ok) {
      throw new Error(`Sync push failed (HTTP ${pushRes.status})`);
    }
    const ct = pushRes.headers?.get?.('content-type') ?? 'application/json';
    if (ct && !ct.includes('json')) {
      throw new Error('Server returned HTML instead of Sync API JSON — verify port :3000');
    }
    const pushJson = (await pushRes.json()) as {
      acceptedOpIds: string[];
      conflicts?: Array<{ recordId: string; serverRecord: LifeRecord }>;
      seq: number;
      serverId?: string;
      syncEpoch?: number;
    };
    const offeredOpIds = new Set(chunk.map(op => op.opId));
    const offeredRecordIds = new Set(chunk.map(op => op.recordId));
    if (!pushJson || !Array.isArray(pushJson.acceptedOpIds) ||
        new Set(pushJson.acceptedOpIds).size !== pushJson.acceptedOpIds.length ||
        pushJson.acceptedOpIds.some(id => !offeredOpIds.has(id)) ||
        (pushJson.conflicts !== undefined && (!Array.isArray(pushJson.conflicts) ||
          pushJson.conflicts.some(conflict => !conflict || !offeredRecordIds.has(conflict.recordId) ||
            !conflict.serverRecord || typeof conflict.serverRecord !== 'object' || Array.isArray(conflict.serverRecord))))) {
      throw new Error('The server returned an invalid sync acknowledgement. Local changes remain queued.');
    }
    serverId = pushJson.serverId ?? serverId;
    syncEpoch = pushJson.syncEpoch ?? syncEpoch;

    await db.transaction('rw', [db.records, db.outbox, db.syncConflicts], async () => {
      const accepted = new Set(pushJson.acceptedOpIds);
      const acknowledged = chunk.filter(op => accepted.has(op.opId)).map(op => op.opId);
      if (acknowledged.length) await db.outbox.bulkDelete(acknowledged);
      pushedCount += acknowledged.length;
      for (const c of pushJson.conflicts ?? []) {
        const localRec = await db.records.get(c.recordId);
        if (localRec) await applyRemoteConflict(localRec, c.serverRecord, settings.deviceId);
      }
    });
  }
  return { pushedCount, serverId, syncEpoch };
}

interface SyncPullResponse {
  seq: number;
  records: LifeRecord[];
  revokedRecordIds?: string[];
  recordCount?: number;
  serverId?: string;
  syncEpoch?: number;
  artistCreditVersion?: number;
  alarmRecoveryVersion?: number;
}

async function readSyncPull(response: Response): Promise<SyncPullResponse> {
  const data = await response.json() as SyncPullResponse | null;
  const records = new Set<string>();
  if (!data || !Number.isSafeInteger(data.seq) || data.seq < 0 || !Array.isArray(data.records) ||
      (data.revokedRecordIds !== undefined &&
        (!Array.isArray(data.revokedRecordIds) || !data.revokedRecordIds.every(validRecordId)))) {
    throw new Error('The server returned an incomplete sync response. The last confirmed sync position is unchanged.');
  }
  for (const record of data.records) {
    if (!record || typeof record !== 'object' || Array.isArray(record) || records.has(record.id)) {
      throw new Error('The server returned invalid or duplicate sync records. The last confirmed sync position is unchanged.');
    }
    // Malformed record objects still reach the existing repair path, including records without a usable identity.
    if (validRecordId(record.id)) records.add(record.id);
  }
  return data;
}

async function syncAgainstBase(
  base: string,
  settings: Awaited<ReturnType<typeof getOrInitSettings>>,
  pendingOps: OutboxOp[],
  fetchImpl: typeof fetch,
  allowYieldOnActivity = false
): Promise<SyncPassResult> {
  if (settings.signedInServerId && !settings.syncAuthToken)
    throw new Error('Sign in again before syncing this account.');
  const selectiveSet =
    settings.syncPolicy?.selectiveWorkspaceIds && settings.syncPolicy.selectiveWorkspaceIds.length > 0
      ? new Set(settings.syncPolicy.selectiveWorkspaceIds)
      : null;

  let filteredOps = selectiveSet
    ? pendingOps.filter((op) => !op.record?.workspaceId || selectiveSet.has(op.record.workspaceId))
    : pendingOps;

  // Prompt 1.12: enforce outbox ownership and replacement-server confirmation before replay.
  const boundServerId = settings.signedInServerId ?? settings.lastSyncServerId ?? null;
  const heldRecordIds = new Set<string>();
  for (const op of pendingOps) {
    if (op.alarmRecovery) {
      heldRecordIds.add(op.recordId);
      continue;
    }
    // Prompt 2.0: the server refuses a whole batch for one invalid operation. Hold that operation (and later changes to
    // the same item, to keep their order) with its data intact, and let every other item sync.
    const issue = pendingOperationIssue(op);
    if (issue) {
      heldRecordIds.add(op.recordId);
      if (op.lastError !== issue) await db.outbox.update(op.opId, { lastError: issue }).catch(() => undefined);
    }
  }
  const eligibleOps: OutboxOp[] = [];
  for (const op of filteredOps) {
    if (heldRecordIds.has(op.recordId)) continue;
    if (settings.signedInUserId && op.originUserId && op.originUserId !== settings.signedInUserId) {
      heldRecordIds.add(op.recordId);
      await db.outbox.update(op.opId, { lastError: 'Blocked: pending operation belongs to another account.' }).catch(() => undefined);
      continue;
    }
    if (op.requiresServerConfirmation) {
      if (boundServerId && op.originServerId && boundServerId === op.originServerId) {
        const cleared: OutboxOp = { ...op, requiresServerConfirmation: false, lastError: undefined };
        await db.outbox.put(cleared).catch(() => undefined);
        eligibleOps.push(cleared);
      } else {
        heldRecordIds.add(op.recordId);
        await db.outbox.update(op.opId, {
          lastError: 'Awaiting explicit confirmation before replaying restored offline changes to a different server.',
        }).catch(() => undefined);
      }
      continue;
    }
    eligibleOps.push(op);
  }
  filteredOps = eligibleOps;

  if (filteredOps.some((op) => op.record?.type === 'music_artist_credit')) {
    const info = await fetchImpl(`${base}/api/music/sync/info`, { headers: buildAuthHeaders(settings.syncAuthToken) })
      .then(async (response) => response.ok ? await response.json() as { artistCreditVersion?: number } : null)
      .catch(() => null);
    if (info?.artistCreditVersion !== 1) filteredOps = filteredOps.filter((op) => op.record?.type !== 'music_artist_credit');
  }

  // 1. Upload unsynced binary blobs first & collect receipts (CONT-004 / PF-51 / §3 activity yield)
  const scopedHashes = await selectedBlobHashes(settings.syncPolicy);
  const up1 = await uploadUnsyncedBlobs(base, settings.syncAuthToken, fetchImpl, allowYieldOnActivity, scopedHashes);

  // 2. Push pending local delta operations in chunks
  const push1 = await pushPendingOperations(base, settings, filteredOps, fetchImpl);

  // 3. Pull remote deltas since lastSyncSeq
  const pullRes = await fetchImpl(`${base}/api/sync/pull?since=${settings.lastSyncScopeKey === scopeKey(settings.syncPolicy) ? settings.lastSyncSeq : 0}`, {
    headers: buildAuthHeaders(settings.syncAuthToken),
  });
  if (!pullRes.ok) {
    if (pullRes.status === 401) {
      throw new Error('Authentication expired or device revoked (HTTP 401). Sign in again in Settings → 3-Mode Sync.');
    }
    throw new Error(`Sync pull failed (HTTP ${pullRes.status})`);
  }
  const pullCt = pullRes.headers?.get?.('content-type') ?? 'application/json';
  if (pullCt && !pullCt.includes('json')) {
    throw new Error('Server returned HTML instead of Sync API JSON — enter your Docker URL (e.g. http://planner.example:3000)');
  }
  let pullJson = await readSyncPull(pullRes);

  let pushedCount = push1.pushedCount;
  if (pendingOps.some(op => op.alarmRecovery?.choice)) {
    // Prompt 2.0 (KI-114-1): approved restored alarm changes. A failure keeps them held and never fails the planner sync.
    pushedCount += await replayApprovedAlarms(base, settings, pendingOps, fetchImpl,
      buildAuthHeaders(settings.syncAuthToken), pullJson.alarmRecoveryVersion).catch((error: unknown) => {
      console.warn('Planaday: restored alarm changes stay held until the next sync', error instanceof Error ? error.name : 'error');
      return 0;
    });
  }
  const failedUploads = [...up1.failed];
  const verifiedReceipts = [...up1.verified];
  let reboundReplacementServer = false;

  // 4. PD-003: Server Identity / Replacement Server Reconciliation!
  // Detect when connected to a replacement or empty server (different serverId, reset seq < lastSyncSeq,
  // or freshly restored from a ZIP backup) so local restored records & blobs are never silently orphaned!
  const serverChanged =
    Boolean(settings.lastSyncServerId && pullJson.serverId && pullJson.serverId !== settings.lastSyncServerId) ||
    Boolean(settings.lastSyncEpoch && pullJson.syncEpoch && pullJson.syncEpoch !== settings.lastSyncEpoch) ||
    pullJson.seq < settings.lastSyncSeq ||
    Boolean(settings.restoredFromBackupAt);

  if (serverChanged) {
    reboundReplacementServer = true;
    // Pull full remote state from seq 0 so we don't miss anything on the replacement server
    const fullPullRes = await fetchImpl(`${base}/api/sync/pull?since=0`, {
      headers: buildAuthHeaders(settings.syncAuthToken),
    });
    if (!fullPullRes.ok) {
      throw new Error(`Replacement server reconciliation pull failed (HTTP ${fullPullRes.status})`);
    }
    pullJson = await readSyncPull(fullPullRes);

    const remoteById = new Map((pullJson.records ?? []).filter(r => r && typeof r === 'object' && validRecordId(r.id)).map((r) => [r.id, r]));
    // Prompt 2.0: an alarm imported only for a restored change that was then discarded stays on this device unchanged.
    const discarded = (await db.syncConflicts.filter(row => row.alarmRecoveryReceipt === 'discarded').toArray());
    const discardedSnapshots = new Map(discarded.map(row => [row.recordId, JSON.stringify(row.localRecord)]));
    const localRecords = await db.records.toArray();
    const now = new Date().toISOString();
    const reconcileOps: OutboxOp[] = [];

    for (const loc of localRecords) {
      if (heldRecordIds.has(loc.id)) continue;
      // Damaged local items wait for repair (Settings → 3-Mode Sync & Storage) instead of being copied to the server.
      if (recordRenderIssue(loc) || discardedSnapshots.get(loc.id) === JSON.stringify(loc)) continue;
      if (loc.type === 'music_artist_credit' && (pullJson.artistCreditVersion !== 1 || loc.ownerUserId !== settings.signedInUserId)) continue;
      if (selectiveSet && !selectiveSet.has(loc.workspaceId)) continue;
      const rem = remoteById.get(loc.id);
      if (rem && recordRenderIssue(rem)) continue;
      // Prompt 1.12: never resurrect a server-deleted record silently during restored-backup reconciliation.
      if (rem && rem.deletedAt && !loc.deletedAt && settings.restoredFromBackupAt) {
        await db.transaction('rw', [db.records, db.syncConflicts], async () => {
          await applyRemoteConflict(loc, rem, settings.deviceId);
        });
        continue;
      }
      if (!rem || loc.rev > rem.rev) {
        const rebind: OutboxOp = {
          opId: createId('rebind'),
          recordId: loc.id,
          operation: 'upsert',
          record: loc,
          baseRev: rem?.rev ?? 0,
          createdAt: now,
          attempts: 0,
        };
        if (!pendingOperationIssue(rebind)) reconcileOps.push(rebind);
      }
    }

    if (reconcileOps.length > 0) {
      // Also ensure every locally stored blob not already uploaded in step 1 is pushed to the replacement server
      const uploadedInPass1 = new Set(up1.verified.map((r) => r.hash));
      const localBlobs = await db.blobs.toArray();
      for (const b of localBlobs) {
        if (b.synced && !uploadedInPass1.has(b.hash) && (!scopedHashes || scopedHashes.has(b.hash.toLowerCase()))) {
          const buf = b.data
            ? await blobToArrayBuffer(b.data)
            : b.blob
              ? await blobToArrayBuffer(b.blob)
              : new ArrayBuffer(0);
          await db.blobs.put({ ...b, data: buf, synced: false });
        }
      }
      const up2 = await uploadUnsyncedBlobs(base, settings.syncAuthToken, fetchImpl, allowYieldOnActivity, scopedHashes);
      verifiedReceipts.push(...up2.verified);
      failedUploads.push(...up2.failed);

      await db.outbox.bulkPut(reconcileOps);
      const push2 = await pushPendingOperations(base, settings, reconcileOps, fetchImpl);
      pushedCount += push2.pushedCount;
      // Refresh seq after reconciliation push
      const afterPull = await fetchImpl(`${base}/api/sync/pull?since=0`, {
        headers: buildAuthHeaders(settings.syncAuthToken),
      });
      if (!afterPull.ok) {
        throw new Error(`Replacement server confirmation failed (HTTP ${afterPull.status})`);
      }
      pullJson = await readSyncPull(afterPull);
    }
  }

  // 5. Apply pulled remote records safely (honoring selective workspace filter + semantic dedupe for offline-created singletons)
  const removedSharedBlobs: string[] = [];
  const evictedRevokedIds: string[] = [];
  let evictedRevokedRecords: LifeRecord[] = [];
  let pulledArtworkOverrides = false;
  const recoveryHeld = new Set(pendingOps.filter(op => op.alarmRecovery).map(op => op.recordId));
  let invalidIncoming = 0;
  await db.transaction('rw', [db.records, db.outbox, db.syncConflicts, db.blobs, db.drafts, db.revisions,
    db.searchIndex, db.undoStack, db.redoStack], async () => {
  for (const [index, remoteRec] of (pullJson.records ?? []).entries()) {
    // Prompt 1.8: bulk music history never enters the planner database (an older server can still send it).
    if (remoteRec.type === 'music_listen' || remoteRec.type === 'music_rating') continue;
    if (remoteRec.type === 'music_artist_credit' && (pullJson.artistCreditVersion !== 1 || remoteRec.ownerUserId !== settings.signedInUserId ||
        remoteRec.sharePermission === 'read' || remoteRec.sharePermission === 'edit')) continue;
    if (remoteRec.deviceId === settings.deviceId) continue;
    if (selectiveSet && remoteRec.workspaceId && !selectiveSet.has(remoteRec.workspaceId)) continue;
    if (recordRenderIssue(remoteRec)) {
      // Prompt 2.0 (KI-114-2): a damaged incoming copy never replaces a usable local one and never reaches the views.
      // Its full content is kept in the item's history, and an item this device did not have is stored for repair.
      if (!validRecordId(remoteRec.id)) {
        invalidIncoming++;
        const revisionId = `sync-invalid:${pullJson.seq}:${index}`;
        if (!(await db.revisions.get(revisionId))) {
          await db.revisions.put({ id: revisionId, recordId: revisionId, timestamp: new Date().toISOString(),
            title: 'Damaged item received from sync', content: safeJson(remoteRec), label: SYNC_INVALID_REVISION_LABEL });
        }
        continue;
      }
      const existingLocal = await db.records.get(remoteRec.id);
      if (!existingLocal) {
        await db.records.put(remoteRec);
      } else if (!recordRenderIssue(existingLocal)) {
        invalidIncoming++;
        const revisionId = `sync-invalid:${remoteRec.id}:${typeof remoteRec.rev === 'number' ? remoteRec.rev : 'x'}`;
        if (!(await db.revisions.get(revisionId))) {
          await db.revisions.put({ id: revisionId, recordId: remoteRec.id, timestamp: new Date().toISOString(),
            title: typeof remoteRec.title === 'string' ? remoteRec.title : 'Damaged item received from sync',
            content: safeJson(remoteRec), label: SYNC_INVALID_REVISION_LABEL });
        }
      } else if ((typeof remoteRec.rev === 'number' ? remoteRec.rev : -1) >= (typeof existingLocal.rev === 'number' ? existingLocal.rev : 0)) {
        await db.records.put(remoteRec);
      }
      continue;
    }
    if (recoveryHeld.has(remoteRec.id)) {
      const local = await db.records.get(remoteRec.id);
      // An authoritative deletion or disablement may quiet an existing alarm while its recovered edit stays held.
      if (local && remoteRec.type === 'alarm' && (remoteRec.deletedAt || remoteRec.payload.enabled === false) &&
        remoteRec.rev >= local.rev && remoteRec.workspaceId === local.workspaceId) await db.records.put(remoteRec);
      continue;
    }
    if (remoteRec.type === 'music_artwork_override') pulledArtworkOverrides = true;
    const localRec = await db.records.get(remoteRec.id);
    if (!localRec) {
      // Semantic duplicate guard when two offline devices created distinct UUIDs for the same canonical singleton
      if (
        remoteRec.type === 'note' &&
        !remoteRec.deletedAt &&
        remoteRec.payload?.isDailyNote &&
        remoteRec.payload?.dailyRole !== 'independent'
      ) {
        const targetDate = String(remoteRec.payload.sourcePlannerDate || remoteRec.payload.writtenForDate || '');
        if (targetDate) {
          const peers = await db.records
            .where('[workspaceId+type]')
            .equals([remoteRec.workspaceId, 'note'])
            .filter(
              (r) =>
                !r.deletedAt &&
                r.id !== remoteRec.id &&
                (r.ownerProfileId ?? null) === (remoteRec.ownerProfileId ?? null) &&
                Boolean(r.payload?.isDailyNote) &&
                r.payload?.dailyRole !== 'independent' &&
                String(r.payload?.sourcePlannerDate || r.payload?.writtenForDate || '') === targetDate
            )
            .toArray();
          if (peers.length > 0) {
            const canon = peers[0];
            const locText = String(canon.payload?.content ?? '').trim();
            const remText = String(remoteRec.payload?.content ?? '').trim();
            if (remText && remText !== locText) {
              const mergedContent = locText
                ? `${locText}\n\n---\nSynced note from another device (${remoteRec.deviceId.slice(0, 8)}):\n${remText}`
                : remText;
              const updatedCanon: LifeRecord = {
                ...canon,
                updatedAt: new Date().toISOString(),
                rev: canon.rev + 1,
                payload: { ...canon.payload, content: mergedContent },
              };
              await db.records.put(updatedCanon);
              await db.outbox.put({
                opId: createId('op'),
                recordId: canon.id,
                operation: 'upsert',
                record: updatedCanon,
                baseRev: canon.rev,
                createdAt: new Date().toISOString(),
                attempts: 0,
              });
            }
            continue;
          }
        }
      }
      if (
        remoteRec.type === 'receipt' &&
        !remoteRec.deletedAt &&
        remoteRec.payload?.status !== 'reversed' &&
        remoteRec.payload?.status !== 'draft'
      ) {
        const remKey = String(remoteRec.payload?.importKey || remoteRec.payload?.idempotencyKey || '');
        if (remKey) {
          const dupReceipts = await db.records
            .where('[workspaceId+type]')
            .equals([remoteRec.workspaceId, 'receipt'])
            .filter(
              (r) =>
                !r.deletedAt &&
                r.id !== remoteRec.id &&
                (r.ownerProfileId ?? null) === (remoteRec.ownerProfileId ?? null) &&
                r.payload?.status !== 'reversed' &&
                String(r.payload?.importKey || r.payload?.idempotencyKey || '') === remKey
            )
            .toArray();
          if (dupReceipts.length > 0) {
            const prior = await db.syncConflicts.where('recordId').equals(dupReceipts[0].id).toArray();
            if (!prior.some((c) => !c.resolved)) {
              await db.syncConflicts.put({
                id: createId('conf'),
                recordId: dupReceipts[0].id,
                localRecord: dupReceipts[0],
                remoteRecord: remoteRec,
                createdAt: new Date().toISOString(),
                resolved: false,
              });
            }
            continue;
          }
        }
      }
      await db.records.put(remoteRec);
      continue;
    }
    const conflicts = await db.syncConflicts.where('recordId').equals(remoteRec.id).toArray();
    if (conflicts.some(c => !c.resolved)) continue;
    const pending = await db.outbox.where('recordId').equals(remoteRec.id).toArray();
    if (!pending.length && remoteRec.rev >= localRec.rev) {
      const recordToStore = remoteRec.type === 'alarm' && localRec.type === 'alarm' && localRec.workspaceId === remoteRec.workspaceId
        ? { ...remoteRec, payload: { ...remoteRec.payload, ...mergeAlarmOccurrenceFields(localRec.payload, remoteRec.payload) } }
        : remoteRec;
      await db.records.put(recordToStore);
    } else if (pending.length && pending.some(op => op.baseRev < remoteRec.rev)) {
      await applyRemoteConflict(localRec, remoteRec, settings.deviceId);
    }
  }

  // Evict any records whose share access was revoked on the server so unauthorized devices do not keep stale copies
  evictedRevokedIds.length = 0;
  evictedRevokedRecords = [];
  const revokedIds = Array.isArray(pullJson.revokedRecordIds)
    ? [...new Set(pullJson.revokedRecordIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0))]
    : [];
  if (revokedIds.length > 0) {
    const existingRecords = await db.records.bulkGet(revokedIds);
    const localById = new Map<string, LifeRecord>();
    for (const record of existingRecords) {
      if (record) localById.set(record.id, record);
    }
    const revokedShared = existingRecords.filter((record): record is LifeRecord =>
      Boolean(record && (record.sharePermission === 'read' || record.sharePermission === 'edit')));
    const sharedIds = revokedShared.map(record => record.id);
    // Also clean orphaned drafts/outbox/revisions/conflicts for revoked IDs no longer in db.records
    // (for example, already deleted or evicted), while NEVER touching locally owned non-shared records.
    const orphanRevokedIds = revokedIds.filter(id => !localById.has(id));
    const cleanupIds = [...new Set([...sharedIds, ...orphanRevokedIds])];
    evictedRevokedIds.push(...cleanupIds);
    evictedRevokedRecords = revokedShared;

    if (sharedIds.length) {
      const sharedIdSet = new Set(sharedIds);
      const blobs = new Set(revokedShared.flatMap(record => [...extractReferencedBlobHashes(record)]));
      await db.records.bulkDelete(sharedIds);
      await db.searchIndex.bulkDelete(sharedIds);
      await db.undoStack.filter(entry => entry.changes.some(change => sharedIdSet.has(change.recordId))).delete();
      await db.redoStack.filter(entry => entry.changes.some(change => sharedIdSet.has(change.recordId))).delete();
      if (blobs.size) {
        const retained = await collectReferencedBlobHashes([], true);
        removedSharedBlobs.push(...[...blobs].filter(hash => !retained.has(hash)));
        await db.blobs.bulkDelete(removedSharedBlobs);
      }
    }
    if (cleanupIds.length) {
      await db.outbox.where('recordId').anyOf(cleanupIds).delete();
      await db.revisions.where('recordId').anyOf(cleanupIds).delete();
      await db.syncConflicts.where('recordId').anyOf(cleanupIds).delete();
      await purgeRevokedDraftsFromDb(cleanupIds, revokedShared);
    }
  }

  });
  for (const hash of removedSharedBlobs) blobUrlCache.invalidateHash(hash);
  if (evictedRevokedIds.length > 0 || evictedRevokedRecords.length > 0) {
    notifyRevokedRecords(evictedRevokedIds, evictedRevokedRecords);
    // Prompt 2.4.1A1 (OWNER-FIX-03): undo entries for revoked records were removed; notifications re-check their Undo.
    await announceUndoStackTop().catch(() => undefined);
  }
  if (invalidIncoming > 0) console.warn(`Planaday: kept ${invalidIncoming} damaged incoming item(s) in history for review`);

  if (Array.isArray(pullJson.revokedRecordIds) && pullJson.revokedRecordIds.length > 0) {
    try {
      await runOrphanBlobGC();
    } catch {
      // Non-fatal orphan GC
    }
  }

  // 6. PD-002: Download & SHA-256 verify every attachment referenced by pulled/local records!
  const dl = await downloadMissingReferencedBlobs(base, settings.syncAuthToken, fetchImpl, allowYieldOnActivity, settings.syncPolicy?.selectiveWorkspaceIds);
  verifiedReceipts.push(...dl.verified);

  // 7. Prompt 1.8 (MUSIC-SYNC-001): library registry, ratings, favorites and listening history. Loaded on demand and
  // isolated: a music-only failure is reported in the music status and never fails or blocks the planner sync.
  try {
    const { runMusicSyncPass } = await import('./musicSync');
    await runMusicSyncPass(base, settings, fetchImpl, { serverChanged: reboundReplacementServer });
    // Library registry entries written by this pass reach the server in the same cycle, so another installation can
    // link the library on its next sync instead of one cycle later.
    const registryOps = await db.outbox.filter((op) => op.record?.type === 'music_library').toArray();
    if (registryOps.length) await pushPendingOperations(base, settings, registryOps, fetchImpl);
  } catch {
    // Reported by the music sync status.
  }

  if (pulledArtworkOverrides || dl.verified.length > 0) {
    try {
      syncArtworkHook?.(pulledArtworkOverrides ? 'sync_override_pulled' : 'sync_blob_downloaded');
    } catch {
      // Non-fatal UI refresh hook
    }
  }

  return {
    seq: pullJson.seq ?? 0,
    serverId: pullJson.serverId ?? push1.serverId,
    syncEpoch: pullJson.syncEpoch ?? push1.syncEpoch,
    pushedCount,
    failedUploads,
    failedDownloads: dl.failed,
    verifiedReceipts,
    reboundReplacementServer,
    yieldedBlobTransfers: up1.yielded + dl.yielded,
  };
}

function estimateOpsBytes(ops: OutboxOp[]): number {
  let bytes = 0;
  for (const o of ops) {
    try {
      bytes += JSON.stringify(o).length;
    } catch {
      bytes += 256;
    }
  }
  return bytes;
}

export interface RunSyncOptions {
  manual?: boolean;
  nowMs?: number;
}

async function executeSyncCycle(fetchImpl: typeof fetch, opts: RunSyncOptions = {}): Promise<SyncStateSnapshot> {
  const started = opts.nowMs ?? Date.now();
  const manual = opts.manual ?? true;

  const comp = await compactOutbox();
  if (comp.removed > 0) {
    totalCompactedOps += comp.removed;
  }

  const settings = await getOrInitSettings();
  const policy: SyncPolicyConfig = { ...DEFAULT_SYNC_POLICY, ...(settings.syncPolicy ?? {}) };
  const pendingOps = await db.outbox.orderBy('createdAt').toArray();
  const scopedHashes = await selectedBlobHashes(policy);
  const unsyncedBlobCount = await db.blobs.filter((b) => !b.synced && (!scopedHashes || scopedHashes.has(b.hash.toLowerCase()))).count();
  const openConflicts = await db.syncConflicts.filter((c) => !c.resolved).count();
  const queueBytesEstimate = estimateOpsBytes(pendingOps);

  const syncEntitled = getBuildDistributionChannel() !== 'play_store' || isFeatureEntitled(settings, 'cross_device_sync');
  if (settings.operatingMode !== 'docker-sync' || policy.mode === 'offline' || !syncEntitled) {
    nextAutoSyncAtMs = null;
    emitSyncState({
      status: 'standalone',
      syncMode: policy.mode,
      syncDeferredReason: policy.mode === 'offline' ? 'Completely offline mode active — saved locally on device.'
        : !syncEntitled ? 'Cross-device sync requires Planaday Pro. These changes are saved on this device.' : undefined,
      nextAutoSyncAt: null,
      userActive: isUserActivelyInteracting(2500, started),
      pendingCount: pendingOps.length + unsyncedBlobCount,
      pendingBlobUploads: unsyncedBlobCount,
      pendingBlobDownloads: 0,
      failedBlobTransfers: 0,
      conflictCount: openConflicts,
      lastSyncAt: settings.lastSyncAt,
      serverReachable: false,
      errorMessage: undefined,
      activeServerUrl: undefined,
      queueBytesEstimate,
      compactedOpsTotal: totalCompactedOps,
    });
    return currentState;
  }

  const policyDecision = evaluateSyncPolicy(policy, {
    manual,
    operatingMode: settings.operatingMode,
    nowMs: started,
    lastSyncAtMs: settings.lastSyncAt ? Date.parse(settings.lastSyncAt) : null,
  });

  if (!policyDecision.allowed) {
    nextAutoSyncAtMs = policyDecision.deferMs ? started + policyDecision.deferMs : null;
    emitSyncState({
      status: 'deferred',
      syncMode: policy.mode,
      syncDeferredReason: policyDecision.reason,
      nextAutoSyncAt: nextAutoSyncAtMs ? new Date(nextAutoSyncAtMs).toISOString() : null,
      userActive: isUserActivelyInteracting(2500, started),
      pendingCount: pendingOps.length + unsyncedBlobCount,
      pendingBlobUploads: unsyncedBlobCount,
      conflictCount: openConflicts,
      lastSyncAt: settings.lastSyncAt,
      queueBytesEstimate,
      compactedOpsTotal: totalCompactedOps,
      errorMessage: undefined,
    });
    if (policyDecision.deferMs && typeof window !== 'undefined') {
      scheduleDebouncedSync(policyDecision.deferMs);
    }
    return currentState;
  }

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    emitSyncState({
      status: 'offline',
      syncMode: policy.mode,
      syncDeferredReason: 'Device offline — changes queued safely on device.',
      nextAutoSyncAt: null,
      pendingCount: pendingOps.length + unsyncedBlobCount,
      pendingBlobUploads: unsyncedBlobCount,
      conflictCount: openConflicts,
      lastSyncAt: settings.lastSyncAt,
      serverReachable: false,
      queueBytesEstimate,
      compactedOpsTotal: totalCompactedOps,
      errorMessage: 'Device is currently offline — changes queued safely on device.',
    });
    return currentState;
  }

  const candidates = getCandidateServerBases(settings);
  if (candidates.length === 0) {
    emitSyncState({
      status: 'error',
      syncMode: policy.mode,
      pendingCount: pendingOps.length + unsyncedBlobCount,
      pendingBlobUploads: unsyncedBlobCount,
      conflictCount: openConflicts,
      lastSyncAt: settings.lastSyncAt,
      serverReachable: false,
      queueBytesEstimate,
      compactedOpsTotal: totalCompactedOps,
      errorMessage: 'Enter your Docker LAN URL (http://planner.example:3000) or Tailscale URL (http://100.x.y.z:3000) in Settings → Sync & Storage.',
    });
    return currentState;
  }

  emitSyncState({
    status: 'syncing',
    syncMode: policy.mode,
    syncDeferredReason: undefined,
    nextAutoSyncAt: null,
    userActive: isUserActivelyInteracting(2500, started),
    pendingCount: pendingOps.length + unsyncedBlobCount,
    pendingBlobUploads: unsyncedBlobCount,
    conflictCount: openConflicts,
    queueBytesEstimate,
    compactedOpsTotal: totalCompactedOps,
  });

  let lastErr: unknown = new Error('No saved endpoint could be verified for this Planaday server.');
  const syncProfile = getServiceProfile(settings, 'planaday_sync');
  const request: typeof fetch = (input, init) => fetchImpl(input, { ...init, redirect: 'error' });
  for await (const base of authorizedSyncBases(settings, candidates, fetchImpl)) {
    const attemptStarted = Date.now();
    try {
      const res = await syncAgainstBase(base, settings, pendingOps, request, !manual && policy.mode === 'smart');
      const now = new Date().toISOString();
      const epType = syncProfile?.endpoints.find((e) => e.url === base)?.type ?? classifyEndpointType(base);
      const connIndicator = endpointTypeToIndicator(epType);
      if (syncProfile) {
        connectionManager.recordRequestSuccess(syncProfile, base, {
          latencyMs: Date.now() - attemptStarted,
          authVerified: Boolean(settings.syncAuthToken),
          identity: res.serverId,
        });
      }
      restartSseStreamForActiveBase(base, settings, policy);
      const remPendingOps = await db.outbox.toArray();
      const remUnsyncedBlobs = await db.blobs.filter((b) => !b.synced && (!scopedHashes || scopedHashes.has(b.hash.toLowerCase()))).count();
      const remConflicts = await db.syncConflicts.filter((c) => !c.resolved).count();

      const totalBlobFailures = res.failedUploads.length + res.failedDownloads.length;
      const fullySynced = totalBlobFailures === 0 && res.yieldedBlobTransfers === 0 &&
        remPendingOps.length === 0 && remUnsyncedBlobs === 0 && remConflicts === 0;
      const totalPending = remPendingOps.length + remUnsyncedBlobs + res.failedDownloads.length;
      const allReceipts = [...res.failedUploads, ...res.failedDownloads, ...res.verifiedReceipts].slice(0, 30);

      if (remPendingOps.length === 0 && remUnsyncedBlobs === 0) {
        firstPendingChangeAtMs = null;
      }

      // Update bound server identity & seq (use exact server seq when rebound to a replacement server!)
      await updateSettings({
        lastSyncSeq: res.reboundReplacementServer || settings.lastSyncScopeKey !== scopeKey(settings.syncPolicy) ? res.seq : Math.max(settings.lastSyncSeq, res.seq),
        lastSyncScopeKey: scopeKey(settings.syncPolicy),
        lastSyncServerId: res.serverId ?? settings.lastSyncServerId,
        lastSyncEpoch: res.syncEpoch ?? settings.lastSyncEpoch,
        restoredFromBackupAt: totalBlobFailures === 0 && remPendingOps.length === 0 ? null : settings.restoredFromBackupAt,
        lastSyncAt: fullySynced ? now : settings.lastSyncAt,
      });

      // If heavy blobs yielded cleanly because the user started typing, defer cleanly without error!
      if (res.yieldedBlobTransfers > 0 && totalBlobFailures === 0) {
        const deferMs = Math.max(2000, (policy.inactivityDelaySec ?? 10) * 1000);
        nextAutoSyncAtMs = Date.now() + deferMs;
        emitSyncState({
          status: 'deferred',
          syncMode: policy.mode,
          syncDeferredReason: `Paused ${res.yieldedBlobTransfers} large attachment transfer(s) while you type — resuming after inactivity.`,
          nextAutoSyncAt: new Date(nextAutoSyncAtMs).toISOString(),
          yieldedBlobTransfers: res.yieldedBlobTransfers,
          pendingCount: totalPending,
          pendingBlobUploads: remUnsyncedBlobs,
          pendingBlobDownloads: res.yieldedBlobTransfers,
          failedBlobTransfers: 0,
          blobReceipts: allReceipts,
          conflictCount: remConflicts,
          lastSyncAt: settings.lastSyncAt,
          serverReachable: true,
          activeServerUrl: base || 'Same-Origin Docker',
          activeEndpointType: epType,
          connectionIndicator: connIndicator,
          serverId: res.serverId,
          syncEpoch: res.syncEpoch,
          lastSyncDurationMs: Date.now() - started,
          lastSyncedOpsCount: res.pushedCount,
          queueBytesEstimate: estimateOpsBytes(remPendingOps),
          compactedOpsTotal: totalCompactedOps,
        });
        scheduleDebouncedSync(deferMs);
        return currentState;
      }

      // CONT-004 / PF-51: NEVER report "synced" if ANY attachment upload or download failed!
      if (totalBlobFailures > 0 || remUnsyncedBlobs > 0) {
        const firstErr = res.failedUploads[0]?.error || res.failedDownloads[0]?.error || 'Attachment transfer incomplete';
        emitSyncState({
          status: 'error',
          syncMode: policy.mode,
          syncDeferredReason: undefined,
          pendingCount: Math.max(totalPending, totalBlobFailures),
          pendingBlobUploads: remUnsyncedBlobs,
          pendingBlobDownloads: res.failedDownloads.length,
          failedBlobTransfers: totalBlobFailures,
          blobReceipts: allReceipts,
          conflictCount: remConflicts,
          lastSyncAt: settings.lastSyncAt,
          serverReachable: true,
          activeServerUrl: base || 'Same-Origin Docker',
          activeEndpointType: epType,
          connectionIndicator: connIndicator,
          serverId: res.serverId,
          syncEpoch: res.syncEpoch,
          errorMessage: `Attachment transfer incomplete (${res.failedUploads.length} upload failed, ${res.failedDownloads.length} download failed): ${firstErr}`,
          lastSyncDurationMs: Date.now() - started,
          lastSyncedOpsCount: res.pushedCount,
          queueBytesEstimate: estimateOpsBytes(remPendingOps),
          compactedOpsTotal: totalCompactedOps,
        });
        return currentState;
      }

      nextAutoSyncAtMs = null;
      emitSyncState({
        status: fullySynced ? 'synced' : 'deferred',
        userActive: isUserActivelyInteracting(),
        syncMode: policy.mode,
        syncDeferredReason: fullySynced ? undefined : remPendingOps.length > 0
          ? 'Some local changes are still waiting to sync.' : 'Some changes are waiting for conflict review.',
        nextAutoSyncAt: null,
        yieldedBlobTransfers: 0,
        pendingCount: remPendingOps.length,
        pendingBlobUploads: 0,
        pendingBlobDownloads: 0,
        failedBlobTransfers: 0,
        blobReceipts: allReceipts,
        conflictCount: remConflicts,
        lastSyncAt: fullySynced ? now : settings.lastSyncAt,
        serverReachable: true,
        activeServerUrl: base || 'Same-Origin Docker',
        activeEndpointType: epType,
        connectionIndicator: connIndicator,
        serverId: res.serverId,
        syncEpoch: res.syncEpoch,
        errorMessage: undefined,
        lastSyncDurationMs: Date.now() - started,
        lastSyncedOpsCount: res.pushedCount,
        queueBytesEstimate: estimateOpsBytes(remPendingOps),
        compactedOpsTotal: totalCompactedOps,
      });
      return currentState;
    } catch (err) {
      lastErr = err;
      const errMsg = err instanceof Error ? err.message : String(err);
      const isAuthErr = isSyncAuthError(errMsg);
      // A failed request on this base means its verification no longer stands for later reconnects.
      forgetSyncEndpointCheck(base);
      const isUnavailable = /\b50[0234]\b|unavailable|database is unavailable|storage is unavailable/i.test(errMsg);
      if (syncProfile) {
        connectionManager.recordRequestFailure(syncProfile, base, {
          reason: errMsg,
          authRequired: isAuthErr,
          serverUnavailable: isUnavailable,
        });
      }
      if (isAuthErr) break;
    }
  }

  // No verified base completed a sync: never keep an event stream (and its token) on a base from an earlier check.
  stopSseStream();
  const remPendingOps = await db.outbox.toArray();
  const remUnsyncedBlobs = await db.blobs.filter((b) => !b.synced && (!scopedHashes || scopedHashes.has(b.hash.toLowerCase()))).count();
  const remConflicts = await db.syncConflicts.filter((c) => !c.resolved).count();
  const isOfflineErr = lastErr instanceof TypeError;
  const diag = syncProfile ? connectionManager.getServiceDiagnostics(syncProfile) : null;
  const derivedIndicator: ConnectionStatusIndicator =
    diag && ['identity_mismatch', 'auth_required', 'server_unavailable', 'offline'].includes(diag.indicator)
      ? diag.indicator
      : isOfflineErr
        ? 'offline'
        : 'connection_error';
  emitSyncState({
    status: derivedIndicator === 'offline' ? 'offline' : 'error',
    syncMode: policy.mode,
    pendingCount: remPendingOps.length + remUnsyncedBlobs,
    pendingBlobUploads: remUnsyncedBlobs,
    conflictCount: remConflicts,
    lastSyncAt: settings.lastSyncAt,
    serverReachable: false,
    activeEndpointType: null,
    connectionIndicator: derivedIndicator,
    lastSyncDurationMs: Date.now() - started,
    queueBytesEstimate: estimateOpsBytes(remPendingOps),
    compactedOpsTotal: totalCompactedOps,
    errorMessage:
      lastErr instanceof Error
        ? `${lastErr.message} (Tried: ${candidates.map((c) => c || 'same-origin').join(' → ')})`
        : 'Sync server unreachable — check LAN/Tailscale IP and port :3000.',
  });

  return currentState;
}

export async function runSyncCycle(
  fetchImpl: typeof fetch = fetch,
  opts: RunSyncOptions = {}
): Promise<SyncStateSnapshot> {
  if (syncInFlight) return syncInFlight;
  syncInFlight = executeSyncCycle(fetchImpl, opts).catch(error => {
    emitSyncState({ status: 'error', errorMessage: error instanceof Error ? error.message : String(error) });
    return currentState;
  }).finally(() => {
    syncInFlight = null;
  });
  return syncInFlight;
}

export function scheduleDebouncedSync(delayMs = 10_000): void {
  if (typeof window === 'undefined') return;
  if (debouncedSyncTimer !== null) {
    window.clearTimeout(debouncedSyncTimer);
  }
  nextAutoSyncAtMs = Date.now() + delayMs;
  debouncedSyncTimer = window.setTimeout(() => {
    debouncedSyncTimer = null;
    void runSyncCycle(fetch, { manual: false });
  }, delayMs);
}

// Background saves are durable in IndexedDB. Never bypass the regular policy/acknowledgement path.
function scopeKey(policy?: Partial<SyncPolicyConfig>): string {
  return JSON.stringify([...new Set(policy?.selectiveWorkspaceIds ?? [])].sort());
}

export async function resolveConflict(
  conflictId: string,
  choice: 'keep-local' | 'keep-remote' | 'keep-both' | 'custom',
  customMerged?: LifeRecord
): Promise<void> {
  if (choice === 'custom' && !customMerged) throw new Error('Custom merge is missing');
  const settings = await getOrInitSettings();
  await db.transaction('rw', [db.records, db.outbox, db.syncConflicts], async () => {
  const conflict = await db.syncConflicts.get(conflictId);
  if (!conflict || conflict.resolved) return;
  const latest = await db.records.get(conflict.recordId);
  if (latest && JSON.stringify(latest) !== JSON.stringify(conflict.localRecord)) throw new Error('Local record changed after this conflict. Refresh the conflict before resolving.');
  await deleteReplaceableOps(conflict.recordId);
  const now = new Date().toISOString();

  if (choice === 'keep-local') {
    const rec: LifeRecord = {
      ...conflict.localRecord,
      rev: Math.max(conflict.localRecord.rev, conflict.remoteRecord.rev) + 1,
      updatedAt: now,
      deviceId: settings.deviceId,
    };
    await db.records.put(rec);
    await db.outbox.put({
      opId: createId('op'),
      recordId: rec.id,
      operation: 'upsert',
      record: rec,
      baseRev: conflict.remoteRecord.rev,
      createdAt: now,
      attempts: 0,
    });
  } else if (choice === 'keep-remote') {
    await db.records.put(conflict.remoteRecord);
  } else if (choice === 'keep-both') {
    await db.records.put(conflict.remoteRecord);
    const copy: LifeRecord = {
      ...conflict.localRecord,
      id: createId('copy'),
      title: `${conflict.localRecord.title} (Conflict Copy)`,
      ...(conflict.localRecord.type === 'alarm' ? { payload: { ...conflict.localRecord.payload, enabled: false } } : {}),
      createdAt: now,
      updatedAt: now,
      rev: 1,
      deviceId: settings.deviceId,
    };
    await db.records.put(copy);
    await db.outbox.put({
      opId: createId('op'),
      recordId: copy.id,
      operation: 'upsert',
      record: copy,
      baseRev: 0,
      createdAt: now,
      attempts: 0,
    });
  } else if (choice === 'custom' && customMerged) {
    const rec: LifeRecord = {
      ...customMerged,
      rev: Math.max(conflict.localRecord.rev, conflict.remoteRecord.rev) + 1,
      updatedAt: now,
      deviceId: settings.deviceId,
    };
    await db.records.put(rec);
    await db.outbox.put({
      opId: createId('op'),
      recordId: rec.id,
      operation: 'upsert',
      record: rec,
      baseRev: conflict.remoteRecord.rev,
      createdAt: now,
      attempts: 0,
    });
  }

  await db.syncConflicts.update(conflictId, { resolved: true });
  });
  const remConflicts = await db.syncConflicts.filter((c) => !c.resolved).count();
  emitSyncState({ conflictCount: remConflicts });
  scheduleDebouncedSync(400);
}

export async function startSyncDaemon(): Promise<void> {
  stopSyncDaemon();
  // Prompt 2.4: a Layout Explorer preview holds sample data only and never syncs.
  if (isLayoutPreview()) return;
  const generation = daemonGeneration;
  const settings = await getOrInitSettings();
  if (generation !== daemonGeneration) return;
  const policy: SyncPolicyConfig = { ...DEFAULT_SYNC_POLICY, ...(settings.syncPolicy ?? {}) };

  let removeBatteryListener: (() => void) | undefined;
  // Monitor battery charging status opportunistically when browser exposes Battery API
  if (typeof navigator !== 'undefined' && typeof (navigator as unknown as { getBattery?: () => Promise<{ charging: boolean; addEventListener?: (e: string, cb: () => void) => void; removeEventListener?: (e: string, cb: () => void) => void }> }).getBattery === 'function') {
    void (navigator as unknown as { getBattery: () => Promise<{ charging: boolean; addEventListener?: (e: string, cb: () => void) => void; removeEventListener?: (e: string, cb: () => void) => void }> })
      .getBattery()
      .then((bat) => {
        if (generation !== daemonGeneration) return;
        const onCharging = () => { cachedBatteryCharging = bat.charging; };
        onCharging();
        bat.addEventListener?.('chargingchange', onCharging);
        removeBatteryListener = () => bat.removeEventListener?.('chargingchange', onCharging);
      })
      .catch(() => undefined);
  }

  activityCleanup = () => removeBatteryListener?.();
  if (settings.operatingMode !== 'docker-sync' || policy.mode === 'offline') {
    const pendingCount = await db.outbox.count();
    if (generation !== daemonGeneration) return;
    emitSyncState({
      status: 'standalone',
      syncMode: policy.mode,
      syncDeferredReason: policy.mode === 'offline' ? 'Completely offline mode active — saved locally on device.' : undefined,
      pendingCount,
      serverReachable: false,
    });
    return;
  }

  // Attach passive user-activity listeners so routine sync waits for inactivity (~10s default)
  if (typeof window !== 'undefined') {
    const onActive = () => {
      markUserActivity(Date.now());
      if (policy.mode === 'smart' && firstPendingChangeAtMs !== null && debouncedSyncTimer !== null) {
        const nowMs = Date.now();
        const inactivityMs = Math.max(1000, (policy.inactivityDelaySec ?? 10) * 1000);
        const maxDelayMs = Math.max(inactivityMs, (policy.maxDelaySec ?? 120) * 1000);
        const remainingCap = Math.max(500, maxDelayMs - (nowMs - firstPendingChangeAtMs));
        scheduleDebouncedSync(Math.min(inactivityMs, remainingCap));
      }
    };
    const onPointerMove = () => {
      const nowMs = Date.now();
      if (nowMs - lastPointerMoveStamp >= 1000) {
        lastPointerMoveStamp = nowMs;
        onActive();
      }
    };
    window.addEventListener('keydown', onActive, { passive: true });
    window.addEventListener('input', onActive, { passive: true });
    window.addEventListener('pointerdown', onActive, { passive: true });
    window.addEventListener('touchstart', onActive, { passive: true });
    window.addEventListener('wheel', onActive, { passive: true });
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    activityCleanup = () => {
      removeBatteryListener?.();
      window.removeEventListener('keydown', onActive);
      window.removeEventListener('input', onActive);
      window.removeEventListener('pointerdown', onActive);
      window.removeEventListener('touchstart', onActive);
      window.removeEventListener('wheel', onActive);
      window.removeEventListener('pointermove', onPointerMove);
    };
  }

  // Prompt 1.8 (MUSIC-SYNC-001): listening events, ratings and favorites live in the music database. Their changes
  // wake the same policy-controlled scheduler (continuous ~1 s, smart after the inactivity delay, never in manual).
  if (typeof window !== 'undefined') {
    const onMusicDirty = () => {
      if (generation !== daemonGeneration || policy.mode === 'manual') return;
      const delayMs = policy.mode === 'continuous' ? 1200 : Math.max(1000, (policy.inactivityDelaySec ?? 10) * 1000);
      // Never postpone a sync that is already due sooner.
      if (debouncedSyncTimer !== null && nextAutoSyncAtMs !== null && nextAutoSyncAtMs <= Date.now() + delayMs) return;
      scheduleDebouncedSync(delayMs);
    };
    window.addEventListener('planaday:music-sync-dirty', onMusicDirty);
    const previousCleanup = activityCleanup;
    activityCleanup = () => {
      previousCleanup?.();
      window.removeEventListener('planaday:music-sync-dirty', onMusicDirty);
    };
  }

  unsubRepo = subscribeRepository(() => {
    const nowMs = Date.now();
    if (firstPendingChangeAtMs === null) firstPendingChangeAtMs = nowMs;
    if (pendingCountTimer === null && typeof window !== 'undefined') {
      pendingCountTimer = window.setTimeout(() => {
        pendingCountTimer = null;
        void db.outbox.count().then(cnt => {
          if (generation === daemonGeneration) emitSyncState({ pendingCount: cnt + (currentState.pendingBlobUploads ?? 0) });
        }).catch(() => undefined);
      }, 250);
    }
    if (policy.mode === 'continuous') {
      scheduleDebouncedSync(1200);
    } else if (policy.mode === 'smart') {
      const delayMs = Math.max(1000, (policy.inactivityDelaySec ?? 10) * 1000);
      emitSyncState({
        status: 'deferred',
        syncMode: policy.mode,
        syncDeferredReason: `Saved locally ✓ — auto-syncing after ${policy.inactivityDelaySec ?? 10}s of inactivity.`,
        nextAutoSyncAt: new Date(nowMs + delayMs).toISOString(),
      });
      const decision = evaluateSyncPolicy(policy, { manual: false, operatingMode: settings.operatingMode, nowMs });
      scheduleDebouncedSync(decision.allowed ? 250 : decision.deferMs ?? delayMs);
    } else if (policy.mode === 'manual') {
      emitSyncState({
        status: 'deferred',
        syncMode: policy.mode,
        syncDeferredReason: 'Saved locally ✓ — manual sync mode enabled.',
        nextAutoSyncAt: null,
      });
    }
  });

  // Initial startup sync respects manual/offline policies
  daemonRunning = true;
  connectionManager.installNetworkListeners();
  // Prompt 2.4.1A4: Wi-Fi Only needs to know the connection before the first automatic sync (one query, no polling).
  if (policy.wifiOnly && policy.mode !== 'manual') await readNetwork().catch(() => null);
  if (generation !== daemonGeneration) return;
  const result = await runSyncCycle(fetch, { manual: false });
  if (generation !== daemonGeneration) return;

  if (typeof window !== 'undefined') {
    const activeBase = result.activeServerUrl === 'Same-Origin Docker' ? '' : result.activeServerUrl ?? normalizeServerUrl(settings.syncServerUrl);
    if (result.serverReachable && policy.mode !== 'manual' && typeof TextDecoderStream !== 'undefined') {
      restartSseStreamForActiveBase(activeBase, settings, policy);
    }

    visibilityHandler = () => {
      if (document.visibilityState === 'visible') {
        connectionManager.markNetworkChanged('foreground_resume');
        stopSseStream();
        void runSyncCycle(fetch, { manual: false });
      }
    };
    document.addEventListener('visibilitychange', visibilityHandler);
    networkChangeHandler = () => {
      connectionManager.markNetworkChanged(navigator.onLine === false ? 'offline' : 'network_change');
      stopSseStream();
      // Prompt 2.4.1A4: with Wi-Fi Only on, ask the platform again first (event-driven, never on the timer below).
      const refreshed = policy.wifiOnly ? readNetwork({ fresh: true }).catch(() => null) : Promise.resolve(null);
      void refreshed.then(() => runSyncCycle(fetch, { manual: false })).catch(() => undefined);
    };
    window.addEventListener('online', networkChangeHandler);
    window.addEventListener('offline', networkChangeHandler);
    (navigator as Navigator & { connection?: EventTarget }).connection?.addEventListener?.('change', networkChangeHandler);

    const pollMs =
      policy.mode === 'scheduled'
        ? Math.max(60_000, (policy.scheduledIntervalMin ?? 15) * 60_000)
        : policy.mode === 'continuous'
          ? 20_000
          : 30_000;

    syncTimer = window.setInterval(() => {
      if (document.visibilityState !== 'hidden') {
        void runSyncCycle(fetch, { manual: false });
      }
    }, pollMs);
  }
}

export function stopSyncDaemon(): void {
  daemonGeneration++;
  daemonRunning = false;
  activeSseBase = null;
  if (pendingCountTimer !== null) { window.clearTimeout(pendingCountTimer); pendingCountTimer = null; }
  nextAutoSyncAtMs = null;
  if (eventStream) {
    eventStream.abort();
    eventStream = null;
  }
  if (syncTimer !== null) {
    window.clearInterval(syncTimer);
    syncTimer = null;
  }
  if (debouncedSyncTimer !== null) {
    window.clearTimeout(debouncedSyncTimer);
    debouncedSyncTimer = null;
  }
  if (unsubRepo) {
    unsubRepo();
    unsubRepo = null;
  }
  if (visibilityHandler && typeof document !== 'undefined') {
    document.removeEventListener('visibilitychange', visibilityHandler);
    visibilityHandler = null;
  }
  if (networkChangeHandler && typeof window !== 'undefined') {
    window.removeEventListener('online', networkChangeHandler);
    window.removeEventListener('offline', networkChangeHandler);
    (navigator as Navigator & { connection?: EventTarget }).connection?.removeEventListener?.('change', networkChangeHandler);
    networkChangeHandler = null;
  }
  if (activityCleanup) {
    activityCleanup();
    activityCleanup = null;
  }
}
