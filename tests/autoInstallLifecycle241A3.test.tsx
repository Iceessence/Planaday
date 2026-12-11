// Prompt 2.4.1A3, A2-FIX-1 (D-A2-003): automatic installation on Windows no longer depends on the order in which
// Settings → Software Updates starts the update manager and the app registers its readiness guard.
//
// In 5.1.9 and 5.1.10 the manager decided about automatic installation once, at the end of start(). The app registered
// its guard (alarms, unsaved text, running work) 8 seconds after opening. Opening Software Updates earlier started the
// manager first, found no guard, refused (correctly) and never asked again in that session. The tests marked
// "D-A2-003" fail on the 5.1.10 manager and bootstrap and pass on the corrected ones (TESTING_AND_VERIFICATION.md).
//
// Behavioral contracts: [contract:updates.autoInstall.lifecycle] [contract:updates.autoInstall.safety]
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createMemoryUpdateStore, DEFAULT_UPDATE_PREFERENCES, EMPTY_UPDATE_STATE,
  type InstalledApp, type StagedUpdate, type UpdatePlatformAdapter, type UpdatePreferences, type UpdateStore,
} from '../src/core/softwareUpdate';
import { AUTO_INSTALL_DELAY_MS, SoftwareUpdateManager, type AutoInstallGuard } from '../src/core/softwareUpdateManager';
import { loadStopwatches } from '../src/core/stopwatchService';
import { timerRestartState } from '../src/core/timerRestartState';
import type { LifeRecord } from '../src/core/types';
import { channelDocument, FIXED_NOW, iso, manifestPayload, RELEASE_PREFIX, testKey } from './fixtures/updateChannelFixture';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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
const READY: AutoInstallGuard = () => null;
const ON: Partial<UpdatePreferences> = { automaticChecks: false, automaticDownloads: true, automaticInstall: true };
const DELAY = 40;

const settle = (ms = 0) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });

interface Rig {
  manager: SoftwareUpdateManager;
  store: UpdateStore;
  install: ReturnType<typeof vi.fn>;
  loads: () => number;
  subscriptions: () => number;
}

/** A Windows manager whose store already holds the verified channel document and, unless `staged: null`, a verified download. */
async function rig(opts: {
  prefs?: Partial<UpdatePreferences>; state?: Partial<typeof EMPTY_UPDATE_STATE>; staged?: StagedUpdate | null;
  guard?: AutoInstallGuard; slowStore?: number; delayMs?: number; download?: UpdatePlatformAdapter['download'];
  beforeInstall?: () => Promise<void>; install?: UpdatePlatformAdapter['install'];
} = {}): Promise<Rig> {
  const inner = createMemoryUpdateStore();
  await inner.savePreferences({ ...DEFAULT_UPDATE_PREFERENCES, ...ON, ...opts.prefs });
  await inner.saveState({ ...EMPTY_UPDATE_STATE, lastDocument: BODY, ...opts.state });
  let loads = 0;
  const store: UpdateStore = {
    ...inner,
    loadPreferences: async () => {
      loads += 1;
      if (opts.slowStore) await new Promise((r) => setTimeout(r, opts.slowStore));
      return inner.loadPreferences();
    },
  };
  let staged = opts.staged === undefined ? STAGED : opts.staged;
  let subscriptions = 0;
  const install = vi.fn(opts.install ?? (async () => ({ status: 'restarting' as const })));
  const adapter: UpdatePlatformAdapter = {
    platform: 'windows', installedApp: async () => WINDOWS,
    environment: async () => ({ freeBytes: 8e9, network: 'wifi', metered: false, batteryPercent: 90, charging: true }),
    download: opts.download ?? (async () => { staged = STAGED; return STAGED; }),
    cancelDownload: async () => undefined, stagedUpdate: async () => staged, discardStaged: async () => undefined,
    install, openReleasePage: async () => undefined,
    onInstallEvent: () => { subscriptions += 1; return () => undefined; },
  };
  const manager = new SoftwareUpdateManager({
    installed: WINDOWS, adapter, store, trust: TRUST, now: () => FIXED_NOW,
    fetchImpl: (async () => new Response(BODY)) as unknown as typeof fetch,
    autoInstallDelayMs: opts.delayMs ?? DELAY, autoInstallGuard: opts.guard, beforeInstall: opts.beforeInstall,
  });
  return { manager, store, install, loads: () => loads, subscriptions: () => subscriptions };
}

const attempt = async (r: Rig) => (await r.store.loadState()).autoInstallAttempt;
const countdown = (r: Rig) => r.manager.getSnapshot().autoInstallAt;

