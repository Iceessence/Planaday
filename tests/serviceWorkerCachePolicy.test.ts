import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';

// Prompt 1.7 independent review (F1): the production service worker must never copy device-local
// artwork or audio into Cache Storage, because those files are governed by reference-aware deletion
// and bounded eviction on the device. This test runs the real public/sw.js in a simulated worker scope.

type Listener = (event: any) => void;

class MemoryCache {
  entries = new Map<string, Response>();
  async match(req: Request | string) {
    const key = typeof req === 'string' ? new URL(req, 'http://localhost').href : req.url;
    return this.entries.get(key)?.clone();
  }
  async put(req: Request | string, res: Response) {
    const key = typeof req === 'string' ? new URL(req, 'http://localhost').href : req.url;
    this.entries.set(key, res);
  }
  async keys() {
    return [...this.entries.keys()].map((url) => new Request(url));
  }
  async delete(req: Request | string) {
    const key = typeof req === 'string' ? new URL(req, 'http://localhost').href : req.url;
    return this.entries.delete(key);
  }
}

function loadWorker(origin = 'http://localhost') {
  const listeners = new Map<string, Listener>();
  const stores = new Map<string, MemoryCache>();
  const fetched: string[] = [];
  const caches = {
    async open(name: string) {
      if (!stores.has(name)) stores.set(name, new MemoryCache());
      return stores.get(name)!;
    },
    async keys() { return [...stores.keys()]; },
    async delete(name: string) { return stores.delete(name); },
    async match(req: Request | string, _opts?: unknown) {
      for (const cache of stores.values()) {
        const hit = await cache.match(req);
        if (hit) return hit;
      }
      return undefined;
    },
  };
  const fakeFetch = async (input: Request | string) => {
    const url = typeof input === 'string' ? new URL(input, origin).href : input.url;
    fetched.push(url);
    if (url.endsWith('/offline-manifest.json')) {
      return new Response(JSON.stringify({ buildId: 'test-build', assets: [] }), { status: 200 });
    }
    const res = new Response('bytes', { status: 200, headers: { 'Content-Type': 'image/jpeg' } });
    Object.defineProperty(res, 'type', { value: 'basic' });
    return res;
  };
  const self = {
    location: new URL(origin),
    addEventListener: (type: string, fn: Listener) => listeners.set(type, fn),
    skipWaiting: async () => undefined,
    clients: { claim: async () => undefined },
  };
  const context = vm.createContext({ self, caches, fetch: fakeFetch, URL, Request, Response, Promise, decodeURIComponent, console });
  vm.runInContext(readFileSync(resolve(__dirname, '../public/sw.js'), 'utf8'), context);

  async function dispatchFetch(path: string, init: RequestInit & { mode?: RequestMode } = {}): Promise<Response | null> {
    const request = new Request(new URL(path, origin).href, init);
    const holder: { responded: Promise<Response> | null } = { responded: null };
    listeners.get('fetch')!({ request, respondWith: (p: Promise<Response>) => { holder.responded = p; } });
    return holder.responded ? await holder.responded : null;
  }
  async function activate() {
    let pending: Promise<unknown> = Promise.resolve();
    listeners.get('activate')!({ waitUntil: (p: Promise<unknown>) => { pending = p; } });
    await pending;
  }
  return { dispatchFetch, activate, stores, caches, fetched };
}

describe('service worker cache policy (Prompt 1.7 review F1)', () => {
  const deviceLocalPaths = [
    '/offline-artwork/pinned/' + 'a'.repeat(64) + '.jpg',
    '/offline-artwork/cache/' + 'b'.repeat(64) + '.webp',
    '/_capacitor_file_/data/user/0/com.dayplana.planner/files/planaday_artwork/cache/' + 'c'.repeat(64) + '.png',
    '/_capacitor_file_/data/user/0/com.dayplana.planner/files/planaday_music/track.mp3',
    '/_capacitor_content_/media/external/images/1',
    '/offline-music/u_srv_user_primary/track.flac',
    '/api/blobs/' + 'd'.repeat(64),
    '/__planaday_probe',
    '/%5Fcapacitor%5Ffile%5F/encoded/path.jpg',
  ];

  it.each(deviceLocalPaths)('does not intercept or cache %s', async (path) => {
    const worker = loadWorker();
    const response = await worker.dispatchFetch(path);
    expect(response).toBeNull();
    for (const cache of worker.stores.values()) expect(cache.entries.size).toBe(0);
  });

  it('still caches content-hashed build assets', async () => {
    const worker = loadWorker();
    const response = await worker.dispatchFetch('/assets/index-abc123.js');
    expect(response?.status).toBe(200);
    const total = [...worker.stores.values()].reduce((n, c) => n + c.entries.size, 0);
    expect(total).toBe(1);
  });

  it('purges device-local entries that an earlier worker stored in the active cache', async () => {
    const worker = loadWorker();
    const cache = await worker.caches.open('planaday-build-test-build');
    await cache.put('http://localhost/offline-artwork/cache/' + 'e'.repeat(64) + '.jpg', new Response('x'));
    await cache.put('http://localhost/_capacitor_file_/files/planaday_artwork/pinned/' + 'f'.repeat(64) + '.png', new Response('x'));
    await cache.put('http://localhost/assets/index-keep.js', new Response('x'));
    await worker.activate();
    const remaining = [...cache.entries.keys()].map((u) => new URL(u).pathname);
    expect(remaining).toEqual(['/assets/index-keep.js']);
  });
});
