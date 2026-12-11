// Prompt 2.4.1A1 (OWNER-FIX-08, OWNER-FIX-11): interaction audit of every routed view.
//
// Serves a production build (or uses --url for a running dev server) and opens it in headless Chrome or Edge with dense
// synthetic data (scripts/interaction-audit-fixture.ts). For each configuration (presentation mode, viewport, text
// scale, bottom mini player on or off) it scrolls every routed view, and the Game Menu hub, through several positions
// and runs the probes in scripts/lib/interactionProbe.mjs: a strip of scrolled content above a pinned header, content
// painting over a pinned header, a pinned row hidden under the shell, the lowest content or control covered by a
// floating button or a shell bar, excess blank space at the end of a page, horizontal overflow, a document that scrolls
// while the content area is the scroll container, and a switch wrapped below its label. Settings Center module pages
// are probed too, in a risk-based subset of configurations (SETTINGS_PAGE_CONFIGS). In another subset
// (WORKFLOW_CONFIGS) every routed view also runs an interaction workflow (scripts/lib/workflowProbe.mjs): open its
// create control, check the editor, emulate the on-screen keyboard over a field, close it with Back, open it again,
// save a titled item and undo it, and search for something that matches nothing. An uncaught exception in any view is
// a finding. Each configuration runs in its own browser context, so its storage is isolated.
//
// Prompt 2.4.1A2: after every workflow, successful, failed or broken by an exception, the audit removes what it saved
// and could not undo (the sample alarm, the running sample timer, sample records, drafts, the Diary entry it updated)
// from the configuration's isolated database and starts the application again, then checks that nothing is left
// (cleanUpAuditSamples); at the end of a configuration it checks again before the browser context is disposed. In
// ALARM_RING_CONFIGS, one per presentation mode, an alarm then rings on purpose: the audit plants it for the next
// minute on its controlled clock, waits for the ringing dialog in an unrelated view, checks that Back keeps the dialog
// open and that Dismiss closes it, and removes the alarm again (runAlarmRing).
//
// Prompt 2.4.1A4 (D-A4-001, owner authorization of December 9, 2026): the audit no longer depends on the time it runs
// at. Unless --clock says otherwise, the pages run on a controlled clock at a known test time (AUDIT_TEST_TIME on the
// day of the run, in the pages' time zone), and the fixture places its time-sensitive sample records relative to that
// clock (scripts/lib/auditSchedule.ts), so no sample reminder comes due during a run; the fixture records the quiet
// window it was made for, and a run outside it is refused or reported. Every in-app notification is recorded
// (scripts/lib/notificationProbe.mjs): one that appears while an ordinary view is probed is an unexpected-notification
// finding, wherever it is on the screen, and the notifications an interaction workflow produced are dismissed and the
// stack checked empty before the next one. Notifications are tested on purpose instead, in NOTIFICATION_CONFIGS
// (runNotificationStage): a ringing alarm with reminders arriving over it, an event reminder, a chore reminder, a timer
// finishing, completions in quick succession with their one Undo, an error, and a reminder over an editor with the
// keyboard up, each checked where it shows, with a negative control that proves the checks still see a notification
// placed over a control. The obstruction checks themselves are unchanged and still count a notification.
//
// It fails (exit code 1) when any probe reports a finding, and writes the full report as JSON. Nothing here touches a
// real database or a server: the browser profile is temporary and the data is synthetic.
//
// Usage:
//   npm run build:client && npm run audit:interaction -- --out <report.json>   (generates its own fixture)
//   node scripts/interaction-audit.mjs --dist dist [--fixture <fixture.json>] --out <report.json>
//        [--configs phone@412x915:bottom,...] [--views a,b] [--settle 700] [--concurrency 3] [--shard <k>/<n>]
//        [--timezone <IANA zone>] [--clock <ISO instant> | now]
// --timezone runs the pages and generates the fixture in that time zone instead of the computer's (CI runners use
// UTC), so a local run can reproduce what a run elsewhere saw at the same moment.
// --clock starts the pages' clock (and the fixture's) at that instant, for example 2026-12-08T06:59:30 (read in the
// --timezone zone, or the computer's), and lets it run at the real rate: a run can cross 07:00, midnight or a
// daylight-saving change on purpose, at any time of day. It covers Date; see auditClockScript for its limits. Without
// --clock the pages start at AUDIT_TEST_TIME on the day of the run; --clock now starts them at the real time.
// --shard runs the k-th of n balanced, disjoint parts of the configurations (CI runs the parts in parallel jobs; together
// they are exactly the full set).
// Config syntax: <mode>@<width>[x<height>]:<player>[:<textScale>][:nobar][:mixed], player = bottom | topbar. "bottom"
// seeds a playing queue, so the bottom mini player shows; "topbar" seeds none, so no mini player shows. The fixture's
// alarms make the Time Suite bar show the next alarm; "nobar" turns that off, so the bar is absent. "mixed" gives some
// modules a presentation of their own (MIXED_PRESENTATIONS), so moving between views crosses presentations.

