// Prompt 2.4 (Checkpoint O): a repeatable performance comparison of two production builds on identical sample data.
//
// Serves a build (`dist`, or a published release's build), opens it in a fresh headless Chrome or Edge profile, seeds
// the sample records written by scripts/phone-capture-fixture.ts, and measures:
//   startup and time to the first usable screen (cold reloads), module navigation, typing latency (keystroke to
//   paint), scrolling frame times, JS heap after a full navigation round, idle main-thread time, bundle size, and,
//   where the build has them, Settings search, the Layout Explorer, its comparison and live preview, and switching
//   the whole app's layout. Also Settings page navigation, typing at the end of a 60,000-character text, IndexedDB and
//   localStorage write counts per phase, and in 5.1.5 one module's own layout, navigation with three modules on their
//   own layouts, keyboard panel resizing (Computer) and applying a built-in layout profile; in 5.1.12 opening the Layout
//   Explorer's Find a feature tab (its own chunk) and one search there. --scale 1 adds about
//   4,700 records spread over four months and a long note.
// Nothing here talks to a server or touches a real database: the profile is temporary and the data is the
// application's built-in samples. Output is JSON on stdout (and --out <file>).
//
// Usage:
//   node scripts/bench-presentation.mjs --dist <dir> --fixture <fixture.json> [--mode phone|advanced|computer]
//        [--width 390] [--height 844] [--runs 5] [--scale 1] [--out <file>]

import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { access, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import os from 'node:os';
import path from 'node:path';

const args = Object.fromEntries(process.argv.slice(2).reduce((pairs, value, index, list) => {
  if (value.startsWith('--')) pairs.push([value.slice(2), list[index + 1] && !list[index + 1].startsWith('--') ? list[index + 1] : 'true']);
  return pairs;
}, []));
const dist = path.resolve(args.dist || 'dist');
const mode = args.mode || 'phone';
const width = Number(args.width || (mode === 'phone' ? 390 : 1440));
const height = Number(args.height || (mode === 'phone' ? 844 : 900));
const runs = Math.max(1, Number(args.runs || 5));
if (!args.fixture) throw new Error('--fixture <fixture.json> is required (scripts/phone-capture-fixture.ts writes it).');
const fixture = JSON.parse(await readFile(path.resolve(args.fixture), 'utf8'));
// --scale: a substantial record collection built from the sample records (shapes stay valid), dates spread over
// four months, plus one long note. Large music libraries need a music server and are not part of this harness.
const SCALE = { task: 2000, chore: 400, event: 1000, note: 300, thought: 300, goal: 60, habit: 60, pantry_lot: 400, recipe: 150 };
if (args.scale) fixture.records = scaleRecords(fixture.records, Number(args.scale) || 1);
function scaleRecords(records, factor) {
  const shift = (value, days) => {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}(T.*)?$/.test(value)) return value;
    const date = new Date(value.length === 10 ? `${value}T12:00:00Z` : value);
    date.setUTCDate(date.getUTCDate() + days);
    return value.length === 10 ? date.toISOString().slice(0, 10) : date.toISOString();
  };
  const out = [...records];
  for (const [type, count] of Object.entries(SCALE)) {
    const bases = records.filter(record => record.type === type);
    for (let i = 0; i < Math.round(count * factor) && bases.length; i += 1) {
      const base = bases[i % bases.length];
      const days = (i % 120) - 30;
      const copy = JSON.parse(JSON.stringify(base));
      copy.id = `${base.id}-s${i}`;
      copy.title = `${base.title} ${i + 1}`;
      copy.isSample = false;
      for (const key of ['doDate', 'dueDate']) copy[key] = shift(copy[key], days);
      if (copy.payload && typeof copy.payload === 'object') for (const key of Object.keys(copy.payload)) copy.payload[key] = shift(copy.payload[key], days);
      out.push(copy);
    }
  }
  const note = records.find(record => record.type === 'note');
  if (note) {
    const long = JSON.parse(JSON.stringify(note));
    long.id = `${note.id}-long`;
    long.title = 'Long document';
    long.payload = { ...long.payload, pinned: false, content: Array.from({ length: 600 }, (_, i) => `Paragraph ${i + 1}. The quick brown fox jumps over the lazy dog while the planner keeps every record local.`).join('\n\n') };
    out.push(long);
  }
  return out;
}
// Counts IndexedDB and localStorage writes so write frequency can be compared (installed before the app loads).
const WRITE_COUNTER = `(() => { const w = { idb: 0, idbByStore: {}, ls: 0, lsByKey: {} }; window.__writes = w;
  for (const method of ['put', 'add', 'delete', 'clear']) { const original = IDBObjectStore.prototype[method];
    IDBObjectStore.prototype[method] = function (...a) { w.idb += 1; const id = a[0] && typeof a[0] === 'object' && typeof a[0].id === 'string' ? ':' + a[0].id.replace(/[0-9a-f-]{16,}/g, '…') : '';
      const key = this.name + (this.name === 'settings' || this.name === 'kv' ? id : ''); w.idbByStore[key] = (w.idbByStore[key] || 0) + 1; return original.apply(this, a); }; }
  for (const method of ['setItem', 'removeItem']) { const original = Storage.prototype[method];
    Storage.prototype[method] = function (key, ...rest) { if (this === window.localStorage) { w.ls += 1; w.lsByKey[key] = (w.lsByKey[key] || 0) + 1; } return original.call(this, key, ...rest); }; }
})()`;
const NAV_VIEWS = ['today', 'tasks', 'chores', 'goals', 'habits', 'shopping', 'calendar', 'notes', 'music', 'finance', 'pantry', 'settings'];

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
      const url = new URL(req.url, 'http://local');
      let file = path.join(dist, decodeURIComponent(url.pathname));
      if (!file.startsWith(dist)) { res.writeHead(403).end(); return; }
      if (!(await stat(file).catch(() => null))?.isFile()) file = path.join(dist, 'index.html');
      res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
      res.end(await readFile(file));
    } catch { res.writeHead(500).end(); }
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server)));
}

