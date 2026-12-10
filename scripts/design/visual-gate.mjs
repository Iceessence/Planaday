// Prompt 2.4.1A5 (Checkpoint AH, rule visual.baseline-integrity): the protected visual references cannot be replaced,
// loosened or erased to hide a regression.
//
// release/visual/ holds:
//   policy.json            the configurations, the tolerances and the reference environment;
//   references/<cfg>.json  per configuration, per view: the structure (controls, headings, landmarks), the perceptual
//                          fingerprint and the metrics the design audit captured (scripts/design-audit.mjs);
//   references/index.json  what was captured, where (commit, CI run, browser, platform) and when;
//   discrepancies.json     the known findings of the ratchet rules, each assigned to its redesign batch;
//   changes/<version>.json change records: why references or known discrepancies changed in that release.
//
// verifyVisualIntegrity compares the candidate's release/visual with the trusted one (the Verified release's):
//   - every tolerance stays equal or stricter, and no configuration is dropped;
//   - every earlier change record is still present, byte-identical;
//   - every trusted reference is still present; one whose content changed must be named by a change record of the
//     candidate's version, with a permitted classification, a reason and evidence (`*` only for an environment change);
//   - the discrepancy ledger may only shrink, unless a `known-discrepancy` record names the rule, the view and a batch;
//   - `initial-baseline` is allowed only while the trusted release has no references (5.1.13 introduced them).
// The design audit separately requires the screens to match the committed references, so a changed screen needs new
// references, and new references need a change record: a regression cannot pass silently.
//
// This file imports only Node built-ins: the policy gate loads the Verified release's copy of it from a cache.

import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const VISUAL_DIR = 'release/visual';
export const CLASSIFICATIONS = ['initial-baseline', 'intended-redesign', 'defect-fix', 'new-feature', 'environment', 'fixture', 'known-discrepancy'];
/** Classifications that may name every configuration and view at once. Any other names exactly what changed. */
export const WILDCARD_CLASSIFICATIONS = ['initial-baseline', 'environment', 'fixture'];
/** Tolerances that may only stay equal or decrease (a larger value accepts more change). */
export const TOLERANCE_KEYS = [
  ['fingerprint', 'blockThreshold'], ['fingerprint', 'maxMeanDifference'], ['fingerprint', 'maxChangedShare'],
  ['structure', 'maxMissingControls'], ['structure', 'maxAddedControls'], ['density', 'maxAboveFoldIncrease'],
];

export function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
  return value;
}
export const digest = value => crypto.createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex').slice(0, 20);
export const configFile = label => `${label.replace(/[@:]/g, '-')}.json`;

/** Loads a release/visual state through `read(file) → string | null` and `list(dir) → file names`. */
export function loadVisualState({ read, list }) {
  const json = file => { const text = read(`${VISUAL_DIR}/${file}`); if (text === null || text === undefined) return null; try { return JSON.parse(text); } catch { return { __invalid: file }; } };
  const references = {};
  for (const name of list(`${VISUAL_DIR}/references`)) {
    if (name === 'index.json' || !name.endsWith('.json')) continue;
    references[name] = json(`references/${name}`);
  }
  const changes = {};
  for (const name of list(`${VISUAL_DIR}/changes`)) if (name.endsWith('.json')) changes[name] = read(`${VISUAL_DIR}/changes/${name}`);
  return { policy: json('policy.json'), index: json('references/index.json'), references, ledger: json('discrepancies.json'), changes };
}

