// Prompt 2.4.1A5 (Checkpoint AE, rule feature.integration-review): features are placed by design, not by free space.
//
// Every feature carries its classification (FEATURE_CLASSIFICATIONS). A feature that is new or changed since the last
// recorded capability baseline (release/baselines) must carry the current release as `lastModified` and a complete
// integration review: what was inspected, at least two alternatives with the one chosen, a plan for every live
// presentation, and the owner review a material change needs. Changed means its registry entry differs from the
// baseline's revision of it. For baselines made before Checkpoint AE, leave out the two fields added by that checkpoint.
// Later baselines include both fields in the revision. `npm run features -- check` runs this.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  FEATURE_CLASSIFICATIONS, LIVE_PRESENTATIONS, type FeatureDefinition, type IntegrationVisibility, type PresentationIntegrationPlan,
} from '../../src/core/registry/featureRegistry';

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

function canonical(value: unknown): Json {
  if (value === null || value === undefined) return null;
  if (Array.isArray(value)) return value.map(canonical);
  if (typeof value === 'object') {
    const out: { [key: string]: Json } = {};
    for (const key of Object.keys(value as object).sort()) {
      const item = (value as Record<string, unknown>)[key];
      if (typeof item !== 'function' && item !== undefined) out[key] = canonical(item);
    }
    return out;
  }
  if (typeof value === 'function') return null;
  return value as Json;
}

/** Match the feature revision emitted by the baseline's capability manifest. */
export function featureRevision(feature: FeatureDefinition, includesDesignReview = false): string {
  const { classification: _classification, integrationReview: _review, ...rest } = feature;
  return crypto.createHash('sha256').update(JSON.stringify(canonical(includesDesignReview ? feature : rest))).digest('hex').slice(0, 16);
}

type FeatureRevisionBaseline = { version: string; revisions: Map<string, string>; includesDesignReview: boolean };

/** The latest recorded capability baseline's feature revisions (null before features were recorded). */
export function baselineRevisions(root: string): FeatureRevisionBaseline | null {
  const index = JSON.parse(fs.readFileSync(path.join(root, 'release/baselines/index.json'), 'utf8')) as { baselines: { version: string; manifest: string }[] };
  for (const entry of [...index.baselines].reverse()) {
    const manifest = JSON.parse(fs.readFileSync(path.join(root, entry.manifest), 'utf8')) as { features?: { id: string; revision: string }[]; designContracts?: unknown[] };
    if (manifest.features) return {
      version: entry.version,
      revisions: new Map(manifest.features.map(f => [f.id, f.revision])),
      includesDesignReview: Array.isArray(manifest.designContracts),
    };
  }
  return null;
}

export function changedFeatures(features: readonly FeatureDefinition[], baseline: FeatureRevisionBaseline): Set<string> {
  return new Set(features.filter(feature => baseline.revisions.get(feature.id) !== featureRevision(feature, baseline.includesDesignReview)).map(feature => feature.id));
}

const PLAN_FIELDS: readonly (keyof PresentationIntegrationPlan)[] = [
  'location', 'reason', 'configurable', 'alternatives', 'recordContext', 'interaction', 'responsive', 'navigation', 'permissions',
  'effectOnControls', 'effectOnWorkflows', 'documentation', 'verification',
];
const VISIBILITIES: readonly IntegrationVisibility[] = ['visible', 'contextual', 'menu', 'settings_center', 'placed_by_person', 'background', 'not_applicable'];
const INSPECTED = ['module', 'presentations', 'workflows', 'controls', 'settings', 'navigation', 'responsive', 'screenshots', 'customization', 'permissions', 'platforms'] as const;

export function integrationReviewProblems(
  features: readonly FeatureDefinition[],
  { changed, version, designContracts }: { changed: ReadonlySet<string>; version: string; designContracts: ReadonlySet<string> },
): string[] {
  const problems: string[] = [];
  for (const feature of features) {
    const say = (text: string) => problems.push(`${feature.id}: ${text}`);
    const classes = feature.classification ?? [];
    if (!classes.length) say('no classification (Checkpoint AE §34.2)');
    for (const c of classes) if (!(c in FEATURE_CLASSIFICATIONS)) say(`unknown classification ${c}`);
    if (new Set(classes).size !== classes.length) say('a classification is listed twice');
    const review = feature.integrationReview;
    if (changed.has(feature.id)) {
      if (feature.lastModified !== version) say(`is new or changed since the last baseline, so lastModified must be ${version} (it says ${feature.lastModified})`);
      if (!review) { say(`is new or changed in ${version} and has no integration review (Checkpoint AE)`); continue; }
      if (review.reviewedIn !== version) say(`its integration review is from ${review.reviewedIn}, not ${version}, the release that changes it`);
    }
    if (!review) continue;
    for (const key of INSPECTED) if (!String(review.inspected?.[key] ?? '').trim()) say(`the review does not say what was inspected: ${key}`);
    if (!review.inspected?.contracts?.length) say('the review names no module design contract it was checked against');
    for (const id of review.inspected?.contracts ?? []) if (!designContracts.has(id)) say(`the review names an unknown design contract ${id}`);
    for (const view of feature.views) if (!(review.inspected?.contracts ?? []).includes(`design.${view}`)) say(`the review does not check the design contract of its view ${view} (design.${view})`);
    const alternatives = review.alternatives ?? [];
    if (alternatives.length < 2) say('the review needs at least two alternatives (Checkpoint AE §34.4)');
    if (new Set(alternatives.map(a => a.option?.trim().toLowerCase())).size !== alternatives.length) say('the placement alternatives must be distinct');
    if (alternatives.filter(a => a.chosen).length !== 1) say('exactly one alternative must be chosen');
    for (const a of alternatives) if (!a.option?.trim() || !a.reason?.trim()) say('every alternative needs the option and the reason');
    for (const mode of LIVE_PRESENTATIONS) {
      const plan = review.plans?.[mode];
      if (!plan) { say(`the review has no ${mode} plan`); continue; }
      for (const field of PLAN_FIELDS) if (!String(plan[field] ?? '').trim()) say(`${mode} plan: no ${field}`);
      if (!VISIBILITIES.includes(plan.defaultVisibility)) say(`${mode} plan: unknown default visibility ${plan.defaultVisibility}`);
      // §34.2: persistent configuration belongs centrally; essential actions stay in their workflow.
      if (classes.includes('persistent_configuration') && plan.defaultVisibility === 'visible' && review.ownerReview?.status !== 'approved') {
        say(`${mode} plan: persistent configuration visible on a module screen by default needs an approved design disposition (owner review)`);
      }
      const deliveredHere = !['future_dependency', 'unavailable'].includes(feature.presentations[mode].kind);
      if (classes.includes('essential_action') && (['settings_center', 'background'].includes(plan.defaultVisibility)
        || (deliveredHere && plan.defaultVisibility === 'not_applicable'))) {
        say(`${mode} plan: an essential action must stay reachable in its workflow, not only in ${plan.defaultVisibility}`);
      }
    }
    const owner = review.ownerReview;
    if (!owner) say('the review has no owner-review disposition');
    else {
      if (review.material && !owner.required) say('a material change requires owner review');
      if (owner.required && owner.status !== 'approved') say(`waits for the owner’s review (${owner.status}); a required review cannot be self-approved`);
      if (owner.status === 'approved' && !owner.reference?.trim()) say('an approved owner review needs the reference of the owner’s approval');
      if (!owner.required && owner.status !== 'not_required') say(`owner review is not required but its status is ${owner.status}`);
    }
  }
  return problems;
}
