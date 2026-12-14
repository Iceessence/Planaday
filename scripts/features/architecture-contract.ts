// Prompt 2.4.1A11 (OWNER-847–877, SUP-2.4.1A11-20): every feature that is new or changed since the last capability
// baseline declares its shared-architecture dimensions (src/core/registry/sharedContracts.ts). The check is fail-closed:
// a missing declaration, a missing dimension, a `yes` without existing evidence, a `no` without a reason, a `planned`
// answer without an owner batch, a delivered feature stored in a scope that is not built, or a changed feature that does
// not list its dependencies (an empty list says it has none) is a problem. Device availability is `platforms`, which
// every feature already declares.
// `npm run features -- check` runs it with the integration review.

import fs from 'node:fs';
import path from 'node:path';
import { FEATURE_STATUSES, type FeatureDefinition } from '../../src/core/registry/featureRegistry';
import { ARCHITECTURE_DIMENSIONS, SCOPE_CONTRACTS, type ArchitectureDimension } from '../../src/core/registry/sharedContracts';

const DIMENSIONS = Object.keys(ARCHITECTURE_DIMENSIONS) as ArchitectureDimension[];
const SCOPES = new Map(SCOPE_CONTRACTS.map(scope => [scope.id, scope]));

function evidenceExists(root: string, reference: string): boolean {
  const [file, symbol] = reference.split('#');
  const full = path.join(root, file);
  if (!file || !fs.existsSync(full) || !fs.statSync(full).isFile()) return false;
  return !symbol || fs.readFileSync(full, 'utf8').includes(symbol);
}

export function architectureProblems(features: readonly FeatureDefinition[], { changed, root }: { changed: ReadonlySet<string>; root: string }): string[] {
  const problems: string[] = [];
  for (const feature of features) {
    const say = (text: string) => problems.push(`${feature.id}: ${text}`);
    const declaration = feature.architecture;
    if (!declaration) {
      if (changed.has(feature.id)) say('is new or changed since the last baseline and declares no shared architecture (OWNER-847)');
      continue;
    }
    const delivered = FEATURE_STATUSES[feature.status].delivered;
    if (changed.has(feature.id) && !Array.isArray(feature.dependencies)) say('lists no dependencies; give them, or an empty list when it has none');
    for (const dimension of DIMENSIONS) {
      const entry = declaration.dimensions?.[dimension];
      if (!entry) { say(`declares nothing for ${dimension}; say yes, no (not applicable) or planned`); continue; }
      if (entry.applies === 'yes') {
        if (!entry.how?.trim()) say(`${dimension}: a yes needs how it works`);
        if (!entry.evidence?.length) say(`${dimension}: a yes needs evidence (file or file#symbol)`);
        for (const reference of entry.evidence ?? []) if (!evidenceExists(root, reference)) say(`${dimension}: evidence ${reference} does not exist`);
      } else if (entry.applies === 'no') {
        if (!entry.reason?.trim()) say(`${dimension}: not applicable needs a reason`);
      } else if (entry.applies === 'planned') {
        if (!entry.owner?.trim() || !entry.reason?.trim()) say(`${dimension}: planned needs the owner batch and what is not built`);
      } else say(`${dimension}: unknown answer`);
    }
    for (const key of Object.keys(declaration.dimensions ?? {})) if (!DIMENSIONS.includes(key as ArchitectureDimension)) say(`declares an unknown dimension ${key}`);
    const scopes = declaration.scopes ?? [];
    if (new Set(scopes).size !== scopes.length) say('lists a scope twice');
    if ((declaration.dimensions?.scope?.applies === 'no') !== (scopes.length === 0)) say('lists scopes exactly when the scope dimension applies');
    for (const id of scopes) {
      const scope = SCOPES.get(id);
      if (!scope) say(`names an unknown scope ${id}`);
      else if (delivered && scope.status === 'planned') say(`is delivered but stores data in the ${id} scope, which is not built (${scope.owner})`);
    }
  }
  return problems;
}
