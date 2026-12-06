// Prompt 2.4.1 (Checkpoint A and D): populated screen captures of every routed view in every presentation mode.
//
// Serves a production build (`dist`, or an older published build), opens it in headless Chrome or Edge, gives it the
// synthetic data written by scripts/presentation-fixture.ts and, for each presentation mode, saves one JPEG per routed
// view at that mode's display size. With --nested it also opens, inside each view, the first registered create action
// (`*-create.jpg`), the first record detail (`*-detail.jpg`) and the module's page in the Settings Center
// (`*-settings.jpg`), and closes them again without saving anything. It writes:
//   <out>/<mode>/<view>.jpg            the module as it opens
//   <out>/<mode>/<view>-<step>.jpg     nested workflows (--nested)
//   <out>/manifest.json                per capture: mode, view, step, size, title, overflow, visible controls
//   <out>/index.html                   a review page: one row per view, one column per mode, with every nested capture
// Nothing here talks to a server or touches a real database: the browser profile is temporary, the data is synthetic,
// and the server answers the application's API with 503 like an offline host. Previews never run destructive actions:
// the harness presses only a view's own create control and record opener, and closes each dialog with Escape.
//
// Usage:
//   node scripts/capture-presentations.mjs --dist <dir> --fixture <fixture.json> --out <dir>
//        [--modes phone,simple,advanced,game_menu,computer] [--views a,b,c] [--nested] [--settle 1200]
//        [--size mode=WxH,...] [--text-scale 150] [--label "5.1.6"]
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

export const MODES = ['phone', 'simple', 'advanced', 'game_menu', 'computer'];
/** The display each mode is designed for (phone portrait, laptop, desktop, TV or monitor, large desktop). */
export const DEFAULT_SIZES = { phone: [390, 844], simple: [1280, 800], advanced: [1280, 800], game_menu: [1920, 1080], computer: [1440, 900] };

