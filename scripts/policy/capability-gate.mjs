// Prompt 2.4.1A1: the trusted release policy checks. Pure functions over data the policy gate collects itself
// (scripts/policy/policy-gate.mjs). The gate loads THIS FILE from the last Verified release's tagged source, not from the
// candidate, so a candidate cannot weaken the checks that judge it; a changed copy here only takes effect after it has
// been released, reviewed and promoted. Keep it dependency-free (node built-ins only): it is imported from a temporary
// copy of the trusted revision.
//
// Every check returns a list of problems. An empty list is the only pass. Unknown or missing input is a problem, never
// a pass (fail closed).
import crypto from 'node:crypto';

export const GATE_FORMAT = 1;

/** Categories of the capability manifest compared by ID. */
export const ID_CATEGORIES = [
  'presentations', 'modules', 'views', 'actions', 'settings', 'widgets', 'surfaces', 'settingsCenterCategories',
  'settingsContainers', 'nested', 'recordTypes', 'databaseVersions', 'criticalWorkflows', 'tests', 'workflows',
  // Prompt 2.4.1A2: a registered feature cannot disappear without an authorized retirement either. Baselines from
  // before 5.1.10 have no features, so the comparison starts with the first baseline that has them.
  'features',
  // Prompt 2.4.1A3 (Checkpoint H): a feature's keyed sub-capabilities and accessibility guarantees, and its behavioral
  // contracts, cannot disappear either, even when the feature ID stays.
  'featureCapabilities', 'featureAccessibility', 'contracts',
  // Prompt 2.4.1A5 (Checkpoints AD and AF): a module design contract and a design-integrity rule cannot disappear either.
  'designContracts', 'designRules',
];

/**
 * Categories added to the manifest after its first format. A manifest generated from a source that predates one has no
 * such key (the generator omits it, so historical baselines regenerate byte-identically). A candidate must carry the
 * category whenever the baseline it is compared with has it, so a candidate that drops the feature registry fails.
 */
export const INTRODUCED_CATEGORIES = new Set(['features', 'featureCapabilities', 'featureAccessibility', 'contracts', 'designContracts', 'designRules']);

/** Prompt 2.4.1A3: behavioral categories compared by the reduction rules of compareBehavior (not by ID alone). */
export const BEHAVIORAL_CATEGORIES = ['featureDetail', 'contracts', 'testProtection', 'safeguards'];

/** Exceptions that no approval can grant (safeguard 5). */
export const UNWAIVABLE = ['unknown-regression', 'data-loss', 'secret-exposure', 'unsigned-release'];

const idOf = entry => (entry !== null && typeof entry === 'object' ? String(entry.id) : String(entry));
const sha256 = text => crypto.createHash('sha256').update(text).digest('hex');

/** A nested-workflow key built from its file and position (`MusicView-confirm-1`) rather than a literal title or ID. */
export function ordinalNestedKey(id) {
  return /\/[a-z]+:[A-Z][A-Za-z0-9]*-[a-z]+-\d+$/.test(id);
}

/**
 * Compare a candidate manifest with a baseline. Removed IDs fail unless an authorized retirement names them;
 * changed definitions are reported for review. Positional nested keys are compared as counts per file and kind,
 * because adding a dialog earlier in a file renumbers the ones after it.
 */
export function compareCapabilities(baseline, candidate, { retired = new Set(), label = 'baseline', replacements = [] } = {}) {
  const failures = [];
  const removed = [];
  const changed = [];
  const added = [];
  if (baseline?.format !== 'planaday-capability-manifest' || candidate?.format !== 'planaday-capability-manifest') {
    return { failures: [`${label}: not a capability manifest`], removed, changed, added };
  }
  for (const category of ID_CATEGORIES) {
    const before = Array.isArray(baseline[category]) ? baseline[category] : [];
    if (!Array.isArray(candidate[category])) {
      if (INTRODUCED_CATEGORIES.has(category) && !Array.isArray(baseline[category])) continue;
      failures.push(`${label}: the candidate manifest has no ${category}`);
      continue;
    }
    const after = new Map(candidate[category].map(entry => [idOf(entry), entry]));
    const beforeIds = new Set(before.map(idOf));
    for (const entry of before) {
      const id = idOf(entry);
      if (category === 'nested' && ordinalNestedKey(id)) continue;
      if (!after.has(id)) {
        if (retired.has(`${category}:${id}`)) continue;
        removed.push({ category, id });
      } else if (JSON.stringify(entry) !== JSON.stringify(after.get(id))) {
        changed.push({ category, id });
      }
    }
    for (const id of after.keys()) if (!beforeIds.has(id)) added.push({ category, id });
    if (category === 'nested') {
      const counts = list => {
        const map = new Map();
        for (const entry of list) {
          const id = idOf(entry);
          if (!ordinalNestedKey(id)) continue;
          const group = id.replace(/-\d+$/, '');
          map.set(group, (map.get(group) ?? 0) + 1);
        }
        return map;
      };
      const was = counts(before);
      const now = counts(candidate.nested);
      for (const [group, count] of was) {
        if ((now.get(group) ?? 0) < count && !retired.has(`nested:${group}`)) removed.push({ category, id: `${group} (${count} → ${now.get(group) ?? 0})` });
      }
    }
  }
  for (const mode of baseline.presentations ?? []) {
    const now = (candidate.presentations ?? []).find(entry => entry.id === mode.id);
    if (mode.status === 'delivered' && now && now.status !== 'delivered' && !retired.has(`presentations:${mode.id}`)) {
      removed.push({ category: 'presentations', id: `${mode.id} (no longer delivered)` });
    }
  }
  const platform = (what, a, b) => { if (a !== b) failures.push(`${label}: ${what} changed from ${a} to ${b}`); };
  platform('the Android application ID', baseline.platforms?.android?.applicationId, candidate.platforms?.android?.applicationId);
  platform('the Windows storage origin', baseline.platforms?.windows?.storageOrigin, candidate.platforms?.windows?.storageOrigin);
  platform('the server image', baseline.platforms?.server?.image, candidate.platforms?.server?.image);
  for (const permission of baseline.platforms?.android?.permissions ?? []) {
    if (!(candidate.platforms?.android?.permissions ?? []).includes(permission) && !retired.has(`permissions:${permission}`)) {
      removed.push({ category: 'permissions', id: permission });
    }
  }
  for (const permission of candidate.platforms?.android?.permissions ?? []) {
    if (!(baseline.platforms?.android?.permissions ?? []).includes(permission)) changed.push({ category: 'permissions', id: `${permission} (new)` });
  }
  // Prompt 2.4.1A3: a retired feature takes its keyed statements and contracts with it; anything else stays required.
  const featureRetired = id => retired.has(`features:${id}`);
  const kept = removed.filter(entry => !(['featureCapabilities', 'featureAccessibility'].includes(entry.category) && featureRetired(entry.id.split('#')[0]))
    && !(entry.category === 'contracts' && featureRetired((baseline.contracts ?? []).find(c => c.id === entry.id)?.feature)));
  removed.length = 0;
  removed.push(...kept);
  const behavior = compareBehavior(baseline, candidate, { retired, label, replacements });
  const design = compareDesign(baseline, candidate, { retired, label });
  for (const entry of removed) failures.push(`${label}: ${entry.category} ${entry.id} was removed without an authorized retirement`);
  failures.push(...behavior.failures, ...design.failures);
  changed.push(...behavior.changed, ...design.changed);
  return { failures, removed, changed, added, reductions: behavior.reductions };
}

