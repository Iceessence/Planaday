import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findBrowser, launch, serve } from '../lib/auditHarness.mjs';
import { makeDesignFixture, openPage, parseDesignConfig } from '../design-audit.mjs';
import { verifyQualityReport } from '../policy/quality-gate.mjs';
import { journeys } from './journeys.mjs';
import { navigate, requireOutcome, WorkflowFailure } from './browser.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const digest = data => createHash('sha256').update(data).digest('hex');
const read = file => readFile(path.join(root, file), 'utf8').then(JSON.parse);

async function builtBundle(dist, candidate) {
  const files = (await readdir(dist, { recursive: true, withFileTypes: true })).filter(entry => entry.isFile());
  const input = await Promise.all(files.map(async entry => {
    const file = path.join(entry.parentPath, entry.name);
    const bytes = await readFile(file);
    return { hash: `${path.relative(dist, file).replaceAll('\\', '/')}\0${digest(bytes)}`,
      hasRevision: entry.name.endsWith('.js') && bytes.includes(candidate) };
  }));
  if (!input.some(file => file.hash.startsWith('index.html\0'))) throw Error('Build the application before running the workflow audit.');
  const revision = input.some(file => file.hasRevision) ? candidate : null;
  if (process.env.CI === 'true' && !revision) throw Error('The production bundle lacks the exact candidate revision.');
  return { kind: 'built-web', sha256: digest(input.map(file => file.hash).sort().join('\n')), revision };
}

const args = process.argv.slice(2);
const option = name => args[args.indexOf(name) + 1];
const dist = path.resolve(root, 'dist');
const output = path.resolve(args.includes('--out') ? option('--out') : 'quality-report.json');
const selectedConfigs = args.includes('--config') ? [option('--config')] : null;
const selectedWorkflows = args.includes('--workflow') ? [option('--workflow')] : null;
const diagnostics = Boolean(selectedConfigs || selectedWorkflows);
if (diagnostics && process.env.CI === 'true') throw Error('CI requires all quality workflows and fault controls.');