import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { access, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { probeView } from './lib/interactionProbe.mjs';
import {
  KEYBOARD_EMULATION, adoptFocusedCreateField, countActiveRecords, fillAndSave, openCreateControl, pressBack, probeKeyboard, probeOpenOverlay, probeSearch, undoLatest,
  auditClockScript, auditSampleState, dismissRingingAlarm, plantRingingAlarm, ringingAlarmOpen, sweepAuditSamples, waitForRingingAlarm,
} from './lib/workflowProbe.mjs';
import { observeAlarmExpiry, setAuditRingingDuration } from './lib/alarmExpiryProbe.mjs';
import {
  NOTIFICATION_MARKER, NOTIFICATION_RECORDER, completeTasks, dismissNotification, holdNotification, importMalformedLayout, isTimedNotification,
  notificationsOnScreen, placeNotificationOver, plantNotificationSources, probeNotifications, settleNotifications, takeNotifications, taskStates,
  undoNotification, waitForNotification, waitForNotificationToLeave,
} from './lib/notificationProbe.mjs';

const args = Object.fromEntries(process.argv.slice(2).reduce((pairs, value, index, list) => {
  if (value.startsWith('--')) pairs.push([value.slice(2), list[index + 1] && !list[index + 1].startsWith('--') ? list[index + 1] : 'true']);
  return pairs;
}, []));

export const DEFAULT_CONFIGS = [
  'phone@412x915:bottom', 'phone@412x915:topbar', 'phone@360x740:bottom', 'phone@412x915:bottom:200',
  'advanced@412x915:bottom', 'advanced@1280x800:bottom', 'advanced@1280x800:topbar',
  'simple@412x915:bottom', 'game_menu@412x915:bottom', 'game_menu@1280x800:bottom',
  'computer@1280x800:bottom', 'computer@1920x1080:topbar', 'phone@915x412:bottom',
  // Prompt 2.4.1A1 (OWNER-FIX-08): risk-based additions. The narrowest phone, 150 % text with no mini player, the Time
  // Suite bar absent, tablet portrait and landscape, and very large desktops.
  'phone@320x640:bottom', 'phone@390x844:topbar:150', 'phone@412x915:bottom:nobar', 'advanced@768x1024:bottom',
  'advanced@1024x768:topbar', 'computer@2560x1440:bottom', 'computer@3840x2160:topbar',
  // Mixed presentations: a Phone shell with Advanced and Simple modules, and an Advanced shell with Phone modules.
  'phone@412x915:bottom:mixed', 'advanced@1280x800:bottom:mixed',
  // The remaining owner-listed widths: 430 and 480 px phones and a 3440 px ultrawide.
  'phone@430x932:bottom', 'phone@480x1040:topbar', 'computer@3440x1440:bottom',
  // Neither persistent bar: no mini player and the Time Suite bar off.
  'phone@360x740:topbar:nobar',
];

/** Module presentations for "mixed" configurations, different from the shell's (UX-24-B3: one presentation per module). */
export const MIXED_PRESENTATIONS = {
  phone: { calendar: 'advanced', tasks: 'advanced', time_suite: 'advanced', notes: 'simple' },
  advanced: { today: 'phone', chores: 'phone', time_suite: 'phone', tasks: 'simple' },
};

/**
 * Splits the configurations into n disjoint parts of similar work and returns part k (1-based). Every configuration is
 * in exactly one part. Work is weighted: Settings Center pages and the interaction workflow roughly double and triple a
 * configuration's time.
 */
export function shardConfigs(labels, k, n) {
  if (!Number.isInteger(n) || n < 1 || !Number.isInteger(k) || k < 1 || k > n) throw new Error(`Bad shard ${k}/${n}.`);
  const loads = Array(n).fill(0);
  const parts = Array.from({ length: n }, () => []);
  const weight = (label) => 1 + (SETTINGS_PAGE_CONFIGS.includes(label) ? 1 : 0) + (WORKFLOW_CONFIGS.includes(label) ? 2 : 0)
    + (NOTIFICATION_CONFIGS.includes(label) ? 1 : 0);
  // Heaviest first, each to the lightest part; ties keep the listed order, so the split is deterministic.
  const ordered = labels.map((label, index) => ({ label, index, weight: weight(label) })).sort((a, b) => b.weight - a.weight || a.index - b.index);
  for (const item of ordered) {
    const target = loads.indexOf(Math.min(...loads));
    loads[target] += item.weight;
    parts[target].push(item);
  }
  return parts[k - 1].sort((a, b) => a.index - b.index).map(item => item.label);
}

export function parseConfig(text) {
  const match = /^([a-z_]+)@(\d+)(?:x(\d+))?:(bottom|topbar)(?::(\d+))?((?::(?:nobar|mixed))*)$/.exec(text.trim());
  if (!match) throw new Error(`Bad config "${text}". Use <mode>@<width>[x<height>]:<bottom|topbar>[:<textScale>][:nobar][:mixed].`);
  const width = Number(match[2]);
  const flags = new Set((match[6] || '').split(':').filter(Boolean));
  if (flags.has('mixed') && !MIXED_PRESENTATIONS[match[1]]) throw new Error(`Config "${text}": no mixed presentations are defined for ${match[1]}.`);
  return {
    label: text.trim(), mode: match[1], width, height: Number(match[3] || (width < 700 ? 915 : 900)), player: match[4],
    textScale: Number(match[5] || 100), timeBar: flags.has('nobar') ? 'off' : 'default',
    moduleOverrides: flags.has('mixed') ? MIXED_PRESENTATIONS[match[1]] : null,
  };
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
    tx.objectStore('settings').put({ id: 'device-prefs', presentationMode: data.mode, phoneModeRecommendationDismissed: true,
      ...(data.timeBar === 'off' ? { timeBar: { nextAlarm: false } } : {}),
      ...(data.moduleOverrides ? { layout: { version: 1, contexts: { default: { moduleOverrides: data.moduleOverrides } } } } : {}) });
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

/**
 * Settings Center module pages (D-A1-016, D-A1-017): long pages of switches and panels that load on demand. They are
 * probed in a risk-based subset of configurations (Phone with the bottom player at two widths, Advanced and Computer)
 * rather than in all of them.
 */
export const SETTINGS_PAGE_CONFIGS = ['phone@412x915:bottom', 'phone@360x740:bottom', 'advanced@1280x800:bottom', 'computer@1280x800:bottom'];

/**
 * Settings Center pages probed in every configuration, so in every presentation mode (2.4.1A1-M1): Software Updates,
 * with the AI Verified report and Personally Verified, must be usable in the Phone, Simple, Advanced, Game Menu and
 * Computer layouts.
 */
export const SETTINGS_CENTER_PAGES = [{
  id: 'updates',
  hash: '#settings/updates',
  // Probed a second time with these open: the preferences (the option that lists every release turned on, so the
  // release history is long), the release history, the update history and the Personally Verified form with its notes.
  sections: {
    open: ['Manage Update Preferences', 'Release History', 'View Update History', 'Mark as Personally Verified'],
    // Advanced-only by design (labelled "(advanced)", hidden in the Simple layout): required in every presentation except Simple.
    tick: { label: 'Show releases that never reached the AI Verified channel', exceptModes: ['simple'] },
    // Negative control: a scripted press of the confirmation must be refused and create no record.
    refuse: { button: 'I Tested This Release Myself', message: 'Only you can mark a release as Personally Verified', unchanged: 'not personally verified' },
  },
}];

/**
 * Waits (up to 10 s) until nothing in the stage reports aria-busy, so a page is probed as it settles rather than while
 * a check it started is still changing it (Software Updates checks the channel when it first opens). Returns the
 * milliseconds waited, or null when it was still busy and is probed as it is.
 */
export async function waitUntilNotBusy(cdp, timeoutMs = 10_000) {
  return cdp.eval(`(async () => {
    const start = performance.now();
    while (document.querySelector('.dp-module-stage [aria-busy="true"]')) {
      if (performance.now() - start > ${timeoutMs}) return null;
      await new Promise(r => setTimeout(r, 50));
    }
    await new Promise(r => setTimeout(r, 200));
    return Math.round(performance.now() - start);
  })()`);
}

/**
 * Opens a page's secondary sections by pressing their buttons. Returns the labels it could not find and whether the
 * option to tick was found and ticked; a missing option counts as missing only where the presentation must show it.
 */
export async function openSections(cdp, sections, mode) {
  const tickRequired = !!sections.tick && !(sections.tick.exceptModes ?? []).includes(mode);
  return cdp.eval(`(async (spec) => {
    const stage = () => document.querySelector('.dp-module-stage') || document.body;
    const wait = ms => new Promise(r => setTimeout(r, ms));
    const missing = [];
    let ticked = false;
    for (const label of spec.open) {
      const button = [...stage().querySelectorAll('button')].find(b => b.textContent.trim() === label);
      if (!button) { missing.push(label); continue; }
      if (button.getAttribute('aria-expanded') !== 'true') button.click();
      await wait(200);
      if (label === spec.open[0] && spec.tick) {
        const box = [...stage().querySelectorAll('label')].find(l => l.textContent.includes(spec.tick.label))?.querySelector('input[type="checkbox"]');
        if (box) { if (!box.checked) { box.click(); await wait(200); } ticked = true; } else if (spec.tickRequired) missing.push(spec.tick.label);
      }
    }
    return { missing, ticked };
  })(${JSON.stringify({ ...sections, tickRequired })})`);
}

/** The negative control: presses the confirmation from a script and reports whether it was refused with no record. */
export async function scriptedConfirmationRefused(cdp, refuse) {
  return cdp.eval(`(async (spec) => {
    const stage = document.querySelector('.dp-module-stage') || document.body;
    const button = [...stage.querySelectorAll('button')].find(b => b.textContent.trim() === spec.button);
    if (!button) return 'confirmation button missing';
    button.click();
    await new Promise(r => setTimeout(r, 500));
    const text = stage.textContent || '';
    if (!text.includes(spec.message)) return 'the scripted confirmation was not refused';
    if (!text.includes(spec.unchanged)) return 'the scripted confirmation changed the status';
    return 'refused';
  })(${JSON.stringify(refuse)})`);
}

/**
 * Configurations in which every routed view also runs the interaction workflow (OWNER-FIX-08). Phone first, because
 * the owner found the reported defects in real phone use: both persistent bars, the narrowest widths, 150 % text, the
 * Time Suite bar absent and phone landscape. Then Simple, a tablet, Advanced, Game Menu and Computer.
 */
export const WORKFLOW_CONFIGS = [
  'phone@412x915:bottom', 'phone@360x740:bottom', 'phone@320x640:bottom', 'phone@390x844:topbar:150',
  'phone@412x915:bottom:nobar', 'phone@915x412:bottom', 'phone@412x915:bottom:mixed', 'simple@412x915:bottom', 'advanced@768x1024:bottom',
  'advanced@1280x800:bottom', 'game_menu@1280x800:bottom', 'computer@1920x1080:topbar',
];

/** Uncaught exceptions are findings. Console errors are recorded for review: some report expected offline states. */
function watchErrors(cdp) {
  const state = { exceptions: [], consoleErrors: [] };
  cdp.on('Runtime.exceptionThrown', params => {
    const details = params.exceptionDetails ?? {};
    state.exceptions.push(String(details.exception?.description ?? details.text ?? 'exception').split('\n')[0].slice(0, 200));
  });
  cdp.on('Runtime.consoleAPICalled', params => {
    if (params.type !== 'error') return;
    state.consoleErrors.push(params.args.map(arg => arg.value ?? arg.description ?? '').join(' ').split('\n')[0].slice(0, 200));
  });
  return {
    take() {
      const taken = { exceptions: state.exceptions.splice(0), consoleErrors: state.consoleErrors.splice(0) };
      return taken;
    },
  };
}

/** Runs the interaction workflow in one view. Returns a result shaped like a view probe's. */
async function runWorkflow({ cdp, config, view, fixture, settleMs }) {
  const findings = [];
  const workflow = {};
  let checks = 0;
  await cdp.eval(`(() => { location.hash = '#view/${view}'; })()`);
  await delay(settleMs);
  const startHash = await cdp.eval('location.hash');
  const count = `(${countActiveRecords.toString()})()`;
  const recordsAtStart = await cdp.eval(count);
  workflow.create = await cdp.eval(`(${openCreateControl.toString()})(${JSON.stringify(fixture.createActions ?? [])})`);
  if (workflow.create.found) {
    await delay(650);
    const opened = await cdp.eval(`(${probeOpenOverlay.toString()})()`);
    workflow.overlay = opened.overlay;
    findings.push(...opened.findings);
    if (opened.overlay) {
      checks += 4 + opened.overlay.actions;
      if (config.width <= 1024) {
        const keyboard = await cdp.eval(`(${probeKeyboard.toString()})({})`);
        workflow.keyboard = { field: keyboard.field, inset: keyboard.inset, published: keyboard.published };
        findings.push(...keyboard.findings);
        if (keyboard.field) checks += 2;
      }
      const back = await cdp.eval(`(${pressBack.toString()})({})`);
      workflow.back = back;
      checks += 2;
      if (back.after >= back.before) findings.push({ kind: 'back-did-not-close', detail: `Back left ${back.after} dialog(s) open (${back.before} before)` });
      if (back.hashAfter !== back.hashBefore) findings.push({ kind: 'back-left-view', detail: `Back closed the dialog and also left ${back.hashBefore} for ${back.hashAfter}` });
      // Save, then Undo: open the editor again, give it a title, save, and check the record really was written; where
      // the notification offers Undo, check that Undo really removes it again.
      if (back.after < back.before) {
        const before = await cdp.eval(count);
        const again = await cdp.eval(`(${openCreateControl.toString()})(${JSON.stringify(fixture.createActions ?? [])})`);
        if (again.found) {
          await delay(650);
          const save = await cdp.eval(`(${fillAndSave.toString()})({ title: ${JSON.stringify(`Audit sample ${view}`)} })`);
          if (save.submitted) {
            checks += 1;
            // The sample alarm must not keep the editor's default time, or it can ring during the run (fillAndSave).
            if (save.alarm && !save.alarm.applied) findings.push({ kind: 'audit-sample-alarm-time', detail: `the alarm editor did not take the sample time ${save.alarm.time}, so the sample alarm could ring during the audit` });
            save.created = (await cdp.eval(count)) - before;
            if (save.created <= 0 && !save.error) {
              findings.push({ kind: save.stillOpen ? 'save-no-effect' : 'save-lost', detail: save.stillOpen
                ? `"${save.submitted}" left the editor open with no record saved and no message`
                : `"${save.submitted}" closed the editor but no record was saved` });
            }
            if (save.created > 0) {
              const undo = await cdp.eval(`(${undoLatest.toString()})({})`);
              save.undo = undo;
              if (undo.offered) {
                checks += 1;
                const remaining = (await cdp.eval(count)) - before;
                if (remaining !== 0) findings.push({ kind: 'undo-incomplete', detail: `Undo after saving left ${remaining} record(s) of ${save.created} created` });
              }
            }
          }
          workflow.save = save;
        }
      }
    } else {
      workflow.hashAfter = await cdp.eval('location.hash');
      const created = (await cdp.eval(count)) - recordsAtStart;
      if (created <= 0 && !workflow.create.inline) {
        // A field in the page that took focus (a quick-add row, a capture box) is the create form.
        const adopted = await cdp.eval(`(${adoptFocusedCreateField.toString()})()`);
        if (adopted.adopted) { workflow.create.inline = true; workflow.create.adopted = adopted.field; }
      }
      if (created > 0) {
        // The control created a record directly (for example "New Book"): check its Undo, where offered.
        workflow.direct = { created };
        checks += 1;
        const undo = await cdp.eval(`(${undoLatest.toString()})({})`);
        workflow.direct.undo = undo;
        if (undo.offered) {
          checks += 1;
          const remaining = (await cdp.eval(count)) - recordsAtStart;
          if (remaining !== 0) findings.push({ kind: 'undo-incomplete', detail: `Undo after creating left ${remaining} record(s) of ${created} created` });
        }
      } else if (workflow.create.inline) {
        // The create control is a form in the page (Simple, Advanced, Game Menu and Computer use these): the same
        // keyboard, save and Undo checks, without the overlay ones.
        if (config.width <= 1024) {
          const keyboard = await cdp.eval(`(${probeKeyboard.toString()})({ inline: true })`);
          workflow.keyboard = { field: keyboard.field, inset: keyboard.inset, published: keyboard.published, inline: true };
          findings.push(...keyboard.findings);
          if (keyboard.field) checks += 2;
        }
        const before = await cdp.eval(count);
        const save = await cdp.eval(`(${fillAndSave.toString()})({ title: ${JSON.stringify(`Audit sample ${view}`)}, inline: true })`);
        if (save.submitted) {
          checks += 1;
          if (save.alarm && !save.alarm.applied) findings.push({ kind: 'audit-sample-alarm-time', detail: `the alarm editor did not take the sample time ${save.alarm.time}, so the sample alarm could ring during the audit` });
          save.created = (await cdp.eval(count)) - before;
          // A form that updates an existing record (Diary's entry for the day) creates none but says so in a notification.
          if (save.created <= 0 && !save.error && !save.notice) findings.push({ kind: 'save-no-effect', detail: `"${save.submitted}" in the page's create form saved no record and showed no message` });
          if (save.created > 0) {
            const undo = await cdp.eval(`(${undoLatest.toString()})({})`);
            save.undo = undo;
            if (undo.offered) {
              checks += 1;
              const remaining = (await cdp.eval(count)) - before;
              if (remaining !== 0) findings.push({ kind: 'undo-incomplete', detail: `Undo after saving left ${remaining} record(s) of ${save.created} created` });
            }
          }
        }
        workflow.save = save;
      }
    }
    // Leave the view clean for the search step whatever happened above. A request to discard typed text is accepted.
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const open = await cdp.eval(`[...document.querySelectorAll('dialog[open], [role="dialog"], [role="alertdialog"]')].filter(el => el.getBoundingClientRect().height > 0).length`);
      if (!open) break;
      const discarded = await cdp.eval(`(() => { const b = [...document.querySelectorAll('dialog[open] button, [role="alertdialog"] button')].find(el => /^discard\\b/i.test((el.textContent || '').trim()) && el.getBoundingClientRect().height > 0); if (b) b.click(); return Boolean(b); })()`);
      if (discarded) { await delay(300); continue; }
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
      await delay(300);
    }
    if (await cdp.eval('location.hash') !== startHash) {
      await cdp.eval(`(() => { location.hash = ${JSON.stringify(startHash)}; })()`);
      await delay(settleMs);
    }
  }
  const search = await cdp.eval(`(${probeSearch.toString()})({})`);
  workflow.search = search.search ? { field: search.search, filtered: search.filtered } : null;
  findings.push(...search.findings);
  if (search.search) checks += 2;
  return { view: `@workflow:${view}`, stage: null, checks, workflow, findings };
}

const textScaleScript = (scale) => `(() => { if (document.getElementById('audit-text-scale')) return;
  const root = document.documentElement; const base = parseFloat(getComputedStyle(root).getPropertyValue('--dp-font-size')) || 16;
  const style = document.createElement('style'); style.id = 'audit-text-scale';
  style.textContent = ':root { --dp-font-size: ' + (base * ${scale} / 100) + 'px !important; font-size: ${scale}% !important; }';
  document.head.appendChild(style); })()`;

/**
 * The --clock instant in epoch ms. An ISO time with Z or an offset is that instant; a wall-clock time without one
 * (2026-12-08T06:59:30) is read in `timeZone` (the --timezone zone, else the computer's). A wall-clock time that a
 * daylight-saving gap skips resolves forward, as the application's Date does; one that occurs twice takes the first.
 */
export function clockInstant(text, timeZone) {
  const value = String(text ?? '').trim();
  if (/(?:Z|[+-]\d{2}:?\d{2})$/i.test(value)) {
    const ms = Date.parse(value);
    if (!Number.isFinite(ms)) throw new Error(`--clock ${value} is not a valid instant.`);
    return ms;
  }
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(value);
  if (!m) throw new Error(`--clock ${value}: use an ISO time such as 2026-12-08T06:59:30 or 2026-12-08T14:59:30Z.`);
  const [y, mo, d, h, mi, s] = m.slice(1).map(part => Number(part ?? 0));
  const wall = Date.UTC(y, mo - 1, d, h, mi, s);
  if (!Number.isFinite(wall) || new Date(wall).getUTCMonth() !== mo - 1 || new Date(wall).getUTCDate() !== d || h > 23 || mi > 59 || s > 59) throw new Error(`--clock ${value} is not a valid time.`);
  const zone = timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const offsetAt = ms => {
    const p = Object.fromEntries(parts.formatToParts(new Date(ms)).map(part => [part.type, part.value]));
    return Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute), Number(p.second)) - Math.floor(ms / 1000) * 1000;
  };
  // The earlier of the zone's offsets around this wall time: the first occurrence of a repeated hour, and a skipped
  // time moved forward by the gap.
  const candidates = [wall - offsetAt(wall - 86_400_000), wall - offsetAt(wall + 86_400_000)];
  const exact = candidates.filter(ms => ms + offsetAt(ms) === wall).sort((a, b) => a - b);
  return exact[0] ?? Math.max(...candidates);
}

