// Unified Music Artwork Resolver, Durable Pinned Storage, Non-Destructive Backfill & Diagnostics Engine
// Prompt 1.7 (MUSIC-ARTWORK-001) — Single authoritative artwork system across every Planaday surface:
// Full player, mini-player, album/artist/track/search/playlist/queue/favorites/offline/stats/widgets,
// Android Media3/MediaSession/notifications/lock screen, Windows SMTC, and Web Media Session.

import { BoundedBlobUrlCache } from './blobCache';
import { db, getOrInitSettings } from './db';
import {
  ARTWORK_VALIDATION_LIMITS,
  generateArtworkThumbnailBytes,
  mimeToArtworkExt,
  validateAndSanitizeArtwork,
  type SupportedArtworkMimeType,
} from './artworkValidation';
import { extractEmbeddedArtworkFromAudioBytes } from './embeddedArtwork';
import {
  hasUnknownAlbumIdentity,
  isUntrustedAlbumCover,
  makeArtworkIndexKey,
  trustedTrackCoverArtId,
  resolveCanonicalAlbumKey,
  resolveCanonicalTrackKey,
  resolveLogicalLibraryId,
  sanitizeArtworkDiagnosticText,
} from './musicLibraryIdentity';
import {
  listActiveManualArtworkOverrides,
  loadManualOverrideBlobBytes,
  removeManualArtworkOverride,
  resolveManualArtworkOverride,
  saveManualArtworkOverride,
  type ArtworkOverrideSettingsLike,
  type SaveManualArtworkOverrideInput,
  type SaveManualArtworkOverrideResult,
} from './musicArtworkOverrides';
import {
  fetchNavidromeCoverArtBytes,
  invalidateNavidromeUrlCaches,
  type NavidromeCoverFetchOutcome,
  type NavidromeTrack,
} from './navidrome';
import {
  getDesktopOfflineBridge,
  getNativeOfflinePlugin,
  isWifiConnectionAvailable,
  makeOfflineKey,
  offlineMusicDb,
  offlineMusicManager,
  registerOfflineArtworkHooks,
  type ArtworkAssetRecord,
  type ArtworkIndexRecord,
  type ArtworkSourceKind,
  type OfflineArtworkStatus,
  type OfflineTrackRecord,
} from './offlineMusic';
import { registerSyncArtworkHook } from './sync';
import type { AppSettings, NavidromeServerConfig } from './types';

/**
 * Documented authoritative artwork source precedence (highest to lowest):
 * 1. Explicit authorized track-level manual override (`manual_track`)
 * 2. Explicit authorized album-level manual override (`manual_album`)
 * 3. Verified local pinned offline artwork (`local_pinned`)
 * 4. Verified local unpinned cached artwork (`local_cache`)
 * 5. Read-only embedded artwork extracted from a downloaded local audio file (`embedded_audio`)
 * 6. Trusted Navidrome provider `getCoverArt` with failover and strict no-redirect auth (`navidrome_provider`)
 * 7. Safe built-in placeholder (`placeholder`) — never a broken image icon or raw alt text
 */
export const ARTWORK_SOURCE_PRECEDENCE: readonly ArtworkSourceKind[] = Object.freeze([
  'manual_track',
  'manual_album',
  'local_pinned',
  'local_cache',
  'embedded_audio',
  'navidrome_provider',
  'placeholder',
]);

export type ArtworkDisplayVariant = 'thumb' | 'card' | 'full';

export interface ArtworkTargetInput {
  profileScope: string;
  server?: NavidromeServerConfig | null;
  serverId?: string | null;
  logicalLibraryId?: string | null;
  trackId?: string | null;
  albumId?: string | null;
  albumName?: string | null;
  albumArtist?: string | null;
  artistName?: string | null;
  year?: number | null;
  coverArtId?: string | null;
  /** Optional fallback coverArt ID (e.g. album coverArt when track coverArt is absent). */
  albumCoverArtId?: string | null;
  variant?: ArtworkDisplayVariant;
  settings?: Pick<
    AppSettings,
    | 'operatingMode'
    | 'syncServerUrl'
    | 'syncFallbackUrl'
    | 'syncAuthToken'
    | 'signedInServerId'
    | 'signedInUserId'
    | 'activeWorkspaceId'
    | 'activeProfileId'
    | 'workspaces'
    | 'musicConfig'
  > | null;
  allowRemoteFetch?: boolean;
  forceRefresh?: boolean;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}

export interface ResolvedArtwork {
  /** Safe renderer URL (Capacitor localhost bridge, Electron loopback, or leased blob URL). Never raw file://. */
  webUrl: string;
  /** Native-readable artwork URI (file:// on Android, loopback URL on Electron). Never a WebView blob: URL. */
  nativeFileUri: string;
  source: ArtworkSourceKind;
  status: OfflineArtworkStatus;
  hash: string | null;
  revision: string;
  mimeType: SupportedArtworkMimeType | null;
  width: number;
  height: number;
  sizeBytes: number;
  localAvailable: boolean;
  isManualOverride: boolean;
  overrideScope: 'track' | 'album' | null;
  logicalLibraryId: string;
  lastSuccessAt?: string;
  lastError?: string;
}

export interface ArtworkRepairProgress {
  running: boolean;
  cancelled: boolean;
  phase: 'idle' | 'scanning' | 'repairing' | 'completed' | 'cancelled' | 'paused_offline';
  totalTracks: number;
  processedTracks: number;
  repaired: number;
  alreadyValid: number;
  unavailableUpstream: number;
  failed: number;
  skippedOffline: number;
  currentLabel: string;
  startedAt: string | null;
  finishedAt: string | null;
  lastError?: string;
}

export interface ArtworkDiagnosticsEntry {
  trackId: string;
  title: string;
  album: string;
  logicalLibraryId: string;
  audioDownloaded: boolean;
  artworkSource: ArtworkSourceKind;
  artworkStatus: OfflineArtworkStatus;
  localAvailable: boolean;
  cacheRevision: string;
  hashPrefix: string;
  sizeBytes: number;
  dimensions: string;
  lastSuccessAt: string | null;
  lastError: string | null;
}

export interface ArtworkDiagnosticsSummary {
  profileScope: string;
  generatedAt: string;
  precedence: readonly ArtworkSourceKind[];
  offlineTracksTotal: number;
  coversSaved: number;
  coversPending: number;
  coversMissing: number;
  coversUnavailableUpstream: number;
  coversFailed: number;
  coversCorrupted: number;
  manualOverridesActive: number;
  manualAlbumOverrides: number;
  manualTrackOverrides: number;
  pinnedAssetCount: number;
  pinnedAssetBytes: number;
  cachedAssetCount: number;
  cachedAssetBytes: number;
  memoryUrlEntries: number;
  repairState: ArtworkRepairProgress;
  recentEvents: Array<{ at: string; kind: string; detail: string }>;
  tracks: ArtworkDiagnosticsEntry[];
}

const DEFAULT_UNPINNED_CACHE_MAX_BYTES = 96 * 1024 * 1024; // 96 MiB disk cache cap for unpinned provider art
const DEFAULT_UNPINNED_CACHE_MAX_ENTRIES = 1200;
const UNAVAILABLE_BACKOFF_MS = 7 * 24 * 60 * 60 * 1000; // 7 days before background repair retries known-missing upstream art

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
  }
  let bin = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    bin += String.fromCharCode(...sub);
  }
  return btoa(bin);
}

