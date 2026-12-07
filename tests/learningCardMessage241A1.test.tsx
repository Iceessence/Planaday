// Prompt 2.4.1A1 (OWNER-FIX-09, D-A1-024): "Add Review Card" with one side empty did nothing and said nothing.
//
// The review-card form needs a question and an answer. A press with either missing returned silently, so the card
// seemed to be saved and was not (found by the interaction audit's in-page form step). It now says what is missing,
// marks the empty field, and saves once both sides are filled.
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from '../src/App';
import { __resetBackNavigationForTests } from '../src/core/backNavigation';
import { db, getOrInitSettings, saveDevicePrefs } from '../src/core/db';

const tick = () => new Promise(resolve => setTimeout(resolve, 5));
async function until(check: () => boolean, attempts = 400) {
  for (let i = 0; i < attempts && !check(); i++) await act(async () => { await tick(); });
  return check();
}

let mounted: Array<{ root: Root; container: HTMLElement }> = [];

beforeEach(async () => {
  __resetBackNavigationForTests();
  window.history.replaceState(null, '', '#');
  await db.records.clear();
  await db.undoStack.clear();
  await db.redoStack.clear();
  await db.settings.clear();
  await db.settings.put({ ...(await getOrInitSettings()), onboardingCompleted: true, operatingMode: 'offline-computer' });
});

afterEach(async () => {
  for (const { root, container } of mounted) {
    await act(async () => { root.unmount(); });
    container.remove();
  }
  mounted = [];
  window.history.replaceState(null, '', '#');
  __resetBackNavigationForTests();
});

function type(field: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(field, value);
  field.dispatchEvent(new Event('input', { bubbles: true }));
}

const cards = async () => (await db.records.where('type').equals('review_card').toArray()).filter(record => !record.deletedAt);

describe('Learning: review card with one side empty (D-A1-024)', () => {
  it('says what is missing, marks the empty field and saves once both sides are filled', async () => {
    await saveDevicePrefs({ presentationMode: 'advanced', phoneModeRecommendationDismissed: true } as Parameters<typeof saveDevicePrefs>[0]);
    window.history.replaceState(null, '', '#view/learning');
    const container = document.body.appendChild(document.createElement('div'));
    const root = createRoot(container);
    mounted.push({ root, container });
    await act(async () => { root.render(<App />); });

    const question = () => document.querySelector<HTMLInputElement>('input[data-action="learning.createCard"]');
    expect(await until(() => Boolean(question()))).toBe(true);
    const form = question()!.closest('form')!;
    const answer = form.querySelector<HTMLTextAreaElement>('textarea[aria-label="Answer"]')!;
    const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;

    await act(async () => { type(question()!, 'What does spaced repetition space out?'); });
    await act(async () => { submit.click(); });
    const message = () => form.querySelector('[role="alert"]');
    expect(await until(() => Boolean(message()))).toBe(true);
    expect(message()!.textContent).toBe('Enter an answer too.');
    expect(answer.getAttribute('aria-invalid')).toBe('true');
    expect(question()!.hasAttribute('aria-invalid')).toBe(false);
    expect(await cards()).toHaveLength(0);

    await act(async () => { type(answer, 'Reviews of the same card'); });
    expect(message()).toBeNull();
    await act(async () => { submit.click(); });
    expect(await until(() => Array.from(document.querySelectorAll('.dp-toast')).some(toast => toast.textContent!.includes('Added Q&A review card')))).toBe(true);
    expect(await cards()).toHaveLength(1);
  });
});
