// Production bundle startup gate (Prompt 1.7 independent review, finding F3).
//
// Unit tests run the source modules, so they cannot see failures that exist only in the minified production bundle,
// such as a circular import between chunks that leaves a binding uninitialised (the 5.0.14 defect). This script serves
// the built `dist` folder exactly as a static host would, opens it in headless Chrome or Edge, and fails unless:
//   1. the application renders (non-empty #root with visible text),
//   2. no uncaught exception, unhandled rejection or console error occurs during start-up,
//   3. every JavaScript chunk in dist/assets evaluates without error when loaded after start-up (lazy views,
//      music, artwork, statistics and other on-demand code), and
//   4. no chunk embeds disposable software-update test trust (Prompt 1.10C), unless PLANADAY_ALLOW_TEST_UPDATE_TRUST=1
//      marks a disposable test build.
// Usage: node scripts/verify-production-bundle.mjs [distDir]   (CHROME_PATH selects the browser binary)
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { access, mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import os from 'node:os';
import path from 'node:path';

const dist = path.resolve(process.argv[2] || 'dist');
const BOOT_TIMEOUT_MS = 30_000;
const BROWSER_START_TIMEOUT_MS = 45_000;

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.wasm': 'application/wasm',
  '.txt': 'text/plain; charset=utf-8',
};

const BROWSERS = [
  process.env.CHROME_PATH,
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/opt/google/chrome/chrome',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter(Boolean);

async function findBrowser() {
  for (const candidate of BROWSERS) {
    try {
      await access(candidate);
      return candidate;
    } catch {
      // try the next one
    }
  }
  throw new Error('No Chrome or Edge binary found. Set CHROME_PATH.');
}

function serveDist() {
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', 'http://localhost');
      let rel = decodeURIComponent(url.pathname);
      if (rel.endsWith('/')) rel += 'index.html';
      const file = path.resolve(dist, `.${rel}`);
      if (!file.startsWith(dist)) {
        res.writeHead(403).end();
        return;
      }
      let target = file;
      const info = await stat(target).catch(() => null);
      // Single-page application fallback, as on the production host. Missing assets stay 404.
      if (!info?.isFile()) {
        if (rel.startsWith('/assets/') || path.extname(rel)) {
          res.writeHead(404).end();
          return;
        }
        target = path.join(dist, 'index.html');
      }
      const body = await readFile(target);
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(target).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      res.end(body);
    } catch (err) {
      res.writeHead(500).end(String(err));
    }
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

class Cdp {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
  }
  async connect() {
    this.ws = new WebSocket(this.wsUrl);
    await new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener('error', reject, { once: true });
    });
    this.ws.addEventListener('message', (evt) => {
      const msg = JSON.parse(String(evt.data));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(`${msg.error.code}: ${msg.error.message}`));
        else resolve(msg.result);
      } else if (msg.method) {
        for (const fn of this.listeners.get(msg.method) || []) fn(msg.params);
      }
    });
  }
  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  on(method, fn) {
    this.listeners.set(method, [...(this.listeners.get(method) || []), fn]);
  }
  async eval(expression) {
    const res = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (res.exceptionDetails) throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text || 'evaluation failed');
    return res.result?.value;
  }
}

