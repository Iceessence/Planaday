// Loaded by the release policy controller from the last Verified release when present.
import { isDeepStrictEqual } from 'node:util';
import ts from 'typescript';

export const SPEC_PATH = 'release/quality/workflows.json';
export const BROWSER_JOB = 'workflow-quality';
export const REPORT_ARTIFACT = 'Planaday-Workflow-Quality';

export const ACCEPTANCE_DIMENSIONS = {
  requirements: 'structural', implementation: 'behavioral', preservation: 'ci', presentation: 'workflow',
  designContract: 'structural', visual: 'visual', usability: 'workflow', accessibility: 'workflow',
  performance: 'measured', permissions: 'behavioral', persistence: 'workflow', synchronization: 'integration',
  documentation: 'structural', packages: 'packaged', owner: 'owner',
};

const AUTHORITY = [
  'scripts/policy/quality-gate.mjs',
  'scripts/quality/audit.mjs',
  'scripts/quality/browser.mjs',
  'scripts/quality/journeys.mjs',
  'scripts/lib/auditHarness.mjs',
  'scripts/lib/workflowProbe.mjs',
  'scripts/design-audit.mjs',
  'scripts/design/fixture-ids.mjs',
  'scripts/interaction-audit-fixture.ts',
  'tests/qualityGate241A6.test.ts',
];

const rowKey = (workflow, config) => `${workflow}@${config}`;
const configurationsFor = (spec, row) => row.configurations === 'all' ? spec.configurations : row.configurations;
const isSha256 = value => /^[a-f0-9]{64}$/.test(value ?? '');
const isArtifactDigest = value => /^sha256:[a-f0-9]{64}$/.test(value ?? '');

export function workflowProof(spec, workflow, outcome) {
  return Object.fromEntries(Object.entries(workflow.proof[outcome]).map(([key, value]) => [key,
    typeof value === 'string' && value.startsWith('$') ? spec.fixtures[value.slice(1)] : value,
  ]));
}

/** A new stage can append observations and coverage. Removing or redefining an established oracle needs recorded review. */
export function compareQualitySpecifications(trusted, candidate) {
  const problems = [];
  if (!candidate || candidate.format !== 1 || !Array.isArray(candidate.configurations) || !candidate.configurations.length
    || !Array.isArray(candidate.workflows) || !candidate.workflows.length || !Array.isArray(candidate.negativeControls) || !candidate.negativeControls.length) {
    return ['The candidate must define quality workflows, configurations and negative controls.'];
  }
  const unique = (rows, label) => {
    if (rows.some(id => typeof id !== 'string' || !id) || new Set(rows).size !== rows.length) problems.push(`Missing or duplicate ${label}.`);
  };
  unique(candidate.configurations, 'quality configuration');
  unique(candidate.workflows.map(row => row.id), 'quality workflow ID');
  unique(candidate.negativeControls.map(row => row.id), 'quality control ID');
  if (!Object.keys(candidate.serviceEvidence ?? {}).length) problems.push('Quality service workflows must name their existing outcome tests.');
  for (const row of candidate.workflows) {
    const configs = configurationsFor(candidate, row);
    if (!row.feature || !row.contract || !row.view || !Array.isArray(configs) || !configs.length || configs.some(config => !candidate.configurations.includes(config))
      || new Set(configs).size !== configs.length || !Object.values(row.outcomes ?? {}).length || Object.values(row.outcomes).some(outcome => typeof outcome !== 'string' || outcome.trim().length < 16)) {
      problems.push(`Quality workflow ${row.id} needs a feature, contract, view, supported configurations and independent outcomes.`);
    }
    for (const id of Object.keys(row.outcomes ?? {})) {
      if (!row.proof?.[id] || !Object.keys(row.proof[id]).length || Object.values(workflowProof(candidate, row, id)).includes(undefined)) problems.push(`Quality workflow ${row.id}:${id} has no expected result values.`);
    }
  }
  for (const control of candidate.negativeControls) {
    if (!control.failure || !candidate.workflows.some(workflow => workflow.id === control.scenario)) problems.push(`Quality control ${control.id} needs a scenario and a specific expected failure.`);
  }
  if (!trusted) return problems;
  for (const config of trusted.configurations) if (!candidate.configurations.includes(config)) problems.push(`Protected quality configuration ${config} was removed.`);
  for (const [key, value] of Object.entries(trusted.fixtures)) if (!isDeepStrictEqual(candidate.fixtures?.[key], value)) problems.push(`Protected quality fixture ${key} changed.`);
  for (const [area, files] of Object.entries(trusted.serviceEvidence ?? {})) {
    for (const file of files) if (!candidate.serviceEvidence?.[area]?.includes(file)) problems.push(`Protected quality service evidence ${area}:${file} was removed.`);
  }
  for (const before of trusted.workflows) {
    const after = candidate.workflows.find(row => row.id === before.id);
    if (!after) { problems.push(`Protected quality workflow ${before.id} was removed.`); continue; }
    for (const field of ['feature', 'contract', 'view', 'action']) if (after[field] !== before[field]) problems.push(`Protected quality workflow ${before.id} changed its ${field}.`);
    for (const cfg of configurationsFor(trusted, before)) if (!configurationsFor(candidate, after)?.includes(cfg)) problems.push(`Protected quality workflow ${before.id} lost ${cfg}.`);
    for (const [id, expected] of Object.entries(before.outcomes)) if (after.outcomes?.[id] !== expected) problems.push(`Protected outcome ${before.id}:${id} was removed or rewritten.`);
    for (const [id, proof] of Object.entries(before.proof ?? {})) if (!isDeepStrictEqual(after.proof?.[id], proof)) problems.push(`Protected expected result ${before.id}:${id} changed.`);
  }
  for (const before of trusted.negativeControls) if (!isDeepStrictEqual(candidate.negativeControls.find(row => row.id === before.id), before)) problems.push(`Protected quality control ${before.id} was removed or rewritten.`);
  return problems;
}