// ── Prompt 2.4.1A5 (Checkpoints AD, AF and AH): design contracts and design-integrity rules ─────────────────────────

/** A rule's enforcement may only stay or grow stronger: gate > ratchet > review. */
export const ENFORCEMENT_RANK = { review: 1, ratchet: 2, gate: 3 };

/**
 * A design contract whose content changed needs a higher version (and its history says why); a lower version, or a
 * changed contract with the same version, fails. A design rule may not lose strength or change how it detects without
 * a retirement. Removal of either is already a removed ID (ID_CATEGORIES).
 */
export function compareDesign(baseline, candidate, { retired = new Set(), label = 'baseline' } = {}) {
  const failures = [];
  const changed = [];
  if (Array.isArray(baseline?.designContracts) && Array.isArray(candidate?.designContracts)) {
    const now = new Map(candidate.designContracts.map(entry => [entry.id, entry]));
    for (const was of baseline.designContracts) {
      const is = now.get(was.id);
      // A cumulative inventory keeps only identities; their presence is judged by compareCapabilities.
      if (!is || (was.version === undefined && was.digest === undefined)) continue;
      if (Array.isArray(was.history) && (!Array.isArray(is.history) || was.history.some((entry, index) => is.history[index] !== entry))) {
        failures.push(`${label}: the design contract ${was.id} removed or rewrote its history`);
      }
      if (Number(is.version) < Number(was.version)) failures.push(`${label}: the design contract ${was.id} went from version ${was.version} back to ${is.version}`);
      else if (is.digest !== was.digest) {
        if (Number(is.version) === Number(was.version)) failures.push(`${label}: the design contract ${was.id} changed without a new version`);
        else changed.push({ category: 'designContracts', id: `${was.id} (version ${was.version} → ${is.version})` });
      }
    }
  }
  if (Array.isArray(baseline?.designRules) && Array.isArray(candidate?.designRules)) {
    const now = new Map(candidate.designRules.map(entry => [entry.id, entry]));
    for (const was of baseline.designRules) {
      const is = now.get(was.id);
      if (!is || retired.has(`designRules:${was.id}`) || (was.method === undefined && was.enforcement === undefined)) continue;
      if ((ENFORCEMENT_RANK[is.enforcement] ?? 0) < (ENFORCEMENT_RANK[was.enforcement] ?? 0)) failures.push(`${label}: the design rule ${was.id} was weakened from ${was.enforcement} to ${is.enforcement}`);
      if (is.method !== was.method) failures.push(`${label}: the design rule ${was.id} changed its method from ${was.method} to ${is.method}`);
      if (is.digest !== was.digest) changed.push({ category: 'designRules', id: was.id });
    }
  }
  return { failures, changed };
}

// ── Prompt 2.4.1A3 (Checkpoints H, I and K): behavioral reductions ──────────────────────────────────────────────────

const RANK = {
  platform: { full: 2, partial: 1, none: 0 },
  offline: { full: 2, read_only: 1, none: 0 },
  sync: { synced: 2, device_only: 1, not_stored: 0 },
  safety: { safe: 0, reversible: 1, external: 2, destructive: 3 },
};
const NOT_REACHABLE = new Set(['unavailable', 'future_dependency']);
const DELIVERED = new Set(['implemented', 'implemented_verified', 'partial', 'platform_specific', 'deprecated']);
const missingFrom = (before, after) => (before ?? []).filter(item => !(after ?? []).includes(item));
/** How many items of `before` are missing from `after`, counting repeats (a multiset difference). */
const missingCount = (before, after) => {
  const left = new Map();
  for (const item of after ?? []) left.set(item, (left.get(item) ?? 0) + 1);
  let missing = 0;
  for (const item of before ?? []) { const n = left.get(item) ?? 0; if (n) left.set(item, n - 1); else missing += 1; }
  return missing;
};
const byIdMap = list => new Map((Array.isArray(list) ? list : []).map(entry => [idOf(entry), entry]));