const dist = path.resolve(args.dist || 'dist');
const out = path.resolve(args.out || 'presentation-captures');
const modes = (args.modes ? args.modes.split(',') : MODES).map(mode => mode.trim()).filter(Boolean);
for (const mode of modes) if (!MODES.includes(mode)) throw new Error(`Unknown mode ${mode}. Use ${MODES.join(', ')}.`);
const sizes = { ...DEFAULT_SIZES };
for (const pair of (args.size || '').split(',').filter(Boolean)) {
  const [mode, dims] = pair.split('=');
  const [w, h] = (dims || '').split('x').map(Number);
  if (!MODES.includes(mode) || !(w > 200 && h > 200)) throw new Error(`Bad --size entry ${pair}`);
  sizes[mode] = [w, h];
}
const settleMs = Number(args.settle || 1200);
const nested = args.nested === 'true';
const textScale = Number(args['text-scale'] || 100);
const label = args.label || path.basename(out);
if (!(textScale >= 50 && textScale <= 400)) throw new Error('--text-scale must be a percentage from 50 to 400.');
if (!args.fixture) throw new Error('--fixture <fixture.json> is required (scripts/presentation-fixture.ts writes it).');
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
      if (rel.startsWith('/api/')) { res.writeHead(503).end(); return; }
      const file = path.resolve(dist, `.${rel}`);
      if (!file.startsWith(dist)) { res.writeHead(403).end(); return; }
      let target = file;
      const info = await stat(target).catch(() => null);
      if (!info?.isFile()) {
        if (rel.startsWith('/assets/') || path.extname(rel)) { res.writeHead(404).end(); return; }
        target = path.join(dist, 'index.html');
      }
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
  const profile = await mkdtemp(path.join(os.tmpdir(), 'planaday-presentations-'));
  const proc = spawn(browserPath, [
    '--headless=new', `--user-data-dir=${profile}`, '--remote-debugging-port=0', '--no-first-run', '--no-default-browser-check',
    '--disable-background-networking', '--disable-sync', '--disable-extensions', '--no-proxy-server', '--hide-scrollbars',
    '--force-device-scale-factor=1', '--window-size=1920,1080', ...(process.platform === 'linux' ? ['--no-sandbox'] : []), 'about:blank',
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
  const name = localStorage.getItem('planaday.active-account-database') || 'dayplana-v2';
  const db = await new Promise((resolve, reject) => { const r = indexedDB.open(name); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
  await new Promise((resolve, reject) => {
    const tx = db.transaction(['records', 'settings'], 'readwrite');
    if (data.records) { tx.objectStore('records').clear(); for (const record of data.records) tx.objectStore('records').put(record); }
    if (data.settings) tx.objectStore('settings').put(data.settings);
    tx.objectStore('settings').put({ id: 'device-prefs', presentationMode: data.mode, phoneModeRecommendationDismissed: true });
    tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error);
  });
  db.close();
  return { name, records: data.records ? data.records.length : null };
})()`;

/** Facts about what is on screen: overflow, visible controls, the module stage and an open dialog. */
const FACTS = `(() => {
  const stage = document.querySelector('.dp-module-stage');
  const dialog = [...document.querySelectorAll('dialog[open], [role=dialog]')].find(el => el.getClientRects().length > 0);
  const scope = dialog ?? stage ?? document.body;
  return {
    title: document.title,
    overflowPx: Math.max(0, document.documentElement.scrollWidth - window.innerWidth),
    stage: stage?.getAttribute('data-view') ?? null,
    modulePresentation: stage?.getAttribute('data-module-presentation') ?? null,
    dialog: dialog ? (dialog.getAttribute('aria-label') || dialog.querySelector('h1,h2,h3')?.textContent || 'dialog').trim().slice(0, 80) : null,
    controlsInFirstScreen: [...scope.querySelectorAll('button, input, select, textarea, a[href], summary, [role=button], [role=tab]')]
      .filter(el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.top < innerHeight && r.bottom > 0; }).length,
  };
})()`;

/** Opens a nested workflow inside the stage. Returns a description, or null when the view has none. */
const OPEN_STEP = step => `(() => {
  const stage = document.querySelector('.dp-module-stage');
  if (!stage) return null;
  const visible = el => el.getClientRects().length > 0 && !el.disabled && el.getAttribute('aria-disabled') !== 'true';
  if (${JSON.stringify(step)} === 'create') {
    const control = [...stage.querySelectorAll('[data-action]')].filter(visible)
      .find(el => /\\.(create[A-Za-z]*|add[A-Za-z]*|new|write|log|capture|quickAdd|scheduleTask)$/.test(el.getAttribute('data-action')) && !(el instanceof HTMLFormElement));
    if (!control) return null;
    control.click();
    return control.getAttribute('data-action');
  }
  if (${JSON.stringify(step)} === 'detail') {
    const opener = [...stage.querySelectorAll('button[aria-label^="Open "], [role=button][aria-label^="Open "]')].filter(visible)[0];
    if (!opener) return null;
    opener.click();
    return opener.getAttribute('aria-label');
  }
  return null;
})()`;

const CLOSE_STEP = `(async () => {
  for (let i = 0; i < 3; i += 1) {
    const dialog = [...document.querySelectorAll('dialog[open]')].pop();
    if (!dialog) return true;
    const close = dialog.querySelector('[aria-label="Close dialog"], [aria-label="Close"], button[data-dismiss]');
    if (close) close.click(); else dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await new Promise(r => setTimeout(r, 250));
    // A discard confirmation means a draft was started by the opener: keep nothing.
    const discard = [...document.querySelectorAll('dialog[open] button')].find(b => /^Discard$/.test(b.textContent.trim()));
    if (discard) { discard.click(); await new Promise(r => setTimeout(r, 200)); }
  }
  return ![...document.querySelectorAll('dialog[open]')].length;
})()`;

const escapeHtml = text => String(text).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function reviewPage(manifest) {
  const byView = new Map();
  for (const shot of manifest.captures) {
    if (!byView.has(shot.view)) byView.set(shot.view, new Map());
    const row = byView.get(shot.view);
    if (!row.has(shot.mode)) row.set(shot.mode, []);
    row.get(shot.mode).push(shot);
  }
  const head = manifest.modes.map(mode => `<th>${escapeHtml(mode)} <small>${sizes[mode].join('×')}</small></th>`).join('');
  const rows = [...byView].map(([view, row]) => `<tr id="${view}"><th scope="row">${escapeHtml(view)}</th>${manifest.modes.map(mode => {
    const shots = row.get(mode) ?? [];
    return `<td>${shots.map(shot => `<figure><a href="${shot.file}"><img loading="lazy" src="${shot.file}" alt="${escapeHtml(`${view} in ${mode}${shot.step ? `, ${shot.step}` : ''}`)}"></a><figcaption>${escapeHtml(shot.step || 'main')}${shot.overflowPx ? ` · <b>overflow ${shot.overflowPx}px</b>` : ''} · ${shot.controlsInFirstScreen} controls</figcaption></figure>`).join('') || '—'}</td>`;
  }).join('')}</tr>`).join('\n');
  return `<!doctype html><meta charset="utf-8"><title>Planaday ${escapeHtml(manifest.label)} presentation review</title>
