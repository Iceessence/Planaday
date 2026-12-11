// Prompt 2.4.1A1 (OWNER-FIX-08): interaction workflow probes for the interaction audit (scripts/interaction-audit.mjs).
//
// The view probes in interactionProbe.mjs measure a page at rest. These run a representative workflow in every routed
// view instead: open the module's create control, check the editor that opens (on screen, named, focus inside, actions
// not covered by a shell bar or a notification), emulate the on-screen keyboard over a text field in it, close it with
// Back, and, where the view has a search field, search for something that matches nothing and clear the search again.
//
// The keyboard is emulated through window.visualViewport, the signal Chromium gives on Android 15 and later, where the
// keyboard overlays the WebView and shrinks only the visual viewport (src/core/keyboardInsets.ts). Back is the same
// in-page Back step (handleBack) that Android's native Back calls, reached through the mouse Back button. Neither
// establishes native keyboard, IME or Android lifecycle behavior; those stay with the packaged and physical-device
// checks.
//
// Each exported function is serialized into the page, so it must not use anything outside its own body.

/** Installed before the application starts: a visual viewport whose height the audit can shorten. */
export const KEYBOARD_EMULATION = `(() => {
  const real = window.visualViewport;
  if (!real || window.__auditKeyboard) return;
  let inset = 0;
  const target = new EventTarget();
  const fake = {
    get width() { return real.width; },
    get height() { return Math.max(1, real.height - inset); },
    get offsetTop() { return real.offsetTop; },
    get offsetLeft() { return real.offsetLeft; },
    get pageTop() { return real.pageTop; },
    get pageLeft() { return real.pageLeft; },
    get scale() { return real.scale; },
    onresize: null,
    onscroll: null,
    addEventListener(type, listener, options) { target.addEventListener(type, listener, options); real.addEventListener(type, listener, options); },
    removeEventListener(type, listener, options) { target.removeEventListener(type, listener, options); real.removeEventListener(type, listener, options); },
    dispatchEvent(event) { return target.dispatchEvent(event); },
  };
  Object.defineProperty(window, 'visualViewport', { configurable: true, get: () => fake });
  window.__auditKeyboard = (px) => { inset = Math.max(0, Math.round(px)); target.dispatchEvent(new Event('resize')); };
})()`;

/** Finds the view's create control (a registered create action first, then a New, Add or Create button) and opens it. */
export function openCreateControl(createActions) {
  const visible = (el) => {
    const rect = el.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return false;
    const style = getComputedStyle(el);
    return style.visibility !== 'hidden' && style.display !== 'none' && Number(style.opacity) > 0.05;
  };
  const nameOf = (el) => (el.getAttribute('aria-label') || el.getAttribute('title') || el.textContent || '').trim().replace(/\s+/g, ' ');
  const outsideOverlays = (el) => !el.closest('dialog, [role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]');
  const usable = (el) => !el.disabled && el.getAttribute('aria-disabled') !== 'true' && visible(el) && outsideOverlays(el);
  let target = null;
  let how = '';
  for (const id of createActions) {
    const found = [...document.querySelectorAll(`[data-action="${id}"]`)].find(usable);
    if (found) { target = found; how = `action ${id}`; break; }
  }
  if (!target) {
    const main = document.querySelector('main#dp-main-content') || document.body;
    target = [...main.querySelectorAll('button, [role="button"]'), ...document.querySelectorAll('.dp-phone-fab')]
      .find(el => usable(el) && /^(new|add|create)\b/i.test(nameOf(el)) && !/\b(filter|view|column|widget|section|tab)\b/i.test(nameOf(el)));
    how = 'name';
  }
  if (!target) return { found: false };
  const name = nameOf(target).slice(0, 60);
  // Marked so the inline steps (keyboard, save) can find the same create form again.
  for (const marked of document.querySelectorAll('[data-audit-create]')) marked.removeAttribute('data-audit-create');
  target.setAttribute('data-audit-create', '');
  const inline = target.matches('form') || Boolean(target.querySelector('input:not([type="hidden"]), textarea'));
  target.scrollIntoView({ block: 'center' });
  target.click();
  return { found: true, how, name, inline };
}

