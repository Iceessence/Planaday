// Prompt 2.4.1A1 (OWNER-FIX-08, OWNER-FIX-11): interaction audit of every routed view.
//
// Serves a production build (or uses --url for a running dev server) and opens it in headless Chrome or Edge with dense
// synthetic data (scripts/interaction-audit-fixture.ts). For each configuration (presentation mode, viewport, text
// scale, bottom mini player on or off) it scrolls every routed view, and the Game Menu hub, through several positions
// and runs the probes in scripts/lib/interactionProbe.mjs: a strip of scrolled content above a pinned header, content
// painting over a pinned header, a pinned row hidden under the shell, the lowest content or control covered by a
// floating button or a shell bar, excess blank space at the end of a page and horizontal overflow. Each configuration
// runs in its own browser context, so its storage is isolated.
//
// It fails (exit code 1) when any probe reports a finding, and writes the full report as JSON. Nothing here touches a
// real database or a server: the browser profile is temporary and the data is synthetic.
//
// Usage:
//   npm run build:client && npm run audit:interaction -- --out <report.json>   (generates its own fixture)
//   node scripts/interaction-audit.mjs --dist dist [--fixture <fixture.json>] --out <report.json>
//        [--configs phone@412x915:bottom,...] [--views a,b] [--settle 700] [--concurrency 3]
// Config syntax: <mode>@<width>[x<height>]:<player>[:<textScale>], player = bottom | topbar.

