// Prompt 2.1 (S25.05): the shared input controls. Every editable field in Planaday is meant to use one of these
// logical controls, so typing, IME composition, paste, selection and the Android keyboard behave the same everywhere.
//
// Rules every control follows:
//  - The text being typed (the raw draft) is kept apart from the last committed value. Nothing is clamped,
//    defaulted, rounded or reformatted while typing: an empty field, a lone minus sign or "3." stay as typed.
//  - Numbers are validated when committed (blur, Enter or the form's Save), never per keystroke. An invalid draft
//    shows an error and is not committed; the last valid value stays in effect until it is fixed or Escape restores it.
//  - The keyboard matches the field: `inputMode` numeric or decimal (decimal and negative values get a text field so
//    the minus key and separator are available), email, url, search; passwords are never autocorrected.
//  - A parent's new value only replaces the draft while the field is not being edited, so a sync or re-render never
//    overwrites what the user is typing.
//
// Controls: TextInput, TextArea, NumericInput, IntegerInput, DecimalInput, CurrencyInput, PercentageInput,
// QuantityInput, DurationInput, SearchInput, SelectInput, Combobox, CreatableCombobox, MultiSelect and FieldWrapper.
// Each is a thin variant of the same few pieces. Developer guidance: docs/development-program/INPUT_CONTROLS.md.

import React, { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Plus, Search, X } from 'lucide-react';
import '../../styles/fields.css';
import { useListboxPlacement } from '../../core/listboxPlacement';

export type EnterActionMode = 'auto' | 'next' | 'done' | 'submit';

function mergeRefs<T>(...refs: Array<React.Ref<T> | undefined>): React.RefCallback<T> {
  return (node) => {
    for (const ref of refs) {
      if (!ref) continue;
      if (typeof ref === 'function') ref(node);
      else (ref as React.MutableRefObject<T | null>).current = node;
    }
  };
}

/** True when touch/Phone IME conventions apply (multi-field form IME Done/Next should advance or dismiss, never accidentally submit). */
export function isTouchOrPhoneImeContext(): boolean {
  if (typeof document === 'undefined') return false;
  const { dataset } = document.documentElement;
  if (dataset.presentation === 'phone' || dataset.keyboardInset === 'true' || dataset.keyboardOpen === 'true') return true;
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    try {
      if (window.matchMedia('(pointer: coarse)').matches) return true;
    } catch {
      // ignore unsupported media queries
    }
  }
  return false;
}

/** Enabled, visible editable fields inside a <form>, in DOM tab order. */
export function getFormEditableFields(form: HTMLFormElement): HTMLElement[] {
  const candidates = Array.from(form.querySelectorAll<HTMLElement>('input, textarea, select'));
  return candidates.filter((el) => {
    if ((el as HTMLInputElement).disabled || (el as HTMLInputElement).readOnly) return false;
    if (el.tabIndex < 0) return false;
    if (el.tagName === 'INPUT') {
      const t = (el as HTMLInputElement).type;
      if (['hidden', 'submit', 'button', 'reset', 'image', 'checkbox', 'radio', 'file', 'color', 'range'].includes(t)) return false;
    }
    if (el.closest('[hidden], [aria-hidden="true"]')) return false;
    return true;
  });
}

function resolveAutoEnterKeyHint(
  el: HTMLInputElement | null,
  enterAction: EnterActionMode,
  explicitHint?: React.InputHTMLAttributes<HTMLInputElement>['enterKeyHint'],
): NonNullable<React.InputHTMLAttributes<HTMLInputElement>['enterKeyHint']> {
  if (explicitHint) return explicitHint;
  if (enterAction === 'next') return 'next';
  if (enterAction === 'done' || enterAction === 'submit') return 'done';
  const form = el?.form;
  if (form) {
    const fields = getFormEditableFields(form);
    const idx = el ? fields.indexOf(el) : -1;
    if (fields.length >= 2 && idx >= 0 && idx < fields.length - 1) return 'next';
  }
  return 'done';
}

function applyEnterAction(
  event: React.KeyboardEvent<HTMLInputElement>,
  enterAction: EnterActionMode,
  valid: boolean,
): void {
  const input = event.currentTarget;
  if (!valid) {
    // Never let an invalid field submit its enclosing form via Enter/IME Done.
    event.preventDefault();
    return;
  }
  const form = input.form;
  if (enterAction === 'submit') return;
  if (enterAction === 'next') {
    event.preventDefault();
    if (form) {
      const fields = getFormEditableFields(form);
      const idx = fields.indexOf(input);
      if (idx >= 0 && idx < fields.length - 1) {
        const next = fields[idx + 1];
        next.focus();
        next.scrollIntoView?.({ block: 'nearest' });
        return;
      }
    }
    input.blur();
    return;
  }
  if (enterAction === 'done') {
    event.preventDefault();
    input.blur();
    return;
  }
  // enterAction === 'auto':
  // Preserve hardware-keyboard Enter-to-submit on desktop, and preserve single-field quick-add submit everywhere.
  if (!isTouchOrPhoneImeContext()) return;
  if (!form) {
    // Standalone inline control on touch/Phone: Done dismisses the soft keyboard after committing.
    event.preventDefault();
    input.blur();
    return;
  }
  const fields = getFormEditableFields(form);
  if (fields.length <= 1) return; // single-field form submits naturally
  event.preventDefault();
  const idx = fields.indexOf(input);
  if (idx >= 0 && idx < fields.length - 1) {
    const next = fields[idx + 1];
    next.focus();
    next.scrollIntoView?.({ block: 'nearest' });
  } else {
    input.blur();
  }
}

