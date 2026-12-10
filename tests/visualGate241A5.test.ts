// Prompt 2.4.1A5 (Checkpoint AH, rule visual.baseline-integrity): visual references, tolerances, change records and the
// discrepancy ledger cannot be replaced, loosened or erased to hide a regression. Each negative control tampers with a
// copy of a valid state the way a careless or dishonest update would and requires the gate to refuse it.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain ESM module without types
import { changeRecordProblems, configFile, materialRecords, verifyVisualIntegrity } from '../scripts/design/visual-gate.mjs';

const ROOT = path.resolve(__dirname, '..');
const POLICY = JSON.parse(readFileSync(path.join(ROOT, 'release/visual/policy.json'), 'utf8'));
const CONFIGS: string[] = POLICY.configs;
const VIEWS = ['today', 'tasks'];
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

const view = (name: string) => ({ structure: { controls: [{ role: 'button', name, region: 'main', stage: true, box: [0, 0, 48, 48] }], headings: [[1, name]], landmarks: ['main'] }, fingerprint: { columns: 32, rows: 2, cells: '00'.repeat(64) }, metrics: { aboveFold: 1, primaryVisible: true, primaryName: name } });
const references = () => Object.fromEntries(CONFIGS.map(config => [configFile(config), { format: 1, config, views: Object.fromEntries(VIEWS.map(v => [v, view(v)])) }]));
const changes = (version: string, records: unknown[]) => ({ [`${version}.json`]: JSON.stringify({ version, records }) });
const initial = { id: 'VC-5.1.13-01', classification: 'initial-baseline', configs: '*', views: '*', reason: 'The first visual references of the design audit.', evidence: 'CI run 1' };
const ledger = (count = 2) => ({ format: 1, entries: [{ rule: 'control.touch-target', view: 'tasks', selector: 'button.dp-btn', configs: { [CONFIGS[0]]: count }, batch: '2.4.4' }] });

/** A trusted state (5.1.13, Verified) and a candidate (5.1.14) that changes nothing. */
function pair() {
  const trusted = { policy: clone(POLICY), index: { environment: { platform: 'linux', browser: 'Chrome/150' } }, references: references(), ledger: ledger(), changes: changes('5.1.13', [initial]) };
  const candidate = clone(trusted);
  return { trusted, candidate };
}
const verify = (trusted: unknown, candidate: unknown, version = '5.1.14', requireReferences = true) => verifyVisualIntegrity({ trusted, candidate, version, views: VIEWS, requireReferences });

describe('visual integrity gate (2.4.1A5 Checkpoint AH)', () => {
  it('accepts an unchanged candidate', () => {
    const { trusted, candidate } = pair();
    expect(verify(trusted, candidate).problems).toEqual([]);
  });

  it('retains the published bootstrap record on a same-version comparison without reauthorizing changes', () => {
    const { trusted, candidate } = pair();
    expect(verify(trusted, candidate, '5.1.13').problems).toEqual([]);

    const config = CONFIGS[0];
    candidate.references[configFile(config)].views.tasks = view('tasks changed after publication');
    candidate.ledger = ledger(3);
    expect(verify(trusted, candidate, '5.1.13').problems).toEqual([
      `the reference for tasks in ${config} changed without a change record in changes/5.1.13.json`,
      `the known discrepancy control.touch-target|tasks|button.dp-btn grew in ${config} (2 → 3) without a known-discrepancy change record`,
    ]);
  });

  it('lets the first release establish references only with an initial-baseline record', () => {
    const empty = { policy: null, index: null, references: {}, ledger: null, changes: {} };
    const { candidate } = pair();
    expect(verify(empty, candidate, '5.1.13').problems).toEqual([]);
    const without = clone(candidate);
    without.changes = {};
    expect(verify(empty, without, '5.1.13').problems).toContain('the Verified release has no visual references, so 5.1.13 must establish them with an initial-baseline change record');
  });

  it('accepts a changed reference named by a change record', () => {
    const { trusted, candidate } = pair();
    candidate.references[configFile(CONFIGS[0])].views.tasks = view('tasks redesigned');
    Object.assign(candidate.changes, changes('5.1.14', [{ id: 'VC-5.1.14-01', classification: 'intended-redesign', material: false, configs: [CONFIGS[0]], views: ['tasks'], reason: 'Tasks redesigned in batch 2.4.2 as its storyboard describes.', evidence: 'CI run 2, captures' }]));
    expect(verify(trusted, candidate).problems).toEqual([]);
  });

  it('requires the complete set of references for every configuration and view', () => {
    const { trusted, candidate } = pair();
    delete candidate.references[configFile(CONFIGS[1])].views.today;
    expect(verify(trusted, candidate).problems).toContain(`no reference for today in ${CONFIGS[1]}`);
  });
});

