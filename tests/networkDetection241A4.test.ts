// Prompt 2.4.1A4, A3-FIX-1 (D-A3-002): "Only on Wi-Fi or Ethernet" on Windows.
//
// Chromium does not report the connection type on Windows (navigator.connection.type is undefined), so in 5.1.11 the
// Windows update adapter always reported 'unknown' and an automatic download with the default "Only on Wi-Fi or
// Ethernet" waited forever ("Waiting for Wi-Fi."), while Music's Wi-Fi-only downloads took the same unknown connection
// for Wi-Fi. Windows is now asked (desktop/network.cjs), every Wi-Fi-only choice uses one rule (src/core/networkInfo.ts)
// and an unknown connection holds with its reason. The tests marked "D-A3-002" fail on the 5.1.11 code: the mutants
// `network.restore5111.windowsNotAsked` and `network.restore5111.unknownAsWifi` (behaviorContracts.ts) put the 5.1.11
// lines back, and `npm run features -- mutate` shows these tests catching them.
//
// Behavioral contracts: [contract:updates.network.wifiOnly] [contract:network.windowsClassification]
import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  automaticDownloadBlocker, createMemoryUpdateStore, DEFAULT_UPDATE_PREFERENCES, EMPTY_UPDATE_STATE,
  type InstalledApp, type PlatformEnvironment, type StagedUpdate, type UpdatePreferences,
} from '../src/core/softwareUpdate';
import { SoftwareUpdateManager } from '../src/core/softwareUpdateManager';
import { createWindowsUpdateAdapter, type DesktopUpdatesBridge } from '../src/core/softwareUpdatePlatforms';
import {
  browserNetwork, describeNetwork, lastNetwork, parseDesktopSnapshot, readNetwork, resetNetworkInfo, setNetworkRetryDelays, subscribeNetworkChanges, wifiOnlyHold,
} from '../src/core/networkInfo';
import { evaluateSyncPolicy, getEffectiveConnectionType, setSyncEnvironmentOverrides } from '../src/core/sync';
import { musicWifiOnlyHold } from '../src/core/offlineMusic';
import { channelDocument, FIXED_NOW, iso, manifestPayload, RELEASE_PREFIX, testKey } from './fixtures/updateChannelFixture';

// Loaded through Vite rather than require(), so the controlled mutants of desktop/network.cjs apply to it (the mutant
// transform runs only on modules Vite loads). The specifier is a variable so TypeScript does not resolve the .cjs file.
type NetworkModule = { classifyWindowsNetwork: any; createNetworkInfo: any; parseNetworkOutput: any; NETWORK_PS1: string };
const NETWORK_MODULE = '../desktop/network.cjs';
const loaded = await import(/* @vite-ignore */ NETWORK_MODULE) as NetworkModule & { default?: NetworkModule };
const { classifyWindowsNetwork, createNetworkInfo, parseNetworkOutput, NETWORK_PS1 } = loaded.default ?? loaded;

// ---------------------------------------------------------------------------------------------------------------
// What Windows reports, as a WinRT ConnectionProfile summary (the shape NETWORK_PS1 prints)

const profile = (over: Record<string, unknown> = {}) => ({ level: 'InternetAccess', wlan: false, wwan: false, iana: 6, cost: 'Unrestricted', roaming: false, overLimit: false, ...over });
const ETHERNET = profile();
const WIFI = profile({ wlan: true, iana: 71 });
const MOBILE = profile({ wwan: true, iana: 243, cost: 'Variable' });
const VPN = profile({ iana: 53 });
const facts = (internet: unknown, connected: unknown[] = internet ? [internet] : []) => ({ format: 1, internet, connected });

type Snapshot = { status: string; kind: string; metered: boolean | null; source: string; reason?: string; connectivity?: string; via?: string; durationMs?: number };

