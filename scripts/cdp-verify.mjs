import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const root = path.resolve(process.cwd());
const mode = process.argv[2] === 'after' ? 'after' : 'before';
const outDir = path.join(root, 'docs', 'audits', 'planaday-master-repair', 'evidence', mode);
const metricsPath = path.join(
  root,
  'docs',
  'audits',
  'planaday-master-repair',
  'evidence',
  mode === 'after' ? 'after-metrics.json' : 'baseline-metrics.json'
);

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
].filter(Boolean);

async function findChrome() {
  const { access } = await import('node:fs/promises');
  for (const candidate of CHROME_CANDIDATES) {
    try {
      await access(candidate);
      return candidate;
    } catch {
      // continue
    }
  }
  throw new Error('Could not find Chrome or Edge binary');
}

class CdpSession {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
  }

  async connect() {
    this.ws = new WebSocket(this.wsUrl);
    await new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener('error', reject, { once: true });
    });
    this.ws.addEventListener('message', (evt) => {
      const msg = JSON.parse(String(evt.data));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(`${msg.error.code}: ${msg.error.message}`));
        else resolve(msg.result);
      } else if (msg.method) {
        const list = this.listeners.get(msg.method) || [];
        for (const fn of list) fn(msg.params);
      }
    });
  }

  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  on(method, fn) {
    const list = this.listeners.get(method) || [];
    list.push(fn);
    this.listeners.set(method, list);
  }

  async eval(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(
        res.exceptionDetails.exception?.description ||
          res.exceptionDetails.text ||
          'Runtime evaluation error'
      );
    }
    return res.result?.value;
  }

  async close() {
    try {
      this.ws?.close();
    } catch {
      // ignore
    }
  }
}

async function launchChrome(chromePath, userDataDir) {
  const proc = spawn(
    chromePath,
    [
      '--headless=new',
      `--user-data-dir=${userDataDir}`,
      '--remote-debugging-port=0',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-networking',
      '--disable-sync',
      '--no-proxy-server',
      '--disable-gpu',
      '--window-size=1440,900',
      'about:blank',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  );

  let stderrBuf = '';
  const wsUrl = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Timed out waiting for Chrome DevTools WS. Stderr:\n${stderrBuf}`));
    }, 15000);
    proc.stderr.on('data', (chunk) => {
      stderrBuf += chunk.toString('utf8');
      const match = stderrBuf.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (match) {
        clearTimeout(timer);
        resolve(match[1]);
      }
    });
    proc.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Chrome exited early (${code}). Stderr:\n${stderrBuf}`));
    });
  });

  // Extract http port from ws://127.0.0.1:PORT/devtools/browser/...
  const u = new URL(wsUrl);
  const httpOrigin = `http://${u.host}`;
  return { proc, wsUrl, httpOrigin };
}

