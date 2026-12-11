import fs from 'node:fs';
import path from 'node:path';
import { digest, LOCKS, SUITES, verifyIntegrityReport } from '../policy/integrity-gate.mjs';

const target = process.argv[2];
if (target === 'files') {
  console.log(Object.keys(SUITES).join(' '));
  process.exit(0);
}
if (!target) throw new Error('Supply the directory holding the integrity test results, audits and SBOMs.');

const read = file => JSON.parse(fs.readFileSync(path.join(target, file), 'utf8').replace(/^\uFEFF/, ''));
const tests = read('test-results.json');
if (!tests.success) throw new Error('Integrity tests did not pass.');
const candidate = process.env.GITHUB_SHA;
const runId = Number(process.env.GITHUB_RUN_ID);
const runAttempt = Number(process.env.GITHUB_RUN_ATTEMPT);
if (!/^[a-f0-9]{40}$/.test(candidate ?? '') || !Number.isSafeInteger(runId) || runId < 1 ||
    !Number.isSafeInteger(runAttempt) || runAttempt < 1) throw new Error('GitHub source, run and attempt are required.');

const context = { candidate, runId, runAttempt, testHashes: {}, locks: {}, sboms: {} };
const report = { format: 1, candidate, runId, runAttempt, suites: {}, dependencies: {} };
for (const file of Object.keys(SUITES)) {
  const results = tests.testResults.find(result => path.relative(process.cwd(), result.name).split(path.sep).join('/') === file);
  if (results?.status !== 'passed' || results.assertionResults.some(assertion => assertion.status !== 'passed')) {
    throw new Error(`${file} has missing, skipped or failing integrity cases.`);
  }
  context.testHashes[file] = digest(fs.readFileSync(file));
  report.suites[file] = { sha256: context.testHashes[file], passed: results.assertionResults.map(assertion => assertion.fullName) };
}

for (const file of LOCKS) {
  const prefix = file === 'package-lock.json' ? 'root' : 'desktop';
  context.locks[file] = fs.readFileSync(file);
  context.sboms[file] = read(`${prefix}-sbom.json`);
  const audit = read(`${prefix}-audit.json`);
  if (audit.auditReportVersion !== 2 || audit.error) throw new Error(`${file} did not produce a valid audit.`);
  report.dependencies[file] = { sha256: digest(context.locks[file]), audit: audit.metadata?.vulnerabilities };
}

const problems = verifyIntegrityReport(report, context);
if (problems.length) throw new Error(problems.join('\n'));
fs.writeFileSync(path.join(target, 'integrity-report.json'), `${JSON.stringify(report, null, 2)}\n`);
console.log(`Verified ${Object.values(report.suites).reduce((count, suite) => count + suite.passed.length, 0)} integrity cases and both dependency inventories.`);
