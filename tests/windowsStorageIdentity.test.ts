import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';
import { afterEach, describe, expect, it } from 'vitest';
import { PLANADAY_RELEASE } from '../src/core/releaseInfo';

const require = createRequire(import.meta.url);
const storageIdentity = require('../desktop/storageIdentity.cjs') as {
  LOCAL_HOST: string;
  LOCAL_PORT: number;
  EXPECTED_LOCAL_ORIGIN: string;
  LOOPBACK_PROBE_PATH: string;
  parseNetstatListeningPid: (output: string, port?: number, currentPid?: number) => number | null;
  parseTasklistCsvProcessName: (output: string) => string | null;
  parseLsofOutput: (output: string, currentPid?: number) => { pid: number | null; processName: string | null };
  parseSsOutput: (output: string, port?: number, currentPid?: number) => { pid: number | null; processName: string | null };
  identifyConflictingProcess: (opts?: {
    port?: number;
    platform?: string;
    currentPid?: number;
    execFileImpl?: (
      file: string,
      args: string[],
      opts: unknown,
      cb: (err: Error | null, stdout: string) => void
    ) => void;
  }) => Promise<{ pid: number | null; processName: string | null }>;
  probeLoopbackPlanaday: (opts?: { host?: string; port?: number; timeoutMs?: number }) => Promise<boolean>;
  formatPortConflictDialog: (opts?: {
    origin?: string;
    port?: number;
    errorCode?: string;
    conflict?: { pid: number | null; processName: string | null; isPlanadayInstance: boolean };
  }) => {
    title: string;
    message: string;
    detail: string;
    buttons: string[];
    defaultId: number;
    cancelId: number;
  };
  bindStrictLocalServer: (opts: {
    createServer: () => http.Server;
    host?: string;
    port?: number;
    inspectConflict?: () => Promise<{ pid: number | null; processName: string | null; isPlanadayInstance: boolean }>;
    onConflict?: (info: {
      expectedOrigin: string;
      port: number;
      errorCode: string;
      conflict: { pid: number | null; processName: string | null; isPlanadayInstance: boolean };
      dialogSpec: { title: string; message: string; detail: string; buttons: string[] };
    }) => Promise<'retry' | 'quit'> | 'retry' | 'quit';
  }) => Promise<
    | { ok: true; server: http.Server; port: number; origin: string }
    | { ok: false; action: 'quit'; expectedOrigin: string; port: number; errorCode: string }
  >;
};

const openServers: http.Server[] = [];

function listenTempServer(handler: http.RequestListener): Promise<{ server: http.Server; port: number }> {
  return new Promise((resolve, reject) => {
    const server = http.createServer(handler);
    openServers.push(server);
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr !== 'object') {
        reject(new Error('Expected ephemeral TCP port'));
        return;
      }
      resolve({ server, port: addr.port });
    });
  });
}

function closeServer(server: http.Server): Promise<void> {
  return new Promise((resolve) => {
    server.close(() => resolve());
  });
}

afterEach(async () => {
  while (openServers.length > 0) {
    const srv = openServers.pop()!;
    await closeServer(srv).catch(() => undefined);
  }
});

