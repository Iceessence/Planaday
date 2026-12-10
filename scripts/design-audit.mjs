// Prompt 2.4.1A5 (Checkpoints AF and AH): the design audit.
//
// Renders every routed view of the production build in every configuration of release/visual/policy.json (presentation,
// viewport, text size, light or dark, sample data or none) on a fixed clock with the deterministic fixture, and for each:
//   1. measures it with the design probe (scripts/lib/designProbe.mjs) for the runtime rules of
//      src/core/registry/designRules.ts;
//   2. compares it with the committed references (release/visual/references): structure, perceptual fingerprint and
//      the module design contract's primary action;
//   3. enforces each rule: `gate` findings fail; `ratchet` findings fail beyond the known discrepancies
//      (release/visual/discrepancies.json); `review` findings are reported;
//   4. writes what it saw (--capture <dir>) as candidate references and a discrepancy ledger, reusing the committed
//      reference of every view that still matches it, so only real changes appear in a diff.
// Then a negative-control stage injects one fault per rule into a real screen and requires the same code paths to
// report it. A rule whose fault goes unreported fails the audit.
//
// It is separate from the protected interaction audit (scripts/interaction-audit.mjs), which it does not change.
//
//   npm run audit:design -- [--shard k/n] [--configs a,b] [--views a,b] [--concurrency 3] [--out report.json]
//                           [--capture dir] [--shots dir] [--no-negative] [--environment strict|report]

import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Cdp, findBrowser, launch, seed, serve, textScaleScript, waitForApp, watchErrors } from './lib/auditHarness.mjs';
import { compareFingerprint, compareStructure, decodePng, designProbe, fingerprint } from './lib/designProbe.mjs';
import { notificationsOnScreen } from './lib/notificationProbe.mjs';
import { auditClockScript } from './lib/workflowProbe.mjs';
import { checkFixtureClock, clockInstant, parseConfig, shardConfigs, waitUntilNotBusy } from './interaction-audit.mjs';
import { configFile, digest, loadVisualState } from './design/visual-gate.mjs';
import { DESIGN_RULES } from '../src/core/registry/designRules.ts';
import { MODULE_DESIGN_CONTRACTS } from '../src/core/registry/moduleDesignContracts.ts';
import { ACTION_REGISTRY } from '../src/core/registry/actionRegistry.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RULES = new Map(DESIGN_RULES.map(rule => [rule.id, rule]));
const CONTRACTS = new Map(MODULE_DESIGN_CONTRACTS.map(contract => [contract.view, contract]));
export const NEGATIVE_MARKER = 'audit-negative';

/**
 * `<interaction config>[:dark][:empty][:long]`: the interaction audit's syntax plus the colour scheme, empty data, and
 * long record text (pseudo-localized: accented and about twice as long, with a long unbroken word).
 */
export function parseDesignConfig(text) {
  const parts = text.trim().split(':');
  const flags = new Set();
  while (['dark', 'empty', 'long'].includes(parts.at(-1))) flags.add(parts.pop());
  return { ...parseConfig(parts.join(':')), label: text.trim(), dark: flags.has('dark'), empty: flags.has('empty'), long: flags.has('long') };
}

const ACCENTED = { a: 'á', e: 'é', i: 'í', o: 'ö', u: 'ü', c: 'ç', n: 'ñ', s: 'š', y: 'ý', z: 'ž', A: 'Å', E: 'É', I: 'Î', O: 'Ø', U: 'Û' };
/**
 * Long text for the person's own records. It tests how screens hold long and translated-looking content, not the
 * translation of Planaday's own labels, which this fixture does not cover (and Planaday does not claim).
 */
export function longText(text) {
  const accented = [...text].map(ch => ACCENTED[ch] ?? ch).join('');
  return `${accented} · Gemeinschaftsveranstaltungsräumlichkeiten ${accented}`;
}
export function longRecords(records) {
  return records.map(record => ({ ...record, ...Object.fromEntries(['title', 'name', 'label'].filter(key => typeof record[key] === 'string' && record[key]).map(key => [key, longText(record[key])])) }));
}

function primaryLabels(view) {
  const contract = CONTRACTS.get(view);
  if (!contract) return [];
  const labels = [contract.primaryAction.label];
  const action = contract.primaryAction.action ? ACTION_REGISTRY.find(entry => entry.id === contract.primaryAction.action) : null;
  if (action) labels.push(action.label);
  return [...new Set(labels.filter(Boolean))];
}