function base64ToBytes(b64: string): Uint8Array | null {
  try {
    if (typeof Buffer !== 'undefined') {
      return new Uint8Array(Buffer.from(b64, 'base64'));
    }
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

function toWebSafeLocalUrl(fileUri: string): string {
  if (!fileUri) return '';
  if (/^https?:\/\//i.test(fileUri)) return fileUri;
  if (fileUri.startsWith('file://') && typeof window !== 'undefined') {
    const cap = (window as unknown as { Capacitor?: { convertFileSrc?: (uri: string) => string } }).Capacitor;
    if (typeof cap?.convertFileSrc === 'function') {
      return cap.convertFileSrc(fileUri);
    }
  }
  return '';
}

function makePlaceholderArtwork(
  logicalLibraryId: string,
  status: OfflineArtworkStatus = 'missing',
  lastError?: string
): ResolvedArtwork {
  return {
    webUrl: '',
    nativeFileUri: '',
    source: 'placeholder',
    status,
    hash: null,
    revision: `placeholder:${status}`,
    mimeType: null,
    width: 0,
    height: 0,
    sizeBytes: 0,
    localAvailable: false,
    isManualOverride: false,
    overrideScope: null,
    logicalLibraryId,
    lastError: lastError ? sanitizeArtworkDiagnosticText(lastError) : undefined,
  };
}

class AsyncSemaphore {
  private active = 0;
  private queue: Array<() => void> = [];
  constructor(private readonly maxConcurrency: number) {}
  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.active >= this.maxConcurrency) {
      await new Promise<void>((resolve) => this.queue.push(resolve));
    }
    this.active++;
    try {
      return await fn();
    } finally {
      this.active--;
      const next = this.queue.shift();
      if (next) next();
    }
  }
}

class MusicArtworkManager {
  private listeners = new Set<() => void>();
  private version = 0;
  private _urlCache: BoundedBlobUrlCache | null = null;
  private get urlCache(): BoundedBlobUrlCache {
    if (!this._urlCache) {
      this._urlCache = new BoundedBlobUrlCache(96);
    }
    return this._urlCache;
  }
  private inFlight = new Map<string, Promise<ResolvedArtwork>>();
  private inFlightProviderFetch = new Map<
    string,
    Promise<
      | { ok: true; asset: ArtworkAssetRecord; revision: string; now: string }
      | { ok: false; reason: string; error: string }
    >
  >();
  private providerLimiter = new AsyncSemaphore(3);
  private unpinnedMaxBytes = DEFAULT_UNPINNED_CACHE_MAX_BYTES;
  private unpinnedMaxEntries = DEFAULT_UNPINNED_CACHE_MAX_ENTRIES;
  private recentEvents: Array<{ at: string; kind: string; detail: string }> = [];
  private repairCancelled = false;
  private activeRepairPromise: Promise<ArtworkRepairProgress> | null = null;
  private repairState: ArtworkRepairProgress = {
    running: false,
    cancelled: false,
    phase: 'idle',
    totalTracks: 0,
    processedTracks: 0,
    repaired: 0,
    alreadyValid: 0,
    unavailableUpstream: 0,
    failed: 0,
    skippedOffline: 0,
    currentLabel: '',
    startedAt: null,
    finishedAt: null,
  };
  private backgroundRepairScheduled = new Set<string>();
  private hooksWired = false;

  private emit(): void {
    this.version++;
    for (const l of this.listeners) {
      try {
        l();
      } catch {
        // ignore listener errors
      }
    }
  }

  public subscribe = (listener: () => void): (() => void) => {
    this.ensureHooksWired();
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  public getVersion = (): number => this.version;

  public getRepairProgress = (): ArtworkRepairProgress => this.repairState;

  private recordEvent(kind: string, detail: string): void {
    this.recentEvents.push({
      at: new Date().toISOString(),
      kind,
      detail: sanitizeArtworkDiagnosticText(detail),
    });
    if (this.recentEvents.length > 50) {
      this.recentEvents = this.recentEvents.slice(-50);
    }
  }

  public ensureHooksWired(): void {
    if (this.hooksWired) return;
    this.hooksWired = true;
    registerOfflineArtworkHooks({
      onTrackDownloaded: async (record, server, opts) => {
        return this.acquireAndPersistOfflineTrackArtwork(record, server, opts);
      },
      onTracksRemoved: async (removedKeys) => {
        await this.releaseOfflineTrackReferences(removedKeys);
      },
    });
    registerSyncArtworkHook((reason) => {
      this.notifyOverridesChanged(`Synced manual artwork update (${reason})`);
    });
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('planaday:artwork-restored', () => {
        this.notifyOverridesChanged('Restored manual artwork overrides from backup');
      });
    }
  }

  public notifyOverridesChanged(reason = 'Artwork overrides updated'): void {
    this.inFlight.clear();
    this.recordEvent('override_sync', reason);
    this.emit();
  }

  public setCacheLimitsForTesting(opts: { maxUnpinnedBytes?: number; maxUnpinnedEntries?: number; maxMemoryUrls?: number }): void {
    if (typeof opts.maxUnpinnedBytes === 'number') this.unpinnedMaxBytes = Math.max(0, opts.maxUnpinnedBytes);
    if (typeof opts.maxUnpinnedEntries === 'number') this.unpinnedMaxEntries = Math.max(0, opts.maxUnpinnedEntries);
    if (typeof opts.maxMemoryUrls === 'number') this.urlCache.setMaxEntries(opts.maxMemoryUrls);
  }

  public clearMemoryCache(): void {
    this.inFlight.clear();
    this.inFlightProviderFetch.clear();
    this.urlCache.clear();
  }

  private fetchAndPersistProviderCoverCoalesced(
    profileScope: string,
    logicalLibraryId: string,
    server: NavidromeServerConfig,
    coverArtId: string,
    albumKey: string | null,
    sizePx: number,
    opts: {
      settings?: ArtworkTargetInput['settings'];
      fetchImpl?: typeof fetch;
      signal?: AbortSignal;
      forceRefresh?: boolean;
      pinOfflineKey?: string;
    }
  ): Promise<
    | { ok: true; asset: ArtworkAssetRecord; revision: string; now: string }
    | { ok: false; reason: string; error: string }
  > {
    const key = `${profileScope}|${logicalLibraryId}|${coverArtId}|${sizePx}`;
    if (!opts.forceRefresh) {
      const existing = this.inFlightProviderFetch.get(key);
      if (existing) return existing;
    }
    const work = (async (): Promise<
      | { ok: true; asset: ArtworkAssetRecord; revision: string; now: string }
      | { ok: false; reason: string; error: string }
    > => {
      const fetched = await this.providerLimiter.run(() =>
        fetchNavidromeCoverArtBytes(server, coverArtId, sizePx, {
          settings: opts.settings,
          fetchImpl: opts.fetchImpl,
          signal: opts.signal,
          maxBytes: ARTWORK_VALIDATION_LIMITS.maxRawBytes,
        })
      );
      if (!fetched.ok) {
        return { ok: false, reason: fetched.reason, error: fetched.error };
      }
      const validated = await validateAndSanitizeArtwork(fetched.bytes);
      if (!validated.ok || !validated.sanitizedBytes || !validated.mimeType || !validated.sha256) {
        return {
          ok: false,
          reason: 'validation_rejected',
          error: validated.error || 'Provider artwork failed validation.',
        };
      }
      const shouldPin = Boolean(opts.pinOfflineKey);
      const asset = await this.persistValidatedArtwork({
        bytes: validated.sanitizedBytes,
        mimeType: validated.mimeType,
        width: validated.width ?? 0,
        height: validated.height ?? 0,
        sha256: validated.sha256,
        sourceKind: shouldPin ? 'local_pinned' : 'navidrome_provider',
        pinned: shouldPin,
        refKey: opts.pinOfflineKey ? `offline:${opts.pinOfflineKey}` : undefined,
      });
      const now = new Date().toISOString();
      const revision = `provider:${coverArtId}:${asset.hash.slice(0, 12)}`;
      await this.indexResolvedAsset(profileScope, logicalLibraryId, {
        trackKey: null,
        albumKey,
        providerCoverId: coverArtId,
        hash: asset.hash,
        revision,
        sourceKind: shouldPin ? 'local_pinned' : 'navidrome_provider',
      });
      return { ok: true, asset, revision, now };
    })();

    this.inFlightProviderFetch.set(key, work);
    void work.finally(() => {
      if (this.inFlightProviderFetch.get(key) === work) {
        this.inFlightProviderFetch.delete(key);
      }
    });
    return work;
  }

  /**
   * Resolves a verified, platform-appropriate web URL and native file URI for an existing ArtworkAssetRecord.
   * Verifies filesystem backing on Android/Electron and returns null if missing or corrupted on disk.
   */
  private async resolveAssetUrls(
    asset: ArtworkAssetRecord,
    variant: ArtworkDisplayVariant
  ): Promise<{ webUrl: string; nativeFileUri: string } | null> {
    const native = getNativeOfflinePlugin();
    const desk = getDesktopOfflineBridge();

    if (asset.storageBackend === 'android_native_fs' && native?.verifyArtwork) {
      const check = await native
        .verifyArtwork({ hash: asset.hash, fileUri: asset.localUri, pinned: asset.pinned })
        .catch(() => null);
      if (!check?.exists || !check.fileUri) {
        if (asset.data && asset.data.byteLength > 0) {
          // Heal missing native file from IndexedDB copy if present
          const restored = await this.writePlatformArtworkFile(
            asset.hash,
            new Uint8Array(asset.data),
            asset.mimeType,
            asset.pinned
          );
          if (restored.nativeFileUri) {
            await offlineMusicDb.artworkAssets.update(asset.hash, {
              localUri: restored.nativeFileUri,
              lastVerifiedAt: new Date().toISOString(),
            });
            return {
              webUrl: toWebSafeLocalUrl(restored.nativeFileUri) || (await this.getOrBuildObjectUrl(asset, variant)),
              nativeFileUri: restored.nativeFileUri,
            };
          }
        }
        return null;
      }
      const webUrl = toWebSafeLocalUrl(check.fileUri) || (await this.getOrBuildObjectUrl(asset, variant));
      return { webUrl, nativeFileUri: check.fileUri };
    }

    if (asset.storageBackend === 'electron_fs' && desk?.verifyArtwork) {
      const check = await desk
        .verifyArtwork({ hash: asset.hash, fileUri: asset.localUri, pinned: asset.pinned })
        .catch(() => null);
      if (!check?.exists || !check.fileUri) {
        if (asset.data && asset.data.byteLength > 0) {
          const restored = await this.writePlatformArtworkFile(
            asset.hash,
            new Uint8Array(asset.data),
            asset.mimeType,
            asset.pinned
          );
          if (restored.nativeFileUri) {
            await offlineMusicDb.artworkAssets.update(asset.hash, {
              localUri: restored.nativeFileUri,
              lastVerifiedAt: new Date().toISOString(),
            });
            return { webUrl: restored.nativeFileUri, nativeFileUri: restored.nativeFileUri };
          }
        }
        return null;
      }
      return { webUrl: check.fileUri, nativeFileUri: check.fileUri };
    }

    // Web / IndexedDB durable backend (or tests)
    const objUrl = await this.getOrBuildObjectUrl(asset, variant);
    if (!objUrl) return null;
    const nativeUri =
      asset.localUri && !asset.localUri.startsWith('blob:') && !asset.localUri.startsWith('web-idb://')
        ? asset.localUri
        : '';
    return { webUrl: objUrl, nativeFileUri: nativeUri };
  }

  private async getOrBuildObjectUrl(asset: ArtworkAssetRecord, variant: ArtworkDisplayVariant): Promise<string> {
    const useThumb = variant !== 'full' && Boolean(asset.thumbData && asset.thumbData.byteLength > 0);
    const cacheKey = `${asset.hash}:${useThumb ? 'thumb' : 'full'}`;
    const loaded = await this.urlCache.getOrLoad(cacheKey, async () => {
      const buf = useThumb && asset.thumbData ? asset.thumbData : asset.data;
      if (!buf || buf.byteLength === 0) return null;
      const mime = useThumb && asset.thumbMimeType ? asset.thumbMimeType : asset.mimeType;
      return { blob: new Blob([buf], { type: mime }), byteSize: buf.byteLength };
    });
    return loaded ?? '';
  }

  private async writePlatformArtworkFile(
    hash: string,
    bytes: Uint8Array,
    mimeType: SupportedArtworkMimeType,
    pinned: boolean
  ): Promise<{ storageBackend: ArtworkAssetRecord['storageBackend']; nativeFileUri: string }> {
    const ext = mimeToArtworkExt(mimeType);
    const native = getNativeOfflinePlugin();
    if (native?.saveArtwork) {
      const res = await native
        .saveArtwork({ hash, base64: bytesToBase64(bytes), ext, pinned })
        .catch(() => null);
      if (res?.ok && res.fileUri) {
        return { storageBackend: 'android_native_fs', nativeFileUri: res.fileUri };
      }
    }
    const desk = getDesktopOfflineBridge();
    if (desk?.saveArtwork) {
      const res = await desk
        .saveArtwork({ hash, base64: bytesToBase64(bytes), ext, pinned })
        .catch(() => null);
      if (res?.ok && res.fileUri) {
        return { storageBackend: 'electron_fs', nativeFileUri: res.fileUri };
      }
    }
    return { storageBackend: 'web_idb', nativeFileUri: `web-idb://${hash}` };
  }

  /**
   * Persists validated, metadata-stripped image bytes into content-addressed durable artwork storage.
   * Deduplicates automatically by 64-char SHA-256 hash and merges `refKeys` safely.
   */
  public async persistValidatedArtwork(input: {
    bytes: Uint8Array;
    mimeType: SupportedArtworkMimeType;
    width: number;
    height: number;
    sha256: string;
    sourceKind: ArtworkSourceKind;
    pinned: boolean;
    refKey?: string;
  }): Promise<ArtworkAssetRecord> {
    const now = new Date().toISOString();
    const existing = await offlineMusicDb.artworkAssets.get(input.sha256);
    const refSet = new Set<string>(existing?.refKeys ?? []);
    if (input.refKey) refSet.add(input.refKey);
    const nextPinned = Boolean(existing?.pinned || input.pinned || refSet.size > 0);

    // Ensure durable file exists on Android/Electron (and upgrade tier from cache -> pinned if newly pinned)
    let storageBackend: ArtworkAssetRecord['storageBackend'] = existing?.storageBackend ?? 'web_idb';
    let localUri = existing?.localUri ?? `web-idb://${input.sha256}`;

    const needsPlatformWrite =
      !existing ||
      (nextPinned && !existing.pinned) ||
      (getNativeOfflinePlugin()?.saveArtwork && existing.storageBackend !== 'android_native_fs') ||
      (getDesktopOfflineBridge()?.saveArtwork && existing.storageBackend !== 'electron_fs');

    if (needsPlatformWrite) {
      const written = await this.writePlatformArtworkFile(input.sha256, input.bytes, input.mimeType, nextPinned);
      storageBackend = written.storageBackend;
      localUri = written.nativeFileUri;
    }

    let thumbData = existing?.thumbData;
    let thumbMimeType = existing?.thumbMimeType;
    if (!thumbData) {
      const thumb = await generateArtworkThumbnailBytes(input.bytes, input.mimeType).catch(() => null);
      if (thumb) {
        thumbData = thumb.bytes.buffer.slice(thumb.bytes.byteOffset, thumb.bytes.byteOffset + thumb.bytes.byteLength) as ArrayBuffer;
        thumbMimeType = thumb.mimeType;
      }
    }

    const fullAb = input.bytes.buffer.slice(input.bytes.byteOffset, input.bytes.byteOffset + input.bytes.byteLength) as ArrayBuffer;
    const asset: ArtworkAssetRecord = {
      hash: input.sha256,
      mimeType: input.mimeType,
      sizeBytes: input.bytes.byteLength,
      width: input.width,
      height: input.height,
      storageBackend,
      localUri,
      // On Web keep full bytes in IDB; on native/desktop keep bytes only if native write wasn't used
      data: storageBackend === 'web_idb' ? fullAb : existing?.data,
      thumbData,
      thumbMimeType,
      pinned: nextPinned,
      refKeys: Array.from(refSet),
      sourceKind: existing?.pinned ? existing.sourceKind : input.sourceKind,
      createdAt: existing?.createdAt ?? now,
      lastAccessedAt: now,
      lastVerifiedAt: now,
    };

    await offlineMusicDb.artworkAssets.put(asset);
    if (!nextPinned) {
      await this.enforceUnpinnedCacheBudget();
    }
    return asset;
  }

  /**
   * Adds a pinned reference (e.g. `offline:<trackKey>` or `override:<recordId>`) to an existing asset.
   */
  public async pinAssetReference(hash: string, refKey: string): Promise<ArtworkAssetRecord | null> {
    const asset = await offlineMusicDb.artworkAssets.get(hash);
    if (!asset) return null;
    const refs = new Set(asset.refKeys ?? []);
    const wasPinned = asset.pinned;
    refs.add(refKey);
    const now = new Date().toISOString();
    let localUri = asset.localUri;
    let storageBackend = asset.storageBackend;
    if (!wasPinned && asset.data) {
      const promoted = await this.writePlatformArtworkFile(hash, new Uint8Array(asset.data), asset.mimeType, true);
      localUri = promoted.nativeFileUri;
      storageBackend = promoted.storageBackend;
    }
    const updated: ArtworkAssetRecord = {
      ...asset,
      storageBackend,
      localUri,
      pinned: true,
      refKeys: Array.from(refs),
      lastAccessedAt: now,
      lastVerifiedAt: now,
    };
    await offlineMusicDb.artworkAssets.put(updated);
    return updated;
  }

  /**
   * Reference-aware cleanup when one or more offline downloads are removed.
   * NEVER removes an artwork asset still required by another downloaded track or an active manual override!
   */
  public async releaseOfflineTrackReferences(removedTrackKeys: string[]): Promise<{ released: number; retainedShared: number; deletedAssets: number }> {
    if (!removedTrackKeys.length) return { released: 0, retainedShared: 0, deletedAssets: 0 };
    const removeRefs = new Set(removedTrackKeys.map((k) => `offline:${k}`));
    const assets = await offlineMusicDb.artworkAssets.toArray();
    let released = 0;
    let retainedShared = 0;
    let deletedAssets = 0;

    // Collect hashes still referenced by any active manual artwork override
    const activeManualHashes = new Set<string>();
    const overrideRecords = await db.records.where('type').equals('music_artwork_override').toArray();
    for (const r of overrideRecords) {
      if (!r.deletedAt && r.payload?.state === 'active' && typeof r.payload.blobHash === 'string') {
        activeManualHashes.add(r.payload.blobHash.toLowerCase());
      }
    }

    for (const asset of assets) {
      const hadRef = (asset.refKeys ?? []).some((rk) => removeRefs.has(rk));
      if (!hadRef) continue;
      released++;
      const remaining = (asset.refKeys ?? []).filter((rk) => !removeRefs.has(rk));
      const stillNeededByManual = activeManualHashes.has(asset.hash.toLowerCase());
      if (remaining.length > 0 || stillNeededByManual) {
        retainedShared++;
        await offlineMusicDb.artworkAssets.put({
          ...asset,
          refKeys: remaining,
          pinned: true,
        });
      } else {
        // No offline download or manual override requires this pinned asset anymore -> demote or remove safely
        await this.deleteAssetFromStorage(asset);
        deletedAssets++;
      }
    }
    this.emit();
    return { released, retainedShared, deletedAssets };
  }

  private async deleteAssetFromStorage(asset: ArtworkAssetRecord): Promise<void> {
    const native = getNativeOfflinePlugin();
    const desk = getDesktopOfflineBridge();
    if (asset.storageBackend === 'android_native_fs' && native?.deleteArtwork) {
      await native.deleteArtwork({ hash: asset.hash, pinned: asset.pinned }).catch(() => undefined);
    } else if (asset.storageBackend === 'electron_fs' && desk?.deleteArtwork) {
      await desk.deleteArtwork({ hash: asset.hash, pinned: asset.pinned }).catch(() => undefined);
    }
    this.urlCache.invalidateHash(asset.hash);
    await offlineMusicDb.artworkAssets.delete(asset.hash);
    // Clean index entries pointing solely to this deleted unreferenced hash
    const staleIdx = await offlineMusicDb.artworkIndex.where('hash').equals(asset.hash).toArray();
    if (staleIdx.length) {
      await offlineMusicDb.artworkIndex.bulkDelete(staleIdx.map((i) => i.key));
    }
  }

  /**
   * Reference-aware bounded LRU disk cache eviction.
   * Strictly evicts ONLY unpinned (`pinned === false && refKeys.length === 0`) provider cache entries;
   * NEVER evicts pinned offline download covers or active manual overrides!
   */
  /** Prompt 1.10E: storage used by covers kept for downloads or manual covers, and by the disposable cover cache. */
  public async getStorageUsage(): Promise<{ pinnedBytes: number; cachedBytes: number; cachedCount: number }> {
    let pinnedBytes = 0;
    let cachedBytes = 0;
    let cachedCount = 0;
    for (const asset of await offlineMusicDb.artworkAssets.toArray()) {
      if (asset.pinned || asset.refKeys?.length) pinnedBytes += asset.sizeBytes || 0;
      else { cachedBytes += asset.sizeBytes || 0; cachedCount++; }
    }
    return { pinnedBytes, cachedBytes, cachedCount };
  }

  /**
   * Prompt 1.10E: clears the disposable cover cache only. Covers for offline downloads and manual covers are pinned or
   * referenced, so they stay.
   */
  public async clearUnreferencedArtwork(): Promise<{ evictedCount: number; evictedBytes: number }> {
    let evictedCount = 0;
    let evictedBytes = 0;
    for (const asset of await offlineMusicDb.artworkAssets.toArray()) {
      if (asset.pinned || asset.refKeys?.length) continue;
      await this.deleteAssetFromStorage(asset);
      evictedCount++;
      evictedBytes += asset.sizeBytes || 0;
    }
    if (evictedCount) this.emit();
    return { evictedCount, evictedBytes };
  }

  public async enforceUnpinnedCacheBudget(): Promise<{ evictedCount: number; evictedBytes: number }> {
    const all = await offlineMusicDb.artworkAssets.toArray();
    const unpinned = all
      .filter((a) => !a.pinned && (!a.refKeys || a.refKeys.length === 0))
      .sort((a, b) => a.lastAccessedAt.localeCompare(b.lastAccessedAt));

    let totalBytes = unpinned.reduce((sum, a) => sum + (a.sizeBytes || 0), 0);
    let count = unpinned.length;
    let evictedCount = 0;
    let evictedBytes = 0;

    for (const candidate of unpinned) {
      if (count <= this.unpinnedMaxEntries && totalBytes <= this.unpinnedMaxBytes) break;
      await this.deleteAssetFromStorage(candidate);
      totalBytes -= candidate.sizeBytes || 0;
      count--;
      evictedCount++;
      evictedBytes += candidate.sizeBytes || 0;
    }

    return { evictedCount, evictedBytes };
  }

  /**
   * Read-only extraction of embedded cover artwork from an already-downloaded local audio file.
   * NEVER writes to or modifies audio bytes!
   */
  private async extractEmbeddedArtworkForOfflineRecord(
    rec: OfflineTrackRecord
  ): Promise<{ bytes: Uint8Array; mimeType: SupportedArtworkMimeType; width: number; height: number; sha256: string } | null> {
    let rawBytes: Uint8Array | null = null;
    if (rec.storageBackend === 'android_native_fs') {
      const native = getNativeOfflinePlugin();
      if (native?.extractEmbeddedArtwork) {
        const res = await native.extractEmbeddedArtwork({ fileUri: rec.fileUri }).catch(() => null);
        if (res?.ok && res.found && res.base64) {
          rawBytes = base64ToBytes(res.base64);
        }
      }
    } else if (rec.storageBackend === 'electron_fs') {
      const desk = getDesktopOfflineBridge();
      if (desk?.extractEmbeddedArtwork) {
        const res = await desk.extractEmbeddedArtwork({ fileUri: rec.fileUri, profileScope: rec.profileScope }).catch(() => null);
        if (res?.ok && res.found && res.base64) {
          const buf = base64ToBytes(res.base64);
          if (buf) {
            const direct = await validateAndSanitizeArtwork(buf);
            if (direct.ok && direct.sanitizedBytes && direct.mimeType && direct.sha256) {
              return {
                bytes: direct.sanitizedBytes,
                mimeType: direct.mimeType,
                width: direct.width ?? 0,
                height: direct.height ?? 0,
                sha256: direct.sha256,
              };
            }
            const parsed = extractEmbeddedArtworkFromAudioBytes(buf);
            rawBytes = parsed?.bytes ?? null;
          }
        }
      }
    } else {
      const audioAb = await offlineMusicManager.readOfflineAudioBytes(rec);
      if (audioAb) {
        const extracted = extractEmbeddedArtworkFromAudioBytes(audioAb);
        rawBytes = extracted?.bytes ?? null;
      }
    }

    if (!rawBytes) return null;
    const validated = await validateAndSanitizeArtwork(rawBytes);
    if (!validated.ok || !validated.sanitizedBytes || !validated.mimeType || !validated.sha256) {
      return null;
    }
    return {
      bytes: validated.sanitizedBytes,
      mimeType: validated.mimeType,
      width: validated.width ?? 0,
      height: validated.height ?? 0,
      sha256: validated.sha256,
    };
  }

  /**
   * Ensures a synced/saved manual override blob from `db.blobs` is mirrored into platform-native
   * pinned artwork storage so Android Media3 and Windows SMTC receive readable local bytes/URIs offline.
   */
  private async materializeManualOverrideAsset(
    blobHash: string,
    overrideRecordId: string,
    sourceKind: 'manual_track' | 'manual_album'
  ): Promise<ArtworkAssetRecord | null> {
    const existing = await offlineMusicDb.artworkAssets.get(blobHash);
    if (existing) {
      const urls = await this.resolveAssetUrls(existing, 'full');
      if (urls) {
        const refKey = `override:${overrideRecordId}`;
        if (!existing.refKeys.includes(refKey) || !existing.pinned) {
          return (await this.pinAssetReference(blobHash, refKey)) ?? existing;
        }
        return existing;
      }
    }

    const blobData = await loadManualOverrideBlobBytes(blobHash);
    if (!blobData) return null;
    const validated = await validateAndSanitizeArtwork(blobData.bytes, { skipBrowserDecode: true });
    if (!validated.ok || !validated.mimeType) return null;

    // Keep the canonical SHA-256 hash of the synced blob (already verified on save/sync)
    return this.persistValidatedArtwork({
      bytes: blobData.bytes,
      mimeType: validated.mimeType,
      width: validated.width ?? 0,
      height: validated.height ?? 0,
      sha256: blobHash.toLowerCase(),
      sourceKind,
      pinned: true,
      refKey: `override:${overrideRecordId}`,
    });
  }

  private async upsertArtworkIndex(entry: ArtworkIndexRecord): Promise<void> {
    await offlineMusicDb.artworkIndex.put(entry);
  }

  /**
   * Unified Artwork Resolver — single source of truth for EVERY Planaday music surface.
   * Implements documented precedence, request coalescing, logical library identity,
   * zero-network offline serving when valid local art exists, and graceful error recovery.
   */
  public async resolveArtwork(input: ArtworkTargetInput): Promise<ResolvedArtwork> {
    this.ensureHooksWired();
    const logicalLibraryId =
      input.logicalLibraryId?.trim() ||
      resolveLogicalLibraryId(input.server, input.serverId);
    const variant: ArtworkDisplayVariant = input.variant ?? 'card';
    const trackKey = resolveCanonicalTrackKey(input.trackId);
    const albumKey = resolveCanonicalAlbumKey({
      albumId: input.albumId,
      album: input.albumName,
      albumArtist: input.albumArtist,
      artist: input.artistName,
      year: input.year,
    });
    // Prompt 2.1 (MUSIC-21-17): an untagged track shares the server's unknown album, whose cover belongs to some other
    // untagged file. Only the track's own cover may be used; without one the neutral placeholder is shown.
    const identity = { albumId: input.albumId, album: input.albumName, albumArtist: input.albumArtist, artist: input.artistName };
    const trustCover = (id: string | undefined) => (id && !isUntrustedAlbumCover(id, identity) ? id : undefined);
    const coverArtId = trustCover((input.coverArtId || '').trim() || undefined);
    const albumCoverArtId = hasUnknownAlbumIdentity(identity) ? undefined : (input.albumCoverArtId || '').trim() || undefined;

    const coalesceKey = [
      input.profileScope,
      logicalLibraryId,
      trackKey || '',
      albumKey || '',
      coverArtId || '',
      albumCoverArtId || '',
      variant,
      input.forceRefresh ? 'refresh' : 'std',
      input.allowRemoteFetch === false ? 'local_only' : 'auto',
    ].join('|');

    if (!input.forceRefresh) {
      const pending = this.inFlight.get(coalesceKey);
      if (pending) return pending;
    }

    const work = this.resolveArtworkInternal({
      ...input,
      logicalLibraryId,
      variant,
      trackKey,
      albumKey,
      coverArtId,
      albumCoverArtId,
    });

    this.inFlight.set(coalesceKey, work);
    try {
      return await work;
    } finally {
      if (this.inFlight.get(coalesceKey) === work) {
        this.inFlight.delete(coalesceKey);
      }
    }
  }

  private async resolveArtworkInternal(
    input: ArtworkTargetInput & {
      logicalLibraryId: string;
      variant: ArtworkDisplayVariant;
      trackKey: string | null;
      albumKey: string | null;
      coverArtId?: string;
      albumCoverArtId?: string;
    }
  ): Promise<ResolvedArtwork> {
    const { profileScope, logicalLibraryId, variant, trackKey, albumKey, coverArtId, albumCoverArtId } = input;
    const settings = input.settings ?? (await getOrInitSettings().catch(() => null));

    // --- Precedence 1 & 2: Explicit authorized manual override (track-level > album-level) ---
    const manual = await resolveManualArtworkOverride({
      profileScope,
      logicalLibraryId,
      trackId: input.trackId,
      albumId: input.albumId,
      albumName: input.albumName,
      albumArtist: input.albumArtist,
      artistName: input.artistName,
      year: input.year,
      settings,
    }).catch(() => null);

    if (manual) {
      const sourceKind: ArtworkSourceKind = manual.targetScope === 'track' ? 'manual_track' : 'manual_album';
      const asset = await this.materializeManualOverrideAsset(manual.blobHash, manual.recordId, sourceKind);
      if (asset) {
        const urls = await this.resolveAssetUrls(asset, variant);
        if (urls && urls.webUrl) {
          return {
            webUrl: urls.webUrl,
            nativeFileUri: urls.nativeFileUri,
            source: sourceKind,
            status: 'saved',
            hash: asset.hash,
            revision: manual.revision,
            mimeType: asset.mimeType,
            width: asset.width,
            height: asset.height,
            sizeBytes: asset.sizeBytes,
            localAvailable: true,
            isManualOverride: true,
            overrideScope: manual.targetScope,
            logicalLibraryId,
            lastSuccessAt: manual.updatedAt,
          };
        }
      }
    }

    // --- Precedence 3 & 4: Verified local pinned / cached artwork (ZERO remote requests!) ---
    let offlineRec: OfflineTrackRecord | null = null;
    if (input.trackId && (input.serverId || input.server?.id)) {
      const sid = input.serverId || input.server!.id;
      offlineRec = await offlineMusicManager.getOfflineRecord(profileScope, sid, input.trackId).catch(() => null);
    }

    let validLocalFallback: ResolvedArtwork | null = null;
    const indexKeys: string[] = [];
    if (trackKey) indexKeys.push(makeArtworkIndexKey(profileScope, logicalLibraryId, 'track', trackKey));
    if (albumKey) indexKeys.push(makeArtworkIndexKey(profileScope, logicalLibraryId, 'album', albumKey));
    if (coverArtId) indexKeys.push(makeArtworkIndexKey(profileScope, logicalLibraryId, 'provider', coverArtId));
    if (albumCoverArtId && albumCoverArtId !== coverArtId) {
      indexKeys.push(makeArtworkIndexKey(profileScope, logicalLibraryId, 'provider', albumCoverArtId));
    }

    // Check offline record's direct pinned hash first (skip stale manual hashes if manual override was removed!)
    const candidateHashes: Array<{ hash: string; source: ArtworkSourceKind; revision: string; lastSuccessAt?: string }> = [];
    const offlineIsStaleManual =
      offlineRec?.artworkSource === 'manual_track' || offlineRec?.artworkSource === 'manual_album';
    // Prompt 2.1: a cover pinned for an untagged download through its unknown album is not the file's own cover.
    const identity = { albumId: input.albumId, album: input.albumName, albumArtist: input.albumArtist, artist: input.artistName };
    const unknownIdentity = hasUnknownAlbumIdentity(identity);
    const offlineHashTrusted = !unknownIdentity || offlineRec?.artworkSource === 'embedded_audio'
      || (Boolean(offlineRec?.artworkKey?.startsWith('track_id:')) && !offlineRec?.artworkRevision?.startsWith('provider:al-'));
    if (offlineRec?.artworkHash && !offlineIsStaleManual && offlineHashTrusted) {
      candidateHashes.push({
        hash: offlineRec.artworkHash,
        source: offlineRec.artworkSource === 'embedded_audio' ? 'embedded_audio' : 'local_pinned',
        revision: offlineRec.artworkRevision || `sha256:${offlineRec.artworkHash.slice(0, 12)}`,
        lastSuccessAt: offlineRec.artworkLastSuccessAt || offlineRec.artworkUpdatedAt,
      });
    }

    const indexRows = indexKeys.length ? await offlineMusicDb.artworkIndex.bulkGet(indexKeys) : [];
    let knownUnavailable = false;
    let lastRecordedError: string | undefined;

    for (const row of indexRows) {
      if (!row) continue;
      if (row.sourceKind === 'manual_track' || row.sourceKind === 'manual_album') continue;
      if (unknownIdentity && row.sourceKind !== 'embedded_audio' && isUntrustedAlbumCover(row.providerCoverId, identity)) continue;
      if (row.hash) {
        if (!candidateHashes.some((c) => c.hash === row.hash)) {
          candidateHashes.push({
            hash: row.hash,
            source: row.sourceKind,
            revision: row.revision,
            lastSuccessAt: row.lastSuccessAt,
          });
        }
      } else if (row.status === 'unavailable_from_source' && (!row.unavailableUntilMs || row.unavailableUntilMs > Date.now())) {
        knownUnavailable = true;
        lastRecordedError = row.lastError;
      } else if (row.lastError) {
        lastRecordedError = row.lastError;
      }
    }

    for (const cand of candidateHashes) {
      const asset = await offlineMusicDb.artworkAssets.get(cand.hash);
      if (!asset) continue;
      const urls = await this.resolveAssetUrls(asset, variant);
      if (urls && urls.webUrl) {
        // Touch lastAccessedAt softly for LRU ordering
        const now = new Date().toISOString();
        if (asset.lastAccessedAt.slice(0, 16) !== now.slice(0, 16)) {
          void offlineMusicDb.artworkAssets.update(asset.hash, { lastAccessedAt: now }).catch(() => undefined);
        }
        const resolvedLocal: ResolvedArtwork = {
          webUrl: urls.webUrl,
          nativeFileUri: urls.nativeFileUri,
          source: asset.pinned ? (cand.source === 'embedded_audio' ? 'embedded_audio' : 'local_pinned') : 'local_cache',
          status: 'saved',
          hash: asset.hash,
          revision: cand.revision,
          mimeType: asset.mimeType,
          width: asset.width,
          height: asset.height,
          sizeBytes: asset.sizeBytes,
          localAvailable: true,
          isManualOverride: false,
          overrideScope: null,
          logicalLibraryId,
          lastSuccessAt: cand.lastSuccessAt || asset.lastVerifiedAt,
        };
        if (!input.forceRefresh) {
          return resolvedLocal;
        }
        validLocalFallback = resolvedLocal;
        break;
      } else if (offlineRec && offlineRec.artworkHash === cand.hash) {
        // Stored local file vanished or corrupted: mark corrupted so repair/re-fetch recovers cleanly
        await offlineMusicDb.downloads.update(offlineRec.key, {
          artworkStatus: 'corrupted',
          artworkLastError: 'Local artwork file missing or corrupted on disk.',
        }).catch(() => undefined);
      }
    }

    // --- Precedence 5: Read-only embedded artwork from local downloaded audio ---
    if (offlineRec && !validLocalFallback) {
      const embedded = await this.extractEmbeddedArtworkForOfflineRecord(offlineRec);
      if (embedded) {
        const asset = await this.persistValidatedArtwork({
          bytes: embedded.bytes,
          mimeType: embedded.mimeType,
          width: embedded.width,
          height: embedded.height,
          sha256: embedded.sha256,
          sourceKind: 'embedded_audio',
          pinned: true,
          refKey: `offline:${offlineRec.key}`,
        });
        const now = new Date().toISOString();
        const rev = `embedded:${asset.hash.slice(0, 12)}`;
        await this.indexResolvedAsset(profileScope, logicalLibraryId, {
          trackKey,
          albumKey,
          providerCoverId: coverArtId,
          hash: asset.hash,
          revision: rev,
          sourceKind: 'embedded_audio',
        });
        await this.updateOfflineRecordArtworkMeta(offlineRec, asset, {
          logicalLibraryId,
          source: 'embedded_audio',
          status: 'saved',
          revision: rev,
          now,
        });
        const urls = await this.resolveAssetUrls(asset, variant);
        if (urls && urls.webUrl) {
          return {
            webUrl: urls.webUrl,
            nativeFileUri: urls.nativeFileUri,
            source: 'embedded_audio',
            status: 'saved',
            hash: asset.hash,
            revision: rev,
            mimeType: asset.mimeType,
            width: asset.width,
            height: asset.height,
            sizeBytes: asset.sizeBytes,
            localAvailable: true,
            isManualOverride: false,
            overrideScope: null,
            logicalLibraryId,
            lastSuccessAt: now,
          };
        }
      }
    }

    // --- Precedence 6: Trusted Navidrome provider `getCoverArt` (only when allowed & online) ---
    const isOnline = typeof navigator === 'undefined' || navigator.onLine !== false;
    const allowRemote = input.allowRemoteFetch !== false && isOnline;
    const coverIdsToTry = [coverArtId, albumCoverArtId].filter(
      (id, idx, arr): id is string => Boolean(id) && arr.indexOf(id) === idx
    );

    if (allowRemote && input.server && coverIdsToTry.length > 0 && (!knownUnavailable || input.forceRefresh)) {
      const sizePx = variant === 'full' ? 600 : 320;
      for (const cid of coverIdsToTry) {
        const fetched = await this.fetchAndPersistProviderCoverCoalesced(
          profileScope,
          logicalLibraryId,
          input.server!,
          cid,
          albumKey,
          sizePx,
          {
            settings,
            fetchImpl: input.fetchImpl,
            signal: input.signal,
            forceRefresh: input.forceRefresh,
            pinOfflineKey: offlineRec?.key,
          }
        );

        if (fetched.ok) {
          let asset = fetched.asset;
          const shouldPin = Boolean(offlineRec);
          if (offlineRec && (!asset.pinned || !asset.refKeys.includes(`offline:${offlineRec.key}`))) {
            asset = (await this.pinAssetReference(asset.hash, `offline:${offlineRec.key}`)) ?? asset;
          }
          if (offlineRec) {
            await this.updateOfflineRecordArtworkMeta(offlineRec, asset, {
              logicalLibraryId,
              source: 'local_pinned',
              status: 'saved',
              revision: fetched.revision,
              now: fetched.now,
            });
          }
          const urls = await this.resolveAssetUrls(asset, variant);
          if (urls && urls.webUrl) {
            return {
              webUrl: urls.webUrl,
              nativeFileUri: urls.nativeFileUri,
              source: shouldPin ? 'local_pinned' : 'navidrome_provider',
              status: 'saved',
              hash: asset.hash,
              revision: fetched.revision,
              mimeType: asset.mimeType,
              width: asset.width,
              height: asset.height,
              sizeBytes: asset.sizeBytes,
              localAvailable: true,
              isManualOverride: false,
              overrideScope: null,
              logicalLibraryId,
              lastSuccessAt: fetched.now,
            };
          }
        } else {
          lastRecordedError = sanitizeArtworkDiagnosticText(fetched.error);
          this.recordEvent(fetched.reason, lastRecordedError);
          if (fetched.reason === 'unavailable_from_source') {
            knownUnavailable = true;
            await this.recordUnavailableCover(profileScope, logicalLibraryId, cid, albumKey, lastRecordedError);
            continue;
          }
          if (fetched.reason === 'auth_error' || fetched.reason === 'untrusted_redirect') {
            break;
          }
        }
      }
    }

    // Never destroy or hide a valid cached cover because of a temporary outage, HTTP error, or refresh failure!
    if (validLocalFallback) {
      return {
        ...validLocalFallback,
        lastError: lastRecordedError,
      };
    }

    // --- Precedence 7: Safe built-in placeholder ---
    const finalStatus: OfflineArtworkStatus = knownUnavailable
      ? 'unavailable_from_source'
      : !coverIdsToTry.length
        ? 'unavailable_from_source'
        : !isOnline
          ? 'missing'
          : lastRecordedError
            ? 'failed'
            : 'missing';

    return makePlaceholderArtwork(logicalLibraryId, finalStatus, lastRecordedError);
  }

  private async indexResolvedAsset(
    profileScope: string,
    logicalLibraryId: string,
    opts: {
      trackKey: string | null;
      albumKey: string | null;
      providerCoverId?: string;
      hash: string;
      revision: string;
      sourceKind: ArtworkSourceKind;
    }
  ): Promise<void> {
    const now = new Date().toISOString();
    const rows: ArtworkIndexRecord[] = [];
    if (opts.providerCoverId) {
      rows.push({
        key: makeArtworkIndexKey(profileScope, logicalLibraryId, 'provider', opts.providerCoverId),
        profileScope,
        logicalLibraryId,
        entityScope: 'provider',
        entityId: opts.providerCoverId,
        hash: opts.hash,
        revision: opts.revision,
        sourceKind: opts.sourceKind,
        status: 'saved',
        providerCoverId: opts.providerCoverId,
        lastSuccessAt: now,
        updatedAt: now,
      });
    }
    if (opts.albumKey) {
      rows.push({
        key: makeArtworkIndexKey(profileScope, logicalLibraryId, 'album', opts.albumKey),
        profileScope,
        logicalLibraryId,
        entityScope: 'album',
        entityId: opts.albumKey,
        hash: opts.hash,
        revision: opts.revision,
        sourceKind: opts.sourceKind,
        status: 'saved',
        providerCoverId: opts.providerCoverId,
        lastSuccessAt: now,
        updatedAt: now,
      });
    }
    if (opts.trackKey) {
      rows.push({
        key: makeArtworkIndexKey(profileScope, logicalLibraryId, 'track', opts.trackKey),
        profileScope,
        logicalLibraryId,
        entityScope: 'track',
        entityId: opts.trackKey,
        hash: opts.hash,
        revision: opts.revision,
        sourceKind: opts.sourceKind,
        status: 'saved',
        providerCoverId: opts.providerCoverId,
        lastSuccessAt: now,
        updatedAt: now,
      });
    }
    if (rows.length) {
      await offlineMusicDb.artworkIndex.bulkPut(rows);
    }
  }

  private async recordUnavailableCover(
    profileScope: string,
    logicalLibraryId: string,
    providerCoverId: string,
    albumKey: string | null,
    error: string
  ): Promise<void> {
    const now = new Date().toISOString();
    const unavailableUntilMs = Date.now() + UNAVAILABLE_BACKOFF_MS;
    await this.upsertArtworkIndex({
      key: makeArtworkIndexKey(profileScope, logicalLibraryId, 'provider', providerCoverId),
      profileScope,
      logicalLibraryId,
      entityScope: 'provider',
      entityId: providerCoverId,
      hash: null,
      revision: `unavailable:${providerCoverId}`,
      sourceKind: 'placeholder',
      status: 'unavailable_from_source',
      providerCoverId,
      lastFailureAt: now,
      lastError: sanitizeArtworkDiagnosticText(error),
      unavailableUntilMs,
      updatedAt: now,
    });
    if (albumKey) {
      const existingAlbum = await offlineMusicDb.artworkIndex.get(
        makeArtworkIndexKey(profileScope, logicalLibraryId, 'album', albumKey)
      );
      // Never overwrite a valid cached album cover with an unavailable marker
      if (!existingAlbum?.hash) {
        await this.upsertArtworkIndex({
          key: makeArtworkIndexKey(profileScope, logicalLibraryId, 'album', albumKey),
          profileScope,
          logicalLibraryId,
          entityScope: 'album',
          entityId: albumKey,
          hash: null,
          revision: `unavailable:${albumKey}`,
          sourceKind: 'placeholder',
          status: 'unavailable_from_source',
          providerCoverId,
          lastFailureAt: now,
          lastError: sanitizeArtworkDiagnosticText(error),
          unavailableUntilMs,
          updatedAt: now,
        });
      }
    }
  }

  private async updateOfflineRecordArtworkMeta(
    rec: OfflineTrackRecord,
    asset: ArtworkAssetRecord | null,
    opts: {
      logicalLibraryId: string;
      source: ArtworkSourceKind;
      status: OfflineArtworkStatus;
      revision: string;
      now: string;
      lastError?: string;
      unavailableProviderId?: string;
    }
  ): Promise<OfflineTrackRecord> {
    const updated: OfflineTrackRecord = {
      ...rec,
      // Strictly preserve audio identity, fileUri, sizeBytes, sha256, playlistIds, downloadedAt!
      logicalLibraryId: opts.logicalLibraryId,
      artworkKey: resolveCanonicalAlbumKey(rec.track) || resolveCanonicalTrackKey(rec.trackId) || undefined,
      artworkHash: asset?.hash ?? rec.artworkHash,
      artworkRevision: opts.revision,
      artworkSource: opts.source,
      artworkStatus: opts.status,
      artworkLocalUri: asset?.localUri ?? rec.artworkLocalUri,
      artworkMimeType: asset?.mimeType ?? rec.artworkMimeType,
      artworkSizeBytes: asset?.sizeBytes ?? rec.artworkSizeBytes,
      artworkWidth: asset?.width ?? rec.artworkWidth,
      artworkHeight: asset?.height ?? rec.artworkHeight,
      artworkUpdatedAt: opts.now,
      artworkLastSuccessAt: opts.status === 'saved' ? opts.now : rec.artworkLastSuccessAt,
      artworkLastError: opts.lastError ? sanitizeArtworkDiagnosticText(opts.lastError) : undefined,
      artworkUnavailableProviderId: opts.unavailableProviderId,
    };
    await offlineMusicDb.downloads.put(updated);
    return updated;
  }

  /**
   * Acquires & pins artwork alongside a newly downloaded audio track.
   * Audio remains immediately available offline even if artwork is unavailable or fails.
   */
  public async acquireAndPersistOfflineTrackArtwork(
    record: OfflineTrackRecord,
    server: NavidromeServerConfig,
    opts: {
      settings?: ArtworkTargetInput['settings'];
      fetchImpl?: typeof fetch;
      audioBytes?: ArrayBuffer;
    } = {}
  ): Promise<OfflineTrackRecord> {
    const logicalLibraryId = resolveLogicalLibraryId(server, record.serverId);
    const now = new Date().toISOString();
    const albumKey = resolveCanonicalAlbumKey(record.track);
    const trackKey = resolveCanonicalTrackKey(record.trackId);
    // Prompt 2.1: an untagged track never adopts its unknown album's shared cover.
    const recordCover = trustedTrackCoverArtId(record.track);

    // 1. Check active manual override first
    const manual = await resolveManualArtworkOverride({
      profileScope: record.profileScope,
      logicalLibraryId,
      trackId: record.trackId,
      albumId: record.albumId || record.track.albumId,
      albumName: record.track.album,
      albumArtist: record.track.albumArtist,
      artistName: record.track.artist,
      year: record.track.year,
      settings: opts.settings,
    }).catch(() => null);

    if (manual) {
      const sourceKind: ArtworkSourceKind = manual.targetScope === 'track' ? 'manual_track' : 'manual_album';
      const asset = await this.materializeManualOverrideAsset(manual.blobHash, manual.recordId, sourceKind);
      if (asset) {
        await this.pinAssetReference(asset.hash, `offline:${record.key}`);
        const updated = await this.updateOfflineRecordArtworkMeta(record, asset, {
          logicalLibraryId,
          source: sourceKind,
          status: 'saved',
          revision: manual.revision,
          now,
        });
        this.emit();
        return updated;
      }
    }

    // 2. Reuse existing verified album/provider artwork in local store (album-level deduplication!)
    const lookupKeys = [
      albumKey ? makeArtworkIndexKey(record.profileScope, logicalLibraryId, 'album', albumKey) : null,
      recordCover
        ? makeArtworkIndexKey(record.profileScope, logicalLibraryId, 'provider', recordCover)
        : null,
    ].filter((x): x is string => Boolean(x));

    for (const key of lookupKeys) {
      const idx = await offlineMusicDb.artworkIndex.get(key);
      if (idx?.hash) {
        const asset = await offlineMusicDb.artworkAssets.get(idx.hash);
        if (asset && (await this.resolveAssetUrls(asset, 'full'))) {
          const pinned = (await this.pinAssetReference(asset.hash, `offline:${record.key}`)) ?? asset;
          const updated = await this.updateOfflineRecordArtworkMeta(record, pinned, {
            logicalLibraryId,
            source: pinned.sourceKind === 'embedded_audio' ? 'embedded_audio' : 'local_pinned',
            status: 'saved',
            revision: idx.revision,
            now,
          });
          this.emit();
          return updated;
        }
      }
    }

    // 3. Try trusted Navidrome provider `getCoverArt`
    let lastError: string | undefined;
    let unavailableFromProvider = false;
    if (recordCover) {
      const fetched = await fetchNavidromeCoverArtBytes(server, recordCover, 600, {
        settings: opts.settings,
        fetchImpl: opts.fetchImpl,
      });
      if (fetched.ok) {
        const validated = await validateAndSanitizeArtwork(fetched.bytes);
        if (validated.ok && validated.sanitizedBytes && validated.mimeType && validated.sha256) {
          const asset = await this.persistValidatedArtwork({
            bytes: validated.sanitizedBytes,
            mimeType: validated.mimeType,
            width: validated.width ?? 0,
            height: validated.height ?? 0,
            sha256: validated.sha256,
            sourceKind: 'local_pinned',
            pinned: true,
            refKey: `offline:${record.key}`,
          });
          const rev = `provider:${recordCover}:${asset.hash.slice(0, 12)}`;
          await this.indexResolvedAsset(record.profileScope, logicalLibraryId, {
            trackKey,
            albumKey,
            providerCoverId: recordCover,
            hash: asset.hash,
            revision: rev,
            sourceKind: 'local_pinned',
          });
          const updated = await this.updateOfflineRecordArtworkMeta(record, asset, {
            logicalLibraryId,
            source: 'local_pinned',
            status: 'saved',
            revision: rev,
            now,
          });
          this.emit();
          return updated;
        }
        lastError = validated.error || 'Provider artwork failed validation.';
      } else {
        lastError = fetched.error;
        if (fetched.reason === 'unavailable_from_source') {
          unavailableFromProvider = true;
          await this.recordUnavailableCover(record.profileScope, logicalLibraryId, recordCover, albumKey, fetched.error);
        }
      }
    } else {
      unavailableFromProvider = true;
    }

    // 4. Fallback to embedded artwork from the just-downloaded audio bytes (read-only!)
    let embeddedBytes: Uint8Array | null = null;
    if (opts.audioBytes) {
      embeddedBytes = extractEmbeddedArtworkFromAudioBytes(opts.audioBytes)?.bytes ?? null;
    }
    const embedded = embeddedBytes
      ? await validateAndSanitizeArtwork(embeddedBytes).then((v) =>
          v.ok && v.sanitizedBytes && v.mimeType && v.sha256
            ? { bytes: v.sanitizedBytes, mimeType: v.mimeType, width: v.width ?? 0, height: v.height ?? 0, sha256: v.sha256 }
            : null
        )
      : await this.extractEmbeddedArtworkForOfflineRecord(record);

    if (embedded) {
      const asset = await this.persistValidatedArtwork({
        bytes: embedded.bytes,
        mimeType: embedded.mimeType,
        width: embedded.width,
        height: embedded.height,
        sha256: embedded.sha256,
        sourceKind: 'embedded_audio',
        pinned: true,
        refKey: `offline:${record.key}`,
      });
      const rev = `embedded:${asset.hash.slice(0, 12)}`;
      await this.indexResolvedAsset(record.profileScope, logicalLibraryId, {
        trackKey,
        albumKey,
        providerCoverId: recordCover,
        hash: asset.hash,
        revision: rev,
        sourceKind: 'embedded_audio',
      });
      const updated = await this.updateOfflineRecordArtworkMeta(record, asset, {
        logicalLibraryId,
        source: 'embedded_audio',
        status: 'saved',
        revision: rev,
        now,
      });
      this.emit();
      return updated;
    }

    // Audio is still verified & playable offline; record distinct independent artwork status!
    const status: OfflineArtworkStatus = unavailableFromProvider
      ? 'unavailable_from_source'
      : lastError
        ? 'failed'
        : 'missing';
    const updated = await this.updateOfflineRecordArtworkMeta(record, null, {
      logicalLibraryId,
      source: 'placeholder',
      status,
      revision: `status:${status}`,
      now,
      lastError,
      unavailableProviderId: unavailableFromProvider ? (recordCover || '__none__') : undefined,
    });
    this.emit();
    return updated;
  }

  /**
   * Non-destructive, idempotent, resumable backfill & repair for existing offline downloads.
   * NEVER redownloads audio, NEVER modifies audio bytes or audio SHA-256, and preserves all
   * ratings, listening history, playlists, favorites, queue, and existing manual overrides.
   */
  public async repairOfflineArtwork(opts: {
    profileScope: string;
    servers: NavidromeServerConfig[];
    settings?: ArtworkTargetInput['settings'];
    trackKeys?: string[];
    albumIds?: string[];
    forceRefresh?: boolean;
    respectWifiPreference?: boolean;
    maxConcurrency?: number;
    fetchImpl?: typeof fetch;
    onProgress?: (progress: ArtworkRepairProgress) => void;
    /** Optional testing hook invoked after each group completes (enables interruption/resume testing). */
    afterGroupHook?: (groupIndex: number) => void | Promise<void>;
  }): Promise<ArtworkRepairProgress> {
    if (this.activeRepairPromise) {
      return this.activeRepairPromise;
    }

    const work = this.runRepairInternal(opts);
    this.activeRepairPromise = work;
    try {
      return await work;
    } finally {
      if (this.activeRepairPromise === work) {
        this.activeRepairPromise = null;
      }
    }
  }

  public cancelArtworkRepair(): void {
    this.repairCancelled = true;
    if (this.repairState.running) {
      this.repairState = { ...this.repairState, cancelled: true, phase: 'cancelled' };
      this.emit();
    }
  }

  private async runRepairInternal(opts: Parameters<MusicArtworkManager['repairOfflineArtwork']>[0]): Promise<ArtworkRepairProgress> {
    this.repairCancelled = false;
    const startedAt = new Date().toISOString();
    const emitProgress = (patch: Partial<ArtworkRepairProgress>) => {
      this.repairState = { ...this.repairState, ...patch };
      opts.onProgress?.(this.repairState);
      this.emit();
    };

    emitProgress({
      running: true,
      cancelled: false,
      phase: 'scanning',
      totalTracks: 0,
      processedTracks: 0,
      repaired: 0,
      alreadyValid: 0,
      unavailableUpstream: 0,
      failed: 0,
      skippedOffline: 0,
      currentLabel: 'Scanning offline downloads…',
      startedAt,
      finishedAt: null,
      lastError: undefined,
    });

    const allDownloads = await offlineMusicManager.listOfflineTracks(opts.profileScope);
    const trackKeySet = opts.trackKeys?.length ? new Set(opts.trackKeys) : null;
    const albumIdSet = opts.albumIds?.length ? new Set(opts.albumIds) : null;
    const targets = allDownloads.filter((rec) => {
      if (trackKeySet && !trackKeySet.has(rec.key) && !trackKeySet.has(rec.trackId)) return false;
      if (albumIdSet && !albumIdSet.has(rec.albumId || rec.track.albumId || '')) return false;
      return true;
    });

    const serverById = new Map<string, NavidromeServerConfig>();
    for (const s of opts.servers) serverById.set(s.id, s);

    // Deduplicate work by (logicalLibraryId, albumKey || providerCoverId || trackId)
    const groups = new Map<string, { server: NavidromeServerConfig | null; logicalLibraryId: string; records: OfflineTrackRecord[] }>();
    for (const rec of targets) {
      const server = serverById.get(rec.serverId) ?? null;
      const logicalLibraryId = rec.logicalLibraryId || resolveLogicalLibraryId(server, rec.serverId);
      const albumKey = resolveCanonicalAlbumKey(rec.track);
      const dedupeKey = `${logicalLibraryId}|${albumKey || trustedTrackCoverArtId(rec.track) || rec.trackId}`;
      const bucket = groups.get(dedupeKey) ?? { server, logicalLibraryId, records: [] };
      bucket.records.push(rec);
      groups.set(dedupeKey, bucket);
    }

    emitProgress({
      phase: 'repairing',
      totalTracks: targets.length,
      currentLabel: targets.length ? `Checking ${targets.length} offline song(s)…` : 'No offline songs require repair.',
    });

    const groupList = Array.from(groups.values());
    const concurrency = Math.max(1, Math.min(4, opts.maxConcurrency ?? 2));
    const sem = new AsyncSemaphore(concurrency);
    const isOnline = typeof navigator === 'undefined' || navigator.onLine !== false;
    const wifiBlocked =
      Boolean(opts.respectWifiPreference) &&
      Boolean(opts.settings?.musicConfig?.wifiOnlyDownloads) &&
      !isWifiConnectionAvailable();
    const allowNetwork = isOnline && !wifiBlocked;

    let completedGroups = 0;

    await Promise.all(
      groupList.map((group) =>
        sem.run(async () => {
          if (this.repairCancelled) return;
          const groupIdx = completedGroups++;
          const lead = group.records[0];
          const albumLabel = lead.track.album || lead.track.title;
          emitProgress({ currentLabel: albumLabel });

          // Process each group: dedupe provider/embedded extraction ONCE per album while respecting track overrides!
          let sharedAsset: ArtworkAssetRecord | null = null;
          let sharedSource: ArtworkSourceKind = 'local_pinned';
          let sharedRevision = '';
          let groupUnavailable = false;
          let groupError: string | undefined;
          let fetchedGroupRemote = false;

          for (const rec of group.records) {
            if (this.repairCancelled) return;
            const now = new Date().toISOString();

            // 1. Check manual override (track > album) — NEVER overwrite manual overrides!
            const manual = await resolveManualArtworkOverride({
              profileScope: rec.profileScope,
              logicalLibraryId: group.logicalLibraryId,
              trackId: rec.trackId,
              albumId: rec.albumId || rec.track.albumId,
              albumName: rec.track.album,
              albumArtist: rec.track.albumArtist,
              artistName: rec.track.artist,
              year: rec.track.year,
              settings: opts.settings,
            }).catch(() => null);

            if (manual) {
              const sourceKind: ArtworkSourceKind = manual.targetScope === 'track' ? 'manual_track' : 'manual_album';
              const asset = await this.materializeManualOverrideAsset(manual.blobHash, manual.recordId, sourceKind);
              if (asset) {
                await this.pinAssetReference(asset.hash, `offline:${rec.key}`);
                const wasAlreadySynced = rec.artworkStatus === 'saved' && rec.artworkHash === asset.hash && rec.artworkSource === sourceKind;
                await this.updateOfflineRecordArtworkMeta(rec, asset, {
                  logicalLibraryId: group.logicalLibraryId,
                  source: sourceKind,
                  status: 'saved',
                  revision: manual.revision,
                  now,
                });
                emitProgress({
                  processedTracks: this.repairState.processedTracks + 1,
                  alreadyValid: this.repairState.alreadyValid + (wasAlreadySynced ? 1 : 0),
                  repaired: this.repairState.repaired + (wasAlreadySynced ? 0 : 1),
                });
                continue;
              }
            }

            // 2. Validate existing local artwork on the record (idempotent fast-path!)
            if (!opts.forceRefresh && rec.artworkStatus === 'saved' && rec.artworkHash) {
              const existingAsset = await offlineMusicDb.artworkAssets.get(rec.artworkHash);
              if (existingAsset && (await this.resolveAssetUrls(existingAsset, 'full'))) {
                if (!sharedAsset) {
                  sharedAsset = existingAsset;
                  sharedSource = rec.artworkSource || 'local_pinned';
                  sharedRevision = rec.artworkRevision || `sha256:${existingAsset.hash.slice(0, 12)}`;
                }
                emitProgress({
                  processedTracks: this.repairState.processedTracks + 1,
                  alreadyValid: this.repairState.alreadyValid + 1,
                });
                continue;
              }
            }

            // 3. Skip items confirmed unavailable upstream unless user requested explicit forceRefresh
            if (
              !opts.forceRefresh &&
              rec.artworkStatus === 'unavailable_from_source' &&
              rec.artworkUnavailableProviderId === (trustedTrackCoverArtId(rec.track) || '__none__')
            ) {
              emitProgress({
                processedTracks: this.repairState.processedTracks + 1,
                unavailableUpstream: this.repairState.unavailableUpstream + 1,
              });
              continue;
            }

            // 4. Reuse album's already-recovered sharedAsset in this repair pass
            if (sharedAsset) {
              const pinned = (await this.pinAssetReference(sharedAsset.hash, `offline:${rec.key}`)) ?? sharedAsset;
              await this.updateOfflineRecordArtworkMeta(rec, pinned, {
                logicalLibraryId: group.logicalLibraryId,
                source: sharedSource,
                status: 'saved',
                revision: sharedRevision,
                now,
              });
              emitProgress({
                processedTracks: this.repairState.processedTracks + 1,
                repaired: this.repairState.repaired + 1,
              });
              continue;
            }

            // 5. Check existing valid cached artwork in artworkIndex for this logical library
            const albumKey = resolveCanonicalAlbumKey(rec.track);
            const recCover = trustedTrackCoverArtId(rec.track);
            const idxCandidates = [
              albumKey ? makeArtworkIndexKey(rec.profileScope, group.logicalLibraryId, 'album', albumKey) : null,
              recCover ? makeArtworkIndexKey(rec.profileScope, group.logicalLibraryId, 'provider', recCover) : null,
            ].filter((x): x is string => Boolean(x));

            if (!opts.forceRefresh) {
              for (const ik of idxCandidates) {
                const idx = await offlineMusicDb.artworkIndex.get(ik);
                if (idx?.hash) {
                  const found = await offlineMusicDb.artworkAssets.get(idx.hash);
                  if (found && (await this.resolveAssetUrls(found, 'full'))) {
                    sharedAsset = (await this.pinAssetReference(found.hash, `offline:${rec.key}`)) ?? found;
                    sharedSource = found.sourceKind === 'embedded_audio' ? 'embedded_audio' : 'local_pinned';
                    sharedRevision = idx.revision;
                    break;
                  }
                }
              }
            }

            // 6. Try trusted Navidrome provider ONCE per album group (when online & permitted)
            if (!sharedAsset && !fetchedGroupRemote && allowNetwork && group.server && recCover) {
              fetchedGroupRemote = true;
              const fetched = await fetchNavidromeCoverArtBytes(group.server, recCover, 600, {
                settings: opts.settings,
                fetchImpl: opts.fetchImpl,
              });
              if (fetched.ok) {
                const validated = await validateAndSanitizeArtwork(fetched.bytes);
                if (validated.ok && validated.sanitizedBytes && validated.mimeType && validated.sha256) {
                  sharedAsset = await this.persistValidatedArtwork({
                    bytes: validated.sanitizedBytes,
                    mimeType: validated.mimeType,
                    width: validated.width ?? 0,
                    height: validated.height ?? 0,
                    sha256: validated.sha256,
                    sourceKind: 'local_pinned',
                    pinned: true,
                    refKey: `offline:${rec.key}`,
                  });
                  sharedSource = 'local_pinned';
                  sharedRevision = `provider:${recCover}:${sharedAsset.hash.slice(0, 12)}`;
                  await this.indexResolvedAsset(rec.profileScope, group.logicalLibraryId, {
                    trackKey: resolveCanonicalTrackKey(rec.trackId),
                    albumKey,
                    providerCoverId: recCover,
                    hash: sharedAsset.hash,
                    revision: sharedRevision,
                    sourceKind: 'local_pinned',
                  });
                } else {
                  groupError = validated.error || 'Provider image failed validation.';
                }
              } else {
                groupError = fetched.error;
                if (fetched.reason === 'unavailable_from_source') {
                  groupUnavailable = true;
                  await this.recordUnavailableCover(rec.profileScope, group.logicalLibraryId, recCover, albumKey, fetched.error);
                }
              }
            }

            // 7. Fallback: read-only embedded artwork extraction from downloaded local audio (works offline!)
            if (!sharedAsset) {
              const embedded = await this.extractEmbeddedArtworkForOfflineRecord(rec);
              if (embedded) {
                sharedAsset = await this.persistValidatedArtwork({
                  bytes: embedded.bytes,
                  mimeType: embedded.mimeType,
                  width: embedded.width,
                  height: embedded.height,
                  sha256: embedded.sha256,
                  sourceKind: 'embedded_audio',
                  pinned: true,
                  refKey: `offline:${rec.key}`,
                });
                sharedSource = 'embedded_audio';
                sharedRevision = `embedded:${sharedAsset.hash.slice(0, 12)}`;
                await this.indexResolvedAsset(rec.profileScope, group.logicalLibraryId, {
                  trackKey: resolveCanonicalTrackKey(rec.trackId),
                  albumKey,
                  providerCoverId: recCover,
                  hash: sharedAsset.hash,
                  revision: sharedRevision,
                  sourceKind: 'embedded_audio',
                });
              }
            }

            // 8. Commit validated cover OR preserve existing valid cover if forceRefresh failed!
            if (sharedAsset) {
              const pinned = (await this.pinAssetReference(sharedAsset.hash, `offline:${rec.key}`)) ?? sharedAsset;
              await this.updateOfflineRecordArtworkMeta(rec, pinned, {
                logicalLibraryId: group.logicalLibraryId,
                source: sharedSource,
                status: 'saved',
                revision: sharedRevision,
                now,
              });
              emitProgress({
                processedTracks: this.repairState.processedTracks + 1,
                repaired: this.repairState.repaired + 1,
              });
            } else if (opts.forceRefresh && rec.artworkHash) {
              // Validate replacement BEFORE discarding existing valid artwork!
              const existingAsset = await offlineMusicDb.artworkAssets.get(rec.artworkHash);
              if (existingAsset && (await this.resolveAssetUrls(existingAsset, 'full'))) {
                emitProgress({
                  processedTracks: this.repairState.processedTracks + 1,
                  alreadyValid: this.repairState.alreadyValid + 1,
                  lastError: groupError ? sanitizeArtworkDiagnosticText(groupError) : undefined,
                });
                continue;
              }
            } else {
              const noCoverId = !recCover;
              const status: OfflineArtworkStatus =
                groupUnavailable || noCoverId
                  ? 'unavailable_from_source'
                  : !allowNetwork
                    ? 'pending'
                    : 'failed';
              await this.updateOfflineRecordArtworkMeta(rec, null, {
                logicalLibraryId: group.logicalLibraryId,
                source: 'placeholder',
                status,
                revision: `status:${status}`,
                now,
                lastError: groupError || (!allowNetwork ? 'Queued until connectivity / Wi-Fi returns.' : undefined),
                unavailableProviderId: status === 'unavailable_from_source' ? (recCover || '__none__') : undefined,
              });
              emitProgress({
                processedTracks: this.repairState.processedTracks + 1,
                unavailableUpstream: this.repairState.unavailableUpstream + (status === 'unavailable_from_source' ? 1 : 0),
                skippedOffline: this.repairState.skippedOffline + (status === 'pending' ? 1 : 0),
                failed: this.repairState.failed + (status === 'failed' ? 1 : 0),
                lastError: groupError ? sanitizeArtworkDiagnosticText(groupError) : this.repairState.lastError,
              });
            }
          }

          if (opts.afterGroupHook) {
            await opts.afterGroupHook(groupIdx);
          }
        })
      )
    );

    const finishedAt = new Date().toISOString();
    const finalPhase: ArtworkRepairProgress['phase'] = this.repairCancelled
      ? 'cancelled'
      : !allowNetwork && this.repairState.skippedOffline > 0
        ? 'paused_offline'
        : 'completed';

    this.recordEvent(
      'repair',
      `${finalPhase}: ${this.repairState.repaired} repaired, ${this.repairState.alreadyValid} valid, ${this.repairState.unavailableUpstream} unavailable, ${this.repairState.failed} failed`
    );

    emitProgress({
      running: false,
      cancelled: this.repairCancelled,
      phase: finalPhase,
      currentLabel:
        finalPhase === 'cancelled'
          ? 'Repair cancelled (resumable)'
          : finalPhase === 'paused_offline'
            ? 'Offline: embedded covers extracted; remaining covers queued until online'
            : 'Artwork check complete',
      finishedAt,
    });
    return this.repairState;
  }

  /**
   * Deferred, non-blocking background repair for legacy downloads that lack `artworkStatus`.
   * Runs at most once per profileScope per session, respects Wi-Fi settings, and never blocks startup or playback.
   */
  public scheduleBackgroundLegacyRepair(opts: {
    profileScope: string;
    servers: NavidromeServerConfig[];
    settings?: ArtworkTargetInput['settings'];
    delayMs?: number;
  }): void {
    this.ensureHooksWired();
    if (this.backgroundRepairScheduled.has(opts.profileScope)) return;
    this.backgroundRepairScheduled.add(opts.profileScope);
    const delay = opts.delayMs ?? 1500;
    const runner = async () => {
      const downloads = await offlineMusicManager.listOfflineTracks(opts.profileScope).catch(() => []);
      const needsLegacyBackfill = downloads.some(
        (d) => !d.artworkStatus || d.artworkStatus === 'pending' || d.artworkStatus === 'corrupted'
      );
      if (!needsLegacyBackfill) return;
      await this.repairOfflineArtwork({
        profileScope: opts.profileScope,
        servers: opts.servers,
        settings: opts.settings,
        forceRefresh: false,
        respectWifiPreference: true,
        maxConcurrency: 2,
      }).catch(() => undefined);
    };
    if (typeof window !== 'undefined' && typeof window.setTimeout === 'function') {
      window.setTimeout(() => void runner(), delay);
    } else {
      void runner();
    }
  }

  /**
   * Saves a manual album or track cover override, pins its local copy for offline/Media3 use,
   * updates matching offline download records (without touching audio), and notifies all UI & native surfaces.
   */
  public async saveManualCover(input: SaveManualArtworkOverrideInput): Promise<SaveManualArtworkOverrideResult> {
    this.ensureHooksWired();
    const res = await saveManualArtworkOverride(input);
    if (!res.ok || !res.blobHash || !res.mimeType || !res.sanitizedBytes || !res.record) {
      return res;
    }

    const sourceKind: ArtworkSourceKind = input.targetScope === 'track' ? 'manual_track' : 'manual_album';
    const asset = await this.persistValidatedArtwork({
      bytes: res.sanitizedBytes,
      mimeType: res.mimeType,
      width: res.width ?? 0,
      height: res.height ?? 0,
      sha256: res.blobHash,
      sourceKind,
      pinned: true,
      refKey: `override:${res.record.id}`,
    });

    // Update matching offline download records so offline library & Media3 immediately reflect the manual cover
    const downloads = await offlineMusicManager.listOfflineTracks(input.profileScope);
    const now = new Date().toISOString();
    const rawTarget = input.targetId.replace(/^(?:track_id:|album_id:)/, '');

    for (const rec of downloads) {
      const recLib = rec.logicalLibraryId || resolveLogicalLibraryId(null, rec.serverId);
      if (recLib !== input.logicalLibraryId && rec.serverId !== input.serverId) continue;

      const matchesTrack = input.targetScope === 'track' && rec.trackId === rawTarget;
      const recAlbumKey = resolveCanonicalAlbumKey(rec.track);
      const matchesAlbum =
        input.targetScope === 'album' &&
        (rec.albumId === rawTarget || rec.track.albumId === rawTarget || recAlbumKey === input.targetId);

      if (!matchesTrack && !matchesAlbum) continue;

      // For album-wide overrides, preserve tracks that have an explicit track-level override!
      if (matchesAlbum && !input.replaceTrackOverrides) {
        const trackOv = await resolveManualArtworkOverride({
          profileScope: input.profileScope,
          logicalLibraryId: input.logicalLibraryId,
          trackId: rec.trackId,
          settings: input.settings,
        });
        if (trackOv && trackOv.targetScope === 'track') continue;
      }

      await this.pinAssetReference(asset.hash, `offline:${rec.key}`);
      await this.updateOfflineRecordArtworkMeta(rec, asset, {
        logicalLibraryId: input.logicalLibraryId,
        source: sourceKind,
        status: 'saved',
        revision: res.record.payload.revision,
        now,
      });
    }

    this.inFlight.clear();
    this.recordEvent('manual_override_saved', `Saved ${input.targetScope} cover (${asset.width}x${asset.height}, ${asset.sizeBytes} bytes)`);
    this.emit();
    return res;
  }

  /**
   * Removes/resets a manual cover override to provider/embedded artwork with tombstone sync protection.
   */
  public async removeManualCover(input: {
    profileScope: string;
    logicalLibraryId: string;
    serverId?: string;
    targetScope: 'album' | 'track';
    targetId: string;
    settings?: ArtworkOverrideSettingsLike | null;
  }): Promise<{ ok: boolean }> {
    this.ensureHooksWired();
    const removed = await removeManualArtworkOverride(input);
    if (!removed.ok) return { ok: false };

    // Remove the override refKey from artworkAssets (keeping the file if anything else still uses it!)
    if (removed.record && removed.removedBlobHash) {
      const asset = await offlineMusicDb.artworkAssets.get(removed.removedBlobHash);
      if (asset) {
        const refKey = `override:${removed.record.id}`;
        const remaining = (asset.refKeys ?? []).filter((r) => r !== refKey);
        if (remaining.length > 0) {
          await offlineMusicDb.artworkAssets.put({ ...asset, refKeys: remaining });
        } else {
          await this.deleteAssetFromStorage(asset);
        }
      }
    }

    // Clear manual source markers on matching offline records so they cleanly fall back to provider/embedded art
    const downloads = await offlineMusicManager.listOfflineTracks(input.profileScope);
    const rawTarget = input.targetId.replace(/^(?:track_id:|album_id:)/, '');
    for (const rec of downloads) {
      const recLib = rec.logicalLibraryId || resolveLogicalLibraryId(null, rec.serverId);
      if (recLib !== input.logicalLibraryId && rec.serverId !== input.serverId) continue;
      const matchesTrack = input.targetScope === 'track' && rec.trackId === rawTarget;
      const recAlbumKey = resolveCanonicalAlbumKey(rec.track);
      const matchesAlbum =
        input.targetScope === 'album' &&
        (rec.albumId === rawTarget || rec.track.albumId === rawTarget || recAlbumKey === input.targetId);
      if (!matchesTrack && !matchesAlbum) continue;
      if (
        (input.targetScope === 'track' && rec.artworkSource === 'manual_track') ||
        (input.targetScope === 'album' && rec.artworkSource === 'manual_album')
      ) {
        await offlineMusicDb.downloads.put({
          ...rec,
          artworkHash: undefined,
          artworkLocalUri: undefined,
          artworkSource: undefined,
          artworkStatus: 'pending',
          artworkRevision: undefined,
          artworkUpdatedAt: new Date().toISOString(),
        });
      }
    }

    this.inFlight.clear();
    if (input.serverId) invalidateNavidromeUrlCaches(input.serverId);
    this.recordEvent('manual_override_removed', `Reset ${input.targetScope} cover override to provider artwork`);
    this.emit();
    return { ok: true };
  }

  /**
   * Called when an <img> reports an unexpected load error: invalidates stale cached URL
   * and triggers a safe fallback/placeholder rather than leaving a broken icon.
   */
  public handleRenderedImageError(hash: string | null, serverId?: string): void {
    if (hash) {
      this.urlCache.invalidateHash(hash);
    }
    if (serverId) {
      invalidateNavidromeUrlCaches(serverId);
    }
    this.recordEvent('render_error', `Artwork image element reported load error${hash ? ` for ${hash.slice(0, 12)}` : ''}`);
  }

  /**
   * Privacy-conscious artwork diagnostics summary (strictly free of tokens, passwords,
   * authenticated URLs, or private filesystem paths).
   */
  public async getDiagnosticsSummary(
    profileScope: string,
    settings?: ArtworkOverrideSettingsLike | null
  ): Promise<ArtworkDiagnosticsSummary> {
    const [downloads, assets, overrides] = await Promise.all([
      offlineMusicManager.listOfflineTracks(profileScope),
      offlineMusicDb.artworkAssets.toArray(),
      listActiveManualArtworkOverrides(profileScope, undefined, settings).catch(() => []),
    ]);

    let coversSaved = 0;
    let coversPending = 0;
    let coversMissing = 0;
    let coversUnavailableUpstream = 0;
    let coversFailed = 0;
    let coversCorrupted = 0;

    const tracks: ArtworkDiagnosticsEntry[] = downloads.map((rec) => {
      const st: OfflineArtworkStatus = rec.artworkStatus ?? (rec.artworkHash ? 'saved' : 'missing');
      if (st === 'saved') coversSaved++;
      else if (st === 'pending') coversPending++;
      else if (st === 'unavailable_from_source') coversUnavailableUpstream++;
      else if (st === 'failed') coversFailed++;
      else if (st === 'corrupted') coversCorrupted++;
      else coversMissing++;

      return {
        trackId: rec.trackId,
        title: rec.track.title,
        album: rec.track.album,
        logicalLibraryId: rec.logicalLibraryId || resolveLogicalLibraryId(null, rec.serverId),
        audioDownloaded: rec.verified,
        artworkSource: rec.artworkSource ?? (rec.artworkHash ? 'local_pinned' : 'placeholder'),
        artworkStatus: st,
        localAvailable: st === 'saved' && Boolean(rec.artworkHash),
        cacheRevision: rec.artworkRevision || 'none',
        hashPrefix: rec.artworkHash ? rec.artworkHash.slice(0, 12) : 'none',
        sizeBytes: rec.artworkSizeBytes || 0,
        dimensions: rec.artworkWidth && rec.artworkHeight ? `${rec.artworkWidth}x${rec.artworkHeight}` : 'unknown',
        lastSuccessAt: rec.artworkLastSuccessAt || null,
        lastError: rec.artworkLastError ? sanitizeArtworkDiagnosticText(rec.artworkLastError) : null,
      };
    });

    let pinnedAssetCount = 0;
    let pinnedAssetBytes = 0;
    let cachedAssetCount = 0;
    let cachedAssetBytes = 0;
    for (const a of assets) {
      if (a.pinned) {
        pinnedAssetCount++;
        pinnedAssetBytes += a.sizeBytes || 0;
      } else {
        cachedAssetCount++;
        cachedAssetBytes += a.sizeBytes || 0;
      }
    }

    const manualAlbumOverrides = overrides.filter((o) => o.payload.targetScope === 'album').length;
    const manualTrackOverrides = overrides.filter((o) => o.payload.targetScope === 'track').length;

    return {
      profileScope,
      generatedAt: new Date().toISOString(),
      precedence: ARTWORK_SOURCE_PRECEDENCE,
      offlineTracksTotal: downloads.length,
      coversSaved,
      coversPending,
      coversMissing,
      coversUnavailableUpstream,
      coversFailed,
      coversCorrupted,
      manualOverridesActive: overrides.length,
      manualAlbumOverrides,
      manualTrackOverrides,
      pinnedAssetCount,
      pinnedAssetBytes,
      cachedAssetCount,
      cachedAssetBytes,
      memoryUrlEntries: this.urlCache.getStats().size,
      repairState: { ...this.repairState },
      recentEvents: [...this.recentEvents],
      tracks,
    };
  }

  public formatSanitizedDiagnosticsText(summary: ArtworkDiagnosticsSummary): string {
    const lines = [
      `Planaday Artwork Diagnostics (${summary.generatedAt})`,
      `Precedence: ${summary.precedence.join(' > ')}`,
      `Offline tracks: ${summary.offlineTracksTotal} (saved=${summary.coversSaved}, pending=${summary.coversPending}, missing=${summary.coversMissing}, unavailable_upstream=${summary.coversUnavailableUpstream}, failed=${summary.coversFailed}, corrupted=${summary.coversCorrupted})`,
      `Manual overrides: ${summary.manualOverridesActive} (album=${summary.manualAlbumOverrides}, track=${summary.manualTrackOverrides})`,
      `Storage: pinned=${summary.pinnedAssetCount} assets (${(summary.pinnedAssetBytes / 1024).toFixed(1)} KiB), cache=${summary.cachedAssetCount} assets (${(summary.cachedAssetBytes / 1024).toFixed(1)} KiB), memory_urls=${summary.memoryUrlEntries}`,
      `Repair status: ${summary.repairState.phase} (processed=${summary.repairState.processedTracks}/${summary.repairState.totalTracks}, repaired=${summary.repairState.repaired}, valid=${summary.repairState.alreadyValid}, unavailable=${summary.repairState.unavailableUpstream}, failed=${summary.repairState.failed})`,
    ];
    if (summary.recentEvents.length) {
      lines.push('Recent events:');
      for (const ev of summary.recentEvents.slice(-10)) {
        lines.push(`  - [${ev.at}] ${ev.kind}: ${sanitizeArtworkDiagnosticText(ev.detail)}`);
      }
    }
    return sanitizeArtworkDiagnosticText(lines.join('\n'));
  }

  public async __resetForTests(): Promise<void> {
    this.inFlight.clear();
    this.inFlightProviderFetch.clear();
    this.urlCache.clear();
    this.recentEvents = [];
    this.backgroundRepairScheduled.clear();
    this.repairCancelled = false;
    this.activeRepairPromise = null;
    this.unpinnedMaxBytes = DEFAULT_UNPINNED_CACHE_MAX_BYTES;
    this.unpinnedMaxEntries = DEFAULT_UNPINNED_CACHE_MAX_ENTRIES;
    this.repairState = {
      running: false,
      cancelled: false,
      phase: 'idle',
      totalTracks: 0,
      processedTracks: 0,
      repaired: 0,
      alreadyValid: 0,
      unavailableUpstream: 0,
      failed: 0,
      skippedOffline: 0,
      currentLabel: '',
      startedAt: null,
      finishedAt: null,
    };
    this.emit();
  }
}

export const musicArtworkManager = new MusicArtworkManager();

/**
 * Convenience helper for converting a NavidromeTrack into an ArtworkTargetInput.
 */
export function trackToArtworkTarget(
  track: NavidromeTrack,
  opts: {
    profileScope: string;
    server?: NavidromeServerConfig | null;
    variant?: ArtworkDisplayVariant;
    settings?: ArtworkTargetInput['settings'];
    allowRemoteFetch?: boolean;
    forceRefresh?: boolean;
    fetchImpl?: typeof fetch;
  }
): ArtworkTargetInput {
  return {
    profileScope: opts.profileScope,
    server: opts.server,
    serverId: track.serverId,
    logicalLibraryId: resolveLogicalLibraryId(opts.server, track.serverId),
    trackId: track.id,
    albumId: track.albumId,
    albumName: track.album,
    albumArtist: track.albumArtist,
    artistName: track.artist,
    year: track.year,
    coverArtId: trustedTrackCoverArtId(track),
    variant: opts.variant ?? 'card',
    settings: opts.settings,
    allowRemoteFetch: opts.allowRemoteFetch,
    forceRefresh: opts.forceRefresh,
    fetchImpl: opts.fetchImpl,
  };
}
