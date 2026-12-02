// Prompt 1.3A: a numeric input that can be cleared and retyped. Number inputs that write `Number(value) || 1` on
// every keystroke snap back the moment the field is emptied, so on Android the old value cannot be replaced.
// This field keeps a text draft while focused and commits a clamped whole number on blur or Enter; an empty or
// invalid draft restores the last saved value instead of writing a guess.
import React, { useEffect, useRef, useState } from 'react';

export interface NumberFieldProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type' | 'min' | 'max'> {
  value: number;
  min: number;
  max: number;
  /** Called with the clamped value when the draft is committed and differs from `value`. */
  onCommit: (value: number) => void;
  /** Allow decimals (default: whole numbers). */
  allowDecimal?: boolean;
}

export function parseNumberDraft(draft: string, min: number, max: number, allowDecimal = false): number | null {
  const trimmed = draft.trim().replace(',', '.');
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed)) return null;
  const rounded = allowDecimal ? parsed : Math.round(parsed);
  return Math.min(max, Math.max(min, rounded));
}

export const NumberField: React.FC<NumberFieldProps> = ({ value, min, max, onCommit, allowDecimal = false, onBlur, onKeyDown, onFocus, ...rest }) => {
  const [draft, setDraft] = useState(String(value));
  const focused = useRef(false);

  useEffect(() => {
    if (!focused.current) setDraft(String(value));
  }, [value]);

  const commit = () => {
    const next = parseNumberDraft(draft, min, max, allowDecimal);
    if (next === null) {
      setDraft(String(value));
      return;
    }
    setDraft(String(next));
    if (next !== value) onCommit(next);
  };

  return (
    <input
      {...rest}
      type="text"
      inputMode={allowDecimal ? 'decimal' : 'numeric'}
      autoComplete="off"
      value={draft}
      onFocus={e => {
        focused.current = true;
        onFocus?.(e);
      }}
      onChange={e => setDraft(e.target.value)}
      onBlur={e => {
        focused.current = false;
        commit();
        onBlur?.(e);
      }}
      onKeyDown={e => {
        if (e.key === 'Enter') {
          e.preventDefault();
          commit();
        } else if (e.key === 'Escape') {
          setDraft(String(value));
        }
        onKeyDown?.(e);
      }}
    />
  );
};
