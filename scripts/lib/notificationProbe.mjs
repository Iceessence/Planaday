// Prompt 2.4.1A4 (D-A4-001, owner authorization of December 9, 2026): in-app notification probes for the interaction
// audit (scripts/interaction-audit.mjs).
//
// The audit's view probes count anything that covers the lowest control at the end of a scroll, a notification
// included; that stays. What changed is where notifications come from. The sample data no longer produces any during a
// run (scripts/lib/auditSchedule.ts), so every notification an ordinary view probe sees is unexpected and is a finding
// of its own, wherever it appears (NOTIFICATION_RECORDER keeps a ledger of every notification shown). After each
// interaction workflow the notifications it produced are dismissed and the stack is checked empty. Notifications are
// tested on purpose instead, in the notification stage: reminders, a timer, a ringing alarm, coalesced completions with
// Undo, an error, notifications close together, over an editor with the keyboard up. probeNotifications checks each one
// as it shows. selfTestNotificationChecks proves on every run that a notification placed over a control is still seen.
//
// Each exported function is serialized into the page, so it must not use anything outside its own body.

/** The session storage key of the notification ledger (it survives the audit's restarts of the application). */
export const NOTIFICATION_LEDGER_KEY = 'planaday-audit-notifications';

/** Installed before the application starts: records every notification shown, and every change of its text. */
export const NOTIFICATION_RECORDER = `(() => {
  if (window.__auditNotificationRecorder) return;
  window.__auditNotificationRecorder = true;
  const KEY = ${JSON.stringify(NOTIFICATION_LEDGER_KEY)};
  const seen = new WeakMap();
  const save = (entry) => {
    try {
      const list = JSON.parse(sessionStorage.getItem(KEY) || '[]');
      list.push(entry);
      sessionStorage.setItem(KEY, JSON.stringify(list.slice(-300)));
    } catch {}
  };
  const scan = () => {
    for (const toast of document.querySelectorAll('.dp-toast-stack .dp-toast')) {
      const live = toast.querySelector('[role="status"], [role="alert"]');
      const text = ((live || toast).textContent || '').trim().replace(/\\s+/g, ' ');
      if (seen.get(toast) === text) continue;
      seen.set(toast, text);
      save({ text: text.slice(0, 160), priority: toast.getAttribute('data-priority') || '', tone: toast.getAttribute('data-tone') || '',
        at: Date.now(), hash: location.hash });
    }
  };
  try { new MutationObserver(scan).observe(document, { childList: true, subtree: true, characterData: true }); } catch {}
})()`;

/** Returns the notifications recorded since the last call, and clears the ledger. */
export function takeNotifications() {
  const key = 'planaday-audit-notifications';
  let list = [];
  try { list = JSON.parse(sessionStorage.getItem(key) || '[]'); sessionStorage.removeItem(key); } catch { list = []; }
  return list;
}

/**
 * A reminder, alarm, timer or chore notification comes only from a time-sensitive record (notifyUser in
 * src/core/AppContext.tsx prefixes it with 🔔, or 🌙 in quiet hours). An interaction workflow never produces one.
 */
export function isTimedNotification(text) {
  return /^\s*(🔔|🌙)/u.test(String(text ?? ''));
}

/** The notifications on screen now. */
export function notificationsOnScreen() {
  return [...document.querySelectorAll('.dp-toast-stack .dp-toast')].filter(el => {
    const box = el.getBoundingClientRect();
    return box.width > 0 && box.height > 0 && getComputedStyle(el).visibility !== 'hidden';
  }).map(el => ({
    text: ((el.querySelector('[role="status"], [role="alert"]') || el).textContent || '').trim().replace(/\s+/g, ' ').slice(0, 160),
    priority: el.getAttribute('data-priority') || '', tone: el.getAttribute('data-tone') || '',
  }));
}

/**
 * Dismisses every notification on screen with its own ✕, as a person would, until none is left (a dismissed one can
 * let a queued one in). Reports what it dismissed and what was still there after `timeoutMs`.
 */