describe('[contract:network.windowsClassification] Windows reports the connection, and unknown stays unknown', () => {
  it('classifies Ethernet, Wi-Fi and mobile broadband from the adapter type and WLAN/WWAN flags [contract:network.windowsClassification:native]', () => {
    expect(classifyWindowsNetwork(facts(ETHERNET))).toMatchObject({ status: 'known', kind: 'ethernet', metered: false, connectivity: 'internet' });
    expect(classifyWindowsNetwork(facts(WIFI))).toMatchObject({ status: 'known', kind: 'wifi', metered: false });
    expect(classifyWindowsNetwork(facts(profile({ wlan: true, iana: 6 })))).toMatchObject({ kind: 'wifi' });
    expect(classifyWindowsNetwork(facts(MOBILE))).toMatchObject({ status: 'known', kind: 'cellular', metered: true });
    expect(classifyWindowsNetwork(facts(profile({ iana: 244 })))).toMatchObject({ kind: 'cellular' });
  });

  it('reads the cost Windows reports: unrestricted, fixed or variable, roaming and over the data limit', () => {
    expect(classifyWindowsNetwork(facts(profile({ cost: 'Fixed' }))).metered).toBe(true);
    expect(classifyWindowsNetwork(facts(profile({ cost: 'Variable' }))).metered).toBe(true);
    expect(classifyWindowsNetwork(facts(profile({ roaming: true }))).metered).toBe(true);
    expect(classifyWindowsNetwork(facts(profile({ overLimit: true }))).metered).toBe(true);
    expect(classifyWindowsNetwork(facts(profile({ cost: 'Unknown' }))).metered).toBeNull();
  });

  it('judges a VPN by the physical connections under it, conservatively [contract:network.windowsClassification:native]', () => {
    expect(classifyWindowsNetwork(facts(VPN, [VPN, WIFI]))).toMatchObject({ kind: 'wifi', via: 'underlying' });
    expect(classifyWindowsNetwork(facts(VPN, [VPN, ETHERNET]))).toMatchObject({ kind: 'ethernet', via: 'underlying' });
    // Mobile broadband anywhere underneath wins: the traffic may use it.
    expect(classifyWindowsNetwork(facts(VPN, [VPN, WIFI, MOBILE]))).toMatchObject({ kind: 'cellular', metered: true });
    // Nothing physical underneath: a known connection that is neither Wi-Fi nor Ethernet, never Wi-Fi.
    expect(classifyWindowsNetwork(facts(VPN, [VPN]))).toMatchObject({ status: 'known', kind: 'other' });
  });

  it('says "none" without an internet profile, and "unavailable" for an answer it cannot read', () => {
    expect(classifyWindowsNetwork(facts(null, []))).toMatchObject({ status: 'known', kind: 'none', connectivity: 'none' });
    expect(classifyWindowsNetwork(facts(null, [profile({ level: 'LocalAccess' })]))).toMatchObject({ kind: 'none', connectivity: 'local' });
    for (const bad of [null, {}, { format: 2, internet: ETHERNET }, 'text']) {
      const result = classifyWindowsNetwork(bad) as Snapshot;
      expect(result.status).toBe('unavailable');
      expect(result.kind).toBe('unknown');
      expect(result.reason).toBeTruthy();
    }
  });

  it('reads only its own marker line from PowerShell output', () => {
    const line = `PLANADAY-NETWORK ${JSON.stringify(facts(WIFI))}`;
    expect(parseNetworkOutput(`WARNING: something\r\n${line}\r\n`)).toEqual(facts(WIFI));
    expect(parseNetworkOutput('{"format":1}')).toBeNull();
    expect(parseNetworkOutput('PLANADAY-NETWORK {broken')).toBeNull();
    expect(parseNetworkOutput('')).toBeNull();
  });

  it('runs a fixed script with no input, through the built-in Windows PowerShell 5.1 [contract:network.windowsClassification:validation]', () => {
    expect(NETWORK_PS1).toContain('GetInternetConnectionProfile');
    expect(NETWORK_PS1).toContain('GetConnectionProfiles');
    expect(NETWORK_PS1).not.toMatch(/\$env:|Invoke-Expression|iex |Read-Host|\$args/i);
  });
});

/** A fake `spawn` that answers like powershell.exe. */
function fakeSpawn(answer: () => { code: number; stdout: string } | 'hang' | 'throw' | 'error') {
  const calls: { file: string; args: string[]; options: Record<string, unknown> }[] = [];
  const killed: number[] = [];
  const spawnImpl = (file: string, args: string[], options: Record<string, unknown>) => {
    calls.push({ file, args, options });
    const reply = answer();
    if (reply === 'throw') throw new Error('spawn failed');
    const child = new EventEmitter() as EventEmitter & { stdout: EventEmitter; kill: () => void };
    child.stdout = new EventEmitter();
    child.kill = () => { killed.push(calls.length); };
    queueMicrotask(() => {
      if (reply === 'hang') return;
      if (reply === 'error') { child.emit('error', new Error('ENOENT')); return; }
      child.stdout.emit('data', reply.stdout);
      child.emit('close', reply.code);
    });
    return child;
  };
  return { spawnImpl, calls, killed };
}

const ok = (value: unknown) => () => ({ code: 0, stdout: `PLANADAY-NETWORK ${JSON.stringify(value)}\r\n` });

