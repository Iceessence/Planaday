// Prompt 2.2 (S30.02, S25.04–S25.06): the parameterized numeric editing regression matrix, run against every shared
// numeric field the 2.2 rollout uses (IntegerInput, DecimalInput, CurrencyInput), plus the component contract:
// existing, empty, default, required, optional, disabled, readOnly, focus, composition, clipboard, selection, errors,
// confirm, cancel, external state, unmount, stable identity and accessibility.
//
// Each case drives the real component through DOM input events and checks what reaches the owner (onCommit), what
// the field shows and what it reports to its form (onValidityChange). Rendered-view integration lives in
// tests/formIntegration22.test.tsx.
import React, { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CurrencyInput, DecimalInput, IntegerInput, parseNumberInput } from '../src/components/Common/Fields';

const mounted: Array<{ root: ReturnType<typeof createRoot>; el: HTMLElement }> = [];

async function render(ui: React.ReactElement) {
  const el = document.body.appendChild(document.createElement('div'));
  const root = createRoot(el);
  mounted.push({ root, el });
  await act(async () => { root.render(ui); });
  return { el, root };
}

afterEach(async () => {
  while (mounted.length) {
    const item = mounted.pop()!;
    await act(async () => item.root.unmount());
    item.el.remove();
  }
});

function setInput(el: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

function keyDown(el: HTMLElement, key: string, opts: { isComposing?: boolean } = {}) {
  const ev = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
  if (opts.isComposing) Object.defineProperty(ev, 'isComposing', { value: true });
  el.dispatchEvent(ev);
}

type FieldProps = Record<string, unknown>;
type Variant = {
  name: string;
  Comp: React.FC<any>;
  /** What the field shows for a committed value. */
  shown: (value: number | null) => string;
  decimals: boolean;
};

const VARIANTS: Variant[] = [
  { name: 'IntegerInput', Comp: IntegerInput, shown: v => (v === null ? '' : String(v)), decimals: false },
  { name: 'DecimalInput', Comp: DecimalInput, shown: v => (v === null ? '' : String(v)), decimals: true },
  { name: 'CurrencyInput', Comp: CurrencyInput, shown: v => (v === null ? '' : v.toFixed(2)), decimals: true },
];

interface Probe {
  commits: Array<number | null>;
  validity: boolean[];
  /** Replaces the owner's value from outside, as a sync or another device would. */
  setExternal: (value: number | null) => void;
  /** Re-renders the owner without changing the value. */
  rerender: () => void;
}

function Owner({ v, initial, props, probe, label = 'Amount' }: { v: Variant; initial: number | null; props: FieldProps; probe: Probe; label?: string }) {
  const [value, setValue] = useState<number | null>(initial);
  const [, setTick] = useState(0);
  probe.setExternal = setValue;
  probe.rerender = () => setTick(t => t + 1);
  const Comp = v.Comp;
  return (
    <Comp label={label} value={value} {...props}
      onCommit={(next: number | null) => { probe.commits.push(next); setValue(next); }}
      onValidityChange={(ok: boolean) => probe.validity.push(ok)} />
  );
}

async function mount(v: Variant, initial: number | null, props: FieldProps = {}) {
  const probe: Probe = { commits: [], validity: [], setExternal: () => {}, rerender: () => {} };
  const { el, root } = await render(<Owner v={v} initial={initial} props={{ min: 1, max: 3650, ...props }} probe={probe} />);
  const input = el.querySelector('input.dp-numeric-input') as HTMLInputElement;
  const alert = () => el.querySelector('[role="alert"]')?.textContent ?? null;
  const typeSteps = async (...steps: string[]) => {
    await act(async () => { input.focus(); });
    for (const step of steps) await act(async () => { setInput(input, step); });
  };
  const blur = async () => act(async () => { input.blur(); });
  return { el, root, input, probe, alert, typeSteps, blur };
}

describe.each(VARIANTS)('S30.02 numeric matrix: $name', v => {
  it('1 → 25: clearing does not snap back to a default, and only 25 is committed', async () => {
    const f = await mount(v, 1);
    await f.typeSteps('');
    expect(f.input.value).toBe('');
    await f.typeSteps('2', '25');
    expect(f.input.value).toBe('25');
    expect(f.probe.commits).toEqual([]);
    await f.blur();
    expect(f.probe.commits).toEqual([25]);
    expect(f.input.value).toBe(v.shown(25));
  });

  it('100 → 5: deleting digit by digit never commits an intermediate value', async () => {
    const f = await mount(v, 100);
    await f.typeSteps('10', '1', '', '5');
    expect(f.probe.commits).toEqual([]);
    await f.blur();
    expect(f.probe.commits).toEqual([5]);
  });

  it('clearing a required field refuses the commit, keeps the empty draft and holds the form', async () => {
    const f = await mount(v, 7);
    await f.typeSteps('');
    await f.blur();
    expect(f.probe.commits).toEqual([]);
    expect(f.input.value).toBe('');
    expect(f.alert()).toBe('Enter a number.');
    expect(f.input.getAttribute('aria-invalid')).toBe('true');
    expect(f.probe.validity.at(-1)).toBe(false);
  });

  it('clearing an optional field commits null (absent), not zero or a default', async () => {
    const f = await mount(v, 7, { allowEmpty: true });
    await f.typeSteps('');
    await f.blur();
    expect(f.probe.commits).toEqual([null]);
    expect(f.input.value).toBe('');
    expect(f.alert()).toBeNull();
  });

  it('zero is accepted where the range allows it and refused (not clamped) where it does not', async () => {
    const allowed = await mount(v, 5, { min: 0 });
    await allowed.typeSteps('0');
    await allowed.blur();
    expect(allowed.probe.commits).toEqual([0]);

    const refused = await mount(v, 5);
    await refused.typeSteps('0');
    await refused.blur();
    expect(refused.probe.commits).toEqual([]);
    expect(refused.input.value).toBe('0');
    expect(refused.alert()).toBe('Enter a number from 1 to 3,650.');
  });

  it('-5 is refused unless negatives are allowed', async () => {
    const refused = await mount(v, 5, { min: 0 });
    await refused.typeSteps('-5');
    await refused.blur();
    expect(refused.probe.commits).toEqual([]);
    expect(refused.alert()).toBe('Enter a number that is not negative.');
    expect(refused.input.value).toBe('-5');

    const allowed = await mount(v, 5, { min: -100, max: 100 });
    expect(allowed.input.inputMode).toBe('decimal'); // a keyboard with a minus key
    await allowed.typeSteps('-', '-5');
    await allowed.blur();
    expect(allowed.probe.commits).toEqual([-5]);
  });

  it('12.75 is committed exactly where decimals are allowed and refused in a whole-number field', async () => {
    const f = await mount(v, 1);
    await f.typeSteps('12.75');
    await f.blur();
    if (v.decimals) {
      expect(f.probe.commits).toEqual([12.75]);
      expect(f.input.value).toBe('12.75');
    } else {
      expect(f.probe.commits).toEqual([]);
      expect(f.alert()).toBe('Enter a whole number.');
    }
  });

  it('select-all then type replaces the whole value', async () => {
    const f = await mount(v, 250);
    await act(async () => { f.input.focus(); f.input.select(); });
    expect(f.input.selectionStart).toBe(0);
    expect(f.input.selectionEnd).toBe(f.input.value.length);
    await f.typeSteps('7');
    await f.blur();
    expect(f.probe.commits).toEqual([7]);
  });

  it('pasting 250 commits 250; pasting text is refused and left visible for correction', async () => {
    const f = await mount(v, 1);
    await act(async () => {
      f.input.focus();
      f.input.dispatchEvent(new Event('paste', { bubbles: true, cancelable: true }));
      setInput(f.input, '250');
    });
    await f.blur();
    expect(f.probe.commits).toEqual([250]);

    await f.typeSteps('abc');
    await f.blur();
    expect(f.probe.commits).toEqual([250]);
    expect(f.input.value).toBe('abc');
    expect(f.alert()).toMatch(v.decimals ? /Enter a number, such as 2\.5\./ : /Enter a whole number\./);
  });

  it('deleting a middle digit keeps the caret where it was across owner re-renders', async () => {
    const f = await mount(v, 1234, { max: 100000 });
    const start = f.input.value; // "1234" or "1234.00"
    await f.typeSteps(start.slice(0, 2) + start.slice(3));
    await act(async () => { f.input.setSelectionRange(2, 2); });
    await act(async () => { f.probe.rerender(); });
    expect(f.input.selectionStart).toBe(2);
    expect(f.input.value).toBe(start.slice(0, 2) + start.slice(3));
    await f.blur();
    expect(f.probe.commits).toEqual([124]);
  });

  it('enforces min and max at the boundaries without clamping', async () => {
    const f = await mount(v, 10);
    await f.typeSteps('3650');
    await f.blur();
    await f.typeSteps('3651');
    await f.blur();
    expect(f.probe.commits).toEqual([3650]);
    expect(f.input.value).toBe('3651');
    expect(f.alert()).toBe('Enter a number from 1 to 3,650.');
    await f.typeSteps('1');
    await f.blur();
    expect(f.probe.commits).toEqual([3650, 1]);
    expect(f.alert()).toBeNull();
  });

  it('refuses a number too large to store exactly instead of saving a different one', async () => {
    const f = await mount(v, 1, { min: undefined, max: undefined });
    await f.typeSteps('9007199254740993');
    await f.blur();
    expect(f.probe.commits).toEqual([]);
    expect(f.alert()).toBe('Enter a smaller number.');
    await f.typeSteps('1e9');
    await f.blur();
    expect(f.probe.commits).toEqual([]);
  });

  it('reads leading zeros as the number they spell', async () => {
    const f = await mount(v, 1);
    await f.typeSteps('007');
    await f.blur();
    expect(f.probe.commits).toEqual([7]);
    expect(f.input.value).toBe(v.shown(7));
  });

  it('Escape cancels the edit, restores the committed value and releases the form', async () => {
    const f = await mount(v, 40);
    await f.typeSteps('99');
    await act(async () => { keyDown(f.input, 'Escape'); });
    expect(f.input.value).toBe(v.shown(40));
    await f.typeSteps('');
    await f.blur();
    expect(f.probe.validity.at(-1)).toBe(false);
    await act(async () => { f.input.focus(); keyDown(f.input, 'Escape'); });
    expect(f.alert()).toBeNull();
    expect(f.probe.validity.at(-1)).toBe(true);
    await f.blur();
    expect(f.probe.commits).toEqual([]);
  });

  it('keeps the draft when a sync changes the value during editing, and commits the user value on blur', async () => {
    const f = await mount(v, 30);
    await f.typeSteps('2');
    await act(async () => { f.probe.setExternal(60); });
    expect(f.input.value).toBe('2');
    await f.blur();
    expect(f.probe.commits).toEqual([2]);
  });

  it('shows a synced value immediately when the field is not being edited', async () => {
    const f = await mount(v, 30);
    await act(async () => { f.probe.setExternal(60); });
    expect(f.input.value).toBe(v.shown(60));
    expect(f.probe.commits).toEqual([]);
  });

  it('reopening shows the committed value, and an unmounted field releases its form', async () => {
    const f = await mount(v, 30);
    await f.typeSteps('45');
    await f.blur();
    await f.typeSteps('');
    await f.blur();
    expect(f.probe.validity.at(-1)).toBe(false);
    await act(async () => f.root.unmount());
    expect(f.probe.validity.at(-1)).toBe(true);
    mounted.splice(mounted.findIndex(m => m.root === f.root), 1);

    const again = await mount(v, f.probe.commits.at(-1) ?? null);
    expect(again.input.value).toBe(v.shown(45));
  });

  it('switching records (a keyed field) never carries a draft into the next record', async () => {
    const commits: Array<[string, number | null]> = [];
    const values: Record<string, number> = { a: 10, b: 20 };
    const Comp = v.Comp;
    const Switcher = ({ id }: { id: 'a' | 'b' }) => (
      <Comp key={id} label="Amount" value={values[id]} min={1} max={3650}
        onCommit={(next: number | null) => { commits.push([id, next]); if (next !== null) values[id] = next; }} />
    );
    const { el, root } = await render(<Switcher id="a" />);
    let input = el.querySelector('input') as HTMLInputElement;
    await act(async () => { input.focus(); setInput(input, '15'); input.blur(); });
    await act(async () => { input.focus(); setInput(input, '99'); });
    // The record changes while a draft is open (for example a sync replaced the selection).
    await act(async () => { root.render(<Switcher id="b" />); });
    input = el.querySelector('input') as HTMLInputElement;
    expect(input.value).toBe(v.shown(20));
    await act(async () => { input.focus(); input.blur(); });
    expect(commits).toEqual([['a', 15]]);
    expect(values).toEqual({ a: 15, b: 20 });
  });

  it('a form submitted with Enter or Save sees the latest typed value', async () => {
    const submitted: Array<number | null> = [];
    const Comp = v.Comp;
    function Form() {
      const [value, setValue] = useState<number | null>(1);
      const [invalid, setInvalid] = useState(false);
      return (
        <form onSubmit={e => { e.preventDefault(); if (!invalid) submitted.push(value); }}>
          <Comp label="Servings" value={value} min={1} max={1000} onCommit={setValue} onValidityChange={(ok: boolean) => setInvalid(!ok)} />
          <button type="submit" disabled={invalid}>Save</button>
        </form>
      );
    }
    const { el } = await render(<Form />);
    const input = el.querySelector('input') as HTMLInputElement;
    const form = el.querySelector('form') as HTMLFormElement;
    const save = el.querySelector('button[type="submit"]') as HTMLButtonElement;

    // Enter commits, then the form submits in the same gesture.
    await act(async () => { input.focus(); setInput(input, '25'); keyDown(input, 'Enter'); });
    await act(async () => { form.requestSubmit(); });
    expect(submitted).toEqual([25]);

    // Tapping Save blurs the field first, which commits it.
    await act(async () => { input.focus(); setInput(input, '30'); input.blur(); });
    await act(async () => { save.click(); });
    expect(submitted).toEqual([25, 30]);

    // An invalid draft holds Save: nothing is submitted.
    await act(async () => { input.focus(); setInput(input, '0'); input.blur(); });
    expect(save.disabled).toBe(true);
    await act(async () => { save.click(); });
    expect(submitted).toEqual([25, 30]);
  });

  it('ignores Enter while an IME composition is open', async () => {
    const f = await mount(v, 5);
    await f.typeSteps('12');
    await act(async () => { keyDown(f.input, 'Enter', { isComposing: true }); });
    expect(f.probe.commits).toEqual([]);
    await act(async () => { keyDown(f.input, 'Enter'); });
    expect(f.probe.commits).toEqual([12]);
  });

  it('disabled and readOnly fields are distinct and never commit', async () => {
    const disabled = await mount(v, 5, { disabled: true });
    expect(disabled.input.disabled).toBe(true);
    const readOnly = await mount(v, 5, { readOnly: true });
    expect(readOnly.input.readOnly).toBe(true);
    expect(readOnly.input.disabled).toBe(false);
    await act(async () => { readOnly.input.focus(); readOnly.input.blur(); });
    expect(readOnly.probe.commits).toEqual([]);
  });

  it('is labelled, describes its error, and keeps one stable input element', async () => {
    const f = await mount(v, 5);
    const label = f.el.querySelector(`label[for="${f.input.id}"]`);
    expect(label?.textContent).toContain('Amount');
    expect(f.input.type).toBe('text');
    expect(f.input.getAttribute('autocomplete')).toBe('off');
    await f.typeSteps('0');
    await f.blur();
    const alert = f.el.querySelector('[role="alert"]') as HTMLElement;
    expect(f.input.getAttribute('aria-describedby') ?? '').toContain(alert.id);
    await f.typeSteps('8');
    await f.blur();
    expect(f.el.querySelector('input.dp-numeric-input')).toBe(f.input);
  });
});

describe('S30.02 decimal partials, precision and locale separators', () => {
  const decimal = VARIANTS[1];
  const currency = VARIANTS[2];

  it.each([
    ['-', null],
    ['.', null],
    ['-.', null],
    ['0.', 0],
    ['12.', 12],
  ])('partial "%s" never commits while typing and resolves on blur to %s', async (partial, result) => {
    const f = await mount(decimal, 5, { min: -100, max: 100 });
    await f.typeSteps(partial);
    expect(f.probe.commits).toEqual([]);
    expect(f.alert()).toBeNull();
    await f.blur();
    if (result === null) {
      expect(f.probe.commits).toEqual([]);
      expect(f.input.value).toBe(partial);
      expect(f.alert()).toBe('Enter a number, such as 2.5.');
    } else {
      expect(f.probe.commits).toEqual([result]);
      expect(f.input.value).toBe(String(result));
    }
  });

  it('keeps financial precision: cents are exact and a third decimal is refused, never rounded', async () => {
    const f = await mount(currency, 0, { min: 0, max: 1_000_000 });
    await f.typeSteps('19.99');
    await f.blur();
    await f.typeSteps('12.755');
    await f.blur();
    expect(f.probe.commits).toEqual([19.99]);
    expect(f.alert()).toBe('Use at most 2 decimal places.');
    await f.typeSteps('0.1');
    await f.blur();
    expect(f.probe.commits).toEqual([19.99, 0.1]);
    expect(f.input.value).toBe('0.10');
  });

  it('honors a field precision of 1, 3 or 6 places', async () => {
    const one = await mount(decimal, 5, { min: 1, max: 10, precision: 1 });
    await one.typeSteps('7.25');
    await one.blur();
    expect(one.alert()).toBe('Use at most 1 decimal place.');
    const three = await mount(decimal, 1, { min: 0, max: 100000, precision: 3 });
    await three.typeSteps('2.125');
    await three.blur();
    expect(three.probe.commits).toEqual([2.125]);
    const six = await mount(decimal, 1, { min: -1e12, max: 1e12, precision: 6 });
    await six.typeSteps('-0.000001');
    await six.blur();
    expect(six.probe.commits).toEqual([-0.000001]);
  });

  it.each([
    ['12,75', 12.75],
    ['1,234.56', 1234.56],
    ['1.234,56', 1234.56],
    ['1 234,5', 1234.5],
    ['1 234,5', 1234.5],
    ['1,234,567', 1234567],
    ['0,234', 0.234],
    ['1234,567', 1234.567],
  ])('reads "%s" as %s', (text, value) => {
    expect(parseNumberInput(text, { precision: 3, max: 1e9 })).toEqual({ ok: true, value });
  });

  it('refuses an ambiguous thousands-or-decimal comma instead of guessing', () => {
    for (const text of ['1,234', '12,345', '-123,456']) {
      expect(parseNumberInput(text, { precision: 3, min: -1e6, max: 1e6 })).toEqual({
        ok: false, error: 'Use a point for decimals (1.234) or no separator for thousands (1234).',
      });
    }
    expect(parseNumberInput('1,5', { precision: 2 })).toEqual({ ok: true, value: 1.5 });
  });

  it('live fields (commitOnChange) report each valid value as typed and skip partials', async () => {
    const f = await mount(decimal, null, { min: -1e15, max: 1e15, precision: 10, allowNegative: true, allowEmpty: true, commitOnChange: true });
    await f.typeSteps('-', '-1', '-1.', '-1.5', '-1.5x');
    expect(f.probe.commits).toEqual([-1, -1.5]);
    expect(f.input.value).toBe('-1.5x');
  });
});

describe('S30.02 required/optional and default handling', () => {
  it('an empty value renders as an empty field (no premature default) and stays empty until typed', async () => {
    const onCommit = vi.fn();
    const { el } = await render(<IntegerInput label="Limit" value={null} allowEmpty min={1} max={10} onCommit={onCommit} />);
    const input = el.querySelector('input') as HTMLInputElement;
    expect(input.value).toBe('');
    await act(async () => { input.focus(); input.blur(); });
    expect(onCommit).not.toHaveBeenCalled();
  });

  it('marks a required field as required for assistive technology', async () => {
    const { el } = await render(<IntegerInput label="Servings" required value={2} min={1} max={10} onCommit={() => {}} />);
    expect((el.querySelector('input') as HTMLInputElement).required).toBe(true);
  });
});