export async function settleNotifications({ timeoutMs = 12_000, quietMs = 500 } = {}) {
  const shown = () => [...document.querySelectorAll('.dp-toast-stack .dp-toast')].filter(el => el.getBoundingClientRect().height > 0);
  const textOf = el => ((el.querySelector('[role="status"], [role="alert"]') || el).textContent || '').trim().replace(/\s+/g, ' ').slice(0, 120);
  const dismissed = [];
  const stuck = new Map();
  const start = performance.now();
  let quietSince = null;
  while (performance.now() - start < timeoutMs) {
    const toasts = shown();
    if (!toasts.length) {
      quietSince ??= performance.now();
      if (performance.now() - quietSince >= quietMs) return { dismissed, remaining: [], stuck: [...stuck.keys()] };
      await new Promise(resolve => setTimeout(resolve, 100));
      continue;
    }
    quietSince = null;
    for (const toast of toasts) {
      const text = textOf(toast);
      const button = toast.querySelector('.dp-toast-dismiss');
      if (!button) { stuck.set(text, 'no dismiss button'); continue; }
      button.click();
      dismissed.push(text);
    }
    await new Promise(resolve => setTimeout(resolve, 200));
    for (const toast of toasts) if (toast.isConnected && toast.getBoundingClientRect().height > 0) stuck.set(textOf(toast), 'still shown after its dismiss button');
  }
  return { dismissed, remaining: shown().map(textOf), stuck: [...stuck.keys()] };
}

/**
 * Checks the notifications on screen: how many show at once (Phone: one routine or undo notification and one alert;
 * elsewhere two), that each is announced and has a labelled dismiss button, that its own buttons are reachable, and
 * that it does not cover a control people need while it shows: a floating button, the navigation, the mini player,
 * the Time Suite bar, the top bar or any other control pinned to the window, the actions of an open dialog or sheet, or
 * the field being typed in. A notification over scrolled content is reported as temporary, not as a finding, when its own ✕ is
 * reachable: the content is reachable again after dismissing it, and it leaves by itself within nine seconds.
 */