async function launch(binary) {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'planaday-bench-'));
  const proc = spawn(binary, [
    '--headless=new', `--user-data-dir=${profile}`, '--remote-debugging-port=0', '--no-first-run', '--no-default-browser-check',
    '--disable-background-networking', '--disable-sync', '--no-proxy-server', '--disable-extensions', '--mute-audio',
    '--disable-renderer-backgrounding', '--disable-background-timer-throttling', `--window-size=${width},${height}`, 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  const origin = await new Promise((resolve, reject) => {
    let text = '';
    const timer = setTimeout(() => reject(new Error('The browser did not open a debugging port.')), 20000);
    proc.stderr.on('data', chunk => {
      text += chunk;
      const match = text.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (match) { clearTimeout(timer); resolve(new URL(match[1]).origin.replace('ws:', 'http:')); }
    });
  });
  return { proc, origin, profile };
}

class Cdp {
  constructor(url) { this.url = url; this.id = 0; this.pending = new Map(); }
  connect() {
    this.ws = new WebSocket(this.url);
    this.ws.onmessage = event => {
      const msg = JSON.parse(event.data);
      if (msg.id && this.pending.has(msg.id)) { this.pending.get(msg.id)(msg); this.pending.delete(msg.id); }
    };
    return new Promise((resolve, reject) => { this.ws.onopen = resolve; this.ws.onerror = reject; });
  }
  send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const n = ++this.id;
      this.pending.set(n, msg => (msg.error ? reject(new Error(`${method}: ${msg.error.message}`)) : resolve(msg.result)));
      this.ws.send(JSON.stringify({ id: n, method, params }));
    });
  }
  async eval(expression) {
    const result = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    return result.result.value;
  }
  close() { this.ws?.close(); }
}