async function launch(browserPath) {
  const profileDir = await mkdtemp(path.join(os.tmpdir(), 'planaday-bundle-gate-'));
  const args = [
    '--headless=new',
    `--user-data-dir=${profileDir}`,
    '--remote-debugging-port=0',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-networking',
    '--disable-sync',
    '--disable-extensions',
    '--no-proxy-server',
    '--disable-gpu',
    '--window-size=1280,860',
  ];
  if (process.platform === 'linux') args.push('--no-sandbox', '--disable-dev-shm-usage');
  args.push('about:blank');
  const proc = spawn(browserPath, args, { stdio: ['ignore', 'ignore', 'pipe'] });
  let stderr = '';
  let spawnError;
  proc.once('error', (error) => { spawnError = error; });
  proc.stderr.on('data', (chunk) => {
    stderr = (stderr + chunk.toString('utf8')).slice(-8_192);
  });

  const portFile = path.join(profileDir, 'DevToolsActivePort');
  const deadline = Date.now() + BROWSER_START_TIMEOUT_MS;
  try {
    while (Date.now() < deadline) {
      if (spawnError) throw spawnError;
      if (proc.exitCode !== null || proc.signalCode !== null) {
        throw new Error(`Browser exited during startup (${proc.exitCode ?? proc.signalCode}).`);
      }
      const portFileContents = await readFile(portFile, 'utf8').catch(() => '');
      const port = Number(portFileContents.split('\n', 1)[0]);
      if (Number.isInteger(port) && port > 0 && port <= 65_535) {
        const httpOrigin = `http://127.0.0.1:${port}`;
        const version = await fetch(`${httpOrigin}/json/version`, { signal: AbortSignal.timeout(1_000) })
          .then((res) => res.ok ? res.json() : null)
          .catch(() => null);
        if (version?.webSocketDebuggerUrl) return { proc, httpOrigin, profileDir };
      }
      await delay(250);
    }
    throw new Error(`DevTools was not ready after ${BROWSER_START_TIMEOUT_MS / 1_000} seconds.`);
  } catch (error) {
    proc.kill();
    await rm(profileDir, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined);
    throw new Error(`${browserPath}: ${error.message}\n${stderr}`);
  }
}

async function startBrowser(browserPath) {
  try {
    return await launch(browserPath);
  } catch (error) {
    console.warn(`Browser startup failed. Retrying with a fresh profile.\n${error.message}`);
  }
  return launch(browserPath);
}

const failures = [];
const fail = (msg) => {
  failures.push(msg);
  console.log(`FAIL ${msg}`);
};
const pass = (msg) => console.log(`PASS ${msg}`);

await access(path.join(dist, 'index.html')).catch(() => {
  throw new Error(`No production build at ${dist}. Run the Vite build first.`);
});
const chunks = (await readdir(path.join(dist, 'assets'))).filter((name) => /\.m?js$/.test(name)).sort();