function probeOptions(view, config, extra = {}) {
  const contract = CONTRACTS.get(view);
  return { coarse: config.width < 700 || config.height < 500, isSettings: view === 'settings', empty: config.empty,
    primaryLabels: primaryLabels(view), specialized: contract?.specialized ? [contract.specialized.kind] : [], ...extra };
}

/**
 * Confirms the probe's no-handler candidates with DOMDebugger.getEventListeners: a listener added with
 * addEventListener on the control or an ancestor below the application root counts as a handler.
 */
async function confirmNoHandler(cdp, candidates) {
  const findings = [];
  for (const candidate of candidates) {
    const evaluated = await cdp.send('Runtime.evaluate', { expression: `window.__dpDesignCandidates[${candidate.index}]` });
    let objectId = evaluated.result?.objectId;
    let handled = false;
    for (let depth = 0; objectId && depth < 8 && !handled; depth += 1) {
      const { listeners } = await cdp.send('DOMDebugger.getEventListeners', { objectId, depth: 0 });
      handled = listeners.some(listener => /^(click|auxclick|pointer|mouse|touch|key)/.test(listener.type));
      const parent = await cdp.send('Runtime.callFunctionOn', { objectId, functionDeclaration: 'function () { const p = this.parentElement; return p && p.id !== "root" && p !== document.body ? p : null; }' });
      objectId = parent.result?.objectId;
    }
    if (!handled) findings.push({ rule: 'control.no-handler', detail: `${candidate.element} has no click, pointer or key handler`, key: candidate.key, selector: candidate.selector, element: candidate.element });
  }
  return findings;
}

/** Compares one view with its reference. The same function judges the real comparison and the negative controls. */
export function compareView(reference, candidate, policy) {
  const results = [];
  const structure = compareStructure(reference.structure, candidate.structure, policy.structure);
  if (!structure.within) {
    results.push({ rule: 'structure.change', detail: [
      structure.missing.length ? `missing ${structure.missing.slice(0, 8).join('; ')}` : '', structure.added.length ? `added ${structure.added.slice(0, 8).join('; ')}` : '',
      structure.headingsChanged ? 'headings changed' : '', structure.landmarksChanged ? 'landmarks changed' : '',
    ].filter(Boolean).join(' | ') });
  }
  const visual = compareFingerprint(reference.fingerprint, candidate.fingerprint, policy.fingerprint);
  if (!visual.within) results.push({ rule: 'visual.change', detail: visual.comparable ? `mean difference ${visual.meanDifference.toFixed(2)}, ${(visual.changedShare * 100).toFixed(1)} % of blocks changed` : 'the screenshots differ in size' });
  if (reference.metrics?.primaryVisible && !candidate.metrics?.primaryVisible) results.push({ rule: 'primary-action.lost', detail: `"${reference.metrics.primaryName}" is no longer a visible control` });
  const before = reference.metrics?.aboveFold ?? 0;
  const after = candidate.metrics?.aboveFold ?? 0;
  if (after > Math.ceil(before * (1 + policy.density.maxAboveFoldIncrease))) results.push({ rule: 'density.increase', detail: `${before} → ${after} controls above the fold` });
  return { results, visual, structure };
}