const waitFor = (test, timeoutMs = 20000) => `new Promise(resolve => { const start = performance.now();
  const tick = () => { let ok = false; try { ok = Boolean(${test}); } catch {} if (ok) resolve(performance.now() - start);
    else if (performance.now() - start > ${timeoutMs}) resolve(null); else requestAnimationFrame(tick); }; tick(); })`;
const twoFrames = 'new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))';
const stageReady = view => `(() => { const stage = document.querySelector('.dp-module-stage'); return stage && stage.getAttribute('data-view') === '${view}' && !stage.querySelector('.dp-state-loading, [aria-busy="true"]') && stage.querySelectorAll('button, input, a[href]').length > 2; })()`;

function seed(data) {
  return `(async () => {
  const name = localStorage.getItem('planaday.active-account-database') || 'dayplana-v2';
  const data = ${JSON.stringify(data)};
  const db = await new Promise((resolve, reject) => { const request = indexedDB.open(name); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
  const stores = [...db.objectStoreNames];
  await new Promise((resolve, reject) => {
    const tx = db.transaction(['records', 'settings'], 'readwrite');
    const records = tx.objectStore('records');
    records.clear();
    for (const record of data.records) records.put(record);
    tx.objectStore('settings').put({ ...data.settings, id: 'app-settings' });
    tx.objectStore('settings').put({ id: 'device-prefs', presentationMode: data.mode, phoneModeRecommendationDismissed: true });
    tx.oncomplete = resolve; tx.onerror = () => reject(tx.error);
  });
  db.close();
  return { name, records: data.records.length, stores: stores.length };
})()`;
}

const median = values => { const sorted = values.filter(v => typeof v === 'number').sort((a, b) => a - b); return sorted.length ? sorted[Math.floor((sorted.length - 1) / 2)] : null; };
const pct = (values, p) => { const sorted = values.filter(v => typeof v === 'number').sort((a, b) => a - b); return sorted.length ? sorted[Math.min(sorted.length - 1, Math.ceil(p / 100 * sorted.length) - 1)] : null; };
const round = value => (typeof value === 'number' ? Math.round(value * 10) / 10 : value);

async function bundleSize() {
  const files = await readdir(path.join(dist, 'assets'));
  let js = 0, css = 0;
  for (const file of files) {
    const size = (await stat(path.join(dist, 'assets', file))).size;
    if (file.endsWith('.js')) js += size; else if (file.endsWith('.css')) css += size;
  }
  const html = await readFile(path.join(dist, 'index.html'), 'utf8');
  let entry = 0;
  for (const match of html.matchAll(/(?:src|href)="\/?(assets\/[^"]+\.(?:js|css))"/g)) entry += (await stat(path.join(dist, match[1]))).size;
  return { jsBytes: js, cssBytes: css, entryBytes: entry, chunks: files.filter(file => file.endsWith('.js')).length };
}