/** Text that marks what the audit itself created: the workflow's sample titles and the deliberately ringing alarm. */
export const AUDIT_MARKERS = ['Audit sample', 'Audit ringing alarm'];
const RINGING_ALARM = { id: 'audit-ringing-alarm', title: 'Audit ringing alarm' };

/**
 * Configurations that ring an alarm on purpose, one per presentation mode: the ringing dialog is global, and Back must
 * keep it open in every mode.
 */
export const ALARM_RING_CONFIGS = ['phone@412x915:bottom', 'simple@412x915:bottom', 'advanced@768x1024:bottom', 'game_menu@1280x800:bottom', 'computer@1920x1080:topbar'];

/**
 * Configurations with the notification stage (Prompt 2.4.1A4): all five presentations, at a common and a narrow phone
 * width (with neither persistent bar), a tablet, the Advanced 1024×768 window where D-A4-001 was found, and desktops.
 */
export const NOTIFICATION_CONFIGS = ['phone@412x915:bottom', 'phone@360x740:topbar:nobar', 'simple@412x915:bottom', 'advanced@768x1024:bottom',
  'advanced@1024x768:topbar', 'game_menu@1280x800:bottom', 'computer@1920x1080:topbar'];

/** The pages' clock without --clock: this time on the day of the run, in the pages' time zone. */
export const AUDIT_TEST_TIME = '14:00:00';

/**
 * The fixture's quiet window must cover the run (D-A4-001): a fixture without one was made before 5.1.12 and can show
 * sample reminders at any time; one made for another clock can too. Throws before anything starts.
 */
