// Prompt 2.4.1A1 (safeguard 2): the requirements-to-evidence matrix stays complete, uses the defined statuses, names
// evidence that exists, and its Markdown record matches the JSON.
import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain ESM module without types
import { matrixProblems, render } from '../scripts/policy/requirements-report.mjs';

const matrix = JSON.parse(fs.readFileSync('release/policy/requirements.json', 'utf8'));
const ids = new Set(matrix.requirements.map((r: { id: string }) => r.id));

describe('requirements matrix', () => {
  it('covers every original checkpoint A–AL, the added AM–AR, the common sections, the safeguards and the owner fixes', () => {
    const letters = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].concat(['AA', 'AB', 'AC', 'AD', 'AE', 'AF', 'AG', 'AH', 'AI', 'AJ', 'AK', 'AL', 'AM', 'AN', 'AO', 'AP', 'AQ', 'AR']);
    for (const letter of letters) expect(ids.has(`CP-${letter}`), letter).toBe(true);
    for (const n of ['01', '02', ...Array.from({ length: 15 }, (_, i) => String(42 + i))]) expect(ids.has(`COMMON-${n}`), n).toBe(true);
    for (let s = 1; s <= 8; s += 1) expect(ids.has(`A1-S${s}`)).toBe(true);
    for (let f = 1; f <= 11; f += 1) expect(ids.has(`OWNER-FIX-${String(f).padStart(2, '0')}`)).toBe(true);
    expect(ids.has('LEGACY-310')).toBe(true);
  });

  it('has valid statuses and existing evidence, and claims nothing without evidence', () => {
    expect(matrixProblems(matrix)).toEqual([]);
    expect(matrixProblems({ ...matrix, requirements: [{ id: 'X', status: 'verified', evidence: [] }] })).toEqual(['X is verified without evidence']);
    expect(matrixProblems({ ...matrix, requirements: [{ id: 'X', status: 'owner-accepted', evidence: ['AGENTS.md'] }] })).toEqual(['X is owner-accepted without a recorded approval']);
    expect(matrixProblems({ ...matrix, requirements: [{ id: 'X', status: 'done', evidence: [] }] })).toEqual(['X has the unknown status done']);
  });

  it('assigns later checkpoints to their own stages instead of claiming them here', () => {
    const own = matrix.requirements.filter((r: { id: string; stage: string }) => r.id.startsWith('CP-') && r.stage === '2.4.1A1').map((r: { id: string }) => r.id);
    expect(own.sort()).toEqual(['CP-A', 'CP-G']);
    // Prompt 2.4.1A2 completed its own checkpoints; every checkpoint of a later stage stays deferred.
    // Prompt 2.4.1A3 completed Checkpoints H to K; Prompt 2.4.1A4 completed N, O, P and AJ.
    const completedStages = ['2.4.1A1', '2.4.1A2', '2.4.1A3', '2.4.1A4'];
    const a2 = matrix.requirements.filter((r: { id: string; stage: string }) => r.id.startsWith('CP-') && r.stage === '2.4.1A2');
    expect(a2.map((r: { id: string }) => r.id).sort()).toEqual(['CP-B', 'CP-C', 'CP-D', 'CP-E', 'CP-F', 'CP-M']);
    for (const r of a2) expect(r.status).toBe('verified');
    const a3 = matrix.requirements.filter((r: { id: string; stage: string }) => r.id.startsWith('CP-') && r.stage === '2.4.1A3');
    expect(a3.map((r: { id: string }) => r.id).sort()).toEqual(['CP-H', 'CP-I', 'CP-J', 'CP-K']);
    for (const r of a3) expect(r.status).toBe('verified');
    const a4 = matrix.requirements.filter((r: { id: string; stage: string }) => r.id.startsWith('CP-') && r.stage === '2.4.1A4');
    expect(a4.map((r: { id: string }) => r.id).sort()).toEqual(['CP-AJ', 'CP-N', 'CP-O', 'CP-P']);
    for (const r of a4) expect(r.status).toBe('verified');
    const later = matrix.requirements.filter((x: { id: string; stage: string }) => x.id.startsWith('CP-') && !completedStages.includes(x.stage));
    expect(later.length).toBeGreaterThan(0);
    for (const r of later) expect(r.status).toBe('deferred-to-authorized-stage');
  });

  it('keeps the Markdown record current', () => {
    expect(fs.readFileSync('docs/development-program/REQUIREMENTS_MATRIX.md', 'utf8').replace(/\r\n/g, '\n')).toBe(render(matrix));
  });
});