export function changeRecordProblems(document, version) {
  const problems = [];
  if (!document || typeof document !== 'object') return [`changes/${version}.json is not valid JSON`];
  if (document.version !== version) problems.push(`changes/${version}.json names version ${document.version}`);
  if (!Array.isArray(document.records) || !document.records.length) problems.push(`changes/${version}.json has no records`);
  const ids = new Set();
  for (const record of document.records ?? []) {
    const where = `change record ${record.id ?? '(no id)'}`;
    if (!record.id || ids.has(record.id)) problems.push(`${where}: a unique id is required`);
    ids.add(record.id);
    if (!CLASSIFICATIONS.includes(record.classification)) problems.push(`${where}: classification ${record.classification} is not one of ${CLASSIFICATIONS.join(', ')}`);
    for (const field of ['configs', 'views']) {
      const value = record[field];
      if (value === '*') { if (!WILDCARD_CLASSIFICATIONS.includes(record.classification)) problems.push(`${where}: ${record.classification} must name its ${field}`); }
      else if (!Array.isArray(value) || !value.length) problems.push(`${where}: ${field} must be "*" or a list`);
    }
    if (String(record.reason ?? '').trim().length < 20) problems.push(`${where}: the reason must explain the change`);
    if (!String(record.evidence ?? '').trim()) problems.push(`${where}: evidence is required`);
    if (record.classification === 'known-discrepancy' && (!Array.isArray(record.rules) || !record.rules.length || !/^2\.\d+\.\d+$/.test(String(record.batch ?? '')))) problems.push(`${where}: a known discrepancy names its rules and the redesign batch that fixes it`);
    if (record.classification === 'environment' && (!record.environment?.from || !record.environment?.to)) problems.push(`${where}: an environment change names the environment it moves from and to`);
    // A material departure (from the view's storyboard, its design contract, or its primary workflow) needs the owner's
    // approval. Neither the implementer, a passing comparison nor silence can give it.
    if (MATERIAL_CLASSIFICATIONS.includes(record.classification) && typeof record.material !== 'boolean') problems.push(`${where}: say whether the change is material (material: true or false)`);
    if (record.material === true) {
      const approval = record.ownerApproval ?? {};
      if (!approval.by || !approval.date || !APPROVAL_COMMENT.test(String(approval.reference ?? ''))) problems.push(`${where}: a material change needs the owner's approval: by, date and the GitHub comment that gives it`);
      else if ((Array.isArray(record.implementedBy) ? record.implementedBy : []).map(name => String(name).toLowerCase()).includes(String(approval.by).toLowerCase())) problems.push(`${where}: the approver implemented the change; self-approval does not count`);
    }
  }
  return problems;
}

/** Classifications that must state whether they are material. */
export const MATERIAL_CLASSIFICATIONS = ['intended-redesign', 'new-feature'];
/** An owner approval is a GitHub issue or pull request comment; the policy gate reads it and checks its author. */
export const APPROVAL_COMMENT = /^https:\/\/github\.com\/[^/]+\/[^/]+\/(?:issues|pull)\/\d+#issuecomment-(\d+)$/;

/** The material records of a change document, for the policy gate to verify against GitHub. */
export function materialRecords(document) {
  return (document?.records ?? []).filter(record => record?.material === true).map(record => ({ id: record.id, by: record.ownerApproval?.by ?? null, reference: record.ownerApproval?.reference ?? null }));
}

const covers = (record, config, view) => (record.configs === '*' || record.configs.includes(config)) && (record.views === '*' || record.views.includes(view));
const ledgerKey = entry => `${entry.rule}|${entry.view}|${entry.selector}`;

/**
 * @param trusted    the Verified release's state (loadVisualState)
 * @param candidate  the candidate's state
 * @param version    the candidate's version
 * @param views      the routed views every configuration must cover
 * @param requireReferences  true for acceptance, publication and promotion: the candidate must carry references
 */