export function checkFixtureClock(fixture, startMs) {
  const clock = fixture?.clock;
  if (!clock || !Number.isFinite(clock.quietFromMs) || !Number.isFinite(clock.quietUntilMs)) {
    throw new Error('The fixture has no quiet window (it was written before 5.1.12), so its sample reminders could come due during the run. Generate it again.');
  }
  if (startMs < clock.quietFromMs || startMs > clock.quietUntilMs - 30 * 60_000) {
    throw new Error(`The fixture was made for a run from ${clock.quietFrom} to ${clock.quietUntil}, but this run starts at ${new Date(startMs).toISOString()}. Generate it for this clock.`);
  }
  return clock;
}

/**
 * Turns the notifications recorded since the last look into findings. Outside a workflow or a stage none is expected:
 * the sample data produces none during a run, so any is unexpected, wherever it shows. A workflow produces its own
 * (saved, undone), never a reminder, alarm, timer or chore notification, so one of those is unexpected there too.
 */
async function noteNotifications(cdp, result, { workflow = false, allow = [] } = {}) {
  const shown = await cdp.eval(`(${takeNotifications.toString()})()`);
  if (!shown?.length) return;
  result.notifications = [...(result.notifications ?? []), ...shown.map(entry => entry.text)];
  for (const entry of shown) {
    const timed = isTimedNotification(entry.text);
    if (workflow && (!timed || allow.some(text => entry.text.includes(text)))) continue;
    result.findings.push({ kind: 'unexpected-notification', detail: `"${entry.text}" (${entry.priority || 'routine'}) appeared at ${new Date(entry.at).toISOString()} on ${entry.hash || 'the start page'}${workflow ? ' during a workflow that creates no timed record' : ' while no workflow was running'}` });
  }
}

const escapeRegExp = text => String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Loads the application again at a view, after the audit changed its database from a page where it was not running. */
async function restartApp({ cdp, appOrigin, config, view, settleMs }) {
  await cdp.send('Page.navigate', { url: `${appOrigin}/#view/${view}` });
  await delay(500);
  if (!await cdp.eval(waitForApp)) throw new Error(`${config.label}: the application did not start again at ${view}.`);
  await delay(Math.max(1200, settleMs));
  if (config.textScale !== 100) await cdp.eval(textScaleScript(config.textScale));
}

/** Opens the same-origin page where the application does not run, so it cannot write its state back over a change. */
async function leaveApp({ cdp, appOrigin, config }) {
  await cdp.send('Page.navigate', { url: `${appOrigin}/icons/icon.svg` });
  await delay(400);
  if (await cdp.eval("Boolean(document.getElementById('root'))")) throw new Error(`${config.label}: the cleanup page runs the application.`);
}

/**
 * Isolated fixture cleanup (Prompt 2.4.1A2). Undo cannot remove everything a workflow saves: alarm creation and timer
 * start offer no Undo, some editors save without one, and Diary updates the day's entry. Anything left could interfere
 * with later workflows (a sample alarm ringing, a sample timer finishing, a draft offered back), so whatever happened in
 * the workflow, the audit removes it from this configuration's own database (never a real one), starts the application
 * again and checks that nothing is left: no record, draft, setting or stored value carrying a marker, and no marker
 * text on the screen. Returns what it found and removed; `remaining` lists anything still there.
 */
export async function cleanUpAuditSamples({ cdp, appOrigin, fixture, config, view, settleMs, markers = AUDIT_MARKERS }) {
  const state = await cdp.eval(`(${auditSampleState.toString()})(${JSON.stringify({ markers })})`);
  const found = [...state.records.map(r => `${r.type}:${r.title}`), ...(state.drafts ? [`${state.drafts} draft(s)`] : []),
    ...state.settings.map(id => `settings:${id}`), ...state.storage.map(key => `localStorage:${key}`)];
  if (!state.records.length && !state.drafts) return { needed: false, found, remaining: found };
  const ids = new Set(state.records.map(r => r.id));
  const originals = (fixture.records ?? []).filter(r => ids.has(r.id));
  await leaveApp({ cdp, appOrigin, config });
  const swept = await cdp.eval(`(${sweepAuditSamples.toString()})(${JSON.stringify({ markers, originals })})`);
  await restartApp({ cdp, appOrigin, config, view, settleMs });
  const after = await cdp.eval(`(${auditSampleState.toString()})(${JSON.stringify({ markers, visible: true })})`);
  const remaining = [...after.records.map(r => `${r.type}:${r.title}`), ...(after.drafts ? [`${after.drafts} draft(s)`] : []),
    ...after.settings.map(id => `settings:${id}`), ...after.storage.map(key => `localStorage:${key}`), ...(after.visible ? [`on screen: "${after.visible}"`] : [])];
  return { needed: true, found, removed: swept.removed, restored: swept.restored, related: swept.related, remaining };
}

/**
 * A deliberately ringing alarm (Prompt 2.4.1A2): the protected ringing dialog, tested on purpose rather than by luck.
 * The audit plants an alarm for the next whole minute, moves this tab's controlled clock to 12 s before it, starts the
 * application in an unrelated view and waits for the ringing dialog. Back must leave it open (ModalDialog backProtected)
 * without leaving the view; Dismiss must close it. The alarm is then removed like any other audit record.
 */
async function runAlarmRing({ cdp, appOrigin, fixture, config, settleMs, clockOffsetMs, clockInstalled }) {
  const findings = [];
  let checks = 0;
  const ring = {};
  const view = 'tasks';
  if (!clockInstalled) await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: auditClockScript(clockOffsetMs) });
  try {
    await leaveApp({ cdp, appOrigin, config });
    ring.planted = await cdp.eval(`(${plantRingingAlarm.toString()})(${JSON.stringify({ ...RINGING_ALARM, leadMs: 12_000 })})`);
    await restartApp({ cdp, appOrigin, config, view, settleMs: 0 });
    ring.seen = await cdp.eval(`(${waitForRingingAlarm.toString()})(${JSON.stringify({ title: RINGING_ALARM.title, timeoutMs: 45_000, target: ring.planted.target })})`);
    checks += 1;
    if (!ring.seen.rang) findings.push({ kind: 'alarm-did-not-ring', detail: `the alarm planted for ${ring.planted.time} did not ring within 45 s of the application starting` });
    else {
      const back = await cdp.eval(`(${pressBack.toString()})({})`);
      ring.back = { ...back, stillRinging: await cdp.eval(`(${ringingAlarmOpen.toString()})(${JSON.stringify({ title: RINGING_ALARM.title })})`) };
      checks += 2;
      if (!ring.back.stillRinging) findings.push({ kind: 'ringing-alarm-closed-by-back', detail: 'Back closed the ringing alarm dialog, which must stay open until the alarm is dismissed or snoozed' });
      if (back.hashAfter !== back.hashBefore) findings.push({ kind: 'back-left-view', detail: `Back with the alarm ringing left ${back.hashBefore} for ${back.hashAfter}` });
      ring.dismiss = await cdp.eval(`(${dismissRingingAlarm.toString()})(${JSON.stringify({ title: RINGING_ALARM.title })})`);
      checks += 1;
      if (!ring.dismiss.clicked) findings.push({ kind: 'ringing-alarm-no-dismiss', detail: `the ringing dialog offers no Dismiss button (buttons: ${ring.seen.buttons.join(', ')})` });
      else if (ring.dismiss.stillOpen) findings.push({ kind: 'ringing-alarm-not-dismissed', detail: `"${ring.dismiss.label}" left the ringing dialog open` });
    }
    // Keep the explicit Dismiss test above. A different occurrence must expire through the ordinary elapsed clock.
    await leaveApp({ cdp, appOrigin, config });
    const limited = { id: 'audit-ringing-alarm-expiry', title: `${RINGING_ALARM.title} expiry` };
    const limit = await cdp.eval(`(${plantRingingAlarm.toString()})(${JSON.stringify(limited)})`);
    await cdp.eval(`(${setAuditRingingDuration.toString()})(${JSON.stringify({ id: limited.id, target: limit.target, minutes: 1 })})`);
    await restartApp({ cdp, appOrigin, config, view, settleMs: 0 });
    const started = await cdp.eval(`(${waitForRingingAlarm.toString()})(${JSON.stringify({ title: limited.title, timeoutMs: 45_000, target: limit.target })})`);
    checks += 1;
    if (!started.rang) findings.push({ kind: 'limited-alarm-did-not-ring', detail: 'The one-minute alarm never rang.' });
    else {
      ring.expiry = await cdp.eval(`(${observeAlarmExpiry.toString()})(${JSON.stringify({ ...limited, target: limit.target })})`);
      checks += 2;
      if (ring.expiry.open || ring.expiry.elapsedMs < 55_000 || ring.expiry.elapsedMs > 67_000) {
        findings.push({ kind: 'ringing-limit-not-observed', detail: `open=${ring.expiry.open}, elapsed=${ring.expiry.elapsedMs} ms` });
      }
      if (!ring.expiry.retainedSeries || ring.expiry.missed.length !== 1 || ring.expiry.missed[0].reason !== 'duration_expired') {
        findings.push({ kind: 'alarm-expiry-state-wrong', detail: 'The recurring alarm did not retain one observed expired occurrence.' });
      }
    }
  } finally {
    // Back to the configuration's own clock, then remove the alarm and check that it is gone.
    await cdp.eval("sessionStorage.removeItem('planaday-audit-clock-offset')").catch(() => undefined);
  }
  ring.cleanup = await cleanUpAuditSamples({ cdp, appOrigin, fixture, config, view, settleMs, markers: [RINGING_ALARM.title] });
  checks += 1;
  if (!ring.cleanup.needed) findings.push({ kind: 'audit-cleanup-incomplete', detail: 'the planted alarm was not found for removal' });
  if (ring.cleanup.remaining.length) findings.push({ kind: 'audit-cleanup-incomplete', detail: `left after the ringing stage: ${ring.cleanup.remaining.join(', ')}` });
  return { view: '@alarm-ring', stage: null, checks, ring, findings };
}