async function screenshot(cdp, filename) {
  const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' });
  await writeFile(path.join(outDir, filename), Buffer.from(data, 'base64'));
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function runViewportScenario({ httpOrigin, appOrigin, viewport, mobile, steps }) {
  const targetResp = await fetch(`${httpOrigin}/json/new?about:blank`, { method: 'PUT' });
  const target = await targetResp.json();
  const cdp = new CdpSession(target.webSocketDebuggerUrl);
  await cdp.connect();

  const consoleErrors = [];
  const pageErrors = [];

  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('DOM.enable');
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: viewport.width,
    height: viewport.height,
    deviceScaleFactor: mobile ? 2 : 1,
    mobile,
  });

  cdp.on('Runtime.exceptionThrown', (evt) => {
    const text = evt.exceptionDetails?.exception?.description || evt.exceptionDetails?.text || 'Unknown exception';
    pageErrors.push(text);
  });
  cdp.on('Runtime.consoleAPICalled', (evt) => {
    if (evt.type === 'error') {
      consoleErrors.push(evt.args.map((a) => a.value ?? a.description ?? '').join(' '));
    }
  });

  const navStart = performance.now();
  await cdp.send('Page.navigate', { url: appOrigin });
  await cdp.eval(`(async () => {
    for (let i = 0; i < 80; i++) {
      if (document.querySelector('main') || document.querySelector('.dp-modal, dialog, button')) return true;
      await new Promise(r => setTimeout(r, 50));
    }
    return false;
  })()`);
  await wait(450);
  // Dismiss onboarding modal if visible ("Skip for now")
  await cdp.eval(`(() => {
    const btns = Array.from(document.querySelectorAll('button'));
    const skip = btns.find(b => b.textContent && /skip for now/i.test(b.textContent));
    if (skip) skip.click();
  })()`);
  await wait(350);
  const coldReadyMs = Math.round((performance.now() - navStart) * 10) / 10;

  const initialHeading = await cdp.eval(`document.querySelector('main h1, main h2')?.textContent?.trim() || ''`);
  await screenshot(cdp, `${viewport.name}-00-landing.png`);

  const routeMetrics = [];
  for (const step of steps) {
    const t0 = performance.now();
    const clicked = await cdp.eval(`(async () => {
      const isMob = ${mobile ? 'true' : 'false'};
      const labelRe = new RegExp(${JSON.stringify(step.pattern)}, 'i');
      if (isMob) {
        // Check if bottom nav already has it directly
        const directTab = Array.from(document.querySelectorAll('.dp-mobile-tab')).find(b => labelRe.test(b.textContent || ''));
        if (directTab) {
          directTab.click();
          return 'mobile-tab';
        }
        // Open More menu
        const moreBtn = Array.from(document.querySelectorAll('button')).find(b => /more|menu/i.test(b.getAttribute('aria-label') || b.textContent || ''));
        if (moreBtn) {
          moreBtn.click();
          await new Promise(r => setTimeout(r, 150));
          const dlgBtn = Array.from(document.querySelectorAll('dialog button, .dp-dialog button')).find(b => labelRe.test(b.textContent || ''));
          if (dlgBtn) {
            dlgBtn.click();
            return 'mobile-more';
          }
        }
        return false;
      } else {
        const navBtn = Array.from(document.querySelectorAll('.dp-sidebar .dp-nav-btn')).find(b => labelRe.test(b.textContent || ''));
        if (navBtn) {
          navBtn.click();
          return 'sidebar';
        }
        return false;
      }
    })()`);

    await wait(380);
    const navMs = Math.round((performance.now() - t0) * 10) / 10;
    const check = await cdp.eval(`(() => {
      const docOverflow = document.documentElement.scrollWidth > document.documentElement.clientWidth + 1;
      const heading = document.querySelector('main h1, main h2')?.textContent?.trim() || '';
      const domNodes = document.querySelectorAll('*').length;
      const mainTextLen = (document.querySelector('main')?.innerText || '').trim().length;
      return {
        docOverflow,
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
        heading,
        domNodes,
        mainTextLen,
      };
    })()`);
    if (step.screenshot) {
      await screenshot(cdp, `${viewport.name}-${step.screenshot}`);
    }
    routeMetrics.push({
      id: step.id,
      clicked,
      navMs,
      ...check,
    });
  }

  await cdp.close();
  await fetch(`${httpOrigin}/json/close/${target.id}`, { method: 'PUT' }).catch(() => {});

  return {
    viewport: viewport.name,
    width: viewport.width,
    height: viewport.height,
    coldReadyMs,
    initialHeading,
    pageErrors,
    consoleErrors,
    routeMetrics,
  };
}

await mkdir(outDir, { recursive: true });
const dataDir = await mkdtemp(path.join(os.tmpdir(), 'planaday-cdp-srv-'));
const chromeDataDir = await mkdtemp(path.join(os.tmpdir(), 'planaday-cdp-chrome-'));

const { buildDayplanaServer } = await import(pathToFileURL(path.join(root, 'dist-server', 'index.js')));
const { app } = await buildDayplanaServer({ dataDir });
const appOrigin = await app.listen({ host: '127.0.0.1', port: 0 });
const chromePath = await findChrome();
const { proc: chromeProc, httpOrigin } = await launchChrome(chromePath, chromeDataDir);

