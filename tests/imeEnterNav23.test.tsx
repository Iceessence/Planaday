// @vitest-environment jsdom
// Prompt 2.3 (B2): Android IME Next/Done/Enter refinement for shared inputs and native Back / keyboard-inset synchronization.
import React, { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CreatableCombobox,
  IntegerInput,
  TextInput,
  type ComboboxOption,
} from '../src/components/Common/Fields';
import {
  __resetBackNavigationForTests,
  canGoBack,
  handleBack,
  installBackNavigation,
  registerBackHandler,
  setBackHistory,
} from '../src/core/backNavigation';

const mounted: Array<{ root: Root; el: HTMLElement }> = [];

async function render(ui: React.ReactElement) {
  const el = document.body.appendChild(document.createElement('div'));
  const root = createRoot(el);
  mounted.push({ root, el });
  await act(async () => { root.render(ui); });
  return el;
}

function setInputValue(el: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

function pressEnter(el: HTMLInputElement): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
  el.dispatchEvent(event);
  return event;
}

describe('Prompt 2.3 — IME Next/Done/Enter behavior in Fields', () => {
  beforeEach(() => {
    delete document.documentElement.dataset.presentation;
    delete document.documentElement.dataset.keyboardInset;
    delete document.documentElement.dataset.keyboardOpen;
  });

  afterEach(async () => {
    while (mounted.length) {
      const item = mounted.pop()!;
      await act(async () => item.root.unmount());
      item.el.remove();
    }
    delete document.documentElement.dataset.presentation;
    delete document.documentElement.dataset.keyboardInset;
    delete document.documentElement.dataset.keyboardOpen;
    vi.restoreAllMocks();
  });

  it('uses Next on non-last fields and Done on the last field in Phone Mode multi-field forms without accidentally submitting', async () => {
    document.documentElement.dataset.presentation = 'phone';
    const onSubmit = vi.fn((e: React.FormEvent) => e.preventDefault());
    const rooms: ComboboxOption[] = [
      { id: 'room_kitchen', label: 'Kitchen' },
      { id: 'room_bath', label: 'Bathroom' },
    ];
    let committedDays = 7;
    let committedMins = 15;

    function ChoreFormHarness() {
      const [name, setName] = useState('');
      const [roomId, setRoomId] = useState<string | null>('room_kitchen');
      const [days, setDays] = useState<number | null>(7);
      const [mins, setMins] = useState<number | null>(15);
      return (
        <form onSubmit={onSubmit}>
          <TextInput label="Chore name" value={name} onChange={setName} />
          <CreatableCombobox label="Room" options={rooms} value={roomId} onSelect={(o) => setRoomId(o?.id ?? null)} onCreate={() => {}} />
          <IntegerInput label="Repeat every (days)" min={1} max={365} value={days} onCommit={(v) => { setDays(v); if (v !== null) committedDays = v; }} />
          <IntegerInput label="Estimated minutes" min={2} max={240} value={mins} onCommit={(v) => { setMins(v); if (v !== null) committedMins = v; }} />
          <button type="submit">Save</button>
        </form>
      );
    }

    const el = await render(<ChoreFormHarness />);
    const inputs = Array.from(el.querySelectorAll('input'));
    expect(inputs).toHaveLength(4);
    const [nameInput, roomInput, daysInput, minsInput] = inputs;

    // Non-last fields expose enterKeyHint="next"; last field exposes enterKeyHint="done"
    expect(nameInput.getAttribute('enterkeyhint')).toBe('next');
    expect(roomInput.getAttribute('enterkeyhint')).toBe('next');
    expect(daysInput.getAttribute('enterkeyhint')).toBe('next');
    expect(minsInput.getAttribute('enterkeyhint')).toBe('done');

    // Step 1: Enter on Chore name moves focus to Room without submitting
    await act(async () => { nameInput.focus(); setInputValue(nameInput, 'Wash sheets'); });
    let ev!: KeyboardEvent;
    await act(async () => { ev = pressEnter(nameInput); });
    expect(ev.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(roomInput);
    expect(onSubmit).not.toHaveBeenCalled();

    // Step 2: Enter on Room (closed dropdown) moves focus to Repeat every (days) without submitting
    await act(async () => { ev = pressEnter(roomInput); });
    expect(ev.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(daysInput);
    expect(onSubmit).not.toHaveBeenCalled();

    // Step 3: Invalid Repeat every (days) keeps focus on the invalid field, shows alert, and blocks advance/submit
    await act(async () => { setInputValue(daysInput, '0'); });
    await act(async () => { ev = pressEnter(daysInput); });
    expect(ev.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(daysInput);
    expect(el.querySelector('[role="alert"]')?.textContent).toContain('1 to 365');
    expect(committedDays).toBe(7);

    // Step 4: Valid Repeat every (days) commits 14 and advances focus to Estimated minutes without submitting
    await act(async () => { setInputValue(daysInput, '14'); });
    await act(async () => { ev = pressEnter(daysInput); });
    expect(ev.defaultPrevented).toBe(true);
    expect(committedDays).toBe(14);
    expect(document.activeElement).toBe(minsInput);
    expect(onSubmit).not.toHaveBeenCalled();

    // Step 5: Valid last field (Estimated minutes) + IME Done commits 30, blurs keyboard, and does NOT submit!
    await act(async () => { setInputValue(minsInput, '30'); });
    await act(async () => { ev = pressEnter(minsInput); });
    expect(ev.defaultPrevented).toBe(true);
    expect(committedMins).toBe(30);
    expect(document.activeElement).not.toBe(minsInput);
    expect(onSubmit).not.toHaveBeenCalled();

    // Explicit Save button still submits cleanly
    const submitBtn = el.querySelector('button[type="submit"]') as HTMLButtonElement;
    await act(async () => { submitBtn.click(); });
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it('preserves quick-add Enter submission on single-field forms even in Phone Mode', async () => {
    document.documentElement.dataset.presentation = 'phone';
    function SingleFieldForm() {
      const [val, setVal] = useState('Buy milk');
      return (
        <form onSubmit={(e) => e.preventDefault()}>
          <TextInput label="Quick task" value={val} onChange={setVal} />
          <button type="submit">Add</button>
        </form>
      );
    }
    const el = await render(<SingleFieldForm />);
    const input = el.querySelector('input')!;
    expect(input.getAttribute('enterkeyhint')).toBe('done');
    let ev!: KeyboardEvent;
    await act(async () => { input.focus(); ev = pressEnter(input); });
    expect(ev.defaultPrevented).toBe(false);
  });

  it('preserves desktop hardware-keyboard Enter submission for valid fields while blocking invalid numeric Enter submission', async () => {
    document.documentElement.dataset.presentation = 'desktop';
    let committed = 5;
    function DesktopForm() {
      const [title, setTitle] = useState('Task');
      const [qty, setQty] = useState<number | null>(5);
      return (
        <form onSubmit={(e) => e.preventDefault()}>
          <TextInput label="Title" value={title} onChange={setTitle} />
          <IntegerInput label="Count" min={1} max={100} value={qty} onCommit={(v) => { setQty(v); if (v !== null) committed = v; }} />
          <button type="submit">Save</button>
        </form>
      );
    }
    const el = await render(<DesktopForm />);
    const [, countInput] = Array.from(el.querySelectorAll('input'));

    // Invalid numeric value blocks Enter form submit even on desktop
    await act(async () => { countInput.focus(); setInputValue(countInput, '999'); });
    let ev!: KeyboardEvent;
    await act(async () => { ev = pressEnter(countInput); });
    expect(ev.defaultPrevented).toBe(true);
    expect(committed).toBe(5);

    // Valid numeric value commits and allows normal desktop Enter form submission
    await act(async () => { setInputValue(countInput, '12'); });
    await act(async () => { ev = pressEnter(countInput); });
    expect(ev.defaultPrevented).toBe(false);
    expect(committed).toBe(12);
  });
});

describe('Prompt 2.3 — Native Back navigation and keyboard-inset sync', () => {
  beforeEach(() => {
    __resetBackNavigationForTests();
    delete document.documentElement.dataset.keyboardOpen;
    delete document.documentElement.dataset.keyboardInset;
  });

  afterEach(() => {
    __resetBackNavigationForTests();
    delete document.documentElement.dataset.keyboardOpen;
    delete document.documentElement.dataset.keyboardInset;
    delete (window as unknown as Record<string, unknown>).Capacitor;
  });

  it('dismisses focused editable field when data-keyboard-inset is active (Tablet/Phone) before closing layers or history', () => {
    const input = document.body.appendChild(document.createElement('input'));
    const historyBack = vi.fn();
    const detailBack = vi.fn();
    try {
      input.focus();
      document.documentElement.dataset.keyboardInset = 'true';
      setBackHistory(1, historyBack);
      const removeDetail = registerBackHandler('detail', detailBack);

      expect(canGoBack()).toBe(true);
      // Step 1: Keyboard dismisses first
      expect(handleBack()).toBe(true);
      expect(document.activeElement).not.toBe(input);
      expect(detailBack).not.toHaveBeenCalled();
      expect(historyBack).not.toHaveBeenCalled();

      // Step 2: Detail handler runs next
      expect(handleBack()).toBe(true);
      expect(detailBack).toHaveBeenCalledTimes(1);
      removeDetail();

      // Step 3: Module history runs next
      expect(handleBack()).toBe(true);
      expect(historyBack).toHaveBeenCalledTimes(1);
      setBackHistory(0, null);

      // Step 4: At root, returns false so Android predictive Back-to-home takes over
      expect(canGoBack()).toBe(false);
      expect(handleBack()).toBe(false);
    } finally {
      input.remove();
    }
  });

  it('syncs Android OnBackPressedCallback state when data-keyboard-inset changes', async () => {
    const setBackHandling = vi.fn(async ({ enabled }: { enabled: boolean }) => ({ enabled }));
    const addListener = vi.fn(async () => ({ remove: async () => {} }));
    (window as unknown as Record<string, unknown>).Capacitor = {
      isNativePlatform: () => true,
      Plugins: {
        PlanadayNavigation: {
          setBackHandling,
          performSystemBack: vi.fn(async () => {}),
          addListener,
        },
      },
    };

    const input = document.body.appendChild(document.createElement('input'));
    try {
      installBackNavigation();
      await Promise.resolve();
      await new Promise((r) => setTimeout(r, 20));
      expect(setBackHandling).toHaveBeenLastCalledWith({ enabled: false });

      input.focus();
      document.documentElement.dataset.keyboardInset = 'true';
      await new Promise((r) => setTimeout(r, 20));
      expect(setBackHandling).toHaveBeenLastCalledWith({ enabled: true });

      delete document.documentElement.dataset.keyboardInset;
      input.blur();
      await new Promise((r) => setTimeout(r, 20));
      expect(setBackHandling).toHaveBeenLastCalledWith({ enabled: false });
    } finally {
      input.remove();
    }
  });
});