/**
 * The notification stage (Prompt 2.4.1A4): notifications created on purpose, each checked where it shows
 * (probeNotifications), in one view with a floating create button where the presentation has one.
 *
 * 1. Plants an alarm, an event and a chore whose reminders come due at the same minute T, a running timer that finishes
 *    two seconds later, and a second event whose reminder comes due at T + 1 minute; moves this tab's clock to just
 *    before T and starts the application on Tasks.
 * 2. The alarm rings and the reminders arrive over its dialog: the dialog's actions must not be covered.
 * 3. Each reminder (event, chore, timer) must show as an alert and is checked, then dismissed with its own ✕, which
 *    lets the next one in (Phone shows one alert at a time).
 * 4. Completes tasks in quick succession: one notification must say how many, and its Undo must reopen exactly those.
 *    The notification must then leave by itself.
 * 5. Imports a file that is not a layout profile: the error must show as one, announced as an alert, and is checked.
 *    Negative controls: with the error held on screen, the notification is placed over a pinned control and then over
 *    the whole window; probeNotifications and the view probe's end-of-page check must each report it.
 * 6. Opens the create editor, raises the emulated keyboard over its field and waits for the second reminder: it must
 *    not cover the editor's actions or the field.
 * 7. Removes what it planted, restarts, and checks that nothing is left and no notification remains.
 */
/**
 * Opens a view by its address and returns the title of the view shown (the first part of document.title). The app
 * changes views with history.pushState, which leaves the address as it was, so the address can still name a view that
 * is no longer shown (dismissing a ringing alarm opens Today). The address is cleared first, so setting it always
 * changes it.
 */
async function openView(cdp, view, settleMs) {
  await cdp.eval(`(() => { if (location.hash === '#view/${view}') location.hash = ''; })()`);
  await delay(80);
  await cdp.eval(`(() => { location.hash = '#view/${view}'; })()`);
  await delay(settleMs);
  await waitUntilNotBusy(cdp);
  return cdp.eval("document.title.split(' | ')[0]");
}

// The titles the app gives these views (document.title, set in AppContext): the stage checks it is where it means to be.
const STAGE_VIEW_TITLES = { tasks: 'Tasks', today: 'Daily Spread' };