describe('[contract:network.windowsClassification] asking Windows: on demand, cached, bounded, never polled', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('asks once, shares the answer and keeps it for 15 seconds [contract:network.windowsClassification:native]', async () => {
    let clock = 1_000_000;
    const spawn = fakeSpawn(ok(facts(ETHERNET)));
    const info = createNetworkInfo({ spawnImpl: spawn.spawnImpl, platform: 'win32', now: () => clock, env: { SystemRoot: 'C:\\Windows', ELECTRON_RUN_AS_NODE: '1', PSModulePath: 'x', PATH: 'p' } });
    const [a, b] = await Promise.all([info.query(), info.query()]);
    expect(a).toMatchObject({ status: 'known', kind: 'ethernet' });
    expect(b).toBe(a);
    expect(spawn.calls).toHaveLength(1);
    expect(spawn.calls[0].file).toBe('C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe');
    expect(spawn.calls[0].args.slice(0, 3)).toEqual(['-NoProfile', '-NonInteractive', '-EncodedCommand']);
    expect(spawn.calls[0].options).toMatchObject({ windowsHide: true });
    const env = spawn.calls[0].options.env as Record<string, string>;
    expect(env.PATH).toBe('p');
    expect(env.ELECTRON_RUN_AS_NODE).toBeUndefined();
    expect(env.PSModulePath).toBeUndefined();

    clock += 14_000;
    await info.query();
    expect(spawn.calls).toHaveLength(1);
    // After a connection change ("fresh") it asks again, but at most every 2 seconds.
    await info.query({ fresh: true });
    expect(spawn.calls).toHaveLength(2);
    await info.query({ fresh: true });
    expect(spawn.calls).toHaveLength(2);
    clock += 16_000;
    await info.query();
    expect(spawn.calls).toHaveLength(3);
  });

  it('never queries on its own: no timer runs between requests (no polling) [contract:network.windowsClassification:native]', async () => {
    vi.useFakeTimers();
    const spawn = fakeSpawn(ok(facts(WIFI)));
    const info = createNetworkInfo({ spawnImpl: spawn.spawnImpl, platform: 'win32', now: () => Date.now() });
    await info.query();
    expect(spawn.calls).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(spawn.calls).toHaveLength(1);
  });

  it('gives up after 15 seconds, not before, ends the process and reports "unavailable" with the reason [contract:network.windowsClassification:recovery]', async () => {
    vi.useFakeTimers();
    const spawn = fakeSpawn(() => 'hang');
    const info = createNetworkInfo({ spawnImpl: spawn.spawnImpl, platform: 'win32', now: () => Date.now() });
    const pending = info.query();
    let settled = false;
    void pending.then(() => { settled = true; });
    // A busy computer may need more than 5 seconds (a loaded CI runner did), so 5 seconds is not the end.
    await vi.advanceTimersByTimeAsync(14_999);
    expect(settled).toBe(false);
    expect(spawn.killed).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    const result = await pending as Snapshot;
    expect(result).toMatchObject({ status: 'unavailable', kind: 'unknown' });
    expect(result.reason).toMatch(/15 seconds/);
    expect(spawn.killed).toHaveLength(1);
  });

  it('reports failures as "unavailable", never as a connection type [contract:network.windowsClassification:recovery]', async () => {
    for (const reply of [() => 'throw' as const, () => 'error' as const, () => ({ code: 1, stdout: '' }), () => ({ code: 0, stdout: 'garbage' })]) {
      const spawn = fakeSpawn(reply);
      const result = await createNetworkInfo({ spawnImpl: spawn.spawnImpl, platform: 'win32' }).query() as Snapshot;
      expect(result.status).toBe('unavailable');
      expect(result.kind).toBe('unknown');
      expect(result.reason).toBeTruthy();
    }
    const spawn = fakeSpawn(ok(facts(ETHERNET)));
    const elsewhere = await createNetworkInfo({ spawnImpl: spawn.spawnImpl, platform: 'linux' }).query() as Snapshot;
    expect(elsewhere.status).toBe('unavailable');
    expect(spawn.calls).toHaveLength(0);
  });
});

// Not part of any behavioral contract (see the comment inside): the real Windows of the computer the tests run on.
describe('the real Windows network API (Windows test job only)', () => {
  // A Windows-only integration check. It carries no contract tag because the mutation run is on Linux, where it could
  // only be skipped; it runs in the Windows test job. It proves that the fixed script reads the real connection from
  // Windows. How long a busy computer may take is the product's 15-second bound, tested above with a slow PowerShell,
  // so this check waits up to a minute and reports the time Windows took.
  it.runIf(process.platform === 'win32')('asks this Windows computer for real and gets a known connection', async () => {
    const result = await createNetworkInfo({ timeoutMs: 60_000 }).query() as Snapshot;
    console.info(`Windows reported ${result.status} ${result.kind} in ${result.durationMs} ms${result.reason ? ` (${result.reason})` : ''}`);
    expect(result.source).toBe('windows');
    expect(result.status).toBe('known');
    expect(['wifi', 'ethernet', 'cellular', 'other', 'none']).toContain(result.kind);
  }, 90_000);
});

