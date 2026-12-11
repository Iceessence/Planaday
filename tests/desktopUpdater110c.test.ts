// @vitest-environment node
// Prompt 1.10C: Windows portable updater (desktop/updater.cjs) and its bundled verifier.
// The download tests use a loopback release server and disposable signing keys. The helper integration tests run the
// real PowerShell helper on Windows only, and only when PLANADAY_RUN_HELPER_INTEGRATION=1 (they start test programs).
import { createHash } from 'node:crypto';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as security from '../src/core/updateSecurity';
import { PRODUCTION_UPDATE_TRUST } from '../src/core/updateTrust';
import {
  FIXED_NOW, channelDocument, manifestPayload, testKey, type TestKey,
} from './fixtures/updateChannelFixture';

const require = createRequire(import.meta.url);
const { createDesktopUpdater, quoteWindowsArg, encodePowerShell, HELPER_PS1, LAUNCHER_PS1 } = require('../desktop/updater.cjs');

const TAG = 'v5.0.23-rc.1';
const EXE_NAME = 'Planaday-5.0.23-Windows-x64-Portable.exe';
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

let root: TestKey;
let release: TestKey;
let server: http.Server;
let port = 0;
let payload: Buffer;
const routes = new Map<string, (req: http.IncomingMessage, res: http.ServerResponse) => void>();
const seenRanges: string[] = [];

function sendPayload(body: Buffer) {
  return (req: http.IncomingMessage, res: http.ServerResponse) => {
    const range = /^bytes=(\d+)-$/.exec(String(req.headers.range || ''));
    if (range) {
      seenRanges.push(String(req.headers.range));
      const start = Number(range[1]);
      res.writeHead(206, { 'Content-Range': `bytes ${start}-${body.length - 1}/${body.length}`, 'Content-Length': body.length - start });
      res.end(body.subarray(start));
      return;
    }
    res.writeHead(200, { 'Content-Length': body.length });
    res.end(body);
  };
}

const prefix = () => `http://127.0.0.1:${port}/releases/download/`;
const assetUrl = (name = EXE_NAME) => `${prefix()}${TAG}/${name}`;

function trust(overrides: Record<string, unknown> = {}) {
  return {
    rootKeys: [{ keyid: root.keyid, publicKey: root.publicKey }],
    minKeysetVersion: 1,
    channelUrls: { verified: `http://127.0.0.1:${port}/channels/verified.json` },
    releaseDownloadPrefix: prefix(),
    downloadHosts: [],
    testTrust: true,
    ...overrides,
  };
}

function documentText(windows: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) {
  const manifest = manifestPayload({
    windows: { arch: 'x64', format: 'portable', url: assetUrl(), size: payload.length, sha256: sha(payload), authenticodeSigned: false, ...windows },
    ...extra,
  }, prefix());
  return JSON.stringify(channelDocument({ root, release, manifest }));
}

let tmp: string;
let programDir: string;
let target: string;
let userData: string;

// The fake launcher behaves like LAUNCHER_PS1: it exits 0 once the helper runs, unless told otherwise.
function updater(overrides: Record<string, unknown> = {}, launcherExitCode = 0) {
  const quits: number[] = [];
  const spawned: Array<{ file: string; args: string[]; options: { env: Record<string, string> } }> = [];
  const u = createDesktopUpdater({
    app: { getVersion: () => '5.0.22' },
    shell: { openExternal: async () => undefined },
    userDataDir: () => userData,
    loadVerifier: () => ({ ...security, UPDATE_TRUST: trust() }),
    quit: () => quits.push(1),
    env: { PORTABLE_EXECUTABLE_FILE: target, SystemRoot: process.env.SystemRoot || 'C:\\Windows', ELECTRON_RUN_AS_NODE: '1', NODE_OPTIONS: '--x', PATH: 'p', PSModulePath: 'C:\\Program Files\\PowerShell\\7\\Modules', PSMODULEPATH: 'C:\\ps7' },
    now: () => FIXED_NOW,
    platform: 'win32',
    arch: 'x64',
    pid: 4242,
    ppid: 4243,
    spawnImpl: (file: string, args: string[], options: { env: Record<string, string> }) => {
      spawned.push({ file, args, options });
      const listeners: Record<string, (value?: unknown) => void> = {};
      setTimeout(() => listeners.exit?.(launcherExitCode), 0);
      return {
        once: (event: string, cb: (value?: unknown) => void) => { listeners[event] = cb; },
        kill: () => undefined,
      };
    },
    ...overrides,
  });
  return { u, quits, spawned };
}

