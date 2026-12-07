// Prompt 2.4.1A1 (OWNER-FIX-02): keyboard-aware suggestion lists.
//
// In 5.1.7 the New Calendar Event category field was an <input list> with a native <datalist>. Android draws that popup
// from the layout viewport, so with the on-screen keyboard open (which overlays the WebView, edge to edge) a tall list
// covered the field and ran under the keyboard. Every datalist is now SuggestInput, and every suggestion list (it and
// the shared Combobox) is placed inside the visible area by src/core/listboxPlacement.ts.
import React, { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Combobox, SuggestInput, type ComboboxOption } from '../src/components/Common/Fields';
import { LISTBOX_MIN_PX, LISTBOX_ROW_PX, placeListbox, visibleArea } from '../src/core/listboxPlacement';

const mounted: Array<{ root: ReturnType<typeof createRoot>; el: HTMLElement }> = [];

async function render(ui: React.ReactElement) {
  const el = document.body.appendChild(document.createElement('div'));
  const root = createRoot(el);
  mounted.push({ root, el });
  await act(async () => { root.render(ui); });
  return el;
}

const originalViewport = Object.getOwnPropertyDescriptor(window, 'visualViewport');

/** Simulates the on-screen keyboard: the visual viewport shrinks to `height` while the layout viewport keeps its size. */
function keyboard(height: number) {
  const listeners = new Set<() => void>();
  Object.defineProperty(window, 'visualViewport', {
    configurable: true,
    value: {
      height, width: 412, offsetTop: 0, offsetLeft: 0, scale: 1,
      addEventListener: (_: string, listener: () => void) => listeners.add(listener),
      removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
    },
  });
}

function anchorAt(input: HTMLElement, top: number, height = 44) {
  input.getBoundingClientRect = () => ({ top, bottom: top + height, left: 12, right: 400, width: 388, height, x: 12, y: top, toJSON: () => ({}) });
}

afterEach(async () => {
  while (mounted.length) {
    const item = mounted.pop()!;
    await act(async () => item.root.unmount());
    item.el.remove();
  }
  if (originalViewport) Object.defineProperty(window, 'visualViewport', originalViewport);
  else delete (window as { visualViewport?: unknown }).visualViewport;
});

function type(el: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

function key(el: HTMLElement, name: string) {
  const event = new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true });
  el.dispatchEvent(event);
  return event;
}

describe('Prompt 2.4.1A1 listbox placement', () => {
  it('opens below the field when there is room and holds about five rows', () => {
    const placement = placeListbox({ top: 100, bottom: 144 }, { top: 0, bottom: 915 });
    expect(placement.side).toBe('below');
    expect(placement.maxHeight).toBe(Math.floor(LISTBOX_ROW_PX * 5.5));
  });

  it('opens above the field when the keyboard leaves no room below, never taller than the room', () => {
    // 915 px phone, keyboard covers the bottom 340 px, field near the bottom of what is left.
    const placement = placeListbox({ top: 500, bottom: 544 }, { top: 0, bottom: 575 });
    expect(placement.side).toBe('above');
    expect(placement.maxHeight).toBeLessThanOrEqual(500 - 8);
    expect(placement.maxHeight).toBeGreaterThanOrEqual(LISTBOX_MIN_PX);
  });

  it('keeps a short list below when it still shows three rows, and never exceeds the visible area', () => {
    const below = placeListbox({ top: 300, bottom: 344 }, { top: 0, bottom: 500 });
    expect(below.side).toBe('below');
    expect(344 + 4 + below.maxHeight).toBeLessThanOrEqual(500);
    for (const fieldTop of [0, 120, 260, 420, 520]) {
      const placed = placeListbox({ top: fieldTop, bottom: fieldTop + 44 }, { top: 0, bottom: 575 });
      const listTop = placed.side === 'below' ? fieldTop + 44 + 4 : fieldTop - 4 - placed.maxHeight;
      expect(listTop).toBeGreaterThanOrEqual(0);
      expect(listTop + placed.maxHeight).toBeLessThanOrEqual(575);
    }
  });

  it('measures the visible area from the visual viewport (the keyboard) when there is one', () => {
    keyboard(575);
    expect(visibleArea()).toEqual({ top: 0, bottom: 575 });
  });
});