/**
 * What a candidate lost against a baseline although every ID may remain (Checkpoint H 11.1 and 11.4, Checkpoint K
 * 14.2 to 14.4): less platform, presentation, offline or sync availability; records, views, actions, settings or widgets
 * a feature no longer claims; contracts with fewer categories, tagged tests, assertions, expectations or mutants;
 * newly skipped, focused or conditional tests, a narrowed test configuration, assertions that cannot fail; weaker action
 * safeguards and tighter setting limits. Each is a failure unless an authorized retirement names it
 * (`featureDetail:<feature>`, `contracts:<id>`, `testProtection:<file>` or `testProtection:config`,
 * `safeguards:<actions|settings|widgets>:<id>`). A contract may also record an equivalent or stronger test replacement
 * in its own history for the candidate's release (Checkpoint K 14.3): the replaced tests must be named, and every
 * replacing test must exist and carry the contract's tag.
 *
 * Only categories both manifests have are compared: a baseline from before 5.1.11 has none of them.
 */
export function compareBehavior(baseline, candidate, { retired = new Set(), label = 'baseline', replacements = [] } = {}) {
  const failures = [];
  const changed = [];
  const reductions = [];
  const version = candidate?.release?.version ?? null;
  const reduce = (key, text) => {
    reductions.push({ key, text });
    if (!retired.has(key)) failures.push(`${label}: ${text} (${key})`);
  };
  for (const category of BEHAVIORAL_CATEGORIES) {
    if (baseline?.[category] !== undefined && candidate?.[category] === undefined) failures.push(`${label}: the candidate manifest has no ${category}`);
  }

  // Features: availability, claims and status.
  if (Array.isArray(baseline?.featureDetail) && Array.isArray(candidate?.featureDetail)) {
    const now = byIdMap(candidate.featureDetail);
    const claimed = kind => new Set(candidate.featureDetail.flatMap(f => f[kind] ?? []));
    for (const was of baseline.featureDetail) {
      const is = now.get(was.id);
      const key = `featureDetail:${was.id}`;
      if (!is) continue; // a removed feature fails as a removed ID
      if (retired.has(`features:${was.id}`)) continue;
      for (const platform of Object.keys(was.platforms ?? {})) {
        if ((RANK.platform[is.platforms?.[platform]] ?? -1) < (RANK.platform[was.platforms[platform]] ?? 0)) reduce(key, `${was.id} is less available on ${platform} (${was.platforms[platform]} → ${is.platforms?.[platform] ?? 'missing'})`);
      }
      for (const [mode, kind] of Object.entries(was.presentations ?? {})) {
        const next = is.presentations?.[mode];
        if (!NOT_REACHABLE.has(kind) && (next === undefined || NOT_REACHABLE.has(next))) reduce(key, `${was.id} is no longer reachable in ${mode} (${kind} → ${next ?? 'missing'})`);
      }
      if ((RANK.offline[is.offline] ?? -1) < (RANK.offline[was.offline] ?? 0)) reduce(key, `${was.id} works less offline (${was.offline} → ${is.offline})`);
      if ((RANK.sync[is.sync] ?? -1) < (RANK.sync[was.sync] ?? 0)) reduce(key, `${was.id} synchronizes less (${was.sync} → ${is.sync})`);
      if (DELIVERED.has(was.status) && !DELIVERED.has(is.status)) reduce(key, `${was.id} is no longer delivered (${was.status} → ${is.status})`);
      for (const record of missingFrom(was.records, is.records)) reduce(key, `${was.id} no longer stores ${record}`);
      for (const view of missingFrom(was.views, is.views)) reduce(key, `${was.id} is no longer reached from the ${view} view`);
      for (const kind of ['actions', 'settings', 'widgets']) {
        // Relocating a claim to another feature is allowed; losing it is not.
        const elsewhere = claimed(kind);
        for (const id of missingFrom(was[kind], is[kind])) if (!elsewhere.has(id)) reduce(key, `${was.id} lost its ${kind.slice(0, -1)} ${id}, which no feature claims now`);
      }
      for (const dependency of is.dependencies ?? []) {
        if (!now.has(String(dependency).split(':')[0])) failures.push(`${label}: ${was.id} depends on ${dependency}, which is not registered (broken dependency)`);
      }
      if (JSON.stringify(was) !== JSON.stringify(is)) changed.push({ category: 'featureDetail', id: was.id });
    }
    // Statements that lose their verification.
    const statements = byIdMap(candidate.featureCapabilities);
    for (const was of baseline.featureCapabilities ?? []) {
      const is = statements.get(was.id);
      if (is && was.contracts?.length && !is.contracts?.length && !retired.has(`features:${was.feature}`)) reduce(`featureCapabilities:${was.id}`, `${was.id} is no longer verified by any contract`);
    }
  }

  // Contracts (Checkpoint K 14.2 and 14.3).
  if (Array.isArray(baseline?.contracts) && Array.isArray(candidate?.contracts)) {
    const now = byIdMap(candidate.contracts);
    for (const was of baseline.contracts) {
      const is = now.get(was.id);
      // A cumulative inventory lists contract IDs only; their behavior is compared with the Verified baseline.
      if (!is || !was.tagged) continue;
      const key = `contracts:${was.id}`;
      const history = (is.history ?? []).filter(h => h && h.release === version);
      const replacedTests = new Set(history.flatMap(h => h.replaced ?? []));
      const replacingTests = history.flatMap(h => h.by ?? []);
      const expectationChanged = history.some(h => h.expectation && h.expectation.before && h.expectation.after && h.expectation.evidence);
      for (const category of missingFrom(was.categories, is.categories)) reduce(key, `${was.id} no longer verifies ${category}`);
      for (const capability of missingFrom(was.covers, is.covers)) reduce(key, `${was.id} no longer covers ${capability}`);
      for (const mutant of missingFrom(was.mutants, is.mutants)) reduce(`${key}#${mutant}`, `${was.id} dropped its controlled mutant ${mutant}`);
      for (const [category, count] of Object.entries(was.tagged?.categories ?? {})) {
        if (!(is.tagged?.categories?.[category] > 0) && count > 0) reduce(key, `${was.id} has no running test for ${category} any more`);
      }
      // Removed tagged tests: each must be named in a replacement record, and every replacing test must exist.
      const lost = missingFrom(was.taggedTests, is.taggedTests);
      const unexplained = lost.filter(test => !replacedTests.has(test));
      for (const test of unexplained) reduce(key, `${was.id} lost the tagged test ${test} without a recorded replacement`);
      for (const test of replacingTests) if (!(is.taggedTests ?? []).includes(test)) failures.push(`${label}: ${was.id} records ${test} as a replacement, but no such tagged test runs`);
      if ((is.tagged?.tests ?? 0) < (was.tagged?.tests ?? 0) && !(lost.length && !unexplained.length && replacingTests.length)) reduce(key, `${was.id} has fewer running tagged tests (${was.tagged.tests} → ${is.tagged?.tests ?? 0})`);
      if ((is.tagged?.assertions ?? 0) < (was.tagged?.assertions ?? 0) && !replacingTests.length && !expectationChanged) reduce(key, `${was.id} has fewer assertions (${was.tagged.assertions} → ${is.tagged?.assertions ?? 0})`);
      if ((is.tagged?.conditional ?? 0) > (was.tagged?.conditional ?? 0)) reduce(key, `${was.id} has newly conditional tagged tests`);
      if ((is.tagged?.literalOnly ?? 0) > (was.tagged?.literalOnly ?? 0)) reduce(key, `${was.id} has a tagged test that asserts only literals (it can never fail)`);
      if ((is.tagged?.notRunning ?? 0) > (was.tagged?.notRunning ?? 0)) reduce(key, `${was.id} has a tagged test that no longer runs`);
      // Changed expected outputs: a literal expectation of a kept test that disappeared needs a recorded reason.
      const goneExpectations = missingCount(was.expectations, is.expectations);
      if (goneExpectations && !expectationChanged && !lost.length) reduce(key, `${was.id}: ${goneExpectations} literal expectation(s) of its tests changed or were removed without a recorded reason`);
      if (is.revision !== was.revision || JSON.stringify(is.tagged) !== JSON.stringify(was.tagged)) changed.push({ category: 'contracts', id: was.id });
    }
  }

  // The test suite (Checkpoint K 14.4).
  if (baseline?.testProtection && candidate?.testProtection) {
    const was = baseline.testProtection.config ?? {};
    const is = candidate.testProtection.config ?? {};
    const config = 'testProtection:config';
    for (const pattern of missingFrom(was.include, is.include)) reduce(config, `the test configuration no longer includes ${pattern}`);
    for (const pattern of missingFrom(is.exclude, was.exclude)) reduce(config, `the test configuration newly excludes ${pattern}`);
    if (Number(is.retry ?? 0) > Number(was.retry ?? 0)) reduce(config, `the test configuration retries failed tests (${is.retry})`);
    for (const timeout of ['testTimeout', 'hookTimeout', 'teardownTimeout']) {
      if (is[timeout] !== undefined && Number(is[timeout]) > Number(was[timeout] ?? 0) && was[timeout] !== undefined) reduce(config, `${timeout} was raised (${was[timeout]} → ${is[timeout]})`);
    }
    if ((is.script ?? null) !== (was.script ?? null)) reduce(config, `the test script changed (${was.script} → ${is.script})`);
    for (const file of missingFrom(is.overrides, was.overrides)) reduce(config, `${file} would replace the test configuration`);
    for (const file of missingFrom(was.setupFiles, is.setupFiles)) changed.push({ category: 'testProtection', id: `setup file ${file} removed` });
    if (is.passWithNoTests && !was.passWithNoTests) reduce(config, 'the test configuration passes with no tests');
    const files = byIdMap(candidate.testProtection.files);
    for (const before of baseline.testProtection.files ?? []) {
      const after = files.get(before.id);
      if (!after) continue; // a removed test file fails as a removed ID
      const key = `testProtection:${before.id}`;
      for (const title of missingFrom(after.skipped, before.skipped)) reduce(key, `${before.id} › ${title} is newly skipped`);
      for (const title of missingFrom(after.todo, before.todo)) reduce(key, `${before.id} › ${title} is newly a todo`);
      for (const title of missingFrom(after.conditional, before.conditional)) reduce(key, `${before.id} › ${title} newly runs only on a condition`);
      if (after.literalAssertions > before.literalAssertions) reduce(key, `${before.id} gained assertions that compare literals only (they can never fail)`);
      if (after.tests < before.tests || after.assertions < before.assertions) changed.push({ category: 'testProtection', id: `${before.id}: ${before.tests} → ${after.tests} tests, ${before.assertions} → ${after.assertions} assertions` });
      for (const mock of missingFrom(after.mocks, before.mocks)) changed.push({ category: 'testProtection', id: `${before.id} newly mocks ${mock}` });
    }
    for (const file of candidate.testProtection.files ?? []) {
      for (const title of file.only ?? []) failures.push(`${label}: ${file.id} › ${title} is focused (.only), which skips every other test`);
    }
  }

  // Safeguards and limits (Checkpoint H 11.4).
  if (baseline?.safeguards && candidate?.safeguards) {
    const actions = byIdMap(candidate.safeguards.actions);
    for (const was of baseline.safeguards.actions ?? []) {
      const is = actions.get(was.id);
      if (!is) continue;
      const key = `safeguards:actions:${was.id}`;
      if (was.confirmation === 'confirm' && is.confirmation !== 'confirm') reduce(key, `${was.id} no longer asks for confirmation`);
      if ((RANK.safety[is.safety] ?? 0) < (RANK.safety[was.safety] ?? 0)) reduce(key, `${was.id} is classified as safer than before (${was.safety} → ${is.safety})`);
      if (was.permission && is.permission !== was.permission) reduce(key, `${was.id} no longer requires the ${was.permission} role`);
      for (const [need, on] of Object.entries(was.requires ?? {})) if (on && !is.requires?.[need]) reduce(key, `${was.id} no longer requires ${need}`);
      if (was.offline && !is.offline) reduce(key, `${was.id} no longer works offline`);
      for (const placement of missingFrom(was.placements, is.placements)) reduce(key, `${was.id} can no longer be placed in ${placement}`);
      if (was.modes === null ? is.modes !== null : missingFrom(was.modes, is.modes ?? was.modes).length) reduce(key, `${was.id} is offered in fewer presentations`);
      if (was.handled && !is.handled) reduce(key, `${was.id} only opens its view now instead of performing the action`);
    }
    const settings = byIdMap(candidate.safeguards.settings);
    for (const was of baseline.safeguards.settings ?? []) {
      const is = settings.get(was.id);
      if (!is) continue;
      const key = `safeguards:settings:${was.id}`;
      const a = was.control ?? {};
      const b = is.control ?? {};
      if (a.kind !== b.kind) changed.push({ category: 'safeguards', id: `${was.id} control ${a.kind} → ${b.kind}` });
      else if (a.kind === 'number' && (b.min > a.min || b.max < a.max)) reduce(key, `${was.id} accepts a narrower range (${a.min}–${a.max} → ${b.min}–${b.max})`);
      else if (a.kind === 'select') for (const option of missingFrom(a.options, b.options)) reduce(key, `${was.id} no longer offers ${option}`);
      else if (a.kind === 'text' && b.maxLength < a.maxLength) reduce(key, `${was.id} accepts shorter text (${a.maxLength} → ${b.maxLength})`);
      if (was.permission && is.permission !== was.permission) reduce(key, `${was.id} no longer requires the ${was.permission} role`);
      if (was.platforms === null ? is.platforms !== null : missingFrom(was.platforms, is.platforms ?? was.platforms).length) reduce(key, `${was.id} is available on fewer platforms`);
      if (was.modes === null ? is.modes !== null : missingFrom(was.modes, is.modes ?? was.modes).length) reduce(key, `${was.id} is offered in fewer presentations`);
      if (was.localExposure && !is.localExposure) reduce(key, `${was.id} can no longer be shown in its module`);
      for (const placement of missingFrom(was.placements, is.placements)) reduce(key, `${was.id} can no longer be placed in ${placement}`);
    }
    const widgets = byIdMap(candidate.safeguards.widgets);
    for (const was of baseline.safeguards.widgets ?? []) {
      const is = widgets.get(was.id);
      if (!is) continue;
      const key = `safeguards:widgets:${was.id}`;
      for (const host of missingFrom(was.hosts, is.hosts)) reduce(key, `${was.id} can no longer be added to ${host}`);
      if (was.offline && !is.offline) reduce(key, `${was.id} no longer works offline`);
      if (was.resizable && !is.resizable) reduce(key, `${was.id} can no longer be resized`);
      const max = s => (Array.isArray(s?.max) ? s.max[0] * s.max[1] : 0);
      if (max(is.size) < max(was.size)) reduce(key, `${was.id} has a smaller maximum size`);
    }
    // File types a picker accepted. A type is still accepted when its family wildcard (image/*) now is.
    const pickers = byIdMap(candidate.safeguards.fileTypes);
    for (const was of baseline.safeguards.fileTypes ?? []) {
      const is = pickers.get(was.id)?.types ?? [];
      const accepted = type => is.includes(type) || (type.includes('/') && is.includes(`${type.split('/')[0]}/*`));
      for (const type of was.types ?? []) if (!accepted(type)) reduce(`safeguards:fileTypes:${was.id}`, `${was.id} no longer accepts ${type} files`);
    }
    // Actions an Android notification offered.
    const notifications = byIdMap(candidate.safeguards.notificationActions);
    for (const was of baseline.safeguards.notificationActions ?? []) {
      const is = notifications.get(was.id) ?? { count: 0, labels: [] };
      const key = `safeguards:notificationActions:${was.id}`;
      if (is.count < was.count) reduce(key, `${was.id} offers fewer notification actions (${was.count} → ${is.count})`);
      for (const label of missingFrom(was.labels, is.labels)) reduce(key, `${was.id} no longer offers the notification action "${label}"`);
    }
  }

  // Checkpoint I: a feature retired as an equivalent replacement must be replaced by one at least as capable.
  for (const replacement of replacements) failures.push(...verifyEquivalentReplacement(baseline, candidate, replacement).map(p => `${label}: ${p}`));
  return { failures, changed, reductions };
}

