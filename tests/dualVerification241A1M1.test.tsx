// 2.4.1A1-M1 (owner policy amendment GOV-2026-12-07): AI Verified and Personally Verified in Settings → Software Updates.
// Covers the client side of the assignment's required tests: the signed report is shown only as the release states it,
// older clients and malformed reports never break updates, Personally Verified is optional, never blocks, cannot be
// fabricated by scripts or by a release, persists, can be revoked, is bound to its own platform, keeps notes private and
// works offline, preferences survive the upgrade, and the page offers the same controls in simple and advanced layouts.
// Negative controls are marked "negative control".
import fs from 'node:fs';
import Dexie from 'dexie';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { problemReportUrl, SoftwareUpdatesPanel, type SoftwareUpdatesPanelProps } from '../src/components/Settings/SoftwareUpdatesPanel';
import {
  activeRecordFor, createPersonalRecord, isTrustedUserAction, latestPersonallyVerified, normalizePersonalRecord,
} from '../src/core/personalVerification';
import {
  evidenceSummary, extensionsFromVerifiedDocument, parseManifestExtensions, parseReleaseNotes, parseVerificationReport, sectionsByLevel,
} from '../src/core/releaseVerification';
import {
  automaticDownloadBlocker, automaticInstallBlocker, createIndexedDbUpdateStore, createMemoryUpdateStore, DEFAULT_UPDATE_PREFERENCES, EMPTY_UPDATE_STATE,
  normalizePreferences, preInstallWarnings, type InstalledApp, type StagedUpdate, type UpdatePlatformAdapter, type UpdateStore,
} from '../src/core/softwareUpdate';
import { AUTO_INSTALL_DELAY_MS, SoftwareUpdateManager, type AutoInstallGuard } from '../src/core/softwareUpdateManager';
import { verifyChannelDocument } from '../src/core/updateSecurity';
import { applyBackupRestore } from '../src/core/restore';
import { backupRestoreInProgress, beginBackupRestore } from '../src/core/restoreActivity';
import { ongoingActivities } from '../src/core/updateActivities';
import { VERIFIED_CHANNEL_HISTORY, verifiedSequenceOf } from '../src/data/verifiedReleases';
import { channelDocument, FIXED_NOW, iso, manifestPayload, RELEASE_PREFIX, testKey } from './fixtures/updateChannelFixture';

vi.mock('../src/core/softwareUpdatePlatforms', async () => {
  const actual = await vi.importActual<typeof import('../src/core/softwareUpdatePlatforms')>('../src/core/softwareUpdatePlatforms');
  return { ...actual, getSoftwareUpdateManager: () => (globalThis as unknown as { __updateManager: SoftwareUpdateManager }).__updateManager };
});
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const root = testKey();
const release = testKey();
const TRUST = {
  rootKeys: [{ keyid: root.keyid, publicKey: root.publicKey }], minKeysetVersion: 1,
  channelUrls: { verified: 'https://updates.example/verified.json' }, releaseDownloadPrefix: RELEASE_PREFIX, downloadHosts: ['github.com'], testTrust: true,
};
const SOURCE = 'a'.repeat(40);

function report(over: Record<string, unknown> = {}) {
  return {
    format: 1, status: 'ai-verified', version: '5.0.23', sourceCommit: SOURCE, verifiedAt: '2026-12-09T10:00:00Z',
    sections: [
      { id: 'tests', title: 'Automated tests', level: 'automated', result: 'passed', facts: ['1,500 tests passed, none failed.'] },
      { id: 'ci', title: 'CI on the release commit', level: 'ci', result: 'passed', facts: ['10 of 10 jobs passed.'] },
      { id: 'android', title: 'Android 17 emulator', level: 'emulator', result: 'passed', facts: ['Upgrade from the previous release kept all data.'] },
      { id: 'windows', title: 'Windows packaged build', level: 'packaged', result: 'passed', facts: ['Isolated profile upgrade kept all data.'] },
      { id: 'physical', title: 'Owner physical-device testing', level: 'physical', result: 'pending', facts: ['Follows publication.'] },
    ],
    metrics: { testFiles: 150, testsPassed: 1500, testsFailed: 0, testsSkipped: 6, ciJobs: 10, ciJobsPassed: 10, capabilitiesRemoved: 0, capabilitiesAdded: 3, capabilitiesChanged: 1 },
    runs: { native: '47916666723', dockerCandidate: '47916666968', dockerPublication: '47919629835' },
    ...over,
  };
}
const NOTES = { added: ['Personally Verified records.'], improved: ['Software Updates shows the AI Verified report.'], fixed: [], knownIssues: ['Physical-device testing is pending.'] };

const signed = (manifest: Record<string, unknown> = {}) => JSON.stringify(channelDocument({ root, release, manifest: manifestPayload(manifest) }));
const verifyOptions = { channel: 'verified' as const, rootKeys: TRUST.rootKeys, now: FIXED_NOW, releaseDownloadPrefix: RELEASE_PREFIX };

const ANDROID: InstalledApp = {
  platform: 'android', version: '5.0.22', versionCode: 5098, arch: 'x86_64', sdkInt: 37, abis: ['x86_64'], packageId: 'com.dayplana.planner',
  signerSha256: ['b380fd469c79a81e352df0da09117257435851bfb1f9195f5127fac83d2228c9'], distribution: 'direct', canSelfUpdate: true,
  selfUpdateBlockedReason: null, canRequestPackageInstalls: true,
};
const WINDOWS: InstalledApp = {
  platform: 'windows', version: '5.0.22', versionCode: null, arch: 'x64', sdkInt: null, abis: [], packageId: null, signerSha256: [],
  distribution: 'direct', canSelfUpdate: true, selfUpdateBlockedReason: null, canRequestPackageInstalls: null,
};