/** Counts ratchet findings per (rule, view, selector) for one configuration. */
function ratchetCounts(findings, view) {
  const counts = new Map();
  for (const finding of findings) {
    if (RULES.get(finding.rule)?.enforcement !== 'ratchet') continue;
    const key = `${finding.rule}|${view}|${finding.selector ?? ''}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

async function screenshot(cdp, format = 'png') {
  const { data } = await cdp.send('Page.captureScreenshot', { format, ...(format === 'jpeg' ? { quality: 60 } : {}), captureBeyondViewport: false });
  return Buffer.from(data, 'base64');
}

const FREEZE = `(() => { if (!document.getElementById('dp-design-probe-still')) { const s = document.createElement('style'); s.id = 'dp-design-probe-still';
  s.textContent = '*,*::before,*::after{transition:none!important;animation:none!important;caret-color:transparent!important}'; document.head.appendChild(s); }
  if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur(); })()`;

/**
 * Puts the page in keyboard modality (so script focus is keyboard focus, as the focus.visible rule needs) without
 * changing what is measured: Tab moves focus on from wherever it last was and can scroll, so every scroll position is
 * restored and the focused element is blurred (the skip link, for one, must not stay shown).
 */
async function pressTab(cdp) {
  await cdp.eval(`(() => { window.__dpDesignScroll = [document.scrollingElement, ...document.querySelectorAll('*')].filter(n => n && (n.scrollTop || n.scrollLeft || n.scrollHeight > n.clientHeight)).map(n => [n, n.scrollTop, n.scrollLeft]); })()`);
  for (const type of ['keyDown', 'keyUp']) await cdp.send('Input.dispatchKeyEvent', { type, key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
  await cdp.eval(`(() => { if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
    for (const [n, top, left] of window.__dpDesignScroll || []) { n.scrollTop = top; n.scrollLeft = left; } delete window.__dpDesignScroll; })()`);
}

/** Opens a view, freezes motion and measures it: screenshot fingerprint, probe findings and structure. */
export async function measure(cdp, view, config, { options = {}, shotsDir = null, label = null } = {}) {
  await cdp.eval(FREEZE);
  await delay(80);
  const notifications = await cdp.eval(`(${notificationsOnScreen.toString()})()`);
  const png = await screenshot(cdp);
  const print = fingerprint(decodePng(png), options.columns ?? 32);
  if (shotsDir && label) await writeFile(path.join(shotsDir, `${configFile(config.label).replace(/\.json$/, '')}--${label}.jpg`), await screenshot(cdp, 'jpeg'));
  await pressTab(cdp);
  const probe = await cdp.eval(`(${designProbe.toString()})(${JSON.stringify(probeOptions(view, config, options.probe))})`);
  const confirmed = await confirmNoHandler(cdp, probe.candidates ?? []);
  const findings = [...(probe.findings ?? []), ...confirmed];
  for (const note of notifications ?? []) findings.push({ rule: 'probe.notification', detail: `a notification was on screen: ${note.text}`, key: `probe.notification:${note.text.slice(0, 40)}`, selector: '.dp-toast' });
  return { findings, checks: (probe.checks ?? 0) + (probe.candidates?.length ?? 0), structure: probe.structure, metrics: probe.metrics, fingerprint: print };
}

export async function openPage({ browser, appOrigin, fixture, config, policy, clockOffsetMs }) {
  const control = new Cdp(browser.wsUrl);
  await control.connect();
  const { browserContextId } = await control.send('Target.createBrowserContext', { disposeOnDetach: true });
  const { targetId } = await control.send('Target.createTarget', { url: 'about:blank', browserContextId });
  const cdp = new Cdp(`${browser.origin.replace('http', 'ws')}/devtools/page/${targetId}`);
  await cdp.connect();
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Emulation.setTimezoneOverride', { timezoneId: policy.clock.timeZone });
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: auditClockScript(clockOffsetMs) });
  await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: config.dark ? 'dark' : 'light' }, { name: 'prefers-reduced-motion', value: 'reduce' }] });
  const mobile = config.width < 700 || config.height < 500;
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: config.width, height: config.height, deviceScaleFactor: 1, mobile });
  if (mobile) await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  const errors = watchErrors(cdp);
  await cdp.send('Page.navigate', { url: `${appOrigin}/#view/music` });
  if (!await cdp.eval(waitForApp)) throw new Error(`${config.label}: the application did not start.`);
  await delay(1500);
  const settings = { ...fixture.settings, startupView: undefined, colorScheme: config.dark ? 'dark' : 'light', musicConfig: { ...(fixture.settings.musicConfig ?? {}), miniPlayerPosition: config.player } };
  await cdp.send('Page.navigate', { url: `${appOrigin}/icons/icon.svg` });
  await delay(400);
  if (await cdp.eval("Boolean(document.getElementById('root'))")) throw new Error(`${config.label}: the seeding page runs the application.`);
  await cdp.eval(seed({ records: config.empty ? [] : config.long ? longRecords(fixture.records) : fixture.records, settings, mode: config.mode, player: config.player, timeBar: config.timeBar }));
  await cdp.send('Page.navigate', { url: `${appOrigin}/#view/home` });
  await delay(500);
  if (!await cdp.eval(waitForApp)) throw new Error(`${config.label}: the application did not start with sample data.`);
  await delay(1200);
  if (config.textScale !== 100) { await cdp.eval(textScaleScript(config.textScale)); await delay(300); }
  return { cdp, control, errors, close: async () => { cdp.ws?.close(); await control.send('Target.closeTarget', { targetId }).catch(() => undefined); control.ws?.close(); } };
}

export async function openView(cdp, view, settleMs) {
  await cdp.eval(`(() => { location.hash = '#view/${view}'; })()`);
  await delay(settleMs);
  await waitUntilNotBusy(cdp).catch(() => undefined);
}

async function runConfig({ browser, appOrigin, fixture, config, views, settleMs, policy, clockOffsetMs, shotsDir, log }) {
  const page = await openPage({ browser, appOrigin, fixture, config, policy, clockOffsetMs });
  const results = {};
  try {
    const startup = page.errors.take();
    if (startup.exceptions.length) results['@startup'] = { findings: startup.exceptions.map(detail => ({ rule: 'probe.exception', detail, key: `probe.exception:${detail.slice(0, 40)}`, selector: '' })), checks: 1 };
    for (const view of views) {
      let result;
      try {
        await openView(page.cdp, view, settleMs);
        const stage = await page.cdp.eval(`document.querySelector('.dp-module-stage')?.getAttribute('data-view') ?? null`);
        if (config.textScale !== 100) await page.cdp.eval(textScaleScript(config.textScale));
        result = await measure(page.cdp, view, config, { shotsDir, label: view, options: { columns: policy.fingerprint.columns } });
        result.stage = stage;
      } catch (error) {
        result = { findings: [{ rule: 'probe.error', detail: String(error.message || error).slice(0, 300), key: 'probe.error', selector: '' }], checks: 0 };
      }
      for (const detail of page.errors.take().exceptions) result.findings.push({ rule: 'probe.exception', detail, key: `probe.exception:${detail.slice(0, 40)}`, selector: '' });
      results[view] = result;
    }
  } finally {
    await page.close();
  }
  const count = Object.values(results).reduce((sum, item) => sum + item.findings.length, 0);
  log(`${config.label}: ${views.length} views, ${Object.values(results).reduce((sum, item) => sum + (item.checks ?? 0), 0)} checks, ${count} findings`);
  return { label: config.label, results };
}

// ── Negative controls: one injected fault per rule, through the same code paths ────────────────────────────────────

const M = NEGATIVE_MARKER;
const inject = body => `(() => { const stage = document.querySelector('.dp-module-stage') || document.querySelector('main#dp-main-content');
  const box = document.createElement('div'); box.id = '${M}-box'; box.style.cssText = 'position:relative;padding:8px;background:#fff;color:#111';
  stage.prepend(box); const on = el => { el.addEventListener('click', () => {}); return el; }; ${body}; return true; })()`;

export const NEGATIVE_CONTROLS = [
  { rule: 'control.unlabeled', script: inject(`box.innerHTML = '<button class="${M}-icon" style="width:48px;height:48px"><svg width="20" height="20" aria-hidden="true"><circle cx="10" cy="10" r="8"/></svg></button>'; on(box.firstChild)`) },
  { rule: 'control.no-handler', script: inject(`box.innerHTML = '<button style="min-width:120px;min-height:48px">${M} does nothing</button>'`) },
  { rule: 'control.not-focusable', script: inject(`box.innerHTML = '<div role="button" style="display:inline-block;min-width:120px;min-height:48px">${M} not focusable</div>'; on(box.firstChild)`) },
  { rule: 'control.touch-target', script: inject(`box.innerHTML = '<button aria-label="${M} tiny" style="width:12px;height:12px;min-width:0;min-height:0;padding:0;border:0"></button>'; on(box.firstChild)`) },
  { rule: 'control.overlap', script: inject(`box.style.height = '60px'; box.innerHTML = '<button style="position:absolute;left:8px;top:8px;width:120px;height:44px">${M} first</button><button style="position:absolute;left:20px;top:10px;width:120px;height:44px">${M} second</button>'; on(box.children[0]); on(box.children[1])`) },
  { rule: 'control.obscured', script: inject(`box.innerHTML = '<button style="min-width:160px;min-height:48px">${M} covered</button><div style="position:absolute;left:0;top:0;width:220px;height:70px;background:#c00;z-index:50"></div>'; on(box.firstChild)`) },
  { rule: 'layout.offscreen', script: inject(`box.innerHTML = '<button style="position:fixed;left:-600px;top:120px;width:120px;height:48px">${M} off screen</button>'; on(box.firstChild)`) },
  { rule: 'text.clipped', script: inject(`box.innerHTML = '<div style="width:70px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${M} a long name that is cut short</div>'`) },
  { rule: 'text.contrast', script: inject(`box.innerHTML = '<p style="color:#c8c8c8;background:#fff;font-size:14px">${M} pale text on white</p>'`) },
  { rule: 'focus.visible', script: inject(`const st = document.createElement('style'); st.textContent = 'button.${M}-nofocus,button.${M}-nofocus:focus,button.${M}-nofocus:focus-visible{outline:none!important;box-shadow:none!important;border:1px solid #888!important;background:#eee!important}'; document.head.appendChild(st);
      box.innerHTML = '<button class="${M}-nofocus" style="min-width:160px;min-height:48px">${M} no focus ring</button>'; on(box.firstChild)`), probe: { focusSample: 2000 } },
  { rule: 'config.exposed', script: inject(`box.innerHTML = '<div data-setting-id="${M}.setting"><label>${M} setting <input type="checkbox"></label></div>'`) },
  { rule: 'scroll.nested', script: inject(`box.innerHTML = '<div style="height:90px;overflow-y:auto"><div style="height:600px">${M} trapped content</div></div>'`) },
  { rule: 'action.duplicate', script: inject(`box.innerHTML = '<button style="min-width:120px;min-height:48px">${M} same</button><button style="min-width:120px;min-height:48px">${M} same</button>'; on(box.children[0]); on(box.children[1])`) },
  { rule: 'heading.structure', script: inject(`const main = document.querySelector('main#dp-main-content'); const a = document.createElement('h2'); a.textContent = '${M} h2'; const b = document.createElement('h4'); b.textContent = '${M} h4'; main.prepend(b); main.prepend(a)`) },
  { rule: 'disabled.unclear', script: inject(`box.innerHTML = '<button class="${M}-dis" style="opacity:1;cursor:pointer;color:#111;background:#ddd;min-height:48px">${M} enabled</button><button class="${M}-dis" disabled style="opacity:1;cursor:pointer;color:#111;background:#ddd;min-height:48px">${M} disabled</button>'; on(box.children[0])`) },
  { rule: 'state.empty-unexplained', script: `(() => { const stage = document.querySelector('.dp-module-stage'); stage.replaceChildren(); return true; })()`, probe: { empty: true }, pageLevel: true },
  // Comparison rules: the fault is applied after a clean measurement, which serves as the reference.
  { rule: 'primary-action.lost', compare: true, script: `(() => { for (const el of window.__dpDesignPrimary || []) el.style.setProperty('display', 'none', 'important'); return (window.__dpDesignPrimary || []).length > 0; })()` },
  { rule: 'structure.change', compare: true, script: `(() => { const el = [...document.querySelectorAll('.dp-module-stage button')].find(b => b.offsetParent && (b.textContent || b.getAttribute('aria-label') || '').trim()); el.remove(); return true; })()` },
  { rule: 'visual.change', compare: true, script: `(() => { const st = document.createElement('style'); st.textContent = '.dp-module-stage{filter:invert(1) hue-rotate(90deg)!important}'; document.head.appendChild(st); return true; })()` },
  { rule: 'density.increase', compare: true, script: inject(`box.style.cssText = 'position:fixed;left:0;top:0;width:100vw;display:flex;flex-wrap:wrap;z-index:5;background:#fff'; for (let i = 0; i < __COUNT__; i += 1) { const b = document.createElement('button'); b.textContent = '${M} ' + i; b.style.cssText = 'width:48px;height:48px;font-size:9px;padding:0'; on(b); box.appendChild(b); }`) },
];

export async function runNegativeControls({ browser, appOrigin, fixture, policy, clockOffsetMs, settleMs, log }) {
  const outcomes = [];
  for (const label of policy.negativeConfigs) {
    const config = parseDesignConfig(label);
    const page = await openPage({ browser, appOrigin, fixture, config, policy, clockOffsetMs });
    try {
      for (const control of NEGATIVE_CONTROLS) {
        const view = 'tasks';
        await page.cdp.send('Page.reload', { ignoreCache: false });
        await delay(400);
        await page.cdp.eval(waitForApp);
        if (config.textScale !== 100) await page.cdp.eval(textScaleScript(config.textScale));
        await openView(page.cdp, view, settleMs);
        let fired = false;
        let detail = '';
        try {
          const clean = await measure(page.cdp, view, config, { options: { columns: policy.fingerprint.columns, probe: control.probe } });
          await page.cdp.eval(control.script.replace('__COUNT__', String(2 * (clean.metrics?.aboveFold ?? 20) + 10)));
          await delay(120);
          const faulty = await measure(page.cdp, view, config, { options: { columns: policy.fingerprint.columns, probe: control.probe } });
          if (control.compare) {
            const { results } = compareView(clean, faulty, policy);
            const hit = results.find(result => result.rule === control.rule);
            fired = Boolean(hit);
            detail = hit?.detail ?? `no ${control.rule} (clean primary visible: ${clean.metrics?.primaryVisible})`;
          } else {
            const hits = faulty.findings.filter(finding => finding.rule === control.rule && (control.pageLevel || String(finding.element ?? finding.detail).includes(M)));
            const before = clean.findings.filter(finding => finding.rule === control.rule && String(finding.element ?? finding.detail).includes(M));
            fired = hits.length > 0 && before.length === 0;
            detail = hits[0]?.detail ?? `the injected fault produced no ${control.rule} finding`;
          }
        } catch (error) {
          detail = `error: ${String(error.message || error).slice(0, 200)}`;
        }
        page.errors.take();
        outcomes.push({ config: label, rule: control.rule, fired, detail });
        if (!fired) log(`  NEGATIVE CONTROL FAILED ${label} ${control.rule}: ${detail}`);
      }
    } finally {
      await page.close();
    }
  }
  return outcomes;
}

// ── The run ─────────────────────────────────────────────────────────────────────────────────────────────────────────

export async function runDesignAudit({ dist, configs, views, policy, fixture, clockOffsetMs, settleMs = 700, concurrency = 3, negative = true, shotsDir = null, log = console.log }) {
  const server = await serve(path.resolve(dist));
  const appOrigin = `http://127.0.0.1:${server.address().port}`;
  const browser = await launch(await findBrowser());
  try {
    const queue = configs.map((config, index) => ({ config, index }));
    const done = new Array(configs.length);
    const worker = async () => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        done[next.index] = await runConfig({ browser, appOrigin, fixture, config: next.config, views, settleMs, policy, clockOffsetMs, shotsDir, log });
      }
    };
    await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, configs.length)) }, worker));
    const negativeOutcomes = negative ? await runNegativeControls({ browser, appOrigin, fixture, policy, clockOffsetMs, settleMs, log }) : null;
    return { browser: browser.product, configs: done, negative: negativeOutcomes };
  } finally {
    browser.proc.kill();
    server.close();
    await delay(300);
    await rm(browser.profile, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined);
  }
}

