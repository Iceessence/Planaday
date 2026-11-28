import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { preview } from '../../../../node_modules/vite/dist/node/index.js';

const [playwrightPath, evidenceFile] = process.argv.slice(2);
const playwright = await import(pathToFileURL(playwrightPath));
const server = await preview({ configFile: false,
  build: { outDir: path.resolve('node_modules/.planaday-refinement-final-dist') },
  preview: { host: '127.0.0.1', port: 0 } });
const base = 'http://127.0.0.1:' + server.httpServer.address().port;

async function smoke(name, width, height) {
  const result = { name, width, height, errors: [] };
  let browser;
  let page;
  try {
    browser = await playwright[name].launch();
    result.version = browser.version();
    const context = await browser.newContext({ viewport: {width, height} });
    await context.route('**/*', route => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
    page = await context.newPage();
    page.setDefaultTimeout(12000);
    page.on('pageerror', error => result.errors.push(error.message));
    await page.goto(base);
    await page.locator('.dp-app').waitFor();
    const onboarding = page.getByRole('button', {name: 'Close dialog', exact:true});
    if (await onboarding.isVisible()) await onboarding.click();
    const section = page.getByRole('region', {name:'Daily Notes', exact:true});
    const title = 'Separate browser engine fixture';
    await section.getByRole('button', {name:'New daily note'}).click();
    await section.getByLabel('Daily note title').fill(title);
    await section.getByLabel('Daily note content').fill('Persisted in browser IndexedDB');
    await section.getByLabel('Daily note content').blur();
    await section.getByText('Saved locally', {exact:true}).waitFor();
    await section.getByRole('button', {name:'Open ' + title + ' in Notes'}).waitFor();
    await page.reload();
    await section.getByRole('button', {name:title, exact:true}).click();
    assert.equal(await section.getByLabel('Daily note content').inputValue(), 'Persisted in browser IndexedDB');
    assert.deepEqual(result.errors, []);
    result.status = 'pass';
  } catch (error) {
    result.status = 'fail';
    result.error = error.message;
    result.visibleText = await page?.locator('body').innerText().then(value => value.slice(0, 160)).catch(() => undefined);
  } finally {
    await browser?.close();
  }
  return result;
}
try {
  const results = await Promise.all(['firefox','webkit'].flatMap(name =>
    [[1440, 900], [393, 852]].map(([width, height]) => smoke(name, width, height))));
  await writeFile(evidenceFile, JSON.stringify(results, null, 2));
  console.log(results);
  if (results.some(result => result.status === 'fail')) process.exitCode=1;
} finally {
  await server.close();
}