export function probeNotifications() {
  const findings = [];
  let checks = 0;
  const visible = (el) => {
    const box = el.getBoundingClientRect();
    if (box.width < 1 || box.height < 1) return false;
    const style = getComputedStyle(el);
    return style.visibility !== 'hidden' && style.display !== 'none';
  };
  const describe = (el) => {
    const label = (el.getAttribute('aria-label') || el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 40);
    const cls = String(el.className || '').split(' ').filter(Boolean)[0];
    return `${el.tagName.toLowerCase()}${cls ? `.${cls}` : ''}${label ? ` "${label}"` : ''}`;
  };
  const textOf = el => ((el.querySelector('[role="status"], [role="alert"]') || el).textContent || '').trim().replace(/\s+/g, ' ').slice(0, 120);
  const toasts = [...document.querySelectorAll('.dp-toast-stack .dp-toast')].filter(visible);
  const notifications = toasts.map(el => ({ text: textOf(el), priority: el.getAttribute('data-priority') || '', tone: el.getAttribute('data-tone') || '' }));
  if (!toasts.length) return { notifications, checks, findings, temporary: [] };
  // How many at once.
  const phone = document.documentElement.dataset.presentation === 'phone';
  const standard = notifications.filter(n => n.priority === 'routine' || n.priority === 'action').length;
  checks += 1;
  if (notifications.length > 2 || (phone && standard > 1)) {
    findings.push({ kind: 'notifications-unbounded', detail: `${notifications.length} notifications at once (${standard} routine or undo) in the ${document.documentElement.dataset.presentation || 'unknown'} presentation` });
  }
  const width = window.innerWidth;
  const height = window.innerHeight;
  for (const toast of toasts) {
    const text = textOf(toast);
    const box = toast.getBoundingClientRect();
    // Announced, with a labelled way to dismiss it.
    checks += 1;
    const live = toast.querySelector('[role="status"], [role="alert"]');
    if (!live || live.getAttribute('aria-atomic') !== 'true') findings.push({ kind: 'notification-not-announced', detail: `"${text}" has no atomic status or alert region` });
    else if (toast.getAttribute('data-tone') === 'danger' && live.getAttribute('role') !== 'alert') findings.push({ kind: 'notification-not-announced', detail: `the error "${text}" is not announced as an alert` });
    const dismiss = toast.querySelector('.dp-toast-dismiss');
    checks += 1;
    if (!dismiss || !/^dismiss notification/i.test(dismiss.getAttribute('aria-label') || '')) findings.push({ kind: 'notification-no-dismiss', detail: `"${text}" has no labelled dismiss button` });
    // On screen, and its own buttons are the element under their centre (nothing covers them).
    checks += 1;
    if (box.left < -1 || box.top < -1 || box.right > width + 1 || box.bottom > height + 1) findings.push({ kind: 'notification-offscreen', detail: `"${text}" spans ${Math.round(box.left)},${Math.round(box.top)}–${Math.round(box.right)},${Math.round(box.bottom)} of ${width}×${height}` });
    for (const button of toast.querySelectorAll('button')) {
      if (!visible(button)) continue;
      const b = button.getBoundingClientRect();
      const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
      checks += 1;
      if (!hit || !(button === hit || button.contains(hit))) findings.push({ kind: 'notification-control-covered', detail: `${describe(button)} of "${text}" is covered by ${hit ? describe(hit) : 'nothing on screen'}` });
    }
  }
  // Controls that must stay usable while a notification shows.
  const protectedControls = new Set();
  const interactive = 'button, a[href], input:not([type="hidden"]), select, textarea, [role="button"], [role="tab"], [role="switch"], [role="link"]';
  // Pinned: fixed to the window, or a sticky part of the shell outside the page content (the top bar, the Time Suite
  // bar, the navigation, the mini player). A sticky header or column inside the page scrolls with the page's own
  // content area, so a notification over it is temporary like one over any other content.
  const main = document.querySelector('main#dp-main-content');
  const pinned = (el) => {
    for (let node = el; node && node !== document.body; node = node.parentElement) {
      if (node.matches('.dp-toast-stack')) return false;
      const position = getComputedStyle(node).position;
      if (position === 'fixed') return true;
      if (position === 'sticky' && !(main && main.contains(node))) return true;
    }
    return false;
  };
  const dialogs = [...document.querySelectorAll('dialog[open], [role="dialog"], [role="alertdialog"]')].filter(visible);
  const topDialog = dialogs[dialogs.length - 1] || null;
  if (topDialog) {
    // The notifications move into an open modal dialog (D-A4-003); their own buttons are checked above.
    for (const el of topDialog.querySelectorAll(interactive)) if (visible(el) && !el.closest('.dp-toast-stack')) protectedControls.add(el);
  } else {
    for (const el of document.querySelectorAll(interactive)) if (visible(el) && pinned(el)) protectedControls.add(el);
  }
  const active = document.activeElement;
  if (active && active !== document.body && !active.closest('.dp-toast-stack') && active.matches('input, textarea, [contenteditable="true"]')) protectedControls.add(active);
  const temporary = [];
  const overlap = (a, b) => ({ left: Math.max(a.left, b.left), right: Math.min(a.right, b.right), top: Math.max(a.top, b.top), bottom: Math.min(a.bottom, b.bottom) });
  for (const el of protectedControls) {
    const box = el.getBoundingClientRect();
    if (box.bottom < 0 || box.top > height || box.right < 0 || box.left > width) continue;
    checks += 1;
    for (const toast of toasts) {
      const o = overlap(box, toast.getBoundingClientRect());
      if (o.right - o.left < 4 || o.bottom - o.top < 4) continue;
      const hit = document.elementFromPoint((o.left + o.right) / 2, (o.top + o.bottom) / 2);
      if (hit && hit.closest('.dp-toast-stack')) {
        const kind = el === active ? 'notification-covers-input' : topDialog ? 'notification-covers-dialog-action' : 'notification-covers-control';
        findings.push({ kind, detail: `the notification "${textOf(toast)}" covers ${describe(el)} at ${Math.round(o.left)},${Math.round(o.top)}` });
        break;
      }
    }
  }
  // Scrolled content under a notification: temporary, while the notification's own ✕ is reachable (checked above).
  if (!topDialog) {
    for (const el of document.querySelectorAll(`main ${interactive.split(', ').join(', main ')}`)) {
      if (protectedControls.has(el) || !visible(el)) continue;
      const box = el.getBoundingClientRect();
      for (const toast of toasts) {
        const o = overlap(box, toast.getBoundingClientRect());
        if (o.right - o.left < 4 || o.bottom - o.top < 4) continue;
        const hit = document.elementFromPoint((o.left + o.right) / 2, (o.top + o.bottom) / 2);
        if (hit && hit.closest('.dp-toast-stack')) { temporary.push(describe(el)); break; }
      }
      if (temporary.length >= 6) break;
    }
  }
  return { notifications, checks, findings, temporary, dialog: topDialog ? (topDialog.getAttribute('aria-label') || topDialog.tagName.toLowerCase()) : null };
}