describe('AUDIT-018: Windows storage identity, strict port binding, and packaging invariants', () => {
  it('enforces strict port 41932 binding without random-port fallback in desktop/main.cjs and keeps preload sandbox-safe', () => {
    const root = path.resolve(__dirname, '..');
    const mainCjs = fs.readFileSync(path.join(root, 'desktop/main.cjs'), 'utf8');
    const preloadCjs = fs.readFileSync(path.join(root, 'desktop/preload.cjs'), 'utf8');
    const desktopPkg = JSON.parse(fs.readFileSync(path.join(root, 'desktop/package.json'), 'utf8')) as {
      version: string;
      build: { appId: string; productName: string; files: string[] };
    };
    const rootPkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as { version: string };
    const capCfg = JSON.parse(fs.readFileSync(path.join(root, 'capacitor.config.json'), 'utf8')) as {
      appId: string;
      server?: { androidScheme?: string; hostname?: string; url?: string };
    };
    const swJs = fs.readFileSync(path.join(root, 'public/sw.js'), 'utf8');

    expect(storageIdentity.LOCAL_HOST).toBe('127.0.0.1');
    expect(storageIdentity.LOCAL_PORT).toBe(41932);
    expect(storageIdentity.EXPECTED_LOCAL_ORIGIN).toBe('http://127.0.0.1:41932');

    // No random-port fallback anywhere in desktop/main.cjs
    expect(mainCjs).not.toMatch(/\.listen\(\s*0\b/);
    expect(mainCjs).toContain('bindStrictLocalServer');
    expect(mainCjs).toContain('planaday:get-storage-identity');

    // Single-instance lock runs before app.whenReady(), and strict server runs before createTray/createWindow
    const whenReadyIdx = mainCjs.indexOf('app.whenReady()');
    const whenReadyBody = mainCjs.slice(whenReadyIdx);
    expect(mainCjs.indexOf('app.requestSingleInstanceLock()')).toBeGreaterThan(-1);
    expect(mainCjs.indexOf('app.requestSingleInstanceLock()')).toBeLessThan(whenReadyIdx);
    expect(whenReadyBody.indexOf('ensureLocalStaticServer({ interactive: true })')).toBeGreaterThan(-1);
    expect(whenReadyBody.indexOf('ensureLocalStaticServer({ interactive: true })')).toBeLessThan(
      whenReadyBody.indexOf('createTray(appIcon)')
    );

    // Preload remains sandbox-compatible (only require('electron')) and exposes getStorageIdentity
    expect(preloadCjs).toContain("require('electron')");
    expect(preloadCjs).not.toMatch(/require\(['"](?!electron['"])/);
    expect(preloadCjs).toContain('getStorageIdentity');
    expect(preloadCjs).toContain('planaday:get-storage-identity');

    // Packaging identity preservation for Windows & Android updates
    expect(desktopPkg.version).toBe(rootPkg.version);
    expect(PLANADAY_RELEASE.version).toBe(rootPkg.version);
    expect(desktopPkg.build.appId).toBe('com.dayplana.desktop');
    expect(desktopPkg.build.productName).toBe('Planaday');
    expect(desktopPkg.build.files).toEqual(
      expect.arrayContaining(['main.cjs', 'preload.cjs', 'storageIdentity.cjs', 'web/**/*'])
    );
    expect(capCfg.appId).toBe('com.dayplana.planner');
    expect(capCfg.server?.androidScheme).toBe('http');
    expect(capCfg.server?.hostname ?? 'localhost').toBe('localhost');
    expect(capCfg.server?.url).toBeUndefined();

    // Service worker skips local music & loopback probe and resolves manifest before cache cleanup
    expect(swJs).toContain('/offline-music/');
    expect(swJs).toContain('/__planaday_');
    expect(swJs).toMatch(/cleanupOldBuildCaches[\s\S]*resolveBuildManifest\(\)/);
  });

  it('binds strictly to the expected port when available', async () => {
    const probe = await listenTempServer((_req, res) => res.end('ok'));
    const freePort = probe.port;
    await closeServer(probe.server);

    const bound = await storageIdentity.bindStrictLocalServer({
      createServer: () =>
        http.createServer((_req, res) => {
          res.writeHead(200);
          res.end('planaday-ok');
        }),
      host: '127.0.0.1',
      port: freePort,
      onConflict: () => 'quit',
    });

    expect(bound.ok).toBe(true);
    if (bound.ok) {
      openServers.push(bound.server);
      expect(bound.port).toBe(freePort);
      expect(bound.origin).toBe(`http://127.0.0.1:${freePort}`);
    }
  });

  it('refuses random-port fallback when the expected port is occupied, shows clear recovery details, and quits cleanly', async () => {
    const blocker = await listenTempServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('unrelated service');
    });

    let capturedDialog: { title: string; message: string; detail: string; buttons: string[] } | null = null;
    const result = await storageIdentity.bindStrictLocalServer({
      createServer: () => http.createServer((_req, res) => res.end('never')),
      host: '127.0.0.1',
      port: blocker.port,
      inspectConflict: async () => ({
        pid: 4242,
        processName: 'other-app.exe',
        isPlanadayInstance: false,
      }),
      onConflict: ({ dialogSpec, errorCode }) => {
        expect(errorCode).toBe('EADDRINUSE');
        capturedDialog = dialogSpec;
        return 'quit';
      },
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.action).toBe('quit');
      expect(result.port).toBe(blocker.port);
    }
    expect(capturedDialog).not.toBeNull();
    expect(capturedDialog!.buttons).toEqual(['Retry', 'Quit']);
    expect(capturedDialog!.message).toContain(`http://127.0.0.1:${blocker.port}`);
    expect(capturedDialog!.detail).toContain('other-app.exe (PID 4242)');
    expect(capturedDialog!.detail).toMatch(/NOT been deleted/i);
    expect(capturedDialog!.detail).toMatch(/refused to start on a random alternate port/i);
  });

  it('retries cleanly on the exact same port once the conflicting process releases it', async () => {
    const blocker = await listenTempServer((_req, res) => {
      res.writeHead(200);
      res.end('busy');
    });
    let conflictCount = 0;

    const bound = await storageIdentity.bindStrictLocalServer({
      createServer: () => http.createServer((_req, res) => res.end('planaday-restored')),
      host: '127.0.0.1',
      port: blocker.port,
      inspectConflict: async () => ({
        pid: 9876,
        processName: 'blocker.exe',
        isPlanadayInstance: false,
      }),
      onConflict: async () => {
        conflictCount += 1;
        await closeServer(blocker.server);
        return 'retry' as const;
      },
    });

    expect(conflictCount).toBe(1);
    expect(bound.ok).toBe(true);
    if (bound.ok) {
      openServers.push(bound.server);
      expect(bound.port).toBe(blocker.port);
      expect(bound.origin).toBe(`http://127.0.0.1:${blocker.port}`);
    }
  });

  it('distinguishes a Planaday desktop loopback listener from an unrelated local HTTP service', async () => {
    const planadayMock = await listenTempServer((req, res) => {
      if (req.url === storageIdentity.LOOPBACK_PROBE_PATH) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ app: 'planaday-desktop', origin: storageIdentity.EXPECTED_LOCAL_ORIGIN }));
        return;
      }
      res.writeHead(404);
      res.end();
    });
    const unrelatedMock = await listenTempServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end('<html>not planaday</html>');
    });

    expect(await storageIdentity.probeLoopbackPlanaday({ host: '127.0.0.1', port: planadayMock.port })).toBe(true);
    expect(await storageIdentity.probeLoopbackPlanaday({ host: '127.0.0.1', port: unrelatedMock.port })).toBe(false);

    const planadayDialog = storageIdentity.formatPortConflictDialog({
      origin: storageIdentity.EXPECTED_LOCAL_ORIGIN,
      port: 41932,
      errorCode: 'EADDRINUSE',
      conflict: { pid: 1111, processName: 'Planaday.exe', isPlanadayInstance: true },
    });
    expect(planadayDialog.detail).toContain('Another Planaday desktop process (Planaday.exe (PID 1111))');
    expect(planadayDialog.detail).toContain('system tray');
  });

  it('parses Windows netstat/tasklist and POSIX lsof/ss outputs safely without requiring elevation', async () => {
    const sampleNetstat = [
      'Active Connections',
      '  Proto  Local Address          Foreign Address        State           PID',
      '  TCP    127.0.0.1:41932        0.0.0.0:0              LISTENING       7331',
      '  TCP    127.0.0.1:41932        127.0.0.1:52110        ESTABLISHED     7331',
    ].join('\r\n');
    expect(storageIdentity.parseNetstatListeningPid(sampleNetstat, 41932, 9999)).toBe(7331);
    expect(storageIdentity.parseNetstatListeningPid(sampleNetstat, 41932, 7331)).toBeNull();

    const sampleTasklist = '"node.exe","7331","Console","1","45,120 K"\r\n';
    expect(storageIdentity.parseTasklistCsvProcessName(sampleTasklist)).toBe('node.exe');
    expect(storageIdentity.parseTasklistCsvProcessName('INFO: No tasks are running')).toBeNull();

    expect(storageIdentity.parseLsofOutput('p8123\ncPython\n', 100)).toEqual({
      pid: 8123,
      processName: 'Python',
    });
    expect(
      storageIdentity.parseSsOutput('LISTEN 0 511 127.0.0.1:41932 0.0.0.0:* users:(("caddy",pid=5520,fd=7))', 41932, 100)
    ).toEqual({
      pid: 5520,
      processName: 'caddy',
    });

    // End-to-end Windows mock execFile
    const identified = await storageIdentity.identifyConflictingProcess({
      port: 41932,
      platform: 'win32',
      currentPid: 100,
      execFileImpl: (file, _args, _opts, cb) => {
        if (file === 'netstat') cb(null, sampleNetstat);
        else if (file === 'tasklist') cb(null, sampleTasklist);
        else cb(new Error('unexpected'), '');
      },
    });
    expect(identified).toEqual({ pid: 7331, processName: 'node.exe' });

    // Graceful degradation when OS command fails or is restricted
    const unavailable = await storageIdentity.identifyConflictingProcess({
      port: 41932,
      platform: 'win32',
      currentPid: 100,
      execFileImpl: (_file, _args, _opts, cb) => cb(new Error('EACCES'), ''),
    });
    expect(unavailable).toEqual({ pid: null, processName: null });
  });
});

