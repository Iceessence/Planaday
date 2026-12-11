'use strict';
// Planaday Windows portable updater (Prompt 1.10C).
//
// electron-builder's portable target is a self-extracting stub: PORTABLE_EXECUTABLE_FILE names the .exe the user
// started, the app runs from a temporary extraction folder, and the stub holds the .exe until Planaday exits. So the
// running program cannot replace itself. Instead:
//   1. The main process re-verifies the signed channel document with the bundled verifier (updateVerifier.cjs, built
//      from src/core/updateSecurity.ts), downloads only the Windows asset it names from GitHub release storage, checks
//      the size and SHA-256, and stages it in <userData>/updates/staged.
//   2. "Update & Restart" writes a plan (fixed paths only) and starts a narrowly scoped PowerShell helper, then quits.
//   3. The helper waits for Planaday and its stub to exit, refuses links/junctions, re-hashes the staged file, keeps the
//      old program as "<name>.exe.previous", puts the verified file in place, relaunches with the same profile switch,
//      and waits for the new version to confirm start-up. Without confirmation it restores the previous program, unless
//      the release upgrades local data, in which case it stops and leaves recovery to the owner.
// Nothing here needs administrator rights, and no Planaday credentials are ever sent to GitHub.
const crypto = require('node:crypto');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const http = require('node:http');
const https = require('node:https');
const path = require('node:path');
const { spawn } = require('node:child_process');

const MAX_DOCUMENT_BYTES = 256 * 1024;
const STORAGE_RESERVE = 200 * 1024 * 1024;
const MAX_REDIRECTS = 5;
const LOCK_STALE_MS = 10 * 60 * 1000;
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);
const RELEASE_PAGE_PREFIX = 'https://github.com/Iceessence/Planaday/';
const STAGED_NAME = 'Planaday-update.exe';

const VERIFICATION_KIND = {
  invalid_metadata: 'invalid_metadata', unsupported_schema: 'unsupported_schema', signature_invalid: 'signature',
  unknown_key: 'signature', key_revoked: 'signature', key_expired: 'signature', unauthorized_channel: 'unauthorized_channel',
  wrong_channel: 'unauthorized_channel', expired: 'expired', not_yet_valid: 'expired', keyset_rollback: 'rollback',
  rollback: 'rollback', replay_conflict: 'rollback', invalid_artifact: 'invalid_metadata',
};

class UpdateFailure extends Error {
  constructor(kind, message) {
    super(message);
    this.kind = kind;
  }
}
const fail = (kind, message) => new UpdateFailure(kind, message);

function toFailure(error) {
  if (error instanceof UpdateFailure) return { ok: false, kind: error.kind, message: error.message };
  if (error && error.name === 'UpdateVerificationError') {
    return { ok: false, kind: VERIFICATION_KIND[error.code] || 'invalid_metadata', message: String(error.message) };
  }
  if (error && (error.name === 'AbortError' || error.code === 'ABORT_ERR')) return { ok: false, kind: 'cancelled', message: 'The download was cancelled.' };
  if (error && error.code === 'ETIMEDOUT') return { ok: false, kind: 'timeout', message: 'The download timed out. Retry to resume it.' };
  if (error && /^(ENOTFOUND|ECONNRESET|ECONNREFUSED|EAI_AGAIN|EPIPE|CERT_|UNABLE_TO|SELF_SIGNED|ERR_TLS)/.test(String(error.code || ''))) {
    return { ok: false, kind: 'network', message: 'GitHub could not be reached securely. Retry later.' };
  }
  if (error && (error.code === 'ENOSPC')) return { ok: false, kind: 'insufficient_storage', message: 'The disk is full.' };
  if (error && (error.code === 'EACCES' || error.code === 'EPERM' || error.code === 'EBUSY')) {
    return { ok: false, kind: 'permission_denied', message: 'Windows refused access to an update file. Antivirus or folder permissions may be blocking it.' };
  }
  return { ok: false, kind: 'unknown', message: 'The update failed unexpectedly.' };
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

function writeJsonAtomic(file, value) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2));
  fs.renameSync(tmp, file);
}

function sha256File(file) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    fs.createReadStream(file).on('data', (chunk) => hash.update(chunk)).on('error', reject).on('end', () => resolve(hash.digest('hex')));
  });
}

/**
 * True when any part of the path is a symbolic link or junction. Checked part by part rather than by comparing with
 * realpath, because realpath also expands 8.3 short names (C:\Users\RUNNER~1), which are not links.
 */