export interface FieldWrapperProps {
  label: React.ReactNode;
  /** Visually hide the label but keep it for assistive technology. */
  hideLabel?: boolean;
  hint?: React.ReactNode;
  error?: string | null;
  required?: boolean;
  unit?: React.ReactNode;
  className?: string;
  children: (ids: { inputId: string; describedBy: string | undefined; invalid: boolean }) => React.ReactNode;
}

/** Label, hint, unit and error around one control, wired together for assistive technology. */
export const FieldWrapper: React.FC<FieldWrapperProps> = ({ label, hideLabel, hint, error, required, unit, className, children }) => {
  const inputId = useId();
  const hintId = `${inputId}-hint`;
  const errorId = `${inputId}-error`;
  const describedBy = [hint ? hintId : '', error ? errorId : ''].filter(Boolean).join(' ') || undefined;
  const fieldRef = useRef<HTMLDivElement>(null);
  const errorRef = useRef<HTMLSpanElement>(null);
  // Prompt 2.2 (on-screen keyboard): an error that appears while its field still has focus (Done or Enter on the
  // keyboard) is brought into view. On a small phone with the keyboard open, the message below the field was left
  // behind a sheet's sticky footer. A field the user has already left is not scrolled to.
  useEffect(() => {
    const field = fieldRef.current;
    if (!error || !field || !field.contains(field.ownerDocument.activeElement)) return;
    errorRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [error]);
  return (
    <div ref={fieldRef} className={`dp-field${error ? ' has-error' : ''}${className ? ` ${className}` : ''}`}>
      <label htmlFor={inputId} className={hideLabel ? 'visually-hidden' : 'dp-field-label'}>
        {label}{required && <span aria-hidden="true" className="dp-field-required"> *</span>}
      </label>
      <div className="dp-field-control">
        {children({ inputId, describedBy, invalid: Boolean(error) })}
        {unit && <span className="dp-field-unit">{unit}</span>}
      </div>
      {hint && <span id={hintId} className="dp-field-hint">{hint}</span>}
      {error && <span ref={errorRef} id={errorId} className="dp-field-error" role="alert">{error}</span>}
    </div>
  );
};

type BaseFieldProps = {
  label: React.ReactNode;
  hideLabel?: boolean;
  hint?: React.ReactNode;
  required?: boolean;
  disabled?: boolean;
  readOnly?: boolean;
  className?: string;
  placeholder?: string;
  name?: string;
};

/** Keeps a draft while the field is edited and resynchronises it from the parent only while it is not. */
function useDraft<T>(value: T, format: (value: T) => string) {
  const [draft, setDraft] = useState(() => format(value));
  const editing = useRef(false);
  const formatRef = useRef(format);
  formatRef.current = format;
  useEffect(() => {
    if (!editing.current) setDraft(formatRef.current(value));
  }, [value]);
  return { draft, setDraft, editing };
}

export const TextInput: React.FC<BaseFieldProps & {
  value: string;
  onChange: (value: string) => void;
  /** Called on blur or Enter with the current text. */
  onCommit?: (value: string) => void;
  type?: 'text' | 'email' | 'url' | 'tel' | 'password';
  autoComplete?: string;
  maxLength?: number;
  enterKeyHint?: React.InputHTMLAttributes<HTMLInputElement>['enterKeyHint'];
  enterAction?: EnterActionMode;
  error?: string | null;
  inputRef?: React.Ref<HTMLInputElement>;
}> = ({ label, hideLabel, hint, required, disabled, readOnly, className, placeholder, name, value, onChange, onCommit, type = 'text',
  autoComplete = 'off', maxLength, enterKeyHint, enterAction = 'auto', error, inputRef }) => {
  const localRef = useRef<HTMLInputElement | null>(null);
  const [resolvedHint, setResolvedHint] = useState<React.InputHTMLAttributes<HTMLInputElement>['enterKeyHint']>(
    enterKeyHint ?? (enterAction === 'next' ? 'next' : 'done'),
  );
  useLayoutEffect(() => {
    const next = resolveAutoEnterKeyHint(localRef.current, enterAction, enterKeyHint);
    setResolvedHint(next);
  }, [enterAction, enterKeyHint]);
  return (
    <FieldWrapper label={label} hideLabel={hideLabel} hint={hint} required={required} error={error} className={className}>
      {({ inputId, describedBy, invalid }) => (
        <input ref={mergeRefs(localRef, inputRef)} id={inputId} name={name} className="dp-input" type={type} value={value} placeholder={placeholder}
          disabled={disabled} readOnly={readOnly} required={required} maxLength={maxLength} enterKeyHint={resolvedHint}
          autoComplete={type === 'password' ? 'current-password' : autoComplete}
          autoCorrect={type === 'password' || type === 'email' || type === 'url' ? 'off' : undefined}
          autoCapitalize={type === 'password' || type === 'email' || type === 'url' ? 'none' : undefined}
          spellCheck={type === 'password' || type === 'email' || type === 'url' ? false : undefined}
          inputMode={type === 'email' ? 'email' : type === 'url' ? 'url' : type === 'tel' ? 'tel' : undefined}
          aria-describedby={describedBy} aria-invalid={invalid || undefined}
          onFocus={event => {
            const next = resolveAutoEnterKeyHint(event.currentTarget, enterAction, enterKeyHint);
            event.currentTarget.setAttribute('enterkeyhint', next);
            if (next !== resolvedHint) setResolvedHint(next);
          }}
          onChange={event => onChange(event.target.value)}
          onBlur={event => onCommit?.(event.target.value)}
          onKeyDown={event => {
            if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
            onCommit?.(event.currentTarget.value);
            applyEnterAction(event, enterAction, !error);
          }} />
      )}
    </FieldWrapper>
  );
};

export const TextArea: React.FC<BaseFieldProps & {
  value: string;
  onChange: (value: string) => void;
  onCommit?: (value: string) => void;
  rows?: number;
  maxLength?: number;
  error?: string | null;
}> = ({ label, hideLabel, hint, required, disabled, readOnly, className, placeholder, name, value, onChange, onCommit, rows = 3, maxLength, error }) => (
  <FieldWrapper label={label} hideLabel={hideLabel} hint={hint} required={required} error={error} className={className}>
    {({ inputId, describedBy, invalid }) => (
      <textarea id={inputId} name={name} className="dp-input dp-textarea" value={value} placeholder={placeholder} rows={rows}
        disabled={disabled} readOnly={readOnly} required={required} maxLength={maxLength}
        aria-describedby={describedBy} aria-invalid={invalid || undefined}
        onChange={event => onChange(event.target.value)} onBlur={event => onCommit?.(event.target.value)} />
    )}
  </FieldWrapper>
);

export interface NumberRules {
  min?: number;
  max?: number;
  /** Digits after the decimal separator; 0 for whole numbers. */
  precision?: number;
  allowNegative?: boolean;
  /** Whether an empty field is a valid value (committed as null). */
  allowEmpty?: boolean;
  allowZero?: boolean;
}

export type NumberParseResult = { ok: true; value: number | null } | { ok: false; error: string };

/**
 * Prompt 2.2: reads the decimal and thousands separators of a draft. A point or a comma is the decimal separator;
 * pasted grouped numbers ("1,234.56", "1.234,56", "1 234,5") are read with their grouping removed. A lone comma
 * followed by exactly three digits ("1,234") could mean either 1234 or 1.234, so it is refused rather than guessed.
 */
function normalizeSeparators(draft: string): string | null {
  const text = draft.trim().replace(/[\s  ]+/g, '');
  if (/^[-+]?\d{1,3}(,\d{3})+\.\d*$/.test(text)) return text.replace(/,/g, '');
  if (/^[-+]?\d{1,3}(\.\d{3})+,\d*$/.test(text)) return text.replace(/\./g, '').replace(',', '.');
  if (/^[-+]?[1-9]\d{0,2},\d{3}$/.test(text)) return null;
  if (/^[-+]?\d{1,3}(,\d{3}){2,}$/.test(text)) return text.replace(/,/g, '');
  return text.replace(',', '.');
}

/** Parses a committed number draft. Accepts a comma or a point as the decimal separator; never clamps. */
export function parseNumberInput(draft: string, rules: NumberRules = {}): NumberParseResult {
  const { min, max, precision = 0, allowNegative = (min ?? 0) < 0, allowEmpty = false, allowZero = true } = rules;
  const text = normalizeSeparators(draft);
  if (text === null) return { ok: false, error: 'Use a point for decimals (1.234) or no separator for thousands (1234).' };
  if (!text) return allowEmpty ? { ok: true, value: null } : { ok: false, error: 'Enter a number.' };
  const pattern = precision > 0 ? /^[-+]?(\d+\.?\d*|\.\d+)$/ : /^[-+]?\d+$/;
  if (!pattern.test(text)) {
    return { ok: false, error: precision > 0 ? 'Enter a number, such as 2.5.' : 'Enter a whole number.' };
  }
  const value = Number(text);
  if (!Number.isFinite(value)) return { ok: false, error: 'Enter a number.' };
  // Beyond 2^53 a number can no longer be stored exactly; refuse it instead of saving a different value.
  if (Math.abs(value) > Number.MAX_SAFE_INTEGER) return { ok: false, error: 'Enter a smaller number.' };
  if (value < 0 && !allowNegative) return { ok: false, error: 'Enter a number that is not negative.' };
  if (value === 0 && !allowZero) return { ok: false, error: 'Enter a number other than zero.' };
  const decimals = text.includes('.') ? text.split('.')[1].length : 0;
  if (decimals > precision) return { ok: false, error: `Use at most ${precision} ${precision === 1 ? 'decimal place' : 'decimal places'}.` };
  const range = min !== undefined && max !== undefined ? `from ${min.toLocaleString()} to ${max.toLocaleString()}`
    : min !== undefined ? `of at least ${min.toLocaleString()}` : max !== undefined ? `of at most ${max.toLocaleString()}` : '';
  if ((min !== undefined && value < min) || (max !== undefined && value > max)) return { ok: false, error: `Enter a number ${range}.` };
  return { ok: true, value };
}

export interface NumericInputProps extends BaseFieldProps, NumberRules {
  value: number | null;
  /** Called with a valid value when the draft is committed and differs from `value`. */
  onCommit: (value: number | null) => void;
  /** Reports whether the current draft is valid, so a form can hold its Save until it is. */
  onValidityChange?: (valid: boolean) => void;
  unit?: React.ReactNode;
  prefix?: string;
  format?: (value: number | null) => string;
  /** Show − and + buttons that step by this amount (QuantityInput). */
  step?: number;
  /**
   * Prompt 2.2: also commit each valid draft while typing, for live calculators and converters whose result updates as
   * the user types. The draft is never rewritten while the field is focused, and an empty, partial ("-", "3.") or
   * out-of-range draft is not committed, so typing behaves exactly as without it.
   */
  commitOnChange?: boolean;
  /** Prompt 2.2: the keyboard to request when the rules alone do not say (for example decimal for a signed integer). */
  inputMode?: 'numeric' | 'decimal';
  /** Prompt 2.3: control Android IME Next/Done/Submit behavior; defaults to 'auto' (advance or dismiss in multi-field touch forms, never accidental submit). */
  enterAction?: EnterActionMode;
  enterKeyHint?: React.InputHTMLAttributes<HTMLInputElement>['enterKeyHint'];
}

/** The one numeric field. Integer, decimal, currency, percentage and quantity inputs are thin variants of it. */
export const NumericInput: React.FC<NumericInputProps> = props => {
  const { label, hideLabel, hint, required, disabled, readOnly, className, placeholder, name, value, onCommit, onValidityChange, unit,
    prefix, step, commitOnChange = false, inputMode: inputModeOverride, enterAction = 'auto', enterKeyHint,
    format = (next: number | null) => (next === null ? '' : String(next)), ...rules } = props;
  const { draft, setDraft, editing } = useDraft(value, format);
  const [error, setError] = useState<string | null>(null);
  const localRef = useRef<HTMLInputElement | null>(null);
  const [resolvedHint, setResolvedHint] = useState<React.InputHTMLAttributes<HTMLInputElement>['enterKeyHint']>(
    enterKeyHint ?? (enterAction === 'next' ? 'next' : 'done'),
  );
  const report = useRef(onValidityChange);
  report.current = onValidityChange;
  // Prompt 2.2: a field that leaves the form (a section collapses, a mode changes) no longer holds its Save.
  useEffect(() => () => report.current?.(true), []);
  // Prompt 2.3: if a valid external value replaces a non-focused draft while a stale error was shown, clear the error.
  useEffect(() => {
    if (!editing.current) {
      setError(null);
      report.current?.(true);
    }
  }, [value, editing]);
  useLayoutEffect(() => {
    setResolvedHint(resolveAutoEnterKeyHint(localRef.current, enterAction, enterKeyHint));
  }, [enterAction, enterKeyHint]);
  const decimal = (rules.precision ?? 0) > 0;
  const negative = rules.allowNegative ?? (rules.min ?? 0) < 0;

  const commit = (text = draft): boolean => {
    const parsed = parseNumberInput(text, rules);
    if (!parsed.ok) {
      setError(parsed.error);
      report.current?.(false);
      return false;
    }
    setError(null);
    report.current?.(true);
    setDraft(format(parsed.value));
    if (parsed.value !== value) onCommit(parsed.value);
    return true;
  };
  const stepBy = (direction: 1 | -1) => {
    const parsed = parseNumberInput(draft, { ...rules, min: undefined, max: undefined });
    const base = parsed.ok && parsed.value !== null ? parsed.value : value ?? rules.min ?? 0;
    let next = Number((base + direction * (step ?? 1)).toFixed(rules.precision ?? 0));
    if (rules.min !== undefined) next = Math.max(rules.min, next);
    if (rules.max !== undefined) next = Math.min(rules.max, next);
    setDraft(format(next));
    commit(format(next));
  };

  return (
    <FieldWrapper label={label} hideLabel={hideLabel} hint={hint} required={required} error={error} unit={unit} className={className}>
      {({ inputId, describedBy, invalid }) => <>
        {step !== undefined && <button type="button" className="dp-field-step" aria-label="Decrease" disabled={disabled || readOnly}
          onClick={() => stepBy(-1)}>−</button>}
        {prefix && <span className="dp-field-prefix" aria-hidden="true">{prefix}</span>}
        <input ref={localRef} id={inputId} name={name} className="dp-input dp-numeric-input" value={draft} placeholder={placeholder}
          // A text field: the numeric keyboard of `type="number"` has no minus key on many Android keyboards, and
          // number fields rewrite or drop intermediate text such as "-" and "3.".
          type="text" inputMode={inputModeOverride ?? (decimal || negative ? 'decimal' : 'numeric')} autoComplete="off" autoCorrect="off" spellCheck={false}
          enterKeyHint={resolvedHint} disabled={disabled} readOnly={readOnly} required={required}
          aria-describedby={describedBy} aria-invalid={invalid || undefined}
          onFocus={event => {
            editing.current = true;
            const next = resolveAutoEnterKeyHint(event.currentTarget, enterAction, enterKeyHint);
            event.currentTarget.setAttribute('enterkeyhint', next);
            if (next !== resolvedHint) setResolvedHint(next);
          }}
          onChange={event => {
            setDraft(event.target.value);
            if (error || commitOnChange) {
              const parsed = parseNumberInput(event.target.value, rules);
              if (parsed.ok) {
                if (error) { setError(null); report.current?.(true); }
                // A valid draft is committed as typed; the draft itself is left alone while the field is focused.
                if (commitOnChange && parsed.value !== value) onCommit(parsed.value);
              }
            }
          }}
          onBlur={event => { editing.current = false; commit(event.currentTarget.value); }}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === 'Enter') {
              const ok = commit(event.currentTarget.value);
              applyEnterAction(event, enterAction, ok);
            } else if (event.key === 'Escape' && (draft !== format(value) || error)) {
              event.stopPropagation();
              setDraft(format(value));
              setError(null);
              report.current?.(true);
            }
          }} />
        {step !== undefined && <button type="button" className="dp-field-step" aria-label="Increase" disabled={disabled || readOnly}
          onClick={() => stepBy(1)}>+</button>}
      </>}
    </FieldWrapper>
  );
};

