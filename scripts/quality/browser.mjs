import { setTimeout as delay } from 'node:timers/promises';
import { openCreateControl } from '../lib/workflowProbe.mjs';
import { waitForApp } from '../lib/auditHarness.mjs';

export class WorkflowFailure extends Error {
  constructor(outcome, detail) {
    super(`${outcome}: ${detail}`);
    this.outcome = outcome;
  }
}

export function requireOutcome(condition, outcome, detail) {
  if (!condition) throw new WorkflowFailure(outcome, detail);
}

export async function until(probe, outcome, detail, timeout = 6000) {
  const deadline = Date.now() + timeout;
  do {
    const result = await probe();
    if (result) return result;
    await delay(75);
  } while (Date.now() < deadline);
  throw new WorkflowFailure(outcome, detail);
}

const evalFn = (cdp, fn, ...args) => cdp.eval(`(${fn})(${args.map(value => JSON.stringify(value)).join(',')})`);

function locate(selector, name, scope) {
  const root = scope ? document.querySelector(scope) : document;
  return [...(root?.querySelectorAll(selector) ?? [])].find(element => {
    const box = element.getBoundingClientRect();
    const label = (element.getAttribute('aria-label') || element.textContent || '').trim().replace(/\s+/g, ' ');
    return box.width > 0 && box.height > 0 && getComputedStyle(element).visibility === 'visible'
      && !element.disabled && element.getAttribute('aria-disabled') !== 'true' && (name === null || name === label);
  });
}

export async function click(cdp, selector, name, outcome, scope = null) {
  const point = await until(() => cdp.eval(`(() => {
    const node = (${locate})(${JSON.stringify(selector)}, ${JSON.stringify(name)}, ${JSON.stringify(scope)});
    if (!node) return null;
    node.scrollIntoView({block:'center',inline:'nearest'});
    const rect = node.getBoundingClientRect();
    const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2;
    const hit = document.elementFromPoint(x,y);
    return hit && node.contains(hit) ? {x,y} : null;
  })()`), outcome, `control ${name ?? selector} is unavailable or covered`);
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...point });
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...point });
}

export async function fill(cdp, selector, value, outcome) {
  await until(() => cdp.eval(`(() => {
    const node = (${locate})(${JSON.stringify(selector)}, null, null);
    if (!node || node.readOnly) return false;
    node.focus();
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(node), 'value').set.call(node, ${JSON.stringify(value)});
    node.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`), outcome, `field ${selector} is unavailable`);
}

export const present = (cdp, selector, name = null) => cdp.eval(`Boolean((${locate})(${JSON.stringify(selector)}, ${JSON.stringify(name)}, null))`);

export function renderedPresentation(cdp, view) {
  return until(() => evalFn(cdp, expectedView => {
    const stage = document.querySelector('.dp-module-stage');
    if (stage?.dataset.view !== expectedView || !stage.getClientRects().length) return null;
    return { view: stage.dataset.view, module: stage.dataset.modulePresentation, shell: stage.dataset.shellPresentation, viewport: [innerWidth, innerHeight] };
  }, view), 'presentation', `the ${view} module did not render`);
}

export async function select(cdp, selector, value, outcome) {
  await until(() => evalFn(cdp, (selector, value) => {
    const node = document.querySelector(selector);
    if (!node?.getClientRects().length || node.disabled || ![...node.options].some(option => option.value === value && !option.disabled)) return false;
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(node, value);
    node.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }, selector, value), outcome, `cannot choose ${value} on ${selector}`);
}

export async function escape(cdp) {
  for (const type of ['keyDown', 'keyUp']) await cdp.send('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
}

export async function openCreate(cdp, action, input) {
  await until(() => evalFn(cdp, openCreateControl, [action]).then(result => result.found), 'discoverable', 'the view cannot open its create action');
  await until(() => cdp.eval(`(() => {
    const field = document.querySelector(${JSON.stringify(input)});
    if (!field?.getClientRects().length || !field.labels?.length && !field.getAttribute('aria-label')) return false;
    const editor = field.closest('[role=dialog], dialog') || field;
    const box = editor.getBoundingClientRect();
    return box.width > 0 && box.left >= -1 && box.right <= innerWidth + 1;
  })()`), 'discoverable', 'the named editor did not open inside the viewport', 3000);
}

export async function navigate(cdp, view, hash = `#view/${view}`) {
  await cdp.eval(`location.hash = ${JSON.stringify(hash)}`);
  return renderedPresentation(cdp, view);
}

export async function reload(cdp) {
  // Wait for the old document to go away. An already rendered root alone is insufficient.
  await cdp.eval('window.__qualityReloadMarker = true');
  await cdp.send('Page.reload');
  await until(() => cdp.eval('!window.__qualityReloadMarker').catch(() => false), 'reload', 'the old document is still active');
  requireOutcome(await cdp.eval(waitForApp), 'reload', 'the application did not restart');
}

export function rows(cdp, store, type) {
  return evalFn(cdp, async (table, recordType) => {
    const request = value => new Promise((resolve, reject) => { value.onsuccess = () => resolve(value.result); value.onerror = () => reject(value.error); });
    const name = localStorage.getItem('planaday.active-account-database') || 'dayplana-v2';
    const db = await request(indexedDB.open(name));
    try {
      const values = await request(db.transaction(table, 'readonly').objectStore(table).getAll());
      return recordType ? values.filter(record => record.type === recordType) : values;
    } finally { db.close(); }
  }, store, type ?? null);
}

export async function injectTaskFault(cdp, fault, title) {
  await evalFn(cdp, (kind, probeTitle) => {
    // This code is injected only after the harness has opened its disposable loopback fixture.
    if (location.hostname !== '127.0.0.1') throw Error('Quality faults require a loopback fixture');
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value, ...args) {
      if (this.name !== 'records' || value?.type !== 'task' || value.title !== probeTitle) return put.call(this, value, ...args);
      if (kind === 'task-save-no-write') return this.get(value.id);
      if (kind === 'task-save-wrong-value') return put.call(this, { ...value, doDate: '2026-12-17' }, ...args);
      if (kind === 'task-undo-wrong-record') return put.call(this, { ...value, id: `${value.id}-wrong` }, ...args);
      if (kind === 'task-save-extra-record') put.call(this, { ...value, id: `${value.id}-extra`, title: 'Unexpected second task' });
      if (kind === 'task-write-failure' || kind === 'task-false-success') {
        if (kind === 'task-false-success') {
          const fake = document.createElement('div');
          fake.className = 'dp-toast';
          fake.textContent = 'Task added';
          document.body.append(fake);
        }
        throw new DOMException('Controlled write failure', 'ConstraintError');
      }
      return put.call(this, value, ...args);
    };
  }, fault, title);
}
