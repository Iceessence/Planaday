// Prompt 2.4.1A5 (Checkpoint AE, rule feature.integration-review): every feature is classified; a new or changed feature
// needs an integration review with inspected interfaces, alternatives, a plan per live presentation and the owner review
// a material change needs. The negative controls feed deliberately incomplete reviews and require each to be reported.

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { FEATURE_CLASSIFICATIONS, FEATURE_REGISTRY, LIVE_PRESENTATIONS, type FeatureDefinition, type IntegrationReview } from '../src/core/registry/featureRegistry';
import { MODULE_DESIGN_CONTRACTS } from '../src/core/registry/moduleDesignContracts';
import { baselineRevisions, changedFeatures, featureRevision, integrationReviewProblems } from '../scripts/features/integration-review';
import { capabilityManifest } from '../scripts/policy/capability-manifest';

const ROOT = path.resolve(__dirname, '..');
const CONTRACTS = new Set(MODULE_DESIGN_CONTRACTS.map(contract => contract.id));
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const tasksCreate = () => clone(FEATURE_REGISTRY.find(feature => feature.id === 'tasks.create')!) as FeatureDefinition & { integrationReview?: IntegrationReview };

function completeReview(): IntegrationReview {
  const plan = (mode: string) => ({
    location: `Tasks toolbar in ${mode}`, reason: 'The primary workflow of the module.', defaultVisibility: 'visible' as const,
    configurable: 'The person can move it through the layout editor.', alternatives: 'Toolbar or floating button.', recordContext: 'None.',
    interaction: 'Activate the New task control.', responsive: 'Floating button on narrow screens.', navigation: 'Opens the task editor; Back returns.',
    permissions: 'None.', effectOnControls: 'None removed.', effectOnWorkflows: 'Unchanged.', documentation: 'FEATURE_REGISTRY.md', verification: 'tests/tasks.test.ts',
  });
  return {
    reviewedIn: '5.1.13',
    inspected: { module: 'Tasks', presentations: 'All five live presentations', contracts: ['design.tasks', 'design.today'], workflows: 'Capture and triage', controls: 'Toolbar and rows',
      settings: 'Tasks settings in the Settings Center', navigation: 'Tasks sections', responsive: '320 px to 2560 px', screenshots: 'Design audit references 5.1.13',
      customization: 'Existing tasks toolbar and module layout overrides', permissions: 'Workspace task-creation permissions', platforms: 'Available on Android, Windows and web' },
    alternatives: [{ option: 'Toolbar button', chosen: true, reason: 'Matches the design contract’s primary action.' }, { option: 'Row menu', chosen: false, reason: 'Hides the primary workflow.' }],
    plans: Object.fromEntries(LIVE_PRESENTATIONS.map(mode => [mode, plan(mode)])) as IntegrationReview['plans'],
    material: false,
    ownerReview: { required: false, status: 'not_required' },
  };
}

const problemsFor = (feature: FeatureDefinition, changed = true) => integrationReviewProblems([feature], { changed: new Set(changed ? [feature.id] : []), version: '5.1.13', designContracts: CONTRACTS });

describe('feature integration review (2.4.1A5 Checkpoint AE)', () => {
  it('classifies every registered feature with known classes', () => {
    for (const feature of FEATURE_REGISTRY) {
      expect(feature.classification.length, feature.id).toBeGreaterThan(0);
      for (const c of feature.classification) expect(Object.keys(FEATURE_CLASSIFICATIONS), feature.id).toContain(c);
    }
    expect(Object.keys(FEATURE_CLASSIFICATIONS)).toHaveLength(12);
  });

  it('computes the capability manifest’s revision, so unchanged features are not counted as changed', () => {
    const baseline = baselineRevisions(ROOT);
    expect(baseline).not.toBeNull();
    const changed = changedFeatures(FEATURE_REGISTRY, baseline!);
    const additions = baseline!.version === '5.1.15' ? ['alarms.ringingRecovery', 'notes.detachAttachment']
      : baseline!.version === '5.1.16' ? ['notes.detachAttachment']
      : baseline!.version === '5.1.17' ? ['music.playback.offline', 'layouts.moduleOverride', 'layouts.profiles', 'actions.safeExecution']
      : baseline!.version === '5.1.18' ? ['layouts.featureFinder', 'help.center']
      : baseline!.version === '5.1.19' ? ['actions.safeExecution', 'navigation.destinationAccess', 'ai.privacyConsent'] : [];
    expect(changed).toEqual(new Set(additions));
    expect(integrationReviewProblems(FEATURE_REGISTRY, { changed, version: '5.1.20', designContracts: CONTRACTS })).toEqual([]);
  });

  it('compares the full revisions from a published design-contract baseline', async () => {
    const manifest = await capabilityManifest();
    const entries = manifest.features as { id: string; revision: string }[];
    const baseline = { version: '5.1.13', revisions: new Map(entries.map(f => [f.id, f.revision])), includesDesignReview: true };
    expect(changedFeatures(FEATURE_REGISTRY, baseline).size).toBe(0);
    const changed = { ...tasksCreate(), classification: ['secondary_action'] as const };
    expect(changedFeatures([changed], baseline)).toEqual(new Set(['tasks.create']));
  });

  it('accepts a complete review', () => {
    const feature = tasksCreate();
    feature.lastModified = '5.1.13';
    feature.integrationReview = completeReview();
    expect(problemsFor(feature)).toEqual([]);
  });
});

