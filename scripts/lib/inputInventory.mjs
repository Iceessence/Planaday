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
//   keystrokeWrite  a text or number field whose onChange writes a record or setting on every keystroke, directly or
//                   through a helper defined in the same file (for example patchWidget -> updateThisTab -> patchSettings)
//
// Comments are stripped before counting, so prose that mentions `type="number"` is not a field.

import fs from 'node:fs';
import path from 'node:path';

export const SHARED_CONTROLS = [
  'TextInput', 'TextArea', 'NumericInput', 'IntegerInput', 'DecimalInput', 'CurrencyInput', 'PercentageInput',
  'QuantityInput', 'DurationInput', 'SearchInput', 'SelectInput', 'Combobox', 'CreatableCombobox', 'MultiSelect', 'SuggestInput',
  'FieldWrapper',
];

export const BUFFERED_CONTROLS = ['SafeInput', 'SafeTextarea'];

/** The 2.1 root-cause pattern: per-keystroke numeric coercion that falls back to a default. */
export const ANTI_PATTERN =
  /(Number|parseInt|parseFloat)\([^)]*\.value\)\s*(\|\||\?\?)|Math\.(min|max)\([^)]*(Number|parseInt|parseFloat)\([^)]*\.value\)/;

/** Calls that persist a record or a setting. A text or number field must not call them from onChange. */
const PERSIST_CALL = /\b(updateRecord|createRecord|patchSettings|patchModulePrefs|patchMusicConfig|patchDevicePrefs|updateSettings|saveSettings|db\.[a-zA-Z]+\.(put|update|add|bulkPut))\s*(<[^()]*?>)?\s*\(/;

/** The balanced `{ … }` block that opens at `open`. */
function block(source, open) {
  let depth = 0;
  for (let i = open; i < source.length; i += 1) {
    if (source[i] === '{') depth += 1;
    else if (source[i] === '}') { depth -= 1; if (depth === 0) return source.slice(open, i + 1); }
  }
  return source.slice(open);
}

/**
 * The body of a function whose declaration ends at `from`: just after an arrow function's `=>`, or just after the
 * `(` of `function name(`. Arrow parameter types such as `(p: T) => T` are already behind `from`.
 */
function functionBody(source, from, isArrow) {
  if (isArrow) {
    let i = from;
    while (/\s/.test(source[i] ?? '')) i += 1;
    if (source[i] === '{') return block(source, i);
    // Expression body: up to the end of the statement at bracket depth zero.
    let depth = 0;
    for (let j = i; j < source.length; j += 1) {
      const ch = source[j];
      if (ch === '(' || ch === '[' || ch === '{') depth += 1;
      else if (ch === ')' || ch === ']' || ch === '}') { if (depth === 0) return source.slice(i, j); depth -= 1; }
      else if ((ch === ';' || ch === '\n' || ch === ',') && depth === 0) return source.slice(i, j);
    }
    return source.slice(i);
  }
  let depth = 1;
  let j = from;
  for (; j < source.length && depth > 0; j += 1) {
    if (source[j] === '(') depth += 1;
    else if (source[j] === ')') depth -= 1;
  }
  const open = source.indexOf('{', j);
  return open < 0 ? '' : block(source, open);
}

/** Matches a call of `name(` that is not part of a longer identifier or a property access such as `x.name(`. */
function callPattern(name) {
  const escaped = name.replace(/[$]/g, '[$]');
  return new RegExp(`(^|[^\\w$.])${escaped}\\s*\\(`);
}

/**
 * Names of helpers in this file that persist, directly or by calling another persisting helper. Only helpers that
 * look like functions are considered (`const name = (...) =>`, `const name = async (...) =>`, `function name(`),
 * so local state setters such as `setDraft` never qualify unless their body persists.
 */
export function persistingHelpers(source) {
  const declared = new Map();
  const declaration = /(?:\bconst\s+([A-Za-z_$][\w$]*)\s*=\s*(?:useCallback\(\s*)?(?:async\s*)?(?:\([^()]*(?:\([^()]*\)[^()]*)*\)|[A-Za-z_$][\w$]*)\s*(?::\s*[^=]+)?=>|\bfunction\s+([A-Za-z_$][\w$]*)\s*\()/g;
  let match;
  while ((match = declaration.exec(source))) {
    const name = match[1] ?? match[2];
    if (!declared.has(name)) declared.set(name, functionBody(source, match.index + match[0].length, Boolean(match[1])));
  }
  const persisting = new Set();
  let grew = true;
  while (grew) {
    grew = false;
    for (const [name, body] of declared) {
      if (persisting.has(name)) continue;
      const callsKnown = [...persisting].some(other => callPattern(other).test(body));
      if (PERSIST_CALL.test(body) || callsKnown) { persisting.add(name); grew = true; }
    }
  }
  return persisting;
}

function writesOnChange(onChange, helpers) {
  if (!onChange) return false;
  if (PERSIST_CALL.test(onChange)) return true;
  for (const name of helpers) if (callPattern(name).test(onChange)) return true;
  return false;
}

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
  if (/\btype=\{/.test(tag)) {
    // A computed type that can become a number field is a number field (for example kind === 'number' ? 'number' : 'text').
    const expression = tag.slice(tag.search(/\btype=\{/));
    return /['"`]number['"`]/.test(expression.slice(0, expression.indexOf('}') + 1)) ? 'number' : 'dynamic';
  }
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
  const helpers = persistingHelpers(source);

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
    if (writable && writesOnChange(onChangeOf(tag), helpers) && !/\breadOnly\b(?!=\{false\})/.test(tag)) {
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
