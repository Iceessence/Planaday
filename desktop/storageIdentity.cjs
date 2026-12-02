const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { execFile } = require('node:child_process');

const LOCAL_HOST = '127.0.0.1';
const LOCAL_PORT = 41932;
const EXPECTED_LOCAL_ORIGIN = `http://${LOCAL_HOST}:${LOCAL_PORT}`;
const LOOPBACK_PROBE_PATH = '/__planaday_loopback_probe';

// The Windows profile folder that every released desktop build has used since the v2.1.0 rebrand.
// Electron derives it from package.json `name` (electron-builder drops `productName` from the packaged
// manifest), so renaming the package would silently move IndexedDB to an empty folder. Pin it instead.
const DESKTOP_PROFILE_DIRNAME = 'planaday-desktop';
// Profiles written by builds before the rebrand. Planaday never reads, moves or deletes them; it only reports them.
const LEGACY_PROFILE_DIRNAMES = ['dayplana-desktop'];
const ORIGIN_INDEXEDDB_DIRNAME = 'http_127.0.0.1_41932.indexeddb.leveldb';

/**
 * Decides which userData folder the desktop shell must use. A `--user-data-dir` override (isolated test
 * profiles) is always respected; otherwise the folder is pinned to `%APPDATA%\planaday-desktop`.
 */
function resolveUserDataDir({ appDataDir, currentUserDataDir, hasUserDataDirSwitch }) {
  if (hasUserDataDirSwitch) {
    return { dir: currentUserDataDir, pinned: false, source: 'command-line override' };
  }
  return { dir: path.join(appDataDir, DESKTOP_PROFILE_DIRNAME), pinned: true, source: 'pinned' };
}

/** Lists legacy desktop profiles that still exist next to the active one. Read-only. */
function detectLegacyProfiles({ appDataDir, activeUserDataDir, existsSync = fs.existsSync }) {
  const active = path.resolve(activeUserDataDir || '');
  const found = [];
  for (const name of LEGACY_PROFILE_DIRNAMES) {
    const dir = path.join(appDataDir, name);
    if (path.resolve(dir) === active) continue;
    let present = false;
    let hasLocalDatabase = false;
    try {
      present = existsSync(dir);
      hasLocalDatabase = present && existsSync(path.join(dir, 'IndexedDB', ORIGIN_INDEXEDDB_DIRNAME));
    } catch {
      present = false;
    }
    if (present) found.push({ name, hasLocalDatabase });
  }
  return found;
}

function runCommandSafe(file, args, timeoutMs = 2000, execFileImpl = execFile) {
  return new Promise((resolve) => {
    try {
      execFileImpl(
        file,
        args,
        { timeout: timeoutMs, windowsHide: true, maxBuffer: 512 * 1024 },
        (err, stdout) => {
          if (err && !stdout) {
            resolve('');
            return;
          }
          resolve(typeof stdout === 'string' ? stdout : String(stdout || ''));
        }
      );
    } catch {
      resolve('');
    }
  });
}

function parseNetstatListeningPid(output, port = LOCAL_PORT, currentPid = process.pid) {
  const portToken = `:${port}`;
  for (const rawLine of String(output || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || !/^TCP\s+/i.test(line)) continue;
    const cols = line.split(/\s+/);
    // Windows netstat -ano -p tcp: Proto LocalAddress ForeignAddress State PID
    if (cols.length < 5) continue;
    const localAddr = cols[1];
    const state = cols[3].toUpperCase();
    const pid = Number(cols[4]);
    if (state !== 'LISTENING') continue;
    if (!localAddr.endsWith(portToken)) continue;
    const hostPart = localAddr.slice(0, -portToken.length);
    if (hostPart !== '127.0.0.1' && hostPart !== '0.0.0.0' && hostPart !== '[::1]' && hostPart !== '[::]') {
      continue;
    }
    if (Number.isInteger(pid) && pid > 0 && pid !== currentPid) {
      return pid;
    }
  }
  return null;
}

function parseTasklistCsvProcessName(output) {
  const firstLine = String(output || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find(Boolean);
  if (!firstLine || firstLine.startsWith('INFO:')) return null;
  const match = /^"([^"]+)"/.exec(firstLine);
  return match && match[1] ? match[1] : null;
}

