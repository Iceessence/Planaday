'use strict';

// Prompt 2.4.1A4 (A3-FIX-1, D-A3-002): the connection type, cost and connectivity as Windows reports them.
//
// Chromium does not tell a desktop page whether it is on Wi-Fi, Ethernet or mobile broadband (navigator.connection.type
// is undefined on Windows), so until 5.1.11 "Only on Wi-Fi or Ethernet" made automatic update downloads wait forever,
// and Music's Wi-Fi-only downloads treated the same unknown connection as Wi-Fi. This module asks Windows itself through
// the Windows Runtime NetworkInformation API, from the built-in Windows PowerShell 5.1 with a fixed script and no input.
//
// It runs only when the app needs the answer (an automatic download or sync decision, Software Updates or Music),
// caches it for 15 seconds, shares one query among callers, and gives up after 15 seconds; it never polls. When Windows
// cannot be asked or does not answer, the result says "unavailable" with the reason, and callers keep waiting with that
// reason rather than guessing: an unknown connection is never reported as Wi-Fi.

const path = require('path');
const { spawn } = require('child_process');

const NETWORK_FORMAT = 1;

// GetInternetConnectionProfile is the connection Windows routes the internet through. When it is a VPN or other virtual
// adapter, the connected physical profiles say what carries it.
const NETWORK_PS1 = `
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$null = [Windows.Networking.Connectivity.NetworkInformation, Windows.Networking.Connectivity, ContentType = WindowsRuntime]
function Describe($p) {
  $cost = $p.GetConnectionCost()
  $adapter = $p.NetworkAdapter
  $iana = $null
  if ($adapter) { $iana = [int]$adapter.IanaInterfaceType }
  [ordered]@{
    level = $p.GetNetworkConnectivityLevel().ToString()
    wlan = [bool]$p.IsWlanConnectionProfile
    wwan = [bool]$p.IsWwanConnectionProfile
    iana = $iana
    cost = $cost.NetworkCostType.ToString()
    roaming = [bool]$cost.Roaming
    overLimit = [bool]$cost.OverDataLimit
  }
}
$internet = [Windows.Networking.Connectivity.NetworkInformation]::GetInternetConnectionProfile()
$connected = New-Object System.Collections.ArrayList
foreach ($p in [Windows.Networking.Connectivity.NetworkInformation]::GetConnectionProfiles()) {
  try { if ($p.GetNetworkConnectivityLevel().ToString() -ne 'None') { [void]$connected.Add((Describe $p)) } } catch { }
}
$described = $null
if ($internet) { $described = Describe $internet }
'PLANADAY-NETWORK ' + ([ordered]@{ format = ${NETWORK_FORMAT}; internet = $described; connected = @($connected) } | ConvertTo-Json -Compress -Depth 4)
`;

function encodePowerShell(script) {
  return Buffer.from(script, 'utf16le').toString('base64');
}

/** IANA interface types: 6 Ethernet, 71 IEEE 802.11 (Wi-Fi), 243 and 244 WWAN (mobile broadband). */
function kindOf(profile) {
  if (!profile || typeof profile !== 'object') return null;
  if (profile.wwan === true || profile.iana === 243 || profile.iana === 244) return 'cellular';
  if (profile.wlan === true || profile.iana === 71) return 'wifi';
  if (profile.iana === 6) return 'ethernet';
  return 'other';
}

function meteredOf(profile) {
  if (!profile || typeof profile !== 'object') return null;
  if (profile.roaming === true || profile.overLimit === true) return true;
  if (profile.cost === 'Unrestricted') return false;
  if (profile.cost === 'Fixed' || profile.cost === 'Variable') return true;
  return null;
}

const CONNECTIVITY = { InternetAccess: 'internet', ConstrainedInternetAccess: 'constrained', LocalAccess: 'local', None: 'none' };