describe('[contract:updates.autoInstall.lifecycle] automatic installation however soon Software Updates opens (A2-FIX-1)', () => {
  it('D-A2-003: Software Updates opened before the readiness guard is registered still installs once the guard arrives', async () => {
    const r = await rig();
    await r.manager.start(); // the page starts the manager first
    expect(countdown(r)).toBeNull(); // no guard yet: nothing scheduled (fail closed)
    r.manager.setAutoInstallGuard(READY); // the app becomes ready
    expect(countdown(r)).toBe(new Date(FIXED_NOW + DELAY).toISOString());
    await settle(DELAY + 30);
    expect(r.install).toHaveBeenCalledTimes(1);
    expect((await attempt(r))?.version).toBe('5.0.23');
    r.manager.stop();
  });

  it('D-A2-003: a guard registered after the update state was restored is evaluated at once, without waiting for a timer', async () => {
    const r = await rig({ delayMs: 10_000 });
    await r.manager.start();
    await settle(20); // restoration finished; nothing is pending
    expect(r.manager.getSnapshot().phase).toBe('downloaded');
    r.manager.setAutoInstallGuard(READY);
    expect(countdown(r)).not.toBeNull();
    expect(r.manager.getSnapshot().notice).toContain('Installing the verified update 5.0.23 automatically');
    r.manager.stop();
  });

  it('Software Updates opened after the guard was registered: installs as before', async () => {
    const r = await rig({ guard: READY });
    await r.manager.start();
    expect(countdown(r)).not.toBeNull();
    await settle(DELAY + 30);
    expect(r.install).toHaveBeenCalledTimes(1);
    r.manager.stop();
  });

  it('a guard registered while the manager is still restoring its state is evaluated once restoration finishes', async () => {
    const r = await rig({ slowStore: 30 });
    const starting = r.manager.start();
    r.manager.setAutoInstallGuard(READY); // during start(): the stored state is not read yet
    expect(countdown(r)).toBeNull();
    await starting;
    expect(countdown(r)).not.toBeNull();
    await settle(DELAY + 30);
    expect(r.install).toHaveBeenCalledTimes(1);
    r.manager.stop();
  });

  it('D-A2-003: start() is idempotent: concurrent and repeated calls restore once, subscribe once and schedule one countdown [contract:updates.autoInstall.lifecycle:workflow]', async () => {
    const r = await rig({ slowStore: 20, guard: READY });
    await Promise.all([r.manager.start(), r.manager.start(), r.manager.start()]);
    await r.manager.start();
    expect(r.loads()).toBe(1);
    expect(r.subscriptions()).toBe(1);
    await settle(DELAY + 30);
    expect(r.install).toHaveBeenCalledTimes(1);
    r.manager.stop();
  });

  it('registering the guard twice, or a new guard, never starts a second countdown or a second installation', async () => {
    const r = await rig({ delayMs: 60 });
    await r.manager.start();
    r.manager.setAutoInstallGuard(READY);
    const first = countdown(r);
    r.manager.setAutoInstallGuard(READY);
    r.manager.setAutoInstallGuard(() => null);
    await r.manager.start();
    expect(countdown(r)).toBe(first);
    await settle(100);
    expect(r.install).toHaveBeenCalledTimes(1);
    r.manager.stop();
  });

  it('multiple re-evaluations in one start: one decision, even after the countdown ended and the guard is registered again', async () => {
    const r = await rig({ guard: () => 'an alarm is due within 15 minutes' });
    await r.manager.start();
    expect(countdown(r)).toBeNull();
    expect(r.manager.getSnapshot().notice).toContain('waits because an alarm is due within 15 minutes');
    // The alarm passes, but automatic installation is decided once per start (the notice promises the next start).
    r.manager.setAutoInstallGuard(READY);
    await r.manager.start();
    await settle(DELAY + 30);
    expect(r.install).not.toHaveBeenCalled();
    expect(await attempt(r)).toBeNull();
    r.manager.stop();
  });

  it('readiness that arrives late (the app opens slowly) still installs, and nothing installs before it', async () => {
    const r = await rig();
    await r.manager.start();
    await settle(DELAY * 3); // longer than the countdown itself: still nothing without the guard
    expect(r.install).not.toHaveBeenCalled();
    r.manager.setAutoInstallGuard(READY);
    await settle(DELAY + 30);
    expect(r.install).toHaveBeenCalledTimes(1);
    r.manager.stop();
  });

  it('an existing verified download is installed; one that does not match the signed manifest is not', async () => {
    const ok = await rig({ guard: READY });
    await ok.manager.start();
    await settle(DELAY + 30);
    expect(ok.install).toHaveBeenCalledTimes(1);
    ok.manager.stop();
    const other = await rig({ guard: READY, staged: { ...STAGED, sha256: 'e'.repeat(64) } });
    await other.manager.start();
    await settle(DELAY + 30);
    expect(other.install).not.toHaveBeenCalled();
    other.manager.stop();
  });

  it('a download completed after the guard is registered installs at the next start, not in the middle of this one [contract:updates.autoInstall.lifecycle:restart]', async () => {
    const r = await rig({ staged: null, guard: READY });
    await r.manager.start();
    expect(r.manager.getSnapshot().phase).toBe('available');
    expect(await r.manager.download()).toBe(true);
    expect(r.manager.getSnapshot().phase).toBe('downloaded');
    await settle(DELAY + 30);
    expect(r.install).not.toHaveBeenCalled(); // documented: "It installs the next time Planaday starts."
    r.manager.stop();
    // The next start finds the verified download and installs it.
    const next = await rig({ guard: READY });
    await next.manager.start();
    await settle(DELAY + 30);
    expect(next.install).toHaveBeenCalledTimes(1);
    next.manager.stop();
  });
});