function throughLink(p) {
  const resolved = path.resolve(p);
  const { root } = path.parse(resolved);
  let current = root;
  for (const part of resolved.slice(root.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    if (fs.lstatSync(current).isSymbolicLink()) return true;
  }
  return false;
}

/** Quote one argument for a Windows command line (CommandLineToArgvW rules). */
function quoteWindowsArg(value) {
  if (value && !/[\s"]/.test(value)) return value;
  let out = '"';
  let backslashes = 0;
  for (const ch of String(value)) {
    if (ch === '\\') { backslashes += 1; continue; }
    if (ch === '"') { out += '\\'.repeat(backslashes * 2 + 1) + '"'; backslashes = 0; continue; }
    out += '\\'.repeat(backslashes) + ch;
    backslashes = 0;
  }
  return `${out}${'\\'.repeat(backslashes * 2)}"`;
}

// The helper runs with -EncodedCommand (not a script file), so it is not subject to the script execution policy, and
// it reads every path from the plan file named by PLANADAY_UPDATE_PLAN, never from its command line.
const HELPER_PS1 = String.raw`
$ErrorActionPreference = 'Stop'
$planPath = $env:PLANADAY_UPDATE_PLAN
if (-not $planPath -or -not $planPath.EndsWith('\updates\plan.json', 'OrdinalIgnoreCase')) { exit 2 }
$plan = Get-Content -LiteralPath $planPath -Raw -Encoding UTF8 | ConvertFrom-Json
$updates = [IO.Path]::GetFullPath([IO.Path]::GetDirectoryName($planPath)).TrimEnd('\') + '\'
function Write-Result([string]$status, [string]$message) {
  @{ status = $status; version = $plan.toVersion; from = $plan.fromVersion; message = $message; at = (Get-Date).ToUniversalTime().ToString('o') } |
    ConvertTo-Json | Set-Content -LiteralPath $plan.resultFile -Encoding UTF8
}
# Compare existing folders only: Windows PowerShell expands 8.3 short names (C:\Users\RUNNER~1) in paths that exist,
# so a file that does not exist yet must be judged by its folder, and its own name must be a plain file name.
function Test-Inside([string]$p) {
  $leaf = [IO.Path]::GetFileName($p)
  if (-not $leaf -or $leaf -eq '.' -or $leaf -eq '..') { return $false }
  $dir = [IO.Path]::GetFullPath([IO.Path]::GetDirectoryName($p)).TrimEnd('\') + '\'
  return $dir.StartsWith($updates, [StringComparison]::OrdinalIgnoreCase)
}
# .NET hashing: Get-FileHash is a module script function that Windows PowerShell 5.1 cannot load when it inherits
# PowerShell 7's PSModulePath (for example when Planaday was started from a pwsh terminal).
function Get-Sha256([string]$p) {
  $sha = [Security.Cryptography.SHA256]::Create()
  $stream = [IO.File]::Open($p, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::Read)
  try { return ([BitConverter]::ToString($sha.ComputeHash($stream)) -replace '-', '').ToLowerInvariant() }
  finally { $stream.Dispose(); $sha.Dispose() }
}
function Assert-Plain([string]$p) {
  $item = Get-Item -LiteralPath $p -Force
  if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "Refusing a link or junction: $p" }
}
function Start-Planaday([string]$exe) {
  if ($plan.relaunchArguments) { return Start-Process -FilePath $exe -ArgumentList $plan.relaunchArguments -PassThru }
  return Start-Process -FilePath $exe -PassThru
}
try {
  foreach ($f in @($plan.stagedExe, $plan.resultFile, $plan.okFile, $plan.lockFile)) { if (-not (Test-Inside $f)) { exit 3 } }
  $target = [string]$plan.targetExe
  if (-not [IO.Path]::IsPathRooted($target) -or $target -match '(^|\\)\.\.?(\\|$)' -or -not $target.EndsWith('.exe', 'OrdinalIgnoreCase') -or
      $plan.previousExe -ne ($target + '.previous')) { exit 4 }
  $previous = $target + '.previous'; $older = $previous + '.old'; $partial = $target + '.partial'
  # One helper per program file, even across Planaday profiles: an exclusive OS handle, released when the helper ends.
  $deadline = (Get-Date).AddSeconds([int]$plan.lockRetrySeconds)
  while ($true) {
    try { $script:targetLock = [IO.File]::Open($target + '.update-lock', 'OpenOrCreate', 'ReadWrite', 'None'); break }
    catch { if ((Get-Date) -gt $deadline) { Write-Result 'failed' 'Another Planaday update of this program was still running. Nothing was changed.'; Start-Planaday $target | Out-Null; exit 8 }; Start-Sleep -Milliseconds 500 }
  }
  $deadline = (Get-Date).AddSeconds([int]$plan.waitExitSeconds)
  foreach ($procId in $plan.waitPids) {
    while ((Get-Process -Id $procId -ErrorAction SilentlyContinue) -and (Get-Date) -lt $deadline) { Start-Sleep -Milliseconds 250 }
  }
  Assert-Plain $target; Assert-Plain ([IO.Path]::GetDirectoryName($target)); Assert-Plain $plan.stagedExe
  if ((Get-Sha256 $plan.stagedExe) -ne $plan.expectedSha256) {
    Write-Result 'failed' 'The staged update no longer matches its verified checksum. Nothing was changed.'; Start-Planaday $target | Out-Null; exit 5
  }
  if ((Get-Sha256 $target) -eq $plan.expectedSha256) {
    Remove-Item -LiteralPath $plan.stagedExe -Force -ErrorAction SilentlyContinue
    Write-Result 'success' ('Planaday ' + $plan.toVersion + ' was already in place.'); Start-Planaday $target | Out-Null; exit 0
  }
  if (Test-Path -LiteralPath $older) { Remove-Item -LiteralPath $older -Force }
  if (Test-Path -LiteralPath $previous) { Assert-Plain $previous; Move-Item -LiteralPath $previous -Destination $older }
  $deadline = (Get-Date).AddSeconds([int]$plan.lockRetrySeconds)
  while ($true) {
    try { Move-Item -LiteralPath $target -Destination $previous; break }
    catch { if ((Get-Date) -gt $deadline) { if (Test-Path -LiteralPath $older) { Move-Item -LiteralPath $older -Destination $previous }; Write-Result 'failed' 'Planaday was still in use, so the update was not applied. Close Planaday and try again.'; Start-Planaday $target | Out-Null; exit 6 }; Start-Sleep -Milliseconds 500 }
  }
  try {
    Copy-Item -LiteralPath $plan.stagedExe -Destination $partial -Force
    if ((Get-Sha256 $partial) -ne $plan.expectedSha256) { throw 'The copied program did not match its checksum.' }
    Move-Item -LiteralPath $partial -Destination $target
  } catch {
    $reason = $_.Exception.Message
    if (Test-Path -LiteralPath $partial) { Remove-Item -LiteralPath $partial -Force -ErrorAction SilentlyContinue }
    if (-not (Test-Path -LiteralPath $target)) { Move-Item -LiteralPath $previous -Destination $target }
    if (Test-Path -LiteralPath $older) { Move-Item -LiteralPath $older -Destination $previous }
    Write-Result 'failed' ("The new version could not be put in place ($reason). The previous version was kept.")
    Start-Planaday $target | Out-Null; exit 7
  }
  if (Test-Path -LiteralPath $plan.okFile) { Remove-Item -LiteralPath $plan.okFile -Force }
  $proc = Start-Planaday $target
  $confirmed = $false
  $deadline = (Get-Date).AddSeconds([int]$plan.confirmSeconds)
  while ((Get-Date) -lt $deadline) {
    if (Test-Path -LiteralPath $plan.okFile) {
      $ok = Get-Content -LiteralPath $plan.okFile -Raw -Encoding UTF8 | ConvertFrom-Json
      if ($ok.version -eq $plan.toVersion) { $confirmed = $true; break }
    }
    if ($proc.HasExited) { break }
    Start-Sleep -Milliseconds 500
  }
  if ($confirmed) {
    if (Test-Path -LiteralPath $older) { Remove-Item -LiteralPath $older -Force -ErrorAction SilentlyContinue }
    Remove-Item -LiteralPath $plan.stagedExe -Force -ErrorAction SilentlyContinue
    Write-Result 'success' ('Planaday ' + $plan.toVersion + ' started successfully.')
  } elseif ($plan.allowRollback) {
    if (-not $proc.HasExited) { & taskkill.exe /PID $proc.Id /T /F | Out-Null; Start-Sleep -Seconds 2 }
    if (Test-Path -LiteralPath ($target + '.failed')) { Remove-Item -LiteralPath ($target + '.failed') -Force }
    Move-Item -LiteralPath $target -Destination ($target + '.failed')
    Move-Item -LiteralPath $previous -Destination $target
    if (Test-Path -LiteralPath $older) { Move-Item -LiteralPath $older -Destination $previous }
    Write-Result 'rolled_back' ('Planaday ' + $plan.toVersion + ' did not start, so ' + $plan.fromVersion + ' was restored.')
    Start-Planaday $target | Out-Null
  } else {
    Write-Result 'failed' ('Planaday ' + $plan.toVersion + ' did not confirm start-up. This release upgrades local data, so the previous program was not restored automatically. It is kept next to Planaday as ' + [IO.Path]::GetFileName($previous) + '.')
  }
} catch {
  try { Write-Result 'failed' ('The update helper stopped: ' + $_.Exception.Message) } catch { }
} finally {
  if ($script:targetLock) { $script:targetLock.Dispose(); Remove-Item -LiteralPath ($target + '.update-lock') -Force -ErrorAction SilentlyContinue }
  Remove-Item -LiteralPath $plan.lockFile -Force -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath $planPath -Force -ErrorAction SilentlyContinue
}
`;

// Windows PowerShell exits at once, without running anything, when it starts with no console at all, which is what a
// detached Node child gets (DETACHED_PROCESS). An attached child has a hidden console but belongs to Node's
// kill-on-close job object, so it would die when Planaday quits. This short attached launcher therefore starts the
// helper as its own child, which leaves that job (Node's job allows silent breakaway) and keeps a hidden console. The
// helper text arrives in PLANADAY_UPDATE_HELPER and must be plain base64. The launcher reports only through its exit
// code: the helper inherits the launcher's handles, so an output pipe would stay open until the helper ends.
const LAUNCHER_PS1 = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$helper = $env:PLANADAY_UPDATE_HELPER
if (-not $helper -or $helper -notmatch '^[A-Za-z0-9+/]+={0,2}$' -or -not $env:PLANADAY_UPDATE_PLAN) { exit 2 }
$si = New-Object System.Diagnostics.ProcessStartInfo
$si.FileName = [Diagnostics.Process]::GetCurrentProcess().MainModule.FileName
$si.Arguments = '-NoProfile -NonInteractive -WindowStyle Hidden -EncodedCommand ' + $helper
$si.UseShellExecute = $false
$si.CreateNoWindow = $true
[void]$si.EnvironmentVariables.Remove('PLANADAY_UPDATE_HELPER')
$p = [Diagnostics.Process]::Start($si)
# The helper first waits for Planaday to close, so a helper that has already ended refused its plan or could not run.
if ($p.WaitForExit(2000)) { exit 3 }
exit 0
`;

function encodePowerShell(script) {
  return Buffer.from(script, 'utf16le').toString('base64');
}

function createDesktopUpdater(options) {
  const {
    app,
    shell,
    userDataDir,
    loadVerifier,
    quit,
    env = process.env,
    now = () => Date.now(),
    spawnImpl = spawn,
    platform = process.platform,
    arch = process.arch,
    pid = process.pid,
    ppid = process.ppid,
    // Always the built-in Windows PowerShell 5.1 by absolute path (never a PATH lookup); win32 joining so tests on
    // other systems build the same path.
    powershell = path.win32.join(env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
    timings = { waitExitSeconds: 120, lockRetrySeconds: 60, confirmSeconds: 90 },
  } = options;
  let busy = null;
  let controller = null;

  const updatesDir = () => {
    const dir = path.join(userDataDir(), 'updates');
    fs.mkdirSync(dir, { recursive: true });
    if (fs.lstatSync(dir).isSymbolicLink()) throw fail('permission_denied', 'The update folder is a link. Remove it and retry.');
    return dir;
  };
  const files = () => {
    const dir = updatesDir();
    return {
      dir,
      state: path.join(dir, 'state.json'),
      part: path.join(dir, 'download.part'),
      partMeta: path.join(dir, 'download.json'),
      stagedDir: path.join(dir, 'staged'),
      stagedExe: path.join(dir, 'staged', STAGED_NAME),
      stagedMeta: path.join(dir, 'staged.json'),
      plan: path.join(dir, 'plan.json'),
      lock: path.join(dir, 'helper.lock'),
      ok: path.join(dir, 'startup-ok.json'),
      result: path.join(dir, 'result.json'),
    };
  };

  function verifier() {
    try { return loadVerifier(); } catch { throw fail('unsupported', 'The Windows update verifier is missing from this build.'); }
  }

  /** The portable .exe the user started, if it can be replaced safely without administrator rights. */
  function portableTarget() {
    if (platform !== 'win32') return { ok: false, kind: 'unsupported', reason: 'In-app replacement is available for Windows only.' };
    if (arch !== 'x64') return { ok: false, kind: 'wrong_architecture', reason: 'Planaday is published for Windows x64 only.' };
    const raw = env.PORTABLE_EXECUTABLE_FILE;
    if (!raw) return { ok: false, kind: 'unsupported', reason: 'Self-update works in the portable Planaday program. This copy was not started from the portable .exe.' };
    if (!path.isAbsolute(raw) || !/\.exe$/i.test(raw)) return { ok: false, kind: 'unsupported', reason: 'The program path is not a Windows .exe.' };
    try {
      const st = fs.lstatSync(raw);
      if (!st.isFile() || st.isSymbolicLink()) return { ok: false, kind: 'unsupported', reason: 'The program is not a regular file.' };
      if (throughLink(raw)) return { ok: false, kind: 'unsupported', reason: 'The program path goes through a link or junction. Download the new version manually.' };
      const dir = path.dirname(raw);
      const probe = path.join(dir, `.planaday-update-${crypto.randomBytes(6).toString('hex')}.tmp`);
      fs.writeFileSync(probe, '', { flag: 'wx' });
      fs.unlinkSync(probe);
      return { ok: true, target: path.resolve(raw), dir };
    } catch {
      return { ok: false, kind: 'read_only_location', reason: "Planaday's folder is read-only or protected. Move Planaday to a folder you own, or download the new version manually." };
    }
  }

  function freeBytes(dir) {
    try {
      const st = fs.statfsSync(dir);
      return Number(st.bavail) * Number(st.bsize);
    } catch {
      return null;
    }
  }

  function info() {
    const target = portableTarget();
    return {
      version: app.getVersion(),
      arch,
      portable: !!env.PORTABLE_EXECUTABLE_FILE,
      canSelfUpdate: target.ok,
      reason: target.ok ? null : target.reason,
    };
  }

  function environment() {
    const f = files();
    const target = portableTarget();
    const values = [freeBytes(f.dir), target.ok ? freeBytes(target.dir) : null].filter((v) => v !== null);
    return { freeBytes: values.length ? Math.min(...values) : null };
  }

  async function verifyDocument(text, channel) {
    if (typeof text !== 'string' || text.length > MAX_DOCUMENT_BYTES) throw fail('invalid_metadata', 'The release information is invalid.');
    if (channel !== 'verified') throw fail('unauthorized_channel', 'Only the verified channel is offered.');
    const v = verifier();
    const state = readJson(files().state) || {};
    let parsed;
    try { parsed = JSON.parse(text); } catch { throw fail('invalid_metadata', 'The release information is not valid JSON.'); }
    const verified = await v.verifyChannelDocument(parsed, {
      channel,
      rootKeys: v.UPDATE_TRUST.rootKeys,
      now: now(),
      minKeysetVersion: Math.max(v.UPDATE_TRUST.minKeysetVersion, Number(state.keysetVersionFloor) || 0),
      lastSequence: Number(state.lastSequence) || 0,
      lastPayloadSha256: typeof state.lastPayloadSha256 === 'string' ? state.lastPayloadSha256 : null,
      releaseDownloadPrefix: v.UPDATE_TRUST.releaseDownloadPrefix,
    });
    return { v, verified, state };
  }

  function allowedUrl(url, trust, firstHop) {
    if (url.username || url.password) return false;
    const host = url.hostname.toLowerCase();
    if (url.protocol === 'https:' && trust.downloadHosts.includes(host)) {
      return !firstHop || url.href.startsWith(trust.releaseDownloadPrefix);
    }
    // Loopback test channels exist only in builds that embed test trust; production builds never accept them.
    return trust.testTrust === true && (url.protocol === 'http:' || url.protocol === 'https:') && LOOPBACK_HOSTS.has(host);
  }

  function get(url, headers, signal) {
    return new Promise((resolve, reject) => {
      const mod = url.protocol === 'https:' ? https : http;
      const req = mod.get(url, { headers, signal, agent: false }, resolve);
      req.setTimeout(30000, () => req.destroy(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })));
      req.on('error', reject);
    });
  }

  async function open(startUrl, trust, offset, signal) {
    let url = new URL(startUrl);
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      if (!allowedUrl(url, trust, hop === 0)) throw fail('invalid_metadata', 'A download redirect left GitHub release storage.');
      const headers = { 'User-Agent': 'Planaday-Updater', Accept: 'application/octet-stream' };
      if (offset > 0) headers.Range = `bytes=${offset}-`;
      const res = await get(url, headers, signal);
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        url = new URL(res.headers.location, url);
        continue;
      }
      return res;
    }
    throw fail('network', 'Too many redirects.');
  }

  async function fetchToFile(artifact, trust, f, signal, onProgress) {
    const identity = `${artifact.url}|${artifact.sha256}|${artifact.size}`;
    let offset = 0;
    try {
      if (fs.existsSync(f.part) && fs.readFileSync(f.partMeta, 'utf8') === identity) offset = fs.statSync(f.part).size;
    } catch { offset = 0; }
    if (offset >= artifact.size) offset = 0;
    const res = await open(artifact.url, trust, offset, signal);
    if (res.statusCode === 429 || res.statusCode === 403) { res.resume(); throw fail('rate_limited', 'GitHub asked Planaday to wait before downloading.'); }
    if (offset > 0 && res.statusCode === 200) {
      offset = 0; // The server ignored the range request and sent the whole file.
    } else if (offset > 0 && (res.statusCode !== 206 || !String(res.headers['content-range'] || '').startsWith(`bytes ${offset}-`))) {
      res.resume();
      await fsp.rm(f.part, { force: true });
      throw fail('network', 'The download could not be resumed. Retry to start again.');
    }
    if (res.statusCode !== 200 && res.statusCode !== 206) { res.resume(); throw fail('network', `GitHub answered with status ${res.statusCode}.`); }
    const digest = crypto.createHash('sha256');
    if (offset > 0) {
      await new Promise((resolve, reject) => {
        fs.createReadStream(f.part, { end: offset - 1 }).on('data', (c) => digest.update(c)).on('error', reject).on('end', resolve);
      });
    } else {
      await fsp.rm(f.part, { force: true });
      fs.writeFileSync(f.partMeta, identity);
    }
    return new Promise((resolve, reject) => {
      let received = offset;
      let lastEmit = 0;
      const out = fs.createWriteStream(f.part, { flags: offset > 0 ? 'a' : 'w' });
      let settled = false;
      // Settle first: destroying the response emits 'aborted' synchronously, which must not replace the real reason.
      const stop = (error) => {
        if (settled) return;
        settled = true;
        reject(error);
        res.destroy();
        out.destroy();
      };
      res.on('data', (chunk) => {
        received += chunk.length;
        if (received > artifact.size) { stop(fail('size_mismatch', 'The download is larger than the signed size.')); return; }
        digest.update(chunk);
        const t = Date.now();
        if (t - lastEmit > 250) { lastEmit = t; onProgress({ receivedBytes: received, totalBytes: artifact.size }); }
      });
      res.on('error', stop);
      res.on('aborted', () => stop(fail('network', 'The download was interrupted. Retry to resume it.')));
      out.on('error', stop);
      res.pipe(out);
      out.on('finish', () => {
        if (settled) return;
        settled = true;
        onProgress({ receivedBytes: received, totalBytes: artifact.size });
        if (received !== artifact.size) { reject(fail('size_mismatch', 'The download is incomplete. Retry to resume it.')); return; }
        resolve(digest.digest('hex'));
      });
    });
  }

  /** Environment for Windows PowerShell 5.1 children: no Electron or portable-stub variables, and no inherited
   *  PSModulePath, which may point at PowerShell 7 modules that 5.1 cannot load. */
  function powershellEnv(extra) {
    const out = {};
    for (const [k, val] of Object.entries(env)) {
      if (/^(ELECTRON_|PORTABLE_EXECUTABLE_|NODE_OPTIONS$|PSModulePath$)/i.test(k)) continue;
      out[k] = val;
    }
    return { ...out, ...extra };
  }

  function verifyAuthenticode(file) {
    return new Promise((resolve) => {
      const script = `(Get-AuthenticodeSignature -LiteralPath $env:PLANADAY_AUTHENTICODE_FILE).Status.ToString()`;
      const child = spawnImpl(powershell, ['-NoProfile', '-NonInteractive', '-EncodedCommand', encodePowerShell(script)], {
        windowsHide: true, env: powershellEnv({ PLANADAY_AUTHENTICODE_FILE: file }),
      });
      let out = '';
      child.stdout?.on('data', (c) => { out += c; });
      child.on('error', () => resolve(false));
      child.on('close', (code) => resolve(code === 0 && out.trim() === 'Valid'));
    });
  }

  function readStaged() {
    const f = files();
    const meta = readJson(f.stagedMeta);
    if (!meta || !fs.existsSync(f.stagedExe)) return null;
    try {
      if (fs.statSync(f.stagedExe).size !== meta.size) return null;
    } catch { return null; }
    const v = (() => { try { return verifier(); } catch { return null; } })();
    if (v && v.compareReleaseVersions(meta.version, app.getVersion()) <= 0) return null;
    return meta;
  }

  async function discard() {
    const f = files();
    await fsp.rm(f.stagedDir, { recursive: true, force: true });
    await fsp.rm(f.stagedMeta, { force: true });
    await fsp.rm(f.part, { force: true });
    await fsp.rm(f.partMeta, { force: true });
  }

  async function download(input, onProgress = () => {}) {
    if (busy) return { ok: false, kind: 'busy', message: 'An update download or installation is already running.' };
    busy = 'download';
    controller = new AbortController();
    try {
      const target = portableTarget();
      if (!target.ok) throw fail(target.kind, target.reason);
      const { v, verified, state } = await verifyDocument(input && input.document, input && input.channel);
      const m = verified.manifest;
      const w = m.windows;
      if (!w) throw fail('wrong_platform', 'This release does not include a Windows program.');
      if (w.arch !== 'x64' || arch !== 'x64') throw fail('wrong_architecture', 'This release is not for this Windows architecture.');
      if (w.format !== 'portable') throw fail('unsupported_package', 'This release is not a portable Windows program.');
      if (v.compareReleaseVersions(m.release.version, app.getVersion()) <= 0) throw fail('downgrade', 'The release is not newer than this version.');
      const f = files();
      const free = environment().freeBytes;
      if (free !== null && free < w.size * 2 + STORAGE_RESERVE) throw fail('insufficient_storage', 'Not enough free disk space for the update.');
      const digest = await fetchToFile(w, v.UPDATE_TRUST, f, controller.signal, onProgress);
      if (digest !== w.sha256) {
        await fsp.rm(f.part, { force: true });
        await fsp.rm(f.partMeta, { force: true });
        throw fail('checksum', 'The download does not match the signed SHA-256 checksum and was deleted.');
      }
      const header = Buffer.alloc(2);
      const fd = fs.openSync(f.part, 'r');
      try { fs.readSync(fd, header, 0, 2, 0); } finally { fs.closeSync(fd); }
      if (header.toString('latin1') !== 'MZ') throw fail('unsupported_package', 'The download is not a Windows program.');
      if (w.authenticodeSigned === true && !(await verifyAuthenticode(f.part))) {
        await fsp.rm(f.part, { force: true });
        throw fail('signature', 'The program is not validly Authenticode-signed, although the release says it is.');
      }
      await fsp.rm(f.stagedDir, { recursive: true, force: true });
      fs.mkdirSync(f.stagedDir, { recursive: true });
      fs.renameSync(f.part, f.stagedExe);
      await fsp.rm(f.partMeta, { force: true });
      const staged = {
        version: m.release.version, versionCode: null, tag: m.release.tag, sha256: w.sha256, size: w.size,
        verifiedAt: new Date(now()).toISOString(), schemaChanges: m.migration.schemaChanges === true,
        authenticodeSigned: w.authenticodeSigned === true,
      };
      writeJsonAtomic(f.stagedMeta, staged);
      writeJsonAtomic(f.state, {
        lastSequence: Math.max(Number(state.lastSequence) || 0, verified.sequence),
        lastPayloadSha256: verified.manifestSha256,
        keysetVersionFloor: Math.max(Number(state.keysetVersionFloor) || 0, verified.keysetVersion),
      });
      const { schemaChanges: _s, authenticodeSigned: _a, ...publicStaged } = staged;
      return { ok: true, staged: publicStaged };
    } catch (error) {
      if (controller && controller.signal.aborted) {
        const f = files();
        await fsp.rm(f.part, { force: true }).catch(() => undefined);
        await fsp.rm(f.partMeta, { force: true }).catch(() => undefined);
        return { ok: false, kind: 'cancelled', message: 'The download was cancelled.' };
      }
      return toFailure(error);
    } finally {
      busy = null;
      controller = null;
    }
  }

  function cancel() {
    if (controller) controller.abort();
  }

  function takeLock(f) {
    try {
      fs.writeFileSync(f.lock, String(now()), { flag: 'wx' });
      return true;
    } catch {
      const age = now() - (Number(fs.readFileSync(f.lock, 'utf8')) || 0);
      if (age < LOCK_STALE_MS) return false;
      fs.rmSync(f.lock, { force: true });
      fs.writeFileSync(f.lock, String(now()), { flag: 'wx' });
      return true;
    }
  }

  async function install({ relaunchArguments = [], beforeCommit } = {}) {
    if (busy) return { ok: false, kind: 'busy', message: 'An update download or installation is already running.' };
    busy = 'install';
    let locked = false;
    const f = files();
    try {
      const target = portableTarget();
      if (!target.ok) throw fail(target.kind, target.reason);
      const staged = readStaged();
      if (!staged) throw fail('unsupported', 'Download and verify the update first.');
      if ((await sha256File(f.stagedExe)) !== staged.sha256) {
        await discard();
        throw fail('checksum', 'The stored update changed and was deleted. Download it again.');
      }
      if (!takeLock(f)) throw fail('busy', 'Another update is already being applied.');
      locked = true;
      const plan = {
        format: 1,
        fromVersion: app.getVersion(),
        toVersion: staged.version,
        targetExe: target.target,
        previousExe: `${target.target}.previous`,
        stagedExe: f.stagedExe,
        expectedSha256: staged.sha256,
        waitPids: [pid, ppid].filter((n) => Number.isInteger(n) && n > 4),
        relaunchArguments: relaunchArguments.map(quoteWindowsArg).join(' '),
        allowRollback: staged.schemaChanges !== true,
        okFile: f.ok,
        resultFile: f.result,
        lockFile: f.lock,
        ...timings,
      };
      await fsp.rm(f.ok, { force: true });
      await fsp.rm(f.result, { force: true });
      if (beforeCommit) {
        const hold = await beforeCommit();
        if (hold !== null) throw fail('activity_hold', hold || 'Planaday could not confirm it was safe to restart.');
      }
      writeJsonAtomic(f.plan, plan);
      const childEnv = powershellEnv({ PLANADAY_UPDATE_PLAN: f.plan, PLANADAY_UPDATE_HELPER: encodePowerShell(HELPER_PS1) });
      // Never detached (see LAUNCHER_PS1). Planaday quits only after the launcher reports a started helper, because
      // quitting earlier would end the launcher before it starts the helper.
      const child = spawnImpl(powershell, ['-NoProfile', '-NonInteractive', '-EncodedCommand', encodePowerShell(LAUNCHER_PS1)], {
        stdio: 'ignore', windowsHide: true, env: childEnv,
      });
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          try { child.kill(); } catch { /* already gone */ }
          reject(fail('install_failed', 'The update helper did not start. Planaday was not changed.'));
        }, 30_000);
        child.once('error', (error) => { clearTimeout(timer); reject(error); });
        child.once('exit', (code) => {
          clearTimeout(timer);
          if (code === 0) resolve();
          else reject(fail('install_failed', 'The update helper did not start. Planaday was not changed.'));
        });
      });
      locked = false; // the helper owns and removes the lock now
      setTimeout(() => quit(), 300);
      return { ok: true };
    } catch (error) {
      if (locked) {
        fs.rmSync(f.plan, { force: true });
        fs.rmSync(f.lock, { force: true });
      }
      return toFailure(error);
    } finally {
      busy = null;
    }
  }

  /** Called once the main window has loaded: tells a waiting helper that this version started. */
  function confirmStartup() {
    try {
      const f = files();
      const plan = readJson(f.plan);
      if (!plan || plan.toVersion !== app.getVersion()) return false;
      writeJsonAtomic(f.ok, { version: app.getVersion(), pid, at: new Date(now()).toISOString() });
      return true;
    } catch {
      return false;
    }
  }

  function takeLastResult() {
    try {
      const f = files();
      const result = readJson(f.result);
      fs.rmSync(f.result, { force: true });
      if (!result || !['success', 'rolled_back', 'failed'].includes(result.status)) return null;
      return {
        status: result.status,
        version: typeof result.version === 'string' ? result.version : null,
        message: typeof result.message === 'string' ? result.message.slice(0, 400) : null,
      };
    } catch {
      return null;
    }
  }

  async function openReleasePage(url) {
    if (typeof url !== 'string' || !url.startsWith(RELEASE_PAGE_PREFIX) || url.includes('@')) return false;
    await shell.openExternal(url);
    return true;
  }

  return {
    info, environment, download, cancel, install, discard, confirmStartup, takeLastResult, openReleasePage,
    staged: () => {
      const meta = readStaged();
      if (!meta) return null;
      const { schemaChanges: _s, authenticodeSigned: _a, ...rest } = meta;
      return rest;
    },
    portableTarget,
  };
}

module.exports = { createDesktopUpdater, HELPER_PS1, LAUNCHER_PS1, encodePowerShell, quoteWindowsArg };
