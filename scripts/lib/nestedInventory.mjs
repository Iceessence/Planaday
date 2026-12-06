// Prompt 2.4.1 (Checkpoint A): the nested-workflow inventory. For every routed view, the dialogs, sheets, confirmations,
// forms, tabs and registered actions its screen files contain, each with a stable ID, so every nested workflow is
// assigned to the redesign batch of its view and captured, tested and reviewed with it.
//
// IDs are `<view>/<kind>:<key>`. The key is the literal title, form id, tab value or action ID when the source has one;
// otherwise the file name and the occurrence number within it (stable while the file's order of those pieces holds).
import fs from 'node:fs';
import path from 'node:path';
import { screenCoverage, screenFiles } from './screenCoverage.mjs';
import { stripComments } from './inputInventory.mjs';

const DIALOGS = ['ModalDialog', 'ProtectedDialog', 'PhoneFormSheet', 'ConfirmSheet', 'ActionSheet', 'AlarmEditorSheet'];

const slug = text => text.toLowerCase().replace(/&amp;/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48);

/** The opening tag of a JSX element starting at `index` (balanced braces), or null. */
function openingTag(source, index) {
  let depth = 0;
  for (let i = index + 1; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === '{') depth += 1;
    else if (ch === '}') depth -= 1;
    else if (ch === '>' && depth === 0 && source[i - 1] !== '=') return source.slice(index, i + 1);
  }
  return null;
}

function literalProp(tag, name) {
  const m = tag.match(new RegExp(String.raw`\b${name}=(?:"([^"]+)"|\{'([^']+)'\}|\{\`([^\`$]+)\`\})`));
  return m ? (m[1] ?? m[2] ?? m[3]) : null;
}

/** Nested pieces of one file. */
export function nestedPieces(rawSource, fileLabel) {
  const source = stripComments(rawSource);
  const out = [];
  const ordinal = new Map();
  const next = kind => { const n = (ordinal.get(kind) ?? 0) + 1; ordinal.set(kind, n); return n; };
  for (const name of DIALOGS) {
    const re = new RegExp(String.raw`<${name}\b`, 'g');
    let m;
    while ((m = re.exec(source))) {
      const tag = openingTag(source, m.index) ?? '';
      const kind = name === 'ConfirmSheet' ? 'confirm' : name === 'ActionSheet' ? 'menu' : /\bsheet\b/.test(tag) || name.endsWith('Sheet') ? 'sheet' : 'dialog';
      const title = literalProp(tag, 'title');
      out.push({ kind, component: name, key: title ? slug(title) : `${fileLabel}-${kind}-${next(kind)}`, label: title ?? null });
    }
  }
  for (const m of source.matchAll(/<form\b[^>]*?\bid=(?:"([^"]+)"|\{'([^']+)'\})/g)) {
    const id = m[1] ?? m[2];
    out.push({ kind: 'form', component: 'form', key: slug(id), label: id });
  }
  const anonymousForms = (source.match(/<form\b/g) ?? []).length - out.filter(item => item.kind === 'form').length;
  for (let i = 0; i < anonymousForms; i += 1) out.push({ kind: 'form', component: 'form', key: `${fileLabel}-form-${next('form')}`, label: null });
  const tabs = new Set();
  for (const m of source.matchAll(/\b(?:tab|activeTab|section|mode|view|panel)\s*===\s*'([a-z][a-z0-9_]*)'/g)) tabs.add(m[1]);
  for (const value of [...tabs].sort()) out.push({ kind: 'tab', component: 'state', key: value, label: value });
  const actions = new Set();
  for (const m of source.matchAll(/\b(?:data-action|action)=(?:"([a-z_]+\.[A-Za-z.]+)"|\{'([a-z_]+\.[A-Za-z.]+)'\})/g)) actions.add(m[1] ?? m[2]);
  for (const id of [...actions].sort()) out.push({ kind: 'action', component: 'action', key: id, label: id });
  return out;
}

/** Screens a view embeds from another folder (screenFiles follows only the entry's own folder). */
const EMBEDDED = { settings: ['src/components/Settings/SettingsView.tsx'] };

/** One entry per routed view with its nested pieces and their stable IDs. */
export function nestedInventory(root) {
  return screenCoverage(root).map(screen => {
    const seen = new Set();
    const pieces = [];
    const files = [...new Set([...screen.files, ...(EMBEDDED[screen.view] ?? []).flatMap(entry => screenFiles(root, entry))])].sort();
    for (const rel of files) {
      const label = path.posix.basename(rel).replace(/\.tsx$/, '');
      for (const piece of nestedPieces(fs.readFileSync(path.join(root, rel), 'utf8'), label)) {
        let id = `${screen.view}/${piece.kind}:${piece.key}`;
        for (let n = 2; seen.has(id); n += 1) id = `${screen.view}/${piece.kind}:${piece.key}-${n}`;
        seen.add(id);
        pieces.push({ id, kind: piece.kind, component: piece.component, label: piece.label, file: rel });
      }
    }
    return { view: screen.view, component: screen.component, files, pieces };
  });
}
