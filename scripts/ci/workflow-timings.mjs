#!/usr/bin/env node
// Prompt 1.10G CI performance record. Reads real GitHub Actions timings (never estimates) and prints, per run: wall
// time, queue time, the longest job chain, runner minutes and the slowest steps; then medians per workflow and event.
//   npm run ci:timings -- [--workflow docker-publish.yml] [--runs 15] [--run <id>] [--json <file>]
// Wall time and runner minutes are reported separately: parallel jobs shorten the first and lengthen the second.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

const args = process.argv.slice(2);
const opt = (name, fallback) => { const i = args.indexOf(`--${name}`); return i === -1 ? fallback : args[i + 1]; };
const repo = opt('repo', 'Iceessence/Planaday');
const gh = path => JSON.parse(execFileSync('gh', ['api', path], { encoding: 'utf8', maxBuffer: 64 << 20 }));
const t = s => new Date(s).getTime();
const median = xs => { const s = xs.filter(Number.isFinite).sort((a, b) => a - b); return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : null; };

function describeRun(run) {
  const jobs = gh(`repos/${repo}/actions/runs/${run.id}/attempts/${run.run_attempt}/jobs?per_page=100`).jobs
    .filter(j => j.started_at && j.completed_at && j.conclusion !== 'skipped');
  const start = t(run.run_started_at);
  const end = Math.max(...jobs.map(j => t(j.completed_at)), t(run.updated_at) - 1);
  const job = j => ({
    name: j.name, conclusion: j.conclusion, runner: (j.labels ?? []).join(','),
    queueSeconds: (t(j.started_at) - t(j.created_at)) / 1000, seconds: (t(j.completed_at) - t(j.started_at)) / 1000,
    startOffset: (t(j.started_at) - start) / 1000, endOffset: (t(j.completed_at) - start) / 1000,
    steps: (j.steps ?? []).filter(s => s.started_at && s.completed_at).map(s => ({ name: s.name, seconds: (t(s.completed_at) - t(s.started_at)) / 1000 })),
  });
  const list = jobs.map(job);
  const last = list.reduce((a, b) => (b.endOffset > (a?.endOffset ?? -1) ? b : a), null);
  return {
    id: run.id, workflow: run.name, event: run.event, sha: run.head_sha.slice(0, 7), attempt: run.run_attempt, conclusion: run.conclusion,
    created: run.created_at, wallSeconds: (end - start) / 1000,
    runnerMinutes: Math.round(list.reduce((s, j) => s + Math.ceil(j.seconds / 60), 0)),
    jobs: list.length, maxQueueSeconds: Math.max(0, ...list.map(j => j.queueSeconds)), finishingJob: last?.name ?? null, jobsDetail: list,
  };
}

const runs = opt('run')
  ? [gh(`repos/${repo}/actions/runs/${opt('run')}`)]
  : gh(`repos/${repo}/actions/workflows/${opt('workflow', 'docker-publish.yml')}/runs?per_page=${opt('runs', '15')}&status=completed`).workflow_runs;
const described = runs.map(describeRun);
for (const r of described) {
  console.log(`${r.id} ${r.event.padEnd(17)} ${r.sha} ${String(r.conclusion).padEnd(9)} wall ${r.wallSeconds.toFixed(0).padStart(5)} s  runner ${String(r.runnerMinutes).padStart(3)} min  jobs ${r.jobs}  queue<=${r.maxQueueSeconds.toFixed(0)} s  last: ${r.finishingJob}`);
  if (opt('run') || args.includes('--steps')) {
    for (const j of r.jobsDetail) {
      console.log(`    ${j.name.padEnd(28)} +${j.startOffset.toFixed(0).padStart(4)}..${j.endOffset.toFixed(0).padStart(4)} s  ${j.conclusion}  ${j.steps.filter(s => s.seconds >= 3).map(s => `${s.name.slice(0, 40)} ${s.seconds.toFixed(0)}`).join('; ')}`);
    }
  }
}
const groups = new Map();
for (const r of described.filter(r => r.conclusion === 'success')) {
  const key = `${r.workflow} / ${r.event}`;
  groups.set(key, [...(groups.get(key) ?? []), r]);
}
for (const [key, rs] of groups) console.log(`median ${key}: wall ${median(rs.map(r => r.wallSeconds))} s, runner ${median(rs.map(r => r.runnerMinutes))} min (n=${rs.length})`);
if (opt('json')) fs.writeFileSync(opt('json'), `${JSON.stringify(described, null, 1)}\n`);
