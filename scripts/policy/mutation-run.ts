// Prompt 2.4.1A3 (Checkpoint K, expanded safeguards): controlled negative mutations.
//
//   npm run features -- mutate [--contract <id>] [--mutant <id>] [--jobs <n>] [--json <file>]
//
// For every mutant of every behavioral contract (src/core/registry/behaviorContracts.ts) this runs the contract's test
// files with the mutant applied in memory (vite.config.ts, planadayMutantPlugin) and requires that at least one test
// carrying the contract's tag fails. It first runs the same files without any mutant and requires every tagged test to
// pass, so a mutant is only "killed" against a clean baseline. A mutant whose replaced text no longer occurs exactly
// once, whose transform never ran, or whose test files did not load (a syntax error is not a detection) is reported as
// not applied, which fails the run like a surviving mutant. Nothing is written to the source tree.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BEHAVIOR_CONTRACTS, type BehaviorContract, type ContractMutant } from '../../src/core/registry/behaviorContracts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const CACHE = path.join(ROOT, 'node_modules', '.cache', 'planaday-mutants');

interface VitestJson {
  numFailedTestSuites?: number;
  testResults: { name: string; status: string; message?: string; assertionResults: { ancestorTitles: string[]; title: string; status: string; failureMessages?: string[] }[] }[];
}

export interface MutantResult {
  contract: string;
  mutant: string;
  kind: string;
  outcome: 'killed' | 'survived' | 'not-applied';
  detail: string;
  killedBy?: string[];
  seconds: number;
}

const tagged = (contract: string, r: { ancestorTitles: string[]; title: string }) => [...r.ancestorTitles, r.title].join(' › ').includes(`[contract:${contract}`);

function runVitest(files: readonly string[], label: string, env: Record<string, string>): Promise<{ report: VitestJson | null; output: string; seconds: number }> {
  const out = path.join(CACHE, `${label}.report.json`);
  fs.rmSync(out, { force: true });
  const started = Date.now();
  return new Promise(resolve => {
    const child = spawn(process.execPath, [path.join(ROOT, 'node_modules', 'vitest', 'vitest.mjs'), 'run', ...files, '--reporter=json', `--outputFile=${out}`], {
      cwd: ROOT, env: { ...process.env, ...env, CI: process.env.CI ?? '' }, stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    child.stdout.on('data', chunk => { output += chunk; });
    child.stderr.on('data', chunk => { output += chunk; });
    child.on('close', () => {
      let report: VitestJson | null = null;
      try { report = JSON.parse(fs.readFileSync(out, 'utf8')) as VitestJson; } catch { report = null; }
      resolve({ report, output: output.slice(-4000), seconds: Math.round((Date.now() - started) / 100) / 10 });
    });
  });
}

async function runMutant(contract: BehaviorContract, mutant: ContractMutant): Promise<MutantResult> {
  const spec = path.join(CACHE, `${mutant.id}.json`);
  const marker = path.join(CACHE, `${mutant.id}.applied`);
  fs.rmSync(marker, { force: true });
  const source = fs.readFileSync(path.join(ROOT, mutant.file), 'utf8').replace(/\r\n/g, '\n');
  const base = { contract: contract.id, mutant: mutant.id, kind: mutant.kind, seconds: 0 };
  for (const edit of mutant.edits) {
    const count = source.split(edit.find).length - 1;
    if (count !== 1) return { ...base, outcome: 'not-applied', detail: `the replaced text occurs ${count} times in ${mutant.file}` };
  }
  fs.writeFileSync(spec, JSON.stringify({ id: mutant.id, file: mutant.file, edits: mutant.edits, marker }));
  const { report, output, seconds } = await runVitest(contract.tests, mutant.id, { PLANADAY_MUTANT: spec });
  if (!fs.existsSync(marker)) return { ...base, seconds, outcome: 'not-applied', detail: `the transform never ran on ${mutant.file} (is it imported by the tests?) ${output.slice(-400)}` };
  if (!report) return { ...base, seconds, outcome: 'not-applied', detail: `Vitest produced no report: ${output.slice(-600)}` };
  const results = report.testResults.flatMap(file => file.assertionResults);
  const unloaded = report.testResults.filter(file => !file.assertionResults.length && file.status === 'failed');
  if (unloaded.length) return { ...base, seconds, outcome: 'not-applied', detail: `test files did not load with the mutant (not a detection): ${unloaded.map(f => `${path.relative(ROOT, f.name)} ${f.message?.slice(0, 200) ?? ''}`).join('; ')}` };
  const killers = results.filter(r => tagged(contract.id, r) && r.status === 'failed');
  if (killers.length) return { ...base, seconds, outcome: 'killed', detail: `${killers.length} tagged test(s) failed`, killedBy: killers.map(r => [...r.ancestorTitles, r.title].join(' › ')) };
  return { ...base, seconds, outcome: 'survived', detail: `all ${results.filter(r => tagged(contract.id, r)).length} tagged tests passed with the mutant` };
}

async function pool<T, R>(items: readonly T[], jobs: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.max(1, Math.min(jobs, items.length)) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await work(items[i]);
    }
  }));
  return out;
}

