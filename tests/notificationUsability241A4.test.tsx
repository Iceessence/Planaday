// Prompt 2.4.1A4 (owner authorization of December 9, 2026): the dedicated notification audit found three application
// defects, and these tests keep them fixed.
//
// - D-A4-003: while a modal dialog or sheet is open, the browser makes everything outside it inert, a notification drawn
//   above it included, so its Dismiss and Undo could not be pressed. Notifications now move into the open dialog.
// - D-A4-004: with the on-screen keyboard open, a notification could cover the field being typed in. It now moves clear.
// - D-A4-005: some completion controls completed silently, without the notification and exact Undo every other one
//   gives, and broke the merged Undo of the completions around them. They now report like the others.
//
// The interaction audit's own page functions for notifications (scripts/lib/notificationProbe.mjs) are tested here too:
// the ledger that turns any unexpected notification into a finding, and the cleanup that dismisses what a workflow left.
import React, { act, useState } from 'react';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ModalDialog } from '../src/components/Common/ModalDialog';
import { ToastStack, placeClearOfField, topModalDialog } from '../src/components/Common/ToastStack';
import { AppProvider, useToastActions } from '../src/core/AppContext';
import { db, getOrInitSettings } from '../src/core/db';
import { completeWithFeedback } from '../src/core/planActions';
import { createRecord } from '../src/core/repository';
import {
  NOTIFICATION_LEDGER_KEY, NOTIFICATION_RECORDER, isTimedNotification, settleNotifications, takeNotifications,
// @ts-expect-error JavaScript module without type declarations.
} from '../scripts/lib/notificationProbe.mjs';

const settle = (ms = 60) => new Promise(resolve => setTimeout(resolve, ms));
type Push = ReturnType<typeof useToastActions>['pushToast'];

// jsdom has neither modal dialogs nor the :modal state; a test double follows the browser: showModal opens the dialog
// as a modal, close closes it and fires "close".
const dialogProto = HTMLDialogElement.prototype;
const original = { showModal: dialogProto.showModal, close: dialogProto.close, matches: Element.prototype.matches };
const modal = new WeakSet<Element>();
beforeEach(() => {
  dialogProto.showModal = function showModal() { this.open = true; modal.add(this); };
  dialogProto.close = function close() { this.open = false; modal.delete(this); this.dispatchEvent(new Event('close')); };
  Element.prototype.matches = function matches(this: Element, selector: string) {
    if (selector === ':modal') return modal.has(this) && this.hasAttribute('open');
    return original.matches.call(this, selector);
  };
});
afterEach(() => {
  dialogProto.showModal = original.showModal;
  dialogProto.close = original.close;
  Element.prototype.matches = original.matches;
});

