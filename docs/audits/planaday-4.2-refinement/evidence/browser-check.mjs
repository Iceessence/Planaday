import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { preview } from '../../../../node_modules/vite/dist/node/index.js';

const [playwrightPath, output] = process.argv.slice(2);
const { chromium } = await import(pathToFileURL(playwrightPath));
const directory = path.resolve(output);
await mkdir(directory, { recursive: true });
const date = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Los_Angeles' }).format(new Date());
const linkedDate = '2030-01-17';
const result = { date, browser: '', samples: [], checks: [], routeSweep: [], errors: [] };
const browser = await chromium.launch({ channel: 'chrome', args: ['--disable-background-networking', '--no-proxy-server'] });
result.browser = browser.version();
const file = path.join(directory, 'browser-results.json');

async function open(build, run) {
  const server = await preview({ configFile: false, build: { outDir: path.resolve('node_modules', '.planaday-refinement-' + build + '-dist') },
    preview: { host: '127.0.0.1', port: 0 } });
  const port = server.httpServer.address().port;
  const base = `http://127.0.0.1:${port}`;
  try { await run(base); }
  finally { await server.close(); }
}
async function localContext(base, width = 1440, height = 900, touch = false) {
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: touch, isMobile: touch,
    timezoneId: 'America/Los_Angeles' });
  await context.route('**/*', route => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
  return context;
}
function db(page, action, args = {}) {
  return page.evaluate(({ action, args }) => new Promise((resolve, reject) => {
    const request = indexedDB.open('dayplana-v2');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const conn = request.result;
      const tables = action === 'seed' ? ['records', 'settings'] : action === 'drafts' ? ['drafts'] : ['records'];
      const txn = conn.transaction(tables, action === 'seed' || action === 'newer' ? 'readwrite' : 'readonly');
      let value;
      txn.oncomplete = () => { conn.close(); resolve(value); };
      txn.onerror = () => reject(txn.error);
      const store = txn.objectStore(tables[0]);
      if (action === 'seed') {
        const settings = txn.objectStore('settings');
        const old = settings.get('app-settings');
        old.onsuccess = () => settings.put({ ...old.result, operatingMode: 'offline-computer',
          onboardingCompleted: true, weatherEnabled: false, ...(args.profile ? {activeProfileId:args.profile} : {}),
          ...(args.allModules ? { enabledModules: Object.fromEntries(Object.keys(old.result.enabledModules).map(key => [key, true])) } : {}) });
        args.records.forEach(record => store.put(record));
      } else if (action === 'newer') {
        const get = store.get(args.id);
        get.onsuccess = () => {
          const record = get.result;
          store.put({ ...record, rev: record.rev + 1, payload: { ...record.payload, content: args.content } });
        };
      } else {
        const all = store.getAll();
        all.onsuccess = () => { value = all.result; };
      }
    };
  }), { action, args });
}
function fixtures() {
  return Array.from({length: 9}, (_, i) => ({
    id: 'audit-note-' + i, type: 'note', workspaceId: 'ws_personal', status: 'active',
    title: i ? 'Fixture note ' + i : 'Legacy journal',
    createdAt: `${date}T12:${String(i).padStart(2, '0')}:00Z`,
    updatedAt: `${date}T12:0${i}:00Z`, deletedAt: null, rev: 1, deviceId: 'audit',
    payload: { notebookId: 'nb_personal', content: i ? 'Independent ' + i : 'Legacy body retained',
      isDailyNote: true, writtenForDate: date, sourcePlannerDate: date, attachmentBlobIds: [],
      ...(i < 2 ? {} : { dailyRole: 'independent' }) }
  }));
}
async function initialize(page, base) {
  await page.goto(base);
  await page.locator('.dp-app').waitFor();
  await db(page, 'seed', { records: fixtures() });
  await page.reload();
  await page.locator('.dp-app').waitFor();
}
async function go(page, label) {
  const mobile = page.getByRole('button', { name: 'Open navigation menu', exact: true });
  if (await mobile.isVisible()) {
    await mobile.click();
    await page.getByRole('dialog').getByRole('button', { name: label, exact: true }).click();
  } else {
    await page.locator('.dp-sidebar .dp-nav-btn').filter({ has: page.getByText(label, { exact: true }) }).first().click();
  }
}
async function waitValue(action, expected) {
  let actual;
  for (let attempt = 0; attempt < 80; attempt++) {
    actual = await action();
    if (actual === expected) return;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  assert.equal(actual, expected);
}
function getNote(page, id) {
  return db(page, 'read').then(rows => rows.find(row => row.id === id));
}
function section(page) {
  return page.getByRole('region', { name: 'Daily Notes', exact: true });
}
async function recordCheck(name, action) {
  try { result.checks.push({ name, status: 'pass', details: await action() }); }
  catch (error) { result.checks.push({ name, status: 'fail', error: error.message }); process.exitCode = 1; }
  await writeFile(file, JSON.stringify(result, null, 2));
}
async function sample(build, base) {
  const entry = { build, startupMs: [], cachedTodayMs: [] };
  const ready = page => page.getByText('Add to Today:', { exact: true }).waitFor();
  for (let i = 0; i < 10; i++) {
    const context = await localContext(base);
    const page = await context.newPage();
    const started = performance.now();
    await page.goto(base);
    await ready(page);
    entry.startupMs.push(performance.now() - started);
    await initialize(page, base);
    await ready(page);
    await go(page, 'Tasks');
    await page.getByRole('heading', { name: 'Tasks & Nested Subtasks' }).waitFor();
    const navigation = performance.now();
    await go(page, 'Today Spread');
    await ready(page);
    entry.cachedTodayMs.push(performance.now() - navigation);
    await context.close();
  }
  result.samples.push(entry);
}

async function sweep(base) {
  const context = await localContext(base);
  const page = await context.newPage();
  const main = page.locator('main.dp-content');
  let route;
  page.on('pageerror', error => result.errors.push({ route, message: error.message }));
  try {
    await initialize(page, base);
    await db(page, 'seed', { records: fixtures(), allModules: true });
    await page.reload();
    const sidebar = page.locator('.dp-sidebar .dp-nav-btn > span:first-of-type');
    await sidebar.first().waitFor();
    const labels = await sidebar.allTextContents();
    for (route of [...new Set(labels)]) {
      await page.setViewportSize({width: 1440, height: 900});
      try {
        await go(page, route);
        await main.getByText('Loading Planaday studio…', {exact: true}).waitFor({state:'hidden'});
        await main.locator(':scope > *').first().waitFor({state:'visible'});
        for (const [width, height] of [[1440, 900], [320, 700], [390, 844], [844, 390]]) {
          await page.setViewportSize({width, height});
          const metrics = await main.evaluate(element => {
            const heading = element.querySelector('h1,h2,h3')?.textContent?.trim() ?? '';
            return {heading, stageOverflow: element.scrollWidth - element.clientWidth,
              documentOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
              controls: element.querySelectorAll('button, input, select, textarea').length};
          });
          result.routeSweep.push({route, width, height, ...metrics});
        }
      } catch (error) {
        result.routeSweep.push({route, error:error.message.slice(0, 280)});
      }
    }
  } finally {
    await context.close();
  }
}

try {
  await open('baseline', async base => {
    const context = await localContext(base);
    const page = await context.newPage();
    await initialize(page, base);
    await page.getByText('Daily Notes & Margin Scratchpad', { exact: true }).waitFor();
    await page.getByText('Daily Notes & Margin Scratchpad', { exact: true }).scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(directory, 'today-baseline-desktop.png') });
    const desktopNotes = await page.getByRole('button').filter({ hasText: /Fixture note \d/ }).count();
    assert.ok(desktopNotes < 8);
    result.checks.push({ name: 'baseline eight linked alternatives', status: 'fail as expected', rendered: desktopNotes });
    await context.close();
    await sample('baseline', base);
  });
  await open('final', async base => {
    const context = await localContext(base);
    const page = await context.newPage();
    page.on('pageerror', error => result.errors.push(error.message));
    await initialize(page, base);
    await recordCheck('today modes, legacy and independent local persistence', async () => {
      const daily = section(page);
      const mode = daily.getByLabel('Daily Notes mode');
      assert.equal(await mode.inputValue(), 'both');
      assert.equal(await daily.getByLabel('Daily journal', { exact: true }).inputValue(), 'Legacy body retained');
      assert.equal(await daily.getByRole('button', { name: /^Open Fixture note \d in Notes$/ }).count(), 8);
      await daily.getByRole('button', { name: 'New daily note' }).click();
      await daily.getByLabel('Daily note title').fill('Shared canonical note');
      await daily.getByLabel('Daily note content').fill('Created in Today Spread');
      await daily.getByLabel('Daily note content').blur();
      await waitValue(async () => (await db(page, 'read')).find(r => r.title === 'Shared canonical note')?.payload.content, 'Created in Today Spread');
      const record = (await db(page, 'read')).find(r => r.title === 'Shared canonical note');
      assert.equal(record.payload.dailyRole, 'independent');
      await mode.selectOption('independent');
      await waitValue(() => daily.getByLabel('Daily journal', { exact: true }).count(), 0);
      await mode.selectOption('journal');
      await waitValue(() => daily.getByRole('button', { name: 'New daily note' }).count(), 0);
      await page.reload();
      await waitValue(() => section(page).getByLabel('Daily Notes mode').inputValue(), 'journal');
      await go(page, 'Settings & Themes');
      await page.getByRole('button', { name: 'Clock & Rollover' }).click();
      assert.equal(await page.getByLabel('Daily Notes mode').inputValue(), 'journal');
      await page.getByLabel('Daily Notes mode').selectOption('both');
      await go(page, 'Today Spread');
      const notes = section(page);
      assert.equal(await notes.getByLabel('Daily Notes mode').inputValue(), 'both');
      await notes.getByRole('button', { name: 'Open Shared canonical note in Notes' }).click();
      const editor = page.getByPlaceholder(/^Write freely/);
      await waitValue(() => editor.inputValue(), 'Created in Today Spread');
      await editor.fill('Edited in Notes');
      await editor.blur();
      await waitValue(async () => (await getNote(page, record.id)).payload.content, 'Edited in Notes');
      await page.getByText('Linked planner days', { exact: true }).click();
      await page.getByLabel('Link another day').fill(linkedDate);
      await page.getByRole('button', { name: 'Link day', exact: true }).click();
      await waitValue(async () => (await getNote(page, record.id)).payload.touchedDates.includes(linkedDate), true);
      await page.getByRole('button', { name: linkedDate, exact: true }).click();
      await section(page).getByRole('button', { name: 'Open Shared canonical note in Notes' }).waitFor();
      await section(page).getByRole('button', { name: 'Open archive' }).click();
      await page.getByRole('button', { name: 'Showing ' + linkedDate + ' × Clear' }).waitFor();
      assert.equal((await getNote(page, record.id)).createdAt, record.createdAt);
      return { canonicalId: record.id, otherLegacyNotes: 8, linkedDate };
    });
    await recordCheck('stale note edit remains recoverable', async () => {
      await go(page, 'Today Spread');
      const daily = section(page);
      await daily.getByRole('button', { name: 'Shared canonical note', exact: true }).click();
      const editor = daily.getByLabel('Daily note content');
      await editor.fill('Stale local draft');
      const record = (await db(page, 'read')).find(r => r.title === 'Shared canonical note');
      await db(page, 'newer', { id: record.id, content: 'Newer committed body' });
      await editor.blur();
      await waitValue(async () => (await db(page, 'drafts')).find(d => d.recordId === record.id)?.reason, 'error');
      assert.equal((await getNote(page, record.id)).payload.content, 'Newer committed body');
      return { canonicalId: record.id, retainedDraft: true };
    });
    await recordCheck('project and Notes share a relationship and unlink keeps both records', async () => {
      const note = (await db(page, 'read')).find(record => record.title === 'Shared canonical note');
      await go(page, 'Projects & Records');
      await page.getByPlaceholder(/new project title/i).fill('Fixture linked project');
      await page.getByRole('button', { name: /create project/i }).click();
      const linked = page.getByLabel('Link existing record');
      await page.getByLabel('Find a record to link').fill('Shared canonical note');
      await linked.selectOption(note.id);
      await page.getByRole('button', { name: 'Open linked note Shared canonical note' }).click();
      const editor = page.getByPlaceholder(/^Write freely/);
      await waitValue(() => editor.inputValue(), 'Newer committed body');
      await page.getByRole('button', { name: 'Open linked record Fixture linked project' }).click();
      await page.getByRole('button', { name: 'Unlink Shared canonical note' }).click();
      const project = (await db(page, 'read')).find(record => record.title === 'Fixture linked project');
      await waitValue(async () => (await getNote(page, project.id)).links.some(link => link.targetId === note.id), false);
      assert.equal((await getNote(page, note.id)).payload.content, 'Newer committed body');
      return { project: project.id, note: note.id, originalRecordRetained: true };
    });
    await context.close();
    for (const [width, height, name] of [[1440, 900, 'desktop'], [390, 844, 'phone'], [320, 700, 'narrow']]) {
      await recordCheck('layout ' + name, async () => {
        const ctx = await localContext(base, width, height, width < 500);
        try {
          const pg = await ctx.newPage();
          await initialize(pg, base);
          const daily = section(pg);
          await daily.getByRole('heading', { name: 'Daily Notes', exact: true }).evaluate(el => {
            el.style.scrollMarginTop = '72px';
            el.scrollIntoView({ block: 'start' });
          });
          await pg.screenshot({ path: path.join(directory, 'today-final-' + name + '.png') });
          const size = await daily.evaluate(el => ({
            width: innerWidth, sectionWidth: el.clientWidth, overflow: el.scrollWidth - el.clientWidth,
            pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
            smallestButton: Math.min(...[...el.querySelectorAll('button')].map(b => b.getBoundingClientRect().height))
          }));
          assert.equal(size.overflow, 0);
          if (width < 500) assert.ok(size.smallestButton >= 44);
          return size;
        } finally { await ctx.close(); }
      });
    }
    await recordCheck('offline reload and new daily note', async () => {
      const ctx = await localContext(base);
      try {
        const pg = await ctx.newPage();
        await initialize(pg, base);
        await pg.waitForFunction(() => navigator.serviceWorker.controller);
        await ctx.setOffline(true);
        await pg.reload();
        const daily = section(pg);
        await daily.getByRole('button', { name: 'New daily note' }).click();
        await daily.getByLabel('Daily note title').fill('Offline fixture');
        await daily.getByLabel('Daily note content').fill('Local-only proof');
        await daily.getByLabel('Daily note content').blur();
        await waitValue(async () => (await db(pg, 'read')).find(r => r.title === 'Offline fixture')?.payload.content, 'Local-only proof');
        await pg.reload();
        await section(pg).getByRole('button', { name: 'Open Offline fixture in Notes' }).waitFor();
        return { reloadAndEdit: true };
      } finally { await ctx.close(); }
    });
    await sweep(base);
    await sample('final', base);
  });
} finally {
  await browser.close();
  await writeFile(file, JSON.stringify(result, null, 2));
}