beforeAll(async () => {
  root = testKey();
  release = testKey();
  payload = Buffer.concat([Buffer.from('MZ'), Buffer.alloc(300_000, 7)]);
  server = http.createServer((req, res) => {
    const handler = routes.get(String(req.url));
    if (handler) handler(req, res);
    else { res.writeHead(404); res.end(); }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  port = (server.address() as { port: number }).port;
});

afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

beforeEach(() => {
  routes.clear();
  seenRanges.length = 0;
  routes.set(`/releases/download/${TAG}/${EXE_NAME}`, sendPayload(payload));
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'planaday-updater-'));
  programDir = path.join(tmp, 'program');
  fs.mkdirSync(programDir);
  target = path.join(programDir, 'Planaday.exe');
  fs.writeFileSync(target, Buffer.concat([Buffer.from('MZ'), Buffer.from('old program')]));
  userData = path.join(tmp, 'profile');
  fs.mkdirSync(userData);
});

afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 });
});

describe('Windows command-line quoting', () => {
  it('quotes arguments the way CommandLineToArgvW reads them', () => {
    expect(quoteWindowsArg('--user-data-dir=C:\\Data')).toBe('--user-data-dir=C:\\Data');
    expect(quoteWindowsArg('--user-data-dir=C:\\My Data')).toBe('"--user-data-dir=C:\\My Data"');
    expect(quoteWindowsArg('C:\\My Data\\')).toBe('"C:\\My Data\\\\"');
    expect(quoteWindowsArg('say "hi"')).toBe('"say \\"hi\\""');
    expect(quoteWindowsArg('')).toBe('""');
  });
});

describe('portable program location', () => {
  it('accepts a writable portable .exe', () => {
    const { u } = updater();
    expect(u.info()).toMatchObject({ version: '5.0.22', portable: true, canSelfUpdate: true, reason: null });
  });

  it('refuses copies that were not started from the portable program, or not on Windows x64', () => {
    expect(updater({ env: {} }).u.info()).toMatchObject({ canSelfUpdate: false, portable: false });
    expect(updater({ env: { PORTABLE_EXECUTABLE_FILE: 'Planaday.exe' } }).u.portableTarget()).toMatchObject({ ok: false, kind: 'unsupported' });
    expect(updater({ env: { PORTABLE_EXECUTABLE_FILE: path.join(programDir, 'Planaday.txt') } }).u.portableTarget()).toMatchObject({ ok: false });
    expect(updater({ platform: 'linux' }).u.portableTarget()).toMatchObject({ ok: false, kind: 'unsupported' });
    expect(updater({ arch: 'arm64' }).u.portableTarget()).toMatchObject({ ok: false, kind: 'wrong_architecture' });
  });

  it('refuses a program reached through a junction or symbolic link', () => {
    const link = path.join(tmp, 'linked');
    fs.symlinkSync(programDir, link, process.platform === 'win32' ? 'junction' : 'dir');
    const r = updater({ env: { PORTABLE_EXECUTABLE_FILE: path.join(link, 'Planaday.exe') } }).u.portableTarget();
    expect(r).toMatchObject({ ok: false, kind: 'unsupported' });
    expect(r.reason).toMatch(/link or junction/);
  });

  it('refuses an update folder that is a link', async () => {
    const elsewhere = path.join(tmp, 'elsewhere');
    fs.mkdirSync(elsewhere);
    fs.symlinkSync(elsewhere, path.join(userData, 'updates'), process.platform === 'win32' ? 'junction' : 'dir');
    const { u } = updater();
    const r = await u.download({ document: documentText(), channel: 'verified' });
    expect(r).toMatchObject({ ok: false });
    expect(fs.readdirSync(elsewhere)).toEqual([]);
  });
});

