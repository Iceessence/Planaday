// Prompt 2.4.1A1 (A1-06, D-A1-023): a text field in the page that the on-screen keyboard covers is scrolled into the
// visible area. Found by the interaction audit's inline-form step: the Finance expense form in Simple (412 × 915) and
// Advanced (768 × 1024) kept its field under the keyboard, because only fields in dialogs were revealed.
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { installKeyboardInsets, revealAboveKeyboard } from '../src/core/keyboardInsets';

/** jsdom has no layout: give an element a box and a scroll position that moves it. */
function scroller(element: HTMLElement, { height, content }: { height: number; content: number }) {
  let top = 0;
  Object.defineProperty(element, 'scrollTop', { configurable: true, get: () => top, set: (value: number) => { top = Math.max(0, Math.min(content - height, value)); } });
  Object.defineProperty(element, 'scrollHeight', { configurable: true, value: content });
  Object.defineProperty(element, 'clientHeight', { configurable: true, value: height });
  element.style.overflowY = 'auto';
  return { get scrolled() { return top; } };
}

function placed(element: HTMLElement, at: () => number, height = 44) {
  element.getBoundingClientRect = () => ({ top: at(), bottom: at() + height, height, left: 0, right: 300, width: 300, x: 0, y: at(), toJSON: () => ({}) }) as DOMRect;
}

describe('revealAboveKeyboard', () => {
  beforeEach(() => {
    document.body.innerHTML = '<main id="main"><form><input id="amount" type="text"></form></main>';
  });

  it('scrolls the content scroller so the covered field sits in the middle of the visible area', () => {
    const main = document.getElementById('main')!;
    const box = scroller(main, { height: 805, content: 2400 });
    const input = document.getElementById('amount') as HTMLInputElement;
    placed(input, () => 833 - box.scrolled);
    // Advanced 768 × 1024 with the keyboard over 42 % of the screen: 594 px stay visible.
    const moved = revealAboveKeyboard(input, { bottom: 430, top: 0, visibleHeight: 594 });
    expect(moved).toBe(Math.round(833 + 22 - 297));
    const rect = input.getBoundingClientRect();
    expect(rect.top).toBeGreaterThanOrEqual(0);
    expect(rect.bottom).toBeLessThanOrEqual(594 - 8);
  });

  it('leaves a field that is already visible where it is', () => {
    const main = document.getElementById('main')!;
    const box = scroller(main, { height: 805, content: 2400 });
    const input = document.getElementById('amount') as HTMLInputElement;
    placed(input, () => 200 - box.scrolled);
    expect(revealAboveKeyboard(input, { bottom: 384, top: 0, visibleHeight: 531 })).toBe(0);
    expect(box.scrolled).toBe(0);
  });

  it('uses the document when no ancestor scrolls', () => {
    // jsdom has no scrolling element; the browser's is <html>.
    const page = document.documentElement;
    Object.defineProperty(document, 'scrollingElement', { configurable: true, value: page });
    const box = scroller(page, { height: 915, content: 3000 });
    const input = document.getElementById('amount') as HTMLInputElement;
    placed(input, () => 536 - box.scrolled);
    revealAboveKeyboard(input, { bottom: 384, top: 0, visibleHeight: 531 });
    expect(input.getBoundingClientRect().bottom).toBeLessThanOrEqual(531 - 8);
    Reflect.deleteProperty(page, 'scrollTop');
    Reflect.deleteProperty(document, 'scrollingElement');
    page.style.overflowY = '';
  });
});

describe('installKeyboardInsets reveals page fields', () => {
  let viewport: EventTarget & { height: number; offsetTop: number; scale: number };
  let stop: () => void = () => {};
  const flush = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(undefined))));

  beforeEach(() => {
    document.body.innerHTML = '<main id="main"><input id="expense" type="text"></main>';
    viewport = Object.assign(new EventTarget(), { height: 915, offsetTop: 0, scale: 1 });
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: viewport });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 915 });
  });
  afterEach(() => {
    stop();
    Reflect.deleteProperty(window, 'visualViewport');
    Reflect.deleteProperty(window, 'innerHeight');
  });

  it('scrolls the focused page field above the keyboard when the keyboard opens', async () => {
    const main = document.getElementById('main')!;
    const box = scroller(main, { height: 805, content: 2400 });
    const input = document.getElementById('expense') as HTMLInputElement;
    placed(input, () => 536 - box.scrolled);
    stop = installKeyboardInsets(window);
    input.focus();
    viewport.height = 531;
    viewport.dispatchEvent(new Event('resize'));
    await flush();
    await flush();
    expect(document.documentElement.dataset.keyboardInset).toBe('true');
    expect(box.scrolled).toBeGreaterThan(0);
    expect(input.getBoundingClientRect().bottom).toBeLessThanOrEqual(531 - 8);
  });
});

describe('room to scroll above the keyboard (D-A1-023)', () => {
  // The audit's second finding: the field was the last thing in the content area, which had no scroll room left, so
  // revealing it moved nothing. The content area gets the keyboard's height as extra room while the keyboard is open.
  it('gives the content area the keyboard height as bottom room while the keyboard is open', () => {
    const css = readFileSync('src/styles/shell.css', 'utf8').replace(/\s+/g, ' ');
    expect(css).toContain(":root[data-keyboard-inset='true'] main#dp-main-content { padding-bottom: calc(var(--dp-keyboard-inset, 0px) + 34px) !important; }");
  });
});
