import { createHash } from 'node:crypto';

export const JOB = 'runtime-reliability';
export const ARTIFACT = 'Planaday-Runtime-Reliability';
export const POLICY = 'release/verification/runtime-budgets.json';
export const SUITES = Object.freeze([
  'tests/alarmRuntime241A8.test.ts', 'tests/alarmRingingSettings241A8.test.tsx', 'tests/nativeAlarmLedger.test.ts', 'tests/alarmCancellationRegression.test.tsx',
  'tests/connectionManagerPrompt110.test.tsx', 'tests/musicQueue21.test.tsx', 'tests/timerRestartState241A6.test.ts',
  'tests/autoInstallLifecycle241A3.test.tsx', 'tests/moduleErrorIsolation20.test.tsx', 'tests/runtimeGate241A8.test.ts',
]);
export const REQUIRED_CASES = Object.freeze({
  'tests/alarmRuntime241A8.test.ts': { minimum: 9, names: [
    'owns one elapsed deadline across repeated resume and clears its timer',
    'claims an occurrence once across competing windows and restart',
    'persists expiry exactly once, preserves recurrence and consumes a one-time alarm',
    'retains additive fields when an older client submits a current revision',
    'rechecks a claimed delivery after reopening inside the grace window',
    'does not disable a newer one-time schedule while an earlier delivery settles',
    'keeps a due snooze visible to the updater and ignores a stale alarm revision',
  ] },
  'tests/alarmRingingSettings241A8.test.tsx': { minimum: 1, names: ['shares a named duration control and its stored value across both settings surfaces'] },
  'tests/nativeAlarmLedger.test.ts': { minimum: 1, names: ['keeps deleted alarms silent and valid alarms armed'] },
  'tests/alarmCancellationRegression.test.tsx': { minimum: 11, names: [] },
  'tests/connectionManagerPrompt110.test.tsx': { minimum: 10, names: ['survives server restart, MagicDNS failure, and music playback failover'] },
  'tests/musicQueue21.test.tsx': { minimum: 6, names: [] },
  'tests/timerRestartState241A6.test.ts': { minimum: 4, names: [] },
  'tests/autoInstallLifecycle241A3.test.tsx': { minimum: 27, names: [] },
  'tests/moduleErrorIsolation20.test.tsx': { minimum: 1, names: ['keeps navigation, Settings, Backup and Export, Software Updates'] },
  'tests/runtimeGate241A8.test.ts': { minimum: 4, names: ['refuses missing or fabricated deliberate ringing results'] },
});

export const RINGING_CONFIGURATIONS = Object.freeze([
  'phone@412x915:bottom', 'simple@412x915:bottom', 'advanced@768x1024:bottom',
  'game_menu@1280x800:bottom', 'computer@1920x1080:topbar',
]);

export const digest = bytes => createHash('sha256').update(bytes).digest('hex');

export function verifyRuntimeRevisions({ read, trustedRef, candidateRef }) {
  const gate = 'scripts/policy/runtime-gate.mjs';
  const bootstrap = !read(trustedRef, gate);
  const protectedFiles = [gate, POLICY, 'scripts/ci/runtime-evidence.mjs', 'scripts/interaction-audit.mjs',
    'scripts/lib/workflowProbe.mjs', 'scripts/lib/alarmExpiryProbe.mjs', ...SUITES];
  const problems = [];
  for (const file of protectedFiles) {
    const next = read(candidateRef, file);
    if (!next || (!bootstrap && !next.equals(read(trustedRef, file) ?? Buffer.alloc(0)))) problems.push(`Required runtime protection is missing or changed: ${file}`);
  }
  const job = ref => read(ref, '.github/workflows/build-apps.yml')?.toString('utf8')
    .match(/\n  runtime-reliability:\n((?:    [^\n]*\n|\n)*)/)?.[1].trimEnd();
  const nextJob = job(candidateRef);
  if (!nextJob?.includes('node scripts/ci/runtime-evidence.mjs') || !nextJob.includes(`name: ${ARTIFACT}`) ||
      (!bootstrap && nextJob !== job(trustedRef))) problems.push('The required runtime job is missing or changed.');
  const checks = read(candidateRef, 'release/policy/required-checks.json');
  if (!checks || !JSON.parse(checks.toString('utf8')).workflows?.some(workflow =>
    workflow.path === '.github/workflows/build-apps.yml' && workflow.jobs?.includes(JOB))) problems.push('Runtime verification is missing from the required native jobs.');
  return problems;
}

export function verifyRuntimeReport(result, context) {
  if (result?.format !== 1 || result.candidate !== context.candidate || result.runId !== context.runId ||
      result.runAttempt !== context.runAttempt || result.budgetStamp !== digest(context.budget)) return ['Runtime evidence has the wrong source, run, attempt or budget.'];
  const limits = JSON.parse(context.budget.toString('utf8')).maximum;
  const problems = [];
  for (const [key, maximum] of Object.entries(limits)) {
    const value = result.bundle?.[key];
    if (!Number.isSafeInteger(value) || value <= 0 || value > maximum) problems.push(`Runtime bundle ${key} exceeds its limit or is absent.`);
  }
  for (const path of SUITES) {
    const suite = result.suites?.[path];
    const required = REQUIRED_CASES[path];
    if (suite?.sha256 !== context.testHashes[path] || !Array.isArray(suite?.passed) || suite.passed.length < required.minimum ||
        new Set(suite.passed).size !== suite.passed.length || suite.passed.some(name => typeof name !== 'string' || !name.trim()) ||
        required.names.some(requiredName => !suite.passed.some(name => name.includes(requiredName)))) {
      problems.push(`Runtime evidence for ${path} is missing, duplicated or does not bind the exact source.`);
    }
  }
  return problems;
}

export function verifyRingingReports(reports, context) {
  const problems = [];
  const coverage = new Set();
  if (reports.length !== 3) problems.push('The three exact interaction shards are required.');
  for (const report of reports) {
    if (report?.candidate !== context.candidate || report.runId !== context.runId || report.runAttempt !== context.runAttempt ||
        report.totals?.findings !== 0 || !Array.isArray(report?.configs)) {
      problems.push('Ringing reports are missing or from a different source, run or attempt.');
      continue;
    }
    for (const config of report.configs.filter(item => RINGING_CONFIGURATIONS.includes(item.label))) {
      const rows = Array.isArray(config.results) ? config.results.filter(item => item?.view === '@alarm-ring') : [];
      const row = rows[0];
      const ring = row?.ring;
      const expiry = ring?.expiry;
      const missed = Array.isArray(expiry?.missed) ? expiry.missed : [];
      if (coverage.has(config.label) || rows.length !== 1 || row?.findings?.length !== 0 || ring?.seen?.rang !== true ||
          ring?.back?.stillRinging !== true || ring?.dismiss?.clicked !== true || ring?.dismiss?.stillOpen !== false ||
          expiry?.open !== false || expiry.retainedSeries !== true || missed.length !== 1 || missed[0]?.reason !== 'duration_expired' ||
          !Number.isSafeInteger(missed[0]?.atMs) || !Number.isFinite(expiry.elapsedMs) || expiry.elapsedMs < 55_000 || expiry.elapsedMs > 67_000) {
        problems.push(`${config.label} lacks the exact deliberate ringing, Back, Dismiss and expiry outcomes.`);
      }
      coverage.add(config.label);
    }
  }
  for (const label of RINGING_CONFIGURATIONS) if (!coverage.has(label)) problems.push(`${label} is missing its deliberate ringing check.`);
  return problems;
}