async function runNotificationStage({ cdp, appOrigin, fixture, config, settleMs, clockOffsetMs, clockInstalled }) {
  const findings = [];
  let checks = 0;
  const stage = { steps: {} };
  const view = 'tasks';
  const probe = async (step) => {
    const result = await cdp.eval(`(${probeNotifications.toString()})()`);
    checks += result.checks;
    for (const finding of result.findings) findings.push({ ...finding, detail: `${step}: ${finding.detail}` });
    return { notifications: result.notifications.map(n => `${n.text} [${n.priority}${n.tone && n.tone !== 'info' ? `, ${n.tone}` : ''}]`), temporary: result.temporary, dialog: result.dialog, findings: result.findings.length };
  };
  if (!clockInstalled) await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: auditClockScript(clockOffsetMs) });
  try {
    await cdp.eval(`(${takeNotifications.toString()})()`);
    await leaveApp({ cdp, appOrigin, config });
    stage.planted = await cdp.eval(`(${plantNotificationSources.toString()})(${JSON.stringify({ marker: NOTIFICATION_MARKER, leadMs: 8000 })})`);
    const { titles, target } = stage.planted;
    await restartApp({ cdp, appOrigin, config, view, settleMs: 0 });
    // 2. The alarm rings; the reminders arrive over its dialog.
    const ring = await cdp.eval(`(${waitForRingingAlarm.toString()})(${JSON.stringify({ title: titles.alarm, timeoutMs: 30_000, target })})`);
    checks += 1;
    stage.steps.ringing = { rang: ring.rang, lateMs: ring.lateMs ?? null };
    if (!ring.rang) findings.push({ kind: 'notification-not-shown', detail: `the alarm planted for ${stage.planted.time} did not ring` });
    else {
      await cdp.eval(`(${waitForNotification.toString()})(${JSON.stringify({ pattern: escapeRegExp(NOTIFICATION_MARKER), timeoutMs: 8000 })})`);
      await delay(400);
      const overlay = await cdp.eval(`(${probeOpenOverlay.toString()})()`);
      checks += overlay.overlay ? overlay.overlay.actions : 0;
      for (const finding of overlay.findings.filter(item => item.kind === 'overlay-action-covered')) findings.push({ ...finding, detail: `ringing alarm: ${finding.detail}` });
      stage.steps.ringing.over = await probe('ringing alarm');
      const dismissed = await cdp.eval(`(${dismissRingingAlarm.toString()})(${JSON.stringify({ title: titles.alarm })})`);
      checks += 1;
      if (!dismissed.clicked || dismissed.stillOpen) findings.push({ kind: 'ringing-alarm-not-dismissed', detail: 'the notification stage could not dismiss its ringing alarm' });
    }
    // 3. Each reminder, checked where it shows and dismissed with its own ✕.
    stage.steps.reminders = {};
    for (const [label, text] of [['event reminder', `Upcoming Event: ${titles.event}`], ['chore reminder', `Chore Reminder: ${titles.chore}`], ['timer completion', `Timer Finished: ${titles.timer}`]]) {
      const pattern = escapeRegExp(text);
      const shown = await cdp.eval(`(${waitForNotification.toString()})(${JSON.stringify({ pattern, timeoutMs: 15_000 })})`);
      checks += 1;
      if (!shown.shown) { findings.push({ kind: 'notification-not-shown', detail: `the ${label} ("${text}") did not show` }); stage.steps.reminders[label] = { shown: false }; continue; }
      if (shown.priority !== 'alert') findings.push({ kind: 'notification-priority', detail: `the ${label} showed as ${shown.priority || 'unknown'}, not as an alert` });
      const where = await probe(label);
      const dismissed = await cdp.eval(`(${dismissNotification.toString()})(${JSON.stringify({ pattern })})`);
      checks += 1;
      if (!dismissed.gone) findings.push({ kind: 'notification-not-dismissible', detail: `the ${label} stayed after its dismiss button was pressed` });
      stage.steps.reminders[label] = { shown: true, waitedMs: shown.waitedMs, ...where, dismissed: Boolean(dismissed.gone) };
    }
    // 4. Completions in quick succession: one notification, one Undo for exactly those. In Tasks, and in Today, whose
    // Top 3 and check list completed silently before 5.1.12 (D-A4-005).
    await cdp.eval(`(${settleNotifications.toString()})({ timeoutMs: 6000 })`);
    // Recorded: the view the app shows after the alarm and reminders, whatever the address says.
    stage.steps.shownAfterReminders = await cdp.eval("document.title.split(' | ')[0]");
    for (const [step, passView] of [['completion', view], ['todayCompletion', 'today']]) {
      const shownView = await openView(cdp, passView, settleMs);
      const completed = shownView === STAGE_VIEW_TITLES[passView] ? await cdp.eval(`(${completeTasks.toString()})({ count: 3 })`) : { titles: [] };
      stage.steps[step] = { view: passView, shown: shownView, titles: completed.titles };
      checks += 1;
      if (shownView !== STAGE_VIEW_TITLES[passView]) {
        findings.push({ kind: 'notification-stage-incomplete', detail: `the stage could not open ${passView} for the completions (it showed "${shownView}")` });
        continue;
      }
      if (completed.titles.length < 2) {
        findings.push({ kind: 'notification-stage-incomplete', detail: `only ${completed.titles.length} task(s) to complete were on screen in ${passView}` });
        continue;
      }
      await delay(600);
      const about = (await cdp.eval(`(${notificationsOnScreen.toString()})()`)).filter(item => /complet/i.test(item.text));
      stage.steps[step].notifications = about.map(item => item.text);
      checks += 1;
      if (about.length !== 1 || !new RegExp(`\\b${completed.titles.length}\\b`).test(about[0].text)) {
        findings.push({ kind: 'notification-not-coalesced', detail: `${passView}: ${completed.titles.length} completions in quick succession showed ${about.length} notification(s): ${about.map(item => `"${item.text}"`).join(', ') || 'none'}` });
      }
      stage.steps[step].where = await probe(`completed tasks in ${passView}`);
      const undo = await cdp.eval(`(${undoNotification.toString()})(${JSON.stringify({ pattern: 'complet' })})`);
      const states = await cdp.eval(`(${taskStates.toString()})(${JSON.stringify({ titles: completed.titles })})`);
      stage.steps[step].undo = { offered: undo.offered, label: undo.label ?? null, reopened: states.filter(state => state.open).length };
      checks += 1;
      if (!undo.offered) findings.push({ kind: 'notification-no-undo', detail: `${passView}: the completion notification offered no Undo` });
      else if (states.some(state => !state.open)) findings.push({ kind: 'notification-undo-incomplete', detail: `${passView}: Undo reopened ${states.filter(state => state.open).length} of ${states.length} completed tasks` });
      const left = await cdp.eval(`(${waitForNotificationToLeave.toString()})({ pattern: '.', timeoutMs: 11000 })`);
      stage.steps[step].leftAfterMs = left.afterMs;
      checks += 1;
      if (!left.left) findings.push({ kind: 'notification-did-not-expire', detail: `${passView}: a notification was still on screen 11 s after the last action, with nothing pointing at it` });
    }
    // 5. An error, and the checks' own negative controls.
    await cdp.eval("(() => { location.hash = '#settings/layout_profiles'; })()");
    await delay(settleMs);
    await waitUntilNotBusy(cdp);
    const imported = await cdp.eval(`(${importMalformedLayout.toString()})()`);
    const errorPattern = 'not a Planaday layout profile';
    const error = imported.found ? await cdp.eval(`(${waitForNotification.toString()})(${JSON.stringify({ pattern: errorPattern, timeoutMs: 6000 })})`) : { shown: false };
    stage.steps.error = { importFound: imported.found, shown: error.shown, priority: error.priority ?? null, tone: error.tone ?? null };
    checks += 1;
    if (!imported.found) findings.push({ kind: 'notification-stage-incomplete', detail: 'the layout profile import was not found on #settings/layout_profiles' });
    else if (!error.shown) findings.push({ kind: 'notification-not-shown', detail: 'importing a file that is not a layout profile showed no error notification' });
    else {
      if (error.tone !== 'danger' || error.priority !== 'critical') findings.push({ kind: 'notification-priority', detail: `the import error showed as ${error.tone}/${error.priority}, not as an error` });
      stage.steps.error.where = await probe('error');
      // The same error again updates the one shown; repeated notifications never stack.
      await cdp.eval(`(${importMalformedLayout.toString()})()`);
      await delay(400);
      const repeats = (await cdp.eval(`(${notificationsOnScreen.toString()})()`)).filter(item => item.text.includes(errorPattern)).length;
      stage.steps.error.repeatedShows = repeats;
      checks += 1;
      if (repeats !== 1) findings.push({ kind: 'notification-repeated', detail: `the same error twice showed ${repeats} notifications` });
      // Held on screen (focus pauses its expiry, as for a keyboard user) and taken back to Tasks, where every
      // presentation has pinned controls and an end of page to check.
      await cdp.eval(`(${holdNotification.toString()})(${JSON.stringify({ pattern: errorPattern })})`);
      await openView(cdp, view, settleMs);
      const control = {};
      const placed = await cdp.eval(`(${placeNotificationOver.toString()})({})`);
      control.placedOver = placed.placed;
      if (placed.placed) {
        await delay(150);
        const seen = await cdp.eval(`(${probeNotifications.toString()})()`);
        control.detected = seen.findings.some(item => /^notification-covers/.test(item.kind));
        checks += 1;
        if (!control.detected) findings.push({ kind: 'notification-negative-control', detail: `a notification placed over ${placed.placed} was not reported` });
      }
      await cdp.eval(`(${placeNotificationOver.toString()})({ mode: 'cover' })`);
      await delay(150);
      control.onScreen = (await cdp.eval(`(${notificationsOnScreen.toString()})()`)).length;
      const covered = await cdp.eval(`(${probeView.toString()})({ settleMs: 60 })`);
      control.bottomCheck = covered.findings.filter(item => item.kind === 'bottom-obstructed').map(item => item.detail.slice(0, 200));
      control.bottomTargets = (covered.bottom ?? []).filter(item => item.role !== 'blank').map(item => item.element);
      checks += 1;
      if (!control.bottomCheck.some(detail => /notification/.test(detail))) findings.push({ kind: 'notification-negative-control', detail: 'a notification covering the window was not reported by the end-of-page check' });
      await cdp.eval(`(${placeNotificationOver.toString()})({ mode: 'clear' })`);
      await cdp.eval(`(${holdNotification.toString()})(${JSON.stringify({ pattern: errorPattern, hold: false })})`);
      const dismissed = await cdp.eval(`(${dismissNotification.toString()})(${JSON.stringify({ pattern: errorPattern })})`);
      checks += 1;
      if (!dismissed.gone) findings.push({ kind: 'notification-not-dismissible', detail: 'the error stayed after its dismiss button was pressed' });
      stage.steps.error.negativeControl = control;
    }
    // 6. A reminder over the create editor with the keyboard up, at T + 1 minute.
    stage.steps.editorView = await openView(cdp, view, settleMs);
    checks += 1;
    if (stage.steps.editorView !== STAGE_VIEW_TITLES[view]) findings.push({ kind: 'notification-stage-incomplete', detail: `the stage could not open ${view} for the editor (it showed "${stage.steps.editorView}")` });
    await cdp.eval(`(${settleNotifications.toString()})({ timeoutMs: 4000 })`);
    const untilSheet = target + 60_000 - await cdp.eval('Date.now()') - 6000;
    if (untilSheet > 0) await delay(untilSheet);
    const create = await cdp.eval(`(${openCreateControl.toString()})(${JSON.stringify(fixture.createActions ?? [])})`);
    await delay(650);
    stage.steps.editor = { create: create.found ? (create.label ?? true) : false };
    const raised = await cdp.eval(`(() => {
      const shown = el => { const b = el.getBoundingClientRect(); return b.width > 0 && b.height > 0; };
      const dialogs = [...document.querySelectorAll('dialog[open], [role="dialog"]')].filter(shown);
      const root = dialogs[dialogs.length - 1] || document.querySelector('[data-audit-create]')?.closest('form') || document.querySelector('[data-audit-create]');
      const field = root && [...root.querySelectorAll('input:not([type]), input[type="text"], textarea')].find(el => shown(el) && !el.disabled && !el.readOnly);
      if (!field) return { field: null, dialog: dialogs.length > 0 };
      field.focus();
      const keyboard = window.innerWidth <= 1024 && typeof window.__auditKeyboard === 'function';
      if (keyboard) window.__auditKeyboard(Math.round(window.innerHeight * 0.42));
      return { field: (field.getAttribute('aria-label') || field.name || field.tagName).slice(0, 40), dialog: dialogs.length > 0, keyboard };
    })()`);
    Object.assign(stage.steps.editor, raised);
    const sheetText = `Upcoming Event: ${titles.sheet}`;
    const sheet = await cdp.eval(`(${waitForNotification.toString()})(${JSON.stringify({ pattern: escapeRegExp(sheetText), timeoutMs: 25_000 })})`);
    checks += 1;
    if (!sheet.shown) findings.push({ kind: 'notification-not-shown', detail: `the reminder over the editor ("${sheetText}") did not show` });
    else {
      await delay(300);
      stage.steps.editor.where = await probe('editor');
      const overlay = await cdp.eval(`(${probeOpenOverlay.toString()})()`);
      for (const finding of overlay.findings.filter(item => item.kind === 'overlay-action-covered')) findings.push({ ...finding, detail: `editor: ${finding.detail}` });
    }
    await cdp.eval("window.__auditKeyboard?.(0); document.activeElement?.blur?.();");
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const open = await cdp.eval(`[...document.querySelectorAll('dialog[open], [role="dialog"], [role="alertdialog"]')].filter(el => el.getBoundingClientRect().height > 0).length`);
      if (!open) break;
      const discarded = await cdp.eval(`(() => { const b = [...document.querySelectorAll('dialog[open] button, [role="alertdialog"] button')].find(el => /^discard\\b/i.test((el.textContent || '').trim()) && el.getBoundingClientRect().height > 0); if (b) b.click(); return Boolean(b); })()`);
      if (discarded) { await delay(300); continue; }
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
      await delay(300);
    }
  } finally {
    await cdp.eval("sessionStorage.removeItem('planaday-audit-clock-offset')").catch(() => undefined);
  }
  // 7. Nothing the stage planted may remain, and no notification may stay on screen.
  stage.ledger = (await cdp.eval(`(${takeNotifications.toString()})()`)).map(entry => `${entry.text} [${entry.priority}]`);
  stage.cleanup = await cleanUpAuditSamples({ cdp, appOrigin, fixture, config, view, settleMs, markers: [NOTIFICATION_MARKER] });
  checks += 1;
  if (!stage.cleanup.needed) findings.push({ kind: 'audit-cleanup-incomplete', detail: 'the notification stage\'s records were not found for removal' });
  if (stage.cleanup.remaining.length) findings.push({ kind: 'audit-cleanup-incomplete', detail: `left after the notification stage: ${stage.cleanup.remaining.join(', ')}` });
  const settled = await cdp.eval(`(${settleNotifications.toString()})({ timeoutMs: 12000 })`);
  stage.settled = settled;
  checks += 1;
  if (settled.remaining.length) findings.push({ kind: 'notification-cleanup-incomplete', detail: `still on screen after the notification stage: ${settled.remaining.join(', ')}` });
  const result = { view: '@notifications', stage: null, checks, notification: stage, findings };
  await noteNotifications(cdp, result);
  return result;
}

