const http = require('node:http');
const https = require('node:https');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { app, BrowserWindow, Menu, Tray, ipcMain, nativeImage, dialog, safeStorage, session, shell } = require('electron');
const { createDesktopVault } = require('./secureVault.cjs');
const { createDesktopUpdater } = require('./updater.cjs');
const { createNetworkInfo } = require('./network.cjs');
const {
  LOCAL_HOST,
  LOCAL_PORT,
  EXPECTED_LOCAL_ORIGIN,
  LOOPBACK_PROBE_PATH,
  bindStrictLocalServer,
  resolveUserDataDir,
  detectLegacyProfiles,
} = require('./storageIdentity.cjs');

// AUDIT-018: pin the Windows profile folder before anything reads userData or takes the single-instance lock.
const userDataResolution = resolveUserDataDir({
  appDataDir: app.getPath('appData'),
  currentUserDataDir: app.getPath('userData'),
  hasUserDataDirSwitch: app.commandLine.hasSwitch('user-data-dir'),
});
if (userDataResolution.pinned && path.resolve(app.getPath('userData')) !== path.resolve(userDataResolution.dir)) {
  app.setPath('userData', userDataResolution.dir);
}

const activeDesktopDownloads = new Map();
const MAX_ARTWORK_BYTES = 10 * 1024 * 1024; // 10 MiB
const MAX_EMBEDDED_SCAN_BYTES = 12 * 1024 * 1024; // 12 MiB read-only prefix scan
const SHA256_HEX_RE = /^[0-9a-f]{64}$/;
const ARTWORK_FILE_RE = /^([0-9a-f]{64})\.(jpg|png|webp)$/;