/**
 * Checkpoint I: an authorized retirement classified as `replacement` claims that `replacedBy` does everything the
 * retired feature did. It must keep every capability and accessibility key, at least the same platform, presentation,
 * offline and sync availability, every record, view, action, setting and widget, and every contract (moved to the
 * replacing feature). A less capable replacement fails even with an approval: it is a degradation and must be
 * classified as one.
 */
export function verifyEquivalentReplacement(baseline, candidate, { feature, replacedBy }) {
  const problems = [];
  const old = (baseline?.featureDetail ?? []).find(f => f.id === feature);
  const next = (candidate?.featureDetail ?? []).find(f => f.id === replacedBy);
  if (!old) return [];
  if (!next) return [`the replacement ${replacedBy} of ${feature} is not registered`];
  const keys = (list, id) => (list ?? []).filter(s => s.feature === id).map(s => s.id.split('#')[1]);
  for (const kind of ['featureCapabilities', 'featureAccessibility']) {
    for (const key of missingFrom(keys(baseline[kind], feature), keys(candidate[kind], replacedBy))) problems.push(`${replacedBy} does not keep ${feature}#${key}; a less capable replacement is a degradation, not an equivalent replacement`);
  }
  for (const platform of Object.keys(old.platforms ?? {})) if ((RANK.platform[next.platforms?.[platform]] ?? -1) < (RANK.platform[old.platforms[platform]] ?? 0)) problems.push(`${replacedBy} is less available on ${platform} than ${feature}`);
  for (const [mode, kind] of Object.entries(old.presentations ?? {})) if (!NOT_REACHABLE.has(kind) && NOT_REACHABLE.has(next.presentations?.[mode] ?? 'unavailable')) problems.push(`${replacedBy} is not reachable in ${mode}, where ${feature} was`);
  if ((RANK.offline[next.offline] ?? -1) < (RANK.offline[old.offline] ?? 0)) problems.push(`${replacedBy} works less offline than ${feature}`);
  if ((RANK.sync[next.sync] ?? -1) < (RANK.sync[old.sync] ?? 0)) problems.push(`${replacedBy} synchronizes less than ${feature}`);
  for (const kind of ['records', 'views', 'actions', 'settings', 'widgets']) for (const item of missingFrom(old[kind], next[kind])) problems.push(`${replacedBy} does not keep ${feature}'s ${kind.slice(0, -1)} ${item}`);
  const contracts = (candidate?.contracts ?? []);
  for (const contract of (baseline?.contracts ?? []).filter(c => c.feature === feature)) {
    const moved = contracts.find(c => c.id === contract.id);
    if (!moved || moved.feature !== replacedBy) problems.push(`the contract ${contract.id} of ${feature} is not kept by ${replacedBy}`);
  }
  return problems;
}