/**
 * After a create control opened no overlay and created nothing: a text field in the page that took focus, or the
 * control itself when it is a text field, is a create form in the page (a quick-add row, a capture box). Marks the
 * nearest form, or the nearest of four ancestors that holds a save-like button, for the inline keyboard and save steps.
 */
export function adoptFocusedCreateField() {
  const editable = (el) => el instanceof HTMLTextAreaElement
    || (el instanceof HTMLInputElement && !['button', 'checkbox', 'color', 'file', 'hidden', 'image', 'radio', 'range', 'reset', 'submit'].includes(el.type))
    || (el instanceof HTMLElement && el.isContentEditable);
  const marked = document.querySelector('[data-audit-create]');
  let field = document.activeElement;
  if (!editable(field) && marked && editable(marked)) field = marked;
  if (!editable(field) || field.disabled || field.readOnly || field.closest('dialog, [role="dialog"], [role="alertdialog"]')) return { adopted: false };
  const nameOf = (el) => (el.getAttribute('aria-label') || el.textContent || '').trim().replace(/\s+/g, ' ');
  const saveLike = /^\+?\s*(save|add|create|schedule|start|done|set|log|capture)\b/i;
  let container = field.closest('form');
  for (let node = field.parentElement, depth = 0; !container && node && depth < 4 && !node.matches('main, body'); node = node.parentElement, depth += 1) {
    if ([...node.querySelectorAll('button')].some(button => button.getBoundingClientRect().height > 0 && saveLike.test(nameOf(button)))) container = node;
  }
  container = container || field.parentElement;
  for (const old of document.querySelectorAll('[data-audit-create]')) old.removeAttribute('data-audit-create');
  container.setAttribute('data-audit-create', '');
  return { adopted: true, field: (field.getAttribute('aria-label') || field.getAttribute('placeholder') || field.tagName).slice(0, 40) };
}

/** Checks the overlay that is open now: placement, name, focus and whether its actions can be pressed. */
export async function probeOpenOverlay() {
  const findings = [];
  const visible = (el) => {
    const rect = el.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return false;
    const style = getComputedStyle(el);
    return style.visibility !== 'hidden' && style.display !== 'none';
  };
  const overlays = [...document.querySelectorAll('dialog[open], [role="dialog"], [role="alertdialog"]')].filter(visible);
  if (!overlays.length) return { overlay: null, findings };
  const overlay = overlays[overlays.length - 1];
  const label = overlay.getAttribute('aria-label')
    || (overlay.getAttribute('aria-labelledby') || '').split(/\s+/).map(id => document.getElementById(id)?.textContent || '').join(' ').trim();
  const rect = overlay.getBoundingClientRect();
  const width = window.innerWidth;
  const height = window.innerHeight;
  if (!label) findings.push({ kind: 'overlay-unnamed', detail: 'the open dialog has no accessible name' });
  if (rect.left < -1 || rect.right > width + 1) findings.push({ kind: 'overlay-offscreen', detail: `the dialog spans ${Math.round(rect.left)}–${Math.round(rect.right)} of a ${width} px wide window` });
  if (rect.top < -1 || rect.bottom > height + 1) {
    // Taller than the window is acceptable only when the dialog itself scrolls.
    const scrolls = [overlay, ...overlay.querySelectorAll('*')].some(el => el.scrollHeight > el.clientHeight + 4 && /(auto|scroll)/.test(getComputedStyle(el).overflowY));
    if (!scrolls) findings.push({ kind: 'overlay-offscreen', detail: `the dialog spans ${Math.round(rect.top)}–${Math.round(rect.bottom)} of a ${height} px tall window and does not scroll` });
  }
  const active = document.activeElement;
  if (!active || !overlay.contains(active)) findings.push({ kind: 'overlay-focus-outside', detail: `focus is on ${active ? active.tagName.toLowerCase() : 'nothing'} outside the dialog` });
  // Every visible button of the dialog that is inside the window must be the element under its own center.
  let actions = 0;
  for (const button of overlay.querySelectorAll('button')) {
    if (!visible(button) || button.disabled) continue;
    const box = button.getBoundingClientRect();
    const x = box.left + box.width / 2;
    const y = box.top + box.height / 2;
    if (x < 0 || y < 0 || x > width || y > height) continue;
    // Only buttons inside the dialog's own visible area (a scrolled-away button is reachable by scrolling).
    let clipped = false;
    for (let el = button.parentElement; el && el !== overlay.parentElement; el = el.parentElement) {
      if (!/(auto|scroll|hidden)/.test(getComputedStyle(el).overflowY)) continue;
      const clip = el.getBoundingClientRect();
      if (y < clip.top || y > clip.bottom) { clipped = true; break; }
    }
    if (clipped) continue;
    actions += 1;
    const hit = document.elementFromPoint(x, y);
    if (hit && !button.contains(hit) && !hit.contains(button)) {
      const cover = hit.closest('.dp-minibar, .dp-music-miniplayer, .dp-toast-stack, .dp-toast, nav, header, .dp-phone-fab') || hit;
      if (!overlay.contains(hit)) {
        findings.push({ kind: 'overlay-action-covered', detail: `"${(button.getAttribute('aria-label') || button.textContent || '').trim().slice(0, 40)}" is covered by ${cover.tagName.toLowerCase()}.${String(cover.className || '').split(' ')[0]}` });
      }
    }
  }
  return { overlay: { label: label.slice(0, 60), top: Math.round(rect.top), bottom: Math.round(rect.bottom), actions }, findings };
}