describe('[contract:updates.autoInstall.safety] automatic installation stays safe and fails closed', () => {
  it('a missing readiness guard never installs and records nothing', async () => {
    const r = await rig();
    await r.manager.start();
    await settle(DELAY * 3);
    expect(r.install).not.toHaveBeenCalled();
    expect(countdown(r)).toBeNull();
    expect(await attempt(r)).toBeNull();
    r.manager.stop();
  });

  it('a failing readiness guard waits, says why and records no attempt [contract:updates.autoInstall.safety:validation]', async () => {
    const r = await rig({ guard: () => { throw new Error('records unavailable'); } });
    await r.manager.start();
    await settle(DELAY + 30);
    expect(r.install).not.toHaveBeenCalled();
    expect(r.manager.getSnapshot().notice).toContain('waits because Planaday could not check alarms and unsaved work');
    expect(await attempt(r)).toBeNull();
    r.manager.stop();
  });

  it('cancellation is final for this start: a later guard registration or start() does not bring the countdown back', async () => {
    const r = await rig({ delayMs: 60 });
    await r.manager.start();
    r.manager.setAutoInstallGuard(READY);
    expect(countdown(r)).not.toBeNull();
    r.manager.cancelAutoInstall();
    expect(countdown(r)).toBeNull();
    r.manager.setAutoInstallGuard(READY);
    r.manager.setAutoInstallGuard(null);
    r.manager.setAutoInstallGuard(READY);
    await r.manager.start();
    await settle(100);
    expect(r.install).not.toHaveBeenCalled();
    expect(r.manager.getSnapshot().phase).toBe('downloaded'); // the verified download is kept
    expect(await attempt(r)).toBeNull();
    r.manager.stop();
  });

  it('an activity that starts during the countdown stops it at the final check', async () => {
    let reason: string | null = null;
    const beforeInstall = vi.fn(async () => undefined);
    const r = await rig({ guard: () => reason, beforeInstall });
    await r.manager.start();
    expect(countdown(r)).not.toBeNull();
    reason = 'a timer or stopwatch is running';
    await settle(DELAY + 30);
    expect(beforeInstall).not.toHaveBeenCalled();
    expect(r.install).not.toHaveBeenCalled();
    expect(r.manager.getSnapshot().notice).toContain('a timer or stopwatch is running');
    expect(await attempt(r)).toBeNull();
    r.manager.stop();
  });

  it.each(['a timer just started', 'a stopwatch just started', 'an alarm is due', 'timing state is unknown'])(
    'D-A5-012: holds a staged update when the native commitment check finds %s',
    async (hold) => {
      const restart = vi.fn();
      const r = await rig({
        install: async (_staged, checkCommit) => {
          const message = await checkCommit?.();
          if (message) return { status: 'deferred', message };
          restart();
          return { status: 'restarting' };
        },
      });
      r.manager.setAutoInstallGuard(READY, async () => ({ hold }));
      await r.manager.start();
      await settle(DELAY + 30);
      expect(r.install).toHaveBeenCalledOnce();
      expect(restart).not.toHaveBeenCalled();
      expect(r.manager.getSnapshot()).toMatchObject({ phase: 'downloaded', staged: STAGED, autoInstallAt: null });
      expect(r.manager.getSnapshot().notice).toContain(hold);
      expect(await attempt(r)).toBeNull();
      r.manager.stop();
    },
  );

  it('D-A5-012: cancellation remains effective while the fresh state is being obtained', async () => {
    const release = vi.fn();
    const restart = vi.fn();
    const r = await rig({
      install: async (_staged, checkCommit) => {
        const message = await checkCommit?.();
        if (message) return { status: 'deferred', message };
        restart();
        return { status: 'restarting' };
      },
    });
    r.manager.setAutoInstallGuard(READY, async () => {
      r.manager.cancelAutoInstall();
      return { hold: null, release };
    });
    await r.manager.start();
    await settle(DELAY + 30);
    expect(release).toHaveBeenCalled();
    expect(restart).not.toHaveBeenCalled();
    expect(r.manager.getSnapshot()).toMatchObject({ phase: 'downloaded', staged: STAGED, notice: expect.stringContaining('cancelled') });
    expect(await attempt(r)).toBeNull();
    r.manager.stop();
  });

  it('turning Install automatically off during the countdown stops it at once', async () => {
    const r = await rig({ guard: READY, delayMs: 60 });
    await r.manager.start();
    expect(countdown(r)).not.toBeNull();
    await r.manager.setPreferences({ automaticInstall: false });
    expect(countdown(r)).toBeNull();
    await settle(100);
    expect(r.install).not.toHaveBeenCalled();
    expect(await attempt(r)).toBeNull();
    // Choosing "prefer my own verification" or skipping the version during a countdown stops it as well.
    for (const change of [
      async (m: SoftwareUpdateManager) => m.setPreferences({ preferPersonallyVerified: true }),
      async (m: SoftwareUpdateManager) => m.skipVersion(),
    ]) {
      const again = await rig({ guard: READY, delayMs: 60 });
      await again.manager.start();
      expect(countdown(again)).not.toBeNull();
      await change(again.manager);
      expect(countdown(again)).toBeNull();
      await settle(100);
      expect(again.install).not.toHaveBeenCalled();
      again.manager.stop();
    }
    r.manager.stop();
  });

  it('closing Planaday during the countdown installs nothing and records no attempt', async () => {
    const r = await rig({ guard: READY, delayMs: 60 });
    await r.manager.start();
    expect(countdown(r)).not.toBeNull();
    r.manager.stop();
    expect(countdown(r)).toBeNull();
    await settle(100);
    expect(r.install).not.toHaveBeenCalled();
    expect(await attempt(r)).toBeNull();
  });

  it('removing the guard during the countdown stops it; registering it again (a remount) decides again', async () => {
    const r = await rig({ guard: READY, delayMs: 60 });
    await r.manager.start();
    expect(countdown(r)).not.toBeNull();
    r.manager.setAutoInstallGuard(null);
    expect(countdown(r)).toBeNull();
    await settle(100);
    expect(r.install).not.toHaveBeenCalled();
    r.manager.setAutoInstallGuard(READY);
    expect(countdown(r)).not.toBeNull();
    await settle(100);
    expect(r.install).toHaveBeenCalledTimes(1);
    r.manager.stop();
  });

  it('never twice for one version: a previous attempt prevents the countdown', async () => {
    const r = await rig({ guard: READY, state: { autoInstallAttempt: { version: '5.0.23', at: iso(FIXED_NOW) } } });
    await r.manager.start();
    expect(countdown(r)).toBeNull();
    await settle(DELAY + 30);
    expect(r.install).not.toHaveBeenCalled();
    r.manager.stop();
  });

  it('keeps the 30-second warning and the opt-in default', () => {
    expect(AUTO_INSTALL_DELAY_MS).toBe(30_000);
    expect(DEFAULT_UPDATE_PREFERENCES.automaticInstall).toBe(false);
  });
});