/** The union of every baseline's IDs, each with the first version that had it. */
export function cumulativeInventory(manifests) {
  const out = { format: 'planaday-capability-manifest', platforms: manifests.at(-1)?.platforms ?? {}, presentations: [] };
  for (const category of ID_CATEGORIES) {
    const seen = new Map();
    for (const manifest of manifests) {
      for (const entry of manifest[category] ?? []) {
        const id = idOf(entry);
        // Prompt 2.4.1A3: a contract keeps its feature, so retiring the feature retires its contracts here too.
        if (!seen.has(id)) seen.set(id, category === 'presentations' ? entry : { id, since: manifest.release?.version ?? null, ...(category === 'contracts' && entry.feature ? { feature: entry.feature } : {}) });
      }
    }
    out[category] = [...seen.values()];
  }
  // A permission any earlier baseline had stays required unless retired.
  const permissions = new Set(manifests.flatMap(manifest => manifest.platforms?.android?.permissions ?? []));
  out.platforms = { ...out.platforms, android: { ...(out.platforms.android ?? {}), permissions: [...permissions].sort() } };
  return out;
}

const VERSION = /^(\d+)\.(\d+)\.(\d+)$/;
export function compareVersions(a, b) {
  const pa = VERSION.exec(a)?.slice(1).map(Number) ?? [0, 0, 0];
  const pb = VERSION.exec(b)?.slice(1).map(Number) ?? [0, 0, 0];
  for (let i = 0; i < 3; i += 1) if (pa[i] !== pb[i]) return pa[i] - pb[i];
  return 0;
}