/** Judges a run against the committed references and ledger. Returns failures, review items and notes. */
export function judge({ run, state, policy, version, environment, environmentMode }) {
  const failures = [];
  const review = [];
  const notes = [];
  const ownChanges = state.changes[`${version}.json`] ? JSON.parse(state.changes[`${version}.json`]) : null;
  const bootstrap = !Object.keys(state.references).length && (ownChanges?.records ?? []).some(record => record.classification === 'initial-baseline');
  if (bootstrap) notes.push(`Bootstrap: ${version} establishes the first references (initial-baseline), so reference comparisons and the ratchet are reported, not enforced; gate rules and negative controls are enforced.`);
  else if (!Object.keys(state.references).length) failures.push('release/visual/references is empty: capture the references in CI and commit them with a change record');
  const referenceEnvironment = state.index?.environment ?? null;
  const sameEnvironment = referenceEnvironment && referenceEnvironment.platform === environment.platform && referenceEnvironment.browser === environment.browser;
  if (!bootstrap && referenceEnvironment && !sameEnvironment) {
    const text = `the references were captured with ${referenceEnvironment.browser} on ${referenceEnvironment.platform}; this run uses ${environment.browser} on ${environment.platform}`;
    if (environmentMode === 'strict') failures.push(`environment: ${text}. Capture new references with an environment change record.`);
    else notes.push(`Comparisons are not authoritative here: ${text}.`);
  }
  const compareEnforced = !bootstrap && sameEnvironment;
  const ledger = new Map((state.ledger?.entries ?? []).map(entry => [`${entry.rule}|${entry.view}|${entry.selector}`, entry]));
  const missingConfigs = new Set();
  for (const config of run.configs) {
    const references = state.references[configFile(config.label)];
    for (const [view, result] of Object.entries(config.results)) {
      for (const finding of result.findings) {
        const rule = RULES.get(finding.rule);
        const where = `${config.label} ${view}: ${finding.rule}`;
        if (!rule) failures.push(`${where} ${finding.detail}`);
        else if (rule.enforcement === 'gate') failures.push(`${where} ${finding.detail}${finding.element ? ` [${finding.element}]` : ''}`);
        else if (rule.enforcement === 'review') review.push(`${where} ${finding.detail}`);
      }
      if (!bootstrap) {
        for (const [key, count] of ratchetCounts(result.findings, view)) {
          const allowed = ledger.get(key)?.configs?.[config.label] ?? 0;
          if (count > allowed) {
            const sample = result.findings.find(finding => `${finding.rule}|${view}|${finding.selector ?? ''}` === key);
            (compareEnforced ? failures : review).push(`${config.label} ${view}: ${key.split('|')[0]} ${count} > ${allowed} known (${sample?.detail ?? ''}${sample?.element ? ` [${sample.element}]` : ''})`);
          }
        }
      }
      if (view.startsWith('@')) continue;
      if (!references) { if (!missingConfigs.has(config.label)) { missingConfigs.add(config.label); (compareEnforced ? failures : review).push(`${config.label}: no references for this configuration`); } continue; }
      const reference = references.views?.[view];
      if (!reference) { (compareEnforced ? failures : review).push(`${config.label} ${view}: no reference`); continue; }
      if (!result.structure) continue;
      for (const outcome of compareView(reference, result, policy).results) {
        const rule = RULES.get(outcome.rule);
        const line = `${config.label} ${view}: ${outcome.rule} ${outcome.detail}`;
        if (rule.enforcement === 'review' || !compareEnforced) review.push(line); else failures.push(line);
      }
    }
  }
  for (const outcome of run.negative ?? []) if (!outcome.fired) failures.push(`negative control ${outcome.rule} in ${outcome.config} did not fire: ${outcome.detail}`);
  if (run.negative) {
    const covered = new Set(run.negative.filter(outcome => outcome.fired).map(outcome => outcome.rule));
    for (const rule of DESIGN_RULES) if (rule.negativeControl === `audit:${rule.id}` && !covered.has(rule.id)) failures.push(`the rule ${rule.id} has no firing negative control in this run`);
  }
  return { failures, review, notes, bootstrap };
}

