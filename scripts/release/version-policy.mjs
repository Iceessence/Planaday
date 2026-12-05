// App version components use the same four-digit limit as the installed update verifier.
export const APP_VERSION = /^(?:0|[1-9]\d{0,3})\.(?:0|[1-9]\d{0,3})\.(?:0|[1-9]\d{0,3})$/;
export const RELEASE_TAG = /^v(\d+\.\d+\.\d+)(?:-rc\.[1-9]\d*)?$/;

const series = version => version.split('.').slice(0, 2).join('.');

export function milestoneVersion(policy, prompt) {
  return prompt === policy.finalPrompt ? policy.finalVersion : `${policy.seriesMajor}.${prompt}.0`;
}

export function versionPolicyProblems(policy, version) {
  if (!policy || policy.seriesMajor !== 5 || policy.finalPrompt !== 32 ||
      policy.finalVersion !== '6.0.0' || policy.phaseOneCompletionBatch !== '1.14' ||
      !Number.isInteger(policy.completedConsolidatedPrompt) ||
      policy.completedConsolidatedPrompt < 0 || policy.completedConsolidatedPrompt > policy.finalPrompt) {
    return ['release-config versioning must contain the program milestone rules and a completedConsolidatedPrompt from 0 to 32.'];
  }
  const milestone = milestoneVersion(policy, policy.completedConsolidatedPrompt);
  if (APP_VERSION.test(version ?? '') && series(version) !== series(milestone)) {
    return [`Version ${version} is outside the ${series(milestone)}.x release series for completed prompt ${policy.completedConsolidatedPrompt}.`];
  }
  return [];
}

/** A new line begins at its exact milestone, after the previous line was released. */
export function nextReleaseVersion(policy, previous) {
  if (!APP_VERSION.test(previous ?? '')) throw new Error('No valid prior release version was found.');
  const completed = policy.completedConsolidatedPrompt;
  const milestone = milestoneVersion(policy, completed);
  if (series(previous) === series(milestone)) {
    return `${series(previous)}.${Number(previous.split('.')[2]) + 1}`;
  }
  if (completed > 0 && series(previous) === series(milestoneVersion(policy, completed - 1))) {
    return milestone;
  }
  throw new Error(`The last occupied version ${previous} cannot lead to milestone ${milestone}; milestones must publish in order.`);
}

export function milestoneBatchProblem(policy, version, prompt) {
  const completed = policy.completedConsolidatedPrompt;
  if (completed === 0 || version !== milestoneVersion(policy, completed)) return null;
  const expected = completed === 1 ? policy.phaseOneCompletionBatch : String(completed);
  return String(prompt).replace(/^0+(?=\d)/, '') === expected
    ? null : `${version} is reserved for completion of prompt ${expected}.`;
}
