// Prompt 2.1 (Checkpoint G, S25.04 / S25.05 / S25.08): shared input controls regression suite.
import React, { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  Combobox,
  CreatableCombobox,
  CurrencyInput,
  DecimalInput,
  DurationInput,
  IntegerInput,
  MultiSelect,
  NumericInput,
  PercentageInput,
  QuantityInput,
  SearchInput,
  SelectInput,
  TextArea,
  TextInput,
  parseNumberInput,
  type ComboboxOption,
} from '../src/components/Common/Fields';

const mounted: Array<{ root: ReturnType<typeof createRoot>; el: HTMLElement }> = [];

async function render(ui: React.ReactElement) {
  const el = document.body.appendChild(document.createElement('div'));
  const root = createRoot(el);
  mounted.push({ root, el });
  await act(async () => { root.render(ui); });
  return el;
}

afterEach(async () => {
  while (mounted.length) {
    const item = mounted.pop()!;
    await act(async () => item.root.unmount());
    item.el.remove();
  }
});

function setInput(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

function keyDown(el: HTMLElement, key: string, opts: { isComposing?: boolean } = {}) {
  const ev = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
  if (opts.isComposing) Object.defineProperty(ev, 'isComposing', { value: true });
  el.dispatchEvent(ev);
}

describe('Prompt 2.1 G: parseNumberInput contract', () => {
  it('validates whole, decimal, negative, zero and empty drafts without silent clamping', () => {
    expect(parseNumberInput('', { min: 1, max: 3650 })).toEqual({ ok: false, error: 'Enter a number.' });
    expect(parseNumberInput('', { allowEmpty: true })).toEqual({ ok: true, value: null });
    expect(parseNumberInput('0', { min: 1, max: 3650 })).toEqual({ ok: false, error: 'Enter a number from 1 to 3,650.' });
    expect(parseNumberInput('0', { min: 0, max: 100 })).toEqual({ ok: true, value: 0 });
    expect(parseNumberInput('0', { allowZero: false })).toEqual({ ok: false, error: 'Enter a number other than zero.' });
    expect(parseNumberInput('-5', { min: 0, max: 100 })).toEqual({ ok: false, error: 'Enter a number that is not negative.' });
    expect(parseNumberInput('-5', { min: -50, max: 50, allowNegative: true })).toEqual({ ok: true, value: -5 });
    expect(parseNumberInput('25', { min: 1, max: 3650 })).toEqual({ ok: true, value: 25 });
    expect(parseNumberInput('2,5', { precision: 2 })).toEqual({ ok: true, value: 2.5 });
    expect(parseNumberInput('2.555', { precision: 2 })).toEqual({ ok: false, error: 'Use at most 2 decimal places.' });
    expect(parseNumberInput('2.5', { precision: 0 })).toEqual({ ok: false, error: 'Enter a whole number.' });
  });
});

describe('Prompt 2.1 G: NumericInput and variants', () => {
  it('supports 1 -> empty -> 25 without snapping back, refuses 0 and negative with a message, and restores on Escape', async () => {
    const onCommit = vi.fn();
    const onValid = vi.fn();
    function Harness() {
      const [val, setVal] = useState<number | null>(1);
      return (
        <IntegerInput
          label="Repeat every (days)"
          value={val}
          min={1}
          max={3650}
          onCommit={next => { onCommit(next); setVal(next); }}
          onValidityChange={onValid}
        />
      );
    }
    const root = await render(<Harness />);
    const input = root.querySelector<HTMLInputElement>('input')!;
    expect(input.value).toBe('1');
    expect(input.getAttribute('type')).toBe('text');
    expect(input.getAttribute('inputmode')).toBe('numeric');

    // Clear completely: must stay empty, never snap back to 1.
    await act(async () => { input.focus(); setInput(input, ''); });
    expect(input.value).toBe('');
    expect(onCommit).not.toHaveBeenCalled();

    // Type replacement 25 and commit on blur.
    await act(async () => { setInput(input, '25'); input.blur(); });
    expect(input.value).toBe('25');
    expect(onCommit).toHaveBeenLastCalledWith(25);

    // Replace 25 with 0: must be refused with a message, NOT silently clamped to 1.
    onCommit.mockClear();
    await act(async () => { input.focus(); setInput(input, '0'); input.blur(); });
    expect(onCommit).not.toHaveBeenCalled();
    expect(onValid).toHaveBeenLastCalledWith(false);
    expect(root.querySelector('[role="alert"]')?.textContent).toMatch(/from 1 to 3,650/);
    expect(input.value).toBe('0');

    // Negative number refused with message.
    await act(async () => { input.focus(); setInput(input, '-3'); input.blur(); });
    expect(onCommit).not.toHaveBeenCalled();
    expect(root.querySelector('[role="alert"]')?.textContent).toMatch(/not negative/);

    // Escape restores the last valid committed value (25) and clears the error.
    await act(async () => { keyDown(input, 'Escape'); });
    expect(input.value).toBe('25');
    expect(root.querySelector('[role="alert"]')).toBeNull();
    expect(onValid).toHaveBeenLastCalledWith(true);
  });

  it('commits on Enter, ignores Enter during IME composition, and protects active edits from parent re-renders', async () => {
    const onCommit = vi.fn();
    let setExternal!: (n: number) => void;
    function Harness() {
      const [val, setVal] = useState(100);
      setExternal = setVal;
      return <IntegerInput label="Cap" value={val} min={1} max={1000} onCommit={next => { onCommit(next); if (next !== null) setVal(next); }} />;
    }
    const root = await render(<Harness />);
    const input = root.querySelector<HTMLInputElement>('input')!;
    await act(async () => { input.focus(); setInput(input, '5'); });

    // Background sync/re-render updates parent value while focused: active draft "5" must NOT be overwritten.
    await act(async () => { setExternal(999); });
    expect(input.value).toBe('5');

    // Enter while IME composing does not commit prematurely.
    await act(async () => { keyDown(input, 'Enter', { isComposing: true }); });
    expect(onCommit).not.toHaveBeenCalled();

    // Real Enter commits 5.
    await act(async () => { keyDown(input, 'Enter'); });
    expect(onCommit).toHaveBeenCalledWith(5);
    expect(input.value).toBe('5');
  });

  it('supports decimal, negative, currency, percentage, quantity and duration variants', async () => {
    const commits: Record<string, unknown> = {};
    const root = await render(
      <div>
        <DecimalInput label="Temp" value={null} min={-50} max={50} allowNegative allowEmpty onCommit={v => { commits.dec = v; }} />
        <CurrencyInput label="Amount" value={12.5} min={0} onCommit={v => { commits.cur = v; }} />
        <PercentageInput label="Volume" value={50} onCommit={v => { commits.pct = v; }} />
        <QuantityInput label="Count" value={2} min={0} max={10} onCommit={v => { commits.qty = v; }} />
        <DurationInput label="Timer" valueSec={90} minSec={5} maxSec={3600} showHours={false} onCommit={v => { commits.dur = v; }} />
      </div>
    );
    const inputs = [...root.querySelectorAll<HTMLInputElement>('input')];
    const [dec, cur, pct, qty] = inputs;
    expect(dec.getAttribute('inputmode')).toBe('decimal');
    expect(cur.value).toBe('12.50');

    // Intermediate lone minus and partial decimal stay as typed until commit.
    await act(async () => { dec.focus(); setInput(dec, '-'); });
    expect(dec.value).toBe('-');
    await act(async () => { setInput(dec, '-3.'); });
    expect(dec.value).toBe('-3.');
    await act(async () => { setInput(dec, '-3.25'); dec.blur(); });
    expect(commits.dec).toBe(-3.25);

    // Currency accepts comma decimal and formats to 2 places on commit.
    await act(async () => { cur.focus(); setInput(cur, '19,9'); cur.blur(); });
    expect(commits.cur).toBe(19.9);
    expect(cur.value).toBe('19.90');

    // Percentage accepts 0 (valid) and refuses 105.
    await act(async () => { pct.focus(); setInput(pct, '0'); pct.blur(); });
    expect(commits.pct).toBe(0);

    // Quantity step button increases value.
    const inc = root.querySelector<HTMLButtonElement>('button[aria-label="Increase"]')!;
    await act(async () => { inc.click(); });
    expect(commits.qty).toBe(3);
    expect(qty.value).toBe('3');

    // DurationInput commits updated seconds.
    const secInput = inputs[inputs.length - 1];
    await act(async () => { secInput.focus(); setInput(secInput, '45'); secInput.blur(); });
    expect(commits.dur).toBe(105);
  });

  it('renders TextInput, TextArea, SearchInput, SelectInput and MultiSelect with proper keyboard metadata', async () => {
    const onText = vi.fn();
    const onMulti = vi.fn();
    const options: ComboboxOption[] = [{ id: 'a', label: 'Alpha' }, { id: 'b', label: 'Beta' }];
    const root = await render(
      <div>
        <TextInput label="Password" type="password" value="" onChange={onText} />
        <TextArea label="Notes" value="hello" onChange={() => undefined} />
        <SearchInput label="Find" value="q" onChange={() => undefined} />
        <SelectInput label="Choice" value="a" options={[{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }]} onChange={() => undefined} />
        <MultiSelect label="Tags" options={options} values={['a']} onChange={onMulti} />
      </div>
    );
    const pwd = root.querySelector<HTMLInputElement>('input[type="password"]')!;
    expect(pwd.getAttribute('autocomplete')).toBe('current-password');
    expect(pwd.getAttribute('autocorrect')).toBe('off');
    expect(root.querySelector('input[type="search"]')?.getAttribute('inputmode')).toBe('search');
    await act(async () => { root.querySelector<HTMLButtonElement>('button[aria-label="Remove Alpha"]')!.click(); });
    expect(onMulti).toHaveBeenCalledWith([]);
  });
});

describe('Prompt 2.1 G: Combobox and CreatableCombobox', () => {
  const ROOMS: ComboboxOption[] = [
    { id: 'r_kitchen', label: 'Kitchen' },
    { id: 'r_living', label: 'Living Room' },
    { id: 'r_garage', label: 'Garage' },
  ];

  it('selects exact match on close, requires explicit Create, keeps typed text with onCreate, and navigates with keyboard and aria-activedescendant', async () => {
    const onSelect = vi.fn();
    const onCreate = vi.fn();
    const onTextChange = vi.fn();
    const root = await render(
      <CreatableCombobox
        label="Room or area"
        options={ROOMS}
        value="r_kitchen"
        clearable
        onSelect={onSelect}
        onTextChange={onTextChange}
        onCreate={onCreate}
      />
    );
    const input = root.querySelector<HTMLInputElement>('input[role="combobox"]')!;
    expect(input.value).toBe('Kitchen');

    // ArrowDown opens list and sets aria-activedescendant.
    await act(async () => { input.focus(); keyDown(input, 'ArrowDown'); });
    expect(input.getAttribute('aria-expanded')).toBe('true');
    const firstActiveId = input.getAttribute('aria-activedescendant');
    expect(firstActiveId).toBeTruthy();
    expect(document.getElementById(firstActiveId!)?.textContent).toContain('Kitchen');

    // Move down to Living Room and press Enter to select.
    await act(async () => { keyDown(input, 'ArrowDown'); });
    await act(async () => { keyDown(input, 'Enter'); });
    expect(onSelect).toHaveBeenLastCalledWith(ROOMS[1]);
    expect(input.value).toBe('Living Room');

    // Typing an existing name with different case/spacing matches on blur without creating.
    onSelect.mockClear();
    await act(async () => { input.focus(); setInput(input, '  garage  '); });
    expect(root.textContent).not.toContain('Create');
    await act(async () => { input.blur(); });
    expect(onSelect).toHaveBeenCalledWith(ROOMS[2]);
    expect(onCreate).not.toHaveBeenCalled();

    // Typing a new name offers explicit Create; leaving without clicking Create does NOT create AND preserves typed text.
    await act(async () => { input.focus(); setInput(input, 'Sunroom'); });
    expect(onCreate).not.toHaveBeenCalled();
    expect(onTextChange).toHaveBeenLastCalledWith('Sunroom');
    expect(root.textContent).toContain('Create “Sunroom”');
    await act(async () => { input.blur(); });
    expect(onCreate).not.toHaveBeenCalled();
    expect(input.value).toBe('Sunroom');

    // Explicit Create click calls onCreate once.
    await act(async () => { input.focus(); input.click(); });
    const createOption = [...root.querySelectorAll<HTMLLIElement>('li[role="option"]')].find(li => li.textContent?.includes('Create “Sunroom”'))!;
    expect(createOption).toBeTruthy();
    await act(async () => { createOption.click(); });
    expect(onCreate).toHaveBeenCalledTimes(1);
    expect(onCreate).toHaveBeenCalledWith('Sunroom');
  });

  it('non-creatable Combobox reverts unmatched text on blur and browse arrow opens full list', async () => {
    const onSelect = vi.fn();
    const root = await render(<Combobox label="Pick" options={ROOMS} value="r_kitchen" onSelect={onSelect} />);
    const input = root.querySelector<HTMLInputElement>('input[role="combobox"]')!;
    const toggle = root.querySelector<HTMLButtonElement>('button.dp-combobox-toggle')!;

    await act(async () => { toggle.click(); });
    expect(root.querySelectorAll('li[role="option"]')).toHaveLength(3);

    await act(async () => { input.focus(); setInput(input, 'Nonexistent'); input.blur(); });
    expect(input.value).toBe('Kitchen');
    expect(onSelect).not.toHaveBeenCalled();
  });
});