/** Candidate references and ledger from a run; a view that still matches its committed reference keeps it unchanged. */
export function captureFrom({ run, state, policy, environment, commit }) {
  const files = {};
  for (const config of run.configs) {
    const previous = state.references[configFile(config.label)];
    const views = {};
    for (const [view, result] of Object.entries(config.results)) {
      if (view.startsWith('@') || !result.structure) continue;
      const entry = { structure: result.structure, fingerprint: result.fingerprint, metrics: result.metrics };
      const old = previous?.views?.[view];
      views[view] = old && compareView(old, entry, policy).results.filter(item => item.rule !== 'density.increase').length === 0 ? old : entry;
    }
    files[configFile(config.label)] = { format: 1, config: config.label, views: Object.fromEntries(Object.keys(views).sort().map(view => [view, views[view]])) };
  }
  const entries = new Map();
  for (const config of run.configs) {
    for (const [view, result] of Object.entries(config.results)) {
      for (const [key, count] of ratchetCounts(result.findings, view)) {
        const [rule, , selector] = key.split('|');
        const entry = entries.get(key) ?? { rule, view, selector, configs: {}, batch: null, example: result.findings.find(f => f.rule === rule && (f.selector ?? '') === selector)?.detail ?? '' };
        entry.configs[config.label] = count;
        entries.set(key, entry);
      }
    }
  }
  return { files, index: { format: 1, environment, commit, capturedAt: new Date().toISOString(), configs: run.configs.map(config => config.label), fingerprint: { columns: policy.fingerprint.columns } }, ledger: [...entries.values()].sort((a, b) => `${a.rule}|${a.view}|${a.selector}`.localeCompare(`${b.rule}|${b.view}|${b.selector}`)), digest };
}

