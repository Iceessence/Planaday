// Owner policy amendment GOV-2026-12-07 (follow-up to Prompt 2.4.1A1): AI Verified promotion.
//
// The owner replaced mandatory independent human approval before Verified promotion with automatic AI Verified
// promotion. A release is AI Verified only when every automated engineering gate passed. These pure functions are the
// checks that replace the human approval; the policy gate (scripts/policy/policy-gate.mjs) collects their inputs itself
// and loads this file from the last Verified release when it has one (then the candidate, then the checkout), the same
// way it loads capability-gate.mjs. Keep it dependency-free (node built-ins only).
//
// Every check returns a list of problems. An empty list is the only pass. Unknown or missing input is a problem, never a
// pass (fail closed). Removing the human approval never relaxes any of these checks: weakening a required check, a
// protected path or an AI Verified requirement fails unless an owner amendment names that exact change.

export const AI_VERIFIED_FORMAT = 1;

/** How a section was verified. Clients show these words so emulator or simulated results never pass for device tests. */
export const LEVELS = ['automated', 'ci', 'simulated', 'emulator', 'packaged', 'physical'];
export const RESULTS = ['passed', 'failed', 'pending', 'not-applicable'];

/** Sections every AI Verified report carries. `physical` is the owner's device testing and is never claimed by the AI. */
export const REQUIRED_SECTIONS = [
  'tests', 'ci', 'interaction-audit', 'capabilities', 'android', 'windows', 'docker', 'upgrade', 'performance', 'artifacts', 'physical',
];
export const OPTIONAL_SECTIONS = ['integrations', 'accessibility', 'security'];

/** Numeric facts a report may carry. Each must be a non-negative integer; some must be zero for AI Verified. */
export const METRICS = [
  'testFiles', 'testsPassed', 'testsFailed', 'testsSkipped', 'ciJobs', 'ciJobsPassed', 'interactionConfigurations',
  'interactionViewRuns', 'interactionChecks', 'interactionFindings', 'capabilitiesRemoved', 'capabilitiesAdded',
  'capabilitiesChanged', 'dockerAssertionsPassed', 'dockerAssertionsTotal', 'dockerBaselines',
];
const MUST_BE_ZERO = ['testsFailed', 'interactionFindings', 'capabilitiesRemoved'];

/** The AI Verified requirements a governance record lists. A later record may add to them, never drop one silently. */
export const AI_VERIFIED_REQUIREMENTS = [
  'ci-evidence', 'capability-preservation', 'baseline-integrity', 'policy-not-weakened', 'engineering-acceptance',
  'verification-report', 'known-limitations', 'release-assets', 'signed-manifest',
];

const COMMIT = /^[0-9a-f]{40}$/;
const VERSION = /^\d+\.\d+\.\d+$/;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
const RUN = /^[1-9]\d{0,14}$/;
const plain = text => typeof text === 'string' && text.trim().length > 0 && text.length <= 300 && !/<\/?[a-z!?]/i.test(text) && !/[\u0000-\u0008\u000b-\u001f\u007f]/.test(text);

/** The governance record (release/policy/governance.json). Null input means no record (only before the amendment). */
export function readGovernance(value) {
  const problems = [];
  if (!value || typeof value !== 'object') return { governance: null, problems: ['There is no governance record'] };
  if (value.format !== 'planaday-release-governance' || value.formatVersion !== 1) problems.push('The governance record has an unknown format');
  if (value.promotion !== 'ai-verified') problems.push('The governance record names no AI Verified promotion');
  if (!['optional', 'required'].includes(value.independentApproval)) problems.push('The governance record must make independent approval "optional" or "required"');
  const requires = value.aiVerified?.requires;
  if (!Array.isArray(requires) || requires.some(r => typeof r !== 'string')) problems.push('The governance record lists no AI Verified requirements');
  else for (const r of AI_VERIFIED_REQUIREMENTS) if (!requires.includes(r)) problems.push(`The governance record drops the AI Verified requirement ${r}`);
  if (!Array.isArray(value.amendments) || !value.amendments.length) problems.push('The governance record has no amendment history');
  for (const a of value.amendments ?? []) {
    if (!a || typeof a.id !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(a.date ?? '') || a.authorizedBy !== 'owner' || !plain(a.summary ?? '') || !Array.isArray(a.changes)) {
      problems.push(`The amendment ${a?.id ?? '(unnamed)'} needs an id, a date, authorizedBy "owner", a summary and its list of changes`);
    }
  }
  return { governance: problems.length ? null : value, problems };
}

/**
 * Policy files must never get weaker without an owner amendment that names the exact change: a required workflow or job,
 * the evidence age limit, a protected path, an AI Verified requirement, or a required independent approval.
 * `trusted` and `candidate` each hold { checks, protectedPaths, governance } (any may be null before it existed).
 * Returns the problems and the weakenings an amendment covers (reported, not failed).
 */