/** Focuses the dialog's first text field, raises an emulated keyboard and checks the field and the dialog stay visible. */
export async function probeKeyboard({ fraction = 0.42, settleMs = 350, inline = false } = {}) {
  const findings = [];
  const visible = (el) => { const rect = el.getBoundingClientRect(); return rect.width > 0 && rect.height > 0 && getComputedStyle(el).visibility !== 'hidden'; };
  const overlays = [...document.querySelectorAll('dialog[open], [role="dialog"], [role="alertdialog"]')].filter(visible);
  // Inline: the create form the audit marked in the page (see openCreateControl), not an overlay.
  const marked = inline ? document.querySelector('[data-audit-create]') : null;
  const overlay = inline ? (marked?.closest('form') || marked) : overlays[overlays.length - 1];
  if (!overlay || typeof window.__auditKeyboard !== 'function') return { field: null, findings };
  const field = [...overlay.querySelectorAll('input, textarea, [contenteditable="true"]')].find(el => {
    if (el instanceof HTMLInputElement && ['button', 'checkbox', 'color', 'file', 'hidden', 'image', 'radio', 'range', 'reset', 'submit'].includes(el.type)) return false;
    return visible(el) && !el.disabled && !el.readOnly;
  });
  if (!field) return { field: null, findings };
  field.focus();
  const inset = Math.round(window.innerHeight * fraction);
  window.__auditKeyboard(inset);
  await new Promise(resolve => setTimeout(resolve, settleMs));
  const visibleBottom = window.innerHeight - inset;
  const box = field.getBoundingClientRect();
  const dialogBox = overlay.getBoundingClientRect();
  const published = document.documentElement.dataset.keyboardInset === 'true';
  if (box.top < -1 || box.bottom > visibleBottom + 1) {
    findings.push({ kind: 'keyboard-field-hidden', detail: `the focused field (${Math.round(box.top)}–${Math.round(box.bottom)}) is outside the visible area above the keyboard (0–${visibleBottom})` });
  }
  // A modal dialog must fit above the keyboard. A page-level editor is allowed to extend below it if it scrolls.
  if (overlay.matches('dialog[open]') && dialogBox.bottom > visibleBottom + 2) {
    findings.push({ kind: 'keyboard-dialog-under', detail: `the dialog ends at ${Math.round(dialogBox.bottom)}, under the keyboard that starts at ${visibleBottom}` });
  }
  window.__auditKeyboard(0);
  field.blur();
  await new Promise(resolve => setTimeout(resolve, 150));
  return { field: (field.getAttribute('aria-label') || field.getAttribute('name') || field.id || field.tagName).slice(0, 40), inset, published, findings };
}