function parseLsofOutput(output, currentPid = process.pid) {
  let pid = null;
  let processName = null;
  for (const rawLine of String(output || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith('p')) {
      const parsed = Number(line.slice(1));
      if (Number.isInteger(parsed) && parsed > 0 && parsed !== currentPid) {
        pid = parsed;
      } else {
        pid = null;
      }
    } else if (line.startsWith('c') && pid !== null) {
      processName = line.slice(1) || null;
      return { pid, processName };
    }
  }
  return { pid, processName };
}

function parseSsOutput(output, port = LOCAL_PORT, currentPid = process.pid) {
  const portToken = `:${port}`;
  for (const rawLine of String(output || '').split(/\r?\n/)) {
    if (!rawLine.includes(portToken)) continue;
    const match = /users:\(\("([^"]+)",pid=(\d+)/.exec(rawLine);
    if (!match) continue;
    const pid = Number(match[2]);
    if (Number.isInteger(pid) && pid > 0 && pid !== currentPid) {
      return { pid, processName: match[1] || null };
    }
  }
  return { pid: null, processName: null };
}

async function identifyConflictingProcess({
  port = LOCAL_PORT,
  platform = process.platform,
  currentPid = process.pid,
  execFileImpl = execFile,
} = {}) {
  try {
    if (platform === 'win32') {
      const netstatOut = await runCommandSafe('netstat', ['-ano', '-p', 'tcp'], 2000, execFileImpl);
      const pid = parseNetstatListeningPid(netstatOut, port, currentPid);
      if (!pid) return { pid: null, processName: null };
      const tasklistOut = await runCommandSafe(
        'tasklist',
        ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'],
        2000,
        execFileImpl
      );
      const processName = parseTasklistCsvProcessName(tasklistOut);
      return { pid, processName };
    }

    const lsofOut = await runCommandSafe(
      'lsof',
      ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-F', 'pc'],
      2000,
      execFileImpl
    );
    const fromLsof = parseLsofOutput(lsofOut, currentPid);
    if (fromLsof.pid) return fromLsof;

    const ssOut = await runCommandSafe('ss', ['-ltnp'], 2000, execFileImpl);
    return parseSsOutput(ssOut, port, currentPid);
  } catch {
    return { pid: null, processName: null };
  }
}

function probeLoopbackPlanaday({
  host = LOCAL_HOST,
  port = LOCAL_PORT,
  timeoutMs = 600,
  httpGetImpl = http.get,
} = {}) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };

    try {
      const req = httpGetImpl(
        {
          host,
          port,
          path: LOOPBACK_PROBE_PATH,
          timeout: timeoutMs,
          headers: { Accept: 'application/json' },
        },
        (res) => {
          if (res.statusCode !== 200) {
            res.resume();
            done(false);
            return;
          }
          let body = '';
          res.setEncoding('utf8');
          res.on('data', (chunk) => {
            if (body.length < 1024) body += chunk;
          });
          res.on('end', () => {
            try {
              const parsed = JSON.parse(body);
              done(parsed && parsed.app === 'planaday-desktop');
            } catch {
              done(false);
            }
          });
        }
      );
      req.on('timeout', () => {
        req.destroy();
        done(false);
      });
      req.on('error', () => done(false));
    } catch {
      done(false);
    }
  });
}

function formatPortConflictDialog({
  origin = EXPECTED_LOCAL_ORIGIN,
  port = LOCAL_PORT,
  errorCode = 'EADDRINUSE',
  conflict = { pid: null, processName: null, isPlanadayInstance: false },
} = {}) {
  const processSummary = conflict.processName && conflict.pid
    ? `${conflict.processName} (PID ${conflict.pid})`
    : conflict.pid
      ? `PID ${conflict.pid}`
      : conflict.processName
        ? conflict.processName
        : 'another local program (process name unavailable without elevated permissions)';

  const reasonLine = errorCode === 'EADDRINUSE'
    ? conflict.isPlanadayInstance
      ? `Another Planaday desktop process (${processSummary}) is already listening on local port ${port}. Check your Windows system tray or taskbar for an existing Planaday window.`
      : `Local port ${port} on 127.0.0.1 is currently occupied by ${processSummary}.`
    : `Planaday could not bind its required local storage port ${port} (${errorCode || 'bind error'}).`;

  return {
    type: 'warning',
    title: 'Planaday — Local Storage Port Unavailable',
    message: `Planaday cannot open its local storage address (${origin}).`,
    detail: [
      reasonLine,
      '',
      'Your existing Planaday data has NOT been deleted or reset. Planaday refused to start on a random alternate port because opening a different local port would appear as an empty profile and hide your existing data.',
      '',
      'Close the conflicting program (or quit the existing Planaday tray instance), then click Retry. Click Quit to exit safely without modifying any data.',
    ].join('\n'),
    buttons: ['Retry', 'Quit'],
    defaultId: 0,
    cancelId: 1,
    noLink: true,
  };
}

