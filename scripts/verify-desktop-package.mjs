// Confirms a packaged Windows build contains the files Planaday needs at run time (Prompt 1.10C), so a missing updater or
// verifier fails the build instead of failing closed on the owner's computer.
// Usage: node scripts/verify-desktop-package.mjs [releaseDir]   (default desktop/release)
import { createRequire } from 'node:module';
import { readdirSync, statSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import net from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REQUIRED = ['main.cjs', 'preload.cjs', 'storageIdentity.cjs', 'secureVault.cjs', 'updater.cjs', 'updateVerifier.cjs', 'web/index.html'];
const desktopDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'desktop');
const releaseDir = path.resolve(process.argv[2] || path.join(desktopDir, 'release'));
const requireFromDesktop = createRequire(path.join(desktopDir, 'package.json'));
const asar = requireFromDesktop('@electron/asar');

function findAsar(dir, depth = 0) {
  if (depth > 4) return null;
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (name === 'app.asar' && statSync(full).isFile()) return full;
    if (statSync(full).isDirectory()) {
      const found = findAsar(full, depth + 1);
      if (found) return found;
    }
  }
  return null;
}

const archive = findAsar(releaseDir);
if (!archive) {
  console.error(`No app.asar found under ${releaseDir}.`);
  process.exit(1);
}
const listed = new Set(asar.listPackage(archive).map((p) => p.replace(/\\/g, '/').replace(/^\//, '')));
const missing = REQUIRED.filter((file) => !listed.has(file));
if (missing.length) {
  console.error(`The packaged app is missing: ${missing.join(', ')}`);
  process.exit(1);
}
const verifier = asar.extractFile(archive, 'updateVerifier.cjs').toString('utf8');
if (/\\?["'`]channelUrls\\?["'`]\s*:/.test(verifier)) {
  console.error('The packaged update verifier embeds software-update TEST trust.');
  process.exit(1);
}
console.log(`Packaged app contains ${REQUIRED.length} required files with production update trust (${path.relative(process.cwd(), archive)}).`);

if (process.argv.includes('--smoke')) {
  const origin = 'http://127.0.0.1:41932';
  const portable = readdirSync(releaseDir, { withFileTypes: true })
    .find(entry => entry.isFile() && entry.name.toLowerCase().endsWith('.exe'))?.name;
  assert.ok(portable, 'Windows portable installer was built');
  const profile = await mkdtemp(path.join(os.tmpdir(), 'planaday-portable-smoke-'));
  const fixture = 'Disposable Windows portable verification';
  const version = JSON.parse(asar.extractFile(archive, 'package.json').toString('utf8')).version;

  async function launchAndCheck(executable, expectedVersion, writeFixture) {
    const listener = net.createServer();
    await new Promise(resolve => listener.listen(0, '127.0.0.1', resolve));
    const port = listener.address().port;
    await new Promise(resolve => listener.close(resolve));
    const child = spawn(executable, [`--user-data-dir=${profile}`, `--remote-debugging-port=${port}`], { windowsHide: true, stdio: 'ignore' });
    const exited = new Promise(resolve => child.once('exit', resolve));
    let socket;
    try {
      let page;
      for (let attempt = 0; !page && child.exitCode === null && attempt < 90; attempt++) {
        try {
          const targets = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(800) }).then(response => response.json());
          page = targets.find(target => target.type === 'page' && new URL(target.url).origin === origin);
        } catch { /* Electron is still extracting or binding its origin. */ }
        if (!page) await delay(500);
      }
      assert.ok(page, 'The portable package started at its storage origin');
      socket = new WebSocket(page.webSocketDebuggerUrl);
      await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
      const evidence = await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('Packaged renderer startup timed out')), 20_000);
        socket.onmessage = ({ data }) => {
          const response = JSON.parse(data);
          if (response.id !== 1) return;
          clearTimeout(timeout);
          if (response.error || response.result?.exceptionDetails) reject(new Error('Packaged renderer could not open the fixture'));
          else resolve(response.result.result.value);
        };
        socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: {
          awaitPromise: true, returnByValue: true,
          expression: `(async () => {
            const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
            const req = request => new Promise((resolve, reject) => {
              request.onsuccess = () => resolve(request.result);
              request.onerror = () => reject(request.error);
            });
            for (let pass = 0; pass < 70; pass++) {
              const name = (await indexedDB.databases()).find(item => item.name === 'dayplana-v2' && item.version)?.name;
              if (!name) { await wait(200); continue; }
              const db = await req(indexedDB.open(name));
              if (!db.objectStoreNames.contains('settings')) { db.close(); await wait(200); continue; }
              const tx = db.transaction('settings', ${JSON.stringify(writeFixture ? 'readwrite' : 'readonly')});
              const table = tx.objectStore('settings');
              const current = await req(table.get('app-settings'));
              if (!current) { db.close(); await wait(200); continue; }
              if (${writeFixture}) {
                const written = new Promise((resolve, reject) => {
                  tx.oncomplete = resolve;
                  tx.onabort = () => reject(tx.error);
                });
                await req(table.put({ ...current, plannerTitle: ${JSON.stringify(fixture)} }));
                await written;
              }
              db.close();
              const manifest = await fetch('/offline-manifest.json').then(response => response.json());
              return { origin: location.origin, version: manifest.version, marker: current.plannerTitle };
            }
            throw new Error('Planner settings were unavailable');
          })()`,
        } }));
      });
      assert.equal(evidence.origin, origin);
      assert.equal(evidence.version, expectedVersion);
      if (!writeFixture) assert.equal(evidence.marker, fixture);
      return evidence.version;
    } finally {
      if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ id: 2, method: 'Browser.close' }));
      await Promise.race([exited, delay(4000)]);
      socket?.close();
      if (child.exitCode === null) child.kill();
    }
  }

  const baseline = process.env.PLANADAY_WINDOWS_SMOKE_BASELINE;
  const baselineVersion = process.env.PLANADAY_WINDOWS_SMOKE_BASELINE_VERSION;
  assert.equal(Boolean(baseline), Boolean(baselineVersion), 'The baseline executable and version must both be set');
  await launchAndCheck(baseline || path.join(releaseDir, portable), baselineVersion || version, true);
  await launchAndCheck(path.join(releaseDir, portable), version, false);
  console.log(`Packaged Windows ${baselineVersion || version} → ${version} retained the fixture at ${origin}.`);
}
