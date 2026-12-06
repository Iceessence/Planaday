// Prompt 2.4 (UX-24-L5, UX-24-L6, UX-24-L7): the Layout Explorer's live previews run sealed off from the user's data.
// This file installs the sandbox into its own test environment (vitest isolates files), so it stands alone.
import { afterAll, describe, expect, it, vi } from 'vitest';
import {
  activeLayoutPreview, detectLayoutPreview, installLayoutPreviewSandbox, isLayoutPreview, LAYOUT_PREVIEW_PARAM, LAYOUT_PREVIEW_PREFIX,
  layoutPreviewUrl, newLayoutPreviewId, parseLayoutPreviewConfig, previewRequestAllowed, removeLayoutPreviewStorage, type LayoutPreviewConfig,
} from '../src/core/layout/previewSandbox';

const origin = 'http://127.0.0.1:41932';
const encoded = (config: unknown) => new URL(layoutPreviewUrl(config as LayoutPreviewConfig, { origin, pathname: '/' })).searchParams.get(LAYOUT_PREVIEW_PARAM);

async function databaseNames(): Promise<string[]> {
  return (await indexedDB.databases()).map(info => info.name ?? '');
}

function createDatabase(name: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, 1);
    request.onupgradeneeded = () => { request.result.createObjectStore('items'); };
    request.onsuccess = () => { request.result.close(); resolve(); };
    request.onerror = () => reject(request.error);
  });
}

describe('Prompt 2.4 preview configuration', () => {
  it('round-trips a preview and opens the chosen screen', () => {
    const config: LayoutPreviewConfig = {
      id: newLayoutPreviewId(), shell: 'phone', theme: 'dark', view: 'music', label: 'Music in Phone',
      moduleOverrides: { notes: 'computer' }, customizations: { 'music::phone': { preset: 'clean' } },
    };
    const url = new URL(layoutPreviewUrl(config, { origin, pathname: '/' }));
    expect(url.origin).toBe(origin);
    expect(url.hash).toBe('#view/music');
    expect(parseLayoutPreviewConfig(url.searchParams.get(LAYOUT_PREVIEW_PARAM))).toEqual(config);
  });

  it('rejects anything malformed instead of guessing', () => {
    expect(parseLayoutPreviewConfig(null)).toBeNull();
    expect(parseLayoutPreviewConfig('not base64 json')).toBeNull();
    expect(parseLayoutPreviewConfig(encoded({ id: 'AB', shell: 'phone' }))).toBeNull();
    expect(parseLayoutPreviewConfig(encoded({ id: '../../etc', shell: 'phone' }))).toBeNull();
    expect(parseLayoutPreviewConfig(encoded({ id: 'abcdef12', shell: '<script>' }))).toBeNull();
    const cleaned = parseLayoutPreviewConfig(encoded({
      id: 'abcdef12', shell: 'computer', theme: 'neon', view: 'javascript:alert(1)',
      moduleOverrides: { notes: 'game_menu', 'bad key': 'phone', tasks: 'x y' },
    }))!;
    expect(cleaned).toEqual({ id: 'abcdef12', shell: 'computer', theme: 'light', moduleOverrides: { notes: 'game_menu' } });
  });

  it('only starts inside a frame of the same origin, never as a page of its own', () => {
    // jsdom's window is not framed, so the parameter is ignored and the normal application starts.
    window.history.replaceState(null, '', `/?${LAYOUT_PREVIEW_PARAM}=${encoded({ id: 'abcdef12', shell: 'phone' })}`);
    expect(detectLayoutPreview(window)).toBeNull();
    const framed = { parent: { location: { origin: 'https://elsewhere.example' } }, location: window.location } as unknown as Window;
    expect(detectLayoutPreview(framed)).toBeNull();
    const sameOrigin = { parent: { location: { origin: window.location.origin } }, location: window.location } as unknown as Window;
    expect(detectLayoutPreview(sameOrigin)?.id).toBe('abcdef12');
    window.history.replaceState(null, '', '/');
  });

  it('lets a preview download only the application’s own files', () => {
    expect(previewRequestAllowed('/assets/app.js', 'GET', origin)).toBe(true);
    expect(previewRequestAllowed(`${origin}/icons/icon.svg`, 'HEAD', origin)).toBe(true);
    expect(previewRequestAllowed('/api/sync/push', 'GET', origin)).toBe(false);
    expect(previewRequestAllowed('/api/auth/login', 'POST', origin)).toBe(false);
    expect(previewRequestAllowed('/assets/app.js', 'POST', origin)).toBe(false);
    expect(previewRequestAllowed('https://api.open-meteo.com/v1/forecast', 'GET', origin)).toBe(false);
    expect(previewRequestAllowed('http://192.0.2.10:8123/api/states', 'GET', origin)).toBe(false);
    expect(previewRequestAllowed('/sync', 'GET', origin)).toBe(false);
  });
});

