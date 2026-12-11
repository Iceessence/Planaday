import { createHash } from 'node:crypto';

export const REPORT_ARTIFACT = 'Planaday-Integrity';
export const JOB = 'integrity';
export const SUITES = Object.freeze({
  'tests/databaseMigration241A7.test.ts': 7,
  'tests/serverDisasterRecovery112.test.ts': 13,
  'tests/sqliteBackup.test.ts': 1,
  'tests/syncBatchIsolation20.test.ts': 8,
  'tests/serverDataIntegrityAndAccess.test.ts': 12,
  'tests/familySharingSecurity.test.ts': 4,
  'tests/integrityGate241A7.test.ts': 3,
  'tests/malformedRecords20.test.tsx': 13,
  'tests/moduleErrorIsolation20.test.tsx': 1,
  'tests/desktopSecureVault.test.ts': 3,
  'tests/updateSecurity110c.test.ts': 9,
});
export const LOCKS = ['package-lock.json', 'desktop/package-lock.json'];
const GATE = 'scripts/policy/integrity-gate.mjs';
export const digest = bytes => createHash('sha256').update(bytes).digest('hex');

export function verifyIntegrityRevisions({ read, trustedRef, candidateRef }) {
  const problems = [];
  const bootstrap = !read(trustedRef, GATE);
  const authority = [GATE, 'scripts/ci/integrity-evidence.mjs', ...Object.keys(SUITES)];
  for (const file of authority) {
    const current = read(candidateRef, file);
    const previous = read(trustedRef, file);
    if (!current || (!bootstrap && (!previous || !current.equals(previous)))) problems.push(`Protected integrity evidence changed or is absent: ${file}`);
  }
  const job = ref => read(ref, '.github/workflows/build-apps.yml')?.toString('utf8')
    .match(/\n  integrity:\n((?:    [^\n]*\n|\n)*)/)?.[1].trimEnd();
  const currentJob = job(candidateRef);
  if (!currentJob?.includes('node scripts/ci/integrity-evidence.mjs') || !currentJob.includes(`name: ${REPORT_ARTIFACT}`) ||
      (!bootstrap && currentJob !== job(trustedRef))) problems.push('The required integrity job was removed or changed.');
  const checks = read(candidateRef, 'release/policy/required-checks.json');
  if (!checks || !JSON.parse(checks.toString('utf8')).workflows?.some(workflow =>
    workflow.path === '.github/workflows/build-apps.yml' && workflow.jobs?.includes(JOB))) problems.push('Integrity is missing from the required native jobs.');
  return problems;
}

export function verifyDependencyInventory(lock, sbom, audit) {
  const problems = [];
  const { packages } = lock;
  const inventory = Object.entries(packages).filter(([location]) => location.length > 0);
  const expected = new Set();
  for (const [location, item] of inventory) {
    const name = item.name ?? location.split('node_modules/').at(-1);
    const identity = `${name}@${item.version}`;
    expected.add(identity);
    if (!/^https:\/\/registry\.npmjs\.org\/[^?#]+$/.test(item.resolved ?? '') ||
        !/^sha512-[A-Za-z0-9+/]{86}==$/.test(item.integrity ?? '')) problems.push(`${identity} lacks a pinned registry reference and SHA-512 integrity.`);
  }
  if (sbom?.bomFormat !== 'CycloneDX' || sbom.metadata?.component?.purl !== `pkg:npm/${packages['']?.name}@${packages['']?.version}` ||
      sbom.metadata?.component?.version !== packages['']?.version || !Array.isArray(sbom.components)) {
    problems.push('The SBOM does not identify the locked application.');
  } else {
    const actual = new Set(sbom.components.map(item => `${item.name}@${item.version}`));
    if (actual.size !== expected.size || [...expected].some(identity => !actual.has(identity))) {
      problems.push('The SBOM component identities differ from the locked dependency tree.');
    }
  }
  if (!['info', 'low', 'moderate', 'high', 'critical', 'total'].every(level => Number.isSafeInteger(audit?.[level]) && audit[level] >= 0) ||
      audit.high > 0 || audit.critical > 0 ||
      audit.total !== audit.info + audit.low + audit.moderate + audit.high + audit.critical) {
    problems.push('Dependency audit is missing, inconsistent or reports a high or critical advisory.');
  }
  return problems;
}

export function verifyIntegrityReport(report, context) {
  if (!report || report.format !== 1 || report.candidate !== context.candidate ||
      report.runId !== context.runId || report.runAttempt !== context.runAttempt) return ['Missing, stale or mismatched integrity evidence.'];
  const problems = [];
  for (const [file, minimum] of Object.entries(SUITES)) {
    const suite = report.suites?.[file];
    if (suite?.sha256 !== context.testHashes[file] || !Array.isArray(suite?.passed) || suite.passed.length < minimum ||
        new Set(suite.passed).size !== suite.passed.length || suite.passed.some(name => typeof name !== 'string' || !name.trim())) {
      problems.push(`${file} lacks the required executed assertions for this source.`);
    }
  }
  for (const file of LOCKS) {
    if (report.dependencies?.[file]?.sha256 !== digest(context.locks[file])) {
      problems.push(`${file} does not match the accepted source.`);
      continue;
    }
    problems.push(...verifyDependencyInventory(JSON.parse(context.locks[file]), context.sboms[file], report.dependencies[file].audit)
      .map(problem => `${file}: ${problem}`));
  }
  return problems;
}
