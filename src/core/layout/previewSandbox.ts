// Prompt 2.4 (UX-24-L5, UX-24-L6, UX-24-L7): the sandbox behind the Layout Explorer's live previews.
//
// A live preview is the real application running in a frame inside the Explorer, so it shows the real module screens
// at a real device size. It must never see or change the user's own data, so before anything starts the frame is
// sealed off:
//   - every IndexedDB database and Cache Storage cache it opens gets a name of its own (`planaday-layout-preview.<id>.`),
//     so it starts empty, holds only sample data, and the user's databases are never opened;
//   - local and session storage are kept in memory;
//   - network requests are refused except same-origin downloads of the application's own files (no sync, no server
//     API, no integrations, no update checks), and so are WebSocket, EventSource and beacons;
//   - notifications, vibration, media playback, pop-up windows, cross-tab channels and native (Capacitor) plugins are
//     switched off, and links that would leave the frame do nothing.
// The preview only starts when the page is framed by a page of the same origin (the Explorer). Opened any other way,
// the parameter is ignored and the normal application starts. This file has no imports so it can run first.

export const LAYOUT_PREVIEW_PARAM = 'layoutPreview';
export const LAYOUT_PREVIEW_PREFIX = 'planaday-layout-preview.';

export type PreviewTheme = 'light' | 'dark';

export interface LayoutPreviewConfig {
  /** Names this frame's private storage. Lower-case letters and digits, starting with a base-36 time stamp. */
  id: string;
  /** The application-wide layout inside the frame. */
  shell: string;
  /** The screen to open, as a `#view/<id>` route. */
  view?: string;
  theme: PreviewTheme;
  /** Module layouts and customizations to show (the user's own, or none for the defaults). Never records. */
  moduleOverrides?: Record<string, string>;
  customizations?: Record<string, unknown>;
  /** What the frame is showing, for its badge. */
  label?: string;
}

const ID_PATTERN = /^[a-z0-9]{6,32}$/;
const WORD_PATTERN = /^[a-z][a-z0-9_]{1,40}$/;
const SAFE_KEY = /^[a-z][a-z0-9_]{0,40}(?:::[a-z][a-z0-9_]{0,40})?$/;

function encodeBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decodeBase64Url(text: string): string {
  const padded = text.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((text.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

function cleanRecord(value: unknown, keyPattern: RegExp, valuePattern?: RegExp): Record<string, never> | Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>).slice(0, 400)) {
    if (!keyPattern.test(key)) continue;
    if (valuePattern) {
      if (typeof item === 'string' && valuePattern.test(item)) out[key] = item;
    } else if (item && typeof item === 'object') out[key] = item;
  }
  return out;
}

/** Reads and validates a preview configuration. Pure, for tests. */
export function parseLayoutPreviewConfig(raw: string | null | undefined): LayoutPreviewConfig | null {
  if (!raw || raw.length > 60_000) return null;
  let value: unknown;
  try { value = JSON.parse(decodeBase64Url(raw)); } catch { return null; }
  if (!value || typeof value !== 'object') return null;
  const input = value as Record<string, unknown>;
  if (typeof input.id !== 'string' || !ID_PATTERN.test(input.id)) return null;
  if (typeof input.shell !== 'string' || !WORD_PATTERN.test(input.shell)) return null;
  const config: LayoutPreviewConfig = { id: input.id, shell: input.shell, theme: input.theme === 'dark' ? 'dark' : 'light' };
  if (typeof input.view === 'string' && WORD_PATTERN.test(input.view)) config.view = input.view;
  const overrides = cleanRecord(input.moduleOverrides, WORD_PATTERN, WORD_PATTERN) as Record<string, string>;
  if (Object.keys(overrides).length) config.moduleOverrides = overrides;
  const customizations = cleanRecord(input.customizations, SAFE_KEY);
  if (Object.keys(customizations).length) config.customizations = customizations;
  if (typeof input.label === 'string') config.label = input.label.slice(0, 120);
  return config;
}

/** The address of a live preview frame. */
export function layoutPreviewUrl(config: LayoutPreviewConfig, base: { origin: string; pathname: string } = window.location): string {
  const url = new URL(base.pathname || '/', base.origin);
  url.searchParams.set(LAYOUT_PREVIEW_PARAM, encodeBase64Url(JSON.stringify(config)));
  if (config.view) url.hash = `view/${config.view}`;
  return url.toString();
}

/** A fresh id for one preview frame; the time stamp lets old leftovers be recognised and removed. */
export function newLayoutPreviewId(now = Date.now()): string {
  return `${now.toString(36)}${Math.random().toString(36).slice(2, 8).padEnd(6, '0')}`.slice(0, 32);
}

function sameOriginParent(win: Window): boolean {
  try {
    if (win.parent === win) return false;
    return win.parent.location.origin === win.location.origin;
  } catch {
    return false;
  }
}

