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
];

/**
 * Categories added to the manifest after its first format. A manifest generated from a source that predates one has no
 * such key (the generator omits it, so historical baselines regenerate byte-identically). A candidate must carry the
 * category whenever the baseline it is compared with has it, so a candidate that drops the feature registry fails.
 */
export const INTRODUCED_CATEGORIES = new Set(['features']);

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
export function compareCapabilities(baseline, candidate, { retired = new Set(), label = 'baseline' } = {}) {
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
  for (const entry of removed) failures.push(`${label}: ${entry.category} ${entry.id} was removed without an authorized retirement`);
  return { failures, removed, changed, added };
}

/** The union of every baseline's IDs, each with the first version that had it. */
export function cumulativeInventory(manifests) {
  const out = { format: 'planaday-capability-manifest', platforms: manifests.at(-1)?.platforms ?? {}, presentations: [] };
  for (const category of ID_CATEGORIES) {
    const seen = new Map();
    for (const manifest of manifests) {
      for (const entry of manifest[category] ?? []) {
        const id = idOf(entry);
        if (!seen.has(id)) seen.set(id, category === 'presentations' ? entry : { id, since: manifest.release?.version ?? null });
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
  if (!Array.isArray(exception.requirements) || !exception.requirements.length) problems.push('The exception names no requirement IDs');
  for (const field of ['rationale', 'scope', 'compensatingControls']) if (!exception[field]) problems.push(`The exception has no ${field}`);
  const expires = Date.parse(exception.expires ?? '');
  if (!Number.isFinite(expires)) problems.push('The exception has no expiry');
  else if (expires < (context.now ?? Date.now())) problems.push('The exception has expired');
  problems.push(...verifyApproval(exception.approval, context).map(p => `Exception approval: ${p}`));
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