describe('notifications stay usable over dialogs and the keyboard, and every completion reports with an exact Undo', () => {
  let root: Root | null = null;
  let host: HTMLElement | null = null;
  let push: Push | null = null;
  let setDialog: ((open: boolean) => void) | null = null;

  const Harness: React.FC = () => {
    const { pushToast } = useToastActions();
    const [open, setOpen] = useState(false);
    push = pushToast;
    setDialog = setOpen;
    return (
      <ModalDialog open={open} onClose={() => setOpen(false)} title="Edit task" footer={<button type="button">Save</button>}>
        <input aria-label="Task title" />
      </ModalDialog>
    );
  };

  beforeEach(async () => {
    await Promise.all(db.tables.map(table => table.clear()));
    const settings = await getOrInitSettings();
    await db.settings.put({ ...settings, onboardingCompleted: true });
    host = document.body.appendChild(document.createElement('div'));
    root = createRoot(host);
    await act(async () => { root!.render(<AppProvider><Harness /><ToastStack /></AppProvider>); });
    await act(async () => { await settle(200); });
  });

  afterEach(async () => {
    if (root) await act(async () => { root!.unmount(); });
    root = null;
    host?.remove();
    host = null;
    push = null;
    setDialog = null;
    document.documentElement.removeAttribute('data-keyboard-inset');
  });

  const stack = () => document.querySelector<HTMLElement>('.dp-toast-stack')!;
  const toastTexts = () => [...document.querySelectorAll('.dp-toast [role="status"], .dp-toast [role="alert"]')].map(el => el.textContent);

  it('D-A4-003: moves the notifications into an open dialog, where Dismiss works, and back when it closes', async () => {
    await act(async () => { push!('Saved the shopping list'); await settle(); });
    expect(stack().closest('dialog')).toBeNull();
    expect(topModalDialog()).toBeNull();

    await act(async () => { setDialog!(true); await settle(); });
    const dialog = document.querySelector('dialog')!;
    expect(topModalDialog()).toBe(dialog);
    // The notification is inside the dialog, so the browser does not make it inert.
    expect(stack().parentElement).toBe(dialog);
    expect(toastTexts()).toEqual(['Saved the shopping list']);
    // A new notification while the dialog is open goes there too, and its own ✕ removes it.
    await act(async () => { push!('Could not reach the server', { tone: 'danger' }); await settle(); });
    expect(stack().parentElement).toBe(dialog);
    const dismiss = dialog.querySelector<HTMLButtonElement>('[aria-label="Dismiss notification: Could not reach the server"]')!;
    expect(dismiss).not.toBeNull();
    await act(async () => { dismiss.click(); await settle(); });
    expect(toastTexts()).toEqual(['Saved the shopping list']);
    // The dialog's own actions stay where they were.
    expect(dialog.querySelector('.dp-dialog-footer button')?.textContent).toBe('Save');

    await act(async () => { setDialog!(false); await settle(); });
    expect(document.querySelector('dialog')).toBeNull();
    expect(stack().closest('dialog')).toBeNull();
    expect(stack().isConnected).toBe(true);
    expect(toastTexts()).toEqual(['Saved the shopping list']);
  });

  it('D-A4-003: follows the topmost of several open dialogs', () => {
    const lower = document.body.appendChild(document.createElement('dialog'));
    const upper = document.body.appendChild(document.createElement('dialog'));
    const plain = document.body.appendChild(document.createElement('dialog'));
    try {
      lower.showModal();
      upper.showModal();
      plain.setAttribute('open', '');
      // A dialog opened with show() is not modal and makes nothing inert.
      expect(topModalDialog()).toBe(upper);
      upper.close();
      expect(topModalDialog()).toBe(lower);
    } finally {
      for (const dialog of [lower, upper, plain]) dialog.remove();
    }
  });

  it('D-A4-004: moves clear of the field being typed in while the keyboard is open', async () => {
    await act(async () => { push!('Upcoming event: Dentist', { priority: 'alert' }); await settle(); });
    const el = stack();
    const field = document.createElement('input');
    field.setAttribute('aria-label', 'New task title');
    document.body.appendChild(field);
    const bar = document.body.appendChild(document.createElement('div'));
    bar.className = 'dp-topbar';
    const box = (top: number, height: number, left = 0, width = 400) => ({ top, bottom: top + height, left, right: left + width, width, height, x: left, y: top, toJSON: () => ({}) }) as DOMRect;
    const rects = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function rect(this: HTMLElement) {
      if (this === field) return box(fieldTop, 44);
      if (this === bar) return box(0, 56);
      if (this === el) {
        if (el.dataset.placement === 'top') return box(64, 80);
        if (el.dataset.placement === 'above-keyboard') return box(330, 80);
        return box(defaultTop, 80);
      }
      return box(0, 0, 0, 0);
    });
    let fieldTop = 360;
    let defaultTop = 340;
    try {
      field.focus();
      // No keyboard: nothing moves.
      expect(placeClearOfField(el)).toBeNull();
      expect(el.dataset.placement).toBeUndefined();
      // The keyboard is open and the notification would cover the field: it goes below the top bar.
      document.documentElement.dataset.keyboardInset = 'true';
      expect(placeClearOfField(el)).toBe('top');
      expect(el.dataset.placement).toBe('top');
      expect(el.style.getPropertyValue('--dp-toast-top')).toBe('64px');
      // A field near the top: just above the keyboard instead.
      fieldTop = 80;
      defaultTop = 60;
      expect(placeClearOfField(el)).toBe('above-keyboard');
      // A notification that does not cover the field stays where it is.
      defaultTop = 500;
      expect(placeClearOfField(el)).toBeNull();
      expect(el.dataset.placement).toBeUndefined();
      // Focus on the notification's own button is not typing.
      defaultTop = 80;
      el.querySelector<HTMLButtonElement>('.dp-toast-dismiss')!.focus();
      expect(placeClearOfField(el)).toBeNull();
      // The stack itself listens: focusing the field with the keyboard open moves it at once.
      fieldTop = 360;
      defaultTop = 340;
      await act(async () => { field.focus(); await settle(); });
      expect(el.dataset.placement).toBe('top');
    } finally {
      rects.mockRestore();
      field.remove();
      bar.remove();
    }
  });

  it('D-A4-005: three quick completions from any control merge into one notification whose Undo reopens exactly those', async () => {
    const tasks = [];
    for (const title of ['Water the plants', 'Call the plumber', 'Pay the rent']) tasks.push(await createRecord('task', title, {}));
    const other = await createRecord('task', 'Book the dentist', {});
    for (const task of tasks) await act(async () => { await completeWithFeedback(task, '2026-12-09', push!); await settle(30); });
    await act(async () => { await settle(100); });
    expect(toastTexts()).toEqual(['3 tasks completed']);
    const entries = await db.undoStack.orderBy('timestamp').toArray();
    expect(entries.slice(-3).every(entry => typeof entry.operationId === 'string' && entry.operationId.startsWith('op'))).toBe(true);
    for (const task of tasks) expect((await db.records.get(task.id))?.status).toBe('done');

    const undo = document.querySelector<HTMLButtonElement>('[aria-label="Undo: 3 tasks completed"]')!;
    expect(undo).not.toBeNull();
    await act(async () => { undo.click(); await settle(400); });
    for (const task of tasks) expect((await db.records.get(task.id))?.status).toBe('active');
    expect((await db.records.get(other.id))?.status).toBe('active');
  });

  it('D-A4-005: reopening reports too, with its own wording', async () => {
    const task = await createRecord('task', 'Sort the post', {}, { status: 'done' });
    const pushToast = vi.fn();
    await completeWithFeedback(task, '2026-12-09', pushToast);
    expect(pushToast).toHaveBeenCalledTimes(1);
    const [message, options] = pushToast.mock.calls[0];
    expect(message).toBe('Task marked not done');
    expect(options).toMatchObject({ canUndo: true, group: 'task.reopen' });
    const entry = await db.undoStack.orderBy('timestamp').last();
    expect(options.operationId).toBe(entry?.operationId);
    expect((await db.records.get(task.id))?.status).toBe('active');
  });
});

