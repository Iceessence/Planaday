import { isDeepStrictEqual } from 'node:util';
import { click, escape, fill, injectTaskFault, openCreate, present, reload, requireOutcome, rows, until } from './browser.mjs';

const TASK_FIELD = 'input[aria-label="New task title"]';
const TASK_SUBMIT = '#dp-task-add-form button[type=submit], button[form="dp-task-add-form"][type=submit]';

const businessFields = ({ rev, updatedAt, fieldUpdatedAt, deviceId, ...record }) => record;
const otherRecords = (records, id) => records.filter(record => record.id !== id);

async function taskJourney(cdp, f, record, fault, presentation) {
  const baseline = await rows(cdp, 'records');
  const original = baseline.filter(item => item.type === 'task');
  if (fault === 'task-called-wrong-action') {
    await cdp.eval(`document.addEventListener('click', event => {
      event.stopImmediatePropagation(); event.preventDefault();
      location.hash = '#view/notes';
    }, {capture:true,once:true})`);
  }
  await openCreate(cdp, 'tasks.create', TASK_FIELD);
  record('discoverable', { view: 'tasks', action: 'tasks.create' });
  await fill(cdp, TASK_FIELD, f.taskTitle, 'save');
  await fill(cdp, 'input[aria-label="Do Date"]', f.taskDate, 'save');
  if (fault === 'task-hidden-save') await cdp.eval(`document.querySelectorAll(${JSON.stringify(TASK_SUBMIT)}).forEach(control=>control.style.setProperty('display','none','important'))`);
  else if (fault) await injectTaskFault(cdp, fault, f.taskTitle);
  await click(cdp, TASK_SUBMIT, 'Add Task', 'save');

  if (fault === 'task-write-failure' || fault === 'task-false-success') {
    const feedback = await until(() => cdp.eval(`[...document.querySelectorAll('.dp-toast')].map(node=>node.textContent.trim()).find(text=>text.includes('Controlled write failure'))`), 'feedback', 'a failed write showed no error feedback');
    const success = await cdp.eval(`[...document.querySelectorAll('.dp-toast')].some(node=>node.textContent.includes('Task added'))`);
    requireOutcome(feedback && !success, 'feedback', 'a failed write said the task was added');
    const after = await rows(cdp, 'records', 'task');
    requireOutcome(isDeepStrictEqual(after, original), 'isolation', 'a failed transaction changed the task database');
    requireOutcome(await cdp.eval(`document.querySelector(${JSON.stringify(TASK_FIELD)})?.value`) === f.taskTitle, 'recovery', 'the failed form discarded the entered title');
    // A negative control must establish the write path really failed, even though the UI handled it correctly.
    requireOutcome(false, 'write-failure', 'the real write failed, the UI reported failure and the draft was retained');
  }

  const saved = await until(async () => (await rows(cdp, 'records', 'task')).find(task => task.title === f.taskTitle), 'save', 'the task was not persisted', 3000);
  requireOutcome(saved.doDate === f.taskDate && saved.status === 'active' && saved.payload.boardColumn === 'next', 'save', 'persisted date, status or board column is incorrect');
  record('save', { title: saved.title, date: saved.doDate, status: saved.status, column: saved.payload.boardColumn });
  record.identity('save', saved.id);
  const pending = (await rows(cdp, 'outbox')).filter(op => op.recordId === saved.id);
  requireOutcome(pending.length === 1 && pending[0].operation === 'upsert' && pending[0].record?.title === f.taskTitle, 'outbox', 'the exact task was not queued once');
  record('outbox', { count: pending.length, operation: pending[0].operation });
  record.identity('outbox', pending[0].recordId);
  requireOutcome(isDeepStrictEqual(otherRecords(await rows(cdp, 'records'), saved.id), baseline), 'isolation', 'an unrelated record changed or was added');
  record('isolation', { unchanged: original.length });

  await reload(cdp);
  await until(() => present(cdp, 'button,input[type=checkbox]', `Mark "${f.taskTitle}" complete`), 'reload', 'the saved task is absent from the reloaded task list');
  const reloaded = (await rows(cdp, 'records', 'task')).find(task => task.id === saved.id);
  requireOutcome(isDeepStrictEqual(reloaded, saved), 'reload', 'reload did not retain the saved record and its fields');
  record.identity('reload', reloaded.id);
  record('reload', { visible: true });
  if (presentation === 'phone') await click(cdp, 'button', `Open ${f.taskTitle}`, 'edit');
  await click(cdp, 'button', `Edit title for ${f.taskTitle}`, 'edit');
  await fill(cdp, `input[aria-label=${JSON.stringify(`Rename task ${f.taskTitle}`)}]`, f.updatedTitle, 'edit');
  await click(cdp, 'button', 'Save task title', 'edit');
  const edited = await until(async () => (await rows(cdp, 'records', 'task')).find(task => task.id === saved.id && task.title === f.updatedTitle), 'edit', 'the title edit did not survive in the record store');
  requireOutcome(isDeepStrictEqual(businessFields(edited), { ...businessFields(saved), title: f.updatedTitle }), 'edit', 'the edit changed more than the title');
  record.identity('edit', edited.id);
  record('edit', { sameIdentity: edited.id === saved.id, title: edited.title });

  await click(cdp, 'button', `Edit title for ${f.updatedTitle}`, 'cancel');
  await fill(cdp, `input[aria-label=${JSON.stringify(`Rename task ${f.updatedTitle}`)}]`, f.cancelledTitle, 'cancel');
  await click(cdp, 'button', 'Cancel renaming task', 'cancel');
  requireOutcome(isDeepStrictEqual((await rows(cdp, 'records', 'task')).find(task => task.id === saved.id), edited), 'cancel', 'cancelling modified the stored task');
  record('cancel', { title: edited.title });

  if (presentation === 'phone') await escape(cdp);
  await click(cdp, 'button,input[type=checkbox]', `Mark "${f.updatedTitle}" complete`, 'complete');
  const finished = await until(async () => (await rows(cdp, 'records', 'task')).find(task => task.id === saved.id && task.status === 'done'), 'complete', 'the selected task was not stored as complete');
  record.identity('complete', finished.id);
  record('complete', { status: finished.status });
  if (fault === 'task-undo-wrong-record') await injectTaskFault(cdp, fault, f.updatedTitle);
  await click(cdp, 'button[aria-label="Undo: Task completed"]', null, 'undo');
  const restored = await until(async () => (await rows(cdp, 'records', 'task')).find(task => task.id === saved.id && task.status === 'active'), 'undo', 'Undo did not restore the selected task');
  requireOutcome(restored.title === f.updatedTitle && isDeepStrictEqual(otherRecords(await rows(cdp, 'records', 'task'), saved.id), original), 'undo', 'Undo restored the wrong task or altered an unrelated task');
  record.identity('undo', restored.id);
  record('undo', { status: restored.status, sameIdentity: restored.id === saved.id });
  record.isolation(baseline, otherRecords(await rows(cdp, 'records'), saved.id));

  const search = 'input[placeholder^="Search tasks"], input[aria-label="Search tasks"]';
  if (!await present(cdp, search)) await click(cdp, 'button', 'Search tasks', 'search');
  await fill(cdp, search, f.updatedTitle, 'search');
  const matchingControls = await until(async () => {
    const labels = await cdp.eval(`[...document.querySelectorAll('main button[aria-label],main input[type=checkbox][aria-label]')]
      .filter(control => control.getClientRects().length).map(control => control.getAttribute('aria-label'))
      .filter(label => /^Mark ".*" complete$/.test(label))`);
    return isDeepStrictEqual(labels, [`Mark "${f.updatedTitle}" complete`]) ? labels : null;
  }, 'search', 'the query did not narrow the visible task records to the expected title');
  record('search', { matches: matchingControls.length });
}