import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { access, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { probeView } from './lib/interactionProbe.mjs';

const args = Object.fromEntries(process.argv.slice(2).reduce((pairs, value, index, list) => {
  if (value.startsWith('--')) pairs.push([value.slice(2), list[index + 1] && !list[index + 1].startsWith('--') ? list[index + 1] : 'true']);
  return pairs;
}, []));

export const DEFAULT_CONFIGS = [
  'phone@412x915:bottom', 'phone@412x915:topbar', 'phone@360x740:bottom', 'phone@412x915:bottom:200',
  'advanced@412x915:bottom', 'advanced@1280x800:bottom', 'advanced@1280x800:topbar',
  'simple@412x915:bottom', 'game_menu@412x915:bottom', 'game_menu@1280x800:bottom',
  'computer@1280x800:bottom', 'computer@1920x1080:topbar', 'phone@915x412:bottom',
];

export function parseConfig(text) {
  const match = /^([a-z_]+)@(\d+)(?:x(\d+))?:(bottom|topbar)(?::(\d+))?$/.exec(text.trim());
  if (!match) throw new Error(`Bad config "${text}". Use <mode>@<width>[x<height>]:<bottom|topbar>[:<textScale>].`);
  const width = Number(match[2]);
  return { label: text.trim(), mode: match[1], width, height: Number(match[3] || (width < 700 ? 915 : 900)), player: match[4], textScale: Number(match[5] || 100) };
}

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

function serve(dist) {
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
  const profile = await mkdtemp(path.join(os.tmpdir(), 'planaday-interaction-'));
  const proc = spawn(browserPath, [
    '--headless=new', `--user-data-dir=${profile}`, '--remote-debugging-port=0', '--no-first-run', '--no-default-browser-check',
    '--disable-background-networking', '--disable-sync', '--disable-extensions', '--no-proxy-server', '--hide-scrollbars',
    '--disable-renderer-backgrounding', '--disable-background-timer-throttling', '--force-device-scale-factor=1',
    '--window-size=1920,1080', ...(process.platform === 'linux' ? ['--no-sandbox'] : []), 'about:blank',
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
    if (root && (root.innerText || '').trim().length > 20 && document.querySelector('main#dp-main-content')) return true;
    await new Promise(r => setTimeout(r, 100));
  }
  return false;
})()`;

const seed = (data) => `(async () => {
  const data = ${JSON.stringify(data)};
  const name = localStorage.getItem('planaday.active-account-database') || 'dayplana-v2';
  const db = await new Promise((resolve, reject) => { const r = indexedDB.open(name); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); r.onblocked = () => reject(new Error('database open blocked')); setTimeout(() => reject(new Error('database open timed out')), 10000); });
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
  // A restored queue with one sample song, so the bottom mini player shows (it renders only with a current track).
  if (data.player === 'bottom') {
    const music = await new Promise((resolve, reject) => { const r = indexedDB.open('planaday-offline-music-meta-v1'); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); r.onblocked = () => reject(new Error('music database open blocked')); setTimeout(() => reject(new Error('music database open timed out')), 10000); });
    if (music.objectStoreNames.contains('playerState')) {
      await new Promise((resolve, reject) => {
        const tx = music.transaction(['playerState'], 'readwrite');
        tx.objectStore('playerState').put({ id: 'player_state_local_primary', serverId: null, currentIndex: 0, positionSec: 0, shuffle: false,
          repeatMode: 'off', volume: 0.9, speed: 1, wasPlaying: false, offlineOnly: false, updatedAt: new Date().toISOString(),
          queue: [{ id: 'audit-track', serverId: 'audit-server', title: 'Sample song for the interaction audit', album: 'Sample album', artist: 'Sample artist', durationSec: 215 }] });
        tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error);
      });
    }
    const seededPlayer = music.objectStoreNames.contains('playerState');
    music.close();
    if (!seededPlayer) throw new Error('The music database has no playerState store yet.');
  }
  return data.records.length;
})()`;

/** Surfaces of a shell that live outside main#dp-main-content. */
const SHELL_SURFACES = [
  { id: '@game_menu_hub', mode: 'game_menu', path: '/', container: '#dp-gm-hub' },
];

const textScaleScript = (scale) => `(() => { if (document.getElementById('audit-text-scale')) return;
  const root = document.documentElement; const base = parseFloat(getComputedStyle(root).getPropertyValue('--dp-font-size')) || 16;
  const style = document.createElement('style'); style.id = 'audit-text-scale';
  style.textContent = ':root { --dp-font-size: ' + (base * ${scale} / 100) + 'px !important; font-size: ${scale}% !important; }';
  document.head.appendChild(style); })()`;

/** Runs one configuration in its own browser context, so its storage (data, settings, music queue) is isolated. */
async function runConfig({ browser, appOrigin, fixture, config, views, settleMs, log }) {
  const control = new Cdp(browser.wsUrl);
  await control.connect();
  const { browserContextId } = await control.send('Target.createBrowserContext', { disposeOnDetach: true });
  const { targetId } = await control.send('Target.createTarget', { url: 'about:blank', browserContextId });
  const cdp = new Cdp(`${browser.origin.replace('http', 'ws')}/devtools/page/${targetId}`);
  const results = [];
  try {
    await cdp.connect();
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    const mobile = config.width < 700 || config.height < 500;
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: config.width, height: config.height, deviceScaleFactor: 1, mobile });
    if (mobile) await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    // Open Music once so the application creates its music database before the queue is seeded.
    await cdp.send('Page.navigate', { url: `${appOrigin}/#view/music` });
    if (!await cdp.eval(waitForApp)) throw new Error(`${config.label}: the application did not start.`);
    await delay(1500);
    const settings = { ...fixture.settings, startupView: undefined, musicConfig: { ...(fixture.settings.musicConfig ?? {}), miniPlayerPosition: config.player } };
    // Seed from a same-origin page where the application is not running: the running app writes its own state (its
    // empty playback queue, for one) when it unloads, which would overwrite what was seeded.
    await cdp.send('Page.navigate', { url: `${appOrigin}/icons/icon.svg` });
    await delay(400);
    if (await cdp.eval("Boolean(document.getElementById('root'))")) throw new Error(`${config.label}: the seeding page runs the application.`);
    await cdp.eval(seed({ records: fixture.records, settings, mode: config.mode, player: config.player }));
    await cdp.send('Page.navigate', { url: `${appOrigin}/#view/${views[0] === 'today' ? 'home' : 'today'}` });
    await delay(500);
    if (!await cdp.eval(waitForApp)) throw new Error(`${config.label}: the application did not start with sample data.`);
    await delay(1200);
    if (config.textScale !== 100) {
      await cdp.eval(textScaleScript(config.textScale));
      await delay(300);
    }
    for (const view of views) {
      await cdp.eval(`(() => { location.hash = '#view/${view}'; })()`);
      await delay(settleMs);
      let result;
      try {
        result = await cdp.eval(`(${probeView.toString()})({ settleMs: 60 })`);
      } catch (error) {
        result = { findings: [{ kind: 'probe-error', detail: String(error.message || error) }], checks: 0 };
      }
      const stage = await cdp.eval(`document.querySelector('.dp-module-stage')?.getAttribute('data-view') ?? null`);
      results.push({ view, stage, ...result });
      if (result.findings.length) log(`  ${config.label} ${view}: ${result.findings.map(f => `${f.kind} ${f.header ?? ''} ${f.detail}`).join(' | ')}`);
    }
    // Shell surfaces outside the module content, probed in the presentation modes that have them.
    for (const surface of SHELL_SURFACES.filter(item => item.mode === config.mode)) {
      await cdp.send('Page.navigate', { url: `${appOrigin}${surface.path}` });
      await delay(500);
      if (!await cdp.eval(waitForApp)) throw new Error(`${config.label}: the application did not start for ${surface.id}.`);
      await delay(settleMs + 600);
      if (config.textScale !== 100) await cdp.eval(textScaleScript(config.textScale));
      let result;
      try {
        result = await cdp.eval(`(${probeView.toString()})({ settleMs: 60, container: ${JSON.stringify(surface.container)} })`);
      } catch (error) {
        result = { findings: [{ kind: 'probe-error', detail: String(error.message || error) }], checks: 0 };
      }
      results.push({ view: surface.id, stage: null, ...result });
      if (result.findings.length) log(`  ${config.label} ${surface.id}: ${result.findings.map(f => `${f.kind} ${f.header ?? ''} ${f.detail}`).join(' | ')}`);
    }
  } finally {
    await control.send('Target.disposeBrowserContext', { browserContextId }).catch(() => undefined);
    control.ws?.close();
    cdp.ws?.close();
  }
  const findings = results.reduce((sum, item) => sum + item.findings.length, 0);
  log(`${config.label}: ${results.length} views, ${results.reduce((sum, item) => sum + (item.checks ?? 0), 0)} checks, ${findings} findings (scroll model ${results[0]?.scrollModel ?? '?'})`);
  return { ...config, results };
}