describe('verified download', () => {
  it('downloads, verifies and stages exactly the signed Windows program', async () => {
    const { u } = updater();
    const progress: Array<{ receivedBytes: number; totalBytes: number }> = [];
    const r = await u.download({ document: documentText(), channel: 'verified' }, (p: { receivedBytes: number; totalBytes: number }) => progress.push(p));
    expect(r).toMatchObject({ ok: true, staged: { version: '5.0.23', tag: TAG, sha256: sha(payload), size: payload.length } });
    expect(r.staged).not.toHaveProperty('schemaChanges');
    const stagedFile = path.join(userData, 'updates', 'staged', 'Planaday-update.exe');
    expect(sha(fs.readFileSync(stagedFile))).toBe(sha(payload));
    expect(progress.at(-1)).toEqual({ receivedBytes: payload.length, totalBytes: payload.length });
    expect(u.staged()).toMatchObject({ version: '5.0.23' });
    const state = JSON.parse(fs.readFileSync(path.join(userData, 'updates', 'state.json'), 'utf8'));
    expect(state).toMatchObject({ lastSequence: 3, keysetVersionFloor: 1 });
    // The program the user runs is untouched until "Update & Restart".
    expect(fs.readFileSync(target, 'utf8')).toContain('old program');
  });

  it('remembers the accepted sequence and refuses older release information afterwards', async () => {
    const { u } = updater();
    expect(await u.download({ document: documentText({}, { sequence: 5 }), channel: 'verified' })).toMatchObject({ ok: true });
    expect(await u.download({ document: documentText({}, { sequence: 4 }), channel: 'verified' })).toMatchObject({ ok: false, kind: 'rollback' });
  });

  it('deletes a download whose checksum does not match', async () => {
    const { u } = updater();
    const r = await u.download({ document: documentText({ sha256: 'f'.repeat(64) }), channel: 'verified' });
    expect(r).toMatchObject({ ok: false, kind: 'checksum' });
    expect(fs.existsSync(path.join(userData, 'updates', 'download.part'))).toBe(false);
    expect(u.staged()).toBeNull();
  });

  it('stops when the server sends more than the signed size', async () => {
    const { u } = updater();
    const r = await u.download({ document: documentText({ size: payload.length - 10 }), channel: 'verified' });
    expect(r).toMatchObject({ ok: false, kind: 'size_mismatch' });
    expect(u.staged()).toBeNull();
  });

  it('refuses redirects that leave the release host', async () => {
    routes.set(`/releases/download/${TAG}/${EXE_NAME}`, (_req, res) => {
      res.writeHead(302, { Location: 'http://downloads.example.invalid/Planaday.exe' });
      res.end();
    });
    const r = await updater().u.download({ document: documentText(), channel: 'verified' });
    expect(r).toMatchObject({ ok: false, kind: 'invalid_metadata' });
  });

  it('accepts loopback downloads only in builds that embed test trust', async () => {
    const { u } = updater({ loadVerifier: () => ({ ...security, UPDATE_TRUST: trust({ testTrust: false }) }) });
    expect(await u.download({ document: documentText(), channel: 'verified' })).toMatchObject({ ok: false, kind: 'invalid_metadata' });
  });

  it('refuses tampered, unsigned, wrong-channel and non-newer releases', async () => {
    const doc = JSON.parse(documentText());
    doc.manifest.payload = Buffer.from(Buffer.from(doc.manifest.payload, 'base64').toString('utf8').replace('5.0.23', '5.0.99')).toString('base64');
    expect(await updater().u.download({ document: JSON.stringify(doc), channel: 'verified' })).toMatchObject({ ok: false, kind: 'signature' });
    const unsigned = JSON.parse(documentText());
    unsigned.manifest.signatures = [];
    expect(await updater().u.download({ document: JSON.stringify(unsigned), channel: 'verified' })).toMatchObject({ ok: false });
    expect(await updater().u.download({ document: documentText(), channel: 'beta' })).toMatchObject({ ok: false, kind: 'unauthorized_channel' });
    const same = updater({ app: { getVersion: () => '5.0.23' } }).u;
    expect(await same.download({ document: documentText(), channel: 'verified' })).toMatchObject({ ok: false, kind: 'downgrade' });
    expect(await updater().u.download({ document: 'x'.repeat(300 * 1024), channel: 'verified' })).toMatchObject({ ok: false, kind: 'invalid_metadata' });
  });

  it('refuses a file that is not a Windows program', async () => {
    const text = Buffer.alloc(1000, 65);
    routes.set(`/releases/download/${TAG}/${EXE_NAME}`, sendPayload(text));
    const r = await updater().u.download({ document: documentText({ size: text.length, sha256: sha(text) }), channel: 'verified' });
    expect(r).toMatchObject({ ok: false, kind: 'unsupported_package' });
  });

  it('fails closed when the bundled verifier is missing', async () => {
    const r = await updater({ loadVerifier: () => { throw new Error('missing'); } }).u.download({ document: documentText(), channel: 'verified' });
    expect(r).toMatchObject({ ok: false, kind: 'unsupported' });
  });

  it('resumes an interrupted download with a range request and verifies the whole file', async () => {
    const updates = path.join(userData, 'updates');
    fs.mkdirSync(updates, { recursive: true });
    fs.writeFileSync(path.join(updates, 'download.part'), payload.subarray(0, 100_000));
    fs.writeFileSync(path.join(updates, 'download.json'), `${assetUrl()}|${sha(payload)}|${payload.length}`);
    const r = await updater().u.download({ document: documentText(), channel: 'verified' });
    expect(r).toMatchObject({ ok: true });
    expect(seenRanges).toEqual(['bytes=100000-']);
    expect(sha(fs.readFileSync(path.join(updates, 'staged', 'Planaday-update.exe')))).toBe(sha(payload));
  });

  it('can be cancelled, removes the partial file and allows one operation at a time', async () => {
    routes.set(`/releases/download/${TAG}/${EXE_NAME}`, (_req, res) => {
      res.writeHead(200, { 'Content-Length': payload.length });
      res.write(payload.subarray(0, 1000));
      // never finishes until the client goes away
    });
    const { u } = updater();
    const pending = u.download({ document: documentText(), channel: 'verified' });
    await new Promise((r) => setTimeout(r, 150));
    expect(await u.download({ document: documentText(), channel: 'verified' })).toMatchObject({ ok: false, kind: 'busy' });
    expect(await u.install()).toMatchObject({ ok: false, kind: 'busy' });
    u.cancel();
    expect(await pending).toMatchObject({ ok: false, kind: 'cancelled' });
    expect(fs.existsSync(path.join(userData, 'updates', 'download.part'))).toBe(false);
  });
});