function adapterFor(installed: InstalledApp, extra: Partial<UpdatePlatformAdapter> = {}): UpdatePlatformAdapter {
  return {
    platform: installed.platform as 'android' | 'windows', installedApp: async () => installed,
    environment: async () => ({ freeBytes: 8e9, network: 'wifi', metered: false, batteryPercent: 90, charging: true }),
    download: async () => { throw new Error('not used'); }, cancelDownload: async () => undefined, stagedUpdate: async () => null,
    discardStaged: async () => undefined, install: async () => ({ status: 'confirmation_shown' }), openReleasePage: async () => undefined,
    ...extra,
  };
}

function managerFor(installed: InstalledApp, opts: {
  body?: string; store?: UpdateStore; adapter?: UpdatePlatformAdapter | null; trusted?: boolean; fetchImpl?: typeof fetch;
  notifier?: { notify: ReturnType<typeof vi.fn> }; autoInstallDelayMs?: number; autoInstallGuard?: AutoInstallGuard;
} = {}) {
  const body = opts.body ?? signed({ verification: report(), releaseNotes: NOTES });
  const manager = new SoftwareUpdateManager({
    installed, adapter: opts.adapter === undefined ? adapterFor(installed) : opts.adapter, store: opts.store ?? createMemoryUpdateStore(),
    trust: TRUST, now: () => FIXED_NOW, fetchImpl: opts.fetchImpl ?? ((async () => new Response(body)) as unknown as typeof fetch),
    notifier: opts.notifier as never, autoInstallDelayMs: opts.autoInstallDelayMs ?? 0, autoInstallGuard: opts.autoInstallGuard,
    // Test-only stand-in for a person's click: jsdom cannot produce trusted events. The app always uses the default.
    ...(opts.trusted ? { isTrustedAction: () => true } : {}),
  });
  (globalThis as unknown as { __updateManager: SoftwareUpdateManager }).__updateManager = manager;
  return manager;
}

describe('the AI Verified report in the signed manifest', () => {
  it('reads the report and notes of the real 5.1.8 channel input exactly as recorded', () => {
    const input = JSON.parse(fs.readFileSync('release/channel/inputs/5.1.8.json', 'utf8'));
    const parsed = parseVerificationReport(input.verification, { version: '5.1.8', sourceCommit: '47213b6d29ae8e17d6f637a473ba98d6bbaf837a' });
    expect(parsed?.sections).toHaveLength(11);
    expect(parsed?.sections.find((s) => s.id === 'physical')).toMatchObject({ level: 'physical', result: 'pending' });
    expect(parsed?.sections.find((s) => s.id === 'android')?.level).toBe('emulator');
    expect(parsed?.sections.find((s) => s.id === 'windows')?.level).toBe('packaged');
    expect(parsed?.metrics).toMatchObject({ testsPassed: 1494, testsFailed: 0, interactionFindings: 0, capabilitiesRemoved: 0, dockerAssertionsPassed: 3200 });
    expect(sectionsByLevel(parsed).map((g) => g.level)).toEqual(['automated', 'ci', 'emulator', 'packaged', 'physical']);
    expect(evidenceSummary(parsed)).toContain('1,494 automated tests passed');
    expect(parseReleaseNotes(input.releaseNotes)?.knownIssues.length).toBeGreaterThan(0);
  });

  it('is read from the verified document without changing what older clients verify', async () => {
    const withExtension = signed({ verification: report(), releaseNotes: NOTES });
    const plain = signed();
    const a = await verifyChannelDocument(JSON.parse(withExtension), verifyOptions);
    const b = await verifyChannelDocument(JSON.parse(plain), verifyOptions);
    expect(a.manifest).toEqual(b.manifest);
    const ext = extensionsFromVerifiedDocument(withExtension, a.manifest.release);
    expect(ext.verification?.version).toBe('5.0.23');
    expect(ext.releaseNotes?.added).toEqual(['Personally Verified records.']);
    expect(extensionsFromVerifiedDocument(plain, b.manifest.release)).toEqual({ verification: null, releaseNotes: null });
  });

  it('negative control: an overstated or malformed report is dropped and never shown [contract:updates.report.honest:validation]', () => {
    const rel = { version: '5.0.23', sourceCommit: SOURCE };
    const withSection = (patch: Record<string, unknown>) => report({ sections: [...report().sections.slice(0, 4), { id: 'physical', title: 'Owner testing', level: 'physical', result: 'pending', facts: ['x'], ...patch }] });
    expect(parseVerificationReport(withSection({ result: 'passed' }), rel)).toBeNull();
    expect(parseVerificationReport(withSection({ result: 'failed' }), rel)).toBeNull();
    expect(parseVerificationReport(report({ sections: [{ id: 'tests', title: 'Tests', level: 'physical', result: 'passed', facts: ['x'] }] }), rel)).toBeNull();
    expect(parseVerificationReport(report({ version: '5.0.24' }), rel)).toBeNull();
    expect(parseVerificationReport(report({ sourceCommit: 'b'.repeat(40) }), rel)).toBeNull();
    expect(parseVerificationReport(report({ status: 'personally-verified' }), rel)).toBeNull();
    expect(parseVerificationReport(report({ metrics: { testsPassed: -1 } }), rel)).toBeNull();
    expect(parseVerificationReport(report({ metrics: { madeUp: 1 } }), rel)).toBeNull();
    expect(parseVerificationReport(report({ sections: [{ id: 'tests', title: '<b>Tests</b>', level: 'automated', result: 'passed', facts: ['x'] }] }), rel)).toBeNull();
    expect(parseReleaseNotes({ added: ['<script>x</script>'] })).toBeNull();
    expect(parseReleaseNotes({ added: [], improved: [], fixed: [], knownIssues: [] })).toBeNull();
    expect(parseManifestExtensions('not an object', rel)).toEqual({ verification: null, releaseNotes: null });
  });

  it('negative control: a malformed report never makes a valid update unavailable [contract:updates.report.honest:validation]', async () => {
    const manager = managerFor(ANDROID, { body: signed({ verification: { format: 1, status: 'ai-verified', sections: 'broken' }, releaseNotes: 42 }) });
    await manager.start();
    await manager.check({ manual: true });
    const snap = manager.getSnapshot();
    expect(snap.decision?.kind).toBe('available');
    expect(snap.extensions).toEqual({ verification: null, releaseNotes: null });
    manager.stop();
  });
});

