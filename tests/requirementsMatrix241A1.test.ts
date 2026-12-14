// Prompt 2.4.1A1 (safeguard 2): the requirements-to-evidence matrix stays complete, uses the defined statuses, names
// evidence that exists, and its Markdown record matches the JSON.
import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain ESM module without types
import { matrixProblems, render } from '../scripts/policy/requirements-report.mjs';

const matrix = JSON.parse(fs.readFileSync('release/policy/requirements.json', 'utf8'));
const ids = new Set(matrix.requirements.map((r: { id: string }) => r.id));

type Checkpoint = { id: string; stage: string; status: string };

// Review this list when an owner-authorized stage advances. It is independent of the statuses in the matrix.
const authorizedCheckpoints: Record<string, { verified: string[]; implemented?: string[] }> = {
  '2.4.1A1': { verified: ['CP-A', 'CP-G'] },
  '2.4.1A2': { verified: ['CP-B', 'CP-C', 'CP-D', 'CP-E', 'CP-F', 'CP-M'] },
  '2.4.1A3': { verified: ['CP-H', 'CP-I', 'CP-J', 'CP-K'] },
  '2.4.1A4': { verified: ['CP-AJ', 'CP-N', 'CP-O', 'CP-P'] },
  '2.4.1A5': { verified: ['CP-AD', 'CP-AE', 'CP-AF', 'CP-AH'] },
  '2.4.1A6': { verified: ['CP-AA', 'CP-AG', 'CP-AI', 'CP-AK', 'CP-AL'] },
  '2.4.1A7': { verified: ['CP-AM', 'CP-AN', 'CP-AO'] },
  '2.4.1A8': { verified: ['CP-AP', 'CP-AQ', 'CP-AR'] },
  // 2.4.1A11: L, Z and AC are implemented with recorded gaps (ENFORCEMENT_MATRIX.md); AB is verified by its matrix test.
  '2.4.1A11': { verified: ['CP-AB'], implemented: ['CP-AC', 'CP-L', 'CP-Z'] },
};

function checkpointStatus({ id, stage }: Checkpoint, evidenceMilestones = authorizedCheckpoints) {
  const authorized = evidenceMilestones[stage];
  if (authorized?.verified.includes(id)) return 'verified';
  if (authorized?.implemented?.includes(id)) return 'implemented';
  return 'deferred-to-authorized-stage';
}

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
    expect(matrixProblems({ ...matrix, requirements: [{ id: 'CP-AD', status: 'verified', evidence: ['missing-checkpoint-evidence.txt'] }] })).toEqual(['CP-AD names missing evidence missing-checkpoint-evidence.txt']);
    expect(matrixProblems({ ...matrix, requirements: [{ id: 'X', status: 'owner-accepted', evidence: ['AGENTS.md'] }] })).toEqual(['X is owner-accepted without a recorded approval']);
    expect(matrixProblems({ ...matrix, requirements: [{ id: 'X', status: 'done', evidence: [] }] })).toEqual(['X has the unknown status done']);
  });

  it('assigns later checkpoints to their own stages instead of claiming them here', () => {
    const checkpoints = (matrix.requirements as Checkpoint[]).filter(r => r.id.startsWith('CP-'));
    for (const [stage, { verified, implemented = [] }] of Object.entries(authorizedCheckpoints)) {
      expect(checkpoints.filter(r => r.stage === stage).map(r => r.id).sort(), stage).toEqual([...verified, ...implemented].sort());
    }
    const later = checkpoints.filter(r => !(r.stage in authorizedCheckpoints));
    expect(later.length).toBeGreaterThan(0);
    for (const r of checkpoints) expect(r.status, `${r.id} (${r.stage})`).toBe(checkpointStatus(r));
  });

  it('requires authorization and completion even when a checkpoint claims verification', () => {
    expect(checkpointStatus({ id: 'CP-AD', stage: '2.4.1A5', status: 'verified' })).toBe('verified');
    const beforeVisualAcceptance = { ...authorizedCheckpoints, '2.4.1A5': { verified: ['CP-AD', 'CP-AE', 'CP-AF'], implemented: ['CP-AH'] } };
    expect(checkpointStatus({ id: 'CP-AH', stage: '2.4.1A5', status: 'verified' }, beforeVisualAcceptance)).toBe('implemented');
    expect(checkpointStatus({ id: 'CP-AH', stage: '2.4.1A5', status: 'verified' })).toBe('verified');
    const beforeQualityAcceptance = { ...authorizedCheckpoints, '2.4.1A6': { verified: [], implemented: ['CP-AG'] } };
    expect(checkpointStatus({ id: 'CP-AG', stage: '2.4.1A6', status: 'verified' }, beforeQualityAcceptance)).toBe('implemented');
    expect(checkpointStatus({ id: 'CP-AG', stage: '2.4.1A6', status: 'verified' })).toBe('verified');
    const beforeIntegrityAcceptance = { ...authorizedCheckpoints, '2.4.1A7': { verified: [], implemented: ['CP-AM', 'CP-AN', 'CP-AO'] } };
    expect(checkpointStatus({ id: 'CP-AM', stage: '2.4.1A7', status: 'verified' }, beforeIntegrityAcceptance)).toBe('implemented');
    const beforeRuntimeAcceptance = { ...authorizedCheckpoints };
    delete beforeRuntimeAcceptance['2.4.1A8'];
    expect(checkpointStatus({ id: 'CP-AP', stage: '2.4.1A8', status: 'verified' }, beforeRuntimeAcceptance)).toBe('deferred-to-authorized-stage');
    expect(checkpointStatus({ id: 'CP-AP', stage: '2.4.1A8', status: 'verified' })).toBe('verified');
    expect(checkpointStatus({ id: 'CP-AG', stage: '2.4.1A5', status: 'verified' })).toBe('deferred-to-authorized-stage');
  });

  it('keeps the Markdown record current', () => {
    expect(fs.readFileSync('docs/development-program/REQUIREMENTS_MATRIX.md', 'utf8').replace(/\r\n/g, '\n')).toBe(render(matrix));
  });
});
