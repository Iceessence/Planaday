// @vitest-environment jsdom
// Prompt 2.3 (B4 — NOTIFY-02 & Accessibility): Modal focus trap & focus restoration,
// global reduced-motion / focus-visible / touch-target CSS guards, and notification lock-screen privacy & scoping.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import React, { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ModalDialog } from '../src/components/Common/ModalDialog';
import { DEFAULT_NOTIFICATION_PREFS } from '../src/core/db';
import {
  formatNotificationContent,
  NOTIFICATION_CATEGORIES,
  NOTIFICATION_PRODUCER_AUDIT,
  sanitizeCategoryActions,
  toggleCategoryAction,
} from '../src/core/notificationCategories';

const mounted: Array<{ root: Root; el: HTMLElement }> = [];

function patchDialogForJsdom() {
  if (typeof HTMLDialogElement !== 'undefined' && !HTMLDialogElement.prototype.showModal) {
    HTMLDialogElement.prototype.showModal = function showModal() {
      this.setAttribute('open', '');
    };
  }
  if (typeof HTMLDialogElement !== 'undefined' && !HTMLDialogElement.prototype.close) {
    HTMLDialogElement.prototype.close = function close() {
      this.removeAttribute('open');
      this.dispatchEvent(new Event('close'));
    };
  }
}

async function render(ui: React.ReactElement) {
  const el = document.body.appendChild(document.createElement('div'));
  const root = createRoot(el);
  mounted.push({ root, el });
  await act(async () => { root.render(ui); });
  return el;
}

describe('Prompt 2.3 — Accessibility (Modal focus trap, restoration, reduced motion, touch targets)', () => {
  beforeEach(() => {
    patchDialogForJsdom();
  });

  afterEach(async () => {
    while (mounted.length) {
      const item = mounted.pop()!;
      await act(async () => item.root.unmount());
      item.el.remove();
    }
  });

  it('traps Tab and Shift+Tab inside ModalDialog and restores focus to the trigger button on close', async () => {
    function DialogHarness() {
      const [open, setOpen] = useState(false);
      return (
        <div>
          <button type="button" id="trigger-btn" onClick={() => setOpen(true)}>Open Settings</button>
          <ModalDialog
            open={open}
            onClose={() => setOpen(false)}
            title="Accessible Sheet"
            footer={
              <>
                <button type="button" id="cancel-btn" onClick={() => setOpen(false)}>Cancel</button>
                <button type="button" id="save-btn" onClick={() => setOpen(false)}>Save</button>
              </>
            }
          >
            <input type="text" aria-label="First field" id="first-field" />
          </ModalDialog>
        </div>
      );
    }

    const el = await render(<DialogHarness />);
    const trigger = el.querySelector('#trigger-btn') as HTMLButtonElement;
    await act(async () => { trigger.focus(); trigger.click(); });

    const dialog = el.querySelector('dialog') as HTMLDialogElement;
    expect(dialog).toBeTruthy();
    const closeBtn = dialog.querySelector('button[aria-label="Close dialog"]') as HTMLButtonElement;
    const saveBtn = dialog.querySelector('#save-btn') as HTMLButtonElement;

    // Initial focus enters the dialog cleanly
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).toBe(closeBtn);

    // Shift+Tab from first focusable wraps to last focusable (Save)
    await act(async () => {
      dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }));
    });
    expect(document.activeElement).toBe(saveBtn);

    // Tab from last focusable wraps back to first focusable (Close dialog)
    await act(async () => {
      dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: false, bubbles: true, cancelable: true }));
    });
    expect(document.activeElement).toBe(closeBtn);

    // Closing dialog restores focus to the trigger button!
    await act(async () => { closeBtn.click(); });
    expect(el.querySelector('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('enforces global reduced-motion, visible focus rings, and >=44px touch targets in CSS tokens', () => {
    const tokens = readFileSync(path.resolve(__dirname, '../src/styles/tokens.css'), 'utf8');
    const shell = readFileSync(path.resolve(__dirname, '../src/styles/shell.css'), 'utf8');

    expect(tokens).toMatch(/@media \(prefers-reduced-motion: reduce\)[\s\S]*scroll-behavior: auto !important;/);
    expect(tokens).toMatch(/:root\[data-reduced-motion='true'\][\s\S]*scroll-behavior: auto !important;/);
    expect(tokens).toMatch(/:focus-visible\s*\{\s*outline: 2px solid var\(--dp-accent\)/);
    expect(tokens).toMatch(/@media \(pointer: coarse\)[\s\S]*min-height: 44px;/);
    expect(shell).toMatch(/:root\[data-presentation='phone'\] :is\(\.dp-btn, \.dp-icon-btn\) \{ min-height: 44px; \}/);
  });
});

describe('Prompt 2.3 — Notifications privacy, action caps, and truthful catalog (NOTIFY-02)', () => {
  it('redacts both sensitive titles and bodies for alarms and reminders when lock-screen privacy is enabled', () => {
    const alarmLockHidden = formatNotificationContent('alarms', 'Medication Reminder: Lisinopril 10mg', 'Take 1 tablet', {
      ...DEFAULT_NOTIFICATION_PREFS,
      categoryPrefs: { alarms: { detailLevel: 'full', hideSensitiveOnLockScreen: true } },
    });
    expect(alarmLockHidden.title).toBe('Planaday Alarm');
    expect(alarmLockHidden.body).toBe('Scheduled alarm alert');
    expect(alarmLockHidden.title).not.toContain('Lisinopril');

    const reminderLockHidden = formatNotificationContent('reminders', 'Upcoming Event: Therapy', 'Room 402', {
      ...DEFAULT_NOTIFICATION_PREFS,
      categoryPrefs: { reminders: { detailLevel: 'full', hideSensitiveOnLockScreen: true } },
    });
    expect(reminderLockHidden.title).toBe('Planaday Reminder');
    expect(reminderLockHidden.body).toBe('Open Planaday to view details.');
    expect(reminderLockHidden.title).not.toContain('Therapy');
  });

  it('enforces required safety actions, OS button slot caps, and honest Prompt 12 deferrals', () => {
    // Required alarm Dismiss cannot be toggled off
    expect(toggleCategoryAction('alarms', ['dismiss', 'snooze'], 'dismiss')).toContain('dismiss');
    // Music capped at 2 custom actions
    expect(sanitizeCategoryActions('music', ['favorite', 'rate_down', 'rate_up', 'quick_rate'])).toHaveLength(2);
    // Timers/Stopwatch capped at 3 actions
    expect(sanitizeCategoryActions('timers', ['pause_resume', 'add_1m', 'sub_1m', 'stop', 'reset'])).toHaveLength(3);
    // Unsupported actions dropped
    expect(sanitizeCategoryActions('reminders', ['mark_done', 'snooze'])).toEqual([]);
    // Catalog explicitly documents deferred Prompt 12 producers without fabricating controls
    const deferred = NOTIFICATION_PRODUCER_AUDIT.filter((r) => r.status.includes('Deferred to Prompt 12'));
    expect(deferred.length).toBeGreaterThanOrEqual(3);
    expect(NOTIFICATION_CATEGORIES.every((c) => c.androidChannelId.length > 0)).toBe(true);
  });
});