/**
 * The candidate's baseline index against the trusted copy. Earlier entries are append-only and byte-for-byte
 * unchanged; a candidate may record baselines only for versions before its own; every manifest matches its hash.
 * `manifestBytes(path)` reads a file from the candidate commit (or returns null).
 *
 * One exception (Prompt 2.4.1A2): the records commit that follows a release keeps that release's version, so it
 * would record "its own" baseline, while the gate also requires a baseline for the Verified release. `published` is
 * the release the signed Verified channel names, as the policy gate resolved it: { version, tag, sourceCommit,
 * manifestSha256 }, where manifestSha256 is the hash of the manifest the trusted generator produced from that tag's
 * exact source. Only an entry for that same version, naming that tag and source commit and carrying exactly those
 * manifest bytes, is accepted. A baseline for an unpublished, unpromoted or later version, or one that differs in any
 * byte from the published source, still fails.
 */
export function verifyBaselineIndex({ trusted, candidate, candidateVersion, manifestBytes, published = null }) {
  const problems = [];
  if (candidate?.format !== 'planaday-capability-baselines' || !Array.isArray(candidate.baselines)) return ['The candidate has no baseline index'];
  const byVersion = new Map(candidate.baselines.map(entry => [entry.version, entry]));
  if (byVersion.size !== candidate.baselines.length) problems.push('The baseline index lists a version twice');
  for (const entry of trusted?.baselines ?? []) {
    const now = byVersion.get(entry.version);
    if (!now) problems.push(`The baseline of ${entry.version} was removed`);
    else if (JSON.stringify(now) !== JSON.stringify(entry)) problems.push(`The baseline of ${entry.version} was changed`);
  }
  let previous = null;
  for (const entry of candidate.baselines) {
    if (previous && compareVersions(previous, entry.version) >= 0) problems.push('The baseline index is not in increasing version order');
    previous = entry.version;
    if (compareVersions(entry.version, candidateVersion) >= 0 && !isPublishedOwnBaseline(entry, candidateVersion, published)) {
      problems.push(`The candidate ${candidateVersion} records a baseline for ${entry.version}; a release never records its own baseline`);
    }
    const bytes = manifestBytes(entry.manifest);
    if (!bytes) { problems.push(`The baseline manifest of ${entry.version} is missing`); continue; }
    if (sha256(bytes) !== entry.manifestSha256) problems.push(`The baseline manifest of ${entry.version} does not match its recorded SHA-256`);
    let manifest = null;
    try { manifest = JSON.parse(bytes.toString('utf8')); } catch { problems.push(`The baseline manifest of ${entry.version} is not JSON`); continue; }
    if (manifest.release?.version !== entry.version || manifest.release?.sourceCommit !== entry.sourceCommit) {
      problems.push(`The baseline manifest of ${entry.version} names another release`);
    }
  }
  return problems;
}

