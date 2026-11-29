import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BoundedBlobUrlCache } from '../src/core/blobCache';

describe('BoundedBlobUrlCache Reference-Counted Leases (MR-006)', () => {
  const originalCreate = URL.createObjectURL;
  const originalRevoke = URL.revokeObjectURL;
  let seq = 0;
  let revokedUrls: string[] = [];

  beforeEach(() => {
    seq = 0;
    revokedUrls = [];
    URL.createObjectURL = vi.fn(() => `blob:test-${++seq}`);
    URL.revokeObjectURL = vi.fn((u: string) => {
      revokedUrls.push(u);
    });
  });

  afterEach(() => {
    URL.createObjectURL = originalCreate;
    URL.revokeObjectURL = originalRevoke;
  });

  it('never LRU-evicts a pinned ObjectURL while refCount > 0 and revokes after release under pressure', async () => {
    const cache = new BoundedBlobUrlCache(4); // minimum capacity is clamped to 4
    const makeLoader = (label: string) => async () => ({ blob: new Blob([label]), byteSize: label.length });

    // Lease #1 stays actively mounted while 5 more unpinned blobs churn through cache
    const pinnedLease = await cache.acquire('pinned-hash', makeLoader('pinned'));
    expect(pinnedLease.url).toBe('blob:test-1');
    expect(cache.getStats().activeLeases).toBe(1);

    for (let i = 0; i < 6; i++) {
      await cache.getOrLoad(`churn-${i}`, makeLoader(`churn-${i}`));
    }

    // Pinned lease must NOT have been revoked despite cache pressure > maxEntries
    expect(revokedUrls).not.toContain(pinnedLease.url);
    expect(cache.get('pinned-hash')).toBe(pinnedLease.url);

    // Once released, further pressure or release check enforces limit
    pinnedLease.release();
    expect(cache.getStats().activeLeases).toBe(0);
    await cache.getOrLoad('extra-fill', makeLoader('extra'));
    expect(cache.getStats().evictions).toBeGreaterThanOrEqual(2);
  });

  it('defers revocation of invalidated leased entries until every consumer releases', async () => {
    const cache = new BoundedBlobUrlCache(8);
    const loader = async () => ({ blob: new Blob(['receipt-img']), byteSize: 11 });

    const leaseA = await cache.acquire('img-hash-1', loader);
    const leaseB = await cache.acquire('img-hash-1', loader);
    expect(leaseA.url).toBe(leaseB.url);
    expect(cache.getStats().activeLeases).toBe(2);

    // Invalidating while 2 viewers still display it marks entry stale instead of pulling URL mid-render
    cache.invalidateHash('img-hash-1');
    expect(revokedUrls).not.toContain(leaseA.url);
    expect(cache.getStats().staleLeases).toBe(1);

    // First release leaves 1 viewer -> still alive
    leaseA.release();
    expect(revokedUrls).not.toContain(leaseA.url);

    // Last release drops refCount to 0 -> stale URL is now revoked cleanly
    leaseB.release();
    expect(revokedUrls).toContain(leaseA.url);
    expect(cache.getStats().staleLeases).toBe(0);
  });
});