describe('Update & Restart', () => {
  it('writes a fixed plan, starts the helper through the launcher without Electron variables, and quits', async () => {
    const { u, spawned, quits } = updater();
    expect(await u.download({ document: documentText(), channel: 'verified' })).toMatchObject({ ok: true });
    const r = await u.install({ relaunchArguments: ['--user-data-dir=C:\\Planaday Profiles\\Main'] });
    expect(r).toEqual({ ok: true });
    const updates = path.join(userData, 'updates');
    const plan = JSON.parse(fs.readFileSync(path.join(updates, 'plan.json'), 'utf8'));
    expect(plan).toMatchObject({
      format: 1, fromVersion: '5.0.22', toVersion: '5.0.23', targetExe: target, previousExe: `${target}.previous`,
      stagedExe: path.join(updates, 'staged', 'Planaday-update.exe'), expectedSha256: sha(payload), waitPids: [4242, 4243],
      relaunchArguments: '"--user-data-dir=C:\\Planaday Profiles\\Main"', allowRollback: true,
      okFile: path.join(updates, 'startup-ok.json'), resultFile: path.join(updates, 'result.json'), lockFile: path.join(updates, 'helper.lock'),
    });
    expect(spawned).toHaveLength(1);
    const call = spawned[0];
    expect(call.file).toMatch(/WindowsPowerShell\\v1\.0\\powershell\.exe$/);
    // The attached launcher (never a detached PowerShell, which runs nothing) receives the helper in its environment.
    expect(call.args.slice(0, 3)).toEqual(['-NoProfile', '-NonInteractive', '-EncodedCommand']);
    expect(call.args).toHaveLength(4);
    expect(Buffer.from(call.args[3], 'base64').toString('utf16le')).toBe(LAUNCHER_PS1);
    // No pipes: the helper inherits the launcher's handles and would hold a pipe open until it ends.
    expect(call.options).toMatchObject({ windowsHide: true, stdio: 'ignore' });
    expect(call.options).not.toHaveProperty('detached');
    expect(Buffer.from(call.options.env.PLANADAY_UPDATE_HELPER, 'base64').toString('utf16le')).toBe(HELPER_PS1);
    // One environment variable holds at most 32,767 characters.
    expect(call.options.env.PLANADAY_UPDATE_HELPER.length).toBeLessThan(30_000);
    expect(call.options.env.PLANADAY_UPDATE_PLAN).toBe(path.join(updates, 'plan.json'));
    expect(call.options.env).not.toHaveProperty('ELECTRON_RUN_AS_NODE');
    expect(call.options.env).not.toHaveProperty('PORTABLE_EXECUTABLE_FILE');
    expect(call.options.env).not.toHaveProperty('NODE_OPTIONS');
    // Windows PowerShell 5.1 must build its own module path; a PowerShell 7 one breaks module commands.
    expect(call.options.env).not.toHaveProperty('PSModulePath');
    expect(call.options.env).not.toHaveProperty('PSMODULEPATH');
    expect(call.options.env.PATH).toBe('p');
    // The helper's own command line (launcher arguments plus the encoded helper) stays below 32,767 characters.
    expect(`${call.file} -NoProfile -NonInteractive -WindowStyle Hidden -EncodedCommand ${call.options.env.PLANADAY_UPDATE_HELPER}`.length).toBeLessThan(30_000);
    await new Promise((r) => setTimeout(r, 400));
    expect(quits).toHaveLength(1);
    // A second install while the helper owns the lock is refused.
    expect(await u.install()).toMatchObject({ ok: false, kind: 'busy' });
  });

  it('stays open, changes nothing and frees the lock when the helper does not start', async () => {
    for (const code of [1, 2, 3]) {
      const { u, quits } = updater({}, code);
      expect(await u.download({ document: documentText(), channel: 'verified' })).toMatchObject({ ok: true });
      expect(await u.install()).toMatchObject({ ok: false, kind: 'install_failed' });
      await new Promise((r) => setTimeout(r, 400));
      expect(quits).toHaveLength(0);
      const updates = path.join(userData, 'updates');
      expect(fs.existsSync(path.join(updates, 'plan.json'))).toBe(false);
      expect(fs.existsSync(path.join(updates, 'helper.lock'))).toBe(false);
      expect(u.staged()).not.toBeNull();
      expect(sha(fs.readFileSync(target))).not.toBe(sha(payload));
    }
  });

  it('preserves the verified program and starts no helper until it receives affirmative restart safety', async () => {
    const { u, quits, spawned } = updater();
    const original = sha(fs.readFileSync(target));
    expect(await u.download({ document: documentText(), channel: 'verified' })).toMatchObject({ ok: true });
    for (const hold of [undefined, 'a paused timer was resumed']) {
      expect(await u.install({ beforeCommit: async () => hold })).toMatchObject({ ok: false, kind: 'activity_hold' });
      expect(spawned).toHaveLength(0);
      expect(quits).toHaveLength(0);
      expect(sha(fs.readFileSync(target))).toBe(original);
      expect(u.staged()).toMatchObject({ sha256: sha(payload) });
      expect(fs.existsSync(path.join(userData, 'updates', 'plan.json'))).toBe(false);
      expect(fs.existsSync(path.join(userData, 'updates', 'helper.lock'))).toBe(false);
    }
    expect(await u.install({ beforeCommit: async () => null })).toEqual({ ok: true });
    expect(spawned).toHaveLength(1);
  });

  it('disables automatic rollback for releases that upgrade local data', async () => {
    const { u } = updater();
    await u.download({ document: documentText({}, { migration: { schemaChanges: true, notes: ['Upgrades local data.'] } }), channel: 'verified' });
    expect(await u.install()).toEqual({ ok: true });
    expect(JSON.parse(fs.readFileSync(path.join(userData, 'updates', 'plan.json'), 'utf8')).allowRollback).toBe(false);
  });

  it('refuses to install a staged program that changed after verification', async () => {
    const { u, spawned } = updater();
    await u.download({ document: documentText(), channel: 'verified' });
    const stagedFile = path.join(userData, 'updates', 'staged', 'Planaday-update.exe');
    const changed = Buffer.from(fs.readFileSync(stagedFile));
    changed[10] ^= 1;
    fs.writeFileSync(stagedFile, changed);
    expect(await u.install()).toMatchObject({ ok: false, kind: 'checksum' });
    expect(spawned).toHaveLength(0);
    expect(u.staged()).toBeNull();
  });

  it('confirms start-up only for the version the plan installed, and reports the helper result once', () => {
    const { u } = updater();
    const updates = path.join(userData, 'updates');
    fs.mkdirSync(updates, { recursive: true });
    expect(u.confirmStartup()).toBe(false);
    fs.writeFileSync(path.join(updates, 'plan.json'), JSON.stringify({ toVersion: '5.0.23' }));
    expect(u.confirmStartup()).toBe(false);
    const { u: newer } = updater({ app: { getVersion: () => '5.0.23' } });
    expect(newer.confirmStartup()).toBe(true);
    expect(JSON.parse(fs.readFileSync(path.join(updates, 'startup-ok.json'), 'utf8')).version).toBe('5.0.23');
    fs.writeFileSync(path.join(updates, 'result.json'), JSON.stringify({ status: 'rolled_back', version: '5.0.23', message: 'x'.repeat(1000) }));
    const result = newer.takeLastResult();
    expect(result).toMatchObject({ status: 'rolled_back', version: '5.0.23' });
    expect(result.message).toHaveLength(400);
    expect(newer.takeLastResult()).toBeNull();
    fs.writeFileSync(path.join(updates, 'result.json'), JSON.stringify({ status: '<script>' }));
    expect(newer.takeLastResult()).toBeNull();
  });

  it('opens only Planaday release pages', async () => {
    const opened: string[] = [];
    const { u } = updater({ shell: { openExternal: async (url: string) => { opened.push(url); } } });
    expect(await u.openReleasePage('https://github.com/Iceessence/Planaday/releases/tag/v5.0.23-rc.1')).toBe(true);
    expect(await u.openReleasePage('https://evil.example/Iceessence/Planaday/')).toBe(false);
    expect(await u.openReleasePage('https://github.com/Iceessence/Planaday@evil.example/')).toBe(false);
    expect(await u.openReleasePage('file:///C:/Windows/System32/calc.exe')).toBe(false);
    expect(opened).toEqual(['https://github.com/Iceessence/Planaday/releases/tag/v5.0.23-rc.1']);
  });
});