/** Presses Back once (the in-page step Android's Back button runs) and reports whether an overlay is still open. */
export async function pressBack({ settleMs = 400 } = {}) {
  const visible = (el) => { const rect = el.getBoundingClientRect(); return rect.width > 0 && rect.height > 0; };
  const count = () => [...document.querySelectorAll('dialog[open], [role="dialog"], [role="alertdialog"]')].filter(visible).length;
  const before = count();
  const hash = location.hash;
  const event = new MouseEvent('mouseup', { button: 3, bubbles: true, cancelable: true });
  window.dispatchEvent(event);
  await new Promise(resolve => setTimeout(resolve, settleMs));
  return { before, after: count(), handled: event.defaultPrevented, hashBefore: hash, hashAfter: location.hash };
}

/** Searches for text that matches nothing, then clears the search, in the view's own search field. */
export async function probeSearch({ settleMs = 600 } = {}) {
  const findings = [];
  const visible = (el) => { const rect = el.getBoundingClientRect(); return rect.width > 0 && rect.height > 0 && getComputedStyle(el).visibility !== 'hidden'; };
  const main = document.querySelector('main#dp-main-content') || document.body;
  // A combobox that searches its own suggestions (such as "Search or create a room") is a form field, not the view's search.
  const field = [...main.querySelectorAll('input[type="search"], [role="searchbox"], input[aria-label*="Search" i], input[placeholder*="Search" i]')]
    .find(el => visible(el) && !el.disabled && !el.readOnly && el.getAttribute('role') !== 'combobox' && !el.closest('dialog, [role="dialog"], [data-audit-create]'));
  if (!field) return { search: null, findings };
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  const write = (value) => { field.focus(); setter.call(field, value); field.dispatchEvent(new Event('input', { bubbles: true })); field.dispatchEvent(new Event('change', { bubbles: true })); };
  const text = () => (main.innerText || '').length;
  const original = field.value;
  const before = text();
  write('zqxj audit no match 4417');
  await new Promise(resolve => setTimeout(resolve, settleMs));
  const during = text();
  write(original);
  await new Promise(resolve => setTimeout(resolve, settleMs));
  const after = text();
  field.blur();
  // Clearing the search must bring the full content back (no stale, filtered results).
  if (during < before && after < before * 0.9) {
    findings.push({ kind: 'search-stale', detail: `after clearing the search the view shows ${after} characters of content, against ${before} before searching` });
  }
  return { search: (field.getAttribute('aria-label') || field.getAttribute('placeholder') || 'search').slice(0, 40), filtered: during < before, findings };
}

/** Active (not deleted) records in the planner database, read the way the application stores them. */
export async function countActiveRecords() {
  const name = localStorage.getItem('planaday.active-account-database') || 'dayplana-v2';
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open(name);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const request = db.transaction(['records'], 'readonly').objectStore('records').getAll();
      request.onsuccess = () => resolve(request.result.filter(record => !record.deletedAt).length);
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}

/**
 * Types a title into the open editor's first text field and presses its save button. A button that hands over to another
 * editor (such as "Start a blank recipe", which opens the recipe editor) is followed once, into that editor.
 *
 * An editor with an "Alarm time" field gets a time alarmHoursAhead hours from now, as the fixture's alarms do, so the
 * sample alarm cannot ring while the audit runs. The editor's default is 07:00, alarm creation offers no Undo, and a
 * ringing alarm opens a dialog that Back must not close: a run that crossed 07:00 measured that dialog in whichever
 * workflow was open at the time (interaction coverage, "Time-of-day dependence").
 */