export function verifyQualityReport(report, spec, { candidate, runId, runAttempt }) {
  const problems = [];
  if (!report || report.format !== 1 || report.diagnostic !== false || report.candidate !== candidate
    || String(report.runId) !== String(runId) || String(report.runAttempt) !== String(runAttempt)
    || report.artifact?.kind !== 'built-web' || !isSha256(report.artifact.sha256) || !isSha256(report.fixtureSha)
    || report.environment?.platform !== 'linux' || !/^Chrome\/[\d.]+$/.test(report.environment?.renderer ?? '') || !report.environment.clock?.instant
    || !Array.isArray(report.rows) || !Array.isArray(report.controls)) {
    return ['Quality report is missing, incomplete, diagnostic or from another candidate or workflow attempt.'];
  }
  const expectedRows = new Map(spec.workflows.flatMap(workflow => configurationsFor(spec, workflow).map(config => [rowKey(workflow.id, config), workflow])));
  for (const row of report.rows) {
    const key = rowKey(row.workflow, row.configuration);
    const contract = expectedRows.get(key);
    const viewport = row.configuration?.match(/@(\d+)x(\d+):/);
    if (!contract || contract.feature !== row.feature || row.failure !== null || !viewport
      || !isDeepStrictEqual(row.viewport, viewport.slice(1).map(Number)) || !Number.isFinite(row.durationMs)) {
      problems.push(`Quality workflow row ${key} is unexpected, duplicated, incomplete or failed.`);
      continue;
    }
    expectedRows.delete(key);
    const { observations } = row;
    if (Object.keys(observations ?? {}).length !== Object.keys(contract.outcomes).length) problems.push(`Quality workflow row ${key} has an incomplete observation set.`);
    for (const [id, expected] of Object.entries(contract.outcomes)) {
      const observation = observations?.[id];
      if (observation?.expected !== expected || !observation.actual) problems.push(`Quality workflow ${key} has no observed result for ${id}.`);
      else if (!isDeepStrictEqual(observation.actual, workflowProof(spec, contract, id))) problems.push(`Quality workflow ${key}:${id} reported the wrong result.`);
    }
  }
  for (const key of expectedRows.keys()) problems.push(`Quality workflow row ${key} is missing.`);
  const controls = new Map(spec.negativeControls.map(control => [control.id, control.failure]));
  for (const row of report.controls) {
    if (controls.get(row.id) !== row.expected || row.actual?.outcome !== row.expected || !row.actual.detail || row.detected !== true) problems.push(`Quality fault ${row.id} did not fail for its required reason or was repeated.`);
    controls.delete(row.id);
  }
  for (const id of controls.keys()) problems.push(`Quality fault ${id} did not run.`);
  return problems;
}

export function verifyQualityAcceptance(record, { candidate, version, nativeRun, workflowRun, nativeArtifacts }) {
  if (!record || record.format !== 1 || record.sourceCommit !== candidate || record.version !== version
    || record.nativeRun !== nativeRun || record.workflowRun !== workflowRun) {
    return ['Independent quality acceptance is missing or belongs to a different source, version or CI run.'];
  }
  const problems = [];
  if (!isSha256(record.artifacts?.android) || !isSha256(record.artifacts?.windows)) problems.push('Quality acceptance must identify both exact native artifacts by SHA-256.');
  if (!nativeArtifacts || Object.keys(nativeArtifacts).length !== 2 || Object.values(nativeArtifacts).some(digest => !isArtifactDigest(digest))
    || !isDeepStrictEqual(record.nativeArtifacts, nativeArtifacts)) problems.push('Quality acceptance must match the accepted native CI artifact digests.');
  const evidencePresent = entry => Array.isArray(entry?.evidence) && entry.evidence.length > 0
    && entry.evidence.every(item => typeof item === 'string' && item.trim().length >= 12);
  for (const [id, level] of Object.entries(ACCEPTANCE_DIMENSIONS)) {
    const entry = record.dimensions?.[id];
    if (entry?.level !== level || entry.status !== (id === 'owner' ? 'pending' : 'passed') || !evidencePresent(entry)) {
      problems.push(`Quality acceptance dimension ${id} requires evidence at level ${level} and its own status.`);
    }
  }
  const review = record.review;
  if (review?.kind !== 'separate-ai-review' || !review.reviewer || !review.implementer || review.reviewer.toLowerCase() === review.implementer.toLowerCase()
    || review.sourceCommit !== candidate || review.status !== 'passed' || !evidencePresent(review)) {
    problems.push('Protected quality acceptance requires a separate review of the exact candidate.');
  }
  if (!Array.isArray(record.limitations) || !record.limitations.length || record.limitations.some(item => typeof item !== 'string' || !item.trim())) {
    problems.push('Quality acceptance must record its verification limitations.');
  }
  return problems;
}