// The app side: the bootstrap registers the guard when Planaday is ready, not after a fixed delay, and announces the
// countdown exactly once.
const app = vi.hoisted(() => ({
  value: {
    ready: false, setActiveView: () => undefined, records: [] as unknown[], ringingAlarm: null as unknown,
    updateTimerState: { running: 0, unknown: false } as ReturnType<typeof timerRestartState> | null,
    devicePrefs: {} as Record<string, unknown>, pushToast: (() => undefined) as (message: string, options?: unknown) => void,
  },
  manager: null as unknown,
}));
vi.mock('../src/core/AppContext', () => ({ useApp: () => app.value }));
vi.mock('../src/core/softwareUpdatePlatforms', async () => {
  const actual = await vi.importActual<typeof import('../src/core/softwareUpdatePlatforms')>('../src/core/softwareUpdatePlatforms');
  return { ...actual, getSoftwareUpdateManager: () => app.manager, desktopUpdatesBridge: () => null };
});

let host: HTMLDivElement | null = null;
let reactRoot: Root | null = null;
afterEach(() => {
  act(() => reactRoot?.unmount());
  host?.remove();
  host = null;
  reactRoot = null;
});

describe('[contract:updates.autoInstall.lifecycle] the app registers its readiness guard when Planaday is ready', () => {
  it('D-A2-003: with Software Updates opened first, the countdown starts when the app becomes ready and is announced once [contract:updates.autoInstall.lifecycle:workflow]', async () => {
    await loadStopwatches();
    const { default: SoftwareUpdateBootstrap } = await import('../src/components/Settings/SoftwareUpdateBootstrap');
    const r = await rig({ delayMs: 200 });
    app.manager = r.manager;
    const toasts: string[] = [];
    app.value = { ...app.value, ready: false, pushToast: (message: string) => { toasts.push(message); } };
    host = document.createElement('div');
    document.body.appendChild(host);
    reactRoot = createRoot(host);
    await act(async () => { reactRoot!.render(<SoftwareUpdateBootstrap />); });
    await r.manager.start(); // Software Updates opened while Planaday is still opening
    await settle(20);
    expect(countdown(r)).toBeNull(); // readiness unknown: fail closed
    app.value = { ...app.value, ready: true };
    await act(async () => { reactRoot!.render(<SoftwareUpdateBootstrap />); });
    await settle(10);
    expect(countdown(r)).not.toBeNull();
    expect(toasts.filter((t) => t.includes('installs automatically'))).toHaveLength(1);
    // Re-renders with new app state do not register a second countdown or announce it again.
    app.value = { ...app.value, records: [] };
    await act(async () => { reactRoot!.render(<SoftwareUpdateBootstrap />); });
    await settle(250);
    expect(r.install).toHaveBeenCalledTimes(1);
    expect(toasts.filter((t) => t.includes('installs automatically'))).toHaveLength(1);
    r.manager.stop();
  });

  it('the guard reads the live state: an alarm ringing when the countdown ends stops the installation', async () => {
    await loadStopwatches();
    const { default: SoftwareUpdateBootstrap } = await import('../src/components/Settings/SoftwareUpdateBootstrap');
    const r = await rig({ delayMs: 80 });
    app.manager = r.manager;
    app.value = { ...app.value, ready: true, ringingAlarm: null, pushToast: () => undefined };
    host = document.createElement('div');
    document.body.appendChild(host);
    reactRoot = createRoot(host);
    await act(async () => { reactRoot!.render(<SoftwareUpdateBootstrap />); });
    await r.manager.start();
    expect(countdown(r)).not.toBeNull();
    app.value = { ...app.value, ringingAlarm: { id: 'alarm-1' } };
    await act(async () => { reactRoot!.render(<SoftwareUpdateBootstrap />); });
    await settle(120);
    expect(r.install).not.toHaveBeenCalled();
    expect(r.manager.getSnapshot().notice).toContain('an alarm is ringing');
    r.manager.stop();
  });

  it('D-A5-012: waits for the timer records, accepts a saved pause, and cancels installation if the timer resumes', async () => {
    await loadStopwatches();
    const { default: SoftwareUpdateBootstrap } = await import('../src/components/Settings/SoftwareUpdateBootstrap');
    const r = await rig({ delayMs: 120 });
    app.manager = r.manager;
    app.value = { ...app.value, ready: true, ringingAlarm: null, updateTimerState: null };
    host = document.createElement('div');
    document.body.appendChild(host);
    reactRoot = createRoot(host);
    await act(async () => { reactRoot!.render(<SoftwareUpdateBootstrap />); });
    await r.manager.start();
    expect(countdown(r)).toBeNull();

    const timer = { type: 'timer', status: 'active', payload: { targetEndMs: null, remainingSecWhenPaused: 3600 } } as LifeRecord;
    app.value = { ...app.value, updateTimerState: timerRestartState([timer]) };
    await act(async () => { reactRoot!.render(<SoftwareUpdateBootstrap />); });
    expect(countdown(r)).not.toBeNull();

    timer.payload = { targetEndMs: FIXED_NOW + 3600_000, remainingSecWhenPaused: 3600 };
    app.value = { ...app.value, updateTimerState: timerRestartState([timer]) };
    await act(async () => { reactRoot!.render(<SoftwareUpdateBootstrap />); });
    await settle(160);
    expect(r.install).not.toHaveBeenCalled();
    expect(r.manager.getSnapshot().notice).toContain('a timer or stopwatch is running');
    expect(r.manager.getSnapshot().staged?.sha256).toBe(STAGED.sha256);
    expect(await attempt(r)).toBeNull();
    r.manager.stop();
  });
});