// Test trust arrives as a JSON string (VITE_PLANADAY_UPDATE_TEST_TRUST), so its keys appear quoted in the bundle.
// Production code only ever uses channelUrls as an unquoted property name.
const TEST_TRUST_MARKER = /\\?["'`]channelUrls\\?["'`]\s*:/;
const trustChunks = [];
for (const name of chunks) {
  if (TEST_TRUST_MARKER.test(await readFile(path.join(dist, 'assets', name), 'utf8'))) trustChunks.push(name);
}
if (trustChunks.length && process.env.PLANADAY_ALLOW_TEST_UPDATE_TRUST !== '1') {
  fail(`update trust: ${trustChunks.join(', ')} embeds software-update TEST trust; a release bundle must use production keys only`);
} else if (trustChunks.length) {
  console.log(`WARN update trust: disposable TEST trust embedded in ${trustChunks.join(', ')} (allowed by PLANADAY_ALLOW_TEST_UPDATE_TRUST=1)`);
} else {
  pass('update trust: production keys only (no embedded test trust)');
}
// Prompt 2.4.1A5: development-only design data (module design contracts and design rules) must never ship.
const DEVELOPMENT_ONLY = [
  'planaday-module-design-contracts-v1', 'control.no-handler', 'visual.baseline-integrity',
  'Planaday-Workflow-Quality', 'tasks.create-and-recover', 'task-save-wrong-value',
];
const developmentChunks = [];
for (const name of chunks) {
  const text = await readFile(path.join(dist, 'assets', name), 'utf8');
  const found = DEVELOPMENT_ONLY.filter((marker) => text.includes(marker));
  if (found.length) developmentChunks.push(`${name} (${found.join(', ')})`);
}
if (developmentChunks.length) fail(`development-only design or quality data in the production bundle: ${developmentChunks.join(', ')}`);
else pass('development-only design contracts, rules and workflow cases are absent from the production bundle');
const browserPath = await findBrowser();
const server = await serveDist();
const appOrigin = `http://127.0.0.1:${server.address().port}`;
let browser;

try {
  browser = await startBrowser(browserPath);
  const { httpOrigin } = browser;
  const target = await (await fetch(`${httpOrigin}/json/new?about:blank`, { method: 'PUT' })).json();
  const cdp = new Cdp(target.webSocketDebuggerUrl);
  await cdp.connect();
  const exceptions = [];
  const consoleErrors = [];
  const failedRequests = [];
  cdp.on('Runtime.exceptionThrown', (e) => exceptions.push(e.exceptionDetails?.exception?.description || e.exceptionDetails?.text || 'exception'));
  cdp.on('Runtime.consoleAPICalled', (e) => {
    if (e.type === 'error' || e.type === 'assert') consoleErrors.push(e.args.map((a) => a.value ?? a.description ?? '').join(' '));
  });
  cdp.on('Log.entryAdded', (e) => {
    if (e.entry?.level === 'error') consoleErrors.push(`${e.entry.source}: ${e.entry.text}${e.entry.url ? ` (${e.entry.url})` : ''}`);
  });
  cdp.on('Network.loadingFailed', (e) => {
    if (!e.canceled) failedRequests.push(`${e.type}: ${e.errorText}`);
  });
  await cdp.send('Runtime.enable');
  await cdp.send('Log.enable');
  await cdp.send('Network.enable');
  await cdp.send('Page.enable');

  const started = Date.now();
  await cdp.send('Page.navigate', { url: `${appOrigin}/` });
  const rendered = await cdp.eval(`(async () => {
    const deadline = Date.now() + ${BOOT_TIMEOUT_MS};
    while (Date.now() < deadline) {
      const root = document.getElementById('root');
      const text = (root?.innerText || '').trim();
      if (root && root.children.length > 0 && text.length >= 20) return { ok: true, textLength: text.length, title: document.title };
      await new Promise((r) => setTimeout(r, 100));
    }
    const root = document.getElementById('root');
    return { ok: false, html: (root?.innerHTML || '').slice(0, 300) };
  })()`);
  // Let deferred start-up work (service worker, settings, idle tasks) run before judging.
  await new Promise((r) => setTimeout(r, 2_500));
  const bootMs = Date.now() - started;
  if (rendered?.ok) pass(`application rendered (${rendered.textLength} characters of UI text, "${rendered.title}") in ${bootMs} ms`);
  else fail(`application did not render within ${BOOT_TIMEOUT_MS / 1000} s: ${rendered?.html ?? ''}`);
  if (exceptions.length) fail(`uncaught exceptions during start-up:\n  ${exceptions.join('\n  ')}`);
  else pass('no uncaught exceptions during start-up');
  if (consoleErrors.length) fail(`console errors during start-up:\n  ${consoleErrors.join('\n  ')}`);
  else pass('no console errors during start-up');
  if (failedRequests.length) fail(`failed requests during start-up:\n  ${failedRequests.join('\n  ')}`);

  // Evaluate every chunk, including on-demand views, in the running application.
  const before = exceptions.length + consoleErrors.length;
  const results = await cdp.eval(`(async () => {
    const names = ${JSON.stringify(chunks)};
    const out = [];
    for (const name of names) {
      try {
        await import('/assets/' + name);
        out.push([name, null]);
      } catch (err) {
        out.push([name, String(err && (err.stack || err.message) || err)]);
      }
    }
    return out;
  })()`);
  await new Promise((r) => setTimeout(r, 1_000));
  const broken = results.filter(([, err]) => err);
  if (broken.length) fail(`chunks failed to evaluate:\n  ${broken.map(([n, e]) => `${n}: ${e}`).join('\n  ')}`);
  else pass(`all ${results.length} JavaScript chunks evaluate`);
  const after = [...exceptions.slice(before), ...consoleErrors].slice(0);
  if (exceptions.length + consoleErrors.length > before) fail(`errors while loading chunks:\n  ${after.join('\n  ')}`);
  else pass('no errors while loading on-demand chunks');
  const stillRendered = await cdp.eval(`(document.getElementById('root')?.innerText || '').trim().length`);
  if (stillRendered >= 20) pass('application still rendered after loading every chunk');
  else fail('application stopped rendering after loading chunks');
  await cdp.send('Browser.close').catch(() => undefined);
} finally {
  server.close();
  if (browser) {
    browser.proc.kill();
    await rm(browser.profileDir, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined);
  }
}

console.log(`RESULT ${failures.length === 0 ? 'PASS' : 'FAIL'} (${chunks.length} chunks, ${path.relative(process.cwd(), dist) || dist})`);
if (failures.length) process.exitCode = 1;