/** Waits until a notification whose text matches `pattern` (a regular expression source) shows. */
export async function waitForNotification({ pattern, timeoutMs = 20_000 } = {}) {
  const re = new RegExp(pattern, 'iu');
  const start = performance.now();
  for (;;) {
    const toast = [...document.querySelectorAll('.dp-toast-stack .dp-toast')].find(el => el.getBoundingClientRect().height > 0 && re.test(el.textContent || ''));
    if (toast) return { shown: true, waitedMs: Math.round(performance.now() - start), text: (toast.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 160), priority: toast.getAttribute('data-priority') || '', tone: toast.getAttribute('data-tone') || '' };
    if (performance.now() - start > timeoutMs) return { shown: false, waitedMs: Math.round(performance.now() - start) };
    await new Promise(resolve => setTimeout(resolve, 100));
  }
}

/** Presses the ✕ of the notification matching `pattern` and reports whether it left. */
export async function dismissNotification({ pattern, settleMs = 300 } = {}) {
  const re = new RegExp(pattern, 'iu');
  const toast = [...document.querySelectorAll('.dp-toast-stack .dp-toast')].find(el => el.getBoundingClientRect().height > 0 && re.test(el.textContent || ''));
  if (!toast) return { found: false };
  const button = toast.querySelector('.dp-toast-dismiss');
  if (!button) return { found: true, clicked: false };
  button.click();
  await new Promise(resolve => setTimeout(resolve, settleMs));
  return { found: true, clicked: true, gone: !toast.isConnected || toast.getBoundingClientRect().height === 0 };
}

/** Waits for the notification matching `pattern` to leave by itself (nothing points at or focuses it). */
export async function waitForNotificationToLeave({ pattern, timeoutMs = 11_000 } = {}) {
  const re = new RegExp(pattern, 'iu');
  const start = performance.now();
  for (;;) {
    const there = [...document.querySelectorAll('.dp-toast-stack .dp-toast')].some(el => el.getBoundingClientRect().height > 0 && re.test(el.textContent || ''));
    if (!there) return { left: true, afterMs: Math.round(performance.now() - start) };
    if (performance.now() - start > timeoutMs) return { left: false, afterMs: Math.round(performance.now() - start) };
    await new Promise(resolve => setTimeout(resolve, 100));
  }
}

/**
 * Completes `count` tasks on screen in quick succession, as a person tapping their check boxes would, and returns the
 * titles. Only tasks that are not done are taken.
 */