// ---------------------------------------------------------------------------------------------------------------
// The renderer side: one rule for every "Wi-Fi only" choice

type DesktopWindow = Window & { dayplanaDesktop?: unknown };

function setConnection(type: string | undefined, saveData = false) {
  Object.defineProperty(navigator, 'connection', { configurable: true, value: type === undefined && !saveData ? undefined : { type, saveData, addEventListener: () => undefined, removeEventListener: () => undefined } });
}
function setOnline(online: boolean) {
  Object.defineProperty(navigator, 'onLine', { configurable: true, value: online });
}

beforeEach(() => {
  resetNetworkInfo();
  setConnection(undefined);
  setOnline(true);
  delete (window as DesktopWindow).dayplanaDesktop;
  setSyncEnvironmentOverrides(null);
});
afterEach(() => {
  delete (window as DesktopWindow).dayplanaDesktop;
  setConnection(undefined);
  setOnline(true);
  resetNetworkInfo();
});

describe('[contract:updates.network.wifiOnly] one Wi-Fi-only rule: unknown is never Wi-Fi', () => {
  it('D-A3-002: a browser that does not report the type is "unknown", not Wi-Fi [contract:updates.network.wifiOnly:validation]', () => {
    expect(browserNetwork()).toMatchObject({ kind: 'unknown', status: 'unknown' });
    expect(wifiOnlyHold(browserNetwork())).toMatch(/^Waiting for Wi-Fi: this device does not report/);
    setConnection('wifi');
    expect(browserNetwork()).toMatchObject({ kind: 'wifi', status: 'known' });
    expect(wifiOnlyHold(browserNetwork())).toBeNull();
    setConnection('cellular');
    expect(wifiOnlyHold(browserNetwork())).toMatch(/mobile data/);
    setConnection('bluetooth');
    expect(browserNetwork().kind).toBe('other');
    setOnline(false);
    expect(browserNetwork().kind).toBe('none');
    expect(wifiOnlyHold(browserNetwork())).toBe('Offline.');
  });

  it('holds for every kind except Wi-Fi and Ethernet, and names the reason', () => {
    expect(wifiOnlyHold({ kind: 'wifi', status: 'known' })).toBeNull();
    expect(wifiOnlyHold({ kind: 'ethernet', status: 'known' })).toBeNull();
    expect(wifiOnlyHold({ kind: 'cellular', status: 'known' })).toMatch(/^Waiting for Wi-Fi/);
    expect(wifiOnlyHold({ kind: 'other', status: 'known' })).toMatch(/^Waiting for Wi-Fi/);
    expect(wifiOnlyHold({ kind: 'unknown', status: 'unavailable', reason: 'Windows did not report the connection within 5 seconds' }))
      .toBe('Waiting for Wi-Fi: Windows did not report the connection within 5 seconds.');
  });

  it('on Windows asks the desktop app, passes "fresh" after a connection change, and remembers the answer [contract:updates.network.wifiOnly:native]', async () => {
    const info = vi.fn(async () => ({ status: 'known', kind: 'ethernet', metered: false, source: 'windows', connectivity: 'internet' }));
    (window as DesktopWindow).dayplanaDesktop = { network: { info } };
    expect(lastNetwork()).toBeNull();
    expect(await readNetwork()).toMatchObject({ kind: 'ethernet', status: 'known', source: 'windows' });
    expect(info).toHaveBeenLastCalledWith({ fresh: false });
    expect(lastNetwork()).toMatchObject({ kind: 'ethernet' });
    const changed = vi.fn();
    const off = subscribeNetworkChanges(changed);
    window.dispatchEvent(new Event('online'));
    expect(changed).toHaveBeenCalledTimes(1);
    await readNetwork();
    expect(info).toHaveBeenLastCalledWith({ fresh: true });
    await readNetwork();
    expect(info).toHaveBeenLastCalledWith({ fresh: false });
    off();
    window.dispatchEvent(new Event('online'));
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it('an older desktop app or a failed query is "unavailable" with the reason, never Wi-Fi [contract:updates.network.wifiOnly:recovery]', async () => {
    (window as DesktopWindow).dayplanaDesktop = {};
    expect(await readNetwork()).toMatchObject({ kind: 'unknown', status: 'unavailable', reason: expect.stringMatching(/cannot ask Windows/) });
    (window as DesktopWindow).dayplanaDesktop = { network: { info: async () => { throw new Error('ipc'); } } };
    expect(await readNetwork()).toMatchObject({ kind: 'unknown', status: 'unavailable' });
    (window as DesktopWindow).dayplanaDesktop = { network: { info: async () => ({ status: 'known', kind: 'teleport' }) } };
    expect(await readNetwork()).toMatchObject({ kind: 'unknown' });
    setOnline(false);
    expect(await readNetwork()).toMatchObject({ kind: 'none' });
  });

  it('accepts only the desktop app\'s shape', () => {
    expect(parseDesktopSnapshot({ status: 'known', kind: 'unknown' })).toMatchObject({ status: 'unknown', kind: 'unknown' });
    expect(parseDesktopSnapshot({ status: 'known', kind: 'wifi', metered: 'yes' })).toMatchObject({ kind: 'wifi', metered: null });
    expect(parseDesktopSnapshot(null)).toMatchObject({ status: 'unknown', kind: 'unknown' });
    expect(parseDesktopSnapshot({ status: 'unavailable', reason: 'x'.repeat(500) }).reason).toHaveLength(200);
  });

  it('on Android without a WebView type, asks the native connectivity service', async () => {
    const getEnvironment = vi.fn(async () => ({ network: 'wifi', metered: false }));
    (globalThis as unknown as { Capacitor?: unknown }).Capacitor = { isNativePlatform: () => true, Plugins: { PlanadayUpdate: { getEnvironment } } };
    try {
      expect(await readNetwork()).toMatchObject({ kind: 'wifi', source: 'android' });
      getEnvironment.mockResolvedValueOnce({ network: 'unknown', metered: false });
      expect(await readNetwork()).toMatchObject({ kind: 'unknown', source: 'android' });
      setConnection('cellular');
      expect(await readNetwork()).toMatchObject({ kind: 'cellular', source: 'browser' });
      expect(getEnvironment).toHaveBeenCalledTimes(2);
    } finally {
      delete (globalThis as unknown as { Capacitor?: unknown }).Capacitor;
    }
  });

  it('describes the connection for Software Updates', () => {
    expect(describeNetwork({ kind: 'ethernet', metered: false, source: 'windows' })).toBe('Ethernet · not metered · reported by Windows');
    expect(describeNetwork({ kind: 'unknown', metered: null, reason: 'Windows could not report the connection type.' })).toBe('Not reported · Windows could not report the connection type.');
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Automatic update downloads on Windows (the defect itself)

const root = testKey();
const release = testKey();
const TRUST = {
  rootKeys: [{ keyid: root.keyid, publicKey: root.publicKey }], minKeysetVersion: 1,
  channelUrls: { verified: 'https://updates.example/verified.json' }, releaseDownloadPrefix: RELEASE_PREFIX, downloadHosts: ['github.com'], testTrust: true,
};
const BODY = JSON.stringify(channelDocument({ root, release, manifest: manifestPayload() }));
const WINDOWS: InstalledApp = {
  platform: 'windows', version: '5.0.22', versionCode: null, arch: 'x64', sdkInt: null, abis: [], packageId: null, signerSha256: [],
  distribution: 'direct', canSelfUpdate: true, selfUpdateBlockedReason: null, canRequestPackageInstalls: null,
};
const STAGED: StagedUpdate = { version: '5.0.23', versionCode: null, tag: 'v5.0.23-rc.1', sha256: 'd'.repeat(64), size: 96_000_000, verifiedAt: iso(FIXED_NOW) };

/** The real Windows adapter over a fake preload bridge, as the desktop app wires it. */
function windowsRig(network: () => unknown, prefs: Partial<UpdatePreferences> = {}) {
  const download = vi.fn(async () => ({ ok: true as const, staged: STAGED }));
  const bridge: DesktopUpdatesBridge = {
    info: async () => ({ version: '5.0.22', arch: 'x64', portable: true, canSelfUpdate: true, reason: null }),
    environment: async () => ({ freeBytes: 8e9 }),
    download, cancel: async () => undefined, staged: async () => null, discard: async () => undefined,
    install: async () => ({ ok: true as const }), openReleasePage: async () => undefined, takeLastResult: async () => null,
    onProgress: () => () => undefined,
  };
  const info = vi.fn(async () => network());
  (window as DesktopWindow).dayplanaDesktop = { updates: bridge, network: { info } };
  const store = createMemoryUpdateStore();
  const ready = (async () => {
    await store.savePreferences({ ...DEFAULT_UPDATE_PREFERENCES, automaticChecks: false, automaticDownloads: true, automaticInstall: false, ...prefs });
    await store.saveState({ ...EMPTY_UPDATE_STATE });
  })();
  const manager = new SoftwareUpdateManager({
    installed: WINDOWS, adapter: createWindowsUpdateAdapter(bridge), store, trust: TRUST, now: () => FIXED_NOW,
    fetchImpl: (async () => new Response(BODY)) as unknown as typeof fetch,
  });
  return { manager, download, info, ready };
}

const settleAll = async (ms = 0) => { for (let i = 0; i < 8; i += 1) await new Promise((r) => setTimeout(r, ms)); };

describe('[contract:updates.network.wifiOnly] Windows automatic downloads with "Only on Wi-Fi or Ethernet"', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('D-A3-002: on Ethernet the automatic download starts instead of waiting forever [contract:updates.network.wifiOnly:workflow]', async () => {
    const rig = windowsRig(() => ({ status: 'known', kind: 'ethernet', metered: false, source: 'windows' }));
    await rig.ready;
    await rig.manager.start();
    await rig.manager.check({ manual: false });
    await settleAll();
    expect(rig.manager.getSnapshot().preferences.wifiOnly).toBe(true);
    expect(rig.download).toHaveBeenCalledTimes(1);
    expect(rig.manager.getSnapshot().environment).toMatchObject({ network: 'ethernet', networkStatus: 'known', metered: false });
    expect(rig.manager.getSnapshot().notice ?? '').not.toMatch(/Waiting for Wi-Fi/);
    rig.manager.stop();
  });

  it('D-A3-002: on Wi-Fi the automatic download starts [contract:updates.network.wifiOnly:workflow]', async () => {
    const rig = windowsRig(() => ({ status: 'known', kind: 'wifi', metered: false, source: 'windows' }));
    await rig.ready;
    await rig.manager.start();
    await rig.manager.check({ manual: false });
    await settleAll();
    expect(rig.download).toHaveBeenCalledTimes(1);
    rig.manager.stop();
  });

  it('on mobile broadband or when Windows cannot tell, it waits, says why and keeps the restriction on [contract:updates.network.wifiOnly:validation]', async () => {
    const mobile = windowsRig(() => ({ status: 'known', kind: 'cellular', metered: true, source: 'windows' }));
    await mobile.ready;
    await mobile.manager.start();
    await mobile.manager.check({ manual: false });
    await settleAll();
    expect(mobile.download).not.toHaveBeenCalled();
    expect(mobile.manager.getSnapshot().notice).toMatch(/Automatic download waiting: Waiting for Wi-Fi: this device is on mobile data/);
    expect(mobile.manager.getSnapshot().preferences.wifiOnly).toBe(true);
    mobile.manager.stop();

    const unknown = windowsRig(() => ({ status: 'unavailable', kind: 'unknown', metered: null, source: 'windows', reason: 'Windows did not report the connection within 5 seconds.' }));
    await unknown.ready;
    await unknown.manager.start();
    await unknown.manager.check({ manual: false });
    await settleAll();
    expect(unknown.download).not.toHaveBeenCalled();
    expect(unknown.manager.getSnapshot().notice).toMatch(/Windows did not report the connection within 5 seconds\. Download it now, or allow automatic downloads on other connections\./);
    expect(unknown.manager.getSnapshot().preferences.wifiOnly).toBe(true);
    unknown.manager.stop();
  });

  it('a manual download still works on any connection (the safe fallback) [contract:updates.network.wifiOnly:workflow]', async () => {
    const rig = windowsRig(() => ({ status: 'unavailable', kind: 'unknown', metered: null, source: 'windows', reason: 'Windows could not report the connection type.' }));
    await rig.ready;
    await rig.manager.start();
    await rig.manager.check({ manual: true });
    await settleAll();
    expect(rig.download).not.toHaveBeenCalled();
    await rig.manager.download();
    expect(rig.download).toHaveBeenCalledTimes(1);
    rig.manager.stop();
  });

  it('a waiting download decides again when the connection changes, without polling [contract:updates.network.wifiOnly:workflow]', async () => {
    let kind = 'cellular';
    const rig = windowsRig(() => ({ status: 'known', kind, metered: kind === 'cellular', source: 'windows' }));
    await rig.ready;
    await rig.manager.start();
    await rig.manager.check({ manual: false });
    await settleAll();
    expect(rig.download).not.toHaveBeenCalled();
    const asked = rig.info.mock.calls.length;
    // Nothing happens while the connection does not change.
    await settleAll(200);
    expect(rig.info.mock.calls.length).toBe(asked);
    kind = 'wifi';
    window.dispatchEvent(new Event('online'));
    await new Promise((r) => setTimeout(r, 1_700));
    await settleAll();
    // The first question after the change skips the desktop app's 15-second answer.
    expect(rig.info.mock.calls[asked]).toEqual([{ fresh: true }]);
    expect(rig.download).toHaveBeenCalledTimes(1);
    rig.manager.stop();
  }, 10_000);

  it('when Windows does not answer, it is asked again after a wait, and the waiting download then starts [contract:updates.network.wifiOnly:recovery]', async () => {
    // Long enough that the start-up decision is over before the second question, even on a busy test runner.
    setNetworkRetryDelays([400, 800]);
    let answer: unknown = { status: 'unavailable', kind: 'unknown', metered: null, source: 'windows', reason: 'Windows did not report the connection within 15 seconds.' };
    const rig = windowsRig(() => answer);
    await rig.ready;
    await rig.manager.start();
    await rig.manager.check({ manual: false });
    await settleAll();
    expect(rig.download).not.toHaveBeenCalled();
    expect(rig.manager.getSnapshot().notice).toContain('Windows did not report the connection within 15 seconds.');
    // Windows answers by the time it is asked again.
    answer = { status: 'known', kind: 'ethernet', metered: false, source: 'windows' };
    await new Promise((r) => setTimeout(r, 1_200 + 1_500 + 300));
    await settleAll();
    expect((rig.info.mock.calls as unknown as [{ fresh?: boolean }][]).some(([arg]) => arg?.fresh === true)).toBe(true);
    expect(rig.download).toHaveBeenCalledTimes(1);
    expect(rig.manager.getSnapshot().preferences.wifiOnly).toBe(true);
    // Once Windows has answered, nothing asks again on its own.
    const answered = rig.info.mock.calls.length;
    await new Promise((r) => setTimeout(r, 300));
    expect(rig.info.mock.calls.length).toBe(answered);
    rig.manager.stop();
  }, 10_000);

  it('a Windows query that keeps failing is asked again only twice, then waits for a connection change: no polling [contract:updates.network.wifiOnly:recovery]', async () => {
    setNetworkRetryDelays([40, 80]);
    const rig = windowsRig(() => ({ status: 'unavailable', kind: 'unknown', metered: null, source: 'windows', reason: 'Windows could not report the connection type.' }));
    await rig.ready;
    await rig.manager.start();
    await rig.manager.check({ manual: false });
    await settleAll();
    // The start-up decision's questions are not fresh; every later question is.
    const askedAgain = () => (rig.info.mock.calls as unknown as [{ fresh?: boolean }][]).filter(([arg]) => arg?.fresh === true).length;
    await new Promise((r) => setTimeout(r, 600));
    await settleAll();
    expect(askedAgain()).toBe(2);
    const settled = rig.info.mock.calls.length;
    expect(rig.download).not.toHaveBeenCalled();
    expect(rig.manager.getSnapshot().notice).toContain('Download it now, or allow automatic downloads on other connections.');
    expect(rig.manager.getSnapshot().preferences.wifiOnly).toBe(true);
    // A connection change asks once at once and starts the count again: at most two more after that.
    window.dispatchEvent(new Event('online'));
    await new Promise((r) => setTimeout(r, 1_500 + 600));
    await settleAll();
    expect(askedAgain()).toBe(2 + 1 + 2);
    await new Promise((r) => setTimeout(r, 300));
    expect(askedAgain()).toBe(5);
    expect(rig.info.mock.calls.length).toBe(settled + 3);
    rig.manager.stop();
  }, 10_000);

  it('honors "Allow metered connections" with the cost Windows reports', () => {
    const env = (over: Partial<PlatformEnvironment>): PlatformEnvironment => ({ freeBytes: 8e9, network: 'wifi', networkStatus: 'known', metered: false, batteryPercent: null, charging: null, ...over });
    const on = { ...DEFAULT_UPDATE_PREFERENCES, automaticDownloads: true };
    expect(automaticDownloadBlocker(on, env({ metered: true }), 6e6)).toMatch(/unmetered/);
    expect(automaticDownloadBlocker({ ...on, allowMetered: true }, env({ metered: true }), 6e6)).toBeNull();
    expect(automaticDownloadBlocker(on, env({ network: 'ethernet' }), 6e6)).toBeNull();
    expect(automaticDownloadBlocker(on, env({ network: 'other' }), 6e6)).toMatch(/neither Wi-Fi nor Ethernet/);
    expect(automaticDownloadBlocker({ ...on, wifiOnly: false }, env({ network: 'unknown', networkStatus: 'unknown', metered: null }), 6e6)).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Sync and Music follow the same rule

describe('[contract:updates.network.wifiOnly] sync and Music use the same Wi-Fi-only rule', () => {
  const policy = { mode: 'continuous' as const, wifiOnly: true };
  const evaluate = (connectionType: string | null) => evaluateSyncPolicy(policy, { manual: false, operatingMode: 'docker-sync', connectionType, nowMs: 1_000_000, lastUserActivityMs: 0 });

  it('D-A3-002: sync waits on an unknown connection instead of taking it for Wi-Fi; Sync Now still syncs [contract:updates.network.wifiOnly:sync]', () => {
    expect(evaluate('wifi').allowed).toBe(true);
    expect(evaluate('ethernet').allowed).toBe(true);
    expect(evaluate('cellular')).toMatchObject({ allowed: false, reason: expect.stringMatching(/mobile data.*Sync Now still syncs/) });
    expect(evaluate(null)).toMatchObject({ allowed: false, reason: expect.stringMatching(/does not report whether it is on Wi-Fi/) });
    expect(evaluate('other').allowed).toBe(false);
    expect(evaluateSyncPolicy(policy, { manual: true, operatingMode: 'docker-sync', connectionType: null }).allowed).toBe(true);
    expect(evaluateSyncPolicy({ mode: 'continuous', wifiOnly: false }, { manual: false, operatingMode: 'docker-sync', connectionType: null, nowMs: 1_000_000, lastUserActivityMs: 0 }).allowed).toBe(true);
  });

  it('sync reads the last answer Windows gave, without asking again on each cycle [contract:updates.network.wifiOnly:sync]', async () => {
    const info = vi.fn(async () => ({ status: 'known', kind: 'ethernet', metered: false, source: 'windows' }));
    (window as DesktopWindow).dayplanaDesktop = { network: { info } };
    expect(getEffectiveConnectionType()).toBeNull();
    await readNetwork();
    for (let i = 0; i < 5; i += 1) expect(getEffectiveConnectionType()).toBe('ethernet');
    expect(info).toHaveBeenCalledTimes(1);
  });

  it('Wi-Fi Only sync gets the answer once Windows answers; a known answer starts no further question [contract:updates.network.wifiOnly:sync]', async () => {
    setNetworkRetryDelays([40, 80]);
    let answer: unknown = { status: 'unavailable', kind: 'unknown', metered: null, source: 'windows', reason: 'Windows did not report the connection within 15 seconds.' };
    const info = vi.fn(async () => answer);
    (window as DesktopWindow).dayplanaDesktop = { network: { info } };
    await readNetwork();
    expect(getEffectiveConnectionType()).toBeNull();
    expect(evaluate(getEffectiveConnectionType()).allowed).toBe(false);
    answer = { status: 'known', kind: 'ethernet', metered: false, source: 'windows' };
    await new Promise((r) => setTimeout(r, 200));
    expect(info).toHaveBeenCalledTimes(2);
    expect(getEffectiveConnectionType()).toBe('ethernet');
    expect(evaluate(getEffectiveConnectionType()).allowed).toBe(true);
    // Control: a known answer that holds (mobile data) waits for a connection change, never for a timer.
    answer = { status: 'known', kind: 'cellular', metered: true, source: 'windows' };
    await readNetwork({ fresh: true });
    const asked = info.mock.calls.length;
    await new Promise((r) => setTimeout(r, 300));
    expect(info).toHaveBeenCalledTimes(asked);
    expect(evaluate(getEffectiveConnectionType()).allowed).toBe(false);
  });

  it('D-A3-002: Music\'s Wi-Fi-only downloads hold on an unknown connection and proceed on Windows Ethernet [contract:updates.network.wifiOnly:offline]', async () => {
    expect(await musicWifiOnlyHold()).toMatch(/does not report whether it is on Wi-Fi/);
    (window as DesktopWindow).dayplanaDesktop = { network: { info: async () => ({ status: 'known', kind: 'ethernet', metered: false, source: 'windows' }) } };
    expect(await musicWifiOnlyHold()).toBeNull();
    (window as DesktopWindow).dayplanaDesktop = { network: { info: async () => ({ status: 'known', kind: 'cellular', metered: true, source: 'windows' }) } };
    expect(await musicWifiOnlyHold()).toMatch(/mobile data/);
  });
});
