import { createHash } from 'node:crypto';

export const JOB = 'runtime-reliability';
export const ARTIFACT = 'Planaday-Runtime-Reliability';
export const POLICY = 'release/verification/runtime-budgets.json';
export const SUITES = Object.freeze([
  'tests/alarmRuntime241A8.test.ts', 'tests/alarmRingingSettings241A8.test.tsx', 'tests/nativeAlarmLedger.test.ts', 'tests/alarmCancellationRegression.test.tsx',
  'tests/connectionManagerPrompt110.test.tsx', 'tests/musicQueue21.test.tsx', 'tests/timerRestartState241A6.test.ts',
  'tests/autoInstallLifecycle241A3.test.tsx', 'tests/moduleErrorIsolation20.test.tsx', 'tests/runtimeGate241A8.test.ts',
]);

export const digest = bytes => createHash('sha256').update(bytes).digest('hex');

export function verifyRuntimeRevisions({ read, trustedRef, candidateRef }) {
  const gate = 'scripts/policy/runtime-gate.mjs';
  const bootstrap = !read(trustedRef, gate);
  const protectedFiles = [gate, POLICY, 'scripts/ci/runtime-evidence.mjs', 'scripts/interaction-audit.mjs', 'scripts/lib/workflowProbe.mjs', ...SUITES];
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
    if (suite?.sha256 !== context.testHashes[path] || !Array.isArray(suite?.passed) || !suite.passed.length ||
        new Set(suite.passed).size !== suite.passed.length || suite.passed.some(name => typeof name !== 'string' || !name.trim())) {
      problems.push(`Runtime evidence for ${path} is missing, duplicated or does not bind the exact source.`);
    }
  }
  return problems;
}
