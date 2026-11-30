import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const [playwrightPath, output] = process.argv.slice(2).map(value => resolve(value));
const { chromium } = await import(pathToFileURL(playwrightPath));
const { buildDayplanaServer } = await import(pathToFileURL(resolve('dist-server/index.js')));
const fixture = await readFile(resolve('tests/fixtures/trader-joes-0272-original-layout.txt'), 'utf8');
const { app } = await buildDayplanaServer({ dataDir: await mkdtemp(join(tmpdir(), 'planaday-final-receipt-')) });
const origin = await app.listen({ host: '127.0.0.1', port: 0 });
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', args: ['--disable-background-networking', '--no-proxy-server'] });
const results = { browser: browser.version(), checks: [] };

const songs = Array.from({ length: 620 }, (_, index) => ({ id: `song_${index + 1}`, title: `Fixture track ${index + 1}`,
  artist: `Fixture artist ${index % 12 + 1}`, artistId: `artist_${index % 12 + 1}`, album: 'Test Album',
  albumId: 'fixture_album', duration: 12, genre: 'Test', suffix: 'wav' }));
const audio = Buffer.alloc(44 + 12 * 8000 * 2);
audio.write('RIFF', 0);
audio.writeUInt32LE(audio.length - 8, 4);
audio.write('WAVEfmt ', 8);
audio.writeUInt32LE(16, 16);
audio.writeUInt16LE(1, 20);
audio.writeUInt16LE(1, 22);
audio.writeUInt32LE(8000, 24);
audio.writeUInt32LE(16000, 28);
audio.writeUInt16LE(2, 32);
audio.writeUInt16LE(16, 34);
audio.write('data', 36);
audio.writeUInt32LE(audio.length - 44, 40);

async function runMusicWorkflow() {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const searchOffsets = [];
  let radioRequests = 0;
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (!url.pathname.startsWith('/rest/')) return route.continue();
    const [endpoint] = url.pathname.slice(6).split('.');
    if (endpoint === 'stream') return route.fulfill({ contentType: 'audio/wav', body: audio });
    const response = { status: 'ok', version: '1.16.1', serverVersion: 'fixture', openSubsonic: true, type: 'Navidrome fixture' };
    if (endpoint === 'search3') {
      const offset = Number(url.searchParams.get('songOffset') || 0);
      const limit = Math.min(250, Number(url.searchParams.get('songCount') || 0));
      if (!url.searchParams.get('query')) searchOffsets.push(offset);
      response.searchResult3 = { song: songs.slice(offset, offset + limit) };
    } else if (endpoint === 'getArtists') {
      response.artists = { index: [{ name: 'F', artist: [{ id: 'artist_1', name: 'Fixture artist 1', albumCount: 1 }] }] };
    } else if (endpoint === 'getArtist') {
      response.artist = { id: 'artist_1', name: 'Fixture artist 1', album: [{ id: 'fixture_album', name: 'Test Album' }] };
    } else if (endpoint === 'getSimilarSongs2' || endpoint === 'getSimilarSongs') {
      radioRequests++;
      await new Promise(resolve => setTimeout(resolve, 150));
      response.similarSongs2 = { song: songs.slice(0, 50) };
      response.similarSongs = response.similarSongs2;
    }
    return route.fulfill({ json: { 'subsonic-response': response } });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(12_000);
  const button = (name, scope = page) => scope.getByRole('button', { name, exact: true }).first();
  const openMusic = async () => {
    await page.getByRole('button', { name: /^(Menu|Open navigation menu)$/ }).first().click();
    await button('Music (Navidrome)', page.getByRole('dialog')).click();
  };
  await page.goto(origin);
  await button('Skip for now').click();
  await openMusic();
  await page.getByRole('tab', { name: 'Servers & Audio' }).click();
  await page.getByLabel('Server Label').fill('Music benchmark fixture');
  await page.getByLabel('Primary Local URL (LAN)').fill(origin);
  await page.getByLabel('Navidrome Username').fill('fixture_user');
  await page.getByLabel('Navidrome Password (Encrypted)').fill('synthetic-password');
  await page.getByLabel(/Route browser requests through/).uncheck();
  await button('Test & Save Navidrome Server').click();
  const started = Date.now();
  await button('Shuffle All').click();
  await button('Now Playing').click();
  const dialog = page.getByRole('dialog', { name: 'Now Playing' });
  await button('Pause', dialog).waitFor();
  assert.deepEqual(searchOffsets, [0, 250, 500, 620]);
  assert.ok(await dialog.evaluate(el => !['rgba(0, 0, 0, 0)', 'transparent'].includes(getComputedStyle(el).backgroundColor)));
  assert.equal(await page.locator('.dp-mobile-nav').first().isVisible(), false);
  assert.equal(await page.locator('.dp-music-miniplayer').first().isVisible(), false);
  await page.screenshot({ path: join(output, 'music-now-playing-390.png') });
  await button('Queue (620)', dialog).click();
  for (let i = 0; i < 10; i++) await button('Next tracks', dialog).click();
  assert.equal(await dialog.locator('.dp-music-track-row').count(), 50);
  const selected = dialog.locator('.dp-music-track-row').nth(10);
  const selectedTitle = await selected.locator('strong').first().innerText();
  await selected.getByRole('button', { name: /511\. Fixture track/ }).click();
  await dialog.locator('.dp-music-track-row.is-playing').first().getByText(selectedTitle, { exact: true }).waitFor();
  await page.screenshot({ path: join(output, 'music-queue-511-390.png') });
  await page.reload();
  await openMusic();
  await button('Now Playing').click();
  await dialog.getByText(selectedTitle, { exact: true }).first().waitFor();
  await button('Queue (620)', dialog).click();
  await dialog.locator('.dp-music-track-row.is-playing').getByText(selectedTitle, { exact: true }).waitFor();
  results.checks.push({ workflow: 'Indexed 620 songs in short pages, played, selected position 511, reloaded, restored selection and verified opaque mobile overlay',
    searchOffsets, restoredQueueSize: 620, restoredTrack: selectedTitle, elapsedMs: Date.now() - started });
  await button('Minimize Now Playing', dialog).click();

  await page.getByRole('tab', { name: /^Artists/ }).first().click();
  await page.getByText('Fixture artist 1', { exact: true }).first().click();
  const radio = button('Artist Radio');
  const radioStarted = Date.now();
  await radio.evaluate(el => { for (let i = 0; i < 4; i++) el.click(); });
  await page.getByText(/Fixture artist 1 Radio: \d+ tracks/).first().waitFor();
  assert.equal(radioRequests, 1);
  results.checks.push({ workflow: 'Four rapid Artist Radio clicks used one recommendation request', radioRequests, elapsedMs: Date.now() - radioStarted });
  await context.close();
}

