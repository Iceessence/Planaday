// Prompt 2.2 (S25.06): the repository-wide editable-field inventory.
//
// One scanner shared by `npm run inventory:inputs` (which writes the counts recorded in
// docs/development-program/INPUT_FIELD_LEDGER.md) and by tests/inputPolicyGuard22.test.ts (which enforces them), so the
// ledger and the guard can never disagree. It reads source text only; it changes nothing.
//
// What it counts in each .tsx file under src/:
//   shared       canonical controls from src/components/Common/Fields.tsx (TextInput, IntegerInput, ...)
//   buffered     the IME-safe autosave editors from SafeTextEditor.tsx (SafeInput, SafeTextarea): already correct
//   text         native single-line text-entry <input> elements (text, search, email, url, tel, password, untyped)
//   textarea     native <textarea> elements
//   select       native <select> elements (closed-set choices; not text entry)
//   number       native <input type="number"> elements (the 2.2 rollout target is zero)
//   picker       native date, time, datetime-local, month and week pickers (documented legitimate native controls)
//   toggle       checkbox and radio inputs
//   range        range sliders (documented exception: gesture controls, not text entry)
//   file         file and color pickers
//   antiPattern  `Number(x.value) ||` style keystroke coercion with a fallback (the 2.1 root cause), outside <select>
//   keystrokeWrite  a text or number field whose onChange writes a record or setting directly on every keystroke
//
// Comments are stripped before counting, so prose that mentions `type="number"` is not a field.

import fs from 'node:fs';
import path from 'node:path';

export const SHARED_CONTROLS = [
  'TextInput', 'TextArea', 'NumericInput', 'IntegerInput', 'DecimalInput', 'CurrencyInput', 'PercentageInput',
  'QuantityInput', 'DurationInput', 'SearchInput', 'SelectInput', 'Combobox', 'CreatableCombobox', 'MultiSelect',
  'FieldWrapper',
];

export const BUFFERED_CONTROLS = ['SafeInput', 'SafeTextarea'];

/** The 2.1 root-cause pattern: per-keystroke numeric coercion that falls back to a default. */
export const ANTI_PATTERN =
  /(Number|parseInt|parseFloat)\([^)]*\.value\)\s*(\|\||\?\?)|Math\.(min|max)\([^)]*(Number|parseInt|parseFloat)\([^)]*\.value\)/;