/** The post-release records exception of verifyBaselineIndex: every field must match the Verified release exactly. */
export function isPublishedOwnBaseline(entry, candidateVersion, published) {
  if (!published || typeof published !== 'object') return false;
  const hex = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
  return entry.version === candidateVersion
    && published.version === candidateVersion
    && typeof published.tag === 'string' && entry.tag === published.tag
    && /^[a-f0-9]{40}$/.test(published.sourceCommit ?? '') && entry.sourceCommit === published.sourceCommit
    && hex(published.manifestSha256) && entry.manifestSha256 === published.manifestSha256;
}

/**
 * CI evidence for the candidate, as the gate itself read it from the GitHub API. Rejects evidence for another commit,
 * runs that did not succeed, workflows outside the trusted list, missing required jobs, evidence older than the
 * candidate or than `maxAgeDays`, and any success flag a file supplied instead of the API.
 */
export function verifyEvidence(evidence, { candidateSha, required, trustedWorkflows, commitTime, now = Date.now(), maxAgeDays = 14 }) {
  const problems = [];
  if (evidence?.collectedBy !== 'policy-gate' || !Array.isArray(evidence.runs)) return ['The evidence was not collected by the policy gate from GitHub'];
  for (const flag of ['passed', 'success', 'ok', 'approved']) {
    if (Object.hasOwn(evidence, flag)) problems.push(`The evidence carries a "${flag}" flag; only workflow results read from GitHub count`);
  }
  if (evidence.candidateSha !== candidateSha) problems.push(`The evidence describes ${evidence.candidateSha}, not the candidate ${candidateSha}`);
  for (const want of required ?? []) {
    const runs = evidence.runs.filter(run => run.path === want.path);
    if (!trustedWorkflows.includes(want.path)) problems.push(`${want.path} is not a trusted workflow`);
    const run = runs.find(r => r.headSha === candidateSha && r.conclusion === 'success') ?? runs.find(r => r.headSha === candidateSha) ?? runs[0];
    if (!run) { problems.push(`No ${want.path} run for the candidate`); continue; }
    if (run.headSha !== candidateSha) problems.push(`The ${want.path} run ${run.id} built ${run.headSha}, not the candidate (stale evidence)`);
    if (run.status !== 'completed' || run.conclusion !== 'success') problems.push(`The ${want.path} run ${run.id} finished as ${run.conclusion ?? run.status}`);
    const finished = Date.parse(run.updatedAt ?? '');
    if (!Number.isFinite(finished)) problems.push(`The ${want.path} run ${run.id} has no completion time`);
    else {
      if (commitTime && finished < commitTime) problems.push(`The ${want.path} run ${run.id} finished before the candidate commit (stale evidence)`);
      if (now - finished > maxAgeDays * 86_400_000) problems.push(`The ${want.path} run ${run.id} is older than ${maxAgeDays} days (stale evidence)`);
    }
    for (const job of want.jobs ?? []) {
      const found = (run.jobs ?? []).filter(j => j.name === job || j.name.startsWith(`${job} (`));
      if (!found.length) problems.push(`The ${want.path} run ${run.id} has no "${job}" job (missing gate)`);
      for (const j of found) if (j.conclusion !== 'success') problems.push(`The ${want.path} job "${j.name}" finished as ${j.conclusion ?? j.status}`);
    }
  }
  return problems;
}

/**
 * An owner or independent approval. Only a review GitHub recorded on a protected environment counts: the gate reads it
 * from the API (`GET /repos/{repo}/actions/runs/{id}/approvals`). A text, a file or a flag the implementing developer
 * wrote is not an approval. It must name the exact candidate, come from a trusted approver who did not implement the
 * change, and be current.
 */
export function verifyApproval(approval, { candidateSha, environment, trustedApprovers, implementers, now = Date.now(), maxAgeDays = 7 }) {
  const problems = [];
  if (!approval || approval.source !== 'github-environment-review' || !/^[1-9]\d*$/.test(String(approval.runId ?? ''))) {
    return ['The approval is not a review recorded by GitHub on a protected environment'];
  }
  if (approval.state !== 'approved') problems.push(`The review is ${approval.state}, not approved`);
  if (approval.environment !== environment) problems.push(`The review is for ${approval.environment}, not ${environment}`);
  if (approval.headSha !== candidateSha) problems.push(`The review approved ${approval.headSha}, not the candidate ${candidateSha} (a changed candidate needs a new approval)`);
  const reviewer = String(approval.reviewer ?? '').toLowerCase();
  if (!(trustedApprovers ?? []).map(a => a.toLowerCase()).includes(reviewer)) problems.push(`${approval.reviewer} is not a trusted approver`);
  if ((implementers ?? []).map(a => a.toLowerCase()).includes(reviewer)) problems.push(`${approval.reviewer} implemented the candidate; self-approval is not independent`);
  const at = Date.parse(approval.submittedAt ?? '');
  if (!Number.isFinite(at)) problems.push('The review has no time');
  else if (now - at > maxAgeDays * 86_400_000) problems.push(`The review is older than ${maxAgeDays} days (expired)`);
  return problems;
}