export async function runAudit({ dist, url, fixture, configs, views, settleMs = 700, concurrency = 3, log = console.log }) {
  const server = url ? null : await serve(path.resolve(dist));
  const appOrigin = url ?? `http://127.0.0.1:${server.address().port}`;
  const browser = await launch(await findBrowser());
  browser.wsUrl = (await (await fetch(`${browser.origin}/json/version`)).json()).webSocketDebuggerUrl;
  const report = { generatedAt: new Date().toISOString(), configs: [], totals: { views: 0, checks: 0, findings: 0 } };
  try {
    const queue = configs.map((config, index) => ({ config, index }));
    const done = new Array(configs.length);
    const worker = async () => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        done[next.index] = await runConfig({ browser, appOrigin, fixture, config: next.config, views, settleMs, log });
      }
    };
    await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, configs.length)) }, worker));
    for (const entry of done) {
      report.configs.push(entry);
      for (const result of entry.results) {
        report.totals.views += 1;
        report.totals.checks += result.checks ?? 0;
        report.totals.findings += result.findings.length;
      }
    }
  } finally {
    browser.proc.kill();
    server?.close();
    await delay(300);
    await rm(browser.profile, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined);
  }
  return report;
}

const isMain = Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  if (!args.dist && !args.url) throw new Error('--dist <dir> or --url <origin> is required.');
  // Without --fixture, generate the dense synthetic fixture for today's date in a temporary folder.
  let fixturePath = args.fixture ? path.resolve(args.fixture) : null;
  let fixtureDir = null;
  if (!fixturePath) {
    fixtureDir = await mkdtemp(path.join(os.tmpdir(), 'planaday-interaction-fixture-'));
    fixturePath = path.join(fixtureDir, 'fixture.json');
    const now = new Date();
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const tsx = fileURLToPath(new URL('../node_modules/tsx/dist/cli.mjs', import.meta.url));
    const made = spawnSync(process.execPath, [tsx, fileURLToPath(new URL('./interaction-audit-fixture.ts', import.meta.url)), fixturePath, today], { stdio: 'inherit' });
    if (made.status !== 0) throw new Error('The interaction-audit fixture could not be generated.');
  }
  const fixture = JSON.parse(await readFile(fixturePath, 'utf8'));
  if (fixtureDir) await rm(fixtureDir, { recursive: true, force: true }).catch(() => undefined);
  const views = (args.views ? args.views.split(',') : fixture.views ?? []).map(view => view.trim()).filter(view => /^[a-z_]+$/.test(view) && view !== 'custom_tab');
  const configs = (args.configs ? args.configs.split(',') : DEFAULT_CONFIGS).map(parseConfig);
  const report = await runAudit({ dist: args.dist, url: args.url, fixture, configs, views, settleMs: Number(args.settle || 700), concurrency: Number(args.concurrency || 3) });
  if (args.out) await writeFile(path.resolve(args.out), `${JSON.stringify(report, null, 1)}\n`);
  console.log(`Interaction audit: ${report.totals.views} view runs, ${report.totals.checks} checks, ${report.totals.findings} findings.`);
  process.exit(report.totals.findings ? 1 : 0);
}
