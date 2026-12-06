// Prompt 2.2 (Phone Mode, on-screen keyboard): on edge-to-edge Android the keyboard shrinks only the visual viewport,
// so modal dialogs and sheets must be told how much of the layout viewport it covers (src/core/keyboardInsets.ts).
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { installKeyboardInsets, measureKeyboardInsets, MIN_KEYBOARD_PX, opensKeyboard } from '../src/core/keyboardInsets';

// Android 17 emulator, Pixel 6 at 420 dpi: the WebView is 914 CSS px tall and the keyboard covers 901 of 2400 device px.
const PHONE = { layoutHeight: 914, visualHeight: 571, offsetTop: 0, scale: 1, editableFocused: true };

describe('measureKeyboardInsets', () => {
  it('reports the covered area below the visible part while a field is focused', () => {
    expect(measureKeyboardInsets(PHONE)).toEqual({ bottom: 343, top: 0, visibleHeight: 571 });
  });

  it('accounts for a visible area that the browser scrolled down to the field', () => {
    expect(measureKeyboardInsets({ ...PHONE, offsetTop: 120 })).toEqual({ bottom: 223, top: 120, visibleHeight: 571 });
  });

  it('reports nothing without a focused field, when zoomed, or for a small difference', () => {
    expect(measureKeyboardInsets({ ...PHONE, editableFocused: false })).toBeNull();
    expect(measureKeyboardInsets({ ...PHONE, scale: 1.6 })).toBeNull();
    expect(measureKeyboardInsets({ ...PHONE, visualHeight: PHONE.layoutHeight - (MIN_KEYBOARD_PX - 1) })).toBeNull();
    expect(measureKeyboardInsets({ ...PHONE, visualHeight: PHONE.layoutHeight })).toBeNull();
    expect(measureKeyboardInsets({ ...PHONE, layoutHeight: 0 })).toBeNull();
  });
});

describe('opensKeyboard', () => {
  it('counts text-like fields and editable content, not buttons, switches or read-only fields', () => {
    const make = (html: string) => { const host = document.createElement('div'); host.innerHTML = html; return host.firstElementChild; };
    expect(opensKeyboard(make('<input type="text">'))).toBe(true);
    expect(opensKeyboard(make('<input inputmode="decimal">'))).toBe(true);
    expect(opensKeyboard(make('<textarea></textarea>'))).toBe(true);
    expect(opensKeyboard(make('<input type="checkbox">'))).toBe(false);
    expect(opensKeyboard(make('<input type="range">'))).toBe(false);
    expect(opensKeyboard(make('<input type="text" readonly>'))).toBe(false);
    expect(opensKeyboard(make('<button>Save</button>'))).toBe(false);
    expect(opensKeyboard(null)).toBe(false);
  });
});

describe('installKeyboardInsets', () => {
  let viewport: EventTarget & { height: number; offsetTop: number; scale: number };
  let stop: () => void = () => {};
  const root = () => document.documentElement;
  const flush = () => new Promise(resolve => requestAnimationFrame(() => resolve(undefined)));

  beforeEach(() => {
    document.body.innerHTML = '<dialog open><form><input id="qty" inputmode="decimal"><button>Add</button></form></dialog>';
    viewport = Object.assign(new EventTarget(), { height: 914, offsetTop: 0, scale: 1 });
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: viewport });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 914 });
  });
  afterEach(() => {
    stop();
    Reflect.deleteProperty(window, 'visualViewport');
    Reflect.deleteProperty(window, 'innerHeight');
  });

  it('publishes the covered area while the keyboard is open and clears it when it closes', async () => {
    stop = installKeyboardInsets(window);
    expect(root().dataset.keyboardInset).toBeUndefined();

    (document.getElementById('qty') as HTMLInputElement).focus();
    viewport.height = 571;
    viewport.dispatchEvent(new Event('resize'));
    await flush();
    expect(root().dataset.keyboardInset).toBe('true');
    expect(root().style.getPropertyValue('--dp-keyboard-inset')).toBe('343px');
    expect(root().style.getPropertyValue('--dp-keyboard-top')).toBe('0px');
    expect(root().style.getPropertyValue('--dp-visual-height')).toBe('571px');

    viewport.height = 914;
    viewport.dispatchEvent(new Event('resize'));
    await flush();
    expect(root().dataset.keyboardInset).toBeUndefined();
    expect(root().style.getPropertyValue('--dp-keyboard-inset')).toBe('');
  });

  it('clears the values when the field loses focus and when tracking stops', async () => {
    stop = installKeyboardInsets(window);
    const qty = document.getElementById('qty') as HTMLInputElement;
    qty.focus();
    viewport.height = 571;
    viewport.dispatchEvent(new Event('resize'));
    await flush();
    expect(root().dataset.keyboardInset).toBe('true');

    qty.blur();
    await flush();
    expect(root().dataset.keyboardInset).toBeUndefined();

    qty.focus();
    viewport.dispatchEvent(new Event('resize'));
    await flush();
    expect(root().dataset.keyboardInset).toBe('true');
    stop();
    stop = () => {};
    expect(root().dataset.keyboardInset).toBeUndefined();
    expect(root().style.getPropertyValue('--dp-visual-height')).toBe('');
  });
});

describe('dialog placement rules', () => {
  it('keeps every modal dialog inside the visible area while the keyboard is open', () => {
    const css = readFileSync(path.resolve(__dirname, '../src/styles/shell.css'), 'utf8');
    expect(css).toMatch(/dialog:modal \{[^}]*inset-block-end: var\(--dp-keyboard-inset, 0px\);/);
    expect(css).toMatch(/dialog:modal \{[^}]*inset-block-start: var\(--dp-keyboard-top, 0px\);/);
    expect(css).toMatch(/:root\[data-keyboard-inset='true'\] dialog:modal \{\s*max-height: calc\(var\(--dp-visual-height, 100dvh\) - 8px\) !important;/);
    const main = readFileSync(path.resolve(__dirname, '../src/main.tsx'), 'utf8');
    expect(main).toMatch(/installKeyboardInsets\(\);/);
  });
});