// The pinned CI container sees the mounted checkout owned by the host runner.
const candidate = execFileSync('git', ['-c', `safe.directory=${root}`, 'rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
if (process.env.GITHUB_SHA && process.env.GITHUB_SHA !== candidate) throw Error('The candidate source differs from the CI commit.');
const [policy, spec, artifact, pinned] = await Promise.all([
  read('release/visual/policy.json'), read('release/quality/workflows.json'), builtBundle(dist, candidate), read('release/visual/references/index.json'),
]);
const clockOffsetMs = Date.parse(`${policy.clock.instant}Z`) - Date.now();
const fixture = await makeDesignFixture(policy.clock, clockOffsetMs);
const seedChore = fixture.records.find(record => record.type === 'chore');
if (!seedChore) throw Error('The populated quality fixture requires chores.');
const secondChore = fixture.records.find(record => record.type === 'chore' && record.id !== seedChore.id);
fixture.records = fixture.records.filter(record => record.type !== 'chore' || record.id === seedChore.id || record.id === secondChore?.id);
seedChore.title = spec.fixtures.choreTitle;
Object.assign(seedChore.payload, { nextDueDate: spec.fixtures.choreDate, snoozedUntil: null, snoozeMode: 'custom', snoozeValue: spec.fixtures.snoozeDays, snoozeUnit: 'days', paused: false });
const fixtureSha = digest(JSON.stringify({ inputs: spec.fixtures, recordIds: fixture.records.map(record => record.id) }));
const report = { format: 1, candidate, runId: process.env.GITHUB_RUN_ID ?? null, runAttempt: process.env.GITHUB_RUN_ATTEMPT ?? null, artifact, fixtureSha, environment: null, diagnostic: diagnostics, rows: [], controls: [] };
const browser = await launch(await findBrowser());
const server = await serve(dist);
const appOrigin = `http://127.0.0.1:${server.address().port}`;
report.environment = { platform: process.platform, renderer: browser.product, clock: policy.clock };

async function run(workflow, label, fault = null) {
  const config = parseDesignConfig(label);
  const page = await openPage({ browser, appOrigin, fixture, config, policy, clockOffsetMs });
  const started = performance.now();
  const result = { workflow: workflow.id, feature: workflow.feature, configuration: label, presentation: null, viewport: null, identities: {}, observations: {}, failure: null };
  try {
    requireOutcome(/^[a-z][a-z0-9.-]+$/.test(workflow.id), 'coverage', 'invalid case module name');
    const journey = journeys[workflow.id] ?? (await import(`./cases/${workflow.id}.mjs`)).default;
    const presentation = await navigate(page.cdp, workflow.view);
    result.viewport = presentation.viewport;
    result.presentation = { view: presentation.view, shell: presentation.shell, module: presentation.module };
    requireOutcome(presentation.shell === config.mode && presentation.module === config.mode
      && presentation.viewport[0] === config.width && presentation.viewport[1] === config.height, 'presentation', 'the rendered presentation differs from the required configuration');
    const observe = (id, actual) => {
      const expected = workflow.outcomes[id];
      if (!expected || result.observations[id]) throw Error(`Unknown or repeated outcome ${id}`);
      result.observations[id] = { expected, actual };
    };
    observe.identity = (phase, id) => {
      if (!id || Object.hasOwn(result.identities, phase)) throw Error(`Missing or repeated identity from ${phase}`);
      result.identities[phase] = id;
    };
    observe.isolation = (original, remaining) => {
      result.isolation = { count: original.length, before: digest(JSON.stringify(original)), after: digest(JSON.stringify(remaining)) };
      requireOutcome(result.isolation.before === result.isolation.after, 'isolation', 'a different record was changed or added');
    };
    await journey(page.cdp, spec.fixtures, observe, fault?.id, presentation.module);
    const errors = page.errors.take().exceptions;
    if (errors.length) throw new WorkflowFailure('runtime', errors.join(', '));
    const missing = Object.keys(workflow.outcomes).filter(key => !result.observations[key]);
    if (missing.length) throw new WorkflowFailure('coverage', `No observation for ${missing.join(', ')}`);
  } catch (error) {
    result.failure = { outcome: error.outcome ?? 'harness', detail: error.message };
    if (diagnostics) result.failure.visibleFixtureControls = await page.cdp.eval(`JSON.stringify([...document.querySelectorAll('input,button')].filter(node=>node.getClientRects().length).map(node=>node.getAttribute('aria-label')||node.getAttribute('placeholder')||node.textContent.trim()).filter(label=>/Quality audit|Undo|Search|Chores|Rename/i.test(label)).slice(0,30))`).catch(() => null);
  } finally {
    result.durationMs = Math.round(performance.now() - started);
    await page.close();
  }
  console.log(`${workflow.id} ${label}${fault ? ` ${fault.id}` : ''}: ${result.failure?.detail ?? 'passed'}`);
  return result;
}

try {
  const workflows = spec.workflows.filter(workflow => !selectedWorkflows || selectedWorkflows.includes(workflow.id));
  for (const workflow of workflows) {
    const configs = workflow.configurations === 'all' ? spec.configurations : workflow.configurations;
    for (const label of configs.filter(label => !selectedConfigs || selectedConfigs.includes(label))) report.rows.push(await run(workflow, label));
  }
  if (!diagnostics) {
    for (const fault of spec.negativeControls) {
      const workflow = workflows.find(workflow => workflow.id === fault.scenario);
      const configs = workflow.configurations === 'all' ? spec.configurations : workflow.configurations;
      const result = await run(workflow, fault.configuration ?? configs.at(-1), fault);
      report.controls.push({ id: fault.id, expected: fault.failure, actual: result.failure, detected: result.failure?.outcome === fault.failure });
    }
  }
} finally {
  server.close();
  browser.proc.kill();
  await rm(browser.profile, { recursive: true, force: true }).catch(() => undefined);
  await writeFile(output, `${JSON.stringify(report, null, 2)}\n`);
}
const findings = process.env.CI === 'true' ? verifyQualityReport(report, spec, {
  candidate, runId: process.env.GITHUB_RUN_ID, runAttempt: process.env.GITHUB_RUN_ATTEMPT,
  environment: { platform: pinned.environment.platform, renderer: pinned.environment.browser, clock: policy.clock },
}) : [];
for (const finding of findings) console.error(finding);
if (findings.length || !report.rows.length || report.rows.some(row => row.failure) || report.controls.some(control => !control.detected)) process.exitCode = 1;
