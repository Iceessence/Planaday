import { afterEach, describe, expect, it } from 'vitest';
import {
  adviseServer, automaticDownloadBlocker, classifyUpdateError, computeNextCheckAt, createIndexedDbUpdateStore,
  createMemoryUpdateStore, decideUpdate, DEFAULT_UPDATE_PREFERENCES, fetchChannelDocument, isAllowedChannelUrl,
  MAX_UPDATE_HISTORY, normalizePreferences, preInstallWarnings, redactUpdateText, shouldCheckOnOpen, shouldNotify,
  SoftwareUpdateError,
  type InstallEvent, type InstalledApp, type InstallOutcome, type PlatformEnvironment, type StagedUpdate,
  type UpdatePlatformAdapter, type UpdateStore,
} from '../src/core/softwareUpdate';
import { SoftwareUpdateManager, webInstalledApp } from '../src/core/softwareUpdateManager';
import type { ReleaseManifest } from '../src/core/updateSecurity';
import type { UpdateTrustConfig } from '../src/core/updateTrust';
import {
  channelDocument, DAY, FIXED_NOW, iso, manifestPayload, RELEASE_PREFIX, testKey,
} from './fixtures/updateChannelFixture';

const root = testKey();
const release = testKey();
const CERT = 'b380fd469c79a81e352df0da09117257435851bfb1f9195f5127fac83d2228c9';
const URL_ = 'https://updates.example/channels/verified.json';
const TRUST: UpdateTrustConfig = {
  rootKeys: [{ keyid: root.keyid, publicKey: root.publicKey }], minKeysetVersion: 1, channelUrls: { verified: URL_ },
  releaseDownloadPrefix: RELEASE_PREFIX, downloadHosts: ['github.com'], testTrust: true,
};
const manifest = (overrides: Record<string, unknown> = {}) => manifestPayload(overrides) as unknown as ReleaseManifest;

const android = (overrides: Partial<InstalledApp> = {}): InstalledApp => ({
  platform: 'android', version: '5.0.22', versionCode: 5098, arch: 'arm64-v8a', sdkInt: 34, abis: ['arm64-v8a', 'armeabi-v7a'],
  packageId: 'com.dayplana.planner', signerSha256: [CERT], distribution: 'direct', canSelfUpdate: true,
  selfUpdateBlockedReason: null, canRequestPackageInstalls: true, ...overrides,
});
const windows = (overrides: Partial<InstalledApp> = {}): InstalledApp => ({
  ...webInstalledApp('5.0.22'), platform: 'windows', arch: 'x64', distribution: 'direct', canSelfUpdate: true, selfUpdateBlockedReason: null, ...overrides,
});
const env = (overrides: Partial<PlatformEnvironment> = {}): PlatformEnvironment => ({
  freeBytes: 8e9, network: 'wifi', metered: false, batteryPercent: 80, charging: false, ...overrides,
});