export function verifyVisualIntegrity({ trusted, candidate, version, views = [], requireReferences = false }) {
  const problems = [];
  const notes = [];
  const policy = candidate.policy;
  if (!policy || policy.__invalid) return { problems: ['release/visual/policy.json is missing or invalid'], notes };
  const trustedRefs = Object.keys(trusted.references ?? {}).length > 0;
  const candidateRefs = Object.keys(candidate.references ?? {}).length > 0;

  // Tolerances and configurations
  if (trusted.policy && !trusted.policy.__invalid) {
    for (const [group, key] of TOLERANCE_KEYS) {
      const was = trusted.policy[group]?.[key];
      const is = policy[group]?.[key];
      if (was === undefined) continue;
      if (typeof is !== 'number') problems.push(`the tolerance ${group}.${key} was removed`);
      else if (is > was) problems.push(`the tolerance ${group}.${key} was loosened from ${was} to ${is}`);
    }
    if (policy.fingerprint?.columns !== trusted.policy.fingerprint?.columns) problems.push(`the fingerprint grid changed from ${trusted.policy.fingerprint?.columns} to ${policy.fingerprint?.columns} columns`);
    for (const config of trusted.policy.configs ?? []) if (!(policy.configs ?? []).includes(config)) problems.push(`the configuration ${config} was dropped`);
    const before = new Set((trusted.policy.excludedViews ?? []).map(entry => entry.view));
    for (const entry of policy.excludedViews ?? []) if (!before.has(entry.view)) problems.push(`the view ${entry.view} was newly excluded from visual coverage`);
  }
  // A view is left out only with its reason, and only where the first policy or the Verified one already left it out.
  const excluded = new Set();
  for (const entry of policy.excludedViews ?? []) {
    if (!entry || !/^[a-z_]+$/.test(entry.view ?? '') || typeof entry.reason !== 'string' || entry.reason.trim().length < 20) problems.push(`the excluded view ${entry?.view ?? '?'} needs a reason`);
    else excluded.add(entry.view);
  }
  for (const [group, key] of TOLERANCE_KEYS) if (typeof policy[group]?.[key] !== 'number') problems.push(`the policy has no ${group}.${key}`);

  // Earlier change records stay, byte-identical
  for (const [name, bytes] of Object.entries(trusted.changes ?? {})) {
    if (!(name in (candidate.changes ?? {}))) problems.push(`the change record changes/${name} was removed`);
    else if (candidate.changes[name] !== bytes) problems.push(`the change record changes/${name} was altered`);
  }
  const changeFile = `${version}.json`;
  const ownText = candidate.changes?.[changeFile];
  let own = null;
  if (ownText !== undefined && ownText !== null) {
    try { own = JSON.parse(ownText); } catch { own = null; }
    problems.push(...changeRecordProblems(own, version));
  }
  // The published record remains evidence, and cannot authorize another change to the same release.
  const historical = trustedRefs && ownText != null && ownText === trusted.changes?.[changeFile];
  const records = historical ? [] : own?.records ?? [];
  const initial = records.filter(record => record.classification === 'initial-baseline');

  // References
  if (!trustedRefs) {
    if (!initial.length) problems.push(`the Verified release has no visual references, so ${version} must establish them with an initial-baseline change record`);
    else notes.push(`${version} establishes the first visual references (${initial.map(record => record.id).join(', ')}).`);
  } else if (initial.length) {
    problems.push(`initial-baseline is not allowed: the Verified release already has visual references`);
  }
  if (!candidateRefs) {
    if (requireReferences || trustedRefs) problems.push('the candidate has no visual references');
    else notes.push('The candidate has no visual references yet; they are captured in CI and committed before acceptance.');
  } else {
    if (!candidate.index || candidate.index.__invalid) problems.push('references/index.json is missing or invalid');
    for (const config of policy.configs ?? []) {
      const file = candidate.references[configFile(config)];
      if (!file || file.__invalid) { problems.push(`no references for ${config}`); continue; }
      if (file.config !== config) problems.push(`references/${configFile(config)} names ${file.config}`);
      for (const view of views) if (!excluded.has(view) && !file.views?.[view]) problems.push(`no reference for ${view} in ${config}`);
    }
    if (trustedRefs) {
      for (const [name, was] of Object.entries(trusted.references)) {
        if (!was || was.__invalid) continue;
        const is = candidate.references[name];
        if (!is) { problems.push(`the references of ${was.config} were removed`); continue; }
        for (const [view, entry] of Object.entries(was.views ?? {})) {
          const now = is.views?.[view];
          if (!now) { problems.push(`the reference for ${view} in ${was.config} was removed`); continue; }
          if (digest(now) === digest(entry)) continue;
          const record = records.find(item => item.classification !== 'known-discrepancy' && covers(item, was.config, view));
          if (!record) problems.push(`the reference for ${view} in ${was.config} changed without a change record in changes/${version}.json`);
        }
      }
    }
  }

  // The discrepancy ledger may only shrink
  const ledger = candidate.ledger;
  if (!ledger || ledger.__invalid || !Array.isArray(ledger.entries)) problems.push('discrepancies.json is missing or invalid');
  else {
    for (const entry of ledger.entries) {
      if (!/^2\.\d+\.\d+$/.test(String(entry.batch ?? ''))) problems.push(`the known discrepancy ${ledgerKey(entry)} has no redesign batch`);
    }
    if (trusted.ledger && Array.isArray(trusted.ledger.entries)) {
      const was = new Map(trusted.ledger.entries.map(entry => [ledgerKey(entry), entry]));
      for (const entry of ledger.entries) {
        const before = was.get(ledgerKey(entry));
        for (const [config, count] of Object.entries(entry.configs ?? {})) {
          const allowed = before?.configs?.[config] ?? 0;
          if (count <= allowed) continue;
          const record = records.find(item => item.classification === 'known-discrepancy' && item.rules.includes(entry.rule) && covers(item, config, entry.view));
          if (!record) problems.push(`the known discrepancy ${ledgerKey(entry)} grew in ${config} (${allowed} → ${count}) without a known-discrepancy change record`);
        }
      }
    }
  }
  return { problems, notes };
}