/** The preview this page should run as, or null for the normal application. */
export function detectLayoutPreview(win: Window = window): LayoutPreviewConfig | null {
  if (typeof win === 'undefined' || !sameOriginParent(win)) return null;
  try {
    return parseLayoutPreviewConfig(new URLSearchParams(win.location.search).get(LAYOUT_PREVIEW_PARAM));
  } catch {
    return null;
  }
}

class MemoryStorage implements Storage {
  private values = new Map<string, string>();
  get length(): number { return this.values.size; }
  clear(): void { this.values.clear(); }
  getItem(key: string): string | null { return this.values.has(String(key)) ? this.values.get(String(key))! : null; }
  key(index: number): string | null { return Array.from(this.values.keys())[index] ?? null; }
  removeItem(key: string): void { this.values.delete(String(key)); }
  setItem(key: string, value: string): void { this.values.set(String(key), String(value)); }
}

class SilentChannel extends EventTarget {
  onmessage: ((event: MessageEvent) => void) | null = null;
  onmessageerror: ((event: MessageEvent) => void) | null = null;
  constructor(readonly name: string) { super(); }
  postMessage(): void { /* previews never talk to the application's other windows */ }
  close(): void { /* nothing to close */ }
}

const BLOCKED_MESSAGE = 'Not available in a layout preview: previews use sample data and stay offline.';

/** Whether a request may leave a preview frame: only same-origin downloads of the application's own files. */
export function previewRequestAllowed(url: string, method: string, origin: string): boolean {
  let target: URL;
  try { target = new URL(url, origin); } catch { return false; }
  if (target.origin !== origin) return false;
  const verb = method.toUpperCase();
  if (verb !== 'GET' && verb !== 'HEAD') return false;
  return !/^\/(?:api|sync|ws|socket)(?:\/|$)/i.test(target.pathname);
}

let installed: LayoutPreviewConfig | null = null;

/** True inside a live preview frame. */
export function isLayoutPreview(): boolean {
  return installed !== null;
}

export function activeLayoutPreview(): LayoutPreviewConfig | null {
  return installed;
}

function define(target: object, key: string, value: unknown): void {
  try {
    Object.defineProperty(target, key, { configurable: true, writable: true, value });
  } catch {
    try { (target as Record<string, unknown>)[key] = value; } catch { /* left as it is */ }
  }
}