const desktopAllRoutes = [
  { id: 'calendar', pattern: 'flow calendar', screenshot: '01-calendar.png' },
  { id: 'today', pattern: 'today spread|daily spread', screenshot: '02-daily.png' },
  { id: 'planner', pattern: 'week / month / year|period planner', screenshot: '03-planner.png' },
  { id: 'notes', pattern: 'notes & graph', screenshot: '04-notes.png' },
  { id: 'tasks', pattern: '^tasks', screenshot: '05-tasks.png' },
  { id: 'chores', pattern: '^chores', screenshot: '06-chores.png' },
  { id: 'home', pattern: '^home$', screenshot: null },
  { id: 'quick_glance', pattern: 'quick glance', screenshot: null },
  { id: 'digital_planner', pattern: 'physical planner', screenshot: null },
  { id: 'task_calendar', pattern: 'task calendar', screenshot: null },
  { id: 'goals', pattern: 'goals', screenshot: null },
  { id: 'habits', pattern: 'habits', screenshot: null },
  { id: 'diary', pattern: 'diary', screenshot: null },
  { id: 'thoughts', pattern: 'thought inbox', screenshot: null },
  { id: 'recipes', pattern: 'recipes', screenshot: null },
  { id: 'meals', pattern: 'meal plan', screenshot: null },
  { id: 'shopping', pattern: 'grocer', screenshot: null },
  { id: 'pantry', pattern: 'pantry', screenshot: null },
  { id: 'receipts', pattern: 'receipts', screenshot: null },
  { id: 'finance', pattern: 'finance', screenshot: null },
  { id: 'lab', pattern: 'lab management', screenshot: null },
  { id: 'calculator', pattern: 'calculator', screenshot: null },
  { id: 'spreadsheets', pattern: 'spreadsheets', screenshot: null },
  { id: 'presentations', pattern: 'presentations', screenshot: null },
  { id: 'kanban', pattern: 'kanban', screenshot: null },
  { id: 'whiteboard', pattern: 'whiteboard', screenshot: null },
  { id: 'projects', pattern: 'projects', screenshot: null },
  { id: 'pdf_studio', pattern: 'pdf reader', screenshot: null },
  { id: 'files', pattern: 'universal files', screenshot: null },
  { id: 'settings', pattern: 'settings', screenshot: '07-settings.png' },
];

const mobileRoutes = [
  { id: 'calendar', pattern: '^calendar$|flow calendar', screenshot: '01-calendar.png' },
  { id: 'notes', pattern: '^notes$|notes & graph', screenshot: '02-notes.png' },
  { id: 'tasks', pattern: '^tasks$', screenshot: '03-tasks.png' },
  { id: 'chores', pattern: '^chores$|chores', screenshot: '04-chores.png' },
  { id: 'today', pattern: 'today|daily spread', screenshot: '05-daily.png' },
  { id: 'planner', pattern: 'week / month / year|periods', screenshot: '06-planner.png' },
  { id: 'settings', pattern: 'settings', screenshot: '07-settings.png' },
];