describe('Prompt 2.4.1A1 SuggestInput (replaces <datalist>)', () => {
  const CATEGORIES = [{ value: 'Work', label: '💼 Work' }, { value: 'Family', label: '🏡 Family' }, { value: 'Focus', label: '🧠 Focus' }];

  function Category({ onChange }: { onChange?: (value: string) => void }) {
    const [value, setValue] = useState('');
    return <SuggestInput aria-label="Event category" suggestions={CATEGORIES} value={value}
      onChange={event => { setValue(event.target.value); onChange?.(event.target.value); }} />;
  }

  it('shows filtered suggestions while typing and keeps any typed text as the value (nothing is created)', async () => {
    const changes: string[] = [];
    const root = await render(<Category onChange={value => changes.push(value)} />);
    const input = root.querySelector('input')!;
    expect(input.getAttribute('role')).toBe('combobox');
    expect(input.hasAttribute('list')).toBe(false);
    expect(document.querySelector('datalist')).toBeNull();
    await act(async () => { input.focus(); type(input, 'f'); });
    const options = Array.from(document.querySelectorAll('[role="option"]')).map(option => option.textContent);
    expect(options).toEqual(['🏡 Family', '🧠 Focus']);
    await act(async () => { type(input, 'Kids Sports'); });
    expect(document.querySelector('[role="listbox"]')).toBeNull();
    expect(input.value).toBe('Kids Sports');
    expect(changes.at(-1)).toBe('Kids Sports');
  });

  it('Enter keeps the typed text unless a suggestion was highlighted; arrows and Enter pick one', async () => {
    const changes: string[] = [];
    const root = await render(<Category onChange={value => changes.push(value)} />);
    const input = root.querySelector('input')!;
    await act(async () => { input.focus(); type(input, 'Fo'); });
    const plainEnter = key(input, 'Enter');
    expect(plainEnter.defaultPrevented).toBe(false);
    expect(input.value).toBe('Fo');
    await act(async () => { key(input, 'ArrowDown'); });
    await act(async () => { key(input, 'Enter'); });
    expect(input.value).toBe('Focus');
    expect(changes.at(-1)).toBe('Focus');
    expect(document.querySelector('[role="listbox"]')).toBeNull();
  });

  it('a tap on a suggestion fires the field\'s onChange like typing', async () => {
    const changes: string[] = [];
    const root = await render(<Category onChange={value => changes.push(value)} />);
    const input = root.querySelector('input')!;
    await act(async () => { input.focus(); type(input, 'W'); });
    const option = document.querySelector<HTMLElement>('[role="option"]')!;
    await act(async () => { option.click(); });
    expect(input.value).toBe('Work');
    expect(changes.at(-1)).toBe('Work');
  });

  it('Escape closes the list without closing the surrounding dialog', async () => {
    const outer = vi.fn();
    const root = await render(<div onKeyDown={outer}><Category /></div>);
    const input = root.querySelector('input')!;
    await act(async () => { input.focus(); type(input, 'F'); });
    expect(document.querySelector('[role="listbox"]')).not.toBeNull();
    await act(async () => { key(input, 'Escape'); });
    expect(document.querySelector('[role="listbox"]')).toBeNull();
    expect(outer).not.toHaveBeenCalled();
  });

  it('with the keyboard open, the list opens above the field inside the visible area', async () => {
    keyboard(575);
    const root = await render(<Category />);
    const input = root.querySelector('input')!;
    anchorAt(input, 500);
    await act(async () => { input.focus(); type(input, 'F'); });
    const list = document.querySelector<HTMLElement>('[role="listbox"]')!;
    expect(list.dataset.side).toBe('above');
    const maxHeight = Number.parseFloat(list.style.maxHeight);
    expect(maxHeight).toBeGreaterThan(0);
    expect(maxHeight).toBeLessThanOrEqual(500 - 8);
    // The list's bottom edge sits above the field (fixed position from the bottom of the layout viewport).
    expect(Number.parseFloat(list.style.bottom)).toBe(window.innerHeight - 500 + 4);
  });
});

describe('Prompt 2.4.1A1 shared Combobox placement', () => {
  const ROOMS: ComboboxOption[] = ['Kitchen', 'Bathroom', 'Bedroom', 'Garage', 'Office', 'Laundry', 'Yard'].map(label => ({ id: label, label }));

  it('opens above the field with a bounded height when the keyboard covers the space below', async () => {
    keyboard(575);
    const root = await render(<Combobox label="Room" options={ROOMS} value={null} onSelect={() => undefined} />);
    const input = root.querySelector('input')!;
    anchorAt(input, 500);
    await act(async () => { input.focus(); type(input, 'a'); });
    const list = root.querySelector<HTMLElement>('.dp-combobox-list')!;
    expect(list.dataset.side).toBe('above');
    expect(Number.parseFloat(list.style.maxHeight)).toBeLessThanOrEqual(500 - 8);
  });
});

describe('Prompt 2.4.1A1 no native datalists', () => {
  it('uses SuggestInput (or a Combobox) instead of <datalist> and input list= everywhere in the application', () => {
    const offenders: string[] = [];
    const root = path.resolve(__dirname, '..', 'src');
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.tsx$/.test(entry.name)) {
          const text = readFileSync(full, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
          if (/<datalist\b/.test(text)) offenders.push(`${path.relative(root, full)}: <datalist>`);
          if (/<(?:input|SafeInput)\b[^>]*\slist=/.test(text)) offenders.push(`${path.relative(root, full)}: list=`);
        }
      }
    };
    walk(root);
    expect(offenders).toEqual([]);
  });
});