type VariantProps = Omit<NumericInputProps, 'precision'>;

export const IntegerInput: React.FC<VariantProps> = props => <NumericInput {...props} precision={0} />;

export const DecimalInput: React.FC<NumericInputProps> = props => <NumericInput precision={2} {...props} />;

export const CurrencyInput: React.FC<VariantProps & { currencySymbol?: string }> = ({ currencySymbol = '$', ...props }) =>
  <NumericInput {...props} precision={2} prefix={currencySymbol}
    format={value => (value === null ? '' : value.toFixed(2))} />;

export const PercentageInput: React.FC<VariantProps & { decimals?: number }> = ({ decimals = 0, min = 0, max = 100, ...props }) =>
  <NumericInput {...props} min={min} max={max} precision={decimals} unit="%" />;

export const QuantityInput: React.FC<VariantProps> = ({ step = 1, min = 0, ...props }) =>
  <NumericInput {...props} min={min} precision={0} step={step} />;

/** A length of time edited as hours, minutes and seconds; the value is whole seconds. */
export const DurationInput: React.FC<BaseFieldProps & {
  valueSec: number;
  onCommit: (seconds: number) => void;
  minSec?: number;
  maxSec?: number;
  showHours?: boolean;
  showSeconds?: boolean;
}> = ({ label, hint, disabled, className, valueSec, onCommit, minSec = 0, maxSec, showHours = true, showSeconds = true }) => {
  const parts = { h: Math.floor(valueSec / 3600), m: Math.floor((valueSec % 3600) / 60), s: valueSec % 60 };
  const [error, setError] = useState<string | null>(null);
  const update = (patch: Partial<typeof parts>) => {
    const next = { ...parts, ...patch };
    const total = (showHours ? next.h * 3600 : 0) + next.m * 60 + (showSeconds ? next.s : 0);
    if (total < minSec || (maxSec !== undefined && total > maxSec)) {
      setError(`Enter a length from ${formatDurationText(minSec)} to ${formatDurationText(maxSec ?? total)}.`);
      return;
    }
    setError(null);
    if (total !== valueSec) onCommit(total);
  };
  return (
    <fieldset className={`dp-field dp-duration-input${error ? ' has-error' : ''}${className ? ` ${className}` : ''}`} disabled={disabled}>
      <legend className="dp-field-label">{label}</legend>
      <div className="dp-duration-parts">
        {showHours && <IntegerInput label="Hours" value={parts.h} min={0} max={999} unit="h" onCommit={h => update({ h: h ?? 0 })} />}
        <IntegerInput label="Minutes" value={parts.m} min={0} max={showHours ? 59 : 9999} unit="min" onCommit={m => update({ m: m ?? 0 })} />
        {showSeconds && <IntegerInput label="Seconds" value={parts.s} min={0} max={59} unit="s" onCommit={s => update({ s: s ?? 0 })} />}
      </div>
      {hint && <span className="dp-field-hint">{hint}</span>}
      {error && <span className="dp-field-error" role="alert">{error}</span>}
    </fieldset>
  );
};