/** Seals this window off as a preview. Idempotent; returns the configuration, or null outside a preview frame. */
export function installLayoutPreviewSandbox(config: LayoutPreviewConfig | null = detectLayoutPreview()): LayoutPreviewConfig | null {
  if (installed || !config || typeof window === 'undefined') return installed;
  installed = config;
  const prefix = `${LAYOUT_PREVIEW_PREFIX}${config.id}.`;
  const scoped = (name: unknown) => {
    const text = String(name);
    return text.startsWith(prefix) ? text : `${prefix}${text}`;
  };
  const origin = window.location.origin;

  // Storage
  define(window, 'localStorage', new MemoryStorage());
  define(window, 'sessionStorage', new MemoryStorage());

  const factory = typeof indexedDB !== 'undefined' ? Object.getPrototypeOf(indexedDB) as IDBFactory & Record<string, unknown> : null;
  if (factory) {
    const open = factory.open;
    const deleteDatabase = factory.deleteDatabase;
    const databases = factory.databases as (() => Promise<IDBDatabaseInfo[]>) | undefined;
    define(factory, 'open', function (this: IDBFactory, name: string, version?: number) {
      return version === undefined ? open.call(this, scoped(name)) : open.call(this, scoped(name), version);
    });
    define(factory, 'deleteDatabase', function (this: IDBFactory, name: string) { return deleteDatabase.call(this, scoped(name)); });
    if (typeof databases === 'function') {
      define(factory, 'databases', async function (this: IDBFactory) {
        const list = await databases.call(this);
        return list.filter(info => info.name?.startsWith(prefix)).map(info => ({ ...info, name: info.name!.slice(prefix.length) }));
      });
    }
  }

  if (typeof caches !== 'undefined') {
    const storage = Object.getPrototypeOf(caches) as CacheStorage & Record<string, unknown>;
    const { open, has, keys } = storage;
    const remove = storage.delete;
    define(storage, 'open', function (this: CacheStorage, name: string) { return open.call(this, scoped(name)); });
    define(storage, 'has', function (this: CacheStorage, name: string) { return has.call(this, scoped(name)); });
    define(storage, 'delete', function (this: CacheStorage, name: string) { return remove.call(this, scoped(name)); });
    define(storage, 'keys', async function (this: CacheStorage) {
      return (await keys.call(this)).filter(name => name.startsWith(prefix)).map(name => name.slice(prefix.length));
    });
  }

  // Network
  if (typeof window.fetch === 'function') {
    const realFetch = window.fetch.bind(window);
    define(window, 'fetch', (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const method = init?.method ?? (typeof input === 'object' && 'method' in input ? input.method : 'GET');
      if (!previewRequestAllowed(url, method, origin)) return Promise.reject(new TypeError(BLOCKED_MESSAGE));
      return realFetch(input, init);
    });
  }
  if (typeof XMLHttpRequest !== 'undefined') {
    const realOpen = XMLHttpRequest.prototype.open;
    define(XMLHttpRequest.prototype, 'open', function (this: XMLHttpRequest, method: string, url: string | URL, ...rest: unknown[]) {
      if (!previewRequestAllowed(String(url), method, origin)) throw new DOMException(BLOCKED_MESSAGE, 'SecurityError');
      return (realOpen as (...args: unknown[]) => void).call(this, method, url, ...rest);
    });
  }
  const refuse = class { constructor() { throw new DOMException(BLOCKED_MESSAGE, 'SecurityError'); } };
  define(window, 'WebSocket', refuse);
  define(window, 'EventSource', refuse);
  if (typeof navigator !== 'undefined') {
    define(navigator, 'sendBeacon', () => false);
    define(navigator, 'vibrate', () => false);
    if (navigator.geolocation) {
      define(navigator, 'geolocation', {
        getCurrentPosition: (_ok: unknown, fail?: (error: { code: number; message: string }) => void) => fail?.({ code: 1, message: BLOCKED_MESSAGE }),
        watchPosition: (_ok: unknown, fail?: (error: { code: number; message: string }) => void) => { fail?.({ code: 1, message: BLOCKED_MESSAGE }); return 0; },
        clearWatch: () => undefined,
      });
    }
    const locks = (navigator as Navigator & { locks?: LockManager }).locks;
    if (locks && typeof locks.request === 'function') {
      const request = locks.request.bind(locks) as (...args: unknown[]) => Promise<unknown>;
      define(locks, 'request', (name: string, ...rest: unknown[]) => request(scoped(name), ...rest));
    }
    if (navigator.serviceWorker) {
      define(navigator.serviceWorker, 'register', () => Promise.reject(new DOMException(BLOCKED_MESSAGE, 'SecurityError')));
    }
  }

  // Device features and other windows
  class SilentNotification extends EventTarget {
    static permission: NotificationPermission = 'denied';
    static requestPermission(): Promise<NotificationPermission> { return Promise.resolve('denied'); }
    constructor() { super(); throw new DOMException(BLOCKED_MESSAGE, 'NotAllowedError'); }
  }
  define(window, 'Notification', SilentNotification);
  define(window, 'BroadcastChannel', SilentChannel);
  define(window, 'open', () => null);
  if (typeof HTMLMediaElement !== 'undefined') {
    define(HTMLMediaElement.prototype, 'play', () => Promise.reject(new DOMException('Sound is off in layout previews.', 'NotAllowedError')));
  }
  define(window, 'Capacitor', {
    isNativePlatform: () => false,
    getPlatform: () => 'web',
    isPluginAvailable: () => false,
    Plugins: {},
  });
  for (const bridge of ['androidBridge', 'dayplanaDesktop', 'planadayDesktop']) define(window, bridge, undefined);

  // Links that would leave the frame do nothing.
  document.addEventListener('click', event => {
    const anchor = (event.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
    if (!anchor) return;
    const href = anchor.getAttribute('href') ?? '';
    if (href.startsWith('#')) return;
    event.preventDefault();
  }, true);
  document.documentElement.setAttribute('data-layout-preview', '');
  return config;
}

/** Removes the private storage of preview frames: one frame's, or every leftover older than `olderThanMs`. Run by
 *  the Explorer (outside the sandbox). Never touches anything without the preview prefix. */
export async function removeLayoutPreviewStorage(options: { id?: string; olderThanMs?: number; now?: number } = {}): Promise<number> {
  if (typeof indexedDB === 'undefined') return 0;
  const now = options.now ?? Date.now();
  const matches = (name: string) => {
    if (!name.startsWith(LAYOUT_PREVIEW_PREFIX)) return false;
    const id = name.slice(LAYOUT_PREVIEW_PREFIX.length).split('.')[0];
    if (options.id) return id === options.id;
    if (options.olderThanMs === undefined) return false;
    const created = parseInt(id.slice(0, 8), 36);
    return Number.isFinite(created) && now - created > options.olderThanMs;
  };
  let removed = 0;
  const list = typeof indexedDB.databases === 'function' ? await indexedDB.databases().catch(() => []) : [];
  const names = list.map(info => info.name ?? '').filter(matches);
  if (!names.length && options.id && typeof indexedDB.databases !== 'function') names.push(`${LAYOUT_PREVIEW_PREFIX}${options.id}.dayplana-v2`);
  for (const name of names) {
    await new Promise<void>(resolve => {
      const request = indexedDB.deleteDatabase(name);
      request.onsuccess = request.onerror = request.onblocked = () => resolve();
    });
    removed++;
  }
  if (typeof caches !== 'undefined') {
    const cacheNames = await caches.keys().catch(() => [] as string[]);
    for (const name of cacheNames.filter(matches)) {
      await caches.delete(name).catch(() => false);
      removed++;
    }
  }
  return removed;
}