describe('negative controls: incomplete integration reviews are reported (2.4.1A5)', () => {
  it('a changed feature without a review, or with an old lastModified', () => {
    const feature = tasksCreate();
    feature.revision += 1;
    const baseline = baselineRevisions(ROOT)!;
    expect(changedFeatures([feature], baseline)).toContain('tasks.create');
    expect(featureRevision(feature, baseline.includesDesignReview)).not.toBe(baseline.revisions.get('tasks.create'));
    const problems = problemsFor(feature);
    expect(problems).toContain('tasks.create: is new or changed in 5.1.13 and has no integration review (Checkpoint AE)');
    expect(problems.some(p => p.includes('lastModified must be 5.1.13'))).toBe(true);
  });
  it('a missing or unknown classification', () => {
    const feature = tasksCreate();
    (feature as unknown as { classification: string[] }).classification = [];
    expect(problemsFor(feature, false)).toContain('tasks.create: no classification (Checkpoint AE §34.2)');
    (feature as unknown as { classification: string[] }).classification = ['decoration'];
    expect(problemsFor(feature, false)).toContain('tasks.create: unknown classification decoration');
  });
  it('one alternative only, or none chosen', () => {
    const feature = tasksCreate();
    feature.lastModified = '5.1.13';
    feature.integrationReview = { ...completeReview(), alternatives: [{ option: 'Anywhere with space', chosen: true, reason: 'There was room.' }] };
    expect(problemsFor(feature)).toContain('tasks.create: the review needs at least two alternatives (Checkpoint AE §34.4)');
    feature.integrationReview = { ...completeReview(), alternatives: completeReview().alternatives.map(a => ({ ...a, chosen: false })) };
    expect(problemsFor(feature)).toContain('tasks.create: exactly one alternative must be chosen');
    feature.integrationReview = { ...completeReview(), alternatives: completeReview().alternatives.map(a => ({ ...a, option: 'Toolbar button' })) };
    expect(problemsFor(feature)).toContain('tasks.create: the placement alternatives must be distinct');
  });
  it('a missing presentation plan, an empty plan field and nothing inspected', () => {
    const feature = tasksCreate();
    feature.lastModified = '5.1.13';
    const review = completeReview();
    delete (review.plans as Record<string, unknown>).game_menu;
    (review.plans.phone as { responsive: string }).responsive = '';
    (review.inspected as { screenshots: string }).screenshots = '';
    feature.integrationReview = review;
    const problems = problemsFor(feature);
    expect(problems).toContain('tasks.create: the review has no game_menu plan');
    expect(problems).toContain('tasks.create: phone plan: no responsive');
    expect(problems).toContain('tasks.create: the review does not say what was inspected: screenshots');
  });
  it('a review that skips its view’s design contract', () => {
    const feature = tasksCreate();
    feature.lastModified = '5.1.13';
    feature.integrationReview = { ...completeReview(), inspected: { ...completeReview().inspected, contracts: ['design.notes'] } };
    expect(problemsFor(feature)).toContain('tasks.create: the review does not check the design contract of its view tasks (design.tasks)');
  });
  it('persistent configuration shown on a module screen by default without an approved disposition', () => {
    const feature = tasksCreate();
    feature.lastModified = '5.1.13';
    (feature as unknown as { classification: string[] }).classification = ['persistent_configuration'];
    feature.integrationReview = completeReview();
    expect(problemsFor(feature)).toContain('tasks.create: phone plan: persistent configuration visible on a module screen by default needs an approved design disposition (owner review)');
  });
  it('an essential action moved out of its workflow', () => {
    const feature = tasksCreate();
    feature.lastModified = '5.1.13';
    const review = completeReview();
    (review.plans.computer as { defaultVisibility: string }).defaultVisibility = 'settings_center';
    feature.integrationReview = review;
    expect(problemsFor(feature)).toContain('tasks.create: computer plan: an essential action must stay reachable in its workflow, not only in settings_center');
    (review.plans.computer as { defaultVisibility: string }).defaultVisibility = 'not_applicable';
    expect(problemsFor(feature)).toContain('tasks.create: computer plan: an essential action must stay reachable in its workflow, not only in not_applicable');
  });
  it('a material change without, or waiting for, the owner’s review', () => {
    const feature = tasksCreate();
    feature.lastModified = '5.1.13';
    feature.integrationReview = { ...completeReview(), material: true };
    expect(problemsFor(feature)).toContain('tasks.create: a material change requires owner review');
    feature.integrationReview = { ...completeReview(), material: true, ownerReview: { required: true, status: 'pending' } };
    expect(problemsFor(feature)).toContain('tasks.create: waits for the owner’s review (pending); a required review cannot be self-approved');
    feature.integrationReview = { ...completeReview(), material: true, ownerReview: { required: true, status: 'approved' } };
    expect(problemsFor(feature)).toContain('tasks.create: an approved owner review needs the reference of the owner’s approval');
  });
});
