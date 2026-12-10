// Prompt 2.4.1A5: the headless-browser harness of the design audit (scripts/design-audit.mjs).
//
// The same mechanics as the protected interaction audit (scripts/interaction-audit.mjs keeps its own private copies and
// is not changed by A5): a static server for the production build that answers /api/ with 503, Chrome over the DevTools
// protocol with a temporary profile, and seeding of the deterministic fixture into IndexedDB from a same-origin page
// where the application is not running.

import { spawn } from 'node:child_process';
import { access, mkdtemp, readFile, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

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

export async function findBrowser() {
  for (const candidate of BROWSERS) {
    try { await access(candidate); return candidate; } catch { /* next */ }
  }
  throw new Error('No Chrome or Edge binary found. Set CHROME_PATH.');
}

export function serve(dist) {
  const root = path.resolve(dist);
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', 'http://localhost');
      let rel = decodeURIComponent(url.pathname);
      if (rel.startsWith('/api/')) { res.writeHead(503).end(); return; }
      if (rel.endsWith('/')) rel += 'index.html';
      const file = path.resolve(root, `.${rel}`);
      if (!file.startsWith(root)) { res.writeHead(403).end(); return; }
      let target = file;
      const info = await stat(target).catch(() => null);
      if (!info?.isFile()) {
        if (rel.startsWith('/assets/') || path.extname(rel)) { res.writeHead(404).end(); return; }
        target = path.join(root, 'index.html');
      }
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(target).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      res.end(await readFile(target));
    } catch (error) {
      res.writeHead(500).end(String(error));
    }
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server)));
}

export class Cdp {
  constructor(url) { this.url = url; this.id = 1; this.pending = new Map(); this.listeners = new Map(); }
  on(method, listener) { this.listeners.set(method, [...(this.listeners.get(method) ?? []), listener]); }
  async connect() {
    this.ws = new WebSocket(this.url);
    await new Promise((resolve, reject) => { this.ws.addEventListener('open', resolve, { once: true }); this.ws.addEventListener('error', reject, { once: true }); });
    this.ws.addEventListener('message', event => {
      const message = JSON.parse(String(event.data));
      if (message.id && this.pending.has(message.id)) {
        const { resolve, reject } = this.pending.get(message.id);
        this.pending.delete(message.id);
        if (message.error) reject(new Error(`${message.error.code}: ${message.error.message}`)); else resolve(message.result);
      } else if (message.method) {
        for (const listener of this.listeners.get(message.method) ?? []) listener(message.params);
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

export async function launch(browserPath) {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'planaday-design-'));
  const proc = spawn(browserPath, [
    '--headless=new', `--user-data-dir=${profile}`, '--remote-debugging-port=0', '--no-first-run', '--no-default-browser-check',
    '--disable-background-networking', '--disable-sync', '--disable-extensions', '--no-proxy-server', '--hide-scrollbars',
    '--disable-renderer-backgrounding', '--disable-background-timer-throttling', '--force-device-scale-factor=1',
    '--font-render-hinting=none', '--disable-lcd-text', '--window-size=1920,1080',
    ...(process.platform === 'linux' ? ['--no-sandbox'] : []), 'about:blank',
  ], { stdio: 'ignore' });
  const deadline = Date.now() + 45_000;
  while (Date.now() < deadline) {
    const port = Number((await readFile(path.join(profile, 'DevToolsActivePort'), 'utf8').catch(() => '')).split('\n', 1)[0]);
    if (port > 0) {
      const origin = `http://127.0.0.1:${port}`;
      const version = await fetch(`${origin}/json/version`).then(res => (res.ok ? res.json() : null)).catch(() => null);
      if (version) return { proc, origin, profile, wsUrl: version.webSocketDebuggerUrl, product: version.Browser };
    }
    await delay(250);
  }
  proc.kill();
  throw new Error('The browser did not start.');
}

export const waitForApp = `(async () => {
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    const root = document.getElementById('root');
    if (root && (root.innerText || '').trim().length > 20 && document.querySelector('main#dp-main-content')) return true;
    await new Promise(r => setTimeout(r, 100));
  }
  return false;
})()`;

/** Seeds records, settings and device preferences (and the sample song that makes the mini player show). */
export const seed = (data) => `(async () => {
  const data = ${JSON.stringify(data)};
  const name = localStorage.getItem('planaday.active-account-database') || 'dayplana-v2';
  const db = await new Promise((resolve, reject) => { const r = indexedDB.open(name); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); r.onblocked = () => reject(new Error('database open blocked')); setTimeout(() => reject(new Error('database open timed out')), 10000); });
  await new Promise((resolve, reject) => {
    const tx = db.transaction(['records', 'settings'], 'readwrite');
    tx.objectStore('records').clear();
    tx.objectStore('settings').clear();
    for (const record of data.records) tx.objectStore('records').put(record);
    tx.objectStore('settings').put(data.settings);
    tx.objectStore('settings').put({ id: 'device-prefs', presentationMode: data.mode, phoneModeRecommendationDismissed: true,
      ...(data.timeBar === 'off' ? { timeBar: { nextAlarm: false } } : {}) });
    tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error);
  });
  db.close();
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

export const textScaleScript = (scale) => `(() => { if (document.getElementById('audit-text-scale')) return;
  const root = document.documentElement; const base = parseFloat(getComputedStyle(root).getPropertyValue('--dp-font-size')) || 16;
  const style = document.createElement('style'); style.id = 'audit-text-scale';
  style.textContent = ':root { --dp-font-size: ' + (base * ${scale} / 100) + 'px !important; font-size: ${scale}% !important; }';
  document.head.appendChild(style); })()`;

export function watchErrors(cdp) {
  const state = { exceptions: [], consoleErrors: [] };
  cdp.on('Runtime.exceptionThrown', params => {
    const details = params.exceptionDetails ?? {};
    state.exceptions.push(String(details.exception?.description ?? details.text ?? 'exception').split('\n')[0].slice(0, 200));
  });
  cdp.on('Runtime.consoleAPICalled', params => {
    if (params.type !== 'error') return;
    state.consoleErrors.push(params.args.map(arg => arg.value ?? arg.description ?? '').join(' ').split('\n')[0].slice(0, 200));
  });
  return { take: () => ({ exceptions: state.exceptions.splice(0), consoleErrors: state.consoleErrors.splice(0) }) };
}