export function verifyPolicyNotWeakened({ trusted, candidate }) {
  const weakenings = [];
  const t = trusted ?? {};
  const c = candidate ?? {};
  if (t.checks) {
    if (!c.checks) weakenings.push('required-checks:removed');
    else {
      for (const workflow of t.checks.workflows ?? []) {
        const now = (c.checks.workflows ?? []).find(w => w.path === workflow.path);
        if (!now) { weakenings.push(`required-checks:${workflow.path}`); continue; }
        for (const job of workflow.jobs ?? []) if (!(now.jobs ?? []).includes(job)) weakenings.push(`required-checks:${workflow.path}:${job}`);
      }
      if (!(Number(c.checks.maxEvidenceAgeDays) <= Number(t.checks.maxEvidenceAgeDays))) weakenings.push('required-checks:maxEvidenceAgeDays');
    }
  }
  if (t.protectedPaths) {
    const now = new Set((c.protectedPaths?.paths ?? []).map(p => p.pattern));
    for (const p of t.protectedPaths.paths ?? []) if (!now.has(p.pattern)) weakenings.push(`protected-paths:${p.pattern}`);
  }
  if (t.governance) {
    const now = new Set(c.governance?.aiVerified?.requires ?? []);
    for (const r of t.governance.aiVerified?.requires ?? []) if (!now.has(r)) weakenings.push(`ai-verified:${r}`);
    if (t.governance.independentApproval === 'required' && c.governance?.independentApproval !== 'required') weakenings.push('independent-approval:required');
    const ids = new Set((c.governance?.amendments ?? []).map(a => a.id));
    for (const a of t.governance.amendments ?? []) if (!ids.has(a.id)) weakenings.push(`amendment-history:${a.id}`);
  }
  const amendments = (c.governance?.amendments ?? []).filter(a => a?.authorizedBy === 'owner' && Array.isArray(a.changes));
  const problems = [];
  const amended = [];
  for (const w of weakenings) {
    // The amendment history itself can never be shortened, not even by an amendment.
    const by = w.startsWith('amendment-history:') ? null : amendments.find(a => a.changes.includes(w));
    if (by) amended.push(`${w} (owner amendment ${by.id})`);
    else problems.push(`The candidate weakens ${w} without an owner amendment that names it`);
  }
  return { problems, amended };
}

/**
 * The engineering acceptance record (release/acceptance/<version>.json) must accept this exact candidate, with Android and
 * Windows packaged acceptance passed, and name runs the gate itself read from GitHub as successful for the candidate.
 */
export function verifyAcceptanceRecord(record, { version, candidateSha, evidence }) {
  const problems = [];
  if (!record || typeof record !== 'object') return ['There is no engineering acceptance record for this version'];
  if (record.schema !== 1) problems.push('The acceptance record has an unknown schema');
  if (record.version !== version) problems.push(`The acceptance record is for ${record.version}, not ${version}`);
  if (record.sourceCommit !== candidateSha) problems.push(`The acceptance record accepted ${record.sourceCommit}, not the candidate ${candidateSha}`);
  for (const platform of ['android', 'windows', 'integrations']) {
    const check = record.checks?.[platform];
    const allowed = platform === 'integrations' ? ['passed', 'not-applicable'] : ['passed'];
    if (!allowed.includes(check?.status)) problems.push(`The ${platform} acceptance is ${check?.status ?? 'missing'}, not passed`);
    else if (typeof check.evidence !== 'string' || check.evidence.trim().length < 40) problems.push(`The ${platform} acceptance has no engineering evidence`);
  }
  const runs = evidence?.collectedBy === 'policy-gate' ? evidence.runs ?? [] : [];
  for (const [kind, workflow] of [['native', '.github/workflows/build-apps.yml'], ['docker', '.github/workflows/docker-publish.yml']]) {
    const id = Number(record[kind]?.run);
    const run = runs.find(r => r.id === id && r.path === workflow);
    if (!run) problems.push(`The accepted ${kind} run ${record[kind]?.run ?? '(none)'} is not a ${workflow} run the gate read for the candidate`);
    else if (run.headSha !== candidateSha || run.status !== 'completed' || run.conclusion !== 'success') problems.push(`The accepted ${kind} run ${id} did not succeed for the candidate`);
  }
  return problems;
}

/**
 * The verification report a release carries to clients (release/channel/inputs/<version>.json → `verification`). Every
 * required section is present with how it was verified; none failed; the AI never claims the owner's device testing; and
 * the numbers that must be zero are zero. Facts that the release files prove are cross-checked when building the manifest.
 */