/**
 * An exception or retirement record. It must name requirement IDs, the exact candidate, a rationale, a scope, an expiry
 * and compensating controls, carry a verified approval, and never waive the unwaivable categories.
 */
export function verifyException(exception, context) {
  const problems = [];
  if (!exception || typeof exception !== 'object') return ['No exception record'];
  if (UNWAIVABLE.includes(exception.category)) problems.push(`${exception.category} can never be waived`);
  problems.push(...verifyRemovalRecord(exception));
  // No self-authorization: whoever the record names as implementing the change cannot be the approver.
  context = { ...context, implementers: [...(context.implementers ?? []), ...(Array.isArray(exception.implementedBy) ? exception.implementedBy : [])] };
  if (!Array.isArray(exception.requirements) || !exception.requirements.length) problems.push('The exception names no requirement IDs');
  for (const field of ['rationale', 'scope', 'compensatingControls']) if (!exception[field]) problems.push(`The exception has no ${field}`);
  const expires = Date.parse(exception.expires ?? '');
  if (!Number.isFinite(expires)) problems.push('The exception has no expiry');
  else if (expires < (context.now ?? Date.now())) problems.push('The exception has expired');
  problems.push(...verifyApproval(exception.approval, context).map(p => `Exception approval: ${p}`));
  return problems;
}

/** Prompt 2.4.1A3 (Checkpoint I): what a removal, degradation, deprecation or replacement record must state. */
export const CHANGE_CLASSIFICATIONS = ['removal', 'degradation', 'deprecation', 'replacement'];
export const REMOVAL_RECORD_FIELDS = ['features', 'reason', 'modules', 'consequences', 'alternatives', 'migration', 'compatibility', 'documentation', 'verification', 'authorization', 'implementedBy'];

/**
 * Checkpoint I: a retirement of a capability, behavior, safeguard or test is a classified change. Its record names the
 * affected feature IDs, the reason, the modules and layouts, the consequences for people and their data, the
 * alternatives, the migration, compatibility, documentation and verification, the owner's authorization reference and
 * who implemented it. A `replacement` also names `replacedBy`, which the gate checks is at least as capable.
 * Records approved before this format (none exist) are not re-checked: trusted retirements are never verified again.
 */
export function verifyRemovalRecord(record) {
  const problems = [];
  if (!CHANGE_CLASSIFICATIONS.includes(record?.classification)) problems.push(`The record classifies the change as ${record?.classification ?? 'nothing'}; it must be one of ${CHANGE_CLASSIFICATIONS.join(', ')}`);
  for (const field of REMOVAL_RECORD_FIELDS) {
    const value = record?.[field];
    if (value === undefined || value === null || (typeof value === 'string' && !value.trim()) || (Array.isArray(value) && !value.length)) problems.push(`The record has no ${field}`);
  }
  if (record?.classification === 'replacement' && !record.replacedBy) problems.push('A replacement names no replacedBy feature');
  return problems;
}

/** Simple glob (`**`, `*`) matching for protected paths. */
export function globMatch(pattern, file) {
  const re = new RegExp(`^${pattern.split('**').map(part => part.split('*').map(s => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[^/]*')).join('.*')}$`);
  return re.test(file);
}

/** Changed files that fall under a protected path, with the pattern that protects each. */
export function protectedChanges(changedFiles, policy) {
  const out = [];
  for (const file of changedFiles) {
    const rule = (policy?.paths ?? []).find(p => globMatch(p.pattern, file));
    if (rule) out.push({ file, pattern: rule.pattern, reason: rule.reason });
  }
  return out;
}

/**
 * The repository settings that make approval independent. Read from the GitHub API by the gate. Without them the
 * gate cannot tell the owner's approval from the developer's, so promotion is blocked (not passed).
 */
export function verifyRepositoryProtection(settings, { environment, trustedApprovers }) {
  const problems = [];
  if (!settings || typeof settings !== 'object') return ['The repository settings could not be read'];
  if (settings.credentialIsAdmin !== false) problems.push('The developer credential has administrator rights, so GitHub cannot separate the developer from the approver');
  const env = settings.environment;
  if (!env?.exists) problems.push(`The ${environment} environment does not exist`);
  else {
    const reviewers = (env.reviewers ?? []).map(r => String(r).toLowerCase());
    if (!reviewers.length) problems.push(`The ${environment} environment has no required reviewers`);
    if (!reviewers.some(r => (trustedApprovers ?? []).map(a => a.toLowerCase()).includes(r))) problems.push(`No trusted approver is a required reviewer of ${environment}`);
    if (env.preventSelfReview !== true) problems.push(`${environment} does not prevent self-review`);
    if (env.canAdminsBypass !== false) problems.push(`Administrators can bypass the ${environment} protection rules`);
  }
  if (settings.developerLogin && (trustedApprovers ?? []).map(a => a.toLowerCase()).includes(String(settings.developerLogin).toLowerCase())) {
    problems.push(`The developer credential belongs to ${settings.developerLogin}, a trusted approver; approvals would be self-approvals`);
  }
  return problems;
}