describe('Personally Verified records', () => {
  it('negative control: scripted events and imitations are never a person\'s action', () => {
    expect(isTrustedUserAction(new MouseEvent('click'))).toBe(false);
    expect(isTrustedUserAction({ isTrusted: true })).toBe(false);
    const imitation = Object.create(Event.prototype);
    Object.defineProperty(imitation, 'isTrusted', { value: true });
    expect(isTrustedUserAction(imitation)).toBe(false);
    const real = new Event('click');
    expect(() => Object.defineProperty(real, 'isTrusted', { value: true })).toThrow();
    expect(isTrustedUserAction(real)).toBe(false);
    expect(isTrustedUserAction(null)).toBe(false);
  });

  it('negative control: cannot be fabricated by a script, and a release cannot create or claim one', async () => {
    const store = createMemoryUpdateStore();
    const manager = managerFor(ANDROID, { store });
    await manager.start();
    await manager.check({ manual: true });
    expect(manager.getSnapshot().personal).toEqual([]);
    const button = document.createElement('button');
    let result: { ok: boolean; message: string } | null = null;
    button.addEventListener('click', (event) => { void manager.markPersonallyVerified({ version: '5.0.22', notes: 'scripted' }, event).then((r) => { result = r; }); });
    button.click();
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    expect(result).toMatchObject({ ok: false });
    expect(await store.listPersonal!()).toEqual([]);
    expect((await store.listHistory()).some((h) => h.event === 'personal-verified')).toBe(false);
    manager.stop();
  });

  it('is created by a person\'s action, bound to this platform, build and artifact, and keeps notes out of the history', async () => {
    const store = createMemoryUpdateStore();
    const installed = { ...ANDROID, version: '5.0.23', versionCode: 5105 };
    const manager = managerFor(installed, { store, trusted: true });
    await manager.start();
    await manager.check({ manual: true });
    const result = await manager.markPersonallyVerified({ version: '5.0.23', notes: 'Alarms rang after a reboot.' }, new MouseEvent('click'));
    expect(result.ok).toBe(true);
    const [record] = await store.listPersonal!();
    expect(record).toMatchObject({
      version: '5.0.23', platform: 'android', versionCode: 5105, artifactSha256: 'c'.repeat(64), releaseTag: 'v5.0.23-rc.1',
      notes: 'Alarms rang after a reboot.', revokedAt: null,
    });
    expect(record.deviceLabel).toBe('Android · API 37 · x86_64');
    const history = await store.listHistory();
    expect(history[0]).toMatchObject({ event: 'personal-verified', availableVersion: '5.0.23' });
    expect(JSON.stringify(history)).not.toContain('Alarms rang');
    // Android does not verify Windows (or the browser).
    expect(latestPersonallyVerified(manager.getSnapshot().personal, 'android')?.version).toBe('5.0.23');
    expect(latestPersonallyVerified(manager.getSnapshot().personal, 'windows')).toBeNull();
    expect(latestPersonallyVerified(manager.getSnapshot().personal, 'web')).toBeNull();
    manager.stop();
  });

  it('negative control: a version that never ran on this device cannot be marked', async () => {
    const manager = managerFor(ANDROID, { trusted: true });
    await manager.start();
    await manager.check({ manual: true });
    const result = await manager.markPersonallyVerified({ version: '5.0.23' }, new MouseEvent('click'));
    expect(result).toMatchObject({ ok: false });
    expect(result.message).toContain('has not run on this Android device');
    expect(manager.getSnapshot().personal).toEqual([]);
    manager.stop();
  });

  it('can be revoked, keeps the revoked record and its history, and revoked records do not count', async () => {
    const store = createMemoryUpdateStore();
    const manager = managerFor(WINDOWS, { store, trusted: true });
    await manager.start();
    await manager.markPersonallyVerified({ version: '5.0.22', notes: 'Checked the planner.' }, new MouseEvent('click'));
    const record = manager.getSnapshot().personal[0];
    expect(record.platform).toBe('windows');
    expect((await manager.revokePersonalVerification(record.id, 'Found a problem later.', new MouseEvent('click'))).ok).toBe(true);
    const [revoked] = manager.getSnapshot().personal;
    expect(revoked.revokedAt).not.toBeNull();
    expect(revoked.revokeNote).toBe('Found a problem later.');
    expect(latestPersonallyVerified(manager.getSnapshot().personal, 'windows')).toBeNull();
    expect(activeRecordFor(manager.getSnapshot().personal, '5.0.22', 'windows')).toBeNull();
    expect((await store.listHistory()).map((h) => h.event)).toEqual(['personal-revoked', 'personal-verified']);
    manager.stop();
  });

  it('negative control: revoking needs a person\'s action too', async () => {
    const manager = managerFor(WINDOWS, { trusted: false });
    await manager.start();
    const record = createPersonalRecord({ version: '5.0.22', platform: 'windows', versionCode: null, artifactSha256: null, sourceCommit: null, releaseTag: null, deviceLabel: 'Windows · x64' }, '', FIXED_NOW);
    await (manager as unknown as { store: UpdateStore }).store.savePersonal!(record);
    expect((await manager.revokePersonalVerification(record.id, '', new MouseEvent('click'))).ok).toBe(false);
    manager.stop();
  });

  it('never blocks a check, download or installation, and works offline', async () => {
    const staged: StagedUpdate = { version: '5.0.23', versionCode: 5105, tag: 'v5.0.23-rc.1', sha256: 'c'.repeat(64), size: 6_100_000, verifiedAt: iso(FIXED_NOW) };
    const install = vi.fn(async () => ({ status: 'confirmation_shown' as const }));
    const adapter = adapterFor(ANDROID, { download: async () => staged, install });
    const manager = managerFor(ANDROID, { adapter, trusted: true });
    await manager.start();
    await manager.check({ manual: true });
    expect(manager.getSnapshot().personal).toEqual([]);
    expect(await manager.download()).toBe(true);
    expect(await manager.install()).toBe(true);
    expect(install).toHaveBeenCalledTimes(1);
    // Offline: no request is made and the record is still saved.
    const offline = vi.fn(async () => { throw new TypeError('offline'); });
    const second = managerFor(ANDROID, { trusted: true, fetchImpl: offline as unknown as typeof fetch });
    await second.start();
    expect((await second.markPersonallyVerified({ version: '5.0.22' }, new MouseEvent('click'))).ok).toBe(true);
    expect(second.getSnapshot().personal).toHaveLength(1);
    manager.stop();
    second.stop();
  });

  it('persists on this device, survives clearing the update history, and rejects invalid stored rows', async () => {
    const name = `planaday-software-updates-m1-${Math.random().toString(36).slice(2)}`;
    const store = createIndexedDbUpdateStore(name);
    const record = createPersonalRecord({ version: '5.1.9', platform: 'android', versionCode: 5300, artifactSha256: 'f'.repeat(64), sourceCommit: 'abcdef1', releaseTag: 'v5.1.9-rc.1', deviceLabel: 'Android · API 37' }, 'Private note', FIXED_NOW);
    await store.savePersonal!(record);
    await store.appendHistory({ at: iso(FIXED_NOW), event: 'check', outcome: 'ok', platform: 'android', channel: 'verified', installedVersion: '5.1.9', installedBuild: 5300, availableVersion: null, releaseTag: null, sourceCommit: null, decision: null, errorKind: null, message: 'x' });
    await store.clearHistory();
    const reopened = createIndexedDbUpdateStore(name);
    expect(await reopened.listPersonal!()).toEqual([record]);
    expect(await reopened.listHistory()).toEqual([]);
    expect(normalizePersonalRecord({ ...record, platform: 'ios' })).toBeNull();
    expect(normalizePersonalRecord({ ...record, version: 'latest' })).toBeNull();
    expect(normalizePersonalRecord({ ...record, notes: 'x'.repeat(5000) })?.notes.length).toBe(2000);
  });
});