describe('Prompt 1.10C update decisions', () => {
  it.each([
    ['5.0.33', '5.1.0'],
    ['5.1.9', '5.1.10'],
    ['5.1.10', '5.2.0'],
    ['5.9.9', '5.10.0'],
    ['5.19.9', '5.20.0'],
    ['5.31.17', '6.0.0'],
  ])('offers %s to %s in increasing version and build order', (from, to) => {
    const next = manifest({ version: to, versionCode: 5201 });
    expect(decideUpdate(next, windows({ version: from }))).toMatchObject({ kind: 'available', version: to });
    expect(decideUpdate(next, webInstalledApp(from))).toMatchObject({ kind: 'server_update', version: to });
    expect(decideUpdate(manifest({ version: from }), windows({ version: to }))).toMatchObject({ kind: 'up_to_date', newerInstalled: true });
    expect(decideUpdate(next, android({ version: from, versionCode: 5200 }))).toMatchObject({ kind: 'available', versionCode: 5201 });
    expect(decideUpdate(next, android({ version: from, versionCode: 5201 }))).toMatchObject({ kind: 'up_to_date' });
  });

  it('compares Android version codes, not display versions, and enforces package, SDK, ABI and signer', () => {
    expect(decideUpdate(manifest(), android())).toMatchObject({ kind: 'available', versionCode: 5105, sizeBytes: 6_100_000 });
    expect(decideUpdate(manifest({ versionCode: 5098 }), android())).toMatchObject({ kind: 'up_to_date', newerInstalled: false });
    expect(decideUpdate(manifest({ versionCode: 5094 }), android())).toMatchObject({ kind: 'up_to_date', newerInstalled: true });
    // A lower display version with a higher build number is still a valid upgrade; a higher display version with a
    // lower build number is not.
    expect(decideUpdate(manifest({ version: '5.0.9', versionCode: 5200 }), android())).toMatchObject({ kind: 'available' });
    expect(decideUpdate(manifest({ version: '9.9.9', versionCode: 5000 }), android())).toMatchObject({ kind: 'up_to_date' });
    const base = manifest();
    expect(decideUpdate({ ...base, android: { ...base.android!, packageId: 'com.example.other' } }, android())).toMatchObject({ kind: 'incompatible', errorKind: 'unsupported_package' });
    expect(decideUpdate({ ...base, android: { ...base.android!, minSdk: 35 } }, android())).toMatchObject({ kind: 'incompatible', errorKind: 'incompatible_sdk' });
    expect(decideUpdate({ ...base, android: { ...base.android!, abis: ['x86_64'] } }, android())).toMatchObject({ kind: 'incompatible', errorKind: 'wrong_architecture' });
    expect(decideUpdate({ ...base, android: { ...base.android!, certificateSha256: 'f'.repeat(64) } }, android())).toMatchObject({ kind: 'incompatible', errorKind: 'certificate_mismatch' });
    expect(decideUpdate({ ...base, android: null }, android())).toMatchObject({ kind: 'incompatible', errorKind: 'wrong_platform' });
    expect(decideUpdate(base, android({ versionCode: null }))).toMatchObject({ kind: 'incompatible', errorKind: 'unsupported' });
    expect(decideUpdate(base, android({ distribution: 'play' }))).toMatchObject({ kind: 'self_update_unavailable' });
  });

  it('decides Windows and browser updates by version and architecture', () => {
    expect(decideUpdate(manifest(), windows())).toMatchObject({ kind: 'available', sizeBytes: 96_000_000 });
    expect(decideUpdate(manifest({ version: '5.0.22' }), windows())).toMatchObject({ kind: 'up_to_date' });
    expect(decideUpdate(manifest(), windows({ arch: 'arm64' }))).toMatchObject({ kind: 'incompatible', errorKind: 'wrong_architecture' });
    expect(decideUpdate(manifest(), windows({ canSelfUpdate: false, selfUpdateBlockedReason: 'Folder is read-only.' })))
      .toMatchObject({ kind: 'self_update_unavailable', message: 'Folder is read-only.' });
    expect(decideUpdate(manifest(), webInstalledApp('5.0.22'))).toMatchObject({ kind: 'server_update', version: '5.0.23' });
    expect(decideUpdate(manifest(), webInstalledApp('5.0.23'))).toMatchObject({ kind: 'up_to_date' });
  });

  it('gives server guidance without treating every mismatch as fatal', () => {
    expect(adviseServer(manifest(), '5.0.16', 'android')).toMatchObject({
      level: 'info', message: expect.stringContaining('Your Planaday server is running 5.0.16. A newer verified release (5.0.23) is available.'),
    });
    expect(adviseServer(manifest(), '5.0.23', 'android')).toBeNull();
    const strict = manifest({ compatibility: { ...manifest().compatibility, minServerVersion: '5.0.20' } });
    expect(adviseServer(strict, '5.0.16', 'windows')).toMatchObject({ level: 'warning', serverFirst: true });
    expect(adviseServer(manifest(), null, 'android')).toBeNull();
    expect(adviseServer(manifest(), 'not-a-version', 'android')).toBeNull();
  });
});