export async function makeDesignFixture(clock, clockOffsetMs) {
  const fixtureDir = await mkdtemp(path.join(os.tmpdir(), 'planaday-design-fixture-'));
  try {
    const fixturePath = path.join(fixtureDir, 'fixture.json');
    const fixtureIds = pathToFileURL(path.join(ROOT, 'scripts/design/fixture-ids.mjs')).href;
    const fixtureScript = path.join(ROOT, 'scripts/interaction-audit-fixture.ts');
    const made = spawnSync(process.execPath, ['--import', fixtureIds, '--import', 'tsx', fixtureScript, fixturePath, clock.instant.slice(0, 10)], {
      cwd: ROOT,
      stdio: 'inherit',
      env: { ...process.env, TZ: clock.timeZone, PLANADAY_AUDIT_CLOCK_OFFSET_MS: String(clockOffsetMs) },
    });
    if (made.status !== 0) throw new Error('The audit fixture could not be generated.', { cause: made.error });
    const fixture = JSON.parse(await readFile(fixturePath, 'utf8'));
    checkFixtureClock(fixture, Date.now() + clockOffsetMs);
    return fixture;
  } finally {
    await rm(fixtureDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

const isMain = Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const argv = process.argv.slice(2);
  const option = name => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : undefined; };
  const dist = option('dist') ?? 'dist';
  const policy = JSON.parse(readFileSync(path.join(ROOT, 'release/visual/policy.json'), 'utf8'));
  const version = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
  const timezone = policy.clock.timeZone;
  const clockOffsetMs = clockInstant(policy.clock.instant, timezone) - Date.now();
  console.log(`Design audit ${version}: pages start at ${policy.clock.instant} ${timezone}.`);
  const fixture = await makeDesignFixture(policy.clock, clockOffsetMs);
  // Views the visual policy leaves out, each with its reason (release/visual/policy.json excludedViews).
  const excludedViews = new Set((policy.excludedViews ?? []).map(entry => entry.view));
  const views = (option('views') ? option('views').split(',') : fixture.views).map(view => view.trim()).filter(view => /^[a-z_]+$/.test(view) && !excludedViews.has(view));
  let labels = option('configs') ? option('configs').split(',') : policy.configs;
  if (option('shard')) {
    const [k, n] = option('shard').split('/').map(Number);
    labels = shardConfigs(labels, k, n);
    console.log(`Shard ${k}/${n}: ${labels.join(', ')}`);
  }
  const shotsDir = option('shots') ? path.resolve(option('shots')) : null;
  if (shotsDir) await mkdir(shotsDir, { recursive: true });
  const negative = !argv.includes('--no-negative') && (!option('shard') || option('shard').startsWith('1/'));
  const started = Date.now();
  const run = await runDesignAudit({ dist, configs: labels.map(parseDesignConfig), views, policy, fixture, clockOffsetMs, settleMs: Number(option('settle') || 700), concurrency: Number(option('concurrency') || 3), negative, shotsDir });
  const environment = { platform: process.platform, browser: run.browser };
  const environmentMode = option('environment') ?? (process.env.CI ? 'strict' : 'report');
  const state = loadVisualState({
    read: file => (existsSync(path.join(ROOT, file)) ? readFileSync(path.join(ROOT, file), 'utf8') : null),
    list: dir => (existsSync(path.join(ROOT, dir)) ? readdirSync(path.join(ROOT, dir)) : []),
  });
  const verdict = judge({ run, state, policy, version, environment, environmentMode });
  const report = { version, generatedAt: new Date().toISOString(), durationMs: Date.now() - started, environment, environmentMode, clock: policy.clock, views: views.length,
    configs: run.configs.map(config => ({ label: config.label, results: Object.fromEntries(Object.entries(config.results).map(([view, result]) => [view, { checks: result.checks, findings: result.findings, metrics: result.metrics, stage: result.stage }])) })),
    negative: run.negative, ...verdict };
  if (option('out')) await writeFile(path.resolve(option('out')), `${JSON.stringify(report, null, 1)}\n`);
  if (option('capture')) {
    const out = path.resolve(option('capture'));
    const captured = captureFrom({ run, state, policy, environment, commit: process.env.GITHUB_SHA ?? null });
    await mkdir(path.join(out, 'references'), { recursive: true });
    for (const [name, file] of Object.entries(captured.files)) await writeFile(path.join(out, 'references', name), `${JSON.stringify(file)}\n`);
    await writeFile(path.join(out, 'references', `index-${labels.map(configFile).join('+').slice(0, 80)}.json`), `${JSON.stringify(captured.index, null, 1)}\n`);
    await writeFile(path.join(out, `discrepancies-${option('shard')?.replace('/', 'of') ?? 'all'}.json`), `${JSON.stringify({ format: 1, entries: captured.ledger }, null, 1)}\n`);
  }
  const checks = run.configs.reduce((sum, config) => sum + Object.values(config.results).reduce((s, r) => s + (r.checks ?? 0), 0), 0);
  for (const note of verdict.notes) console.log(`note: ${note}`);
  console.log(`Review (${verdict.review.length}):`);
  for (const line of verdict.review.slice(0, 40)) console.log(`  ${line}`);
  if (verdict.review.length > 40) console.log(`  … ${verdict.review.length - 40} more in the report`);
  console.log(`Failures (${verdict.failures.length}):`);
  for (const line of verdict.failures.slice(0, 80)) console.log(`  ${line}`);
  if (verdict.failures.length > 80) console.log(`  … ${verdict.failures.length - 80} more in the report`);
  const fired = run.negative ? `${run.negative.filter(o => o.fired).length}/${run.negative.length} negative controls fired` : 'negative controls not run in this shard';
  console.log(`Design audit: ${run.configs.length} configurations × ${views.length} views, ${checks} checks; ${fired}; ${verdict.failures.length} failures (${Math.round((Date.now() - started) / 1000)} s).`);
  process.exit(verdict.failures.length ? 1 : 0);
}