describe('update preferences', () => {
  it('survive the upgrade from the 5.1.8 database and gain the new defaults', async () => {
    const name = `planaday-software-updates-upgrade-${Math.random().toString(36).slice(2)}`;
    const v1 = new Dexie(name);
    v1.version(1).stores({ kv: 'id', history: '++id, at' });
    await v1.open();
    const saved518 = { channel: 'verified', automaticChecks: true, checkOnOpen: false, checkIntervalHours: 72, notifications: false, automaticDownloads: true, wifiOnly: false, allowMetered: true, minBatteryPercent: 15, skippedVersion: '5.1.7', remindAfter: null };
    await v1.table('kv').put({ id: 'preferences', value: saved518 });
    await v1.table('kv').put({ id: 'state', value: { ...EMPTY_UPDATE_STATE, lastSequence: 15, keysetVersionFloor: 1, lastInstalled: { version: '5.1.8', versionCode: 5255, at: iso(FIXED_NOW) } } });
    await v1.table('history').add({ at: iso(FIXED_NOW), event: 'installed', outcome: 'ok', platform: 'android', channel: 'verified', installedVersion: '5.1.8', installedBuild: 5255, availableVersion: '5.1.8', releaseTag: 'v5.1.8-rc.1', sourceCommit: null, decision: 'up_to_date', errorKind: null, message: 'Verified after restart: running 5.1.8 (build 5255).' });
    v1.close();
    const store = createIndexedDbUpdateStore(name);
    expect(await store.loadPreferences()).toEqual({
      ...saved518, automaticInstall: false, notifyDownloadReady: true, preferPersonallyVerified: false, showPrereleases: false, showReportBeforeInstall: false,
    });
    const state = await store.loadState();
    expect(state).toMatchObject({ lastSequence: 15, keysetVersionFloor: 1, autoInstallAttempt: null });
    expect(state.lastInstalled?.version).toBe('5.1.8');
    expect(await store.listHistory()).toHaveLength(1);
    expect(await store.listPersonal!()).toEqual([]);
    await store.savePreferences({ ...(await store.loadPreferences()), preferPersonallyVerified: true, showReportBeforeInstall: true });
    expect(await createIndexedDbUpdateStore(name).loadPreferences()).toMatchObject({ preferPersonallyVerified: true, showReportBeforeInstall: true, checkIntervalHours: 72 });
  });

  it('survive going back to 5.1.8 and returning: the older version reads the newer database and the records come back', async () => {
    const name = `planaday-software-updates-rollback-${Math.random().toString(36).slice(2)}`;
    const store = createIndexedDbUpdateStore(name);
    await store.savePreferences({ ...DEFAULT_UPDATE_PREFERENCES, checkIntervalHours: 72, preferPersonallyVerified: true });
    await store.saveState({ ...EMPTY_UPDATE_STATE, lastSequence: 16, keysetVersionFloor: 1 });
    const record = createPersonalRecord({ version: '5.1.9', platform: 'windows', versionCode: null, artifactSha256: 'e'.repeat(64), sourceCommit: 'abcdef1', releaseTag: 'v5.1.9-rc.1', deviceLabel: 'Windows · x64' }, '', FIXED_NOW);
    await store.savePersonal!(record);
    // The same open that 5.1.8 performs: version 1 of the schema, without the personal table.
    const v518 = new Dexie(name);
    v518.version(1).stores({ kv: 'id', history: '++id, at' });
    await v518.open();
    expect((await v518.table('kv').get('preferences'))?.value).toMatchObject({ checkIntervalHours: 72 });
    expect((await v518.table('kv').get('state'))?.value).toMatchObject({ lastSequence: 16, keysetVersionFloor: 1 });
    await v518.table('kv').put({ id: 'state', value: { ...EMPTY_UPDATE_STATE, lastSequence: 17, keysetVersionFloor: 1 } });
    v518.close();
    const back = createIndexedDbUpdateStore(name);
    expect(await back.listPersonal!()).toEqual([record]);
    expect((await back.loadState()).lastSequence).toBe(17);
    expect(await back.loadPreferences()).toMatchObject({ checkIntervalHours: 72, preferPersonallyVerified: true });
  });

  it('keep normal AI Verified availability by default and refuse invalid values', () => {
    expect(DEFAULT_UPDATE_PREFERENCES).toMatchObject({ channel: 'verified', automaticChecks: true, notifications: true, automaticInstall: false, preferPersonallyVerified: false });
    expect(normalizePreferences({ automaticInstall: 'yes', showPrereleases: 1 })).toMatchObject({ automaticInstall: false, showPrereleases: false });
  });

  it('"prefer my own verification" stops automatic downloads but not manual ones', async () => {
    const env = { freeBytes: 8e9, network: 'wifi' as const, metered: false, batteryPercent: 90, charging: true };
    expect(automaticDownloadBlocker({ ...DEFAULT_UPDATE_PREFERENCES, automaticDownloads: true, preferPersonallyVerified: true }, env, 1000)).toContain('yourself');
    expect(automaticDownloadBlocker({ ...DEFAULT_UPDATE_PREFERENCES, automaticDownloads: true }, env, 1000)).toBeNull();
    const staged: StagedUpdate = { version: '5.0.23', versionCode: 5105, tag: 'v5.0.23-rc.1', sha256: 'c'.repeat(64), size: 6_100_000, verifiedAt: iso(FIXED_NOW) };
    const download = vi.fn(async () => staged);
    const store = createMemoryUpdateStore();
    await store.savePreferences({ ...DEFAULT_UPDATE_PREFERENCES, automaticDownloads: true, preferPersonallyVerified: true });
    const manager = managerFor(ANDROID, { store, adapter: adapterFor(ANDROID, { download }) });
    await manager.start();
    await manager.check({ manual: false });
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    expect(download).not.toHaveBeenCalled();
    expect(await manager.download()).toBe(true);
    expect(download).toHaveBeenCalledTimes(1);
    manager.stop();
  });

  it('notifies once when an automatic download is verified and ready', async () => {
    const staged: StagedUpdate = { version: '5.0.23', versionCode: 5105, tag: 'v5.0.23-rc.1', sha256: 'c'.repeat(64), size: 6_100_000, verifiedAt: iso(FIXED_NOW) };
    const store = createMemoryUpdateStore();
    await store.savePreferences({ ...DEFAULT_UPDATE_PREFERENCES, automaticDownloads: true });
    const notifier = { notify: vi.fn(async (_input: { summary: string[] }) => true) };
    const manager = managerFor(ANDROID, { store, notifier, adapter: adapterFor(ANDROID, { download: async () => staged }) });
    await manager.start();
    try {
      await manager.check({ manual: false });
      // check starts the automatic download in the background. Wait for its persisted notification
      // before counting calls, independently of how quickly the runner schedules the download.
      await vi.waitFor(async () => expect((await store.loadState()).readyNotifiedVersion).toBe('5.0.23'));
      const summaries = notifier.notify.mock.calls.map((c) => c[0].summary.join(' '));
      expect(summaries.filter((s) => s.includes('Downloaded and verified'))).toHaveLength(1);
    } finally {
      manager.stop();
    }
  });

  it('installs automatically on Windows at start-up only when chosen, and at most once per version [contract:updates.autoInstall.lifecycle]', async () => {
    const staged: StagedUpdate = { version: '5.0.23', versionCode: null, tag: 'v5.0.23-rc.1', sha256: 'd'.repeat(64), size: 96_000_000, verifiedAt: iso(FIXED_NOW) };
    const body = signed({ verification: report(), releaseNotes: NOTES });
    const ready: AutoInstallGuard = () => null;
    const run = async (installed: InstalledApp, prefs: Partial<typeof DEFAULT_UPDATE_PREFERENCES>, state: Partial<typeof EMPTY_UPDATE_STATE> = {},
      guard: AutoInstallGuard | undefined = ready, delayMs = 0) => {
      const store = createMemoryUpdateStore();
      await store.savePreferences({ ...DEFAULT_UPDATE_PREFERENCES, automaticChecks: false, ...prefs });
      await store.saveState({ ...EMPTY_UPDATE_STATE, lastDocument: body, ...state });
      const install = vi.fn(async () => ({ status: 'restarting' as const }));
      const manager = managerFor(installed, { body, store, autoInstallGuard: guard, autoInstallDelayMs: delayMs, adapter: adapterFor(installed, { stagedUpdate: async () => ({ ...staged, versionCode: installed.platform === 'android' ? 5105 : null, sha256: installed.platform === 'android' ? 'c'.repeat(64) : staged.sha256 }), install }) });
      await manager.start();
      await act(async () => { await new Promise((r) => setTimeout(r, 10 + delayMs)); });
      const notice = manager.getSnapshot().notice;
      manager.stop();
      return { install, store, manager, notice };
    };
    const on = await run(WINDOWS, { automaticDownloads: true, automaticInstall: true });
    expect(on.install).toHaveBeenCalledTimes(1);
    expect((await on.store.loadState()).autoInstallAttempt?.version).toBe('5.0.23');
    expect((await on.store.listHistory()).some((h) => h.event === 'auto-install')).toBe(true);
    // Negative controls: off by default, never twice for one version, never while the owner prefers their own testing, never on Android.
    expect((await run(WINDOWS, {})).install).not.toHaveBeenCalled();
    expect((await run(WINDOWS, { automaticDownloads: true, automaticInstall: true }, { autoInstallAttempt: { version: '5.0.23', at: iso(FIXED_NOW) } })).install).not.toHaveBeenCalled();
    expect((await run(WINDOWS, { automaticDownloads: true, automaticInstall: true, preferPersonallyVerified: true })).install).not.toHaveBeenCalled();
    expect((await run(ANDROID, { automaticDownloads: true, automaticInstall: true })).install).not.toHaveBeenCalled();
  });

  it('negative control: automatic installation waits for alarms, unsaved text and running work, and never starts without that check [contract:updates.autoInstall.safety]', async () => {
    const staged: StagedUpdate = { version: '5.0.23', versionCode: null, tag: 'v5.0.23-rc.1', sha256: 'd'.repeat(64), size: 96_000_000, verifiedAt: iso(FIXED_NOW) };
    const body = signed({ verification: report(), releaseNotes: NOTES });
    const prefs = { ...DEFAULT_UPDATE_PREFERENCES, automaticChecks: false, automaticDownloads: true, automaticInstall: true };
    const start = async (guard: AutoInstallGuard | undefined, delayMs = 0) => {
      const store = createMemoryUpdateStore();
      await store.savePreferences(prefs);
      await store.saveState({ ...EMPTY_UPDATE_STATE, lastDocument: body });
      const install = vi.fn(async () => ({ status: 'restarting' as const }));
      const manager = managerFor(WINDOWS, { body, store, autoInstallGuard: guard, autoInstallDelayMs: delayMs, adapter: adapterFor(WINDOWS, { stagedUpdate: async () => staged, install }) });
      await manager.start();
      return { install, store, manager };
    };
    // No guard registered: never.
    const none = await start(undefined);
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    expect(none.install).not.toHaveBeenCalled();
    none.manager.stop();
    // A reason at start-up: it waits, says why, and records no attempt, so the next start tries again.
    const ringing = await start(() => 'an alarm is ringing');
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    expect(ringing.install).not.toHaveBeenCalled();
    expect(ringing.manager.getSnapshot().notice).toContain('waits because an alarm is ringing');
    expect((await ringing.store.loadState()).autoInstallAttempt).toBeNull();
    ringing.manager.stop();
    // Something starts during the countdown: checked again before installing.
    let reason: string | null = null;
    const during = await start(() => reason, 40);
    expect(during.manager.getSnapshot().autoInstallAt).not.toBeNull();
    reason = 'a text field has unsaved changes';
    await act(async () => { await new Promise((r) => setTimeout(r, 80)); });
    expect(during.install).not.toHaveBeenCalled();
    expect(during.manager.getSnapshot().notice).toContain('unsaved changes');
    expect((await during.store.loadState()).autoInstallAttempt).toBeNull();
    during.manager.stop();
    // Cancelling during the countdown keeps the download and installs nothing.
    const cancelled = await start(() => null, 40);
    cancelled.manager.cancelAutoInstall();
    await act(async () => { await new Promise((r) => setTimeout(r, 80)); });
    expect(cancelled.install).not.toHaveBeenCalled();
    expect(cancelled.manager.getSnapshot().phase).toBe('downloaded');
    cancelled.manager.stop();
    expect(AUTO_INSTALL_DELAY_MS).toBe(30_000);
  });

  it('names what automatic installation waits for, using the same checks as a manual installation', async () => {
    const verified = await verifyChannelDocument(JSON.parse(signed()), verifyOptions);
    const manifest = verified.manifest;
    const base = {
      platform: 'windows' as const, now: FIXED_NOW, lastBackupAt: null, pendingSyncCount: 3, unsavedEdits: false, runningTimers: 0,
      stopwatchRunning: false, nextAlarmAtMs: null, alarmRinging: false, musicPlaying: false, manifest,
    };
    // An old or missing backup and unsynced changes are reminders, not reasons to wait.
    expect(automaticInstallBlocker(base)).toBeNull();
    expect(automaticInstallBlocker({ ...base, alarmRinging: true })).toBe('an alarm is ringing');
    expect(automaticInstallBlocker({ ...base, nextAlarmAtMs: FIXED_NOW + 10 * 60_000 })).toBe('an alarm is due within 15 minutes');
    expect(automaticInstallBlocker({ ...base, nextAlarmAtMs: FIXED_NOW + 20 * 60_000 })).toBeNull();
    expect(automaticInstallBlocker({ ...base, unsavedEdits: true })).toBe('a text field has unsaved changes');
    expect(automaticInstallBlocker({ ...base, runningTimers: 1 })).toBe('a timer or stopwatch is running');
    expect(automaticInstallBlocker({ ...base, stopwatchRunning: true })).toBe('a timer or stopwatch is running');
    expect(automaticInstallBlocker({ ...base, musicPlaying: true })).toBe('music is playing');
    expect(automaticInstallBlocker({ ...base, manifest: { ...manifest, migration: { schemaChanges: true, notes: [] } } })).toContain('upgrades stored data');
    // Ongoing work an update would interrupt: a synchronization pass, offline music downloads and a backup restore.
    expect(automaticInstallBlocker({ ...base, syncInProgress: true })).toBe('Planaday is synchronizing');
    expect(automaticInstallBlocker({ ...base, offlineDownloadsActive: 2 })).toBe('music is downloading for offline listening');
    expect(automaticInstallBlocker({ ...base, restoreInProgress: true })).toBe('a backup restore is being applied');
    expect(automaticInstallBlocker({ ...base, syncInProgress: false, offlineDownloadsActive: 0, restoreInProgress: false })).toBeNull();
    // The manual confirmation shows the same items: a restore blocks, downloads warn, a sync pass is information.
    const manual = preInstallWarnings({ ...base, syncInProgress: true, offlineDownloadsActive: 1, restoreInProgress: true });
    expect(manual.find((w) => w.id === 'restore')?.level).toBe('block');
    expect(manual.find((w) => w.id === 'downloads')).toMatchObject({ level: 'warning', message: expect.stringContaining('1 music download is still running') });
    expect(manual.find((w) => w.id === 'sync-active')?.level).toBe('info');
  });

  it('knows when a backup restore is running, and nothing is running by default', async () => {
    expect(backupRestoreInProgress()).toBe(false);
    expect(ongoingActivities()).toEqual({ syncInProgress: false, offlineDownloadsActive: 0, restoreInProgress: false });
    const end = beginBackupRestore();
    expect(backupRestoreInProgress()).toBe(true);
    expect(ongoingActivities().restoreInProgress).toBe(true);
    end();
    end();
    expect(backupRestoreInProgress()).toBe(false);
    // applyBackupRestore marks itself as running for its whole duration, and clears the mark when it fails.
    let seen: boolean | null = null;
    const selection = { get mode() { seen = backupRestoreInProgress(); return 'not-a-mode'; } };
    await expect(applyBackupRestore({} as never, selection as never)).rejects.toThrow('Unknown restore mode.');
    expect(seen).toBe(true);
    expect(backupRestoreInProgress()).toBe(false);
  });
});

