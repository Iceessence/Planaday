// Prompt 2.2 (Phone Mode, on-screen keyboard): found in the 5.1.3 packaged acceptance on a 320×640 Android 17
// emulator. With the keyboard open, a validation message that appeared below a focused field in a bottom sheet was left
// behind the sheet's sticky footer. The shared FieldWrapper now brings an error into view while its field has focus,
// and dialogs keep scrolled-to content clear of their sticky header and footer (shell.css scroll-padding).
import { readFileSync } from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IntegerInput, TextInput } from '../src/components/Common/Fields';

const mounted: Array<{ root: ReturnType<typeof createRoot>; el: HTMLElement }> = [];

async function render(ui: React.ReactElement) {
  const el = document.body.appendChild(document.createElement('div'));
  const root = createRoot(el);
  mounted.push({ root, el });
  await act(async () => { root.render(ui); });
  return el;
}

// jsdom has no scrollIntoView; a stub stands in for the browser's.
const hadScroll = 'scrollIntoView' in Element.prototype;
beforeEach(() => {
  if (!hadScroll) Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, writable: true, value: () => {} });
});

afterEach(async () => {
  while (mounted.length) {
    const item = mounted.pop()!;
    await act(async () => item.root.unmount());
    item.el.remove();
  }
  vi.restoreAllMocks();
  if (!hadScroll) Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
});

function setInput(el: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

describe('validation message visibility', () => {
  it('scrolls the error into view when it appears while the field has focus (Done or Enter)', async () => {
    const scrolled: Element[] = [];
    vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (this: Element) { scrolled.push(this); });
    const el = await render(<IntegerInput label="Repeat every (days)" min={1} max={3650} value={7} onCommit={() => {}} />);
    const input = el.querySelector('input')!;
    await act(async () => { input.focus(); setInput(input, '0'); });
    expect(scrolled).toHaveLength(0);
    await act(async () => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
    const error = el.querySelector('.dp-field-error');
    expect(error?.textContent).toBe('Enter a number from 1 to 3,650.');
    expect(scrolled).toEqual([error]);
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });
  });

  it('does not move the view to a field the user has already left', async () => {
    const spy = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => {});
    const el = await render(<>
      <IntegerInput label="Quantity" min={1} max={10} value={2} onCommit={() => {}} />
      <TextInput label="Note" value="" onChange={() => {}} />
    </>);
    const [quantity, note] = Array.from(el.querySelectorAll('input'));
    await act(async () => { quantity.focus(); setInput(quantity, '50'); });
    await act(async () => { note.focus(); });
    expect(el.querySelector('.dp-field-error')?.textContent).toBe('Enter a number from 1 to 10.');
    expect(spy).not.toHaveBeenCalled();
  });

  it('keeps scrolled-to dialog content clear of the sticky header and footer', () => {
    const css = readFileSync(path.resolve(__dirname, '../src/styles/shell.css'), 'utf8');
    expect(css).toMatch(/dialog\.dp-dialog \{[^}]*overflow: auto;[^}]*scroll-padding-block: 4\.5rem 5\.5rem;/);
    expect(css).toMatch(/\.dp-dialog-header \{[^}]*position: sticky;/);
    expect(css).toMatch(/\.dp-dialog-footer \{[^}]*position: sticky;/);
  });

  it('shows a held Save as disabled, while a selected toggle keeps its look', () => {
    const css = readFileSync(path.resolve(__dirname, '../src/styles/shell.css'), 'utf8');
    expect(css).toMatch(/\.dp-btn:disabled:not\(\[aria-pressed='true'\]\),\s*\.dp-icon-btn:disabled:not\(\[aria-pressed='true'\]\) \{\s*opacity: 0\.55;\s*cursor: not-allowed;/);
  });
});
