import { useEffect, useState } from 'react';
import { acquireBlobObjectUrl, db, isHeicMimeOrName } from './db';

/**
 * Acquires a reference-counted ObjectURL lease for a single blob hash and automatically
 * releases it on unmount or hash change. Also reports if the blob is a HEIC/HEIF file
 * that native Chromium may not decode cleanly in <img>.
 */
export function useBlobUrl(
  hash: string | null | undefined,
  preferThumb = false
): { url: string | null; isHeic: boolean; loading: boolean } {
  const [state, setState] = useState<{ url: string | null; isHeic: boolean; loading: boolean }>({
    url: null,
    isHeic: false,
    loading: Boolean(hash),
  });

  useEffect(() => {
    if (!hash) {
      setState({ url: null, isHeic: false, loading: false });
      return;
    }
    let active = true;
    let releaseFn: (() => void) | null = null;
    setState((prev) => ({ ...prev, loading: true }));

    void (async () => {
      const [meta, lease] = await Promise.all([
        db.blobs.get(hash).catch(() => undefined),
        acquireBlobObjectUrl(hash, preferThumb),
      ]);
      if (!active) {
        lease.release();
        return;
      }
      releaseFn = lease.release;
      const isHeic = Boolean(meta && isHeicMimeOrName(meta.mimeType, meta.name));
      setState({ url: lease.url, isHeic, loading: false });
    })().catch(() => {
      if (active) setState({ url: null, isHeic: false, loading: false });
    });

    return () => {
      active = false;
      releaseFn?.();
    };
  }, [hash, preferThumb]);

  return state;
}

/**
 * Acquires reference-counted ObjectURL leases for multiple hashes simultaneously,
 * sharing underlying cache entries safely across components and releasing on unmount.
 */
export function useBlobUrls(hashes: string[], preferThumb = false): Record<string, string> {
  const uniqueSortedKey = Array.from(new Set(hashes.filter(Boolean))).sort().join(',');
  const [urls, setUrls] = useState<Record<string, string>>({});

  useEffect(() => {
    const list = uniqueSortedKey ? uniqueSortedKey.split(',') : [];
    if (list.length === 0) {
      setUrls({});
      return;
    }
    let active = true;
    const releases: Array<() => void> = [];

    void (async () => {
      const settled = await Promise.all(
        list.map(async (h) => ({ hash: h, lease: await acquireBlobObjectUrl(h, preferThumb) }))
      );
      if (!active) {
        for (const item of settled) item.lease.release();
        return;
      }
      const next: Record<string, string> = {};
      for (const item of settled) {
        releases.push(item.lease.release);
        if (item.lease.url) next[item.hash] = item.lease.url;
      }
      setUrls(next);
    })().catch(() => {
      if (active) setUrls({});
    });

    return () => {
      active = false;
      for (const rel of releases) rel();
    };
  }, [uniqueSortedKey, preferThumb]);

  return urls;
}