describe('the release history data', () => {
  // 5.1.10 (Prompt 2.4.1A2) records the promotion of 5.1.9 at sequence 16, 5.1.11 (Prompt 2.4.1A3) that of 5.1.10
  // at sequence 17, and 5.1.12 (Prompt 2.4.1A4) that of 5.1.11 at sequence 18.
  it('names each Verified channel sequence once, in order, ending with 5.1.11 at 18', () => {
    expect(VERIFIED_CHANNEL_HISTORY.map((e) => e.sequence)).toEqual(Array.from({ length: 18 }, (_, i) => i + 1));
    expect(verifiedSequenceOf('5.1.11')).toBe(18);
    expect(verifiedSequenceOf('5.1.10')).toBe(17);
    expect(verifiedSequenceOf('5.1.9')).toBe(16);
    expect(verifiedSequenceOf('5.1.8')).toBe(15);
    expect(verifiedSequenceOf('5.1.7')).toBe(13);
    expect(verifiedSequenceOf('5.0.25')).toBeNull();
  });

  it('builds a problem report with only the version, build, platform and channel', () => {
    const url = problemReportUrl({ version: '5.1.9', versionCode: 5300, platform: 'android', arch: 'arm64-v8a', sdkInt: 37, sequence: 16 });
    expect(url.startsWith('https://github.com/Iceessence/Planaday/issues/new?')).toBe(true);
    expect(url).not.toContain('@');
    const body = decodeURIComponent(new URL(url).searchParams.get('body') ?? '');
    expect(body).toContain('Version: 5.1.9 (build 5300)');
    expect(body).toContain('Platform: Android · API 37 · arm64-v8a');
    expect(body).toContain('Update channel: AI Verified, sequence 16');
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// The page.

const props: SoftwareUpdatesPanelProps = {
  serverVersion: null, simpleMode: false, lastBackupAt: null, backupBusy: false, onCreateBackup: async () => undefined,
  runningTimers: 0, alarmRinging: false, alarmPayloads: [], pendingSyncCount: 0,
};
let host: HTMLDivElement | null = null;
let reactRoot: Root | null = null;
afterEach(() => {
  act(() => reactRoot?.unmount());
  host?.remove();
  host = null;
  reactRoot = null;
  (globalThis as unknown as { __updateManager?: SoftwareUpdateManager }).__updateManager?.stop();
});
async function render(manager: SoftwareUpdateManager, overrides: Partial<SoftwareUpdatesPanelProps> = {}) {
  host = document.createElement('div');
  document.body.appendChild(host);
  reactRoot = createRoot(host);
  await act(async () => { reactRoot!.render(<SoftwareUpdatesPanel {...props} {...overrides} />); });
  await act(async () => { await manager.check({ manual: true }); });
  await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
  return host;
}
const buttonTexts = (el: HTMLElement) => [...el.querySelectorAll('button')].map((b) => b.textContent?.trim());
const press = async (el: HTMLElement, label: string) => {
  const button = [...el.querySelectorAll('button')].find((b) => b.textContent?.trim() === label);
  if (!button) throw new Error(`No button ${label}: ${buttonTexts(el).join(', ')}`);
  await act(async () => { button.click(); });
  await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
};

describe('Settings → Software Updates (2.4.1A1-M1)', () => {
  it('shows AI Verified, the evidence summary, grouped notes and the report by how each part was tested [contract:updates.report.honest:presentation]', async () => {
    const el = await render(managerFor(ANDROID));
    expect(el.textContent).toContain('Channel: AI Verified');
    expect(el.textContent).toContain('AI Verified: 5.0.23 (build 5105), sequence 3');
    expect(el.textContent).toContain('Personally Verified on this Android device: none yet');
    expect(el.textContent).toContain('Evidence: 1,500 automated tests passed · 10 of 10 CI jobs · 0 features removed. Physical-device testing: pending.');
    expect(el.textContent).toContain('Added');
    expect(el.textContent).toContain('Known issues');
    await press(el, 'View Verification Report');
    const reportCard = el.querySelector('[aria-label="Verification report"]')!;
    for (const label of ['Automated', 'CI', 'Emulator', 'Packaged build', 'Physical device']) expect(reportCard.textContent).toContain(label);
    expect(reportCard.querySelector('[data-section="physical"]')?.textContent).toContain('Pending');
    expect(reportCard.querySelector('[data-section="physical"]')?.textContent).not.toContain('Passed');
    expect(reportCard.textContent).toContain('Nothing here means every feature was tested on a physical phone or PC.');
    expect(reportCard.textContent).toContain('1,500 passed, 0 failed, 6 skipped in 150 files');
  });

  it('offers the same controls in the simple and advanced layouts; details stay in advanced', async () => {
    const essential = ['Check for Updates', 'Download & Install', 'View Verification Report', 'Mark as Personally Verified', 'Report a Problem', 'Release History', 'Manage Update Preferences', 'View Update History'];
    for (const simpleMode of [true, false]) {
      const el = await render(managerFor(ANDROID), { simpleMode });
      expect(buttonTexts(el)).toEqual(expect.arrayContaining(essential));
      await press(el, 'View Verification Report');
      expect(!!el.querySelector('[aria-label="Verification report"] table')).toBe(!simpleMode);
      act(() => reactRoot?.unmount());
      host?.remove();
    }
  });

  it('renders the Mark control in its first render once the manager has started, without waiting for a read', async () => {
    const manager = managerFor(ANDROID);
    await manager.start();
    expect(manager.cachedVersionsRunHere()).toEqual(['5.0.22']);
    host = document.createElement('div');
    document.body.appendChild(host);
    reactRoot = createRoot(host);
    act(() => { reactRoot!.render(<SoftwareUpdatesPanel {...props} />); });
    expect(buttonTexts(host)).toContain('Mark as Personally Verified');
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(buttonTexts(host)).toContain('Mark as Personally Verified');
  });

  it('reports itself busy while a check runs, so assistive technology and the audit wait for the result', async () => {
    let release: (value: Response) => void = () => undefined;
    const pending = new Promise<Response>((resolve) => { release = resolve; });
    const manager = managerFor(ANDROID, { fetchImpl: (() => pending) as unknown as typeof fetch });
    host = document.createElement('div');
    document.body.appendChild(host);
    reactRoot = createRoot(host);
    await act(async () => { reactRoot!.render(<SoftwareUpdatesPanel {...props} />); });
    const panel = () => host!.querySelector('[aria-labelledby="software-updates-heading"]')!;
    let checking: Promise<void> = Promise.resolve();
    await act(async () => { checking = manager.check({ manual: true }); await new Promise((r) => setTimeout(r, 10)); });
    expect(panel().getAttribute('aria-busy')).toBe('true');
    await act(async () => { release(new Response(signed({ verification: report(), releaseNotes: NOTES }))); await checking; });
    expect(panel().getAttribute('aria-busy')).toBe('false');
  });

  it('negative control: a scripted click on the confirmation creates no record', async () => {
    const manager = managerFor(ANDROID);
    const el = await render(manager);
    await press(el, 'Mark as Personally Verified');
    expect(el.querySelector('[aria-label="Mark 5.0.22 as Personally Verified"]')?.textContent).toContain('Version 5.0.22 · build 5098');
    await press(el, 'I Tested This Release Myself');
    expect(el.textContent).toContain('Only you can mark a release as Personally Verified');
    expect(manager.getSnapshot().personal).toEqual([]);
  });

  it('records the owner\'s confirmation, shows it, and lets the owner revoke it', async () => {
    const manager = managerFor(ANDROID, { trusted: true });
    const el = await render(manager);
    await press(el, 'Mark as Personally Verified');
    const notes = el.querySelector('textarea')!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
      setter.call(notes, 'Checked alarms and sync.');
      notes.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await press(el, 'I Tested This Release Myself');
    expect(el.textContent).toContain('5.0.22 is Personally Verified on this Android device.');
    expect(el.textContent).toContain('Personally Verified on this Android device: 5.0.22 (build 5098)');
    expect(manager.getSnapshot().personal[0].notes).toBe('Checked alarms and sync.');
    await press(el, 'Revoke Personally Verified');
    await press(el, 'Revoke');
    expect(el.textContent).toContain('was revoked');
    expect(el.textContent).toContain('Personally Verified on this Android device: none yet');
  });

  it('lists AI Verified releases in the release history and the others only when asked', async () => {
    const manager = managerFor(ANDROID);
    const el = await render(manager);
    await press(el, 'Release History');
    await act(async () => { await new Promise((r) => setTimeout(r, 200)); });
    const history = () => el.querySelector('[aria-label="Release history"]')!;
    expect(history().querySelector('[data-version="5.1.8"]')?.textContent).toContain('AI Verified channel, sequence 15');
    expect(history().querySelector('[data-version="5.0.25"]')).toBeNull();
    await act(async () => { await manager.setPreferences({ showPrereleases: true }); });
    expect(history().querySelector('[data-version="5.0.25"]')?.textContent).toContain('published, not on the AI Verified channel');
    // A release newer than this build's recorded channel history is never called "not on the channel": promotions after
    // the build are unknown to it unless the signed channel names them.
    expect(history().querySelector('[data-version="5.1.9"]')?.textContent).toContain('AI Verified channel, sequence 16');
    expect(history().querySelector('[data-version="5.1.10"]')?.textContent).toContain('AI Verified channel, sequence 17');
    expect(history().querySelector('[data-version="5.1.11"]')?.textContent).toContain('AI Verified channel, sequence 18');
    expect(history().querySelector('[data-version="5.1.12"]')?.textContent).toContain('AI Verified channel status not recorded in this version');
    expect(history().querySelector('[data-version="5.1.12"]')?.textContent).not.toContain('not on the AI Verified channel');
    expect(history().textContent).toContain('Going back to an earlier version safely');
  });

  it('opens a problem report through the platform with nothing personal in it', async () => {
    const openReleasePage = vi.fn(async () => undefined);
    const el = await render(managerFor(ANDROID, { adapter: adapterFor(ANDROID, { openReleasePage }) }));
    await press(el, 'Report a Problem');
    const url = String((openReleasePage.mock.calls[0] as unknown[])[0]);
    expect(url).toContain('/issues/new?');
    expect(decodeURIComponent(url)).toContain('Version: 5.0.22 (build 5098)');
  });

  it('shows the report in the confirmation when the owner asks for it', async () => {
    const store = createMemoryUpdateStore();
    await store.savePreferences({ ...DEFAULT_UPDATE_PREFERENCES, showReportBeforeInstall: true });
    const el = await render(managerFor(ANDROID, { store }));
    await press(el, 'Download & Install');
    expect(el.querySelector('[aria-label="Before installing"]')?.textContent).toContain('Verification report');
    expect(el.querySelector('[aria-label="Before installing"]')?.textContent).toContain('Physical device');
  });
});