describe('Prompt 1.10C scheduling, downloads and pre-install protection', () => {
  const book = { lastAttemptAt: null, lastSuccessAt: null, consecutiveFailures: 0, retryNotBefore: null };
  it('schedules bounded checks with backoff, rate-limit waits and no check on every render', () => {
    const prefs = DEFAULT_UPDATE_PREFERENCES;
    expect(computeNextCheckAt(prefs, book, FIXED_NOW)).toBe(FIXED_NOW);
    const checked = { ...book, lastAttemptAt: iso(FIXED_NOW), lastSuccessAt: iso(FIXED_NOW) };
    expect(computeNextCheckAt(prefs, checked, FIXED_NOW)).toBe(FIXED_NOW + DAY);
    expect(computeNextCheckAt(prefs, { ...checked, consecutiveFailures: 1 }, FIXED_NOW)).toBe(FIXED_NOW + 30 * 60_000);
    expect(computeNextCheckAt(prefs, { ...checked, consecutiveFailures: 4 }, FIXED_NOW)).toBe(FIXED_NOW + 2 * 60 * 60_000);
    expect(computeNextCheckAt(prefs, { ...checked, consecutiveFailures: 20 }, FIXED_NOW)).toBe(FIXED_NOW + DAY);
    expect(computeNextCheckAt(prefs, { ...checked, retryNotBefore: iso(FIXED_NOW + 3 * DAY) }, FIXED_NOW)).toBe(FIXED_NOW + 3 * DAY);
    expect(computeNextCheckAt({ ...prefs, automaticChecks: false }, checked, FIXED_NOW)).toBeNull();
    expect(shouldCheckOnOpen(prefs, book, FIXED_NOW)).toBe(true);
    expect(shouldCheckOnOpen(prefs, { ...checked }, FIXED_NOW + 10 * 60_000)).toBe(false);
    expect(shouldCheckOnOpen(prefs, { ...checked }, FIXED_NOW + 31 * 60_000)).toBe(true);
    expect(shouldCheckOnOpen({ ...prefs, checkOnOpen: false }, book, FIXED_NOW)).toBe(false);
    expect(shouldCheckOnOpen(prefs, { ...book, retryNotBefore: iso(FIXED_NOW + 60_000) }, FIXED_NOW)).toBe(false);
  });

  it('keeps automatic downloads opt-in and honours Wi-Fi, metered, battery and storage limits', () => {
    const on = { ...DEFAULT_UPDATE_PREFERENCES, automaticDownloads: true };
    expect(DEFAULT_UPDATE_PREFERENCES).toMatchObject({ automaticChecks: true, notifications: true, automaticDownloads: false, wifiOnly: true });
    expect(automaticDownloadBlocker(DEFAULT_UPDATE_PREFERENCES, env(), 6e6)).toMatch(/off/);
    expect(automaticDownloadBlocker(on, env(), 6e6)).toBeNull();
    expect(automaticDownloadBlocker(on, env({ network: 'cellular' }), 6e6)).toMatch(/Wi-Fi/);
    expect(automaticDownloadBlocker({ ...on, wifiOnly: false }, env({ network: 'cellular', metered: true }), 6e6)).toMatch(/unmetered/);
    expect(automaticDownloadBlocker({ ...on, wifiOnly: false, allowMetered: true }, env({ network: 'cellular', metered: true }), 6e6)).toBeNull();
    expect(automaticDownloadBlocker(on, env({ batteryPercent: 10 }), 6e6)).toMatch(/battery/);
    expect(automaticDownloadBlocker(on, env({ batteryPercent: 10, charging: true }), 6e6)).toBeNull();
    expect(automaticDownloadBlocker(on, env({ freeBytes: 100e6 }), 6e6)).toMatch(/storage/);
    expect(automaticDownloadBlocker(on, env({ network: 'none' }), 6e6)).toMatch(/Offline/);
  });

  it('normalizes stored preferences and never enables unoffered channels', () => {
    expect(normalizePreferences({ channel: 'experimental', checkIntervalHours: 1, minBatteryPercent: 500, skippedVersion: '<b>' }))
      .toMatchObject({ channel: 'verified', checkIntervalHours: 24, minBatteryPercent: 80, skippedVersion: null });
  });

  it('warns about alarms, backups, unsaved work, pending sync, playback and migrations before installing', () => {
    const ctx = {
      platform: 'windows' as const, now: FIXED_NOW, lastBackupAt: null, pendingSyncCount: 3, unsavedEdits: true, runningTimers: 1,
      stopwatchRunning: false, nextAlarmAtMs: FIXED_NOW + 5 * 60_000, alarmRinging: false, musicPlaying: true,
      manifest: manifest({ migration: { schemaChanges: true, notes: ['Local schema 3 → 4.'] } }),
    };
    const ids = preInstallWarnings(ctx).map((w) => w.id);
    expect(ids).toEqual(expect.arrayContaining(['alarm-imminent', 'backup', 'unsaved', 'pending-sync', 'migration', 'timers', 'music']));
    expect(preInstallWarnings({ ...ctx, alarmRinging: true }).find((w) => w.id === 'alarm-ringing')?.level).toBe('block');
    const calm = preInstallWarnings({ ...ctx, lastBackupAt: iso(FIXED_NOW - DAY), pendingSyncCount: 0, unsavedEdits: false, runningTimers: 0, nextAlarmAtMs: FIXED_NOW + DAY, musicPlaying: false, manifest: manifest() });
    expect(calm).toEqual([]);
  });

  it('redacts credentials, signed query strings and local paths from update diagnostics', () => {
    const text = redactUpdateText('GET https://release-assets.githubusercontent.com/a/b?sig=SECRET&X-Amz-Credential=ABC failed for C:\\Users\\Owner\\AppData\\x.exe Bearer abcdefghijklmnop');
    expect(text).not.toMatch(/SECRET|X-Amz|Owner|abcdefghijklmnop/);
    expect(text).toContain('https://release-assets.githubusercontent.com/a/b');
    expect(classifyUpdateError({ code: 'certificate_mismatch', message: 'x' }).kind).toBe('certificate_mismatch');
    expect(classifyUpdateError({ code: 'not-a-kind', message: 'x' }).kind).toBe('unknown');
    expect(classifyUpdateError(new TypeError('Failed to fetch')).kind).toBe('network');
  });
});