export function formatDurationText(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  return [h ? `${h} h` : '', m ? `${m} min` : '', s || (!h && !m) ? `${s} s` : ''].filter(Boolean).join(' ');
}

export const SearchInput: React.FC<Omit<BaseFieldProps, 'required'> & {
  value: string;
  onChange: (value: string) => void;
  onSubmit?: (value: string) => void;
}> = ({ label, hideLabel = true, hint, disabled, className, placeholder = 'Search', name, value, onChange, onSubmit }) => (
  <FieldWrapper label={label} hideLabel={hideLabel} hint={hint} className={`dp-search-field${className ? ` ${className}` : ''}`}>
    {({ inputId, describedBy }) => <>
      <Search size={16} aria-hidden="true" className="dp-search-icon" />
      <input id={inputId} name={name} className="dp-input" type="search" inputMode="search" enterKeyHint="search" value={value}
        placeholder={placeholder} disabled={disabled} autoComplete="off" aria-describedby={describedBy}
        onChange={event => onChange(event.target.value)}
        onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) onSubmit?.(event.currentTarget.value); }} />
      {value && <button type="button" className="dp-field-clear" aria-label="Clear search" onClick={() => onChange('')}><X size={16} aria-hidden="true" /></button>}
    </>}
  </FieldWrapper>
);

