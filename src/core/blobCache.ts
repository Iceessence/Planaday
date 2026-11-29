/**
 * Reference-Counted Bounded LRU ObjectURL Cache for Binary Blobs.
 * Prevents unbounded URL.createObjectURL leaks AND guarantees active mounted
 * viewers never lose their ObjectURL to LRU eviction or invalidation until released.
 */

export interface CacheEntry {
  url: string;
  byteSize: number;
  createdAt: number;
  lastAccessedAt: number;
  refCount: number;
  stale: boolean;
}

export interface BlobUrlLease {
  url: string | null;
  release: () => void;
}

export class BoundedBlobUrlCache {
  private map = new Map<string, CacheEntry>();
  private staleEntries = new Set<CacheEntry>();
  private maxEntries: number;
  private pending = new Map<string, Promise<CacheEntry | null>>();
  private hits = 0;
  private misses = 0;
  private evictions = 0;

  constructor(maxEntries = 64) {
    this.maxEntries = Number.isFinite(maxEntries) ? Math.max(4, Math.floor(maxEntries)) : 64;
  }

  public setMaxEntries(limit: number): void {
    this.maxEntries = Number.isFinite(limit) ? Math.max(4, Math.floor(limit)) : 64;
    this.enforceLimit();
  }

  private getEntry(key: string): CacheEntry | null {
    const entry = this.map.get(key);
    if (!entry) {
      this.misses++;
      return null;
    }
    entry.lastAccessedAt = Date.now();
    // Refresh LRU order (delete & re-insert at tail)
    this.map.delete(key);
    this.map.set(key, entry);
    this.hits++;
    return entry;
  }

  public get(key: string): string | null {
    return this.getEntry(key)?.url ?? null;
  }

  private putEntry(key: string, url: string, byteSize = 0): CacheEntry {
    this.pending.delete(key);
    const existing = this.map.get(key);
    if (existing) {
      if (existing.url !== url) {
        if (existing.refCount > 0) {
          existing.stale = true;
          this.staleEntries.add(existing);
        } else {
          this.safeRevoke(existing.url);
        }
      } else {
        existing.byteSize = byteSize;
        existing.lastAccessedAt = Date.now();
        this.map.delete(key);
        this.map.set(key, existing);
        return existing;
      }
      this.map.delete(key);
    }
    const now = Date.now();
    const entry: CacheEntry = {
      url,
      byteSize,
      createdAt: now,
      lastAccessedAt: now,
      refCount: 0,
      stale: false,
    };
    this.map.set(key, entry);
    this.enforceLimit();
    return entry;
  }

  public set(key: string, url: string, byteSize = 0): string {
    return this.putEntry(key, url, byteSize).url;
  }

  private async loadEntry(
    key: string,
    loader: () => Promise<{ blob: Blob; byteSize?: number } | null>
  ): Promise<CacheEntry | null> {
    const cached = this.getEntry(key);
    if (cached) return cached;

    const existingPending = this.pending.get(key);
    if (existingPending) return existingPending;

    const pending: Promise<CacheEntry | null> = Promise.resolve().then(async () => {
      const loaded = await loader();
      if (!loaded || this.pending.get(key) !== pending) return null;
      const url = URL.createObjectURL(loaded.blob);
      return this.putEntry(key, url, loaded.byteSize ?? loaded.blob.size);
    });

    this.pending.set(key, pending);
    try {
      return await pending;
    } finally {
      if (this.pending.get(key) === pending) {
        this.pending.delete(key);
      }
    }
  }

  public async getOrLoad(
    key: string,
    loader: () => Promise<{ blob: Blob; byteSize?: number } | null>
  ): Promise<string | null> {
    const entry = await this.loadEntry(key, loader);
    return entry?.url ?? null;
  }

  /**
   * Acquires a reference-counted lease on an ObjectURL. While refCount > 0:
   * - LRU eviction skips this entry instead of pulling the URL out from under an active <img>/<audio>.
   * - Invalidation detaches it so new callers load fresh content, and revokes the old URL when released.
   */
  public async acquire(
    key: string,
    loader: () => Promise<{ blob: Blob; byteSize?: number } | null>
  ): Promise<BlobUrlLease> {
    const entry = await this.loadEntry(key, loader);
    if (!entry) {
      return { url: null, release: () => {} };
    }
    entry.refCount++;
    entry.lastAccessedAt = Date.now();
    let released = false;
    return {
      url: entry.url,
      release: () => {
        if (released) return;
        released = true;
        entry.refCount = Math.max(0, entry.refCount - 1);
        if (entry.stale && entry.refCount === 0) {
          this.staleEntries.delete(entry);
          this.safeRevoke(entry.url);
          return;
        }
        if (entry.refCount === 0) {
          this.enforceLimit();
        }
      },
    };
  }

  public invalidateHash(hash: string): void {
    for (const key of Array.from(this.pending.keys())) {
      if (key === hash || key.startsWith(`${hash}:`)) this.pending.delete(key);
    }
    for (const key of Array.from(this.map.keys())) {
      if (key === hash || key.startsWith(`${hash}:`)) {
        const entry = this.map.get(key);
        this.map.delete(key);
        if (!entry) continue;
        if (entry.refCount > 0) {
          entry.stale = true;
          this.staleEntries.add(entry);
        } else {
          this.safeRevoke(entry.url);
        }
      }
    }
  }

  public clear(): void {
    this.pending.clear();
    for (const entry of this.map.values()) {
      if (entry.refCount > 0) {
        entry.stale = true;
        this.staleEntries.add(entry);
      } else {
        this.safeRevoke(entry.url);
      }
    }
    this.map.clear();
  }

  public getStats(): {
    size: number;
    maxEntries: number;
    hits: number;
    misses: number;
    evictions: number;
    activeLeases: number;
    staleLeases: number;
  } {
    let activeLeases = 0;
    for (const entry of this.map.values()) activeLeases += entry.refCount;
    for (const entry of this.staleEntries) activeLeases += entry.refCount;
    return {
      size: this.map.size,
      maxEntries: this.maxEntries,
      hits: this.hits,
      misses: this.misses,
      evictions: this.evictions,
      activeLeases,
      staleLeases: this.staleEntries.size,
    };
  }

  private enforceLimit(): void {
    if (this.map.size <= this.maxEntries) return;
    // Evict oldest unpinned (refCount === 0) entries first; never evict leased URLs.
    for (const [key, entry] of Array.from(this.map.entries())) {
      if (this.map.size <= this.maxEntries) break;
      if (entry.refCount > 0) continue;
      this.map.delete(key);
      this.safeRevoke(entry.url);
      this.evictions++;
    }
  }

  private safeRevoke(url: string): void {
    try {
      if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(url);
      }
    } catch {
      // Non-fatal in test/non-DOM environments
    }
  }
}

export const blobUrlCache = new BoundedBlobUrlCache(64);
