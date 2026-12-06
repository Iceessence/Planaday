// Prompt 2.2 (presentation coverage, version 1): per-screen inventory of actionable controls, editable fields and
// Phone Mode pieces, keyed by the stable view IDs of src/core/types.ts (NavView). Used by
// `node scripts/input-inventory.mjs --screens` and docs/development-program/PRESENTATION_COVERAGE_LEDGER.md.
//
// A screen is the component App.tsx renders for a view, plus every file it reaches through relative imports inside
// its own folder (shared components in src/components/Common and src/core are counted once, as shared pieces).
import fs from 'node:fs';
import path from 'node:path';
import { scanSource, stripComments } from './inputInventory.mjs';

/** Phone Mode building blocks from src/components/Common (PhoneLayout.tsx, ConfirmSheet, ActionSheet). */
export const PHONE_PIECES = ['PhoneFab', 'PhoneFormSheet', 'ProtectedDialog', 'DialogActions', 'PhoneDisclosure', 'ConfirmSheet', 'ActionSheet', 'SegmentedTabs'];

/** Reads App.tsx: which component, with which props, renders each view. */
export function viewRoutes(root) {
  const app = fs.readFileSync(path.join(root, 'src/App.tsx'), 'utf8');
  const files = new Map();
  for (const m of app.matchAll(/const (\w+) = lazy\(\(\) => import\('\.\/([^']+)'\)/g)) files.set(m[1], `src/${m[2]}.tsx`);
  for (const m of app.matchAll(/import \{([^}]+)\} from '\.\/([^']+)'/g)) {
    for (const name of m[1].split(',').map(s => s.trim()).filter(Boolean)) files.set(name, `src/${m[2]}.tsx`);
  }
  const routes = [];
  for (const m of app.matchAll(/activeView === '([a-z_]+)'\) return <(\w+)([^>]*?)\/?>/g)) {
    const props = m[3].replace(/\s+/g, ' ').trim();
    routes.push({ view: m[1], component: m[2], props: props.length > 40 ? '' : props, file: files.get(m[2]) ?? null });
  }
  return routes;
}

/** Stable view IDs and Phone presentation from src/core/phoneModeMatrix.ts. */
export function matrixEntries(root) {
  const src = fs.readFileSync(path.join(root, 'src/core/phoneModeMatrix.ts'), 'utf8');
  const out = new Map();
  for (const m of src.matchAll(/^\s+([a-z_]+): done\('([a-z]+)', '((?:[^'\\]|\\.)*)'(, true)?\)/gm)) {
    out.set(m[1], { presentation: 'dedicated', layout: m[2], completes: '2.2', primaryAction: Boolean(m[4]) });
  }
  for (const m of src.matchAll(/^\s+([a-z_]+): \{ presentation: '([a-z]+)', layout: '([a-z]+)'.*?completes: '([0-9.]+)'(.*?)\},?$/gm)) {
    out.set(m[1], { presentation: m[2], layout: m[3], completes: m[4], primaryAction: /primaryAction: true/.test(m[5]) });
  }
  return out;
}

function resolveImport(root, from, spec) {
  const base = path.posix.normalize(path.posix.join(path.posix.dirname(from), spec));
  for (const candidate of [base, `${base}.tsx`, `${base}.ts`, `${base}/index.tsx`]) {
    if (/\.(tsx|ts)$/.test(candidate) && fs.existsSync(path.join(root, candidate))) return candidate;
  }
  return null;
}

/** The entry file plus the .tsx files it reaches through relative imports inside the entry's own folder. */
export function screenFiles(root, entry) {
  const folder = path.posix.dirname(entry);
  const seen = new Set();
  const visit = rel => {
    if (seen.has(rel)) return;
    seen.add(rel);
    const src = stripComments(fs.readFileSync(path.join(root, rel), 'utf8'));
    for (const m of src.matchAll(/from '(\.{1,2}\/[^']+)'/g)) {
      const target = resolveImport(root, rel, m[1]);
      if (target && target.endsWith('.tsx') && path.posix.dirname(target).startsWith(folder)) visit(target);
    }
  };
  visit(entry);
  return [...seen].sort();
}

/** Actionable controls in one file: buttons, other click targets, menu/tab/switch roles and form submissions. */
export function actionCounts(rawSource) {
  const source = stripComments(rawSource);
  const count = re => (source.match(re) ?? []).length;
  const buttons = count(/<button\b/g);
  const clickTargets = Math.max(0, count(/\bonClick=/g) - buttons);
  const roles = count(/\brole=["'](menuitem|tab|switch|option|button|menuitemcheckbox|menuitemradio)["']/g);
  const forms = count(/<form\b/g);
  const pieces = {};
  for (const name of PHONE_PIECES) pieces[name] = count(new RegExp(String.raw`<${name}\b`, 'g'));
  return { buttons, clickTargets, roles, forms, pieces };
}

/** One row per routed view. */
export function screenCoverage(root) {
  const matrix = matrixEntries(root);
  return viewRoutes(root).map(route => {
    const files = route.file ? screenFiles(root, route.file) : [];
    const sum = { buttons: 0, clickTargets: 0, roles: 0, forms: 0, fields: 0, shared: 0, buffered: 0, pieces: {} };
    for (const rel of files) {
      const raw = fs.readFileSync(path.join(root, rel), 'utf8');
      const a = actionCounts(raw);
      const { counts } = scanSource(raw);
      sum.buttons += a.buttons; sum.clickTargets += a.clickTargets; sum.roles += a.roles; sum.forms += a.forms;
      for (const [k, v] of Object.entries(a.pieces)) sum.pieces[k] = (sum.pieces[k] ?? 0) + v;
      sum.shared += counts.shared; sum.buffered += counts.buffered;
      sum.fields += counts.shared + counts.buffered + counts.text + counts.textarea + counts.select + counts.number
        + counts.picker + counts.toggle + counts.range + counts.file;
    }
    return { ...route, files, ...sum, phone: matrix.get(route.view) ?? null };
  });
}