describe('Prompt 2.4 removing preview storage', () => {
  it('removes one frame’s storage, or old leftovers, and never anything else', async () => {
    const now = Date.now();
    const fresh = newLayoutPreviewId(now);
    const old = newLayoutPreviewId(now - 7 * 60 * 60 * 1000);
    await createDatabase('dayplana-v2');
    await createDatabase(`${LAYOUT_PREVIEW_PREFIX}${fresh}.dayplana-v2`);
    await createDatabase(`${LAYOUT_PREVIEW_PREFIX}${old}.dayplana-v2`);
    await createDatabase(`${LAYOUT_PREVIEW_PREFIX}${old}.planaday-software-updates`);

    expect(await removeLayoutPreviewStorage({ olderThanMs: 6 * 60 * 60 * 1000, now })).toBe(2);
    expect(await databaseNames()).toEqual(expect.arrayContaining(['dayplana-v2', `${LAYOUT_PREVIEW_PREFIX}${fresh}.dayplana-v2`]));
    expect((await databaseNames()).some(name => name.includes(old))).toBe(false);

    expect(await removeLayoutPreviewStorage({ id: fresh })).toBe(1);
    expect(await removeLayoutPreviewStorage({})).toBe(0);
    expect(await databaseNames()).toEqual(['dayplana-v2']);
  });
});

