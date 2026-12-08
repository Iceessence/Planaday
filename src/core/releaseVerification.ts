/**
 * AI Verified report and grouped release notes carried by a signed release manifest (owner policy amendment
 * GOV-2026-12-07, maintenance assignment 2.4.1A1-M1).
 *
 * The extension lives inside the signed manifest payload, so it is authenticated together with the release. It is read
 * leniently: a missing, malformed or overstated extension is dropped (null) and never makes an otherwise valid update
 * unavailable. Apps from before the amendment ignore it. Everything here is plain text; nothing is rendered as HTML.
 *
 * Clients show only what the report states. A report that claims physical-device testing anywhere, or records the
 * owner's own device result, is treated as invalid and not shown: only the owner verifies on physical devices, and that
 * is recorded on the device as Personally Verified (personalVerification.ts), never in a release.
 */

export type VerificationLevel = 'automated' | 'ci' | 'simulated' | 'emulator' | 'packaged' | 'physical';
export type VerificationResult = 'passed' | 'failed' | 'pending' | 'not-applicable';

export interface VerificationSection {
  id: string;
  title: string;
  level: VerificationLevel;
  result: VerificationResult;
  facts: string[];
}

export const VERIFICATION_METRICS = [
  'testFiles', 'testsPassed', 'testsFailed', 'testsSkipped', 'ciJobs', 'ciJobsPassed', 'interactionConfigurations',
  'interactionViewRuns', 'interactionChecks', 'interactionFindings', 'capabilitiesRemoved', 'capabilitiesAdded',
  'capabilitiesChanged', 'dockerAssertionsPassed', 'dockerAssertionsTotal', 'dockerBaselines',
] as const;
export type VerificationMetric = typeof VERIFICATION_METRICS[number];

export interface ReleaseVerificationReport {
  status: 'ai-verified';
  version: string;
  sourceCommit: string;
  verifiedAt: string;
  sections: VerificationSection[];
  metrics: Partial<Record<VerificationMetric, number>>;
  runs: { native: string | null; dockerCandidate: string | null; dockerPublication: string | null };
}

export interface ReleaseNotesGroups {
  added: string[];
  improved: string[];
  fixed: string[];
  knownIssues: string[];
}

export interface ManifestExtensions {
  verification: ReleaseVerificationReport | null;
  releaseNotes: ReleaseNotesGroups | null;
}

export const NO_EXTENSIONS: Readonly<ManifestExtensions> = Object.freeze({ verification: null, releaseNotes: null });

/** How a section was verified, in the words Software Updates shows. */
export const VERIFICATION_LEVEL_LABELS: Readonly<Record<VerificationLevel, string>> = Object.freeze({
  automated: 'Automated',
  ci: 'CI',
  simulated: 'Simulated',
  emulator: 'Emulator',
  packaged: 'Packaged build',
  physical: 'Physical device',
});

export const VERIFICATION_LEVEL_DESCRIPTIONS: Readonly<Record<VerificationLevel, string>> = Object.freeze({
  automated: 'Automated tests and measurements run by the developer tools, not on a phone or PC you own.',
  ci: 'Checks run by GitHub Actions on the exact release commit.',
  simulated: 'Simulated input or environment.',
  emulator: 'The packaged app on a disposable Android emulator, not a physical phone.',
  packaged: 'The packaged release file on an isolated test profile, not your own profile.',
  physical: 'Testing on a physical device by the owner.',
});

export const VERIFICATION_RESULT_LABELS: Readonly<Record<VerificationResult, string>> = Object.freeze({
  passed: 'Passed',
  failed: 'Failed',
  pending: 'Pending',
  'not-applicable': 'Not applicable',
});

const LEVELS = new Set<string>(Object.keys(VERIFICATION_LEVEL_LABELS));
const RESULTS = new Set<string>(Object.keys(VERIFICATION_RESULT_LABELS));
const METRICS = new Set<string>(VERIFICATION_METRICS);
const RUN = /^[1-9]\d{0,14}$/;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** Plain text only: no markup, no control characters, bounded length. */
function plain(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (!text || text.length > max || /<\/?[a-z!?]/i.test(text) || /[\u0000-\u0008\u000b-\u001f\u007f]/.test(text)) return null;
  return text;
}

function plainList(value: unknown, maxItems: number, maxLength: number): string[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > maxItems) return null;
  const out: string[] = [];
  for (const item of value) {
    const text = plain(item, maxLength);
    if (text === null) return null;
    out.push(text);
  }
  return out;
}

export function parseReleaseNotes(value: unknown): ReleaseNotesGroups | null {
  if (!isObject(value)) return null;
  const added = plainList(value.added, 12, 400);
  const improved = plainList(value.improved, 12, 400);
  const fixed = plainList(value.fixed, 12, 400);
  const knownIssues = plainList(value.knownIssues, 12, 400);
  if (!added || !improved || !fixed || !knownIssues) return null;
  if (!added.length && !improved.length && !fixed.length && !knownIssues.length) return null;
  return { added, improved, fixed, knownIssues };
}

