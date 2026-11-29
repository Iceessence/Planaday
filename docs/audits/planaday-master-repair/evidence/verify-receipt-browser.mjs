import assert from 'node:assert/strict';
import { readFile, mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [baseline, candidate, evidence, playwrightPath] = process.argv.slice(2).map(value => path.resolve(value));
const { chromium } = await import(pathToFileURL(playwrightPath));
const fixture = await readFile(path.join(candidate,'tests/fixtures/trader-joes-0272-reconstructed.txt'),'utf8');
const keyCase = fixture.split(/\r?\n/).filter(line =>
  !/^(Total Paid|Card Payment|Authorization Code|AUTH#|Merchant ID|Store Number)/.test(line)).join('\n').replace('DATES 8.29 T', 'DRIED DATES 8.29 T');
await mkdir(evidence,{recursive:true});
const browser = await chromium.launch({ channel:'chrome', args:['--disable-background-networking','--no-proxy-server'] });
const checks = {browser:browser.version(), results:[]};
const button = (page, name) => page.getByRole('button',{name,exact:true}).first();
const receiptRecords = page => page.evaluate(async () => {
  const database = await new Promise((resolve, reject) => {
    const request = indexedDB.open('dayplana-v2');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    const transaction = database.transaction(['records', 'outbox', 'undoStack']);
    const records = await Promise.all(['records', 'outbox', 'undoStack'].map(table => new Promise((resolve, reject) => {
      const request = transaction.objectStore(table).getAll();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    })));
    return { records: records[0], outbox: records[1], undo: records[2] };
  } finally {
    database.close();
  }
});
async function withPage(root, size, work) {
  const {buildDayplanaServer} = await import(pathToFileURL(path.join(root,'dist-server/index.js')));
  const {app} = await buildDayplanaServer({dataDir:await mkdtemp(path.join(os.tmpdir(),'planaday-receipt-server-'))});
  const origin = await app.listen({host:'127.0.0.1',port:0});
  const context = await browser.newContext({viewport:size});
  await context.route('**/*',route=>new URL(route.request().url()).origin===origin ? route.continue() : route.abort());
  const page = await context.newPage();
  page.setDefaultTimeout(8000); page.on('pageerror', err => console.log('PAGE ERROR', err.stack));
  try {
    await page.goto(origin);
    await button(page,'Skip for now').click();
    if (size.width < 650) {
      await page.getByRole('button',{name:/^(Menu|Open navigation menu)$/}).first().click();
      await page.getByRole('dialog').getByRole('button',{name:'Receipts & Catalog',exact:true}).click();
    } else {
      await page.locator('.dp-sidebar .dp-nav-btn').filter({has:page.getByText('Receipts & Catalog',{exact:true})}).first().click();
    }
    const input = page.getByLabel('Paste receipt text');
    await page.locator('details').filter({has:input}).locator('summary').click();
    await input.fill(keyCase);
    await button(page,'Parse Pasted Receipt Text').click();
    try { await work(page); } catch(error) { console.log((await page.locator('body').innerText()).slice(-1600)); throw error; }
  } finally {
    await context.close();
    app.server.closeAllConnections();
    await app.close();
  }
}
try {
  await withPage(baseline,{width:1440,height:900},async page=>{
    const body=await page.locator('main').innerText();
    assert.match(body,/144\.48/);
    assert.match(body,/Balance to pay/i);
    await page.screenshot({path:path.join(evidence,'receipt-before.png')});
    checks.results.push('Baseline calculated $144.48 after treating the $72.24 payment summary as merchandise.');
  });
  await withPage(candidate,{width:1440,height:900},async page=>{
    assert.match(await page.locator('main').innerText(), /Balanced/);
    assert.doesNotMatch(await page.locator('main').innerText(), /\$144\.48/);
    await button(page,'Preview Inventory & Finance Changes').click();
    const review=await page.locator('main').innerText();
    assert.match(review,/Merchandise subtotal \$72\.13/);
    assert.match(review,/Calculated total \$72\.24/);
    assert.match(review,/Receipt total \$72\.24/);
    await page.screenshot({path:path.join(evidence,'receipt-after.png')});
    await button(page,'Confirm & Reconcile Atomically').click();
    await page.getByRole('heading',{name:'Receipt Reconciled & Saved Atomically'}).waitFor();
    checks.results.push('Corrected receipt showed $72.13 subtotal and $72.24 total and saved from the normal confirmation screen.');
    await button(page,'Open in Receipt Library').click();
    await button(page,'Edit / Reprocess').click();
    assert.equal(await button(page,'1. Capture').isEnabled(), false);
    await button(page,'Preview Inventory & Finance Changes').click();
    assert.match(await page.locator('main').innerText(), /original linked expense stays with this receipt/i);
    const imported = await receiptRecords(page);
    await button(page,'Save corrections').click();
    await page.getByRole('heading',{name:'Receipt is already up to date'}).waitFor();
    assert.equal(await button(page,'Undo correction').count(), 0);
    assert.deepEqual(await receiptRecords(page), imported);
    checks.results.push('Reopening and saving an unchanged receipt left all records, queued sync operations and undo entries identical.');

    await button(page,'Open in Receipt Library').click();
    await button(page,'Edit / Reprocess').click();
    const total = page.locator('label').filter({hasText:'Printed Total'}).locator('input').first();
    await total.fill('74.23');
    const quantity = page.getByRole('spinbutton', { name: /Quantity for Tomato Basil Marinara/i });
    await quantity.fill('5');
    await button(page,'Preview Inventory & Finance Changes').click();
    await button(page,'Save corrections').click();
    await page.getByRole('heading',{name:'Receipt corrections saved'}).waitFor();
    const amended = await receiptRecords(page);
    const forType = (snapshot, type) => snapshot.records.filter(record => record.type === type && !record.deletedAt);
    for (const type of ['receipt', 'pantry_lot', 'expense', 'product_catalog']) {
      assert.deepEqual(forType(amended, type).map(record => record.id), forType(imported, type).map(record => record.id));
    }
    assert.equal(forType(amended, 'receipt')[0].payload.totalCents, 7423);
    assert.equal(forType(amended, 'expense')[0].payload.amountCents, 7423);
    assert.equal(forType(amended, 'pantry_lot').find(lot => /tomato basil marinara/i.test(lot.title)).payload.quantity, 5);
    await page.screenshot({path:path.join(evidence,'receipt-correction-desktop.png')});
    await button(page,'Undo correction').click();
    await button(page,'Edit / Reprocess').waitFor();
    const undone = await receiptRecords(page);
    assert.equal(forType(undone, 'receipt')[0].payload.totalCents, 7224);
    assert.equal(forType(undone, 'expense')[0].payload.amountCents, 7224);
    assert.equal(forType(undone, 'pantry_lot').find(lot => /tomato basil marinara/i.test(lot.title)).payload.quantity, 4);
    checks.results.push('A quantity correction changed the existing pantry lot, receipt and expense together, and Undo correction restored all three.');
  });
  await withPage(candidate,{width:390,height:844},async page=>{
    const receiptTotal=page.locator('label').filter({hasText:/Printed Total|Final Total/}).locator('input').first();
    await receiptTotal.fill('73.24');
    await button(page,'Preview Inventory & Finance Changes').click();
    const confirm=button(page,'Confirm with difference');
    assert.equal(await confirm.isEnabled(),false);
    const reason=page.getByLabel('Reason for confirming with a difference');
    await reason.fill('The printed total includes a fee outside the item list.');
    assert.equal(await confirm.isEnabled(),true);
    await reason.scrollIntoViewIfNeeded();
    await page.screenshot({path:path.join(evidence,'receipt-difference-mobile.png')});
    await confirm.click();
    await page.getByRole('heading',{name:'Receipt Reconciled & Saved Atomically'}).waitFor();
    await button(page,'Open in Receipt Library').click();
    await page.getByText(/Correction & Audit History/).first().click();
    await page.getByText(/The printed total includes a fee outside the item list/).waitFor();
    checks.results.push('Touch-width preview blocked confirmation until the user entered a discrepancy reason, which remained visible in receipt history.');
    await button(page,'Edit / Reprocess').click();
    await button(page,'Preview Inventory & Finance Changes').click();
    assert.equal(await page.getByLabel('Reason for confirming with a difference').inputValue(),
      'The printed total includes a fee outside the item list.');
    await page.getByRole('textbox', {name:'Receipt notes'}).fill('Checked against the printed receipt.');
    await button(page,'Confirm with difference').click();
    await page.getByRole('heading',{name:'Receipt corrections saved'}).waitFor();
    checks.results.push('Touch-width correction retained the prior discrepancy reason and saved a receipt note.');
  });
} finally {
  await writeFile(path.join(evidence,'receipt-browser-results.json'),JSON.stringify(checks,null,2)+'\n');
  await browser.close();
}
