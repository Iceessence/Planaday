import fs from 'node:fs';
import path from 'node:path';
import { digest, POLICY, SUITES, verifyRuntimeReport } from '../policy/runtime-gate.mjs';

const directory = process.argv[2];
if (directory === 'files') {
  console.log(SUITES.join(' '));
  process.exit(0);
}
if (!directory) throw new Error('Supply the runtime evidence directory.');

const candidate = process.env.GITHUB_SHA;
const runId = Number(process.env.GITHUB_RUN_ID);
const runAttempt = Number(process.env.GITHUB_RUN_ATTEMPT);
if (!/^[a-f0-9]{40}$/.test(candidate ?? '') || !Number.isSafeInteger(runId) || runId < 1 ||
    !Number.isSafeInteger(runAttempt) || runAttempt < 1) throw new Error('Exact runtime source and run metadata are required.');

const budget = fs.readFileSync(POLICY);
const executed = JSON.parse(fs.readFileSync(path.join(directory, 'test-results.json'), 'utf8'));
if (!executed.success) throw new Error('Runtime cases did not pass.');
const context = { candidate, runId, runAttempt, budget, testHashes: {} };
const suites = {};
for (const file of SUITES) {
  const result = executed.testResults.find(item => path.relative(process.cwd(), item.name).split(path.sep).join('/') === file);
  if (result?.status !== 'passed' || !result.assertionResults.length || result.assertionResults.some(test => test.status !== 'passed')) {
    throw new Error(`Runtime suite ${file} has missing, skipped or failing cases.`);
  }
  const sha256 = digest(fs.readFileSync(file));
  context.testHashes[file] = sha256;
  suites[file] = { sha256, passed: result.assertionResults.map(test => test.fullName) };
}

const dist = path.resolve(process.argv[3] ?? 'dist');
const html = fs.readFileSync(path.join(dist, 'index.html'), 'utf8');
const assets = fs.readdirSync(path.join(dist, 'assets'));
const count = names => names.reduce((size, name) => size + fs.statSync(path.join(dist, 'assets', name)).size, 0);
const javascript = assets.filter(name => name.endsWith('.js'));
const css = assets.filter(name => name.endsWith('.css'));
const eager = [...new Set([...html.matchAll(/(?:src|href)="(?:\.\/|\/)?assets\/([^" ]+\.(?:js|css))"/g)].map(match => match[1]))];
const report = { format: 1, candidate, runId, runAttempt, budgetStamp: digest(budget), suites,
  bundle: { javascriptBytes: count(javascript), cssBytes: count(css), eagerBytes: count(eager) } };
const failures = verifyRuntimeReport(report, context);
if (failures.length) throw new Error(failures.join('\n'));
fs.writeFileSync(path.join(directory, 'runtime-report.json'), `${JSON.stringify(report, null, 2)}\n`);
console.log(`Runtime verification passed in ${Object.keys(suites).length} suites. Bundle sizes ${JSON.stringify(report.bundle)}.`);