/** Runs one configuration in its own browser context, so its storage (data, settings, music queue) is isolated. */
async function runConfig({ browser, appOrigin, fixture, config, views, settleMs, timezone, clockOffsetMs = null, log }) {
  const control = new Cdp(browser.wsUrl);
  await control.connect();
  const { browserContextId } = await control.send('Target.createBrowserContext', { disposeOnDetach: true });
  const { targetId } = await control.send('Target.createTarget', { url: 'about:blank', browserContextId });
  const cdp = new Cdp(`${browser.origin.replace('http', 'ws')}/devtools/page/${targetId}`);
  const results = [];
  try {
    await cdp.connect();
    await cdp.send('Page.enable');
    if (timezone) await cdp.send('Emulation.setTimezoneOverride', { timezoneId: timezone });
    // --clock: every page of this configuration, the seeding page included, runs on the controlled clock.
    const clockInstalled = clockOffsetMs !== null;
    if (clockInstalled) await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: auditClockScript(clockOffsetMs) });
    const errors = watchErrors(cdp);
    await cdp.send('Runtime.enable');
    const workflows = WORKFLOW_CONFIGS.includes(config.label);
    const notificationStage = NOTIFICATION_CONFIGS.includes(config.label);
    if (workflows || notificationStage) await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: KEYBOARD_EMULATION });
    // Every notification shown, in every page of this configuration (D-A4-001).
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: NOTIFICATION_RECORDER });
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
    await cdp.eval(seed({ records: fixture.records, settings, mode: config.mode, player: config.player, timeBar: config.timeBar, moduleOverrides: config.moduleOverrides }));
    await cdp.send('Page.navigate', { url: `${appOrigin}/#view/${views[0] === 'today' ? 'home' : 'today'}` });
    await delay(500);
    if (!await cdp.eval(waitForApp)) throw new Error(`${config.label}: the application did not start with sample data.`);
    await delay(1200);
    if (config.textScale !== 100) {
      await cdp.eval(textScaleScript(config.textScale));
      await delay(300);
    }
    // Exceptions while the application started with sample data belong to no single view.
    const startup = errors.take();
    const started = { view: '@startup', stage: null, checks: 1, findings: startup.exceptions.map(detail => ({ kind: 'runtime-exception', detail })), ...(startup.consoleErrors.length ? { consoleErrors: startup.consoleErrors } : {}) };
    await noteNotifications(cdp, started);
    if (started.findings.length || started.notifications) results.push(started);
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
      const presentation = await cdp.eval(`document.querySelector('.dp-module-stage')?.getAttribute('data-module-presentation') ?? null`);
      if (config.moduleOverrides) result.presentation = presentation;
      const seen = errors.take();
      for (const detail of seen.exceptions) result.findings.push({ kind: 'runtime-exception', detail });
      await noteNotifications(cdp, result);
      results.push({ view, stage, ...result, ...(seen.consoleErrors.length ? { consoleErrors: seen.consoleErrors } : {}) });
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
      await noteNotifications(cdp, result);
      results.push({ view: surface.id, stage: null, ...result });
      if (result.findings.length) log(`  ${config.label} ${surface.id}: ${result.findings.map(f => `${f.kind} ${f.header ?? ''} ${f.detail}`).join(' | ')}`);
    }
    for (const page of SETTINGS_CENTER_PAGES) {
      await cdp.eval(`(() => { location.hash = '${page.hash}'; })()`);
      await delay(settleMs);
      let result;
      try {
        const waited = await waitUntilNotBusy(cdp);
        result = await cdp.eval(`(${probeView.toString()})({ settleMs: 60 })`);
        result.busyWaitMs = waited;
      } catch (error) {
        result = { findings: [{ kind: 'probe-error', detail: String(error.message || error) }], checks: 0 };
      }
      const id = `@settings-page:${page.id}`;
      const seen = errors.take();
      for (const detail of seen.exceptions) result.findings.push({ kind: 'runtime-exception', detail });
      await noteNotifications(cdp, result);
      results.push({ view: id, stage: null, ...result, ...(seen.consoleErrors.length ? { consoleErrors: seen.consoleErrors } : {}) });
      if (result.findings.length) log(`  ${config.label} ${id}: ${result.findings.map(f => `${f.kind} ${f.header ?? ''} ${f.detail}`).join(' | ')}`);
      if (!page.sections) continue;
      const sectionsId = `${id}:sections`;
      let opened;
      try {
        const { missing, ticked } = await openSections(cdp, page.sections, config.mode);
        await delay(settleMs);
        await waitUntilNotBusy(cdp);
        if (config.textScale !== 100) await cdp.eval(textScaleScript(config.textScale));
        opened = await cdp.eval(`(${probeView.toString()})({ settleMs: 60 })`);
        for (const label of missing) opened.findings.push({ kind: 'missing-control', detail: `${label} was not found` });
        opened.allReleases = ticked;
        opened.releaseRows = await cdp.eval(`document.querySelectorAll('.dp-module-stage [aria-label="Release history"] [data-version]').length`);
        const refusal = await scriptedConfirmationRefused(cdp, page.sections.refuse);
        opened.checks = (opened.checks ?? 0) + 1;
        if (refusal !== 'refused') opened.findings.push({ kind: 'personal-verification-negative-control', detail: refusal });
      } catch (error) {
        opened = { findings: [{ kind: 'probe-error', detail: String(error.message || error) }], checks: 0 };
      }
      const seenOpen = errors.take();
      for (const detail of seenOpen.exceptions) opened.findings.push({ kind: 'runtime-exception', detail });
      await noteNotifications(cdp, opened);
      results.push({ view: sectionsId, stage: null, ...opened, ...(seenOpen.consoleErrors.length ? { consoleErrors: seenOpen.consoleErrors } : {}) });
      if (opened.findings.length) log(`  ${config.label} ${sectionsId}: ${opened.findings.map(f => `${f.kind} ${f.header ?? ''} ${f.detail}`).join(' | ')}`);
    }
    if (SETTINGS_PAGE_CONFIGS.includes(config.label)) {
      for (const module of fixture.settingsModules ?? []) {
        if (!/^[a-z_]+$/.test(module)) continue;
        await cdp.eval(`(() => { location.hash = '#settings/module/${module}'; })()`);
        await delay(settleMs);
        let result;
        try {
          result = await cdp.eval(`(${probeView.toString()})({ settleMs: 60 })`);
        } catch (error) {
          result = { findings: [{ kind: 'probe-error', detail: String(error.message || error) }], checks: 0 };
        }
        const id = `@settings:${module}`;
        const seen = errors.take();
        for (const detail of seen.exceptions) result.findings.push({ kind: 'runtime-exception', detail });
        await noteNotifications(cdp, result);
        results.push({ view: id, stage: null, ...result, ...(seen.consoleErrors.length ? { consoleErrors: seen.consoleErrors } : {}) });
        if (result.findings.length) log(`  ${config.label} ${id}: ${result.findings.map(f => `${f.kind} ${f.header ?? ''} ${f.detail}`).join(' | ')}`);
      }
    }
    if (workflows) {
      for (const view of views) {
        let result;
        try {
          result = await runWorkflow({ cdp, config, view, fixture, settleMs });
        } catch (error) {
          result = { view: `@workflow:${view}`, stage: null, checks: 0, findings: [{ kind: 'probe-error', detail: String(error.message || error) }] };
        }
        // Whatever happened above, remove what the workflow left behind before the next one starts (Prompt 2.4.1A2).
        try {
          result.cleanup = await cleanUpAuditSamples({ cdp, appOrigin, fixture, config, view, settleMs });
        } catch (error) {
          result.cleanup = { error: String(error.message || error), remaining: ['unknown'] };
        }
        result.checks += 1;
        if (result.cleanup.error) result.findings.push({ kind: 'audit-cleanup-incomplete', detail: `the cleanup failed: ${result.cleanup.error}` });
        else if (result.cleanup.remaining.length) result.findings.push({ kind: 'audit-cleanup-incomplete', detail: `left after the workflow: ${result.cleanup.remaining.join(', ')}` });
        // The workflow's own notifications (saved, undone) are dismissed, and the stack must then stay empty (D-A4-001).
        try {
          await noteNotifications(cdp, result, { workflow: true });
          const settled = await cdp.eval(`(${settleNotifications.toString()})({ timeoutMs: 12000 })`);
          result.notificationCleanup = settled;
          result.checks += 1;
          if (settled.stuck.length) result.findings.push({ kind: 'notification-not-dismissible', detail: `stayed after its dismiss button was pressed: ${settled.stuck.join(', ')}` });
          if (settled.remaining.length) result.findings.push({ kind: 'notification-cleanup-incomplete', detail: `still on screen after the workflow: ${settled.remaining.join(', ')}` });
          await noteNotifications(cdp, result, { workflow: true });
        } catch (error) {
          result.findings.push({ kind: 'probe-error', detail: `notification cleanup: ${String(error.message || error)}` });
        }
        const seen = errors.take();
        for (const detail of seen.exceptions) result.findings.push({ kind: 'runtime-exception', detail });
        if (seen.consoleErrors.length) result.consoleErrors = seen.consoleErrors;
        results.push(result);
        if (result.findings.length) log(`  ${config.label} ${result.view}: ${result.findings.map(f => `${f.kind} ${f.detail}`).join(' | ')}`);
      }
      // Configuration completion: nothing the audit created may remain when the context is disposed. (Disposal deletes
      // the context's storage too; this check shows that the per-workflow cleanup left nothing for it to catch.)
      const end = { view: '@cleanup', stage: null, checks: 1, findings: [] };
      try {
        const state = await cdp.eval(`(${auditSampleState.toString()})(${JSON.stringify({ markers: AUDIT_MARKERS })})`);
        end.left = [...state.records.map(r => `${r.type}:${r.title}`), ...(state.drafts ? [`${state.drafts} draft(s)`] : []), ...state.settings.map(id => `settings:${id}`), ...state.storage.map(key => `localStorage:${key}`)];
      } catch (error) {
        end.left = [`unreadable: ${String(error.message || error)}`];
      }
      if (end.left.length) end.findings.push({ kind: 'audit-cleanup-incomplete', detail: `left at the end of the configuration: ${end.left.join(', ')}` });
      results.push(end);
      if (end.findings.length) log(`  ${config.label} @cleanup: ${end.findings.map(f => f.detail).join(' | ')}`);
      if (ALARM_RING_CONFIGS.includes(config.label)) {
        let ring;
        try {
          ring = await runAlarmRing({ cdp, appOrigin, fixture, config, settleMs, clockOffsetMs: clockOffsetMs ?? 0, clockInstalled });
        } catch (error) {
          ring = { view: '@alarm-ring', stage: null, checks: 0, findings: [{ kind: 'probe-error', detail: String(error.message || error) }] };
        }
        const seenRing = errors.take();
        for (const detail of seenRing.exceptions) ring.findings.push({ kind: 'runtime-exception', detail });
        await noteNotifications(cdp, ring, { workflow: true, allow: [RINGING_ALARM.title] }).catch(() => undefined);
        if (seenRing.consoleErrors.length) ring.consoleErrors = seenRing.consoleErrors;
        results.push(ring);
        if (ring.findings.length) log(`  ${config.label} @alarm-ring: ${ring.findings.map(f => `${f.kind} ${f.detail}`).join(' | ')}`);
      }
    }
    if (notificationStage) {
      let stageResult;
      try {
        stageResult = await runNotificationStage({ cdp, appOrigin, fixture, config, settleMs, clockOffsetMs: clockOffsetMs ?? 0, clockInstalled });
      } catch (error) {
        stageResult = { view: '@notifications', stage: null, checks: 0, findings: [{ kind: 'probe-error', detail: String(error.message || error) }] };
      }
      const seenStage = errors.take();
      for (const detail of seenStage.exceptions) stageResult.findings.push({ kind: 'runtime-exception', detail });
      if (seenStage.consoleErrors.length) stageResult.consoleErrors = seenStage.consoleErrors;
      results.push(stageResult);
      if (stageResult.findings.length) log(`  ${config.label} @notifications: ${stageResult.findings.map(f => `${f.kind} ${f.detail}`).join(' | ')}`);
    }
    // The fixture's sample reminders stay quiet only inside its window: a run that outlasts it is reported (D-A4-001).
    if (fixture.clock) {
      const pageNow = await cdp.eval('Date.now()').catch(() => null);
      const quiet = { view: '@clock', stage: null, checks: 1, findings: [], pageClock: pageNow ? new Date(pageNow).toISOString() : null, quietUntil: fixture.clock.quietUntil };
      if (pageNow && pageNow > fixture.clock.quietUntilMs) quiet.findings.push({ kind: 'audit-outside-quiet-window', detail: `the configuration ended at ${new Date(pageNow).toISOString()}, after the fixture's quiet window (until ${fixture.clock.quietUntil}): sample reminders could have come due` });
      results.push(quiet);
    }
  } finally {
    await control.send('Target.disposeBrowserContext', { browserContextId }).catch(() => undefined);
    control.ws?.close();
    cdp.ws?.close();
  }
  const findings = results.reduce((sum, item) => sum + item.findings.length, 0);
  log(`${config.label}: ${results.length} views, ${results.reduce((sum, item) => sum + (item.checks ?? 0), 0)} checks, ${findings} findings (scroll model ${results[0]?.scrollModel ?? '?'}, Time Suite bar shown in ${results.filter(item => item.timeBar === 'shown').length}, mini player shown in ${results.filter(item => item.miniPlayer === 'shown').length})`);
  return { ...config, results };
}