/** Calls that persist a record or a setting. A text or number field must not call them from onChange. */
const PERSIST_CALL = /\b(updateRecord|patchSettings|patchModulePrefs|patchMusicConfig|updateSettings|saveSettings|db\.[a-zA-Z]+\.(put|update|add))\s*\(/;

/** Removes // and /* *\/ comments while keeping line numbers. Strings are left alone. */
export function stripComments(source) {
  let out = '';
  let i = 0;
  let quote = null;
  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];
    if (quote) {
      out += ch;
      if (ch === '\\') { out += next ?? ''; i += 2; continue; }
      if (ch === quote) quote = null;
      i += 1;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') { quote = ch; out += ch; i += 1; continue; }
    if (ch === '/' && next === '/') {
      // A URL inside JSX text such as https://… is not a comment only when preceded by ':'.
      if (source[i - 1] === ':') { out += ch; i += 1; continue; }
      while (i < source.length && source[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) { out += source[i] === '\n' ? '\n' : ''; i += 1; }
      i += 2;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

/** Returns the text of a JSX element's opening tag starting at `start` (the index of '<'). */
function openingTag(source, start) {
  let depth = 0;
  let quote = null;
  for (let i = start + 1; i < source.length; i += 1) {
    const ch = source[i];
    if (quote) {
      if (ch === '\\') { i += 1; continue; }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') { quote = ch; continue; }
    if (ch === '{') depth += 1;
    else if (ch === '}') depth -= 1;
    else if (ch === '>' && depth === 0) return source.slice(start, i + 1);
  }
  return source.slice(start);
}

function lineOf(source, index) {
  let line = 1;
  for (let i = 0; i < index; i += 1) if (source.charCodeAt(i) === 10) line += 1;
  return line;
}

function inputType(tag) {
  const literal = tag.match(/\btype=(?:"([^"]+)"|'([^']+)'|\{\s*['"]([^'"]+)['"]\s*\})/);
  if (literal) return (literal[1] ?? literal[2] ?? literal[3]).toLowerCase();
  if (/\btype=\{/.test(tag)) return 'dynamic';
  return 'text';
}

const TEXT_TYPES = new Set(['text', 'search', 'email', 'url', 'tel', 'password', 'dynamic']);
const PICKER_TYPES = new Set(['date', 'time', 'datetime-local', 'month', 'week']);

/** The onChange expression of an opening tag, or ''. */
function onChangeOf(tag) {
  const at = tag.search(/\bonChange=\{/);
  if (at < 0) return '';
  let depth = 0;
  for (let i = tag.indexOf('{', at); i < tag.length; i += 1) {
    if (tag[i] === '{') depth += 1;
    else if (tag[i] === '}') { depth -= 1; if (depth === 0) return tag.slice(at, i + 1); }
  }
  return tag.slice(at);
}

/** Scans one file's source text. */
export function scanSource(rawSource) {
  const source = stripComments(rawSource);
  const counts = {
    shared: 0, buffered: 0, text: 0, textarea: 0, select: 0, number: 0, picker: 0, toggle: 0, range: 0, file: 0,
    antiPattern: 0, keystrokeWrite: 0,
  };
  const findings = { number: [], antiPattern: [], keystrokeWrite: [] };

  for (const name of SHARED_CONTROLS) counts.shared += (source.match(new RegExp(`<${name}\\b`, 'g')) ?? []).length;
  for (const name of BUFFERED_CONTROLS) counts.buffered += (source.match(new RegExp(`<${name}\\b`, 'g')) ?? []).length;

  const element = /<(input|textarea|select)\b/g;
  let match;
  while ((match = element.exec(source))) {
    const tag = openingTag(source, match.index);
    const line = lineOf(source, match.index);
    const kind = match[1];
    let writable = false;
    if (kind === 'textarea') { counts.textarea += 1; writable = true; }
    else if (kind === 'select') counts.select += 1;
    else {
      const type = inputType(tag);
      if (type === 'number') { counts.number += 1; findings.number.push(line); writable = true; }
      else if (TEXT_TYPES.has(type)) { counts.text += 1; writable = true; }
      else if (PICKER_TYPES.has(type)) counts.picker += 1;
      else if (type === 'checkbox' || type === 'radio') counts.toggle += 1;
      else if (type === 'range') counts.range += 1;
      else if (type === 'file' || type === 'color') counts.file += 1;
      else if (type === 'hidden' || type === 'submit' || type === 'button') { /* not an editable field */ }
      else { counts.text += 1; writable = true; }
    }
    if (writable && PERSIST_CALL.test(onChangeOf(tag)) && !/\breadOnly\b(?!=\{false\})/.test(tag)) {
      counts.keystrokeWrite += 1;
      findings.keystrokeWrite.push(line);
    }
  }

  const lines = source.split(/\r?\n/);
  lines.forEach((text, index) => {
    if (!ANTI_PATTERN.test(text)) return;
    const context = lines.slice(Math.max(0, index - 10), index + 1).join('\n');
    // Closed-set <select> dropdowns cannot produce an empty string; only text and number entry is guarded.
    if (context.lastIndexOf('<select') > context.lastIndexOf('<input')) return;
    counts.antiPattern += 1;
    findings.antiPattern.push(index + 1);
  });

  return { counts, findings };
}

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (/\.tsx$/.test(entry.name)) out.push(full);
  }
  return out;
}

/** Scans every .tsx file under `src/` of `root`. Fields.tsx itself is the implementation, not a consumer. */
export function scanRepository(root) {
  const files = walk(path.join(root, 'src'))
    .map(file => path.relative(root, file).replace(/\\/g, '/'))
    .filter(rel => rel !== 'src/components/Common/Fields.tsx')
    .sort();
  return files.map(rel => ({ file: rel, ...scanSource(fs.readFileSync(path.join(root, rel), 'utf8')) }));
}

export function totals(rows) {
  const sum = {};
  for (const row of rows) for (const [key, value] of Object.entries(row.counts)) sum[key] = (sum[key] ?? 0) + value;
  return sum;
}