export function SelectInput<T extends string>({ label, hideLabel, hint, required, disabled, className, name, value, onChange, options, error }: BaseFieldProps & {
  value: T;
  onChange: (value: T) => void;
  options: ReadonlyArray<{ value: T; label: string; disabled?: boolean }>;
  error?: string | null;
}): React.ReactElement {
  return (
    <FieldWrapper label={label} hideLabel={hideLabel} hint={hint} required={required} error={error} className={className}>
      {({ inputId, describedBy, invalid }) => (
        <select id={inputId} name={name} className="dp-select" value={value} disabled={disabled} required={required}
          aria-describedby={describedBy} aria-invalid={invalid || undefined} onChange={event => onChange(event.target.value as T)}>
          {options.map(option => <option key={option.value} value={option.value} disabled={option.disabled}>{option.label}</option>)}
        </select>
      )}
    </FieldWrapper>
  );
}

export interface ComboboxOption {
  id: string;
  label: string;
  /** Shown under the label, for example to tell two items with the same name apart. */
  detail?: string;
}

/** Folds case and repeated spaces; used to match and to recognise an existing item. */
export function normalizeOptionLabel(label: string): string {
  return label.normalize('NFC').trim().replace(/\s+/g, ' ').toLocaleLowerCase();
}

/** Options whose label contains the query (case, accents of composed text and spacing ignored), prefix matches first. */
export function filterComboboxOptions<T extends ComboboxOption>(options: readonly T[], query: string): T[] {
  const needle = normalizeOptionLabel(query);
  if (!needle) return [...options];
  const scored = options
    .map(option => ({ option, at: normalizeOptionLabel(option.label).indexOf(needle) }))
    .filter(item => item.at >= 0);
  return scored.sort((a, b) => (a.at === 0 ? 0 : 1) - (b.at === 0 ? 0 : 1) || a.option.label.localeCompare(b.option.label)).map(item => item.option);
}