export async function runAudit({ dist, url, fixture, configs, views, settleMs = 700, concurrency = 3, timezone, clockOffsetMs = null, log = console.log }) {
  if (fixture.clock || clockOffsetMs !== null) checkFixtureClock(fixture, Date.now() + (clockOffsetMs ?? 0));
  const server = url ? null : await serve(path.resolve(dist));
  const appOrigin = url ?? `http://127.0.0.1:${server.address().port}`;
  const browser = await launch(await findBrowser());
  browser.wsUrl = (await (await fetch(`${browser.origin}/json/version`)).json()).webSocketDebuggerUrl;
  const report = { generatedAt: new Date().toISOString(), timeZone: timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
    candidate: process.env.GITHUB_SHA ?? null, runId: Number(process.env.GITHUB_RUN_ID) || null,
    runAttempt: Number(process.env.GITHUB_RUN_ATTEMPT) || null,
    ...(clockOffsetMs !== null ? { clock: { offsetMs: clockOffsetMs, startedAt: new Date(Date.now() + clockOffsetMs).toISOString() } } : {}),
    ...(fixture.clock ? { fixtureClock: { quietFrom: fixture.clock.quietFrom, quietUntil: fixture.clock.quietUntil, moves: fixture.clock.moves, lastDueBefore: fixture.clock.lastDueBefore, firstDueAfter: fixture.clock.firstDueAfter } } : {}),
    configs: [], totals: { views: 0, checks: 0, findings: 0 } };
  try {
    const queue = configs.map((config, index) => ({ config, index }));
    const done = new Array(configs.length);
    const worker = async () => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        done[next.index] = await runConfig({ browser, appOrigin, fixture, config: next.config, views, settleMs, timezone, clockOffsetMs, log });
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
  const timezone = args.timezone || undefined;
  // An unknown zone throws here (RangeError), before anything starts.
  if (timezone) new Intl.DateTimeFormat('en', { timeZone: timezone });
  // --clock: the instant the pages' clock starts at. A time without a zone is read in the --timezone zone. Without it,
  // the known test time on the day of the run (D-A4-001); "now" is the real time, still with a quiet fixture.
  const runDay = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const clockArg = !args.clock || args.clock === 'true' ? `${runDay}T${AUDIT_TEST_TIME}` : args.clock;
  const clockOffsetMs = clockArg === 'now' ? 0 : clockInstant(clockArg, timezone) - Date.now();
  console.log(`Controlled clock: the pages start at ${new Date(Date.now() + clockOffsetMs).toISOString()} (${args.clock ? `--clock ${args.clock}` : `the test time ${AUDIT_TEST_TIME}`}, offset ${Math.round(clockOffsetMs / 1000)} s).`);
  // Without --fixture, generate the dense synthetic fixture for today's date in a temporary folder.
  let fixturePath = args.fixture ? path.resolve(args.fixture) : null;
  let fixtureDir = null;
  if (!fixturePath) {
    fixtureDir = await mkdtemp(path.join(os.tmpdir(), 'planaday-interaction-fixture-'));
    fixturePath = path.join(fixtureDir, 'fixture.json');
    // Today and the fixture's alarm times in the pages' time zone (the generator reads TZ), on the pages' clock.
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() + (clockOffsetMs ?? 0)));
    const tsx = fileURLToPath(new URL('../node_modules/tsx/dist/cli.mjs', import.meta.url));
    const env = { ...process.env, ...(timezone ? { TZ: timezone } : {}), PLANADAY_AUDIT_CLOCK_OFFSET_MS: String(clockOffsetMs) };
    const made = spawnSync(process.execPath, [tsx, fileURLToPath(new URL('./interaction-audit-fixture.ts', import.meta.url)), fixturePath, today], { stdio: 'inherit', env });
    if (made.status !== 0) throw new Error('The interaction-audit fixture could not be generated.');
  }
  const fixture = JSON.parse(await readFile(fixturePath, 'utf8'));
  if (fixtureDir) await rm(fixtureDir, { recursive: true, force: true }).catch(() => undefined);
  const views = (args.views ? args.views.split(',') : fixture.views ?? []).map(view => view.trim()).filter(view => /^[a-z_]+$/.test(view) && view !== 'custom_tab');
  let labels = args.configs ? args.configs.split(',') : DEFAULT_CONFIGS;
  if (args.shard) {
    const [k, n] = args.shard.split('/').map(Number);
    labels = shardConfigs(labels, k, n);
    console.log(`Shard ${k}/${n}: ${labels.join(', ')}`);
  }
  const configs = labels.map(parseConfig);
  const report = await runAudit({ dist: args.dist, url: args.url, fixture, configs, views, settleMs: Number(args.settle || 700), concurrency: Number(args.concurrency || 3), timezone, clockOffsetMs });
  if (args.out) await writeFile(path.resolve(args.out), `${JSON.stringify(report, null, 1)}\n`);
  console.log(`Interaction audit: ${report.totals.views} view runs, ${report.totals.checks} checks, ${report.totals.findings} findings.`);
  process.exit(report.totals.findings ? 1 : 0);
}
