import { describe, expect, it } from 'vitest';
import spec from '../release/quality/workflows.json';
// @ts-expect-error Node-only policy module is shared with the release CLI.
import { ACCEPTANCE_DIMENSIONS, compareQualitySpecifications, placeholderHandlers, verifyQualityAcceptance, verifyQualityReport, verifyQualityRevisions, workflowProof } from '../scripts/policy/quality-gate.mjs';

const candidate = 'a'.repeat(40);
const environment = { platform: 'linux', renderer: 'Chrome/159.0.8154.6', clock: { instant: '2026-12-16T14:00:00', timeZone: 'UTC' } };
const context = { candidate, runId: 100, runAttempt: 1, environment };
const nativeArtifacts = { android: `sha256:${'a'.repeat(64)}`, windows: `sha256:${'b'.repeat(64)}` };
const packageHashes = { android: 'a'.repeat(64), windows: 'b'.repeat(64) };
const workflowReportSha256 = 'f'.repeat(64);
const acceptanceContext = { candidate, version: '5.1.14', nativeRun: 100, nativeAttempt: 1, workflowReportSha256, nativeArtifacts, packageHashes };

function report() {
  return {
    format: 1, candidate, runId: '100', runAttempt: '1', diagnostic: false,
    artifact: { kind: 'built-web', sha256: 'b'.repeat(64), revision: candidate }, fixtureSha: 'c'.repeat(64),
    environment: structuredClone(environment),
    rows: spec.workflows.flatMap(workflow => (workflow.configurations === 'all' ? spec.configurations : workflow.configurations as string[]).map(configuration => ({
      workflow: workflow.id, feature: workflow.feature, configuration, viewport: configuration.match(/@(\d+)x(\d+):/)!.slice(1).map(Number), durationMs: 25, failure: null,
      presentation: { view: workflow.view, shell: configuration.split('@')[0], module: configuration.split('@')[0] },
      // Read-only workflows (2.4.1A10 Help) change no record, so they carry no identity contract.
      identities: !workflow.identity ? {} : Object.fromEntries(workflow.identity.phases.map(phase => [phase, workflow.identity.type === 'created-task'
        ? 'task_460df2d0-773d-427a-a114-5928802a156e'
        : workflow.identity.value === '$choreId' ? spec.fixtures.choreId : workflow.identity.value])),
      isolation: { count: workflow.unrelatedRecords, before: 'd'.repeat(64), after: 'd'.repeat(64) },
      observations: Object.fromEntries(Object.entries(workflow.outcomes).map(([id, expected]) => [id, { expected, actual: workflowProof(spec, workflow, id) }])),
    }))),
    controls: spec.negativeControls.map(control => ({ id: control.id, expected: control.failure, actual: { outcome: control.failure, detail: 'Detected the seeded failure.' }, detected: true })),
  };
}

function acceptance() {
  return {
    format: 1, sourceCommit: candidate, version: '5.1.14', nativeRun: 100, nativeAttempt: 1, workflowReportSha256,
    artifacts: packageHashes,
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
    expect(verifyQualityReport({ ...report(), environment: { ...environment, renderer: 'Chrome/158.0.1' } }, spec, context))
      .toEqual([expect.stringContaining('another candidate or workflow attempt')]);
    expect(verifyQualityReport({ ...report(), artifact: { ...report().artifact, revision: 'e'.repeat(40) } }, spec, context))
      .toEqual([expect.stringContaining('another candidate or workflow attempt')]);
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
    expect(verifyQualityAcceptance({ ...acceptance(), artifacts: { ...packageHashes, windows: 'c'.repeat(64) } }, acceptanceContext))
      .toEqual([expect.stringContaining('exact Android and Windows package')]);
    expect(verifyQualityAcceptance({ ...acceptance(), workflowReportSha256: 'c'.repeat(64) }, acceptanceContext))
      .toEqual([expect.stringContaining('different source, version or CI run')]);
  });

  it('rejects a reported passing workflow for a different layout, record or set of unrelated records', () => {
    const evidence = report();
    evidence.rows[0].presentation.module = 'advanced';
    evidence.rows[1].identities.undo = 'another task';
    evidence.rows[2].isolation.after = 'e'.repeat(64);
    expect(verifyQualityReport(evidence, spec, context)).toEqual(expect.arrayContaining([
      expect.stringContaining('row tasks.create-and-recover@simple'),
      expect.stringContaining('inconsistent record identity'),
      expect.stringContaining('did not preserve unrelated records'),
    ]));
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

  it('refuses silent renderer or fixture clock changes and delivered placeholder claims', () => {
    const objects = {
      'release/quality/workflows.json': spec,
      'release/visual/references/index.json': { environment: { platform: 'linux', browser: environment.renderer } },
      'release/visual/policy.json': { clock: environment.clock },
    };
    const candidateObjects = {
      ...objects,
      'release/visual/references/index.json': { environment: { platform: 'linux', browser: 'Chrome/160.0.0.1' } },
      'release/visual/policy.json': { clock: { ...environment.clock, instant: '2026-12-15T14:00:00' } },
    };
    const read = (ref: string, file: keyof typeof objects) => {
      const value = (ref === 'trusted' ? objects : candidateObjects)[file];
      return value ? Buffer.from(JSON.stringify(value)) : null;
    };
    const result = verifyQualityRevisions({
      read, trustedRef: 'trusted', candidateRef: 'candidate', changed: [],
      manifest: {
        release: { version: '5.1.14' }, features: [{ id: 'fixture.empty-control', status: 'implemented', revision: 'new' }],
        featureDetail: spec.workflows.map(row => ({ id: row.feature, views: [row.view], actions: [row.action] })),
        contracts: spec.workflows.map(row => ({ id: row.contract, feature: row.feature })),
        tests: Object.values(spec.serviceEvidence).flat().map(id => ({ id })),
      },
    });
    expect(result.problems).toEqual(expect.arrayContaining([
      expect.stringContaining('renderer differs from the trusted release'),
      expect.stringContaining('fixture clock differs from the trusted release'),
      expect.stringContaining('fixture.empty-control has no outcome workflow'),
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