export async function completeTasks({ count = 3, gapMs = 150 } = {}) {
  // Rendered (a check box styled by its label can have no size of its own); scrolled into view before it is pressed.
  const visible = (el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden' && !el.closest('[hidden], [aria-hidden="true"]');
  const titles = [];
  const controls = [];
  const root = document.querySelector('main#dp-main-content') || document;
  for (const el of root.querySelectorAll('[aria-label^="Mark \\""]')) {
    const match = /^Mark "(.+)" complete$/.exec(el.getAttribute('aria-label') || '');
    if (!match || titles.includes(match[1]) || !visible(el) || el.disabled) continue;
    titles.push(match[1]);
    controls.push(el);
    if (titles.length >= count) break;
  }
  for (const el of controls) {
    el.scrollIntoView({ block: 'center' });
    el.click();
    await new Promise(resolve => setTimeout(resolve, gapMs));
  }
  return { titles };
}

/** Which of `titles` are shown as done (their control offers "Mark … incomplete") and which as not done. */
export function taskStates({ titles = [] } = {}) {
  const labels = [...document.querySelectorAll('[aria-label^="Mark \\""]')].map(el => el.getAttribute('aria-label') || '');
  return titles.map(title => ({ title, done: labels.includes(`Mark "${title}" incomplete`), open: labels.includes(`Mark "${title}" complete`) }));
}

/** Presses Undo on the notification matching `pattern`. */
export async function undoNotification({ pattern, settleMs = 900 } = {}) {
  const re = new RegExp(pattern, 'iu');
  const toast = [...document.querySelectorAll('.dp-toast-stack .dp-toast')].find(el => el.getBoundingClientRect().height > 0 && re.test(el.textContent || ''));
  const button = toast && [...toast.querySelectorAll('button')].find(el => /^undo\b/i.test((el.getAttribute('aria-label') || el.textContent || '').trim()) && !el.disabled);
  if (!button) return { offered: false };
  button.click();
  await new Promise(resolve => setTimeout(resolve, settleMs));
  return { offered: true, label: (button.getAttribute('aria-label') || '').slice(0, 100) };
}

/** Gives the layout profile import a file that is not a layout profile, as a person choosing the wrong file would. */
export async function importMalformedLayout({ settleMs = 600 } = {}) {
  const input = [...document.querySelectorAll('input[type="file"]')].find(el => /json/.test(el.getAttribute('accept') || ''));
  if (!input) return { found: false };
  const transfer = new DataTransfer();
  transfer.items.add(new File(['{ "this is": "not a layout profile"'], 'audit-not-a-layout.json', { type: 'application/json' }));
  input.files = transfer.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
  await new Promise(resolve => setTimeout(resolve, settleMs));
  return { found: true };
}

/**
 * The checks' own negative control, run with a notification on screen. It places the notification stack over a
 * pinned control (a floating button, the navigation or another pinned bar) and requires probeNotifications to report
 * it; then it makes the notification cover the whole window and requires `bottomCheck` (the audit passes the view
 * probe's result) to be possible: the caller runs the view probe in between. Returns what it placed.
 */
export function placeNotificationOver({ mode } = {}) {
  const stack = document.querySelector('.dp-toast-stack');
  const style = document.getElementById('audit-notification-self-test') || document.createElement('style');
  style.id = 'audit-notification-self-test';
  if (mode === 'clear') { style.remove(); return { placed: 'none' }; }
  if (!stack) return { placed: null };
  if (mode === 'cover') {
    style.textContent = '.dp-toast-stack { inset: 0 !important; max-width: none !important; width: 100vw !important; height: 100vh !important; }'
      + ' .dp-toast-stack .dp-toast { height: 100vh !important; }';
    document.head.appendChild(style);
    return { placed: 'window' };
  }
  const visible = (el) => { const box = el.getBoundingClientRect(); return box.width > 8 && box.height > 8 && box.top >= 0 && box.bottom <= window.innerHeight - 2 && box.left >= 0 && box.right <= window.innerWidth && getComputedStyle(el).visibility !== 'hidden'; };
  // The same pinned controls probeNotifications protects (a fixed or sticky ancestor), the lowest first: the floating
  // button, the navigation, the mini player or the Time Suite bar where there is one, else the top bar.
  const main = document.querySelector('main#dp-main-content');
  const pinned = (el) => {
    for (let node = el; node && node !== document.body; node = node.parentElement) {
      if (node.matches('.dp-toast-stack, dialog')) return false;
      const position = getComputedStyle(node).position;
      if (position === 'fixed') return true;
      if (position === 'sticky' && !(main && main.contains(node))) return true;
    }
    return false;
  };
  const target = [...document.querySelectorAll('button, a[href], [role="button"], [role="tab"]')].filter(el => visible(el) && pinned(el))
    .sort((x, y) => y.getBoundingClientRect().bottom - x.getBoundingClientRect().bottom)[0] || null;
  if (!target) return { placed: null };
  const box = target.getBoundingClientRect();
  style.textContent = `.dp-toast-stack { inset: auto !important; left: ${Math.max(0, Math.round(box.left - 4))}px !important; top: ${Math.max(0, Math.round(box.top - 4))}px !important; max-width: none !important; }`
    + ` .dp-toast-stack .dp-toast { min-width: ${Math.round(box.width + 8)}px !important; min-height: ${Math.round(box.height + 8)}px !important; }`;
  document.head.appendChild(style);
  const label = (target.getAttribute('aria-label') || target.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 40);
  return { placed: `${target.tagName.toLowerCase()}.${String(target.className || '').split(' ')[0]} "${label}"` };
}

/** Pauses (focus) or resumes (blur) the expiry of the notification matching `pattern`, as a keyboard user would. */
export function holdNotification({ pattern, hold = true } = {}) {
  const re = new RegExp(pattern, 'iu');
  const toast = [...document.querySelectorAll('.dp-toast-stack .dp-toast')].find(el => re.test(el.textContent || ''));
  const button = toast?.querySelector('.dp-toast-dismiss');
  if (!button) return false;
  if (hold) button.focus(); else button.blur();
  return true;
}

/** The marker on every record the notification stage plants. */
export const NOTIFICATION_MARKER = 'Audit notification';

/**
 * Plants the notification stage's sources and moves this tab's controlled clock to `leadMs` before the first whole
 * minute at least `leadMs` ahead (T). Runs on the same-origin page where the application is not running. At T: an
 * alarm rings, a calendar event's 15-minute reminder and a chore's own reminder come due, and two seconds later a
 * running timer finishes. At T + 1 minute a second event's reminder comes due, for the editor and keyboard check. Each
 * record copies a fixture record's shape with its own ID and a title carrying the marker.
 */
export async function plantNotificationSources({ marker = 'Audit notification', leadMs = 8_000 } = {}) {
  const current = Date.__auditClock?.offset ?? 0;
  const realNow = Date.now() - current;
  const pageNow = Date.now();
  // A wall-clock time names one instant except in the hour the clocks repeat (an event at 01:15 that night is the first
  // 01:15). If the audit's clock is in that hour, the target moves past it, so every planted time means what it says.
  const exact = ms => { const d = new Date(ms); return new Date(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes()).getTime() === Math.floor(ms / 60_000) * 60_000; };
  let target = Math.ceil((pageNow + leadMs + 1000) / 60_000) * 60_000;
  for (let step = 0; step < 180 && ![0, 60_000, 15 * 60_000, 16 * 60_000].every(delta => exact(target + delta)); step += 1) target += 60_000;
  const offset = current + (target - leadMs - pageNow);
  const pad = n => String(n).padStart(2, '0');
  const hhmm = ms => { const d = new Date(ms); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
  const day = ms => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
  // A reminder 15 minutes before the event. Near midnight the event starts on the next day and its reminder still comes
  // on the evening before, as a person's would (5.1.12, D-A4-006: before, such a reminder never came).
  const reminderAt = (ms) => {
    const start = ms + 15 * 60_000;
    const end = Math.max(start, Math.min(start + 30 * 60_000, new Date(start).setHours(23, 59, 0, 0)));
    return { startDate: day(start), endDate: day(start), startTime: hhmm(start), endTime: hhmm(end), remindersMin: [15] };
  };
  const name = localStorage.getItem('planaday.active-account-database') || 'dayplana-v2';
  const db = await new Promise((resolve, reject) => { const r = indexedDB.open(name); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
  const titles = { alarm: `${marker} alarm`, event: `${marker} event`, chore: `${marker} chore`, timer: `${marker} timer`, sheet: `${marker} sheet event` };
  try {
    const all = await new Promise((resolve, reject) => { const r = db.transaction(['records'], 'readonly').objectStore('records').getAll(); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
    const template = type => all.find(record => record.type === type && !record.deletedAt && record.status === 'active' && (type !== 'event' || (!record.payload?.allDay && record.payload?.startTime)));
    const alarm = template('alarm');
    const event = template('event');
    const chore = template('chore');
    if (!alarm || !event || !chore) throw new Error('the fixture has no alarm, timed event or chore to copy');
    const nowIso = new Date(realNow + offset).toISOString();
    const base = (source, id, title, payload, extra = {}) => ({ ...source, id, title, status: 'active', deletedAt: null, createdAt: nowIso, updatedAt: nowIso, rev: 1, payload, ...extra });
    const records = [
      base(alarm, 'audit-notification-alarm', titles.alarm, { ...alarm.payload, time: hhmm(target), enabled: true, scheduleType: 'recurring', repeatDays: [0, 1, 2, 3, 4, 5, 6],
        scheduleDate: null, challenge: 'none', volumeRampSec: 0, skipNext: false, skippedOccurrences: [], unskippedOccurrences: [], notes: '' }),
      base(event, 'audit-notification-event', titles.event, { ...event.payload, ...reminderAt(target), notifyEnabled: true, location: '' }, { recurrence: null }),
      base(event, 'audit-notification-sheet-event', titles.sheet, { ...event.payload, ...reminderAt(target + 60_000), notifyEnabled: true, location: '' }, { recurrence: null }),
      base(chore, 'audit-notification-chore', titles.chore, { ...chore.payload, customReminderTime: hhmm(target), nextDueDate: day(target), paused: false, notifyEnabled: true, snoozedUntil: null }),
      base(alarm, 'audit-notification-timer', titles.timer, { durationSec: 60, targetEndMs: target + 2000, remainingSecWhenPaused: 60, kind: 'countdown', linkedRecordId: null,
        startedAtIso: new Date(target + 2000 - 60_000).toISOString() }, { type: 'timer', tags: [], links: [] }),
    ];
    await new Promise((resolve, reject) => {
      const tx = db.transaction(['records'], 'readwrite');
      for (const record of records) tx.objectStore('records').put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
  sessionStorage.setItem('planaday-audit-clock-offset', String(offset));
  return { target, time: hhmm(target), sheetTime: hhmm(target + 60_000), offset, titles };
}