export interface ComboboxProps extends BaseFieldProps {
  options: readonly ComboboxOption[];
  /** The selected option's ID, or null. */
  value: string | null;
  onSelect: (option: ComboboxOption | null) => void;
  /** Optional observer for the raw text draft (typing never creates an option by itself). */
  onTextChange?: (text: string) => void;
  /** When given, typing a name that matches no option offers to create it. */
  onCreate?: (label: string) => void | Promise<void>;
  createLabel?: (text: string) => string;
  clearable?: boolean;
  error?: string | null;
  emptyMessage?: string;
  inputRef?: React.Ref<HTMLInputElement>;
  enterAction?: EnterActionMode;
  enterKeyHint?: React.InputHTMLAttributes<HTMLInputElement>['enterKeyHint'];
}

/**
 * A full-width searchable list: type to filter, use the arrow button to browse everything, arrow keys and Enter to
 * choose. CreatableCombobox adds an explicit "Create" option; nothing is ever created by typing alone.
 */
export const Combobox: React.FC<ComboboxProps> = ({
  label, hideLabel, hint, required, disabled, readOnly, className, placeholder, name, options, value, onSelect, onTextChange, onCreate, createLabel,
  clearable, error, emptyMessage = 'No matches', inputRef, enterAction = 'auto', enterKeyHint,
}) => {
  const selected = options.find(option => option.id === value) ?? null;
  const [text, setText] = useState(selected?.label ?? '');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [typed, setTyped] = useState(false);
  const listId = useId();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const localInputRef = useRef<HTMLInputElement | null>(null);
  // Prompt 2.4.1A1 (OWNER-FIX-02): the list stays inside the visible area, above the keyboard.
  const placement = useListboxPlacement(localInputRef, open);
  const [resolvedHint, setResolvedHint] = useState<React.InputHTMLAttributes<HTMLInputElement>['enterKeyHint']>(
    enterKeyHint ?? (enterAction === 'next' ? 'next' : 'done'),
  );
  const editing = useRef(false);
  useLayoutEffect(() => {
    setResolvedHint(resolveAutoEnterKeyHint(localInputRef.current, enterAction, enterKeyHint));
  }, [enterAction, enterKeyHint]);
  useEffect(() => {
    if (!editing.current) setText(selected?.label ?? '');
  }, [selected?.id, selected?.label]);

  const query = typed ? text : '';
  const matches = useMemo(() => filterComboboxOptions(options, query), [options, query]);
  const trimmed = text.trim().replace(/\s+/g, ' ');
  const exact = trimmed ? options.find(option => normalizeOptionLabel(option.label) === normalizeOptionLabel(trimmed)) : undefined;
  const canCreate = Boolean(onCreate) && typed && Boolean(trimmed) && !exact;
  const items: Array<{ kind: 'option'; option: ComboboxOption } | { kind: 'create'; label: string }> = [
    ...matches.map(option => ({ kind: 'option' as const, option })),
    ...(canCreate ? [{ kind: 'create' as const, label: trimmed }] : []),
  ];
  const activeIndex = Math.min(active, Math.max(0, items.length - 1));

  const choose = async (index: number) => {
    const item = items[index];
    if (!item) return;
    if (item.kind === 'create') {
      await onCreate?.(item.label);
      setText(item.label);
      onTextChange?.(item.label);
    } else {
      onSelect(item.option);
      setText(item.option.label);
      onTextChange?.(item.option.label);
    }
    setTyped(false);
    setOpen(false);
  };
  const close = () => {
    setOpen(false);
    // Text that names an existing option (ignoring case and spacing) selects it.
    if (exact) {
      if (exact.id !== value) onSelect(exact);
      setText(exact.label);
      onTextChange?.(exact.label);
      setTyped(false);
      return;
    }
    // A new name stays in the field: creating it is an explicit choice, and leaving the field must not lose it.
    if (onCreate && trimmed) return;
    setTyped(false);
    setText(selected?.label ?? '');
    onTextChange?.(selected?.label ?? '');
  };

  return (
    <FieldWrapper label={label} hideLabel={hideLabel} hint={hint} required={required} error={error} className={`dp-combobox${className ? ` ${className}` : ''}`}>
      {({ inputId, describedBy, invalid }) => (
        <div ref={rootRef} className="dp-combobox-box"
          onBlur={event => {
            if (!rootRef.current?.contains(event.relatedTarget as Node | null)) {
              editing.current = false;
              close();
            }
          }}>
          <input ref={mergeRefs(localInputRef, inputRef)} id={inputId} name={name} className="dp-input" role="combobox" value={text} placeholder={placeholder}
            disabled={disabled} readOnly={readOnly} required={required} autoComplete="off" autoCorrect="off" spellCheck={false}
            enterKeyHint={resolvedHint} aria-expanded={open} aria-controls={listId} aria-autocomplete="list"
            aria-activedescendant={open && items[activeIndex] ? `${listId}-${activeIndex}` : undefined}
            aria-describedby={describedBy} aria-invalid={invalid || undefined}
            onFocus={event => {
              editing.current = true;
              const next = resolveAutoEnterKeyHint(event.currentTarget, enterAction, enterKeyHint);
              event.currentTarget.setAttribute('enterkeyhint', next);
              if (next !== resolvedHint) setResolvedHint(next);
            }}
            onClick={() => { if (!readOnly && !disabled) setOpen(true); }}
            onChange={event => {
              setText(event.target.value);
              onTextChange?.(event.target.value);
              setTyped(true);
              setActive(0);
              setOpen(true);
            }}
            onKeyDown={event => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === 'ArrowDown') {
                event.preventDefault();
                if (!open) setOpen(true);
                else setActive(index => Math.min(items.length - 1, index + 1));
              } else if (event.key === 'ArrowUp') {
                event.preventDefault();
                setActive(index => Math.max(0, index - 1));
              } else if (event.key === 'Enter') {
                if (open && items.length) {
                  event.preventDefault();
                  void choose(activeIndex);
                } else {
                  applyEnterAction(event, enterAction, !error);
                }
              } else if (event.key === 'Escape' && open) {
                event.preventDefault();
                event.stopPropagation();
                setOpen(false);
                setTyped(false);
                setText(selected?.label ?? '');
              }
            }} />
          {clearable && (selected || text) && !disabled && !readOnly && <button type="button" className="dp-field-clear" aria-label={`Clear ${typeof label === 'string' ? label : 'selection'}`}
            onClick={() => { onSelect(null); setText(''); onTextChange?.(''); setTyped(false); }}><X size={16} aria-hidden="true" /></button>}
          <button type="button" className="dp-combobox-toggle" tabIndex={-1} aria-label={open ? 'Close list' : 'Show all options'}
            disabled={disabled || readOnly} aria-controls={listId} aria-expanded={open}
            onMouseDown={event => event.preventDefault()}
            onClick={() => { setTyped(false); setActive(0); setOpen(value => !value); }}>
            <ChevronDown size={18} aria-hidden="true" />
          </button>
          {open && <ul id={listId} role="listbox" className="dp-combobox-list" aria-label={typeof label === 'string' ? label : undefined}
            data-side={placement?.side} style={placement ? { maxHeight: placement.maxHeight } : undefined}>
            {items.length === 0 && <li className="dp-combobox-empty" role="presentation">{emptyMessage}</li>}
            {items.map((item, index) => (
              <li key={item.kind === 'create' ? '__create' : item.option.id} id={`${listId}-${index}`} role="option"
                aria-selected={item.kind === 'option' && item.option.id === value}
                className={`dp-combobox-option${index === activeIndex ? ' active' : ''}${item.kind === 'create' ? ' create' : ''}`}
                onMouseDown={event => event.preventDefault()} onMouseEnter={() => setActive(index)} onClick={() => void choose(index)}>
                {item.kind === 'create'
                  ? <><Plus size={16} aria-hidden="true" /> {createLabel ? createLabel(item.label) : `Create “${item.label}”`}</>
                  : <span className="dp-combobox-option-text"><span>{item.option.label}</span>{item.option.detail && <small>{item.option.detail}</small>}</span>}
              </li>
            ))}
          </ul>}
        </div>
      )}
    </FieldWrapper>
  );
};