describe('Prompt 1.10C channel retrieval', () => {
  const doc = JSON.stringify(channelDocument({ root, release }));
  it('requests the channel without credentials, custom headers or redirects', async () => {
    let seen: RequestInit | undefined;
    const fetchImpl = (async (_url: string, init?: RequestInit) => { seen = init; return new Response(doc, { status: 200 }); }) as unknown as typeof fetch;
    await expect(fetchChannelDocument(URL_, { trust: TRUST, fetchImpl })).resolves.toBe(doc);
    expect(seen).toMatchObject({ credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', cache: 'no-cache' });
    expect(seen?.headers).toBeUndefined();
  });

  it('classifies rate limits, oversize bodies, timeouts, network failures and disallowed addresses', async () => {
    const reply = (res: Response) => (async () => res) as unknown as typeof fetch;
    const kind = async (p: Promise<unknown>) => p.then(() => 'ok', (e) => (e instanceof SoftwareUpdateError ? `${e.kind}:${e.retryAfterMs ?? ''}` : String(e)));
    expect(await kind(fetchChannelDocument(URL_, { trust: TRUST, fetchImpl: reply(new Response('', { status: 429, headers: { 'retry-after': '120' } })) }))).toBe('rate_limited:120000');
    expect(await kind(fetchChannelDocument(URL_, { trust: TRUST, fetchImpl: reply(new Response('', { status: 403 })) }))).toBe('rate_limited:3600000');
    expect(await kind(fetchChannelDocument(URL_, { trust: TRUST, fetchImpl: reply(new Response('x'.repeat(300 * 1024))) }))).toBe('invalid_metadata:');
    expect(await kind(fetchChannelDocument(URL_, { trust: TRUST, fetchImpl: reply(new Response('', { status: 503 })) }))).toBe('network:');
    expect(await kind(fetchChannelDocument(URL_, { trust: TRUST, fetchImpl: (async () => { throw new TypeError('dns'); }) as unknown as typeof fetch }))).toBe('network:');
    const hang = ((_u: string, init: RequestInit) => new Promise((_r, reject) => init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))))) as unknown as typeof fetch;
    expect(await kind(fetchChannelDocument(URL_, { trust: TRUST, fetchImpl: hang, timeoutMs: 20 }))).toBe('timeout:');
    expect(await kind(fetchChannelDocument('http://updates.example/x.json', { trust: TRUST, fetchImpl: reply(new Response(doc)) }))).toBe('invalid_metadata:');
    expect(isAllowedChannelUrl('http://127.0.0.1:8080/v.json', TRUST)).toBe(true);
    expect(isAllowedChannelUrl('http://127.0.0.1:8080/v.json', { testTrust: false })).toBe(false);
    expect(isAllowedChannelUrl('https://user:pw@updates.example/v.json', TRUST)).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------------------------------

interface Harness {
  manager: SoftwareUpdateManager;
  store: UpdateStore;
  adapter: UpdatePlatformAdapter & { calls: Record<string, number>; emit(e: InstallEvent): void; setInstalled(i: InstalledApp): void; staged: StagedUpdate | null };
  serve(body: string | (() => Response)): void;
  notified: string[];
}

function harness(opts: { installed?: InstalledApp; store?: UpdateStore; outcome?: InstallOutcome; now?: () => number } = {}): Harness {
  let installed = opts.installed ?? android();
  let body: string | (() => Response) = JSON.stringify(channelDocument({ root, release }));
  const listeners = new Set<(e: InstallEvent) => void>();
  const calls: Record<string, number> = { download: 0, install: 0, discard: 0, fetch: 0 };
  const adapter = {
    platform: installed.platform as 'android' | 'windows',
    calls,
    staged: null as StagedUpdate | null,
    emit: (e: InstallEvent) => { for (const l of listeners) l(e); },
    setInstalled: (i: InstalledApp) => { installed = i; },
    installedApp: async () => installed,
    environment: async () => env(),
    async download({ manifest: m }: { manifest: ReleaseManifest }, onProgress: (p: { receivedBytes: number; totalBytes: number }) => void) {
      calls.download += 1;
      const size = m.android?.size ?? m.windows!.size;
      onProgress({ receivedBytes: size / 2, totalBytes: size });
      onProgress({ receivedBytes: size, totalBytes: size });
      adapter.staged = { version: m.release.version, versionCode: m.android?.versionCode ?? null, tag: m.release.tag, sha256: m.android?.sha256 ?? m.windows!.sha256, size, verifiedAt: iso(FIXED_NOW) };
      return adapter.staged;
    },
    cancelDownload: async () => undefined,
    stagedUpdate: async () => adapter.staged,
    discardStaged: async () => { calls.discard += 1; adapter.staged = null; },
    install: async () => { calls.install += 1; return opts.outcome ?? { status: 'confirmation_shown' as const }; },
    openReleasePage: async () => undefined,
    openInstallPermissionSettings: async () => undefined,
    onInstallEvent: (l: (e: InstallEvent) => void) => { listeners.add(l); return () => listeners.delete(l); },
    takeLastInstallResult: async () => null,
  };
  const store = opts.store ?? createMemoryUpdateStore();
  const notified: string[] = [];
  const fetchImpl = (async () => {
    calls.fetch += 1;
    return typeof body === 'function' ? body() : new Response(body, { status: 200 });
  }) as unknown as typeof fetch;
  const manager = new SoftwareUpdateManager({
    installed, adapter, store, trust: TRUST, fetchImpl, now: opts.now ?? (() => FIXED_NOW),
    notifier: { notify: async ({ version }) => { notified.push(version); return true; } },
  });
  return { manager, store, adapter, serve: (b) => { body = b; }, notified };
}

const managers: SoftwareUpdateManager[] = [];
afterEach(() => { while (managers.length) managers.pop()!.stop(); });
const start = async (h: Harness) => { managers.push(h.manager); await h.manager.start(); await h.manager.check({ manual: false }); return h; };

describe('Prompt 1.10C update manager', () => {
  it('checks, notifies once, downloads with progress, verifies and hands over to the installer', async () => {
    const h = await start(harness());
    const snap = h.manager.getSnapshot();
    expect(snap.phase).toBe('available');
    expect(snap.decision).toMatchObject({ kind: 'available', version: '5.0.23' });
    expect(h.notified).toEqual(['5.0.23']);
    await h.manager.check({ manual: true });
    expect(h.notified).toEqual(['5.0.23']); // no repeated notification
    const phases: string[] = [];
    const off = h.manager.subscribe(() => phases.push(h.manager.getSnapshot().phase));
    expect(await h.manager.download()).toBe(true);
    off();
    expect(phases).toEqual(expect.arrayContaining(['downloading', 'verifying', 'downloaded']));
    expect(h.manager.getSnapshot().staged?.version).toBe('5.0.23');
    expect(await h.manager.install()).toBe(true);
    expect(h.manager.getSnapshot().phase).toBe('installing');
    expect(h.manager.getSnapshot().pendingInstall).toMatchObject({ version: '5.0.23', versionCode: 5105 });
    // Installation success is not shown until the new version actually runs.
    h.adapter.emit({ status: 'success' });
    await Promise.resolve();
    expect(h.manager.getSnapshot().phase).toBe('restarting');
  });

  it('reports installed only after the restarted app reports the new build, and records history', async () => {
    const store = createMemoryUpdateStore();
    const first = await start(harness({ store }));
    await first.manager.download();
    await first.manager.install();
    first.manager.stop();
    // Process recreation: same store, Android now reports build 5105.
    const second = harness({ store, installed: android({ version: '5.0.23', versionCode: 5105 }) });
    second.adapter.staged = first.adapter.staged;
    managers.push(second.manager);
    await second.manager.start();
    expect(second.manager.getSnapshot().phase).toBe('installed');
    expect(second.manager.getSnapshot().lastInstalled).toMatchObject({ version: '5.0.23', versionCode: 5105 });
    expect(second.adapter.calls.discard).toBeGreaterThan(0);
    const events = (await store.listHistory()).map((e) => `${e.event}:${e.outcome}`);
    expect(events).toEqual(expect.arrayContaining(['check:ok', 'verify:ok', 'install:info', 'installed:ok']));
  });

  it('keeps the verified download when Android installation is cancelled and resumes after permission is granted', async () => {
    const h = await start(harness({ outcome: { status: 'permission_required' } }));
    await h.manager.download();
    expect(await h.manager.install()).toBe(false);
    expect(h.manager.getSnapshot().phase).toBe('permission_required');
    expect(h.adapter.calls.download).toBe(1);
    const h2 = await start(harness());
    await h2.manager.download();
    await h2.manager.install();
    h2.adapter.emit({ status: 'aborted' });
    await new Promise((r) => setTimeout(r, 0));
    expect(h2.manager.getSnapshot().phase).toBe('downloaded');
    expect(h2.manager.getSnapshot().error?.kind).toBe('cancelled');
    expect(h2.adapter.calls.download).toBe(1);
    h2.adapter.emit({ status: 'failure', kind: 'certificate_mismatch', message: 'Signatures do not match.' });
    await new Promise((r) => setTimeout(r, 0));
    expect(h2.manager.getSnapshot()).toMatchObject({ phase: 'failed', error: { kind: 'certificate_mismatch' } });
  });

  it('refuses rolled-back, replayed, tampered and expired metadata while keeping the last trusted decision', async () => {
    const h = await start(harness());
    expect(h.manager.getSnapshot().decision?.version).toBe('5.0.23');
    h.serve(JSON.stringify(channelDocument({ root, release, manifest: manifestPayload({ sequence: 2, version: '5.0.22', versionCode: 5098 }) })));
    await h.manager.check({ manual: false });
    expect(h.manager.getSnapshot()).toMatchObject({ phase: 'available', error: { kind: 'rollback' }, decision: { version: '5.0.23' } });
    h.serve(JSON.stringify(channelDocument({ root, release, manifest: manifestPayload({ release: { ...manifestPayload().release, summary: ['changed'] } }) })));
    await h.manager.check({ manual: false });
    expect(h.manager.getSnapshot().error?.kind).toBe('rollback'); // same sequence, different payload
    h.serve(JSON.stringify(channelDocument({ root, release, manifestSigner: testKey(), manifest: manifestPayload({ sequence: 9 }) })));
    await h.manager.check({ manual: false });
    expect(h.manager.getSnapshot().error?.kind).toBe('signature');
    h.serve('not json');
    await h.manager.check({ manual: false });
    expect(h.manager.getSnapshot().error?.kind).toBe('invalid_metadata');
    h.serve(() => new Response('', { status: 429, headers: { 'retry-after': '600' } }));
    await h.manager.check({ manual: false });
    expect(h.manager.getSnapshot().error?.kind).toBe('rate_limited');
    const fetches = h.adapter.calls.fetch;
    await h.manager.check({ manual: true });
    expect(h.adapter.calls.fetch).toBe(fetches); // waits for GitHub's retry time
  });

  it('never reuses an expired cached document and never downloads from it', async () => {
    let now = FIXED_NOW;
    const store = createMemoryUpdateStore();
    const h = await start(harness({ store, now: () => now }));
    h.manager.stop();
    now = FIXED_NOW + 40 * DAY; // past the manifest's 29-day expiry
    const later = harness({ store, now: () => now });
    later.serve(() => new Response('', { status: 503 }));
    managers.push(later.manager);
    await later.manager.start();
    await later.manager.check({ manual: false });
    expect(later.manager.getSnapshot().decision).toBeNull();
    expect(await later.manager.download()).toBe(false);
    expect(later.adapter.calls.download).toBe(0);
    expect((await store.loadState()).lastDocument).toBeNull();
  });

  it('uses a stored download only if it is exactly the file the current signed manifest names', async () => {
    // Found in the Windows end-to-end test: a download kept from an earlier build of the same version was offered for
    // installation although the signed manifest now named a different SHA-256.
    let clock = FIXED_NOW;
    const h = harness({ now: () => clock });
    const stale = { version: '5.0.23', versionCode: 5105, tag: 'v5.0.23-rc.1', sha256: 'f'.repeat(64), size: 6_100_000, verifiedAt: iso(FIXED_NOW) };
    h.adapter.staged = stale;
    await start(h);
    expect(h.adapter.calls.discard).toBe(1);
    expect(h.manager.getSnapshot()).toMatchObject({ phase: 'available', staged: null });
    h.adapter.staged = stale;
    expect(await h.manager.install()).toBe(false);
    expect(h.adapter.calls.install).toBe(0);
    expect(h.manager.getSnapshot().error?.kind).toBe('unsupported');
    // The file the manifest names is kept and offered.
    const decision = h.manager.getSnapshot().decision;
    expect(decision).toMatchObject({ kind: 'available', sha256: expect.stringMatching(/^[0-9a-f]{64}$/) });
    h.adapter.staged = { ...stale, sha256: (decision as { sha256: string }).sha256 };
    clock += DAY / 24;
    await h.manager.check({ manual: true });
    expect(h.manager.getSnapshot()).toMatchObject({ phase: 'downloaded', staged: { sha256: (decision as { sha256: string }).sha256 } });
    expect(await h.manager.install()).toBe(true);
    expect(h.adapter.calls.install).toBe(1);
  });

  it('honours skip, remind-later and storage limits, and serializes operations', async () => {
    const h = await start(harness());
    await h.manager.skipVersion();
    expect(h.manager.getSnapshot().skipped).toBe(true);
    expect(shouldNotify(h.manager.getSnapshot().preferences, { notifiedVersion: null }, h.manager.getSnapshot().decision, FIXED_NOW)).toBe(false);
    await h.manager.unskip();
    await h.manager.remindLater(24);
    expect(h.manager.getSnapshot().remindUntil).toBe(iso(FIXED_NOW + DAY).replace('Z', '.000Z'));
    const [a, b] = [h.manager.download(), h.manager.download()];
    expect(await b).toBe(false);
    expect(h.manager.getSnapshot().error?.kind === 'busy' || h.manager.getSnapshot().phase === 'downloaded').toBe(true);
    expect(await a).toBe(true);
    expect(h.adapter.calls.download).toBe(1);
  });

  it('keeps bounded history in its own IndexedDB database', async () => {
    const store = createIndexedDbUpdateStore(`planaday-software-updates-test-${Math.random()}`);
    for (let i = 0; i < MAX_UPDATE_HISTORY + 15; i++) {
      await store.appendHistory({
        at: iso(FIXED_NOW + i), event: 'check', outcome: 'failed', platform: 'android', channel: 'verified', installedVersion: '5.0.22',
        installedBuild: 5098, availableVersion: null, releaseTag: null, sourceCommit: 'z'.repeat(40), decision: null, errorKind: 'network',
        message: `attempt ${i} token=supersecretvalue`,
      });
    }
    const list = await store.listHistory();
    expect(list).toHaveLength(MAX_UPDATE_HISTORY);
    expect(list[0].message).toContain(`attempt ${MAX_UPDATE_HISTORY + 14}`);
    expect(JSON.stringify(list)).not.toContain('supersecretvalue');
    expect(list[0].sourceCommit).toBeNull();
    await store.savePreferences({ ...DEFAULT_UPDATE_PREFERENCES, automaticDownloads: true });
    expect((await store.loadPreferences()).automaticDownloads).toBe(true);
  });
});