describe('D-A4-005: no completion control completes silently', () => {
  // Call sites that report their own way (a specific message) and were reviewed: each must still push a notification.
  const REPORT_THEIR_OWN: Record<string, number> = {
    'src/modules/plan/TaskCalendarView.tsx': 1,
    'src/modules/plan/TasksView.tsx': 1,
    'src/modules/plan/TodaySpread.tsx': 2,
  };
  const files = (dir: string): string[] => readdirSync(dir).flatMap(name => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : /\.tsx?$/.test(name) ? [path] : [];
  });

  it('passes an operation to every completion, or reports it right after', () => {
    const silent: string[] = [];
    const own: Record<string, number> = {};
    for (const path of [...files('src/modules'), ...files('src/components')]) {
      const source = readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
      const file = path.replace(/\\/g, '/');
      let at = source.indexOf('completeActionAtomically(');
      while (at >= 0) {
        let depth = 0;
        let end = at + 'completeActionAtomically'.length;
        for (; end < source.length; end += 1) {
          if (source[end] === '(') depth += 1;
          if (source[end] === ')' && --depth === 0) break;
        }
        const call = source.slice(at, end + 1);
        const line = source.slice(0, at).split('\n').length;
        if (!/operationId/.test(call)) {
          const after = source.slice(end, end + 400);
          if (REPORT_THEIR_OWN[file] && /pushToast\(/.test(after)) own[file] = (own[file] ?? 0) + 1;
          else silent.push(`${file}:${line}`);
        }
        at = source.indexOf('completeActionAtomically(', end);
      }
    }
    expect(silent).toEqual([]);
    expect(own).toEqual(REPORT_THEIR_OWN);
  });
});