async function captureExtras(httpOrigin, appOrigin) {
  const results = [];
  // 1. Desktop Dark Mode + Period Planner Week/Month/Year + Settings Modules Tab
  const t1 = await (await fetch(`${httpOrigin}/json/new?about:blank`, { method: 'PUT' })).json();
  const cdp1 = new CdpSession(t1.webSocketDebuggerUrl);
  await cdp1.connect();
  await cdp1.send('Page.enable');
  await cdp1.send('Runtime.enable');
  await cdp1.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await cdp1.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
  await cdp1.send('Page.navigate', { url: appOrigin });
  await wait(850);
  await cdp1.eval(`(() => { const b = Array.from(document.querySelectorAll('button')).find(x => /skip for now/i.test(x.textContent || '')); if (b) b.click(); })()`);
  await wait(350);
  // Switch to real Dark Theme preset ("Midnight Studio") via Settings -> Theme & Style, then return to Flow Calendar
  await cdp1.eval(`(() => { const b = Array.from(document.querySelectorAll('.dp-sidebar .dp-nav-btn')).find(x => /settings/i.test(x.textContent || '')); if (b) b.click(); })()`);
  await wait(300);
  await cdp1.eval(`(() => { const b = Array.from(document.querySelectorAll('button')).find(x => /midnight studio/i.test(x.textContent || '')); if (b) b.click(); })()`);
  await wait(300);
  await cdp1.eval(`(() => { const b = Array.from(document.querySelectorAll('.dp-sidebar .dp-nav-btn')).find(x => /flow calendar/i.test(x.textContent || '')); if (b) b.click(); })()`);
  await wait(350);
  await screenshot(cdp1, 'desktop-1440-dark-calendar.png');

  // Switch back to Warm Stationery light theme for Period tabs & Settings Modules view
  await cdp1.eval(`(() => { const b = Array.from(document.querySelectorAll('.dp-sidebar .dp-nav-btn')).find(x => /settings/i.test(x.textContent || '')); if (b) b.click(); })()`);
  await wait(250);
  await cdp1.eval(`(() => { const b = Array.from(document.querySelectorAll('button')).find(x => /warm stationery/i.test(x.textContent || '')); if (b) b.click(); })()`);
  await wait(250);
  await cdp1.eval(`(() => { const b = Array.from(document.querySelectorAll('.dp-sidebar .dp-nav-btn')).find(x => /week \\/ month \\/ year/i.test(x.textContent || '')); if (b) b.click(); })()`);
  await wait(350);
  await screenshot(cdp1, 'desktop-1440-planner-week.png');
  await cdp1.eval(`(() => { const b = Array.from(document.querySelectorAll('nav[aria-label="Period navigation"] button, button')).find(x => /^month$/i.test((x.textContent || '').trim())); if (b) b.click(); })()`);
  await wait(300);
  await screenshot(cdp1, 'desktop-1440-planner-month.png');
  await cdp1.eval(`(() => { const b = Array.from(document.querySelectorAll('nav[aria-label="Period navigation"] button, button')).find(x => /^year$/i.test((x.textContent || '').trim())); if (b) b.click(); })()`);
  await wait(300);
  await screenshot(cdp1, 'desktop-1440-planner-year.png');

  await cdp1.eval(`(() => { const b = Array.from(document.querySelectorAll('.dp-sidebar .dp-nav-btn')).find(x => /settings/i.test(x.textContent || '')); if (b) b.click(); })()`);
  await wait(300);
  await cdp1.eval(`(() => { const b = Array.from(document.querySelectorAll('button')).find(x => /modules|navigation/i.test(x.textContent || '')); if (b) b.click(); })()`);
  await wait(300);
  await cdp1.eval(`(() => { const el = Array.from(document.querySelectorAll('h4')).find(x => /android.*mobile bottom navigation/i.test(x.textContent || '')); if (el) el.scrollIntoView({ block: 'center' }); })()`);
  await wait(200);
  await screenshot(cdp1, 'desktop-1440-settings-mobilenav.png');
  await cdp1.close();
  await fetch(`${httpOrigin}/json/close/${t1.id}`, { method: 'PUT' }).catch(() => {});

  // 2. Mobile 390x844 More Drawer Open + Mobile Overlap Geometry Verification
  const t2 = await (await fetch(`${httpOrigin}/json/new?about:blank`, { method: 'PUT' })).json();
  const cdp2 = new CdpSession(t2.webSocketDebuggerUrl);
  await cdp2.connect();
  await cdp2.send('Page.enable');
  await cdp2.send('Runtime.enable');
  await cdp2.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await cdp2.send('Page.navigate', { url: appOrigin });
  await wait(850);
  await cdp2.eval(`(() => { const b = Array.from(document.querySelectorAll('button')).find(x => /skip for now/i.test(x.textContent || '')); if (b) b.click(); })()`);
  await wait(300);
  await cdp2.eval(`(() => { const m = document.querySelector('button[aria-label="More navigation menu"]'); if (m) m.click(); })()`);
  await wait(350);
  await screenshot(cdp2, 'mobile-390-more-drawer.png');
  // Navigate to Daily Spread via More drawer and verify Decor/Ink toolbar does not overlap Planned View button
  await cdp2.eval(`(() => { const b = Array.from(document.querySelectorAll('dialog button')).find(x => /today spread/i.test(x.textContent || '')); if (b) b.click(); })()`);
  await wait(350);
  await cdp2.eval(`(() => { const pg = document.querySelector('.dp-book-page'); if (pg) pg.scrollIntoView({ block: 'start' }); })()`);
  await wait(200);
  await screenshot(cdp2, 'mobile-390-05b-daily-book.png');
  const overlapCheck = await cdp2.eval(`(() => {
    const decor = document.querySelector('.dp-decor-toolbar')?.getBoundingClientRect();
    const plannedBtn = Array.from(document.querySelectorAll('main button')).find(b => /planned view|switch to/i.test(b.textContent || ''))?.getBoundingClientRect();
    const h2Rect = document.querySelector('main h2')?.getBoundingClientRect();
    const rectsOverlap = (a, b) => Boolean(a && b && a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top);
    return {
      decorBottom: decor?.bottom ?? null,
      plannedTop: plannedBtn?.top ?? null,
      h2Top: h2Rect?.top ?? null,
      overlapsPlanned: rectsOverlap(decor, plannedBtn),
      overlapsHeading: rectsOverlap(decor, h2Rect),
    };
  })()`);
  results.push({ id: 'mobile-390-daily-overlap', ...overlapCheck });
  await cdp2.close();
  await fetch(`${httpOrigin}/json/close/${t2.id}`, { method: 'PUT' }).catch(() => {});

  return results;
}