describe('negative controls: tampering is refused (2.4.1A5)', () => {
  it('an unauthorized reference replacement (a changed screen without a change record)', () => {
    const { trusted, candidate } = pair();
    candidate.references[configFile(CONFIGS[0])].views.tasks = view('tasks degraded');
    expect(verify(trusted, candidate).problems).toContain(`the reference for tasks in ${CONFIGS[0]} changed without a change record in changes/5.1.14.json`);
  });
  it('a record that names a different view does not cover the change', () => {
    const { trusted, candidate } = pair();
    candidate.references[configFile(CONFIGS[0])].views.tasks = view('tasks degraded');
    Object.assign(candidate.changes, changes('5.1.14', [{ id: 'VC-5.1.14-01', classification: 'defect-fix', configs: [CONFIGS[0]], views: ['today'], reason: 'Fixed the clipped heading on Today.', evidence: 'CI run 2' }]));
    expect(verify(trusted, candidate).problems).toContain(`the reference for tasks in ${CONFIGS[0]} changed without a change record in changes/5.1.14.json`);
  });
  it('a redesign may not claim every screen at once', () => {
    expect(changeRecordProblems({ version: '5.1.14', records: [{ id: 'X', classification: 'intended-redesign', material: false, configs: '*', views: '*', reason: 'Everything changed for the better, trust me.', evidence: 'none' }] }, '5.1.14'))
      .toEqual(['change record X: intended-redesign must name its configs', 'change record X: intended-redesign must name its views']);
  });
  it('a re-used initial baseline once references exist', () => {
    const { trusted, candidate } = pair();
    candidate.references[configFile(CONFIGS[0])].views.tasks = view('tasks degraded');
    Object.assign(candidate.changes, changes('5.1.14', [{ ...initial, id: 'VC-5.1.14-01' }]));
    expect(verify(trusted, candidate).problems).toContain('initial-baseline is not allowed: the Verified release already has visual references');
  });
  it('a loosened tolerance and a dropped configuration', () => {
    const { trusted, candidate } = pair();
    candidate.policy.fingerprint.maxChangedShare = trusted.policy.fingerprint.maxChangedShare * 2;
    candidate.policy.structure.maxMissingControls = 3;
    candidate.policy.configs = candidate.policy.configs.slice(1);
    const problems = verify(trusted, candidate).problems;
    expect(problems).toContain(`the tolerance fingerprint.maxChangedShare was loosened from ${trusted.policy.fingerprint.maxChangedShare} to ${candidate.policy.fingerprint.maxChangedShare}`);
    expect(problems).toContain('the tolerance structure.maxMissingControls was loosened from 0 to 3');
    expect(problems).toContain(`the configuration ${CONFIGS[0]} was dropped`);
  });
  it('removed or altered earlier evidence', () => {
    const { trusted, candidate } = pair();
    candidate.changes = {};
    expect(verify(trusted, candidate).problems).toContain('the change record changes/5.1.13.json was removed');
    const altered = pair().candidate;
    altered.changes['5.1.13.json'] = altered.changes['5.1.13.json'].replace('CI run 1', 'CI run 9');
    expect(verify(trusted, altered).problems).toContain('the change record changes/5.1.13.json was altered');
  });
  it('erased references', () => {
    const { trusted, candidate } = pair();
    candidate.references = {};
    expect(verify(trusted, candidate).problems).toContain('the candidate has no visual references');
  });
  it('a known discrepancy that grows without a known-discrepancy record', () => {
    const { trusted, candidate } = pair();
    candidate.ledger = ledger(5);
    expect(verify(trusted, candidate).problems).toContain(`the known discrepancy control.touch-target|tasks|button.dp-btn grew in ${CONFIGS[0]} (2 → 5) without a known-discrepancy change record`);
    Object.assign(candidate.changes, changes('5.1.14', [{ id: 'VC-5.1.14-01', classification: 'known-discrepancy', rules: ['control.touch-target'], batch: '2.4.4', configs: [CONFIGS[0]], views: ['tasks'], reason: 'Three new row buttons share the old row height until batch 2.4.4.', evidence: 'CI run 2' }]));
    expect(verify(trusted, candidate).problems).toEqual([]);
  });
  it('a known discrepancy without a redesign batch', () => {
    const { trusted, candidate } = pair();
    candidate.ledger.entries[0].batch = null as unknown as string;
    expect(verify(trusted, candidate).problems).toContain('the known discrepancy control.touch-target|tasks|button.dp-btn has no redesign batch');
  });
});