describe('bundled Windows verifier', () => {
  const buildVerifier = (out: string, env: Record<string, string> = {}) => execFileSync(process.execPath, [path.resolve('scripts/build-desktop-updater.mjs'), out], {
    env: { ...process.env, VITE_PLANADAY_UPDATE_TEST_TRUST: '', PLANADAY_ALLOW_TEST_UPDATE_TRUST: '', ...env }, encoding: 'utf8',
  });

  it('production bundle carries only the production trust', () => {
    const out = path.join(tmp, 'prod-verifier.cjs');
    buildVerifier(out);
    const built = require(out);
    expect(built.UPDATE_TRUST.testTrust).toBe(false);
    expect(built.UPDATE_TRUST.rootKeys).toEqual(PRODUCTION_UPDATE_TRUST.rootKeys);
    expect(built.UPDATE_TRUST.releaseDownloadPrefix).toBe('https://github.com/Iceessence/Planaday/releases/download/');
  });

  it('refuses to embed test trust without explicit permission', () => {
    const r = spawnSync(process.execPath, [path.resolve('scripts/build-desktop-updater.mjs'), path.join(tmp, 'x.cjs')], {
      env: { ...process.env, VITE_PLANADAY_UPDATE_TEST_TRUST: JSON.stringify(trust()), PLANADAY_ALLOW_TEST_UPDATE_TRUST: '' }, encoding: 'utf8',
    });
    expect(r.status).toBe(1);
    expect(fs.existsSync(path.join(tmp, 'x.cjs'))).toBe(false);
  });

  it('verifies exactly like the application code', async () => {
    const out = path.join(tmp, 'test-verifier.cjs');
    buildVerifier(out, { VITE_PLANADAY_UPDATE_TEST_TRUST: JSON.stringify(trust()), PLANADAY_ALLOW_TEST_UPDATE_TRUST: '1' });
    const bundled = require(out);
    expect(bundled.UPDATE_TRUST.testTrust).toBe(true);
    const doc = JSON.parse(documentText());
    const opts = { channel: 'verified' as const, rootKeys: bundled.UPDATE_TRUST.rootKeys, now: FIXED_NOW, releaseDownloadPrefix: prefix() };
    const a = await bundled.verifyChannelDocument(doc, opts);
    const b = await security.verifyChannelDocument(doc, opts);
    expect(a.manifestSha256).toBe(b.manifestSha256);
    expect(a.manifest.windows).toEqual(b.manifest.windows);
    const tampered = JSON.parse(JSON.stringify(doc));
    tampered.keyset.signatures[0].sig = tampered.manifest.signatures[0].sig;
    await expect(bundled.verifyChannelDocument(tampered, opts)).rejects.toMatchObject({ code: 'signature_invalid' });
    // The bundle works end to end inside the updater.
    const { u } = updater({ loadVerifier: () => bundled });
    expect(await u.download({ document: JSON.stringify(doc), channel: 'verified' })).toMatchObject({ ok: true });
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Real helper on Windows PowerShell 5.1. Each test program is a copy of node.exe running a small script; the "new"
// version has extra bytes appended so its checksum differs.
const runHelper = process.platform === 'win32' && process.env.PLANADAY_RUN_HELPER_INTEGRATION === '1';

describe.runIf(runHelper)('Windows update helper (integration)', () => {
  const powershell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  let oldExe: Buffer;
  let newExe: Buffer;
  beforeAll(() => {
    oldExe = fs.readFileSync(process.execPath);
    newExe = Buffer.concat([oldExe, Buffer.from('PLANADAY-TEST-NEW-VERSION')]);
  });

  function setup(behaviour: 'confirm' | 'hang') {
    fs.writeFileSync(target, oldExe);
    const updates = path.join(userData, 'updates');
    fs.mkdirSync(path.join(updates, 'staged'), { recursive: true });
    const staged = path.join(updates, 'staged', 'Planaday-update.exe');
    fs.writeFileSync(staged, newExe);
    const script = path.join(tmp, 'launched.cjs');
    fs.writeFileSync(script, `
const fs = require('fs');
const isNew = fs.statSync(process.execPath).size === ${newExe.length};
fs.appendFileSync(${JSON.stringify(path.join(tmp, 'launches.txt'))}, (isNew ? 'new ' : 'old ') + process.pid + '\\n');
if (!isNew) process.exit(0);
if (${JSON.stringify(behaviour)} === 'confirm') {
  fs.writeFileSync(${JSON.stringify(path.join(updates, 'startup-ok.json'))}, JSON.stringify({ version: '5.0.23', pid: process.pid }));
  setTimeout(() => process.exit(0), 1500);
} else {
  setTimeout(() => process.exit(0), 60000);
}
`);
    const exited = spawnSync(process.execPath, ['-e', 'process.exit(0)']).pid;
    const plan = {
      format: 1, fromVersion: '5.0.22', toVersion: '5.0.23', targetExe: target, previousExe: `${target}.previous`, stagedExe: staged,
      expectedSha256: sha(newExe), waitPids: [exited], relaunchArguments: quoteWindowsArg(script), allowRollback: true,
      okFile: path.join(updates, 'startup-ok.json'), resultFile: path.join(updates, 'result.json'), lockFile: path.join(updates, 'helper.lock'),
      waitExitSeconds: 5, lockRetrySeconds: 3, confirmSeconds: 8,
    };
    fs.writeFileSync(plan.lockFile, String(Date.now()));
    return { updates, plan };
  }

  // Emulates a Planaday started from a PowerShell 7 terminal (as on GitHub's Windows runners): the inherited module path
  // offers a Microsoft.PowerShell.Utility that Windows PowerShell 5.1 cannot load. The helper must not depend on it.
  function powershell7ChildEnv() {
    const dir = path.join(tmp, 'ps7-modules');
    const mod = path.join(dir, 'Microsoft.PowerShell.Utility');
    fs.mkdirSync(mod, { recursive: true });
    fs.writeFileSync(path.join(mod, 'Microsoft.PowerShell.Utility.psd1'),
      "@{ ModuleVersion = '7.0.0.0'; GUID = '1da87e53-152b-403e-98dc-74d7b4d63d59'; PowerShellVersion = '3.0'; CompatiblePSEditions = @('Core'); FunctionsToExport = @(); " +
      "CmdletsToExport = @('ConvertFrom-Json', 'ConvertTo-Json', 'Get-Date', 'Get-FileHash'); NestedModules = @('Microsoft.PowerShell.Commands.Utility.dll') }\n");
    // Drop every casing of the variable first: Vitest workers hold it as PSMODULEPATH, and Windows keeps only one.
    const inherited = Object.entries(process.env).find(([k]) => /^psmodulepath$/i.test(k))?.[1];
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^psmodulepath$/i.test(k)));
    return { ...env, PSModulePath: [dir, inherited].filter(Boolean).join(';') };
  }

  function runPlan(updates: string, plan: Record<string, unknown>) {
    const planPath = path.join(updates, 'plan.json');
    fs.writeFileSync(planPath, JSON.stringify(plan));
    return new Promise<{ code: number | null; result: Record<string, string> | null; stderr: string }>((resolve) => {
      const child = spawn(powershell, ['-NoProfile', '-NonInteractive', '-EncodedCommand', encodePowerShell(HELPER_PS1)], {
        env: { ...powershell7ChildEnv(), PLANADAY_UPDATE_PLAN: planPath }, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'],
      });
      let stderr = '';
      child.stderr?.on('data', (c) => { stderr += c; });
      child.on('close', (code) => {
        const file = path.join(updates, 'result.json');
        const result = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')) : null;
        if (!result && code !== 3 && code !== 4) console.error(`helper exited ${code} without a result: ${stderr.replace(/<[^>]+>/g, ' ').slice(0, 1500)}`);
        resolve({ code, result, stderr });
      });
    });
  }

  function launches() {
    const file = path.join(tmp, 'launches.txt');
    return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split('\n') : [];
  }

  afterEach(() => {
    for (const line of launches()) {
      const pid = Number(line.split(' ')[1]);
      try { process.kill(pid); } catch { /* already gone */ }
    }
  });

  it('replaces the program, keeps the previous one and relaunches the new version', async () => {
    const { updates, plan } = setup('confirm');
    const { result } = await runPlan(updates, plan);
    expect(result).toMatchObject({ status: 'success', version: '5.0.23', from: '5.0.22' });
    expect(sha(fs.readFileSync(target))).toBe(sha(newExe));
    expect(sha(fs.readFileSync(`${target}.previous`))).toBe(sha(oldExe));
    expect(launches()[0]).toMatch(/^new /);
    for (const leftover of ['plan.json', 'helper.lock', path.join('staged', 'Planaday-update.exe')]) {
      expect(fs.existsSync(path.join(updates, leftover))).toBe(false);
    }
    expect(fs.existsSync(`${target}.update-lock`)).toBe(false);
    expect(fs.existsSync(`${target}.partial`)).toBe(false);
  }, 60_000);

  // The launch path itself: install() in a separate Node process that quits as soon as install() asks it to, exactly
  // as Planaday does. A detached PowerShell would run nothing here, and an attached one would die with that process.
  it('starts the helper through install() and survives the exit of the process that started it', async () => {
    const { updates, plan } = setup('confirm');
    fs.rmSync(String(plan.lockFile), { force: true });
    fs.writeFileSync(path.join(updates, 'staged.json'), JSON.stringify({
      version: '5.0.23', versionCode: null, tag: 'v5.0.23-rc.1', sha256: sha(newExe), size: newExe.length,
      verifiedAt: new Date(FIXED_NOW).toISOString(), schemaChanges: false, authenticodeSigned: false,
    }));
    const parentScript = path.join(tmp, 'parent.cjs');
    fs.writeFileSync(parentScript, `
const { createDesktopUpdater } = require(${JSON.stringify(path.resolve('desktop/updater.cjs'))});
const u = createDesktopUpdater({
  app: { getVersion: () => '5.0.22' },
  shell: { openExternal: async () => undefined },
  userDataDir: () => ${JSON.stringify(userData)},
  loadVerifier: () => { throw new Error('not needed'); },
  quit: () => process.exit(0),
  env: { ...process.env, PORTABLE_EXECUTABLE_FILE: ${JSON.stringify(target)} },
  pid: process.pid,
  ppid: 0,
  timings: { waitExitSeconds: 20, lockRetrySeconds: 3, confirmSeconds: 15 },
});
u.install({ relaunchArguments: [${JSON.stringify(path.join(tmp, 'launched.cjs'))}] }).then((r) => {
  process.stdout.write(JSON.stringify(r));
  if (!r.ok) process.exit(1);
});
`);
    const startedAt = Date.now();
    const parent = spawnSync(process.execPath, [parentScript], { env: powershell7ChildEnv(), encoding: 'utf8', timeout: 45_000 });
    expect(parent.status, parent.stderr).toBe(0);
    expect(JSON.parse(parent.stdout)).toEqual({ ok: true });
    // Planaday must be able to quit promptly; the helper waits for it (up to 20 s here), so a launcher that held the
    // parent until the helper ended would show up as a parent that needed that long.
    expect(Date.now() - startedAt).toBeLessThan(12_000);
    const resultFile = path.join(updates, 'result.json');
    const planFile = path.join(updates, 'plan.json');
    const until = Date.now() + 45_000;
    // PowerShell creates result.json before finishing its write. The helper deletes the plan
    // last in its cleanup, after closing the result file.
    while ((!fs.existsSync(resultFile) || fs.existsSync(planFile)) && Date.now() < until) await new Promise((r) => setTimeout(r, 250));
    const result = fs.existsSync(resultFile) ? JSON.parse(fs.readFileSync(resultFile, 'utf8').replace(/^﻿/, '')) : null;
    expect(result).toMatchObject({ status: 'success', version: '5.0.23', from: '5.0.22' });
    expect(sha(fs.readFileSync(target))).toBe(sha(newExe));
    expect(sha(fs.readFileSync(`${target}.previous`))).toBe(sha(oldExe));
    expect(launches()[0]).toMatch(/^new /);
    for (const leftover of ['plan.json', 'helper.lock']) expect(fs.existsSync(path.join(updates, leftover))).toBe(false);
  }, 90_000);

  it('restores the previous program when the new version does not confirm start-up', async () => {
    const { updates, plan } = setup('hang');
    const { result } = await runPlan(updates, plan);
    expect(result).toMatchObject({ status: 'rolled_back', version: '5.0.23' });
    expect(sha(fs.readFileSync(target))).toBe(sha(oldExe));
    expect(sha(fs.readFileSync(`${target}.failed`))).toBe(sha(newExe));
    await new Promise((r) => setTimeout(r, 1500));
    expect(launches().map((l) => l.split(' ')[0])).toEqual(['new', 'old']);
  }, 60_000);

  it('keeps the new program and reports failure when the release upgrades local data', async () => {
    const { updates, plan } = setup('hang');
    const { result } = await runPlan(updates, { ...plan, allowRollback: false });
    expect(result).toMatchObject({ status: 'failed' });
    expect(result?.message).toMatch(/upgrades local data/);
    expect(sha(fs.readFileSync(target))).toBe(sha(newExe));
    expect(sha(fs.readFileSync(`${target}.previous`))).toBe(sha(oldExe));
  }, 60_000);

  it('changes nothing when another update of the same program holds the lock, and reopens Planaday', async () => {
    const { updates, plan } = setup('confirm');
    const held = fs.openSync(`${target}.update-lock`, 'w');
    try {
      const { result } = await runPlan(updates, plan);
      expect(result).toMatchObject({ status: 'failed' });
      expect(result?.message).toMatch(/Another Planaday update/);
    } finally {
      fs.closeSync(held);
    }
    expect(sha(fs.readFileSync(target))).toBe(sha(oldExe));
    await new Promise((r) => setTimeout(r, 1500));
    expect(launches().map((l) => l.split(' ')[0])).toEqual(['old']);
  }, 60_000);

  it('refuses plans that point outside the update folder or through a junction', async () => {
    const { updates, plan } = setup('confirm');
    const outside = await runPlan(updates, { ...plan, stagedExe: path.join(updates, '..', 'evil.exe') });
    expect(outside.code).toBe(3);
    expect(sha(fs.readFileSync(target))).toBe(sha(oldExe));
    const mismatched = await runPlan(updates, { ...plan, previousExe: path.join(tmp, 'elsewhere.exe') });
    expect(mismatched.code).toBe(4);
    const dotted = `${programDir}\\..\\${path.basename(programDir)}\\Planaday.exe`;
    const viaDots = await runPlan(updates, { ...plan, targetExe: dotted, previousExe: `${dotted}.previous` });
    expect(viaDots.code).toBe(4);
    const notExe = await runPlan(updates, { ...plan, targetExe: `${target}.cmd`, previousExe: `${target}.cmd.previous` });
    expect(notExe.code).toBe(4);
    const relative = await runPlan(updates, { ...plan, targetExe: 'Planaday.exe', previousExe: 'Planaday.exe.previous' });
    expect(relative.code).toBe(4);
    const link = path.join(tmp, 'linked');
    fs.symlinkSync(programDir, link, 'junction');
    const viaJunction = await runPlan(updates, { ...plan, targetExe: path.join(link, 'Planaday.exe'), previousExe: path.join(link, 'Planaday.exe.previous') });
    expect(viaJunction.result).toMatchObject({ status: 'failed' });
    expect(viaJunction.result?.message).toMatch(/link or junction/);
    expect(sha(fs.readFileSync(target))).toBe(sha(oldExe));
    expect(launches()).toEqual([]);
  }, 60_000);
});