export const CreatableCombobox: React.FC<ComboboxProps & { onCreate: NonNullable<ComboboxProps['onCreate']> }> = props => <Combobox {...props} />;

/** A suggestion for SuggestInput: a plain value, or a value with its own label and a detail line. */
export type SuggestionItem = string | { value: string; label?: string; detail?: string };

export type SuggestInputProps = Omit<React.InputHTMLAttributes<HTMLInputElement>, 'list'> & {
  suggestions: readonly SuggestionItem[];
  /** Accessible name of the list; defaults to the field's aria-label. */
  listLabel?: string;
  /** Called after a suggestion is chosen (the field's own onChange has already received the value). */
  onPick?: (value: string) => void;
};

/** Sets an input's value the way typing does, so React's onChange (and any form) sees it. */
function setNativeInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

/**
 * Prompt 2.4.1A1 (OWNER-FIX-02): free text with suggestions, replacing <input list> + <datalist>. Android draws the
 * native datalist popup from the layout viewport, so with the keyboard open it covered the field and ran under the
 * keyboard. This list is measured against the visible area (src/core/listboxPlacement.ts), opens on the side with room,
 * holds about five rows and scrolls. It opens while typing, with the arrow key or with a second tap; Enter picks only a
 * highlighted suggestion, otherwise it keeps the field's own Enter behaviour. Typing never creates anything: the text is
 * simply the field's value. A drop-in for <input>: every input attribute passes through, and choosing a suggestion
 * fires the field's onChange like typing.
 */