try {
  const versionInfo = await (await fetch(`${httpOrigin}/json/version`)).json();
  const desktopRun = await runViewportScenario({
    httpOrigin,
    appOrigin,
    viewport: { name: 'desktop-1440', width: 1440, height: 900 },
    mobile: false,
    steps: desktopAllRoutes,
  });
  const mobileRun = await runViewportScenario({
    httpOrigin,
    appOrigin,
    viewport: { name: 'mobile-390', width: 390, height: 844 },
    mobile: true,
    steps: mobileRoutes,
  });

  const extraRuns = [];
  if (mode === 'after') {
    extraRuns.push(
      await runViewportScenario({
        httpOrigin,
        appOrigin,
        viewport: { name: 'desktop-1920', width: 1920, height: 1080 },
        mobile: false,
        steps: [
          { id: 'calendar', pattern: 'flow calendar', screenshot: '01-calendar.png' },
          { id: 'today', pattern: 'today spread|daily spread', screenshot: '02-daily.png' },
        ],
      }),
      await runViewportScenario({
        httpOrigin,
        appOrigin,
        viewport: { name: 'mobile-360', width: 360, height: 800 },
        mobile: true,
        steps: [
          { id: 'calendar', pattern: '^calendar$|flow calendar', screenshot: '01-calendar.png' },
          { id: 'today', pattern: 'today|daily spread', screenshot: '02-daily.png' },
        ],
      }),
    );
  }
  const extraChecks = mode === 'after' ? await captureExtras(httpOrigin, appOrigin) : [];

  const report = {
    mode,
    capturedAt: new Date().toISOString(),
    browser: versionInfo.Browser,
    runs: [desktopRun, mobileRun, ...extraRuns],
    extraChecks,
  };
  await writeFile(metricsPath, JSON.stringify(report, null, 2) + '\n');

  const totalErrors = report.runs.reduce((acc, r) => acc + r.pageErrors.length, 0);
  const overflowRoutes = report.runs.flatMap((r) =>
    r.routeMetrics.filter((m) => m.docOverflow).map((m) => `${r.viewport}:${m.id}`)
  );
  console.log(JSON.stringify({
    mode,
    browser: versionInfo.Browser,
    totalErrors,
    overflowRoutes,
    desktopColdMs: desktopRun.coldReadyMs,
    mobileColdMs: mobileRun.coldReadyMs,
    routesSwept: report.runs.reduce((sum, r) => sum + r.routeMetrics.length, 0),
    extraChecks,
  }, null, 2));
  assert.equal(totalErrors, 0, `Expected 0 pageErrors, got ${totalErrors}`);
} finally {
  chromeProc.kill();
  app.server.closeAllConnections();
  await app.close();
  await rm(dataDir, { recursive: true, force: true }).catch(() => {});
  await rm(chromeDataDir, { recursive: true, force: true }).catch(() => {});
}