function getOfflineMusicDir(profileScope) {
  const safeScope = String(profileScope || 'default').replace(/[^a-zA-Z0-9_-]/g, '_');
  const dir = path.join(app.getPath('userData'), 'offline-music', safeScope);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function getOfflineArtworkRootDir() {
  const dir = path.join(app.getPath('userData'), 'offline-artwork');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function getOfflineArtworkTierDir(pinned) {
  const tier = pinned ? 'pinned' : 'cache';
  const dir = path.join(getOfflineArtworkRootDir(), tier);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function normalizeArtworkExt(ext) {
  const lower = String(ext || '').trim().toLowerCase();
  if (lower === 'jpeg') return 'jpg';
  if (lower === 'jpg' || lower === 'png' || lower === 'webp') return lower;
  return null;
}

function getArtworkMimeForExt(ext) {
  const lower = String(ext || '').toLowerCase();
  if (lower === '.jpg' || lower === '.jpeg' || lower === 'jpg') return 'image/jpeg';
  if (lower === '.png' || lower === 'png') return 'image/png';
  if (lower === '.webp' || lower === 'webp') return 'image/webp';
  return null;
}

function detectImageMagicMime(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return 'image/webp';
  }
  return null;
}

function hasValidArtworkFileHeader(fullPath) {
  try {
    const stat = fs.statSync(fullPath);
    if (!stat.isFile() || stat.size < 12 || stat.size > MAX_ARTWORK_BYTES) return false;
    const fd = fs.openSync(fullPath, 'r');
    try {
      const hdr = Buffer.alloc(12);
      const bytesRead = fs.readSync(fd, hdr, 0, 12, 0);
      return bytesRead === 12 && detectImageMagicMime(hdr) !== null;
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return false;
  }
}

function findOfflineArtworkFile(hash, pinnedHint) {
  const tiers = typeof pinnedHint === 'boolean' ? [pinnedHint, !pinnedHint] : [true, false];
  for (const p of tiers) {
    const dir = getOfflineArtworkTierDir(p);
    for (const ext of ['jpg', 'png', 'webp']) {
      const fileName = `${hash}.${ext}`;
      const fullPath = path.join(dir, fileName);
      if (fs.existsSync(fullPath) && hasValidArtworkFileHeader(fullPath)) {
        return { fullPath, pinned: p, tier: p ? 'pinned' : 'cache', fileName };
      }
    }
  }
  return null;
}

function getAudioMimeForExt(ext) {
  const map = {
    '.mp3': 'audio/mpeg',
    '.flac': 'audio/flac',
    '.m4a': 'audio/mp4',
    '.aac': 'audio/aac',
    '.ogg': 'audio/ogg',
    '.opus': 'audio/opus',
    '.wav': 'audio/wav',
    '.webm': 'audio/webm',
  };
  return map[ext.toLowerCase()] || 'application/octet-stream';
}

function computeDirBytes(dir) {
  let total = 0;
  try {
    for (const name of fs.readdirSync(dir)) {
      const stat = fs.statSync(path.join(dir, name));
      if (stat.isFile()) total += stat.size;
    }
  } catch {
    // ignore
  }
  return total;
}

let mainWindow = null;
const secondaryWindows = new Set();
let automaticUpdateWindow = null;
let tray = null;
let isQuitting = false;
let localServer = null;
let localServerUrl = null;
let pendingOpenFiles = [];

const SUPPORTED_OPEN_EXTS = new Set(['.pdf', '.dmtheme']);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
};

/** Build a genuine 32x32 amber & cream Planaday "P" PNG buffer for Windows/macOS/Linux Tray & Window icons. */
function buildPlanadayIconPng() {
  const w = 32;
  const h = 32;
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    for (let x = 0; x < w; x++) {
      const idx = y * (w * 4 + 1) + 1 + x * 4;
      const dx = Math.max(0, Math.abs(x - 15.5) - 10.5);
      const dy = Math.max(0, Math.abs(y - 15.5) - 10.5);
      const inRounded = dx * dx + dy * dy <= 25;
      if (!inRounded) continue;
      const inStem = x >= 10 && x <= 13 && y >= 7 && y <= 24;
      const inTop = y >= 7 && y <= 9 && x >= 10 && x <= 19;
      const inMid = y >= 15 && y <= 17 && x >= 10 && x <= 19;
      const distBowl = Math.hypot((x - 18) / 4.5, (y - 12) / 5);
      const inBowl = x >= 17 && y >= 7 && y <= 17 && distBowl >= 0.55 && distBowl <= 1.08;
      if (inStem || inTop || inMid || inBowl) {
        raw[idx] = 250;
        raw[idx + 1] = 246;
        raw[idx + 2] = 238;
        raw[idx + 3] = 255;
      } else {
        raw[idx] = 169;
        raw[idx + 1] = 116;
        raw[idx + 2] = 52;
        raw[idx + 3] = 255;
      }
    }
  }
  const crc32 = (buf) => {
    let c = 0xffffffff;
    for (const b of buf) {
      c ^= b;
      for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
    return (c ^ 0xffffffff) >>> 0;
  };
  const makeChunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const t = Buffer.from(type, 'ascii');
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
    return Buffer.concat([len, t, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', zlib.deflateSync(raw)),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

function extractSupportedFilesFromArgv(argv) {
  const out = [];
  for (const arg of argv || []) {
    if (!arg || arg.startsWith('-')) continue;
    const ext = path.extname(arg).toLowerCase();
    if (SUPPORTED_OPEN_EXTS.has(ext) && fs.existsSync(arg)) {
      out.push(path.resolve(arg));
    }
  }
  return out;
}

function deliverFileToRenderer(targetWin, filePath) {
  try {
    if (!targetWin || targetWin.isDestroyed()) return;
    const ext = path.extname(filePath).toLowerCase();
    if (!SUPPORTED_OPEN_EXTS.has(ext)) return;
    const stat = fs.statSync(filePath);
    if (stat.size > 64 * 1024 * 1024) return;
    const bytes = fs.readFileSync(filePath);
    targetWin.webContents.send('planaday:open-file', {
      fileName: path.basename(filePath),
      ext,
      base64: bytes.toString('base64'),
    });
  } catch {
    // Non-fatal if file is unreadable
  }
}

function createLocalRequestHandler(webRoot) {
  return (req, res) => {
    const reqPath = (req.url || '/').split('?')[0];
    if (reqPath === LOOPBACK_PROBE_PATH) {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ app: 'planaday-desktop', origin: EXPECTED_LOCAL_ORIGIN }));
      return;
    }
    if (reqPath.startsWith('/offline-artwork/')) {
      const parts = reqPath.replace(/^\/offline-artwork\//, '').split('/');
      if (parts.length !== 2 || (parts[0] !== 'pinned' && parts[0] !== 'cache')) {
        res.writeHead(400);
        res.end('Bad request');
        return;
      }
      const tier = parts[0];
      let decodedName = '';
      try {
        decodedName = decodeURIComponent(parts[1]);
      } catch {
        res.writeHead(400);
        res.end('Bad request');
        return;
      }
      const match = ARTWORK_FILE_RE.exec(decodedName);
      if (!match) {
        res.writeHead(400);
        res.end('Invalid artwork key');
        return;
      }
      const tierDir = path.resolve(getOfflineArtworkTierDir(tier === 'pinned'));
      const fullPath = path.resolve(tierDir, decodedName);
      if (!fullPath.startsWith(tierDir + path.sep) || !fs.existsSync(fullPath) || !hasValidArtworkFileHeader(fullPath)) {
        res.writeHead(404);
        res.end('Offline artwork not found');
        return;
      }
      const stat = fs.statSync(fullPath);
      const mime = getArtworkMimeForExt(match[2]);
      if (!mime) {
        res.writeHead(415);
        res.end('Unsupported artwork type');
        return;
      }
      res.writeHead(200, {
        'Content-Type': mime,
        'Content-Length': stat.size,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'public, max-age=31536000, immutable',
      });
      fs.createReadStream(fullPath).pipe(res);
      return;
    }
    if (reqPath.startsWith('/offline-music/')) {
      const parts = reqPath.replace(/^\/offline-music\//, '').split('/');
      if (parts.length !== 2) {
        res.writeHead(400);
        res.end('Bad request');
        return;
      }
      const safeScope = parts[0].replace(/[^a-zA-Z0-9_-]/g, '_');
      const safeFile = path.basename(decodeURIComponent(parts[1]));
      const scopeDir = getOfflineMusicDir(safeScope);
      const fullPath = path.resolve(scopeDir, safeFile);
      if (!fullPath.startsWith(scopeDir + path.sep) || !fs.existsSync(fullPath)) {
        res.writeHead(404);
        res.end('Offline track not found');
        return;
      }
      const stat = fs.statSync(fullPath);
      const mime = getAudioMimeForExt(path.extname(fullPath));
      const range = req.headers.range;
      if (range) {
        const m = /bytes=(\d*)-(\d*)/.exec(range);
        const start = m && m[1] ? Number(m[1]) : 0;
        const end = m && m[2] ? Math.min(stat.size - 1, Number(m[2])) : stat.size - 1;
        if (start >= stat.size || start > end) {
          res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` });
          res.end();
          return;
        }
        res.writeHead(206, {
          'Content-Type': mime,
          'Content-Range': `bytes ${start}-${end}/${stat.size}`,
          'Accept-Ranges': 'bytes',
          'Content-Length': end - start + 1,
        });
        fs.createReadStream(fullPath, { start, end }).pipe(res);
      } else {
        res.writeHead(200, {
          'Content-Type': mime,
          'Accept-Ranges': 'bytes',
          'Content-Length': stat.size,
        });
        fs.createReadStream(fullPath).pipe(res);
      }
      return;
    }
    if (reqPath.startsWith('/api/')) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          error:
            'Local desktop bundle has no built-in sync API. Set your Docker LAN or Tailscale Server URL in Settings → 3-Mode Sync & Storage.',
        })
      );
      return;
    }
    const resolvedWebRoot = path.resolve(webRoot);
    let decodedPath = '/';
    try {
      decodedPath = decodeURIComponent(reqPath);
    } catch {
      res.writeHead(400);
      res.end('Bad request');
      return;
    }
    const relativeReq = decodedPath === '/' ? 'index.html' : decodedPath.replace(/^\/+/, '');
    let filePath = path.resolve(resolvedWebRoot, relativeReq);
    // Enforce strict directory containment so path-traversal URLs cannot read host files
    if (filePath !== resolvedWebRoot && !filePath.startsWith(resolvedWebRoot + path.sep)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }
    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      filePath = path.join(resolvedWebRoot, 'index.html');
    }
    const ext = path.extname(filePath).toLowerCase();
    fs.readFile(filePath, (err, data) => {
      if (err) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
      res.end(data);
    });
  };
}

async function ensureLocalStaticServer({ interactive = true } = {}) {
  if (localServerUrl) return localServerUrl;
  const webRoot = fs.existsSync(path.join(__dirname, 'web'))
    ? path.join(__dirname, 'web')
    : path.resolve(__dirname, '../dist');
  const handler = createLocalRequestHandler(webRoot);

  const result = await bindStrictLocalServer({
    createServer: () => http.createServer(handler),
    host: LOCAL_HOST,
    port: LOCAL_PORT,
    onConflict: async ({ dialogSpec }) => {
      if (!interactive) return 'quit';
      const choice = await dialog.showMessageBox(dialogSpec);
      return choice.response === 0 ? 'retry' : 'quit';
    },
  });

  if (!result.ok) {
    return null;
  }

  localServer = result.server;
  localServerUrl = result.origin;
  return localServerUrl;
}

async function startLocalStaticServer() {
  const url = await ensureLocalStaticServer({ interactive: false });
  if (!url) {
    throw new Error(`Planaday local storage origin (${EXPECTED_LOCAL_ORIGIN}) is unavailable.`);
  }
  return url;
}

function attachWindowSecurityGuards(win, allowedOrigin) {
  // PD-020: Restrict external window opens & unexpected top-level navigations away from local bundle
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  const guard = (event) => {
    if (!event.isMainFrame) return;
    const target = URL.parse(event.url);
    if (!target || target.origin !== allowedOrigin || target.username || target.password) {
      event.preventDefault();
    }
  };
  win.webContents.on('will-navigate', guard);
  win.webContents.on('will-redirect', guard);
}

async function openAdditionalWindow(appIcon) {
  const localUrl = await startLocalStaticServer();
  if (automaticUpdateWindow) return null;
  const win = new BrowserWindow({
    width: 1240,
    height: 820,
    minWidth: 380,
    minHeight: 560,
    icon: appIcon,
    title: 'Planaday — Workspace Window',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      additionalArguments: [`--planaday-app-version=${app.getVersion()}`],
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  attachWindowSecurityGuards(win, localUrl);
  secondaryWindows.add(win);
  win.on('closed', () => secondaryWindows.delete(win));
  await win.loadURL(localUrl);
  return win;
}

function createTray(appIcon) {
  tray = new Tray(appIcon);
  tray.setToolTip('Planaday — Running in background for alarms & timers');
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Open Planaday', click: () => showMainWindow() },
      { label: 'New Workspace Window', click: () => void openAdditionalWindow(appIcon) },
      { type: 'separator' },
      {
        label: 'Quit Planaday',
        click: () => {
          isQuitting = true;
          app.quit();
        },
      },
    ])
  );
  tray.on('double-click', () => showMainWindow());
}

function showMainWindow() {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

async function createWindow(appIcon) {
  const localUrl = await startLocalStaticServer();

  mainWindow = new BrowserWindow({
    width: 1360,
    height: 880,
    minWidth: 380,
    minHeight: 560,
    icon: appIcon,
    title: 'Planaday — Personal & Professional Planner',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      additionalArguments: [`--planaday-app-version=${app.getVersion()}`],
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false, // Keep timers & alarms ticking accurately while minimized to tray
    },
  });

  attachWindowSecurityGuards(mainWindow, localUrl);
  await mainWindow.loadURL(localUrl);

  mainWindow.webContents.on('did-finish-load', () => {
    for (const fp of pendingOpenFiles) {
      deliverFileToRenderer(mainWindow, fp);
    }
    pendingOpenFiles = [];
  });

  // Minimize to background tray instead of quitting so alarms & timers fire without Chrome open
  mainWindow.on('close', (e) => {
    if (!isQuitting) {
      e.preventDefault();
      mainWindow.hide();
    }
  });
}

pendingOpenFiles = extractSupportedFilesFromArgv(process.argv);

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  isQuitting = true;
  app.quit();
} else {
  app.on('second-instance', (_event, argv) => {
    const files = extractSupportedFilesFromArgv(argv);
    if (!mainWindow || mainWindow.isDestroyed()) {
      pendingOpenFiles.push(...files);
      return;
    }
    showMainWindow();
    for (const fp of files) {
      deliverFileToRenderer(mainWindow, fp);
    }
  });

  app.whenReady().then(async () => {
    // Cover direct Chromium media requests before the service worker controls a window.
    const protectedRedirects = new Set();
    const webRequest = session.defaultSession.webRequest;
    webRequest.onBeforeRedirect(({ id, url }) => {
      const target = new URL(url);
      if (/\/api\/navidrome\/media\//i.test(target.pathname) ||
          (/\/rest\/(?:stream|getCoverArt)\.view$/i.test(target.pathname) &&
           (target.searchParams.has('t') || target.searchParams.has('p')))) {
        protectedRedirects.add(id);
      }
    });
    webRequest.onBeforeRequest(({ id }, callback) => callback({ cancel: protectedRedirects.delete(id) }));
    webRequest.onErrorOccurred(({ id }) => { protectedRedirects.delete(id); });
    webRequest.onCompleted(({ id }) => { protectedRedirects.delete(id); });

    // AUDIT-018: Establish the strict local storage origin BEFORE creating any tray or window.
    // Never fall back to a random port that would hide existing IndexedDB data behind an empty origin.
    const verifiedOrigin = await ensureLocalStaticServer({ interactive: true });
    if (!verifiedOrigin) {
      isQuitting = true;
      app.quit();
      return;
    }

    const appIcon = nativeImage.createFromBuffer(buildPlanadayIconPng());
    createTray(appIcon);

    ipcMain.handle('planaday:get-storage-identity', () => ({
      expectedOrigin: EXPECTED_LOCAL_ORIGIN,
      actualOrigin: localServerUrl,
      localPort: LOCAL_PORT,
      userDataDir: app.getPath('userData'),
      offlineMusicRootDir: path.join(app.getPath('userData'), 'offline-music'),
      offlineArtworkRootDir: path.join(app.getPath('userData'), 'offline-artwork'),
      singleInstanceLockHeld: gotSingleInstanceLock,
      userDataPinned: userDataResolution.pinned,
      userDataSource: userDataResolution.source,
      legacyProfiles: detectLegacyProfiles({
        appDataDir: app.getPath('appData'),
        activeUserDataDir: app.getPath('userData'),
      }),
      desktopVersion: app.getVersion(),
      electronVersion: process.versions.electron || null,
      chromiumVersion: process.versions.chrome || null,
      nodeVersion: process.versions.node || null,
      windowsBuild: process.platform === 'win32' ? require('node:os').release() : null,
      platform: process.platform,
    }));

    // Prompt 1.6: OS-protected credential vault (DPAPI). Only Planaday's own local origin may use it.
    const desktopVault = createDesktopVault({ safeStorage, userDataDir: () => app.getPath('userData') });
    const fromPlanaday = (event) => {
      const url = event.senderFrame?.url || '';
      return url === EXPECTED_LOCAL_ORIGIN || url.startsWith(`${EXPECTED_LOCAL_ORIGIN}/`);
    };
    const vaultHandler = (operation) => (event, input) => {
      if (!fromPlanaday(event)) throw new Error('Vault access refused');
      return desktopVault[operation](input);
    };
    ipcMain.handle('planaday:vault-status', vaultHandler('status'));
    ipcMain.handle('planaday:vault-read', vaultHandler('read'));
    ipcMain.handle('planaday:vault-write', vaultHandler('write'));
    ipcMain.handle('planaday:vault-remove', vaultHandler('remove'));

    // Prompt 1.10C: verified portable self-update. Only Planaday's own origin may use it; the renderer passes the signed
    // channel document, which the main process verifies again with the bundled verifier before downloading anything.
    const desktopUpdater = createDesktopUpdater({
      app,
      shell,
      userDataDir: () => app.getPath('userData'),
      loadVerifier: () => require('./updateVerifier.cjs'),
      quit: () => {
        isQuitting = true;
        app.quit();
      },
    });
    const updateHandler = (channel, handler) => {
      ipcMain.handle(channel, async (event, input) => {
        if (!fromPlanaday(event)) throw new Error('Update access refused');
        return handler(event, input);
      });
    };
    updateHandler('planaday:update-info', () => desktopUpdater.info());
    updateHandler('planaday:update-environment', () => desktopUpdater.environment());
    // Prompt 2.4.1A4 (D-A3-002): the connection type, cost and connectivity from Windows, on request only.
    const networkInfo = createNetworkInfo();
    updateHandler('planaday:network-info', (_event, input) => networkInfo.query({ fresh: Boolean(input && input.fresh === true) }));
    updateHandler('planaday:update-download', (event, input) => desktopUpdater.download(input, (progress) => {
      if (!event.sender.isDestroyed()) event.sender.send('planaday:update-progress', progress);
    }));
    updateHandler('planaday:update-cancel', () => desktopUpdater.cancel());
    updateHandler('planaday:update-staged', () => desktopUpdater.staged());
    updateHandler('planaday:update-discard', () => desktopUpdater.discard());
    // Relaunch with the same profile the user started, so the new version opens the same data.
    const relaunchArguments = app.commandLine.hasSwitch('user-data-dir')
      ? [`--user-data-dir=${app.commandLine.getSwitchValue('user-data-dir')}`] : [];
    updateHandler('planaday:update-install', () => desktopUpdater.install({ relaunchArguments }));
    updateHandler('planaday:update-install-auto', async event => {
      const sender = event.sender;
      let frozenWindow = null;
      let committed = false;
      try {
        const result = await desktopUpdater.install({ relaunchArguments, beforeCommit: async () => {
          const windows = BrowserWindow.getAllWindows();
          if (automaticUpdateWindow || windows.length !== 1 || windows[0] !== mainWindow || mainWindow.webContents !== sender
            || event.senderFrame !== sender.mainFrame || !mainWindow.isEnabled()) {
            return 'Planaday could not safely coordinate its open windows.';
          }
          // No user input may start new work after the renderer grants a commit. The renderer fences persisted timing
          // writes while this window is disabled; the helper starts only after a fresh, same-window response.
          frozenWindow = mainWindow;
          automaticUpdateWindow = frozenWindow;
          frozenWindow.setEnabled(false);
          const request = crypto.randomUUID();
          return new Promise(resolve => {
            const channel = 'planaday:update-commit-response';
            const finish = value => {
              clearTimeout(timeout);
              ipcMain.removeListener(channel, receive);
              resolve(value);
            };
            const receive = (reply, id, hold) => {
              if (reply.sender !== sender || reply.senderFrame !== sender.mainFrame || id !== request || !fromPlanaday(reply)) return;
              if (BrowserWindow.getAllWindows().length !== 1 || frozenWindow.isDestroyed()) finish('Planaday changed windows during the safety check.');
              else finish(hold === null || typeof hold === 'string' && hold.trim() ? hold : 'Planaday could not verify restart safety.');
            };
            const timeout = setTimeout(() => finish('Planaday could not verify restart safety in time.'), 4_000);
            ipcMain.on(channel, receive);
            try { sender.send('planaday:update-commit-check', request); }
            catch { finish('Planaday could not reach the window to verify restart safety.'); }
          });
        } });
        committed = result.ok;
        return result;
      } finally {
        if (!committed && frozenWindow) {
          automaticUpdateWindow = null;
          if (!frozenWindow.isDestroyed()) frozenWindow.setEnabled(true);
        }
      }
    });
    updateHandler('planaday:update-open-release', (_event, url) => desktopUpdater.openReleasePage(url));
    updateHandler('planaday:update-last-result', () => desktopUpdater.takeLastResult());
    // The renderer confirms once Planaday has actually rendered; without it the helper restores the previous program.
    updateHandler('planaday:update-confirm-startup', () => desktopUpdater.confirmStartup());

    ipcMain.handle('planaday:new-window', async () => {
      return { ok: !!(await openAdditionalWindow(appIcon)) };
    });
    ipcMain.handle('planaday:print', (event) => {
      event.sender.print({ silent: false, printBackground: true });
      return { ok: true };
    });

    // Dedicated Electron filesystem offline music storage (outside Planaday IndexedDB & backups!)
    ipcMain.handle('planaday:music-download', async (event, opts) => {
      const { trackId, url, ext = 'mp3', profileScope = 'default', maxStorageBytes = 0 } = opts || {};
      if (!trackId || !url) return { ok: false, error: 'Missing trackId or url' };
      const safeId = String(trackId).replace(/[^a-zA-Z0-9_.-]/g, '_');
      const safeExt = /^[a-zA-Z0-9]{1,6}$/.test(String(ext)) ? String(ext).toLowerCase() : 'mp3';
      const safeScope = String(profileScope || 'default').replace(/[^a-zA-Z0-9_-]/g, '_');
      const dir = getOfflineMusicDir(safeScope);
      const finalName = `${safeId}.${safeExt}`;
      const finalPath = path.join(dir, finalName);
      const partPath = `${finalPath}.part`;
      const baseLocal = await startLocalStaticServer();

      if (fs.existsSync(finalPath) && fs.statSync(finalPath).size > 0) {
        return {
          ok: true,
          alreadyExists: true,
          fileUri: `${baseLocal}/offline-music/${encodeURIComponent(safeScope)}/${encodeURIComponent(finalName)}`,
          sizeBytes: fs.statSync(finalPath).size,
        };
      }
      if (maxStorageBytes > 0 && computeDirBytes(dir) >= maxStorageBytes) {
        return { ok: false, error: 'STORAGE_LIMIT: Offline music storage limit reached.' };
      }

      const controller = new AbortController();
      activeDesktopDownloads.set(trackId, controller);
      try {
        const existingLen = fs.existsSync(partPath) ? fs.statSync(partPath).size : 0;
        const parsed = new URL(url);
        const mod = parsed.protocol === 'https:' ? https : http;
        const result = await new Promise((resolve, reject) => {
          const req = mod.get(
            url,
            {
              headers: existingLen > 0 ? { Range: `bytes=${existingLen}-` } : {},
              signal: controller.signal,
            },
            (res) => {
              const code = res.statusCode || 0;
              const append = code === 206 && existingLen > 0;
              if (code !== 200 && code !== 206) {
                reject(new Error(`HTTP ${code}`));
                return;
              }
              const cl = Number(res.headers['content-length'] || 0);
              const totalExpected = cl > 0 ? (append ? existingLen + cl : cl) : -1;
              let downloaded = append ? existingLen : 0;
              let lastEmit = 0;
              const out = fs.createWriteStream(partPath, { flags: append ? 'a' : 'w' });
              res.on('data', (chunk) => {
                downloaded += chunk.length;
                const now = Date.now();
                if (now - lastEmit >= 200 && !event.sender.isDestroyed()) {
                  lastEmit = now;
                  event.sender.send('planaday:music-download-progress', {
                    trackId,
                    downloadedBytes: downloaded,
                    totalBytes: totalExpected,
                    percent: totalExpected > 0 ? Math.min(100, Math.round((downloaded * 100) / totalExpected)) : -1,
                  });
                }
              });
              res.pipe(out);
              out.on('finish', () => {
                out.close(() => {
                  if (downloaded <= 0 || (totalExpected > 0 && downloaded < totalExpected)) {
                    reject(new Error('Incomplete offline file verification failed.'));
                    return;
                  }
                  const hash = crypto.createHash('sha256').update(fs.readFileSync(partPath)).digest('hex');
                  fs.renameSync(partPath, finalPath);
                  resolve({ sizeBytes: fs.statSync(finalPath).size, sha256: hash });
                });
              });
              out.on('error', reject);
              res.on('error', reject);
            }
          );
          req.on('error', reject);
        });
        return {
          ok: true,
          fileUri: `${baseLocal}/offline-music/${encodeURIComponent(safeScope)}/${encodeURIComponent(finalName)}`,
          sizeBytes: result.sizeBytes,
          sha256: result.sha256,
        };
      } catch (err) {
        return { ok: false, error: err && err.name === 'AbortError' ? 'CANCELLED' : (err?.message || 'Download failed') };
      } finally {
        activeDesktopDownloads.delete(trackId);
      }
    });

    ipcMain.handle('planaday:music-cancel', (_e, { trackId, deletePartial, profileScope } = {}) => {
      const ctrl = activeDesktopDownloads.get(trackId);
      if (ctrl) ctrl.abort();
      if (deletePartial && trackId) {
        const dir = getOfflineMusicDir(profileScope);
        const safeId = String(trackId).replace(/[^a-zA-Z0-9_.-]/g, '_');
        for (const f of fs.readdirSync(dir)) {
          if (f.startsWith(`${safeId}.`) && f.endsWith('.part')) {
            try { fs.unlinkSync(path.join(dir, f)); } catch { /* ignore */ }
          }
        }
      }
      return { ok: true };
    });

    ipcMain.handle('planaday:music-remove', (_e, { trackId, profileScope } = {}) => {
      const dir = getOfflineMusicDir(profileScope);
      const safeId = String(trackId || '').replace(/[^a-zA-Z0-9_.-]/g, '_');
      let removed = false;
      for (const f of fs.readdirSync(dir)) {
        if (f.startsWith(`${safeId}.`)) {
          try { fs.unlinkSync(path.join(dir, f)); removed = true; } catch { /* ignore */ }
        }
      }
      return { ok: true, removed };
    });

    ipcMain.handle('planaday:music-clear', (_e, { profileScope } = {}) => {
      const dir = getOfflineMusicDir(profileScope);
      let removedCount = 0;
      for (const f of fs.readdirSync(dir)) {
        try { fs.unlinkSync(path.join(dir, f)); removedCount++; } catch { /* ignore */ }
      }
      return { ok: true, removedCount };
    });

    ipcMain.handle('planaday:music-list', async (_e, { profileScope } = {}) => {
      const safeScope = String(profileScope || 'default').replace(/[^a-zA-Z0-9_-]/g, '_');
      const dir = getOfflineMusicDir(safeScope);
      const baseLocal = await startLocalStaticServer();
      const files = [];
      let totalBytes = 0;
      for (const f of fs.readdirSync(dir)) {
        if (f.endsWith('.part')) continue;
        const stat = fs.statSync(path.join(dir, f));
        if (!stat.isFile()) continue;
        totalBytes += stat.size;
        files.push({
          fileName: f,
          fileUri: `${baseLocal}/offline-music/${encodeURIComponent(safeScope)}/${encodeURIComponent(f)}`,
          sizeBytes: stat.size,
        });
      }
      return { files, totalBytes };
    });

    // Prompt 1.7 (MUSIC-ARTWORK-001): Durable, content-addressed filesystem offline artwork storage
    // inside Planaday's pinned userData/offline-artwork/{pinned,cache}/ directory.
    ipcMain.handle('planaday:artwork-save', async (event, opts) => {
      if (!fromPlanaday(event)) throw new Error('Artwork storage access refused');
      const rawHash = String(opts?.hash || '').trim().toLowerCase();
      const ext = normalizeArtworkExt(opts?.ext);
      const base64 = typeof opts?.base64 === 'string' ? opts.base64 : '';
      const pinned = Boolean(opts?.pinned);
      if (!SHA256_HEX_RE.test(rawHash) || !ext || !base64) {
        return { ok: false, error: 'Invalid artwork hash, extension, or payload.' };
      }
      let tmpPath = null;
      try {
        const bytes = Buffer.from(base64, 'base64');
        if (bytes.length < 12 || bytes.length > MAX_ARTWORK_BYTES) {
          return { ok: false, error: 'Artwork payload is empty or exceeds size limit.' };
        }
        if (!detectImageMagicMime(bytes)) {
          return { ok: false, error: 'Unsupported or corrupted artwork image format.' };
        }
        const computed = crypto.createHash('sha256').update(bytes).digest('hex');
        if (computed !== rawHash) {
          return { ok: false, error: 'Artwork SHA-256 verification failed.' };
        }
        const tier = pinned ? 'pinned' : 'cache';
        const dir = getOfflineArtworkTierDir(pinned);
        const fileName = `${rawHash}.${ext}`;
        const finalPath = path.join(dir, fileName);
        const baseLocal = await startLocalStaticServer();

        if (fs.existsSync(finalPath) && fs.statSync(finalPath).size === bytes.length && hasValidArtworkFileHeader(finalPath)) {
          return {
            ok: true,
            fileUri: `${baseLocal}/offline-artwork/${tier}/${fileName}`,
            sizeBytes: bytes.length,
            sha256: rawHash,
          };
        }

        tmpPath = path.join(dir, `${fileName}.tmp.${process.pid}.${Date.now()}`);
        fs.writeFileSync(tmpPath, bytes);
        fs.renameSync(tmpPath, finalPath);
        tmpPath = null;

        if (pinned) {
          const cacheDup = path.join(getOfflineArtworkTierDir(false), fileName);
          if (fs.existsSync(cacheDup)) {
            try { fs.unlinkSync(cacheDup); } catch { /* ignore */ }
          }
        }

        return {
          ok: true,
          fileUri: `${baseLocal}/offline-artwork/${tier}/${fileName}`,
          sizeBytes: bytes.length,
          sha256: rawHash,
        };
      } catch (err) {
        if (tmpPath && fs.existsSync(tmpPath)) {
          try { fs.unlinkSync(tmpPath); } catch { /* ignore */ }
        }
        return { ok: false, error: err?.message || 'Artwork save failed.' };
      }
    });

    ipcMain.handle('planaday:artwork-verify', async (event, opts) => {
      if (!fromPlanaday(event)) throw new Error('Artwork storage access refused');
      const rawHash = String(opts?.hash || '').trim().toLowerCase();
      if (!SHA256_HEX_RE.test(rawHash)) {
        return { ok: true, exists: false };
      }
      const pinnedHint = typeof opts?.pinned === 'boolean' ? opts.pinned : undefined;
      const checkSha256 = Boolean(opts?.checkSha256);
      const found = findOfflineArtworkFile(rawHash, pinnedHint);
      if (!found) {
        return { ok: true, exists: false };
      }
      try {
        const stat = fs.statSync(found.fullPath);
        let sha256 = rawHash;
        if (checkSha256) {
          sha256 = crypto.createHash('sha256').update(fs.readFileSync(found.fullPath)).digest('hex');
          if (sha256 !== rawHash) {
            return { ok: true, exists: false };
          }
        }
        const baseLocal = await startLocalStaticServer();
        return {
          ok: true,
          exists: true,
          fileUri: `${baseLocal}/offline-artwork/${found.tier}/${found.fileName}`,
          sizeBytes: stat.size,
          sha256,
        };
      } catch {
        return { ok: false, exists: false };
      }
    });

    ipcMain.handle('planaday:artwork-delete', (event, opts) => {
      if (!fromPlanaday(event)) throw new Error('Artwork storage access refused');
      const rawHash = String(opts?.hash || '').trim().toLowerCase();
      if (!SHA256_HEX_RE.test(rawHash)) {
        return { ok: true, removed: false };
      }
      const tiers = typeof opts?.pinned === 'boolean' ? [opts.pinned] : [true, false];
      let removed = false;
      for (const p of tiers) {
        const dir = getOfflineArtworkTierDir(p);
        for (const ext of ['jpg', 'png', 'webp']) {
          const fp = path.join(dir, `${rawHash}.${ext}`);
          if (fs.existsSync(fp)) {
            try {
              fs.unlinkSync(fp);
              removed = true;
            } catch { /* ignore */ }
          }
        }
      }
      return { ok: true, removed };
    });

    ipcMain.handle('planaday:artwork-list', async (event) => {
      if (!fromPlanaday(event)) throw new Error('Artwork storage access refused');
      const baseLocal = await startLocalStaticServer();
      const files = [];
      let pinnedBytes = 0;
      let cacheBytes = 0;
      for (const p of [true, false]) {
        const tier = p ? 'pinned' : 'cache';
        const dir = getOfflineArtworkTierDir(p);
        for (const name of fs.readdirSync(dir)) {
          const m = ARTWORK_FILE_RE.exec(name);
          if (!m) continue;
          const fullPath = path.join(dir, name);
          try {
            const stat = fs.statSync(fullPath);
            if (!stat.isFile()) continue;
            if (p) pinnedBytes += stat.size; else cacheBytes += stat.size;
            files.push({
              hash: m[1],
              pinned: p,
              fileUri: `${baseLocal}/offline-artwork/${tier}/${name}`,
              sizeBytes: stat.size,
            });
          } catch { /* ignore */ }
        }
      }
      return { files, pinnedBytes, cacheBytes };
    });

    // Read-only bounded header read from a downloaded local audio file for embedded artwork parsing.
    // Enforces strict offline-music containment and NEVER modifies audio files.
    ipcMain.handle('planaday:artwork-extract-embedded', (event, opts) => {
      if (!fromPlanaday(event)) throw new Error('Artwork storage access refused');
      const fileUri = String(opts?.fileUri || '');
      const profileScope = String(opts?.profileScope || 'default');
      if (!fileUri) return { ok: true, found: false };
      try {
        const parsed = new URL(fileUri);
        if (!parsed.pathname.startsWith('/offline-music/')) {
          return { ok: true, found: false };
        }
        const parts = parsed.pathname.replace(/^\/offline-music\//, '').split('/');
        if (parts.length !== 2) return { ok: true, found: false };
        const safeScope = decodeURIComponent(parts[0]).replace(/[^a-zA-Z0-9_-]/g, '_');
        const expectedScope = profileScope.replace(/[^a-zA-Z0-9_-]/g, '_');
        if (safeScope !== expectedScope) return { ok: true, found: false };
        const safeFile = path.basename(decodeURIComponent(parts[1]));
        const scopeDir = path.resolve(getOfflineMusicDir(safeScope));
        const fullPath = path.resolve(scopeDir, safeFile);
        if (!fullPath.startsWith(scopeDir + path.sep) || !fs.existsSync(fullPath)) {
          return { ok: true, found: false };
        }
        const stat = fs.statSync(fullPath);
        if (!stat.isFile() || stat.size <= 0) return { ok: true, found: false };
        const readLen = Math.min(stat.size, MAX_EMBEDDED_SCAN_BYTES);
        const buf = Buffer.alloc(readLen);
        const fd = fs.openSync(fullPath, 'r');
        try {
          let totalRead = 0;
          while (totalRead < readLen) {
            const n = fs.readSync(fd, buf, totalRead, readLen - totalRead, totalRead);
            if (n <= 0) break;
            totalRead += n;
          }
          const slice = totalRead < readLen ? buf.subarray(0, totalRead) : buf;
          return { ok: true, found: true, base64: slice.toString('base64') };
        } finally {
          fs.closeSync(fd);
        }
      } catch {
        return { ok: true, found: false };
      }
    });

    await createWindow(appIcon);
    app.on('activate', () => showMainWindow());
  });
}

app.on('before-quit', () => {
  isQuitting = true;
  if (localServer) {
    try {
      localServer.close();
    } catch {
      // ignore close errors during shutdown
    }
    localServer = null;
  }
});
