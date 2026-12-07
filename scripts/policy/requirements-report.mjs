#!/usr/bin/env node
// Prompt 2.4.1A1 (safeguard 2): renders release/policy/requirements.json as docs/development-program/REQUIREMENTS_MATRIX.md.
//
//   node scripts/policy/requirements-report.mjs           write the Markdown record
//   node scripts/policy/requirements-report.mjs --check   exit 1 when the record is out of date or evidence is missing
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const source = path.join(root, 'release/policy/requirements.json');
const target = path.join(root, 'docs/development-program/REQUIREMENTS_MATRIX.md');

/** Problems with the matrix itself: vocabulary, duplicate IDs, evidence that does not exist. */
export function matrixProblems(matrix, exists = file => fs.existsSync(path.join(root, file))) {
  const problems = [];
  const seen = new Set();
  for (const r of matrix.requirements) {
    if (seen.has(r.id)) problems.push(`${r.id} is listed twice`);
    seen.add(r.id);
    if (!matrix.statuses.includes(r.status)) problems.push(`${r.id} has the unknown status ${r.status}`);
    if (['implemented', 'verified', 'owner-accepted'].includes(r.status) && !r.evidence.length) problems.push(`${r.id} is ${r.status} without evidence`);
    for (const file of r.evidence) if (!exists(file)) problems.push(`${r.id} names missing evidence ${file}`);
    if (r.status === 'owner-accepted' && !r.approval) problems.push(`${r.id} is owner-accepted without a recorded approval`);
  }
  return problems;
}

export function render(matrix) {
  const count = status => matrix.requirements.filter(r => r.status === status).length;
  const cell = text => String(text ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');
  const lines = [
    '# Requirements matrix',
    '',
    '<!-- Generated from release/policy/requirements.json by scripts/policy/requirements-report.mjs. Edit the JSON, then run the script. -->',
    '',
    'Prompt 2.4.1A1 (safeguard 2). Every requirement of the expanded Prompt 2.4.1A program, with an immutable ID, its source, the stage that owns it, its acceptance, the evidence in this repository and its disposition. A developer claim is never evidence: each evidence entry is a file (test, tool or record) that exists, and `tests/requirementsMatrix241A1.test.ts` fails when one is missing. Titles are neutral; the private assignments hold the full text.',
    '',
    'Statuses: **requested** (not yet done), **implemented** (in the source, not yet fully verified), **verified** (verified by the named tests and records), **owner-accepted** (the owner approved it; needs a recorded approval), **deferred-to-authorized-stage** (owned by a later, separately authorized stage) and **blocked** (needs an owner action, named in the notes).',
    '',
    '| Status | Requirements |',
    '| --- | --- |',
    ...matrix.statuses.map(status => `| ${status} | ${count(status)} |`),
    `| Total | ${matrix.requirements.length} |`,
    '',
    '| ID | Requirement | Stage | Status | Evidence | Notes |',
    '| --- | --- | --- | --- | --- | --- |',
    ...matrix.requirements.map(r => `| ${r.id} | ${cell(r.title)} | ${cell(r.stage)} | ${r.status} | ${r.evidence.map(e => `\`${e}\``).join('<br>') || '—'} | ${cell(r.notes) || '—'} |`),
    '',
  ];
  return lines.join('\n');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const matrix = JSON.parse(fs.readFileSync(source, 'utf8'));
  const problems = matrixProblems(matrix);
  const text = render(matrix);
  if (process.argv.includes('--check')) {
    const current = fs.existsSync(target) ? fs.readFileSync(target, 'utf8').replace(/\r\n/g, '\n') : '';
    if (current !== text) problems.push('REQUIREMENTS_MATRIX.md is out of date: run node scripts/policy/requirements-report.mjs');
    if (problems.length) { for (const p of problems) console.error(p); process.exit(1); }
    console.log('Requirements matrix is current and every evidence file exists.');
  } else {
    fs.writeFileSync(target, text);
    console.log(`Wrote ${path.relative(root, target)}${problems.length ? ` (${problems.length} problem(s): ${problems.join('; ')})` : ''}`);
  }
}