async function choreJourney(cdp, f, record, fault) {
  const baseline = await rows(cdp, 'records');
  const original = baseline.filter(item => item.type === 'chore');
  const chore = original.find(item => item.title === f.choreTitle);
  requireOutcome(chore?.payload.nextDueDate === f.choreDate, 'fixture', 'the snooze fixture is missing');
  await click(cdp, `[data-testid="chore-quick-snooze-${chore.id}"]`, null, 'due-date');
  const snoozed = await until(async () => (await rows(cdp, 'records', 'chore')).find(item => item.id === chore.id && item.payload.snoozedUntil === f.snoozedDate), 'due-date', 'the independently expected snooze date was not stored');
  for (const key of ['nextDueDate', 'intervalValue', 'intervalUnit']) {
    requireOutcome(snoozed.payload[key] === chore.payload[key], 'due-date', `${key} changed while snoozing`);
  }
  record.identity('selected', chore.id);
  record.identity('due-date', snoozed.id);
  record('due-date', { date: snoozed.payload.snoozedUntil, recurrenceDate: snoozed.payload.nextDueDate });
  await click(cdp, 'button[aria-label^="Undo: Snoozed"]', null, 'undo');
  const undone = await until(async () => (await rows(cdp, 'records', 'chore')).find(item => item.id === chore.id && !item.payload.snoozedUntil), 'undo', 'Undo did not clear the target snooze');
  requireOutcome(isDeepStrictEqual(otherRecords(await rows(cdp, 'records', 'chore'), chore.id), otherRecords(original, chore.id)), 'undo', 'Undo changed a different chore');
  record('undo', { sameIdentity: true });
  record.identity('undo', undone.id);
  const button = `[data-testid="chore-quick-snooze-${chore.id}"]`;
  await click(cdp, button, null, 'reload');
  await until(async () => (await rows(cdp, 'records', 'chore')).some(item => item.id === chore.id && item.payload.snoozedUntil === f.snoozedDate), 'reload', 'the second snooze did not save');
  await reload(cdp);
  const reloaded = (await rows(cdp, 'records', 'chore')).find(item => item.id === chore.id);
  requireOutcome(reloaded?.payload.snoozedUntil === f.snoozedDate, 'reload', 'the snooze was lost across reload');
  record.identity('reload', reloaded.id);
  record('reload', { date: reloaded.payload.snoozedUntil });

  await cdp.eval(`(() => {
    const create = URL.createObjectURL.bind(URL);
    URL.createObjectURL = blob => {
      if (!blob.type.startsWith('text/csv')) return create(blob);
      const output = ${fault === 'chores-empty-export'} ? new Blob([], {type: blob.type}) : blob;
      window.__qualityCsv = output.text();
      return create(output);
    };
  })()`);
  await click(cdp, 'button', 'CSV', 'export');
  const payload = await until(() => cdp.eval(`window.__qualityCsv ? window.__qualityCsv.then(text => ({text})) : null`), 'export', 'no CSV payload was emitted');
  const [heading, ...lines] = payload.text.trim().split(/\r?\n/);
  requireOutcome(heading === 'Title,Room,Mode,IntervalValue,IntervalUnit,IntervalDays,SnoozePreference,LastCompleted,NextDue,TotalCompletions'
    && lines.length === original.length && lines.some(line => line.includes(f.choreTitle) && line.includes(f.choreDate)), 'export', 'CSV content does not describe the stored chores');
  record('export', { rows: lines.length, containsSeed: true });
  record.isolation(otherRecords(baseline, chore.id), otherRecords(await rows(cdp, 'records'), chore.id));
}

export const journeys = {
  'tasks.create-and-recover': taskJourney,
  'chores.snooze-and-recover': choreJourney,
};
