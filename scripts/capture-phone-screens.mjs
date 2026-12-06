// Prompt 2.4 (Checkpoint A and Q): screen captures of every routed view for before-and-after redesign evidence.
//
// Serves a production build (`dist`, or an older build), opens it in headless Chrome or Edge at a phone size, gives it
// the sample data written by scripts/phone-capture-fixture.ts, chooses a presentation mode for this device and saves
// one JPEG per routed view, plus index.json with the page title, horizontal overflow and page height of each view.
// Nothing here talks to a server or touches a real database: the browser profile is temporary and the data is the
// application's built-in samples.
//
// Usage:
//   node scripts/capture-phone-screens.mjs --dist <dir> --fixture <fixture.json> --out <dir>
//        [--mode phone] [--width 390] [--height 844] [--views a,b,c] [--settle 1400] [--text-scale 150]
// --text-scale enlarges all text by that percentage (the app's own font size and the root font size), as a large
// system text setting does, to check that nothing spills sideways at 150 % and 200 %.
// (CHROME_PATH selects the browser binary.)

import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { access, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import os from 'node:os';
import path from 'node:path';

const args = Object.fromEntries(process.argv.slice(2).reduce((pairs, value, index, list) => {
  if (value.startsWith('--')) pairs.push([value.slice(2), list[index + 1] && !list[index + 1].startsWith('--') ? list[index + 1] : 'true']);
  return pairs;
}, []));
const dist = path.resolve(args.dist || 'dist');
const out = path.resolve(args.out || 'screens');
const mode = args.mode || 'phone';
const width = Number(args.width || 390);
const height = Number(args.height || 844);
const settleMs = Number(args.settle || 1400);
const textScale = Number(args['text-scale'] || 100);
if (!(textScale >= 50 && textScale <= 400)) throw new Error('--text-scale must be a percentage from 50 to 400.');
if (!args.fixture) throw new Error('--fixture <fixture.json> is required (scripts/phone-capture-fixture.ts writes it).');
const fixture = JSON.parse(await readFile(path.resolve(args.fixture), 'utf8'));
const views = (args.views ? args.views.split(',') : fixture.views ?? []).map(view => view.trim()).filter(view => /^[a-z_]+$/.test(view));
if (!views.length) throw new Error('No views to capture.');

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg',
  '.wav': 'audio/wav', '.wasm': 'application/wasm', '.txt': 'text/plain; charset=utf-8',
};
const BROWSERS = [
  process.env.CHROME_PATH,
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser',
].filter(Boolean);

async function findBrowser() {
  for (const candidate of BROWSERS) {
    try { await access(candidate); return candidate; } catch { /* next */ }
  }
  throw new Error('No Chrome or Edge binary found. Set CHROME_PATH.');
}

function serve() {
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', 'http://localhost');
      let rel = decodeURIComponent(url.pathname);
      if (rel.endsWith('/')) rel += 'index.html';
      const file = path.resolve(dist, `.${rel}`);
      if (!file.startsWith(dist)) { res.writeHead(403).end(); return; }
      let target = file;
      const info = await stat(target).catch(() => null);
      if (!info?.isFile()) {
        if (rel.startsWith('/assets/') || path.extname(rel)) { res.writeHead(404).end(); return; }
        target = path.join(dist, 'index.html');
      }
      // The application's own server API is not part of a static build; answer it the way an offline host does.
      if (rel.startsWith('/api/')) { res.writeHead(503).end(); return; }
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(target).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      res.end(await readFile(target));
    } catch (error) {
      res.writeHead(500).end(String(error));
    }
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server)));
}

class Cdp {
  constructor(url) { this.url = url; this.id = 1; this.pending = new Map(); }
  async connect() {
    this.ws = new WebSocket(this.url);
    await new Promise((resolve, reject) => { this.ws.addEventListener('open', resolve, { once: true }); this.ws.addEventListener('error', reject, { once: true }); });
    this.ws.addEventListener('message', event => {
      const message = JSON.parse(String(event.data));
      if (message.id && this.pending.has(message.id)) {
        const { resolve, reject } = this.pending.get(message.id);
        this.pending.delete(message.id);
        if (message.error) reject(new Error(`${message.error.code}: ${message.error.message}`)); else resolve(message.result);
      }
    });
  }
  send(method, params = {}) {
    const id = this.id++;
    return new Promise((resolve, reject) => { this.pending.set(id, { resolve, reject }); this.ws.send(JSON.stringify({ id, method, params })); });
  }
  async eval(expression) {
    const result = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result?.value;
  }
}

async function launch(browserPath) {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'planaday-capture-'));
  const proc = spawn(browserPath, [
    '--headless=new', `--user-data-dir=${profile}`, '--remote-debugging-port=0', '--no-first-run', '--no-default-browser-check',
    '--disable-background-networking', '--disable-sync', '--disable-extensions', '--no-proxy-server', '--hide-scrollbars',
    '--force-device-scale-factor=1', `--window-size=${width},${height}`, ...(process.platform === 'linux' ? ['--no-sandbox'] : []), 'about:blank',
  ], { stdio: 'ignore' });
  const deadline = Date.now() + 45_000;
  while (Date.now() < deadline) {
    const port = Number((await readFile(path.join(profile, 'DevToolsActivePort'), 'utf8').catch(() => '')).split('\n', 1)[0]);
    if (port > 0) {
      const origin = `http://127.0.0.1:${port}`;
      const version = await fetch(`${origin}/json/version`).then(res => res.ok ? res.json() : null).catch(() => null);
      if (version) return { proc, origin, profile };
    }
    await delay(250);
  }
  proc.kill();
  throw new Error('The browser did not start.');
}