describe('Prompt 2.4 inside a preview frame', () => {
  const realFetch = vi.fn(async () => new Response('ok'));
  const realLocal = window.localStorage;
  afterAll(() => { /* the sandbox stays installed until this file's environment is discarded */ });

  it('seals the frame off: storage, network, device features and native bridges', async () => {
    realLocal.setItem('planaday.active-account-database', 'dayplana-v2.account.user.home');
    window.fetch = realFetch as unknown as typeof fetch;
    const config = installLayoutPreviewSandbox({ id: 'abcdef12', shell: 'phone', theme: 'light' });
    expect(config?.id).toBe('abcdef12');
    expect(isLayoutPreview()).toBe(true);
    expect(activeLayoutPreview()?.shell).toBe('phone');
    expect(document.documentElement.hasAttribute('data-layout-preview')).toBe(true);

    // Local and session storage are private to the frame.
    expect(window.localStorage).not.toBe(realLocal);
    expect(window.localStorage.getItem('planaday.active-account-database')).toBeNull();
    window.localStorage.setItem('probe', '1');
    expect(realLocal.getItem('probe')).toBeNull();

    // Every database the frame opens has a name of its own; the user's databases are invisible to it.
    await createDatabase('dayplana-v2');
    const visible = await databaseNames();
    expect(visible).toContain('dayplana-v2');
    expect(visible.every(name => !name.startsWith(LAYOUT_PREVIEW_PREFIX))).toBe(true);
    const all = await removeLayoutPreviewStorage({ id: 'abcdef12' });
    expect(all).toBe(0); // inside the frame the prefixed names are hidden, so it cannot remove anyone's storage

    // Network: the server API, other hosts and non-GET requests are refused; application files still load.
    await expect(fetch('/api/sync/push', { method: 'POST', body: '{}' })).rejects.toThrow(/layout preview/);
    await expect(fetch('https://api.open-meteo.com/v1/forecast')).rejects.toThrow(/layout preview/);
    await expect(fetch('/assets/app.js')).resolves.toBeTruthy();
    expect(realFetch).toHaveBeenCalledTimes(1);
    expect(() => new WebSocket('ws://192.0.2.10:8123/api/websocket')).toThrow(/layout preview/);
    expect(() => new XMLHttpRequest().open('POST', '/api/sync/push')).toThrow(/layout preview/);

    // Device features and other windows.
    expect(Notification.permission).toBe('denied');
    expect(() => new Notification('Alarm')).toThrow();
    expect(window.open('https://example.org')).toBeNull();
    const channel = new BroadcastChannel('planaday-credentials-v2');
    const received = vi.fn();
    channel.onmessage = received;
    channel.postMessage({ hello: true });
    expect(received).not.toHaveBeenCalled();
    const capacitor = (window as unknown as { Capacitor: { isNativePlatform: () => boolean; Plugins: object } }).Capacitor;
    expect(capacitor.isNativePlatform()).toBe(false);
    expect(capacitor.Plugins).toEqual({});
    await expect(document.createElement('audio').play()).rejects.toThrow(/Sound is off/);

    // Links that would leave the frame do nothing; in-app routes still work.
    const away = document.body.appendChild(Object.assign(document.createElement('a'), { href: 'https://example.org/' }));
    const awayClick = new MouseEvent('click', { bubbles: true, cancelable: true });
    away.dispatchEvent(awayClick);
    expect(awayClick.defaultPrevented).toBe(true);
    const route = document.body.appendChild(Object.assign(document.createElement('a'), { href: '#view/notes' }));
    const routeClick = new MouseEvent('click', { bubbles: true, cancelable: true });
    route.dispatchEvent(routeClick);
    expect(routeClick.defaultPrevented).toBe(false);

    // A second install changes nothing.
    expect(installLayoutPreviewSandbox({ id: 'zzzzzz99', shell: 'computer', theme: 'dark' })?.id).toBe('abcdef12');
  });

  it('never starts sync inside a preview', async () => {
    const { startSyncDaemon } = await import('../src/core/sync');
    const fetchCalls = realFetch.mock.calls.length;
    await startSyncDaemon();
    expect(realFetch.mock.calls.length).toBe(fetchCalls);
  });

  it('starts a preview with sample data, the chosen theme and layout, sync off and no sign-in', async () => {
    const { prepareLayoutPreview } = await import('../src/core/layout/previewBoot');
    const { db, getDevicePrefs } = await import('../src/core/db');
    await prepareLayoutPreview({ id: 'abcdef12', shell: 'game_menu', theme: 'dark', view: 'notes', moduleOverrides: { music: 'computer' } });
    const settings = await db.settings.get('app-settings') as unknown as Record<string, unknown>;
    expect(settings).toMatchObject({ onboardingCompleted: true, operatingMode: 'offline-computer', colorScheme: 'dark', themePresetId: 'midnight-studio', interfaceMode: 'advanced', weatherEnabled: false });
    expect((settings.syncPolicy as { mode: string }).mode).toBe('offline');
    expect(settings.syncAuthToken ?? null).toBeNull();
    const prefs = await getDevicePrefs();
    expect(prefs.presentationMode).toBe('game_menu');
    expect(prefs.layout?.contexts.default.moduleOverrides).toEqual({ music: 'computer' });
    const samples = await db.records.filter(record => record.isSample === true).count();
    expect(samples).toBeGreaterThan(5);
    expect(await db.records.count()).toBe(samples);
    expect(window.location.hash).toBe('#view/notes');
    // A reload of the same frame does not add the samples twice.
    await prepareLayoutPreview({ id: 'abcdef12', shell: 'game_menu', theme: 'dark' });
    expect(await db.records.filter(record => record.isSample === true).count()).toBe(samples);
  });
});