export const SuggestInput = React.forwardRef<HTMLInputElement, SuggestInputProps>(function SuggestInput(
  { suggestions, listLabel, onPick, onKeyDown, onBlur, onChange, onPointerDown, onClick, ...inputProps },
  forwardedRef,
) {
  const localRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [query, setQuery] = useState('');
  const focusedBeforeTap = useRef(false);
  const placement = useListboxPlacement(localRef, open);
  const options = useMemo(() => {
    const seen = new Set<string>();
    const list: ComboboxOption[] = [];
    for (const item of suggestions) {
      const value = typeof item === 'string' ? item : item.value;
      const key = normalizeOptionLabel(value);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      list.push({ id: value, label: typeof item === 'string' ? item : item.label ?? item.value, detail: typeof item === 'string' ? undefined : item.detail });
    }
    return list;
  }, [suggestions]);
  // A suggestion identical to the text adds nothing.
  const matches = useMemo(() => filterComboboxOptions(options, query)
    .filter(option => normalizeOptionLabel(option.id) !== normalizeOptionLabel(query) || !query.trim()), [options, query]);
  const showing = open && matches.length > 0 && placement !== null && placement.maxHeight > 0;
  const activeIndex = active >= matches.length ? matches.length - 1 : active;

  useLayoutEffect(() => {
    const list = listRef.current as (HTMLUListElement & { showPopover?: () => void }) | null;
    if (showing && list?.showPopover && !list.matches(':popover-open')) {
      try { list.showPopover(); } catch { /* already shown or not supported: the list stays fixed in place */ }
    }
  }, [showing]);

  const close = () => {
    setOpen(false);
    setActive(-1);
  };
  const pick = (option: ComboboxOption) => {
    const input = localRef.current;
    if (input) setNativeInputValue(input, option.id);
    setQuery(option.id);
    close();
    onPick?.(option.id);
  };

  return (
    <>
      <input
        {...inputProps}
        ref={mergeRefs(localRef, forwardedRef)}
        role="combobox"
        autoComplete="off"
        aria-autocomplete="list"
        aria-expanded={showing}
        aria-controls={listId}
        aria-activedescendant={showing && activeIndex >= 0 ? `${listId}-${activeIndex}` : undefined}
        onChange={event => {
          setQuery(event.target.value);
          setActive(-1);
          setOpen(true);
          onChange?.(event);
        }}
        onPointerDown={event => {
          focusedBeforeTap.current = typeof document !== 'undefined' && document.activeElement === event.currentTarget;
          onPointerDown?.(event);
        }}
        onClick={event => {
          // The first tap brings up the keyboard; a second tap on the focused field shows the suggestions.
          if (focusedBeforeTap.current && !inputProps.readOnly && !inputProps.disabled) {
            setQuery(event.currentTarget.value);
            setOpen(value => !value);
          }
          onClick?.(event);
        }}
        onKeyDown={event => {
          if (!event.nativeEvent.isComposing) {
            if (event.key === 'ArrowDown') {
              event.preventDefault();
              if (!open) { setQuery(event.currentTarget.value); setOpen(true); setActive(0); } else setActive(index => Math.min(matches.length - 1, index + 1));
              return;
            }
            if (event.key === 'ArrowUp' && open) {
              event.preventDefault();
              setActive(index => Math.max(0, index - 1));
              return;
            }
            if (event.key === 'Enter' && showing && activeIndex >= 0 && matches[activeIndex]) {
              event.preventDefault();
              pick(matches[activeIndex]);
              return;
            }
            if (event.key === 'Escape' && showing) {
              event.preventDefault();
              event.stopPropagation();
              close();
              return;
            }
          }
          onKeyDown?.(event);
        }}
        onBlur={event => {
          close();
          onBlur?.(event);
        }}
      />
      {showing && placement && (
        <ul
          ref={listRef}
          id={listId}
          role="listbox"
          popover="manual"
          aria-label={listLabel ?? inputProps['aria-label'] ?? undefined}
          className="dp-suggest-list"
          data-side={placement.side}
          style={{
            left: placement.left,
            width: Math.max(placement.width, 160),
            top: placement.top ?? 'auto',
            bottom: placement.bottom ?? 'auto',
            maxHeight: placement.maxHeight,
          }}
        >
          {matches.map((option, index) => (
            <li key={option.id} id={`${listId}-${index}`} role="option" aria-selected={index === activeIndex}
              className={`dp-combobox-option${index === activeIndex ? ' active' : ''}`}
              onMouseDown={event => event.preventDefault()} onMouseEnter={() => setActive(index)} onClick={() => pick(option)}>
              <span className="dp-combobox-option-text"><span>{option.label}</span>{option.detail && <small>{option.detail}</small>}</span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
});

/** Several choices from a list, shown as removable chips with a search to add more. */
export const MultiSelect: React.FC<BaseFieldProps & {
  options: readonly ComboboxOption[];
  values: readonly string[];
  onChange: (values: string[]) => void;
}> = ({ label, hint, disabled, className, options, values, onChange, placeholder }) => {
  const chosen = values.map(id => options.find(option => option.id === id)).filter((option): option is ComboboxOption => Boolean(option));
  const remaining = options.filter(option => !values.includes(option.id));
  return (
    <div className={`dp-multiselect${className ? ` ${className}` : ''}`}>
      <Combobox label={label} hint={hint} disabled={disabled} placeholder={placeholder ?? 'Add…'} options={remaining} value={null}
        onSelect={option => { if (option) onChange([...values, option.id]); }} />
      {chosen.length > 0 && <ul className="dp-multiselect-chips" aria-label={typeof label === 'string' ? `${label} chosen` : undefined}>
        {chosen.map(option => <li key={option.id}>
          <span>{option.label}</span>
          <button type="button" aria-label={`Remove ${option.label}`} disabled={disabled}
            onClick={() => onChange(values.filter(id => id !== option.id))}><X size={14} aria-hidden="true" /></button>
        </li>)}
      </ul>}
    </div>
  );
};