export async function fillAndSave({ title, settleMs = 900, inline = false, alarmHoursAhead = 12 } = {}) {
  const visible = (el) => { const rect = el.getBoundingClientRect(); return rect.width > 0 && rect.height > 0 && getComputedStyle(el).visibility !== 'hidden'; };
  const nameOf = (el) => (el.getAttribute('aria-label') || el.textContent || '').trim().replace(/\s+/g, ' ');
  // Inline: the create form the audit marked in the page (see openCreateControl). It stays in place after saving.
  const marked = inline ? document.querySelector('[data-audit-create]') : null;
  const inlineForm = marked ? (marked.closest('form') || marked) : null;
  if (inline && !inlineForm) return { saved: false, reason: 'no editor' };
  const topOverlay = () => {
    if (inlineForm) return inlineForm;
    const overlays = [...document.querySelectorAll('dialog[open], [role="dialog"], [role="alertdialog"]')].filter(visible);
    return overlays[overlays.length - 1] || null;
  };
  let result = { saved: false, reason: 'no editor' };
  const steps = [];
  let alarm = null;
  const textFields = (root) => [...root.querySelectorAll('input:not([type]), input[type="text"], textarea')]
    .filter(el => visible(el) && !el.disabled && !el.readOnly && !el.closest('[role="combobox"], [role="listbox"]') && el.getAttribute('role') !== 'combobox');
  // A field the form marked invalid and that is still empty after a save (Learning's answer).
  const emptyInvalid = (root) => textFields(root).find(el => !el.value && el.getAttribute('aria-invalid') === 'true');
  for (let step = 0; step < 2; step += 1) {
    const overlay = topOverlay();
    if (!overlay) return step ? result : { saved: false, reason: 'no editor' };
    // After a message about an empty field in a form in the page, fill that field as a person would and save again.
    const field = step && inlineForm ? emptyInvalid(overlay) : textFields(overlay)[0];
    if (!field) return step ? result : { saved: false, reason: 'no text field' };
    const setter = Object.getOwnPropertyDescriptor(field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, 'value').set;
    field.focus();
    setter.call(field, title);
    field.dispatchEvent(new Event('input', { bubbles: true }));
    field.dispatchEvent(new Event('change', { bubbles: true }));
    const alarmField = [...overlay.querySelectorAll('input[type="time"]')]
      .find(el => visible(el) && !el.disabled && !el.readOnly && /^alarm time$/i.test((el.getAttribute('aria-label') || '').trim()));
    if (alarmField) {
      const at = new Date(Date.now() + alarmHoursAhead * 3600_000);
      const time = `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(alarmField, time);
      alarmField.dispatchEvent(new Event('input', { bubbles: true }));
      alarmField.dispatchEvent(new Event('change', { bubbles: true }));
      alarm = { time };
    }
    await new Promise(resolve => setTimeout(resolve, 200));
    // A controlled field that did not take the value shows its old one again.
    if (alarm && alarmField) alarm.applied = alarmField.value === alarm.time;
    const buttons = [...overlay.querySelectorAll('button')].filter(el => visible(el) && !el.disabled);
    const submit = buttons.find(el => el.type === 'submit' && !/^(cancel|close|delete|discard)\b/i.test(nameOf(el)))
      || buttons.find(el => /^\+?\s*(save|add|create|schedule|start|done|set|log|capture)\b/i.test(nameOf(el)));
    // A form in the page without a save button (a capture box) is submitted with Enter, as a person would.
    if (!submit && !inlineForm) return step ? result : { saved: false, reason: 'no save button', field: field.getAttribute('aria-label') || field.name || '' };
    const toastTexts = () => [...document.querySelectorAll('.dp-toast-stack .dp-toast')].map(el => (el.textContent || '').trim());
    const toastsBefore = new Set(toastTexts());
    const label = submit ? nameOf(submit).slice(0, 40) : 'Enter';
    steps.push(label);
    if (submit) submit.click();
    else {
      const enter = { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true };
      const accepted = field.dispatchEvent(new KeyboardEvent('keydown', enter));
      field.dispatchEvent(new KeyboardEvent('keyup', enter));
      if (accepted && field.form && field instanceof HTMLInputElement) field.form.requestSubmit();
    }
    await new Promise(resolve => setTimeout(resolve, settleMs));
    const stillOpen = overlay.isConnected && visible(overlay) && (overlay.tagName !== 'DIALOG' || overlay.open);
    const error = [...overlay.querySelectorAll('[role="alert"], [aria-invalid="true"], .dp-field-error')].filter(visible)
      .map(el => (el.textContent || el.getAttribute('aria-label') || 'invalid').trim().slice(0, 80)).find(Boolean) || null;
    // A new notification is an effect too: a form that updates an existing record (Diary's entry for the day) says so.
    const notice = toastTexts().find(text => text && !toastsBefore.has(text))?.slice(0, 80) || null;
    result = { submitted: steps.join(' › '), stillOpen: inlineForm ? false : stillOpen, error, notice, ...(inlineForm ? { inline: true } : {}), ...(step ? { completedField: field.getAttribute('aria-label') || field.name || '' } : {}), ...(alarm ? { alarm } : {}) };
    if (inlineForm) {
      if (!error || step || !emptyInvalid(overlay)) break;
      continue;
    }
    // Another editor took over: continue in it once.
    const next = topOverlay();
    if (!next || next === overlay || stillOpen || error) break;
  }
  return result;
}

/** Presses Undo on the newest notification that offers it. */
export async function undoLatest({ settleMs = 900 } = {}) {
  const buttons = [...document.querySelectorAll('.dp-toast-stack .dp-toast button')]
    .filter(el => /^undo\b/i.test((el.getAttribute('aria-label') || el.textContent || '').trim()) && !el.disabled && el.getBoundingClientRect().height > 0);
  const button = buttons[buttons.length - 1];
  if (!button) return { offered: false };
  const label = (button.getAttribute('aria-label') || '').slice(0, 80);
  button.click();
  await new Promise(resolve => setTimeout(resolve, settleMs));
  return { offered: true, label };
}

// ---------------------------------------------------------------------------------------------------------------------
// Prompt 2.4.1A2 (interaction audit reliability supplement): fixture cleanup, a controlled clock and a deliberately
// ringing alarm. The functions below run in the page, like the probes above; the audit passes every value they need.

/** Records, drafts, settings and local storage entries the audit left behind (read-only; the application keeps running). */
export async function auditSampleState({ markers, visible = false } = {}) {
  const has = value => { const text = typeof value === 'string' ? value : JSON.stringify(value) ?? ''; return markers.some(marker => text.includes(marker)); };
  const name = localStorage.getItem('planaday.active-account-database') || 'dayplana-v2';
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open(name);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  const read = store => (db.objectStoreNames.contains(store)
    ? new Promise((resolve, reject) => { const r = db.transaction([store], 'readonly').objectStore(store).getAll(); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); })
    : Promise.resolve([]));
  try {
    const records = (await read('records')).filter(record => !record.deletedAt && has(record))
      .map(record => ({ id: record.id, type: record.type, title: String(record.title ?? '').slice(0, 80), status: record.status ?? null }));
    const drafts = (await read('drafts')).filter(has).length;
    const settings = (await read('settings')).filter(has).map(row => row.id);
    const storage = Object.keys(localStorage).filter(key => has(localStorage.getItem(key) ?? ''));
    // Rendered text in the browser; jsdom (the unit tests) has no innerText, only textContent.
    const screen = document.body ? (document.body.innerText ?? document.body.textContent ?? '') : '';
    const text = visible ? markers.find(marker => screen.includes(marker)) ?? null : null;
    return { records, drafts, settings, storage, visible: text };
  } finally {
    db.close();
  }
}

/**
 * Removes what the audit created from the isolated profile's database, on a same-origin page where the application is
 * not running (it would write its own state back when it unloads). A record the fixture had (Diary's entry for the day,
 * which the audit updates) gets its fixture version back; any other record that carries a marker is deleted, with the
 * drafts, outbox, undo and redo entries, revisions, search entries and time ledger entries that refer to it.
 */
export async function sweepAuditSamples({ markers, originals = [] } = {}) {
  const has = value => { const text = JSON.stringify(value) ?? ''; return markers.some(marker => text.includes(marker)); };
  const name = localStorage.getItem('planaday.active-account-database') || 'dayplana-v2';
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open(name);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  const byId = new Map(originals.map(record => [record.id, record]));
  const removed = [];
  const restored = [];
  const related = {};
  const entries = store => new Promise((resolve, reject) => {
    const out = [];
    const request = db.transaction([store], 'readonly').objectStore(store).openCursor();
    request.onsuccess = () => { const cursor = request.result; if (!cursor) { resolve(out); return; } out.push({ key: cursor.primaryKey, value: cursor.value }); cursor.continue(); };
    request.onerror = () => reject(request.error);
  });
  const write = (store, run) => new Promise((resolve, reject) => {
    const tx = db.transaction([store], 'readwrite');
    run(tx.objectStore(store));
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  try {
    const ids = new Set();
    const records = (await entries('records')).filter(entry => has(entry.value));
    await write('records', store => {
      for (const { key, value } of records) {
        const original = byId.get(value.id);
        if (original) { store.put(original); restored.push(`${value.type}:${String(value.title ?? '').slice(0, 60)}`); }
        else { store.delete(key); removed.push(`${value.type}:${String(value.title ?? '').slice(0, 60)}`); }
        ids.add(value.id);
      }
    });
    for (const storeName of [...db.objectStoreNames]) {
      if (storeName === 'records' || storeName === 'settings' || storeName === 'blobs') continue;
      const stale = (await entries(storeName)).filter(({ value }) => has(value)
        || [value?.recordId, value?.linkedRecordId].some(id => typeof id === 'string' && ids.has(id)));
      if (!stale.length) continue;
      await write(storeName, store => { for (const { key } of stale) store.delete(key); });
      related[storeName] = stale.length;
    }
  } finally {
    db.close();
  }
  return { removed, restored, related };
}

/**
 * The audit's controlled clock: Date reads the real clock plus an offset, so time still runs at its real rate from a
 * chosen instant. The offset is `baseOffsetMs` (the audit's --clock) unless the tab's session storage holds another one
 * (the ringing stage moves the clock to just before a chosen minute). performance.now() and timers are unchanged.
 * It covers Date only: Intl formatting without a date, workers and the service worker keep the real clock.
 */
export const auditClockScript = (baseOffsetMs) => `(() => {
  if (Date.__auditClock) return;
  const RealDate = Date;
  const base = ${Number(baseOffsetMs) || 0};
  let stored = null;
  try { stored = sessionStorage.getItem('planaday-audit-clock-offset'); } catch {}
  const offset = stored !== null && Number.isFinite(Number(stored)) ? Number(stored) : base;
  function AuditDate(...args) {
    if (!new.target) return new RealDate(RealDate.now() + offset).toString();
    return args.length ? new RealDate(...args) : new RealDate(RealDate.now() + offset);
  }
  AuditDate.prototype = RealDate.prototype;
  AuditDate.now = () => RealDate.now() + offset;
  AuditDate.parse = RealDate.parse;
  AuditDate.UTC = RealDate.UTC;
  Object.defineProperty(AuditDate, '__auditClock', { value: { offset, base } });
  globalThis.Date = AuditDate;
})()`;

/**
 * Plants an alarm that rings at the next whole minute at least `leadMs` ahead on the controlled clock, and moves the
 * clock to `leadMs` before it for the next page load. Runs on the same-origin page where the application is not running.
 * The alarm copies a fixture alarm's record shape, with its own ID, title and time, no challenge and no volume ramp.
 */
export async function plantRingingAlarm({ id, title, leadMs = 12_000, maxRingMinutes } = {}) {
  const current = Date.__auditClock?.offset ?? 0;
  const realNow = Date.now() - current;
  const pageNow = Date.now();
  const target = Math.ceil((pageNow + leadMs + 1000) / 60_000) * 60_000;
  const offset = current + (target - leadMs - pageNow);
  const at = new Date(target);
  const time = `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`;
  const name = localStorage.getItem('planaday.active-account-database') || 'dayplana-v2';
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open(name);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    const alarms = await new Promise((resolve, reject) => {
      const request = db.transaction(['records'], 'readonly').objectStore('records').getAll();
      request.onsuccess = () => resolve(request.result.filter(record => record.type === 'alarm' && !record.deletedAt));
      request.onerror = () => reject(request.error);
    });
    const template = alarms[0];
    if (!template) throw new Error('the fixture has no alarm to copy');
    const nowIso = new Date(realNow + offset).toISOString();
    const record = {
      ...template, id, title, status: 'active', deletedAt: null, createdAt: nowIso, updatedAt: nowIso, rev: 1,
      payload: { ...template.payload, time, enabled: true, scheduleType: 'recurring', repeatDays: [0, 1, 2, 3, 4, 5, 6], scheduleDate: null,
        challenge: 'none', volumeRampSec: 0, skipNext: false, skippedOccurrences: [], unskippedOccurrences: [], notes: '',
        ...(maxRingMinutes === undefined ? {} : { volume: 5, ringingLimitV1: { minutes: maxRingMinutes, changedAtMs: target - leadMs } }) },
    };
    await new Promise((resolve, reject) => {
      const tx = db.transaction(['records'], 'readwrite');
      tx.objectStore('records').put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
  sessionStorage.setItem('planaday-audit-clock-offset', String(offset));
  return { time, target, offset, jumpMs: offset - current };
}

/** Observes actual elapsed expiry, then reads the exact missed occurrence from the planner's store. */
export async function observeAlarmExpiry({ id, title, target, timeoutMs = 72_000 }) {
  const began = performance.now();
  const isOpen = () => [...document.querySelectorAll('dialog[open], [role="dialog"], [role="alertdialog"]')]
    .some(node => node.getClientRects().length && node.textContent.includes(title));
  while (isOpen() && performance.now() - began < timeoutMs) await new Promise(resolve => setTimeout(resolve, 200));
  const elapsedMs = Math.round(performance.now() - began);
  const database = await new Promise((resolve, reject) => {
    const request = indexedDB.open(localStorage.getItem('planaday.active-account-database') || 'dayplana-v2');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    let record, missed;
    while (performance.now() - began < timeoutMs) {
      record = await new Promise((resolve, reject) => {
        const request = database.transaction('records', 'readonly').objectStore('records').get(id);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      missed = record?.payload?.missedOccurrencesV1?.filter(occurrence => occurrence.atMs === target);
      if (missed?.length) break;
      await new Promise(resolve => setTimeout(resolve, 200));
    }
    return { elapsedMs, open: isOpen(), retainedSeries: record?.payload?.enabled === true, missed: missed ?? [] };
  } finally { database.close(); }
}

/** Waits for the ringing dialog of the alarm titled `title` and describes it. */
export async function waitForRingingAlarm({ title, timeoutMs = 30_000, target } = {}) {
  const visible = (el) => { const rect = el.getBoundingClientRect(); return rect.width > 0 && rect.height > 0; };
  const started = performance.now();
  const find = () => [...document.querySelectorAll('dialog[open], [role="dialog"], [role="alertdialog"]')]
    .filter(visible).find(el => (el.textContent || '').includes(title));
  let dialog = find();
  while (!dialog && performance.now() - started < timeoutMs) {
    await new Promise(resolve => setTimeout(resolve, 250));
    dialog = find();
  }
  if (!dialog) return { rang: false, waitedMs: Math.round(performance.now() - started), clock: Date.now() };
  const heading = dialog.querySelector('h1, h2, h3, [id$="title"], .dp-modal-title');
  return {
    rang: true,
    waitedMs: Math.round(performance.now() - started),
    lateMs: typeof target === 'number' ? Date.now() - target : null,
    heading: (heading?.textContent || '').trim().slice(0, 80),
    role: dialog.getAttribute('role') || dialog.tagName.toLowerCase(),
    buttons: [...dialog.querySelectorAll('button')].filter(visible).map(el => (el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 40)),
  };
}

/** Whether the ringing dialog of `title` is still open. */
export function ringingAlarmOpen({ title } = {}) {
  const visible = (el) => { const rect = el.getBoundingClientRect(); return rect.width > 0 && rect.height > 0; };
  return [...document.querySelectorAll('dialog[open], [role="dialog"], [role="alertdialog"]')].filter(visible).some(el => (el.textContent || '').includes(title));
}

/** Presses the ringing dialog's Dismiss button, as the person would. */
export async function dismissRingingAlarm({ title, settleMs = 800 } = {}) {
  const visible = (el) => { const rect = el.getBoundingClientRect(); return rect.width > 0 && rect.height > 0; };
  const dialog = [...document.querySelectorAll('dialog[open], [role="dialog"], [role="alertdialog"]')].filter(visible).find(el => (el.textContent || '').includes(title));
  const button = dialog && [...dialog.querySelectorAll('button')].find(el => visible(el) && !el.disabled && /^\W*dismiss\b/i.test((el.textContent || '').trim()));
  if (!button) return { clicked: false };
  const label = (button.textContent || '').trim().slice(0, 40);
  button.click();
  await new Promise(resolve => setTimeout(resolve, settleMs));
  const still = [...document.querySelectorAll('dialog[open], [role="dialog"], [role="alertdialog"]')].filter(visible).some(el => (el.textContent || '').includes(title));
  return { clicked: true, label, stillOpen: still, hash: location.hash };
}