/** The routed views of src/core/phoneModeMatrix.ts, read as text so the gate needs no TypeScript. */
export function matrixViews(source) {
  const start = (source ?? '').indexOf('export const PHONE_MODULE_MATRIX');
  if (start < 0) return [];
  const block = source.slice(start, source.indexOf('\n};', start));
  return [...new Set([...block.matchAll(/^ {2}([a-z_]+): /gm)].map(m => m[1]))];
}

/**
 * Judges the candidate revision against the trusted one through `read(ref, file)` (text or null) and `list(ref, dir)`
 * (file names). The policy gate calls this on the Verified release's copy of this file.
 */
export function verifyRevisions({ read, list, trustedRef, candidateRef, requireReferences = false }) {
  const at = ref => ({ read: file => read(ref, file), list: dir => list(ref, dir) });
  const candidate = at(candidateRef);
  let version = null;
  try { version = JSON.parse(candidate.read('package.json') ?? '{}').version ?? null; } catch { version = null; }
  const views = matrixViews(candidate.read('src/core/phoneModeMatrix.ts'));
  if (!version || !views.length) return { version, views, material: [], problems: ['the candidate\'s version or routed views could not be read'], notes: [] };
  let own = null;
  try { own = JSON.parse(candidate.read(`${VISUAL_DIR}/changes/${version}.json`) ?? 'null'); } catch { own = null; }
  return { version, views, material: materialRecords(own), ...verifyVisualIntegrity({ trusted: loadVisualState(at(trustedRef)), candidate: loadVisualState(candidate), version, views, requireReferences }) };
}

// ── CLI: node scripts/design/visual-gate.mjs [--trusted <ref>] [--candidate <ref>|--worktree] [--require-references] ──

const isMain = Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const argv = process.argv.slice(2);
  const option = name => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : undefined; };
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
  const git = (...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8', maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'ignore'] });
  const atRef = ref => ({
    read: file => { try { return git('show', `${ref}:${file}`); } catch { return null; } },
    list: dir => { try { return git('ls-tree', '--name-only', `${ref}:${dir}`).split('\n').filter(Boolean); } catch { return []; } },
  });
  let trustedRef = option('trusted');
  if (!trustedRef) {
    try { git('fetch', '--quiet', 'origin', 'update-channel', '--tags'); } catch { /* offline */ }
    const channel = JSON.parse(git('show', 'origin/update-channel:channels/verified.json'));
    const manifest = JSON.parse(Buffer.from(channel.manifest.payload, 'base64').toString('utf8'));
    const verified = manifest.release?.version ?? manifest.version;
    trustedRef = git('tag', '-l', `v${verified}-rc.*`).split('\n').filter(Boolean).sort((a, b) => Number(a.split('-rc.')[1]) - Number(b.split('-rc.')[1])).at(-1);
  }
  const candidateRef = option('candidate') ?? 'HEAD';
  const fs = await import('node:fs');
  const candidateSource = argv.includes('--worktree') ? {
    read: file => { try { return fs.readFileSync(path.join(root, file), 'utf8'); } catch { return null; } },
    list: dir => { try { return fs.readdirSync(path.join(root, dir)); } catch { return []; } },
  } : atRef(candidateRef);
  const pkg = JSON.parse(candidateSource.read('package.json'));
  const views = matrixViews(candidateSource.read('src/core/phoneModeMatrix.ts'));
  const result = verifyVisualIntegrity({ trusted: loadVisualState(atRef(trustedRef)), candidate: loadVisualState(candidateSource), version: pkg.version, views, requireReferences: argv.includes('--require-references') });
  console.log(`Visual integrity of ${argv.includes('--worktree') ? 'the working tree' : candidateRef} (${pkg.version}) against ${trustedRef}, ${views.length} views:`);
  for (const note of result.notes) console.log(`  note: ${note}`);
  for (const problem of result.problems) console.log(`  FAIL ${problem}`);
  console.log(result.problems.length ? `${result.problems.length} problem(s).` : 'PASS');
  process.exit(result.problems.length ? 1 : 0);
}