// Prompt 1.3 independent audit (A13-D1, A13-D2). Electron names the Windows profile folder after package.json
// `name`; the packaged app has no `productName`, so the real folder is %APPDATA%\planaday-desktop. A rename at
// the v2.1.0 rebrand already left an orphaned `dayplana-desktop` profile behind. The folder is now pinned.
describe('Prompt 1.3 audit: Windows profile folder stays pinned', () => {
  const identity = require('../desktop/storageIdentity.cjs') as {
    DESKTOP_PROFILE_DIRNAME: string;
    resolveUserDataDir: (o: { appDataDir: string; currentUserDataDir: string; hasUserDataDirSwitch: boolean }) => {
      dir: string; pinned: boolean; source: string;
    };
    detectLegacyProfiles: (o: { appDataDir: string; activeUserDataDir: string; existsSync?: (p: string) => boolean }) =>
      Array<{ name: string; hasLocalDatabase: boolean }>;
  };
  const appData = path.join('C:', 'Users', 'Someone', 'AppData', 'Roaming');

  it('pins userData to the folder every released build used, whatever the package is called', () => {
    // The current folder Electron would pick after a hypothetical rename must not win.
    const renamed = identity.resolveUserDataDir({
      appDataDir: appData,
      currentUserDataDir: path.join(appData, 'Planaday'),
      hasUserDataDirSwitch: false,
    });
    expect(renamed).toEqual({ dir: path.join(appData, 'planaday-desktop'), pinned: true, source: 'pinned' });
    expect(identity.DESKTOP_PROFILE_DIRNAME).toBe('planaday-desktop');
  });

  it('keeps an explicit --user-data-dir override so isolated test profiles never touch the real one', () => {
    const isolated = path.join('D:', 'tmp', 'isolated-profile');
    expect(identity.resolveUserDataDir({ appDataDir: appData, currentUserDataDir: isolated, hasUserDataDirSwitch: true }))
      .toEqual({ dir: isolated, pinned: false, source: 'command-line override' });
  });

  it('reports a leftover pre-rename profile without treating the active profile as legacy', () => {
    const existing = new Set([
      path.join(appData, 'dayplana-desktop'),
      path.join(appData, 'dayplana-desktop', 'IndexedDB', 'http_127.0.0.1_41932.indexeddb.leveldb'),
    ]);
    const existsSync = (p: string) => existing.has(p);
    expect(identity.detectLegacyProfiles({ appDataDir: appData, activeUserDataDir: path.join(appData, 'planaday-desktop'), existsSync }))
      .toEqual([{ name: 'dayplana-desktop', hasLocalDatabase: true }]);
    // Nothing left behind: nothing reported.
    expect(identity.detectLegacyProfiles({ appDataDir: appData, activeUserDataDir: path.join(appData, 'planaday-desktop'), existsSync: () => false }))
      .toEqual([]);
    // An isolated run pointed at the legacy folder itself does not report it as legacy.
    expect(identity.detectLegacyProfiles({ appDataDir: appData, activeUserDataDir: path.join(appData, 'dayplana-desktop'), existsSync }))
      .toEqual([]);
  });

  it('pins the folder in main.cjs before the single-instance lock and keeps the package name unchanged', () => {
    const mainSource = fs.readFileSync(path.resolve(__dirname, '../desktop/main.cjs'), 'utf8');
    const pinAt = mainSource.indexOf("app.setPath('userData', userDataResolution.dir)");
    const lockAt = mainSource.indexOf('app.requestSingleInstanceLock()');
    expect(pinAt).toBeGreaterThan(0);
    expect(lockAt).toBeGreaterThan(pinAt);
    expect(mainSource).toContain("hasUserDataDirSwitch: app.commandLine.hasSwitch('user-data-dir')");
    // No other code path may move userData.
    expect(mainSource.match(/app\.setPath\('userData'/g)).toHaveLength(1);
    const desktopPkg = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../desktop/package.json'), 'utf8')) as { name: string };
    expect(desktopPkg.name).toBe('planaday-desktop');
  });
});
