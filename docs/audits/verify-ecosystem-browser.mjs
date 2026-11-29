import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const [playwrightPath, output] = process.argv.slice(2).map(resolvePath => resolve(resolvePath));
const { chromium } = await import(pathToFileURL(playwrightPath));
const { buildDayplanaServer } = await import(pathToFileURL(resolve('dist-server/index.js')));
const dataDir = await mkdtemp(join(tmpdir(), 'planaday-ecosystem-browser-'));
await mkdir(output, { recursive: true });
const { app } = await buildDayplanaServer({ dataDir, requireAuth: true });
const origin = await app.listen({ host: '127.0.0.1', port: 0 });
const browser = await chromium.launch({ channel: 'chrome', args: ['--disable-background-networking', '--no-proxy-server'] });
const results = { browser: browser.version(), checks: [] };
const ownerPassphrase = 'Owner test passphrase';
const memberPassphrase = 'Family test passphrase';
const button = (page, name) => page.getByRole('button', { name, exact: true }).first();
const sidebar = (page, name) => page.locator('.dp-sidebar .dp-nav-btn').filter({ has: page.getByText(name, { exact: true }) }).first();

const api = async (path, { token, method = 'GET', body } = {}) => {
  const headers = token ? { Authorization: `Bearer ${token}` } : {};
  if (body) headers['Content-Type'] = 'application/json';
  const response = await fetch(origin + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  assert.ok(response.ok, `${method} ${path} -> ${response.status}`);
  return response.json();
};

async function accountSnapshot(page) {
  return page.evaluate(async () => {
    const key = localStorage.getItem('planaday.active-account-database') || 'dayplana-v2';
    const database = await new Promise((resolve, reject) => {
      const request = indexedDB.open(key);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const tx = database.transaction(['settings', 'records', 'drafts', 'blobs', 'searchIndex']);
    const [settings, records, drafts, blobs, index] = await Promise.all(
      ['settings', 'records', 'drafts', 'blobs', 'searchIndex'].map(name => new Promise((resolve, reject) => {
        const request = name === 'settings' ? tx.objectStore(name).get('app-settings') : tx.objectStore(name).getAll();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      })));
    database.close();
    return { key, user: settings.signedInUsername, workspace: settings.activeWorkspaceId, cursor: settings.lastSyncSeq,
      records: records.map(record => record.id), drafts: drafts.length, blobs: blobs.length, index: index.length };
  });
}

async function boot(page) {
  await page.goto(origin);
  await button(page, 'Skip for now').click();
  await page.evaluate(async server => {
    const database = await new Promise(resolve => {
      const request = indexedDB.open('dayplana-v2');
      request.onsuccess = () => resolve(request.result);
    });
    await new Promise((resolve, reject) => {
      const tx = database.transaction('settings', 'readwrite');
      const store = tx.objectStore('settings');
      const request = store.get('app-settings');
      request.onsuccess = () => store.put({ ...request.result, operatingMode: 'docker-sync', syncServerUrl: server });
      tx.oncomplete = resolve;
      tx.onerror = reject;
    });
    database.close();
  }, origin);
  await page.reload();
  await sidebar(page, 'Shared Family').waitFor();
}

async function openFamily(page) {
  await sidebar(page, 'Shared Family').click();
  await page.getByRole('button', { name: /^Family Accounts & Invites/ }).click();
}

async function signIn(page, username, passphrase, shouldReload = true) {
  await openFamily(page);
  const form = page.locator('form').filter({ hasText: 'Sign In as Existing Family User' });
  await form.getByPlaceholder('Username', { exact: true }).fill(username);
  await form.getByPlaceholder('Passphrase', { exact: true }).fill(passphrase);
  const load = shouldReload ? page.waitForEvent('load') : null;
  await form.getByRole('button', { name: 'Sign In This Device' }).click();
  if (load) await load;
  await sidebar(page, 'Shared Family').waitFor();
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline && (await accountSnapshot(page)).user !== username) await page.waitForTimeout(100);
  assert.equal((await accountSnapshot(page)).user, username);
}

try {
  const owner = await api('/api/auth/setup', { method: 'POST', body: { ownerName: 'Fixture Owner', passphrase: ownerPassphrase } });
  const register = username => api('/api/users/register', { token: owner.token, method: 'POST', body: {
    username, displayName: username, passphrase: memberPassphrase,
  } });
  const alice = await register('alice');
  const bob = await register('bob');
  const a = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const b = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  for (const context of [a, b]) {
    await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  }
  const pageA = await a.newPage();
  const pageB = await b.newPage();
  for (const page of [pageA, pageB]) {
    page.setDefaultTimeout(8000);
    page.on('pageerror', error => console.error('Browser runtime error', error));
  }
  await Promise.all([boot(pageA), boot(pageB)]);
  await Promise.all([signIn(pageA, 'alice', memberPassphrase), signIn(pageB, 'bob', memberPassphrase)]);
  const [firstAlice, firstBob] = await Promise.all([accountSnapshot(pageA), accountSnapshot(pageB)]);
  assert.notEqual(firstAlice.key, firstBob.key);
  assert.equal(firstAlice.workspace, alice.user.privateWorkspaceId);
  assert.equal(firstBob.workspace, bob.user.privateWorkspaceId);
  await pageA.reload();
  await sidebar(pageA, 'Shared Family').waitFor();
  assert.equal((await accountSnapshot(pageA)).user, 'alice');
  await pageA.evaluate(async () => {
    const activeName = localStorage.getItem('planaday.active-account-database');
    const db = await new Promise(resolve => {
      const request = indexedDB.open(activeName);
      request.onsuccess = () => resolve(request.result);
    });
    await new Promise((resolve, reject) => {
      const tx = db.transaction(['drafts', 'blobs', 'searchIndex'], 'readwrite');
      tx.objectStore('drafts').put({ key: 'synthetic-private-draft', content: 'A private draft' });
      tx.objectStore('blobs').put({ hash: 'synthetic-private-blob', name: 'A private attachment' });
      tx.objectStore('searchIndex').put({ recordId: 'synthetic-private-index', tokens: ['isolation'] });
      tx.oncomplete = resolve;
      tx.onerror = reject;
    });
    db.close();
  });

  await signIn(pageA, 'bob', memberPassphrase);
  assert.equal((await accountSnapshot(pageA)).key, firstBob.key);
  assert.equal((await accountSnapshot(pageA)).drafts, 0);
  assert.equal((await accountSnapshot(pageA)).blobs, 0);
  assert.equal((await accountSnapshot(pageA)).index, 0);
  await signIn(pageA, 'alice', memberPassphrase);
  assert.equal((await accountSnapshot(pageA)).drafts, 1);
  assert.equal((await accountSnapshot(pageA)).blobs, 1);
  assert.equal((await accountSnapshot(pageA)).index, 1);
  results.checks.push('Two independent browser profiles signed into private family workspaces. A same-browser switch separated drafts, attachments and search data, and switching back restored them.');

  const now = new Date().toISOString();
  const recordId = 'ecosystem-shared-note';
  await api('/api/sync/push', { token: owner.token, method: 'POST', body: { deviceId: 'test-owner',
    operations: [{ opId: 'publish-shared-test', operation: 'upsert', recordId, baseRev: 0, record: {
      id: recordId, workspaceId: 'ws_personal', type: 'note', title: 'Visible only to Alice',
      deviceId: 'test-owner', createdAt: now, updatedAt: now, deletedAt: null, status: 'active', tags: [], links: [],
      payload: { content: 'Synthetic shared family note' }, rev: 1,
    } }],
  } });
  const grant = await api('/api/shares', { token: owner.token, method: 'POST', body: {
    resourceType: 'record', resourceId: recordId, targetUserId: alice.user.userId, permission: 'read',
  } });
  await Promise.all([pageA.reload(), pageB.reload()]);
  await Promise.all([sidebar(pageA, 'Shared Family').click(), sidebar(pageB, 'Shared Family').click()]);
  await pageA.getByText('Visible only to Alice', { exact: true }).first().waitFor({ timeout: 15000 });
  assert.equal(await pageB.getByText('Visible only to Alice', { exact: true }).count(), 0);
  await pageA.screenshot({ path: join(output, 'family-read-share.png') });
  const revocationStarted = performance.now();
  await api(`/api/shares/${grant.share.shareId}`, { token: owner.token, method: 'DELETE' });
  await pageA.reload();
  await sidebar(pageA, 'Shared Family').click();
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline && (await accountSnapshot(pageA)).records.includes(recordId)) await pageA.waitForTimeout(100);
  assert.ok(!(await accountSnapshot(pageA)).records.includes(recordId));
  const revokeAndReadMs = Math.round(performance.now() - revocationStarted);
  results.checks.push('A real read-only share appeared for Alice and stayed absent for Bob. The shared record disappeared from Alice’s local database after revocation and sync.');
  const desktopLoadMs = {};
  async function timeView(locator, title) {
    const start = performance.now();
    await locator.click();
    await pageB.waitForFunction(label => document.title.startsWith(label + ' |') &&
      Boolean(document.querySelector('main')?.innerText.trim()) &&
      !document.querySelector('main')?.innerText.includes('Loading Planaday studio'), title);
    desktopLoadMs[title] = Math.round(performance.now() - start);
  }
  for (const [label, title] of [
    ['Notes & Graph', 'Notes'], ['Tasks', 'Tasks'], ['Chores', 'Chores'],
    ['Music (Navidrome)', 'Music'], ['Flow Calendar', 'Calendar'],
  ]) await timeView(sidebar(pageB, label), title);
  const periods = pageB.getByRole('group', { name: 'Switch planning spread' });
  for (const [label, title] of [['Day', 'Daily Spread'], ['Week', 'Week Spread'],
    ['Month', 'Month Spread'], ['Year', 'Year Spread']]) {
    await timeView(periods.getByRole('button', { name: label, exact: true }), title);
  }

  const mobileContext = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await mobileContext.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  const mobile = await mobileContext.newPage();
  const start = performance.now();
  await mobile.goto(origin);
  await button(mobile, 'Skip for now').waitFor();
  const coldStartMs = Math.round(performance.now() - start);
  await button(mobile, 'Skip for now').click();
  const quickBar = mobile.getByRole('navigation', { name: 'Mobile quick bar' });
  await quickBar.waitFor();
  assert.equal(await quickBar.locator('.dp-mobile-nav-row').count(), 1);
  await quickBar.getByRole('button', { name: 'More navigation menu' }).click();
  const menu = mobile.getByRole('dialog');
  const calendarStart = performance.now();
  await menu.getByRole('button', { name: 'Flow Calendar', exact: true }).click();
  const grid = mobile.locator('.dp-flow-shell').first();
  await grid.waitFor();
  const gridReadyMs = Math.round(performance.now() - calendarStart);
  const gridTop = (await grid.boundingBox()).y;
  await button(mobile, 'Show Controls').waitFor();
  assert.ok(gridTop < 500, `The calendar starts ${gridTop}px below the viewport top`);
  await mobile.screenshot({ path: join(output, 'calendar-mobile-compact.png') });
  await button(mobile, 'Show Controls').click();
  await mobile.getByLabel('Overlap layout mode').waitFor();

  await mobile.evaluate(async () => {
    const database = await new Promise(resolve => {
      const request = indexedDB.open('dayplana-v2');
      request.onsuccess = () => resolve(request.result);
    });
    await new Promise((resolve, reject) => {
      const tx = database.transaction('settings', 'readwrite');
      const store = tx.objectStore('settings');
      const request = store.get('app-settings');
      request.onsuccess = () => store.put({
        ...request.result,
        interfaceMode: 'simple',
        mobileNavScope: 'synced',
        mobilePrimaryTabs: ['today', 'calendar', 'notes', 'tasks', 'chores'],
        mobileNavConfig: { rows: 2, iconsPerRow: 4, showMoreButton: true, secondaryRowCollapsed: false },
      });
      tx.oncomplete = resolve;
      tx.onerror = reject;
    });
    database.close();
  });
  await mobile.reload();
  await mobile.locator('.dp-mobile-nav-two-rows').waitFor();
  assert.equal(await quickBar.locator('.dp-mobile-nav-row').count(), 2);
  await quickBar.getByRole('button', { name: 'Collapse second navigation row' }).click();
  assert.equal(await quickBar.locator('.dp-mobile-nav-row').count(), 1);
  await quickBar.getByRole('button', { name: 'Expand second navigation row' }).click();
  await quickBar.getByRole('button', { name: 'More navigation menu' }).click();
  await menu.getByRole('button', { name: 'Diary & Mood', exact: true }).waitFor();
  results.measurements = { mobileViewport: '390 × 844', coldStartToOnboardingMs: coldStartMs,
    navigationToCalendarGridMs: gridReadyMs, calendarGridTopPx: Math.round(gridTop), desktopLoadMs, revokeAndReadMs };
  results.checks.push('The compact mobile Calendar showed its grid above 500 px and opened advanced controls on demand. Simple Mode kept an unpinned module reachable from More with either bottom-navigation layout.');
} finally {
  await writeFile(join(output, 'browser-results.json'), JSON.stringify(results, null, 2) + '\n');
  await browser.close();
  app.server.closeAllConnections();
  await app.close();
  await rm(dataDir, { force: true, recursive: true });
}
