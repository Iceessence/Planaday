import { describe, expect, it } from 'vitest';
import spec from '../release/quality/workflows.json';
// @ts-expect-error Node-only policy module is shared with the release CLI.
import { ACCEPTANCE_DIMENSIONS, compareQualitySpecifications, placeholderHandlers, verifyQualityAcceptance, verifyQualityReport, workflowProof } from '../scripts/policy/quality-gate.mjs';

const candidate = 'a'.repeat(40);
const context = { candidate, runId: 100, runAttempt: 1 };
const nativeArtifacts = { android: `sha256:${'a'.repeat(64)}`, windows: `sha256:${'b'.repeat(64)}` };
const acceptanceContext = { candidate, version: '5.1.14', nativeRun: 100, workflowRun: 100, nativeArtifacts };

function report() {
  return {
    format: 1, candidate, runId: '100', runAttempt: '1', diagnostic: false,
    artifact: { kind: 'built-web', sha256: 'b'.repeat(64) }, fixtureSha: 'c'.repeat(64),
    environment: { platform: 'linux', renderer: 'Chrome/159.0.8154.6', clock: { instant: '2026-12-16T14:00:00' } },
    rows: spec.workflows.flatMap(workflow => (workflow.configurations === 'all' ? spec.configurations : workflow.configurations as string[]).map(configuration => ({
      workflow: workflow.id, feature: workflow.feature, configuration, viewport: configuration.match(/@(\d+)x(\d+):/)!.slice(1).map(Number), durationMs: 25, failure: null,
      observations: Object.fromEntries(Object.entries(workflow.outcomes).map(([id, expected]) => [id, { expected, actual: workflowProof(spec, workflow, id) }])),
    }))),
    controls: spec.negativeControls.map(control => ({ id: control.id, expected: control.failure, actual: { outcome: control.failure, detail: 'Detected the seeded failure.' }, detected: true })),
  };
}

function acceptance() {
  return {
    format: 1, sourceCommit: candidate, version: '5.1.14', nativeRun: 100, workflowRun: 100,
    artifacts: { android: 'a'.repeat(64), windows: 'b'.repeat(64) },
    nativeArtifacts,
    dimensions: Object.fromEntries(Object.entries(ACCEPTANCE_DIMENSIONS).map(([id, level]) => [id, {
      level, status: id === 'owner' ? 'pending' : 'passed', evidence: [`Evidence for ${id} is present.`],
    }])),
    review: { kind: 'separate-ai-review', reviewer: 'reviewer-fixture', implementer: 'implementer-fixture', sourceCommit: candidate, status: 'passed', evidence: ['Reviewed the exact diff.'] },
    limitations: ['Owner devices pending.'],
  };
}

describe('workflow quality verification', () => {
  it('accepts the complete source-bound workflow and control result', () => {
    expect(verifyQualityReport(report(), spec, context)).toEqual([]);
    expect(verifyQualityAcceptance(acceptance(), acceptanceContext)).toEqual([]);
  });

  it('rejects stale artifacts, older attempts and diagnostic runs', () => {
    expect(verifyQualityReport({ ...report(), candidate: 'c'.repeat(40) }, spec, context)).toEqual([expect.stringContaining('another candidate')]);
    expect(verifyQualityReport({ ...report(), runAttempt: '2' }, spec, context)).toEqual([expect.stringContaining('workflow attempt')]);
    expect(verifyQualityReport({ ...report(), diagnostic: true }, spec, context)).toEqual([expect.stringContaining('diagnostic')]);
  });

  it('refuses a hidden presentation, completion without an observed result and a wrong fault failure', () => {
    const evidence = report();
    const [omitted] = evidence.rows.splice(0, 1);
    delete evidence.rows[0].observations.save;
    evidence.controls[0].actual.outcome = 'harness';
    expect(verifyQualityReport(evidence, spec, context)).toEqual(expect.arrayContaining([
      expect.stringContaining(`@${omitted.configuration} is missing`), expect.stringContaining('observed result for save'), expect.stringContaining('did not fail for its required reason'),
    ]));
  });

  it('rejects a false success value and an artifact digest from another build', () => {
    const evidence = report();
    evidence.rows[0].observations.save.actual = { status: 'active' };
    expect(verifyQualityReport(evidence, spec, context)).toEqual([expect.stringContaining('save reported the wrong result')]);
    expect(verifyQualityAcceptance({ ...acceptance(), nativeArtifacts: { ...nativeArtifacts, windows: `sha256:${'c'.repeat(64)}` } }, acceptanceContext))
      .toEqual([expect.stringContaining('native CI artifact digests')]);
  });

  it('requires evidence separately and keeps owner acceptance separate from independent review', () => {
    const record = acceptance();
    record.dimensions.persistence.evidence = [];
    record.dimensions.owner.status = 'passed';
    record.review.reviewer = record.review.implementer;
    expect(verifyQualityAcceptance(record, acceptanceContext)).toEqual(expect.arrayContaining([
      expect.stringContaining('persistence'), expect.stringContaining('owner requires evidence'), expect.stringContaining('separate review'),
    ]));
  });

  it('allows additive coverage and rejects loss of a placement, oracle or negative control', () => {
    const next = structuredClone(spec);
    next.configurations.push('advanced@768x1024:bottom');
    expect(compareQualitySpecifications(spec, next)).toEqual([]);
    next.configurations.splice(0, 1);
    next.workflows[0].outcomes.save = 'New assertion that excuses writing nothing.';
    next.negativeControls.pop();
    expect(compareQualitySpecifications(spec, next)).toEqual(expect.arrayContaining([
      expect.stringContaining('configuration simple@1280x800:bottom was removed'),
      expect.stringContaining('outcome tasks.create-and-recover:save was removed or rewritten'),
      expect.stringContaining('Protected quality control'),
    ]));
  });

  it('detects empty handlers and explicit stubs while allowing a disabled preview and real callbacks', () => {
    const source = `<><button onClick={() => {}}>Save</button>
      <button onClick={() => { throw Error('Not implemented'); }}>Export</button>
      <button disabled onClick={() => {}}>Preview</button>
      <button onClick={() => writeRecord()}>Create</button></>`;
    expect(placeholderHandlers(source)).toEqual(['button.onClick: empty handler', 'button.onClick: unimplemented handler']);
  });
});