/** The report for exactly this release, or null when it is absent, malformed or claims more than an AI can verify. */
export function parseVerificationReport(value: unknown, release: { version: string; sourceCommit: string }): ReleaseVerificationReport | null {
  if (!isObject(value) || value.format !== 1 || value.status !== 'ai-verified') return null;
  if (value.version !== release.version || value.sourceCommit !== release.sourceCommit) return null;
  if (typeof value.verifiedAt !== 'string' || !ISO.test(value.verifiedAt) || !Number.isFinite(Date.parse(value.verifiedAt))) return null;
  if (!Array.isArray(value.sections) || !value.sections.length || value.sections.length > 20) return null;
  const sections: VerificationSection[] = [];
  const ids = new Set<string>();
  for (const raw of value.sections) {
    if (!isObject(raw)) return null;
    const id = typeof raw.id === 'string' && /^[a-z][a-z0-9-]{0,39}$/.test(raw.id) ? raw.id : null;
    const title = plain(raw.title, 120);
    const facts = plainList(raw.facts, 12, 300);
    if (!id || ids.has(id) || !title || !facts || !facts.length) return null;
    if (typeof raw.level !== 'string' || !LEVELS.has(raw.level) || typeof raw.result !== 'string' || !RESULTS.has(raw.result)) return null;
    const level = raw.level as VerificationLevel;
    const result = raw.result as VerificationResult;
    // Only the owner tests on physical devices. A release report never claims it, and never records the owner's result.
    if (id === 'physical' ? level !== 'physical' || result === 'passed' || result === 'failed' : level === 'physical') return null;
    ids.add(id);
    sections.push({ id, title, level, result, facts });
  }
  const metrics: Partial<Record<VerificationMetric, number>> = {};
  if (value.metrics !== undefined) {
    if (!isObject(value.metrics)) return null;
    for (const [key, count] of Object.entries(value.metrics)) {
      if (!METRICS.has(key) || typeof count !== 'number' || !Number.isInteger(count) || count < 0) return null;
      metrics[key as VerificationMetric] = count;
    }
  }
  const runs = isObject(value.runs) ? value.runs : {};
  const run = (v: unknown) => (typeof v === 'string' && RUN.test(v) ? v : null);
  return {
    status: 'ai-verified',
    version: release.version,
    sourceCommit: release.sourceCommit,
    verifiedAt: value.verifiedAt,
    sections,
    metrics,
    runs: { native: run(runs.native), dockerCandidate: run(runs.dockerCandidate), dockerPublication: run(runs.dockerPublication) },
  };
}

/** Never throws. Unknown or invalid extensions are dropped; the release itself is judged by updateSecurity.ts. */
export function parseManifestExtensions(payload: unknown, release: { version: string; sourceCommit: string }): ManifestExtensions {
  try {
    if (!isObject(payload)) return { ...NO_EXTENSIONS };
    return { verification: parseVerificationReport(payload.verification, release), releaseNotes: parseReleaseNotes(payload.releaseNotes) };
  } catch {
    return { ...NO_EXTENSIONS };
  }
}

function decodeBase64Utf8(text: string): string {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}

/**
 * The extension of a channel document that verifyChannelDocument (updateSecurity.ts) has already accepted. Only call it
 * with that same document: it reads the manifest payload whose signature was verified, so the report is authenticated
 * with the release. updateSecurity.ts and the Windows verifier built from it stay unchanged.
 */
export function extensionsFromVerifiedDocument(document: unknown, release: { version: string; sourceCommit: string }): ManifestExtensions {
  try {
    const parsed = typeof document === 'string' ? JSON.parse(document) : document;
    if (!isObject(parsed) || !isObject(parsed.manifest) || typeof parsed.manifest.payload !== 'string') return { ...NO_EXTENSIONS };
    return parseManifestExtensions(JSON.parse(decodeBase64Utf8(parsed.manifest.payload)), release);
  } catch {
    return { ...NO_EXTENSIONS };
  }
}

/** The report's sections grouped by how they were verified, in the order Software Updates shows them. */
export function sectionsByLevel(report: ReleaseVerificationReport | null): Array<{ level: VerificationLevel; sections: VerificationSection[] }> {
  if (!report) return [];
  const order: VerificationLevel[] = ['automated', 'ci', 'simulated', 'emulator', 'packaged', 'physical'];
  return order
    .map((level) => ({ level, sections: report.sections.filter((s) => s.level === level) }))
    .filter((group) => group.sections.length > 0);
}

/** One line for the status card, built only from counts the report states. */
export function evidenceSummary(report: ReleaseVerificationReport | null): string | null {
  if (!report) return null;
  const m = report.metrics;
  const parts: string[] = [];
  if (m.testsPassed !== undefined) parts.push(`${m.testsPassed.toLocaleString('en-US')} automated tests passed${m.testsFailed ? `, ${m.testsFailed} failed` : ''}`);
  if (m.ciJobs !== undefined && m.ciJobsPassed !== undefined) parts.push(`${m.ciJobsPassed} of ${m.ciJobs} CI jobs`);
  if (m.dockerAssertionsPassed !== undefined && m.dockerAssertionsTotal !== undefined) parts.push(`${m.dockerAssertionsPassed.toLocaleString('en-US')} of ${m.dockerAssertionsTotal.toLocaleString('en-US')} server checks`);
  if (m.interactionChecks !== undefined) parts.push(`${m.interactionChecks.toLocaleString('en-US')} interface checks, ${m.interactionFindings ?? 0} findings`);
  if (m.capabilitiesRemoved !== undefined) parts.push(`${m.capabilitiesRemoved} features removed`);
  return parts.length ? parts.join(' · ') : null;
}