<style>body{font:14px system-ui;margin:16px}table{border-collapse:collapse}th,td{border:1px solid #ccc;padding:6px;vertical-align:top}thead th{position:sticky;top:0;background:#fff}
img{width:180px;height:auto;display:block;border:1px solid #ddd}figure{margin:0 0 8px}figcaption{font-size:12px;color:#444}</style>
<h1>Planaday ${escapeHtml(manifest.label)}: every routed view in every mode</h1>
<p>${manifest.records} synthetic records, captured ${escapeHtml(manifest.capturedAt)}. Engineering evidence only: owner visual acceptance is recorded separately.</p>
<table><thead><tr><th>View</th>${head}</tr></thead><tbody>
${rows}
</tbody></table>`;
}

const server = await serve();
const appOrigin = `http://127.0.0.1:${server.address().port}`;
const browser = await launch(await findBrowser());
const manifest = { label, capturedAt: new Date().toISOString(), modes, sizes: Object.fromEntries(modes.map(mode => [mode, sizes[mode]])), textScale, nested, records: fixture.records.length, sampleDay: fixture.today, captures: [] };
try {
  const target = await (await fetch(`${browser.origin}/json/new?about:blank`, { method: 'PUT' })).json();
  const cdp = new Cdp(target.webSocketDebuggerUrl);
  await cdp.connect();
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  let seeded = false;
  for (const mode of modes) {
    const [width, height] = sizes[mode];
    await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 700 });
    await cdp.send('Emulation.setTouchEmulationEnabled', width < 700 ? { enabled: true, maxTouchPoints: 5 } : { enabled: false });
    await cdp.send('Page.navigate', { url: `${appOrigin}/` });
    if (!await cdp.eval(waitForApp)) throw new Error('The application did not start.');
    const result = await cdp.eval(seed({ records: seeded ? null : fixture.records, settings: seeded ? null : { ...fixture.settings, startupView: undefined }, mode }));
    if (!seeded) console.log(`Seeded ${result.records} records into ${result.name}.`);
    seeded = true;
    await cdp.eval(`(() => { location.hash = "#view/${views[0] === 'today' ? 'home' : 'today'}"; })()`);
    await cdp.send('Page.reload', { ignoreCache: true });
    await delay(500);
    if (!await cdp.eval(waitForApp)) throw new Error(`The application did not start in ${mode}.`);
    await delay(1500);
    if (textScale !== 100) {
      await cdp.eval(`(() => { const root = document.documentElement; const base = parseFloat(getComputedStyle(root).getPropertyValue('--dp-font-size')) || 16;
        const style = document.createElement('style'); style.id = 'capture-text-scale';
        style.textContent = ':root { --dp-font-size: ' + (base * ${textScale} / 100) + 'px !important; font-size: ${textScale}% !important; }';
        document.head.appendChild(style); return base; })()`);
      await delay(300);
    }
    const dir = path.join(out, mode);
    await mkdir(dir, { recursive: true });
    const capture = async (view, step) => {
      const facts = await cdp.eval(FACTS);
      await delay(120);
      const shot = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 68 });
      const file = `${mode}/${view}${step ? `-${step}` : ''}.jpg`;
      await writeFile(path.join(out, file), Buffer.from(shot.data, 'base64'));
      manifest.captures.push({ mode, view, step: step ?? null, file, width, height, ...facts });
      return facts;
    };
    for (const view of views) {
      await cdp.eval(`(() => { location.hash = '#view/${view}'; })()`);
      await delay(settleMs);
      await cdp.eval(`(() => { window.scrollTo(0, 0); document.querySelectorAll('main, .dp-main, .dp-module-stage').forEach(el => { el.scrollTop = 0; }); })()`);
      const facts = await capture(view, null);
      let line = `${mode}/${view}${facts.overflowPx ? ` overflow ${facts.overflowPx}px` : ''}`;
      if (nested) {
        for (const step of ['create', 'detail']) {
          const opened = await cdp.eval(OPEN_STEP(step));
          if (!opened) continue;
          await delay(700);
          await capture(view, step);
          line += ` +${step}`;
          await cdp.eval(CLOSE_STEP);
          await delay(250);
        }
      }
      console.log(line);
    }
    if (nested) {
      // Each module's page in the Settings Center, once per mode (the Settings Center adapts to the mode).
      const modules = [...new Set(manifest.captures.filter(shot => shot.mode === mode && shot.view && !shot.step).map(shot => shot.view))];
      for (const view of modules) {
        const module = await cdp.eval(`(async () => { location.hash = '#view/${view}'; await new Promise(r => setTimeout(r, 300)); return document.querySelector('.dp-module-stage')?.getAttribute('data-module') ?? null; })()`);
        if (!module || manifest.captures.some(shot => shot.mode === mode && shot.step === 'settings' && shot.module === module)) continue;
        await cdp.eval(`(() => { location.hash = '#settings/module/${module}'; })()`);
        await delay(settleMs);
        await capture(view, 'settings');
        manifest.captures[manifest.captures.length - 1].module = module;
      }
    }
  }
  await writeFile(path.join(out, 'manifest.json'), `${JSON.stringify(manifest, null, 1)}\n`);
  await writeFile(path.join(out, 'index.html'), reviewPage(manifest));
} finally {
  browser.proc.kill();
  server.close();
  await delay(300);
  await rm(browser.profile, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined);
}
console.log(`Captured ${manifest.captures.length} screens to ${out}`);
