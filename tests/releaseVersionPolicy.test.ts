import { describe, expect, it } from 'vitest';
import config from '../release/release-config.json';
// @ts-expect-error The Node release verifier is plain JavaScript.
import { compareVersions, planVerification } from '../scripts/ci/docker-verification.mjs';
// @ts-expect-error The Node version policy is plain JavaScript.
import { APP_VERSION, RELEASE_TAG, milestoneBatchProblem, nextReleaseVersion, versionPolicyProblems } from '../scripts/release/version-policy.mjs';
import manifest from '../release/docker-baselines.json';
import inventory from '../release/verification/docker-assertions.json';
import { compareReleaseVersions, verifyChannelDocument } from '../src/core/updateSecurity';
import { channelDocument, FIXED_NOW, manifestPayload, testKey } from './fixtures/updateChannelFixture';

const transitions = [
  ['5.0.33', '5.1.0', 1],
  ['5.1.9', '5.1.10', 1],
  ['5.1.10', '5.2.0', 2],
  ['5.9.9', '5.10.0', 10],
  ['5.19.9', '5.20.0', 20],
  ['5.31.17', '6.0.0', 32],
] as const;

describe('permanent release version policy', () => {
  it.each(transitions)('advances %s to %s through release planning and signed updates', async (from, to, completed) => {
    const policy = { ...config.versioning, completedConsolidatedPrompt: completed };
    expect(nextReleaseVersion(policy, from)).toBe(to);
    expect(versionPolicyProblems(policy, to)).toEqual([]);
    expect(APP_VERSION.test(to)).toBe(true);
    expect(RELEASE_TAG.exec(`v${to}-rc.12`)?.[1]).toBe(to);
    expect(compareVersions(to, from)).toBeGreaterThan(0);
    expect(compareReleaseVersions(to, from)).toBe(1);
    expect(compareReleaseVersions(from, to)).toBe(-1);
    const historical = { ...manifest, baselines: manifest.baselines.slice(0, 1).map(b => ({ ...b, version: from })) };
    expect(planVerification({ manifest: historical, inventory, candidateVersion: to, workers: 1, policy: {} }).baselines[0].version).toBe(from);

    const root = testKey();
    const release = testKey();
    const options = { channel: 'verified' as const, rootKeys: [{ keyid: root.keyid, publicKey: root.publicKey }], now: FIXED_NOW };
    const prior = await verifyChannelDocument(channelDocument({ root, release, manifest: manifestPayload({ version: from, sequence: 99, versionCode: 5200 }) }), options);
    const candidate = channelDocument({ root, release, manifest: manifestPayload({ version: to, sequence: 100, versionCode: 5201 }) });
    const accepted = await verifyChannelDocument(candidate, { ...options, lastSequence: prior.sequence, lastPayloadSha256: prior.manifestSha256 });
    expect(accepted).toMatchObject({ sequence: 100, manifest: { release: { version: to }, android: { versionCode: 5201 } } });
    await expect(verifyChannelDocument(candidate, { ...options, lastSequence: 101 })).rejects.toMatchObject({ code: 'rollback' });
  });

  it('reserves 5.1.0 for 1.14 and refuses skipped milestones', () => {
    const phaseOne = { ...config.versioning, completedConsolidatedPrompt: 0 };
    const phaseOneComplete = { ...phaseOne, completedConsolidatedPrompt: 1 };
    expect(nextReleaseVersion(phaseOne, '5.0.32')).toBe('5.0.33');
    expect(versionPolicyProblems(phaseOne, '5.1.0')).toEqual([expect.stringContaining('outside the 5.0.x')]);
    expect(milestoneBatchProblem(phaseOneComplete, '5.1.0', '1.13')).toContain('reserved');
    expect(milestoneBatchProblem(phaseOneComplete, '5.1.0', '1.14')).toBeNull();
    expect(nextReleaseVersion(phaseOneComplete, '5.1.3')).toBe('5.1.4');
    expect(() => nextReleaseVersion({ ...phaseOne, completedConsolidatedPrompt: 2 }, '5.0.33')).toThrow(/in order/);
    expect(nextReleaseVersion({ ...phaseOne, completedConsolidatedPrompt: 32 }, '6.0.0')).toBe('6.0.1');
  });
});