describe('views left out of visual coverage (2.4.1A5)', () => {
  it('a view the policy excludes with a reason needs no reference', () => {
    const { trusted, candidate } = pair();
    for (const state of [trusted, candidate]) for (const file of Object.values(state.references)) delete (file as { views: Record<string, unknown> }).views.tasks;
    const policy = { ...candidate.policy, excludedViews: [{ view: 'tasks', reason: 'A container without content of its own in this fixture.' }] };
    const bootstrap = { policy: null, index: null, references: {}, ledger: null, changes: {} };
    expect(verify(bootstrap, { ...candidate, policy }, '5.1.13').problems).toEqual([]);
    expect(verify({ ...trusted, policy }, { ...candidate, policy }).problems).toEqual([]);
  });
  it('negative control: a newly excluded view, and an exclusion without a reason', () => {
    const { trusted, candidate } = pair();
    candidate.policy.excludedViews = [{ view: 'tasks', reason: 'A container without content of its own in this fixture.' }];
    expect(verify(trusted, candidate).problems).toContain('the view tasks was newly excluded from visual coverage');
    candidate.policy.excludedViews = [{ view: 'today', reason: 'flaky' }];
    expect(verify(trusted, candidate).problems).toContain('the excluded view today needs a reason');
  });
});

describe('material visual changes need the owner (2.4.1A5)', () => {
  const redesign = { id: 'VC-5.1.14-01', classification: 'intended-redesign', configs: ['phone@390x844:bottom'], views: ['tasks'], reason: 'Tasks moves its filters into a sheet, away from its storyboard.', evidence: 'CI run 2', implementedBy: ['claude'] };
  const doc = (record: object) => ({ version: '5.1.14', records: [record] });
  const approval = { by: 'Iceessence', date: '2026-12-20', reference: 'https://github.com/Iceessence/planaday/issues/12#issuecomment-345' };
  it('accepts a material change with the owner\u2019s approval comment, which the policy gate then reads', () => {
    expect(changeRecordProblems(doc({ ...redesign, material: true, ownerApproval: approval }), '5.1.14')).toEqual([]);
    expect(materialRecords(doc({ ...redesign, material: true, ownerApproval: approval }))).toEqual([{ id: 'VC-5.1.14-01', by: 'Iceessence', reference: approval.reference }]);
  });
  it('negative control: a redesign that does not say whether it is material', () => {
    expect(changeRecordProblems(doc(redesign), '5.1.14')).toEqual(['change record VC-5.1.14-01: say whether the change is material (material: true or false)']);
  });
  it('negative control: a material change without approval, or approved by its implementer', () => {
    expect(changeRecordProblems(doc({ ...redesign, material: true }), '5.1.14')).toEqual(["change record VC-5.1.14-01: a material change needs the owner's approval: by, date and the GitHub comment that gives it"]);
    expect(changeRecordProblems(doc({ ...redesign, material: true, ownerApproval: { ...approval, reference: 'the owner said yes in chat' } }), '5.1.14')).toHaveLength(1);
    expect(changeRecordProblems(doc({ ...redesign, material: true, ownerApproval: { ...approval, by: 'Claude' } }), '5.1.14')).toEqual(['change record VC-5.1.14-01: the approver implemented the change; self-approval does not count']);
  });
});