/** Pure: what Windows reported, as the app's classification. Never turns an unknown connection into Wi-Fi. */
function classifyWindowsNetwork(facts) {
  if (!facts || typeof facts !== 'object' || facts.format !== NETWORK_FORMAT) {
    return { status: 'unavailable', kind: 'unknown', metered: null, source: 'windows', reason: 'Windows answered in a form Planaday cannot read.' };
  }
  const connected = Array.isArray(facts.connected) ? facts.connected.filter((p) => p && typeof p === 'object') : [];
  if (!facts.internet || typeof facts.internet !== 'object') {
    return { status: 'known', kind: 'none', metered: null, source: 'windows', connectivity: connected.length ? 'local' : 'none' };
  }
  const internet = facts.internet;
  let kind = kindOf(internet);
  let metered = meteredOf(internet);
  let via = 'adapter';
  if (kind === 'other') {
    // A VPN or virtual adapter carries the internet: judge by the physical connections underneath, conservatively
    // (mobile broadband wins when several are connected, because the traffic may use it).
    const physical = connected.filter((p) => kindOf(p) !== 'other');
    const kinds = physical.map(kindOf);
    const underneath = kinds.includes('cellular') ? 'cellular' : kinds.includes('wifi') ? 'wifi' : kinds.includes('ethernet') ? 'ethernet' : null;
    if (underneath) {
      kind = underneath;
      via = 'underlying';
      const costs = physical.map(meteredOf);
      metered = costs.includes(true) ? true : costs.every((cost) => cost === false) ? false : metered;
    }
  }
  return {
    status: 'known', kind, metered, source: 'windows', via,
    connectivity: CONNECTIVITY[internet.level] || 'none',
  };
}

/** The JSON line the script prints, from output that may also hold PowerShell progress or warnings. */
function parseNetworkOutput(stdout) {
  const line = String(stdout || '').split(/\r?\n/).reverse().find((item) => item.startsWith('PLANADAY-NETWORK '));
  if (!line) return null;
  try { return JSON.parse(line.slice('PLANADAY-NETWORK '.length)); } catch { return null; }
}

function createNetworkInfo(options = {}) {
  const {
    env = process.env,
    spawnImpl = spawn,
    platform = process.platform,
    now = () => Date.now(),
    cacheMs = 15_000,
    minIntervalMs = 2_000,
    // Windows PowerShell can take several seconds to start on a busy computer (a loaded CI runner needed more than 5 s for
    // the first query), and nothing waits on this answer but the decision, so the bound is generous.
    timeoutMs = 15_000,
    powershell = path.win32.join(env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
  } = options;
  let cached = null;
  let inflight = null;

  function childEnv() {
    const out = {};
    for (const [key, value] of Object.entries(env)) {
      if (/^(ELECTRON_|PORTABLE_EXECUTABLE_|NODE_OPTIONS$|PSModulePath$)/i.test(key)) continue;
      out[key] = value;
    }
    return out;
  }

  function run() {
    return new Promise((resolve) => {
      const started = now();
      let settled = false;
      let timer = null;
      const finish = (snapshot) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve({ ...snapshot, checkedAt: now(), durationMs: now() - started });
      };
      let child;
      try {
        child = spawnImpl(powershell, ['-NoProfile', '-NonInteractive', '-EncodedCommand', encodePowerShell(NETWORK_PS1)], { windowsHide: true, env: childEnv() });
      } catch (error) {
        finish({ status: 'unavailable', kind: 'unknown', metered: null, source: 'windows', reason: 'Windows PowerShell could not be started.' });
        return;
      }
      timer = setTimeout(() => {
        try { child.kill(); } catch { /* already gone */ }
        finish({ status: 'unavailable', kind: 'unknown', metered: null, source: 'windows', reason: `Windows did not report the connection within ${Math.round(timeoutMs / 1000)} seconds.` });
      }, timeoutMs);
      let out = '';
      child.stdout?.on('data', (chunk) => { if (out.length < 64 * 1024) out += chunk; });
      child.on('error', () => finish({ status: 'unavailable', kind: 'unknown', metered: null, source: 'windows', reason: 'Windows PowerShell could not be started.' }));
      child.on('close', (code) => {
        const facts = parseNetworkOutput(out);
        if (code !== 0 || !facts) {
          finish({ status: 'unavailable', kind: 'unknown', metered: null, source: 'windows', reason: 'Windows could not report the connection type.' });
          return;
        }
        finish(classifyWindowsNetwork(facts));
      });
    });
  }

  /** The connection as Windows reports it. `fresh` (after a connection change) skips the cache, at most every 2 s. */
  async function query(input = {}) {
    if (platform !== 'win32') return { status: 'unavailable', kind: 'unknown', metered: null, source: 'windows', reason: 'Only Windows reports the connection type here.', checkedAt: now() };
    const age = cached ? now() - cached.checkedAt : Infinity;
    if (cached && (age < (input.fresh ? minIntervalMs : cacheMs))) return cached;
    if (!inflight) {
      inflight = run().then((snapshot) => {
        cached = snapshot;
        inflight = null;
        return snapshot;
      });
    }
    return inflight;
  }

  return { query };
}

module.exports = { createNetworkInfo, classifyWindowsNetwork, parseNetworkOutput, NETWORK_PS1, NETWORK_FORMAT };