/** Deliberately limited to direct JSX handlers with no effect or an explicit unimplemented throw. */
export function placeholderHandlers(code, file = 'screen.tsx') {
  const source = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const findings = [];
  function visit(node) {
    if (ts.isJsxAttribute(node) && /^on(?:Click|Submit|Change|Select|Press)$/.test(node.name.getText(source))
      && node.initializer && ts.isJsxExpression(node.initializer)) {
      const fn = node.initializer.expression;
      if (fn && (ts.isArrowFunction(fn) || ts.isFunctionExpression(fn))) {
        const body = fn.body;
        const tag = node.parent.parent.tagName.getText(source);
        if (ts.isBlock(body) && (body.statements.length === 0 || body.statements.every(statement => ts.isReturnStatement(statement) && !statement.expression))) {
          const disabled = node.parent.properties.some(attr => ts.isJsxAttribute(attr) && attr.name.getText(source) === 'disabled'
            && (!attr.initializer || ts.isJsxExpression(attr.initializer) && attr.initializer.expression?.kind === ts.SyntaxKind.TrueKeyword));
          if (!disabled) findings.push(`${tag}.${node.name.getText(source)}: empty handler`);
        }
        if (ts.isBlock(body) && body.statements.some(statement => ts.isThrowStatement(statement) && /\b(?:not implemented|unimplemented|placeholder)\b/i.test(statement.getText(source)))) {
          findings.push(`${tag}.${node.name.getText(source)}: unimplemented handler`);
        }
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return findings;
}

export function verifyQualityRevisions({ read, trustedRef, candidateRef, changed, manifest, verifiedManifest }) {
  const at = (ref, file) => read(ref, file)?.toString('utf8') ?? null;
  const trustedText = at(trustedRef, SPEC_PATH);
  const candidateText = at(candidateRef, SPEC_PATH);
  const trusted = trustedText && JSON.parse(trustedText);
  const candidate = candidateText && JSON.parse(candidateText);
  const problems = compareQualitySpecifications(trusted, candidate);
  if (problems.length) return { problems, spec: candidate };
  const workflow = at(candidateRef, '.github/workflows/build-apps.yml');
  if (!workflow?.includes(`\n  ${BROWSER_JOB}:`) || !workflow.includes('node --import tsx scripts/quality/audit.mjs --out quality-report.json') || !workflow.includes(`name: ${REPORT_ARTIFACT}`)) problems.push('The required workflow quality job or its report is missing.');
  if (trusted) {
    const job = yaml => yaml?.match(/\n  workflow-quality:\n((?:    [^\n]*\n|\n)*)/)?.[1].trimEnd();
    if (job(workflow) !== job(at(trustedRef, '.github/workflows/build-apps.yml'))) problems.push('The trusted workflow-quality job changed.');
    for (const file of AUTHORITY) {
      if (at(trustedRef, file) !== at(candidateRef, file)) problems.push(`Protected quality verifier ${file} changed. Record independent review before changing the trusted verifier.`);
    }
  }
  const features = new Set((manifest.features ?? []).map(feature => feature.id));
  const contracts = new Set((manifest.contracts ?? []).map(contract => contract.id));
  const tests = new Set((manifest.tests ?? []).map(test => test.id));
  for (const [area, files] of Object.entries(candidate.serviceEvidence)) {
    if (!Array.isArray(files) || !files.length || files.some(file => !tests.has(file))) problems.push(`Quality service evidence for ${area} names missing outcome tests.`);
  }
  for (const row of candidate.workflows) {
    if (!features.has(row.feature) || !contracts.has(row.contract)) problems.push(`Quality workflow ${row.id} references an unknown feature or behavioral contract.`);
  }
  const previousFeatures = new Map((verifiedManifest?.features ?? []).map(feature => [feature.id, feature.revision]));
  for (const feature of manifest.features ?? []) {
    if (feature.status !== 'implemented_verified' || previousFeatures.get(feature.id) === feature.revision) continue;
    if (!candidate.workflows.some(row => row.feature === feature.id)) problems.push(`Verified feature ${feature.id} has no outcome workflow.`);
  }
  for (const file of changed.filter(name => /^src\/.*\.tsx$/.test(name))) {
    const before = placeholderHandlers(at(trustedRef, file) ?? '', file);
    for (const finding of placeholderHandlers(at(candidateRef, file) ?? '', file)) {
      const index = before.indexOf(finding);
      if (index < 0) problems.push(`${file}: ${finding}`);
      else before.splice(index, 1);
    }
  }
  return { problems, spec: candidate };
}