export async function runMutations({ contract, mutant, jobs = Math.max(1, Math.min(4, Math.floor(os.cpus().length / 2))) }: { contract?: string; mutant?: string; jobs?: number } = {}) {
  fs.mkdirSync(CACHE, { recursive: true });
  const contracts = BEHAVIOR_CONTRACTS.filter(c => !contract || c.id === contract);
  if (!contracts.length) throw new Error(`No contract ${contract}.`);
  const work = contracts.flatMap(c => c.mutants.filter(m => !mutant || m.id === mutant).map(m => ({ c, m })));
  if (!work.length) throw new Error(`No mutant ${mutant}.`);

  // The clean baseline: every tagged test of every selected contract passes without a mutant.
  const files = [...new Set(contracts.flatMap(c => c.tests))].sort();
  const clean = await runVitest(files, 'clean-baseline', {});
  const cleanProblems: string[] = [];
  if (!clean.report) cleanProblems.push(`the clean run produced no report: ${clean.output.slice(-600)}`);
  else {
    const results = clean.report.testResults.flatMap(file => file.assertionResults);
    for (const c of contracts) {
      const own = results.filter(r => tagged(c.id, r));
      if (!own.length) cleanProblems.push(`${c.id}: no tagged test ran in the clean run`);
      for (const r of own) if (r.status !== 'passed') cleanProblems.push(`${c.id}: ${[...r.ancestorTitles, r.title].join(' › ')} is ${r.status} without any mutant`);
    }
  }
  const results = cleanProblems.length ? [] : await pool(work, jobs, ({ c, m }) => runMutant(c, m));
  return { clean: { seconds: clean.seconds, problems: cleanProblems }, results };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const opt = (name: string) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined; };
  const { clean, results } = await runMutations({ contract: opt('contract'), mutant: opt('mutant'), jobs: opt('jobs') ? Number(opt('jobs')) : undefined });
  console.log(`Clean baseline: ${clean.problems.length ? 'FAILED' : 'every tagged test passes'} (${clean.seconds} s)`);
  for (const p of clean.problems) console.log(`FAIL ${p}`);
  for (const r of results) console.log(`${r.outcome === 'killed' ? 'killed     ' : r.outcome === 'survived' ? 'SURVIVED   ' : 'NOT APPLIED'} ${r.contract} ${r.mutant} (${r.kind}, ${r.seconds} s): ${r.detail}`);
  const json = opt('json');
  if (json) fs.writeFileSync(json, `${JSON.stringify({ clean, results }, null, 1)}\n`);
  const bad = clean.problems.length + results.filter(r => r.outcome !== 'killed').length;
  console.log(`${results.filter(r => r.outcome === 'killed').length} of ${results.length} mutants killed; ${bad} problem(s).`);
  process.exit(bad ? 1 : 0);
}