describe('the audit notification ledger (scripts/lib/notificationProbe.mjs)', () => {
  beforeEach(() => {
    sessionStorage.removeItem(NOTIFICATION_LEDGER_KEY);
    delete (window as unknown as { __auditNotificationRecorder?: boolean }).__auditNotificationRecorder;
  });
  afterEach(() => { document.querySelectorAll('.dp-toast-stack').forEach(el => el.remove()); });

  const addToast = (text: string, { priority = 'routine', tone = 'info', dismisses = true } = {}) => {
    let region = document.querySelector('.dp-toast-stack');
    if (!region) { region = document.body.appendChild(document.createElement('div')); region.className = 'dp-toast-stack'; }
    const toast = region.appendChild(document.createElement('div'));
    toast.className = 'dp-toast';
    toast.setAttribute('data-priority', priority);
    toast.setAttribute('data-tone', tone);
    const live = toast.appendChild(document.createElement('span'));
    live.setAttribute('role', tone === 'danger' ? 'alert' : 'status');
    live.textContent = text;
    const button = toast.appendChild(document.createElement('button'));
    button.className = 'dp-toast-dismiss';
    button.setAttribute('aria-label', `Dismiss notification: ${text}`);
    if (dismisses) button.addEventListener('click', () => toast.remove());
    return { toast, live };
  };

  it('tells timed notifications (reminders, alarms, chores, timers) from the results of actions', () => {
    expect(isTimedNotification('🔔 Upcoming Event: Dentist: starts in 15m (09:15)')).toBe(true);
    expect(isTimedNotification('🌙 (Quiet Hours) Chore Reminder: Bins')).toBe(true);
    expect(isTimedNotification('3 tasks completed')).toBe(false);
    expect(isTimedNotification('This file is not a Planaday layout profile.')).toBe(false);
  });

  it('records every notification and every change of its text once, and hands them over once', async () => {
    window.eval(NOTIFICATION_RECORDER);
    window.eval(NOTIFICATION_RECORDER);
    const { live } = addToast('🔔 Chore Reminder: Bins', { priority: 'alert' });
    await settle(10);
    live.textContent = '🔔 Chore Reminder: Bins';
    await settle(10);
    addToast('Task completed', { priority: 'action' });
    await settle(10);
    live.textContent = '2 tasks completed';
    await settle(10);
    const taken = takeNotifications() as Array<{ text: string; priority: string; tone: string }>;
    expect(taken.map(entry => [entry.text, entry.priority])).toEqual([
      ['🔔 Chore Reminder: Bins', 'alert'], ['Task completed', 'action'], ['2 tasks completed', 'alert'],
    ]);
    expect(takeNotifications()).toEqual([]);
  });

  it('dismisses what a workflow left with each notification’s own ✕, and reports one that will not go', async () => {
    const rects = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function rect(this: HTMLElement) {
      const shown = this.classList.contains('dp-toast') && this.isConnected;
      return { top: 0, bottom: shown ? 40 : 0, left: 0, right: shown ? 300 : 0, width: shown ? 300 : 0, height: shown ? 40 : 0, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
    });
    try {
      addToast('Saved');
      addToast('Moved to Monday');
      expect(await settleNotifications({ timeoutMs: 3000, quietMs: 100 })).toEqual({ dismissed: ['Saved', 'Moved to Monday'], remaining: [], stuck: [] });
      addToast('Stays put', { dismisses: false });
      const stuck = await settleNotifications({ timeoutMs: 800, quietMs: 100 });
      expect(stuck.remaining).toEqual(['Stays put']);
      expect(stuck.stuck).toEqual(['Stays put']);
    } finally {
      rects.mockRestore();
    }
  });
});