try {
  for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    const context = await browser.newContext({ viewport, isMobile: viewport.width < 500, hasTouch: viewport.width < 500 });
    await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    const button = name => page.getByRole('button', { name, exact: true }).first();
    await page.goto(origin);
    await button('Skip for now').click();
    if (viewport.width < 500) {
      await page.getByRole('button', { name: /^(Menu|Open navigation menu)$/ }).first().click();
      await page.getByRole('dialog').getByRole('button', { name: 'Receipts & Catalog', exact: true }).click();
    } else {
      await page.locator('.dp-sidebar .dp-nav-btn').filter({ has: page.getByText('Receipts & Catalog', { exact: true }) }).first().click();
    }
    const input = page.getByLabel('Paste receipt text');
    await page.locator('details').filter({ has: input }).locator('summary').click();
    await input.fill(fixture);
    await button('Parse Pasted Receipt Text').click();
    const transaction = page.getByRole('textbox', { name: 'Transaction ID', exact: true });
    await transaction.waitFor();
    assert.equal(await transaction.inputValue(), '110944');
    assert.ok(await page.locator('input').evaluateAll(nodes => nodes.some(node => node.value === '2026-11-28')));
    await transaction.scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(output, `receipt-metadata-${viewport.width}.png`) });
    await button('Preview Inventory & Finance Changes').click();
    const review = await page.locator('main').innerText();
    assert.match(review, /Merchandise subtotal \$72\.13/);
    assert.match(review, /Calculated total \$72\.24/);
    await button('Confirm & Reconcile Atomically').scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(output, `receipt-preview-${viewport.width}.png`) });
    await button('Confirm & Reconcile Atomically').click();
    await page.getByRole('heading', { name: 'Receipt Reconciled & Saved Atomically' }).waitFor();
    const saved = await page.evaluate(async () => {
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open('dayplana-v2');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try {
        return await new Promise((resolve, reject) => {
          const request = db.transaction('records').objectStore('records').getAll();
          request.onsuccess = () => resolve(request.result.filter(record => record.type === 'receipt').map(record => ({
            transactionId: record.payload.transactionId, transactionDate: record.payload.transactionDate,
            count: record.payload.itemCount, totalCents: record.payload.totalCents,
          })));
          request.onerror = () => reject(request.error);
        });
      } finally {
        db.close();
      }
    });
    assert.deepEqual(saved, [{ transactionId: '110944', transactionDate: '2026-11-28', count: 31, totalCents: 7224 }]);
    results.checks.push({ viewport, workflow: 'Pasted photographed layout, checked metadata, previewed and saved', saved });
    await context.close();
  }
  await runMusicWorkflow();
} finally {
  await writeFile(join(output, 'music-and-receipt-browser-results.json'), JSON.stringify(results, null, 2) + '\n');
  await browser.close();
  app.server.closeAllConnections();
  await app.close();
}