export function verifyVerificationReport(report, { version, sourceCommit }) {
  const problems = [];
  if (!report || typeof report !== 'object') return ['The release has no verification report'];
  if (report.format !== AI_VERIFIED_FORMAT) problems.push('The verification report has an unknown format');
  if (report.status !== 'ai-verified') problems.push('The verification report does not state AI Verified');
  if (report.version !== version) problems.push(`The verification report describes ${report.version}, not ${version}`);
  if (report.sourceCommit !== sourceCommit) problems.push(`The verification report describes ${report.sourceCommit}, not the release source ${sourceCommit}`);
  if (!ISO.test(report.verifiedAt ?? '') || !Number.isFinite(Date.parse(report.verifiedAt))) problems.push('The verification report has no verification time');
  if (!Array.isArray(report.sections)) return [...problems, 'The verification report has no sections'];
  const seen = new Set();
  for (const s of report.sections) {
    const id = s?.id;
    if (![...REQUIRED_SECTIONS, ...OPTIONAL_SECTIONS].includes(id)) { problems.push(`Unknown verification section ${id}`); continue; }
    if (seen.has(id)) problems.push(`The verification section ${id} appears twice`);
    seen.add(id);
    if (!plain(s.title ?? '')) problems.push(`The verification section ${id} has no plain-text title`);
    if (!LEVELS.includes(s.level)) problems.push(`The verification section ${id} has an unknown level ${s.level}`);
    if (!RESULTS.includes(s.result)) problems.push(`The verification section ${id} has an unknown result ${s.result}`);
    if (!Array.isArray(s.facts) || !s.facts.length || s.facts.length > 12 || s.facts.some(f => !plain(f))) problems.push(`The verification section ${id} needs 1 to 12 plain-text facts`);
    if (id === 'physical') {
      if (s.level !== 'physical') problems.push('The owner device section must have the physical level');
      if (s.result === 'passed' || s.result === 'failed') problems.push('An AI Verified report never records the owner\'s physical-device result; it stays pending or not applicable');
    } else {
      if (s.level === 'physical') problems.push(`The section ${id} claims physical-device testing, which only the owner performs`);
      if (s.result === 'failed') problems.push(`The verification section ${id} failed`);
      if (REQUIRED_SECTIONS.includes(id) && s.result !== 'passed') problems.push(`The required verification section ${id} is ${s.result}, not passed`);
    }
  }
  for (const id of REQUIRED_SECTIONS) if (!seen.has(id)) problems.push(`The verification report has no ${id} section`);
  const metrics = report.metrics;
  if (!metrics || typeof metrics !== 'object') problems.push('The verification report has no metrics');
  else {
    for (const [key, value] of Object.entries(metrics)) {
      if (!METRICS.includes(key)) problems.push(`Unknown metric ${key}`);
      else if (!Number.isInteger(value) || value < 0) problems.push(`The metric ${key} is not a count`);
    }
    for (const key of ['testsPassed', 'testsFailed', 'interactionFindings', 'capabilitiesRemoved', 'dockerAssertionsPassed', 'dockerAssertionsTotal']) {
      if (!Number.isInteger(metrics[key])) problems.push(`The verification report has no ${key} count`);
    }
    for (const key of MUST_BE_ZERO) if (Number.isInteger(metrics[key]) && metrics[key] !== 0) problems.push(`${key} is ${metrics[key]}; AI Verified needs 0`);
    if (Number.isInteger(metrics.dockerAssertionsTotal) && metrics.dockerAssertionsPassed !== metrics.dockerAssertionsTotal) problems.push('Not every Docker assertion passed');
    if (Number.isInteger(metrics.ciJobs) && metrics.ciJobsPassed !== metrics.ciJobs) problems.push('Not every CI job passed');
  }
  const runs = report.runs;
  for (const key of ['native', 'dockerCandidate', 'dockerPublication']) {
    if (!RUN.test(String(runs?.[key] ?? ''))) problems.push(`The verification report names no ${key} run`);
  }
  if (!COMMIT.test(sourceCommit ?? '') || !VERSION.test(version ?? '')) problems.push('Invalid release identity');
  return problems;
}

/** Known limitations must be stated, with the owner's device testing status, so the app never overstates a release. */
export function verifyKnownLimitations(input) {
  const problems = [];
  if (!input || typeof input !== 'object') return ['There is no channel input'];
  if (!Array.isArray(input.limitations) || !input.limitations.length) problems.push('The channel input lists no known limitations');
  if (!['pending', 'passed'].includes(input.physicalDeviceTesting?.status)) problems.push('The channel input does not state the physical-device testing status');
  return problems;
}

/**
 * The promotion decision. Failures of any automated gate always fail. Independent approval blocks only when the governance
 * record makes it required (an optional advanced configuration since GOV-2026-12-07).
 */
export function decidePromotion({ failures = [], aiProblems = [], governance, protectionProblems = [] }) {
  const fail = [...failures, ...aiProblems];
  if (!governance) fail.push('There is no valid governance record');
  if (fail.length) return { result: 'fail', failures: fail, blockers: [] };
  if (governance.independentApproval === 'required' && protectionProblems.length) return { result: 'blocked', failures: [], blockers: protectionProblems };
  return { result: 'promote', failures: [], blockers: [] };
}