const waitForApp = `(async () => {
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    const root = document.getElementById('root');
    if (root && (root.innerText || '').trim().length > 20) return true;
    await new Promise(r => setTimeout(r, 100));
  }
  return false;
})()`;

const seed = (data) => `(async () => {
  const data = ${JSON.stringify(data)};
  // The application chooses its database (local, guest or an account) on start; seed the one it opened.
  const name = localStorage.getItem('planaday.active-account-database') || 'dayplana-v2';
  const db = await new Promise((resolve, reject) => { const r = indexedDB.open(name); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
  await new Promise((resolve, reject) => {
    const tx = db.transaction(['records', 'settings'], 'readwrite');
    tx.objectStore('records').clear();
    tx.objectStore('settings').clear();
    for (const record of data.records) tx.objectStore('records').put(record);
    tx.objectStore('settings').put(data.settings);
    tx.objectStore('settings').put({ id: 'device-prefs', presentationMode: data.mode, phoneModeRecommendationDismissed: true });
    tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error);
  });
  db.close();
  const stores = await new Promise(resolve => { const r = indexedDB.open(name); r.onsuccess = () => { const names = [...r.result.objectStoreNames]; r.result.close(); resolve(names); }; });
  return { name, stores: stores.length, records: data.records.length };
})()`;

const server = await serve();
const appOrigin = `http://127.0.0.1:${server.address().port}`;
const browser = await launch(await findBrowser());
const summary = [];
try {
  const target = await (await fetch(`${browser.origin}/json/new?about:blank`, { method: 'PUT' })).json();
  const cdp = new Cdp(target.webSocketDebuggerUrl);
  await cdp.connect();
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 700 });
  if (width < 700) await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await cdp.send('Page.navigate', { url: `${appOrigin}/` });
  if (!await cdp.eval(waitForApp)) throw new Error('The application did not start.');
  const seeded = await cdp.eval(seed({ records: fixture.records, settings: { ...fixture.settings, startupView: undefined }, mode }));
  console.log(`Seeded ${seeded.records} sample records into ${seeded.name} (${seeded.stores} stores).`);
  // A hash-only navigation keeps the page (and its open database connection); reload so the app reads the seeded data.
  // The app opens its startup view after a reload; start the loop from a different view so the first hash change routes.
  await cdp.eval(`(() => { location.hash = "#view/${views[0] === 'today' ? 'home' : 'today'}"; })()`);
  await cdp.send('Page.reload', { ignoreCache: true });
  await delay(500);
  if (!await cdp.eval(waitForApp)) throw new Error('The application did not start with sample data.');
  await delay(1500);
  if (textScale !== 100) {
    await cdp.eval(`(() => { const root = document.documentElement; const base = parseFloat(getComputedStyle(root).getPropertyValue('--dp-font-size')) || 16;
      const style = document.createElement('style'); style.id = 'capture-text-scale';
      style.textContent = ':root { --dp-font-size: ' + (base * ${textScale} / 100) + 'px !important; font-size: ${textScale}% !important; }';
      document.head.appendChild(style); return base; })()`);
    await delay(300);
  }
  await mkdir(out, { recursive: true });
  for (const view of views) {
    await cdp.eval(`(() => { location.hash = '#view/${view}'; })()`);
    await delay(settleMs);
    const facts = await cdp.eval(`(() => { window.scrollTo(0, 0); document.querySelectorAll('main, .dp-main, .dp-module-stage').forEach(el => { el.scrollTop = 0; });
      return { title: document.title, overflowPx: Math.max(0, document.documentElement.scrollWidth - window.innerWidth), pageHeight: document.documentElement.scrollHeight,
        contentHeight: Math.max(0, ...[...document.querySelectorAll('main, .dp-main, .dp-module-stage')].map(el => el.scrollHeight)),
        controlsInFirstScreen: [...(document.querySelector('.dp-module-stage') ?? document.body).querySelectorAll('button, input, select, textarea, a[href], summary, [role=button], [role=tab]')].filter(el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.top < innerHeight && r.bottom > 0; }).length,
        stage: document.querySelector('.dp-module-stage')?.getAttribute('data-view') ?? null }; })()`);
    await delay(150);
    const shot = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 70 });
    await writeFile(path.join(out, `${view}.jpg`), Buffer.from(shot.data, 'base64'));
    summary.push({ view, ...facts });
    console.log(`${view}: ${facts.title}${facts.overflowPx ? ` (overflow ${facts.overflowPx}px)` : ''}`);
  }
  await writeFile(path.join(out, 'index.json'), `${JSON.stringify({ mode, width, height, textScale, sampleRecords: seeded.records, sampleDay: fixture.today, views: summary }, null, 1)}\n`);
} finally {
  browser.proc.kill();
  server.close();
  await delay(300);
  await rm(browser.profile, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined);
}
console.log(`Captured ${summary.length} views to ${out}`);