const server = await serve();
const appOrigin = `http://127.0.0.1:${server.address().port}`;
const browser = await launch(await findBrowser());
const result = { dist: path.basename(path.dirname(dist)) + '/' + path.basename(dist), mode, width, height, runs, sampleRecords: fixture.records.length };
try {
  result.bundle = await bundleSize();
  const target = await (await fetch(`${browser.origin}/json/new?about:blank`, { method: 'PUT' })).json();
  const cdp = new Cdp(target.webSocketDebuggerUrl);
  await cdp.connect();
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Performance.enable');
  await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 700 });
  if (width < 700) await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: WRITE_COUNTER });
  const takeWrites = () => cdp.eval(`(() => { const w = window.__writes; if (!w) return null; const snap = JSON.parse(JSON.stringify(w));
    w.idb = 0; w.idbByStore = {}; w.ls = 0; w.lsByKey = {}; return snap; })()`);
  result.writes = {};
  await cdp.send('Page.navigate', { url: `${appOrigin}/` });
  if ((await cdp.eval(waitFor('document.querySelector(".dp-module-stage")', 30000))) === null) throw new Error('The application did not start.');
  await cdp.eval(seed({ records: fixture.records, settings: { ...fixture.settings, startupView: 'today' }, mode }));

  // Startup: cold reloads of Today (the service worker is bypassed by no-store responses and ignoreCache).
  const startup = [], firstUsable = [];
  for (let i = 0; i < runs; i += 1) {
    await cdp.eval('(() => { location.hash = "#view/today"; })()');
    await cdp.send('Page.reload', { ignoreCache: true });
    await delay(50);
    const usable = await cdp.eval(`(async () => { await ${waitFor(stageReady('today'), 30000)}; return performance.now(); })()`);
    const nav = await cdp.eval('(() => { const n = performance.getEntriesByType("navigation")[0]; return n ? { dcl: n.domContentLoadedEventEnd, load: n.loadEventEnd } : null; })()');
    startup.push(nav?.dcl ?? null);
    firstUsable.push(usable);
    await delay(400);
  }
  result.startup = { domContentLoadedMs: round(median(startup)), firstUsableScreenMs: round(median(firstUsable)), samples: firstUsable.map(round) };
  await delay(1500);
  result.writes.startup = await takeWrites();

  // Module navigation: hash change to a ready stage, three rounds over twelve views.
  const nav = Object.fromEntries(NAV_VIEWS.map(view => [view, []]));
  for (let round_ = 0; round_ < 3; round_ += 1) {
    for (const view of NAV_VIEWS) {
      const ms = await cdp.eval(`(async () => { const start = performance.now(); location.hash = '#view/${view}';
        const waited = await ${waitFor(stageReady(view), 15000)}; await ${twoFrames}; return waited === null ? null : performance.now() - start; })()`);
      nav[view].push(ms);
      await delay(250);
    }
  }
  result.navigation = Object.fromEntries(NAV_VIEWS.map(view => [view, round(median(nav[view]))]));
  result.navigationMedianMs = round(median(Object.values(result.navigation)));
  result.writes.navigation = await takeWrites();

  // Memory after a full navigation round, after garbage collection.
  await cdp.send('HeapProfiler.enable');
  await cdp.send('HeapProfiler.collectGarbage');
  await delay(500);
  const metrics = Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(m => [m.name, m.value]));
  result.memory = { jsHeapUsedMB: round(metrics.JSHeapUsedSize / 1048576), nodes: metrics.Nodes, listeners: metrics.JSEventListeners };

  // Idle main-thread time on Today over 10 s.
  await cdp.eval('(() => { location.hash = "#view/today"; })()');
  await delay(2500);
  await takeWrites();
  const before = Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(m => [m.name, m.value]));
  await delay(10000);
  const after = Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(m => [m.name, m.value]));
  result.idle = { taskMsPer10s: round((after.TaskDuration - before.TaskDuration) * 1000), scriptMsPer10s: round((after.ScriptDuration - before.ScriptDuration) * 1000), layoutsPer10s: after.LayoutCount - before.LayoutCount };
  result.writes.idle10s = await takeWrites();

  // Scrolling: frame intervals while the Guide (the longest view) scrolls 200 px per frame.
  await cdp.eval('(() => { location.hash = "#view/guide"; })()');
  await cdp.eval(waitFor(stageReady('guide')));
  await delay(800);
  const frames = await cdp.eval(`(async () => { const el = document.scrollingElement; el.scrollTop = 0; const gaps = []; let last = performance.now();
    for (let i = 0; i < 90; i += 1) { el.scrollTop += 200; await new Promise(r => requestAnimationFrame(r)); const now = performance.now(); gaps.push(now - last); last = now; }
    el.scrollTop = 0; return gaps; })()`);
  result.scrolling = { frameP50Ms: round(pct(frames, 50)), frameP95Ms: round(pct(frames, 95)), framesOver50Ms: frames.filter(gap => gap > 50).length };

  // Typing: keystroke to the next painted frame in the Thought Inbox capture box (same box in both versions).
  await cdp.eval('(() => { location.hash = "#view/thoughts"; })()');
  await cdp.eval(waitFor(stageReady('thoughts')));
  await delay(800);
  // The capture box is labelled "New thought" in both versions; the first text field can be a collapsed prompt editor on a phone.
  const focused = await cdp.eval(`(() => { const field = document.querySelector('.dp-module-stage textarea[aria-label="New thought"]');
    if (!field) return false; field.focus(); return true; })()`);
  const typeText = async text => {
    const latencies = [];
    for (const char of text) {
      await cdp.eval('(() => { window.__keyAt = performance.now(); })()');
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', text: char, key: char, unmodifiedText: char });
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: char });
      latencies.push(await cdp.eval(`(async () => { await ${twoFrames}; return performance.now() - window.__keyAt; })()`));
    }
    return latencies;
  };
  const clearField = '(() => { const f = document.activeElement; if (f && "value" in f) { const set = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(f), "value").set; set.call(f, ""); f.dispatchEvent(new Event("input", { bubbles: true })); } })()';
  if (focused) {
    await takeWrites();
    const typedText = 'quick brown fox jumps over the lazy dog 0123456789';
    const latencies = await typeText(typedText);
    const typed = await cdp.eval('(() => document.activeElement?.value?.length ?? 0)()');
    result.writes.typing50 = await takeWrites();
    result.typing = { p50Ms: round(pct(latencies, 50)), p95Ms: round(pct(latencies, 95)), maxMs: round(Math.max(...latencies)), chars: latencies.length, landed: typed };
    await cdp.eval(clearField);
    // Long document: the same box holding 60,000 characters, typing at the end.
    const longLength = await cdp.eval(`(async () => { const f = document.activeElement; const set = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(f), "value").set;
      set.call(f, ${JSON.stringify('The quick brown fox jumps over the lazy dog. '.repeat(1334))}); f.dispatchEvent(new Event("input", { bubbles: true }));
      await new Promise(r => setTimeout(r, 300)); f.focus(); f.setSelectionRange(f.value.length, f.value.length); return f.value.length; })()`);
    const longLatencies = await typeText('appended at the end 123');
    const longTyped = await cdp.eval('(() => document.activeElement?.value?.length ?? 0)()');
    result.typingLongText = { startChars: longLength, p50Ms: round(pct(longLatencies, 50)), p95Ms: round(pct(longLatencies, 95)), maxMs: round(Math.max(...longLatencies)), chars: longLatencies.length, landed: longTyped - longLength };
    await cdp.eval(clearField);
    await cdp.eval('(() => document.activeElement?.blur())()');
  }

  // Settings: open, then search (both versions have a settings search field; the Settings Center has one label).
  const settingsOpen = await cdp.eval(`(async () => { const start = performance.now(); location.hash = '#view/settings'; await ${waitFor(stageReady('settings'))}; await ${twoFrames}; return performance.now() - start; })()`);
  await delay(600);
  const search = await cdp.eval(`(async () => { const field = [...document.querySelectorAll('input')].find(input => /search/i.test((input.getAttribute('aria-label') || '') + (input.placeholder || '')));
    if (!field) return null; field.focus(); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    const start = performance.now(); set.call(field, 'font size'); field.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise(r => setTimeout(r, 0)); await ${twoFrames}; const ms = performance.now() - start;
    set.call(field, ''); field.dispatchEvent(new Event('input', { bubbles: true })); return ms; })()`);
  // Settings navigation: deep links that exist in both versions; time until the stage stops changing.
  // The page must change at least once (up to 3 s), then stay quiet for 120 ms with nothing busy.
  const settleStage = `(async start => { let first = null, last = start;
    const inStage = r => (r.target.nodeType === 1 ? r.target : r.target.parentElement)?.closest?.('.dp-module-stage')
      || [...r.addedNodes].some(n => n.nodeType === 1 && (n.matches('.dp-module-stage') || n.querySelector('.dp-module-stage')));
    const observer = new MutationObserver(records => { if (records.some(inStage)) { last = performance.now(); if (first === null) first = last; } });
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
    while (((first === null && performance.now() - start < 3000) || performance.now() - last < 120 || document.querySelector('.dp-module-stage [aria-busy="true"]')) && performance.now() - start < 8000) await new Promise(r => requestAnimationFrame(r));
    observer.disconnect(); return first === null ? null : last - start; })`;
  const pages = [];
  for (const category of ['appearance', 'notifications', 'accounts', 'connections', 'security', 'diagnostics', 'backups', 'updates']) {
    pages.push(await cdp.eval(`(async () => { const start = performance.now(); location.hash = '#settings/${category}'; return ${settleStage}(start); })()`));
    await delay(200);
  }
  const measured = pages.filter(value => typeof value === 'number');
  result.settings = { openMs: round(settingsOpen), searchMs: round(search), pageMedianMs: round(median(measured)), pageMaxMs: measured.length ? round(Math.max(...measured)) : null, pages: pages.map(round) };

  // Layout Explorer, comparison and preview (5.1.5 and later).
  // The first visit is timed on its own (code loading included); the timed open below is a later visit.
  const firstExplorer = await cdp.eval(`(async () => { const start = performance.now(); location.hash = '#settings/layout_explorer';
    const found = await ${waitFor('document.querySelector(\'[data-testid="layout-explorer"]\')', 8000)}; if (found === null) return null; await ${twoFrames}; return performance.now() - start; })()`);
  const hasExplorer = firstExplorer !== null;
  if (hasExplorer) {
    await cdp.eval('(() => { location.hash = "#view/today"; })()');
    await delay(800);
    const explorerMs = await cdp.eval(`(async () => { const start = performance.now(); location.hash = '#settings/layout_explorer';
      await ${waitFor('document.querySelector(\'[data-testid="layout-explorer"]\')')}; await ${twoFrames}; return performance.now() - start; })()`);
    const compareMs = await cdp.eval(`(async () => { const tab = [...document.querySelectorAll('[role="tab"], button')].find(b => b.textContent.trim() === 'Compare');
      if (!tab) return null; const start = performance.now(); tab.click(); await ${waitFor('document.querySelector(\'[data-testid="layout-compare"]\')')}; await ${twoFrames}; return performance.now() - start; })()`);
    // Live previews start on at 900 px and wider: turn the switch off first so every mode times off → frame loaded.
    const previewMs = await cdp.eval(`(async () => { const find = () => [...document.querySelectorAll('[role="switch"]')].find(b => /live preview/i.test(b.textContent) && !b.disabled);
      if (!find()) return null;
      if (find().getAttribute('aria-checked') === 'true') { find().click(); await ${waitFor('!document.querySelector(\'[data-testid="layout-preview-frame"]\') || null')}; await ${twoFrames}; }
      const start = performance.now(); find().click();
      const framed = await ${waitFor('document.querySelector(\'[data-testid="layout-preview-frame"] iframe\')', 10000)}; if (framed === null) return null;
      const loaded = await ${waitFor('(() => { const f = document.querySelector(\'[data-testid="layout-preview-frame"] iframe\'); return f && f.contentDocument && f.contentDocument.querySelector(".dp-module-stage"); })()', 20000)};
      return loaded === null ? null : performance.now() - start; })()`);
    // Find a feature (5.1.12 and later): the first open loads its own chunk; then one search, typed as a whole word.
    const findFeature = await cdp.eval(`(async () => { const tab = document.querySelector('#lx-tab-features');
      if (!tab) return null; const start = performance.now(); tab.click();
      const shown = await ${waitFor('document.querySelector(\'[data-testid="layout-features"] [data-feature]\')', 8000)}; if (shown === null) return null;
      await ${twoFrames}; const openMs = performance.now() - start;
      const input = document.querySelector('[data-testid="layout-features"] input');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      const searchStart = performance.now(); setter.call(input, 'alarm'); input.dispatchEvent(new Event('input', { bubbles: true }));
      await ${waitFor('document.querySelectorAll(\'[data-testid="layout-features"] [data-feature]\').length < 10 || null')}; await ${twoFrames};
      return { openMs, searchMs: performance.now() - searchStart, features: document.querySelectorAll('[data-testid="layout-features"] [data-feature]').length }; })()`);
    result.layoutExplorer = { firstOpenMs: round(firstExplorer), openMs: round(explorerMs), compareMs: round(compareMs), previewMs: round(previewMs),
      ...(findFeature ? { findFeatureOpenMs: round(findFeature.openMs), findFeatureSearchMs: round(findFeature.searchMs) } : {}) };

    // Whole-app layout switch from the presentation modes page and back, keeping module overrides.
    const target = mode === 'computer' ? 'advanced' : 'computer';
    const switchTo = async next => cdp.eval(`(async () => { location.hash = '#settings/presentation_modes';
      await ${waitFor('document.querySelector(\'[data-testid="presentation-modes-panel"] [data-mode="' + next + '"]\')')};
      await ${twoFrames}; const start = performance.now();
      document.querySelector('[data-testid="presentation-modes-panel"] [data-mode="${next}"]').click(); await ${twoFrames};
      // With module overrides the panel asks whether to keep them; without, the choice applies at once.
      const keep = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Keep their own layouts'); if (keep) keep.click();
      const done = await ${waitFor('document.documentElement.dataset.presentation === "' + next + '"')}; await ${twoFrames};
      return done === null ? null : performance.now() - start; })()`);
    await takeWrites();
    const forward = await switchTo(target);
    await delay(1200);
    const back = await switchTo(mode);
    result.layoutSwitch = { to: target, forwardMs: round(forward), backMs: round(back) };
    await delay(800);
    result.writes.layoutSwitchAndBack = await takeWrites();

    // One module's own layout: change it in Module layouts, then open the module in that layout.
    const moduleSelect = id => `document.querySelector('[data-testid="module-layouts-panel"] [data-module="${id}"] select')`;
    const setModuleLayout = (id, value) => cdp.eval(`(async () => {
      if (!location.hash.startsWith('#settings/module_customization')) location.hash = '#settings/module_customization';
      if ((await ${waitFor(moduleSelect(id), 10000)}) === null) return null; await ${twoFrames};
      const select = ${moduleSelect(id)}; const value = ${JSON.stringify(value)} ?? [...select.options].map(o => o.value).find(v => !['inherit', '${mode}'].includes(v) && !(window.__used || []).includes(v));
      (window.__used = window.__used || []).push(value);
      const start = performance.now(); const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
      set.call(select, value); select.dispatchEvent(new Event('change', { bubbles: true })); await ${twoFrames};
      const confirm = document.querySelector('[data-testid="confirm-layout-change"]'); if (confirm) confirm.click();
      const ok = await ${waitFor(`${moduleSelect(id)} && ${moduleSelect(id)}.value === window.__used[window.__used.length - 1]`, 5000)}; await ${twoFrames};
      return ok === null ? null : { ms: performance.now() - start, value }; })()`);
    const navTo = view => cdp.eval(`(async () => { const start = performance.now(); location.hash = '#view/${view}';
      const waited = await ${waitFor(stageReady(view), 15000)}; await ${twoFrames}; return waited === null ? null : performance.now() - start; })()`);
    await cdp.eval('(() => { window.__used = []; })()');
    const own = await setModuleLayout('tasks', null);
    await delay(500);
    const openOwn = [];
    for (let i = 0; i < 3; i += 1) { await navTo('notes'); await delay(250); openOwn.push(await navTo('tasks')); await delay(250); }
    result.moduleLayout = { module: 'tasks', layout: own?.value ?? null, changeMs: round(own?.ms ?? null), openMs: round(median(openOwn)) };

    // Mixed layouts: three modules on their own layouts, then the same navigation rounds as above.
    const chores = await setModuleLayout('chores', null);
    const shopping = await setModuleLayout('shopping', null);
    await delay(500);
    const mixed = Object.fromEntries(NAV_VIEWS.map(view => [view, []]));
    for (let round_ = 0; round_ < 3; round_ += 1) {
      for (const view of NAV_VIEWS) { mixed[view].push(await navTo(view)); await delay(250); }
    }
    const mixedNav = Object.fromEntries(NAV_VIEWS.map(view => [view, round(median(mixed[view]))]));
    result.mixedLayouts = { overrides: { tasks: own?.value, chores: chores?.value, shopping: shopping?.value }, navigationMedianMs: round(median(Object.values(mixedNav))), navigation: mixedNav };
    for (const id of ['tasks', 'chores', 'shopping']) await setModuleLayout(id, 'inherit');
    await delay(500);

    // Panel resizing (Computer): keyboard steps on the sidebar separator, keystroke to painted frame.
    if (mode === 'computer') {
      await navTo('tasks');
      const hasSeparator = await cdp.eval('(() => { const s = document.querySelector(\'.dp-cs-resizer[role="separator"]\'); if (!s) return false; s.focus(); return document.activeElement === s; })()');
      if (hasSeparator) {
        const steps = [];
        for (const key of [...Array(10).fill('ArrowRight'), ...Array(10).fill('ArrowLeft')]) {
          const code = key === 'ArrowRight' ? 39 : 37;
          await cdp.eval('(() => { window.__keyAt = performance.now(); })()');
          await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code: key, windowsVirtualKeyCode: code, nativeVirtualKeyCode: code });
          await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code: key, windowsVirtualKeyCode: code, nativeVirtualKeyCode: code });
          steps.push(await cdp.eval(`(async () => { await ${twoFrames}; return performance.now() - window.__keyAt; })()`));
        }
        const finalWidth = await cdp.eval('(() => document.querySelector(\'.dp-cs-resizer[role="separator"]\')?.getAttribute("aria-valuenow"))()');
        result.panelResize = { steps: steps.length, p50Ms: round(pct(steps, 50)), maxMs: round(Math.max(...steps)), finalValue: finalWidth };
      }
    }

    // Applying a built-in layout profile through its confirmation (last, because it changes the layout).
    const profileName = mode === 'advanced' ? 'Desktop Productivity' : 'Detailed Power User';
    const profileMode = mode === 'advanced' ? 'computer' : 'advanced';
    result.profileApply = await cdp.eval(`(async () => { location.hash = '#settings/layout_profiles';
      if ((await ${waitFor('document.querySelector(\'[data-testid="layout-profiles-panel"]\')', 10000)}) === null) return null; await ${twoFrames};
      const item = [...document.querySelectorAll('[data-testid="layout-profiles-panel"] [role="listitem"]')].find(el => el.textContent.includes(${JSON.stringify(profileName)}));
      const apply = item && [...item.querySelectorAll('button')].find(b => b.textContent.trim().startsWith('Apply'));
      if (!apply || apply.disabled) return null;
      const start = performance.now(); apply.click();
      if ((await ${waitFor('document.querySelector(\'[data-testid="confirm-layout-change"]\')', 5000)}) === null) return null;
      const confirmShownMs = performance.now() - start; const applyAt = performance.now();
      document.querySelector('[data-testid="confirm-layout-change"]').click();
      const done = await ${waitFor(`document.documentElement.dataset.presentation === "${profileMode}"`, 10000)}; await ${twoFrames};
      return { profile: ${JSON.stringify(profileName)}, confirmShownMs: Math.round(confirmShownMs * 10) / 10, appliedMs: done === null ? null : Math.round((performance.now() - applyAt) * 10) / 10 }; })()`);
  }
  cdp.close();
} finally {
  browser.proc.kill();
  server.close();
  await delay(300);
  await rm(browser.profile, { recursive: true, force: true }).catch(() => {});
}
const text = `${JSON.stringify(result, null, 1)}\n`;
if (args.out) await writeFile(path.resolve(args.out), text);
process.stdout.write(text);