function tryListenStrict(createServer, host, port) {
  return new Promise((resolve) => {
    const server = createServer();
    let settled = false;

    const onError = (err) => {
      if (settled) return;
      settled = true;
      try {
        server.close();
      } catch {
        // ignore close errors on failed bind
      }
      resolve({ ok: false, error: err });
    };

    const onListening = () => {
      if (settled) return;
      settled = true;
      server.removeListener('error', onError);
      const addr = server.address();
      const boundPort = typeof addr === 'object' && addr ? addr.port : port;
      if (boundPort !== port) {
        try {
          server.close();
        } catch {
          // ignore
        }
        resolve({
          ok: false,
          error: Object.assign(new Error(`Unexpected bound port ${boundPort}; expected ${port}`), {
            code: 'ERR_PORT_MISMATCH',
          }),
        });
        return;
      }
      resolve({
        ok: true,
        server,
        port: boundPort,
        origin: `http://${host}:${boundPort}`,
      });
    };

    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, host);
  });
}

/**
 * Strictly binds Planaday's desktop loopback storage server to 127.0.0.1:41932.
 * Never falls back to port 0 or any alternate origin. On port conflict, inspects
 * the conflicting process and delegates Retry vs Quit recovery to `onConflict`.
 */
async function bindStrictLocalServer({
  createServer,
  host = LOCAL_HOST,
  port = LOCAL_PORT,
  inspectConflict = async () => {
    const [proc, isPlanadayInstance] = await Promise.all([
      identifyConflictingProcess({ port }),
      probeLoopbackPlanaday({ host, port }),
    ]);
    return { ...proc, isPlanadayInstance };
  },
  onConflict = async () => 'quit',
} = {}) {
  const expectedOrigin = `http://${host}:${port}`;
  for (;;) {
    const attempt = await tryListenStrict(createServer, host, port);
    if (attempt.ok) {
      return {
        ok: true,
        server: attempt.server,
        port: attempt.port,
        origin: attempt.origin,
      };
    }

    const errorCode = attempt.error && attempt.error.code ? String(attempt.error.code) : 'BIND_ERROR';
    const conflict = await inspectConflict({ host, port, errorCode, error: attempt.error }).catch(() => ({
      pid: null,
      processName: null,
      isPlanadayInstance: false,
    }));

    const dialogSpec = formatPortConflictDialog({
      origin: expectedOrigin,
      port,
      errorCode,
      conflict,
    });

    const decision = await onConflict({
      expectedOrigin,
      port,
      errorCode,
      conflict,
      dialogSpec,
    });

    if (decision !== 'retry') {
      return {
        ok: false,
        action: 'quit',
        expectedOrigin,
        port,
        errorCode,
        conflict,
        dialogSpec,
      };
    }
  }
}

module.exports = {
  LOCAL_HOST,
  LOCAL_PORT,
  EXPECTED_LOCAL_ORIGIN,
  LOOPBACK_PROBE_PATH,
  DESKTOP_PROFILE_DIRNAME,
  LEGACY_PROFILE_DIRNAMES,
  resolveUserDataDir,
  detectLegacyProfiles,
  parseNetstatListeningPid,
  parseTasklistCsvProcessName,
  parseLsofOutput,
  parseSsOutput,
  identifyConflictingProcess,
  probeLoopbackPlanaday,
  formatPortConflictDialog,
  bindStrictLocalServer,
};
