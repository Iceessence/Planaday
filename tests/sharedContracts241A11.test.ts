// Prompt 2.4.1A11: the shared architecture contracts (src/core/registry/sharedContracts.ts) checked against the source,
// with the carried-forward guards for DOC-004, P3-07 and P4-01 and the action in-flight contract.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ACTION_SAFETY_RULES, AI_SEND_BOUNDARY, ARCHITECTURE_DIMENSIONS, CANONICAL_ID_REGISTRIES, INTERACTION_CONTRACTS, NAVIGATION_ENTRY_POINTS,
  NEGATIVE_CONTROLS, PRESENTATION_CONTRACTS, PROTECTED_DESTINATIONS, SCOPE_CONTRACTS, SCOPED_SETTING_STORAGE,
} from '../src/core/registry/sharedContracts';
import { PRESENTATION_MODES, selectablePresentationModes } from '../src/core/presentationMode';
import { LIVE_PRESENTATIONS, FEATURE_REGISTRY, type FeatureDefinition } from '../src/core/registry/featureRegistry';
import { BEHAVIOR_CONTRACTS } from '../src/core/registry/behaviorContracts';
import { ADOPTION_STAGES } from '../scripts/features/behavior-tools';
import { SETTINGS_REGISTRY } from '../src/core/registry/settingsRegistry';
import { ACTION_REGISTRY, executeAction, registerGlobalActionHandler, resetActionRequestsForTests } from '../src/core/registry/actionRegistry';
import { WIDGET_REGISTRY } from '../src/core/registry/widgetRegistry';
import { REDESIGN_BATCHES } from '../src/core/registry/redesignCoverage';
import { architectureProblems } from '../scripts/features/architecture-contract';
import { canAccessRecord, isRecordReadOnly, isRecordVisibleForProfile } from '../src/core/recordVisibility';
import { destinationAccess } from '../src/core/navigationAccess';
import type { LifeRecord } from '../src/core/types';

const ROOT = path.resolve(__dirname, '..');
const read = (file: string) => fs.readFileSync(path.join(ROOT, file), 'utf8');
const sourceFiles = (dir: string): string[] => fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap(entry => {
  const rel = `${dir}/${entry.name}`;
  if (entry.isDirectory()) return sourceFiles(rel);
  return /\.(ts|tsx|mjs|js)$/.test(entry.name) ? [rel] : [];
});
const SRC = sourceFiles('src');

describe('shared scope and identity contract (2.4.1A11 §6)', () => {
  it('names every scope once, with a working resolver for each built one and an owner batch for the rest', () => {
    expect(new Set(SCOPE_CONTRACTS.map(s => s.id)).size).toBe(SCOPE_CONTRACTS.length);
    for (const scope of SCOPE_CONTRACTS) {
      if (scope.status === 'planned') {
        expect(scope.resolvers, scope.id).toEqual([]);
        expect(scope.owner, scope.id).toMatch(/^MF[1-5]$/);
      } else {
        expect(scope.resolvers.length, scope.id).toBeGreaterThan(0);
        for (const resolver of scope.resolvers) {
          const [file, symbol] = resolver.split('#');
          expect(read(file), resolver).toContain(symbol);
        }
      }
      if (scope.status === 'partial') expect(scope.owner && scope.remaining, scope.id).toBeTruthy();
    }
    expect(SCOPE_CONTRACTS.filter(s => s.status === 'planned').map(s => s.id).sort()).toEqual(['environment', 'organization']);
  });

  const record = (patch: Partial<LifeRecord>) => ({ id: 'rec_synthetic', type: 'task', title: 'Synthetic', workspaceId: 'ws_a', ...patch }) as LifeRecord;
  const viewer = { activeWorkspaceId: 'ws_a', activeProfileId: 'all', signedInUserId: 'usr_a' };

  it('refuses another workspace, another account and another profile’s private record, and needs an account for shares', () => {
    expect(canAccessRecord(record({}), viewer)).toBe(true);
    expect(canAccessRecord(record({ workspaceId: 'ws_b' }), viewer)).toBe(false);
    expect(canAccessRecord(record({ ownerUserId: 'usr_b' }), viewer)).toBe(false);
    expect(canAccessRecord(record({ sharePermission: 'read', workspaceId: 'ws_b' }), viewer)).toBe(true);
    expect(canAccessRecord(record({ sharePermission: 'read' }), { ...viewer, signedInUserId: null as never })).toBe(false);
    expect(isRecordReadOnly(record({ sharePermission: 'read' }))).toBe(true);
    expect(isRecordVisibleForProfile(record({ ownerProfileId: 'prof_b' }), 'prof_a')).toBe(false);
    expect(isRecordVisibleForProfile(record({ ownerProfileId: 'prof_b', sharedWithProfileIds: ['prof_a'] }), 'prof_a')).toBe(true);
    expect(isRecordVisibleForProfile(record({ ownerProfileId: 'prof_b' }), 'all')).toBe(true);
  });

  it('declares no workspace or profile setting until scoped storage exists, so no label promises an isolation that is not built', () => {
    for (const scope of ['workspace', 'profile'] as const) {
      expect(SCOPED_SETTING_STORAGE[scope]).toEqual({ status: 'planned', owner: 'MF2' });
      expect(SETTINGS_REGISTRY.filter(setting => setting.scope === scope).map(setting => setting.id), scope).toEqual([]);
    }
    for (const id of ['chores.defaults.recurrence', 'chores.defaults.recurrenceUnit', 'chores.defaults.snoozeValue', 'chores.defaults.snoozeUnit']) {
      expect(SETTINGS_REGISTRY.find(setting => setting.id === id)?.scope, id).toBe('installation');
    }
  });

  it('labels the mobile bar choice by what it does: settings travel in backups and do not sync', () => {
    const settingsView = read('src/components/Settings/SettingsView.tsx');
    expect(settingsView).toContain('Included in Backups');
    // The release notes name the former label on purpose; no control or Help text may use it.
    expect(SRC.filter(file => file !== 'src/data/changelog.ts' && read(file).includes('Synced Across Devices'))).toEqual([]);
  });
});

describe('canonical identifiers (2.4.1A11 §7, AL-001)', () => {
  it('has one registry per kind of identifier, and IDs are unique within each', () => {
    for (const registry of CANONICAL_ID_REGISTRIES) expect(read(registry.file), registry.kind).toContain(registry.symbol);
    for (const [kind, ids] of Object.entries({
      feature: FEATURE_REGISTRY.map(f => f.id), setting: SETTINGS_REGISTRY.map(s => s.id), action: ACTION_REGISTRY.map(a => a.id),
      widget: WIDGET_REGISTRY.map(w => w.id), contract: BEHAVIOR_CONTRACTS.map(c => c.id),
    })) expect(new Set(ids).size, kind).toBe(ids.length);
  });

  it('keeps build-time contracts out of the application', () => {
    const importers = SRC.filter(file => !file.startsWith('src/core/registry/') && /from '[^']*registry\/(sharedContracts|behaviorContracts)'/.test(read(file)));
    expect(importers).toEqual([]);
    // The build-time feature registry may name its types; no file imports a value from the contracts.
    expect(SRC.filter(file => /import (?!type )[^;]*from '[^']*sharedContracts'/.test(read(file)))).toEqual([]);
    expect(SRC.filter(file => /from '[^']*sharedContracts'/.test(read(file)))).toEqual(['src/core/registry/featureRegistry.ts']);
  });
});

describe('navigation entry points (2.4.1A11 §7, AL-004)', () => {
  it('every listed entry point still uses the check it is recorded with, and the pending ones are the NAV-02 routes', () => {
    for (const entry of NAVIGATION_ENTRY_POINTS) expect(read(entry.file), entry.id).toContain(entry.check);
    expect(NAVIGATION_ENTRY_POINTS.filter(entry => entry.obeysModuleSwitch === 'pending').map(entry => entry.id)).toEqual(['widgets_and_record_links', 'address', 'in_module_links', 'automation', 'back']);
    expect(read('src/App.tsx')).toContain('`#view/<id>` opens any registered destination directly');
  });

  it('no module switch can turn off Home, Settings, Trash or the Guide', () => {
    const allOff = Object.fromEntries(['notes', 'tasks', 'calendar', 'ai', 'music', 'time', 'kitchen'].map(id => [id, false]));
    for (const view of PROTECTED_DESTINATIONS) expect(destinationAccess({ enabledModules: allOff as never }, view).open, view).toBe(true);
  });
});

describe('action safety (2.4.1A11 §9) [contract:actions.execution.singleRun]', () => {
  const base = { settings: { enabledModules: {} as never, signedInUserId: null, signedInRole: null }, online: true, setActiveView: () => undefined };
  afterEach(() => resetActionRequestsForTests());

  it('refuses a second request while the first runs, then runs again once it finishes [contract:actions.execution.singleRun:behavior,workflow]', async () => {
    let runs = 0;
    let finish!: () => void;
    registerGlobalActionHandler('music.playPause', () => { runs += 1; return new Promise<void>(done => { finish = done; }); });
    const first = executeAction('music.playPause', base);
    const second = await executeAction('music.playPause', base);
    expect(second).toEqual({ ok: false, reason: 'Already running.' });
    expect(runs).toBe(1);
    finish();
    expect(await first).toEqual({ ok: true });
    const third = executeAction('music.playPause', base);
    finish();
    expect(await third).toEqual({ ok: true });
    expect(runs).toBe(2);
  });

  it('releases the action after a failing run [contract:actions.execution.singleRun:recovery]', async () => {
    let runs = 0;
    registerGlobalActionHandler('music.playPause', async () => { runs += 1; if (runs === 1) throw new Error('synthetic failure'); });
    await expect(executeAction('music.playPause', base)).rejects.toThrow('synthetic failure');
    expect(await executeAction('music.playPause', base)).toEqual({ ok: true });
    expect(runs).toBe(2);
  });

  it('records each safety rule with the contract or test that enforces it', () => {
    const contracts = new Set(BEHAVIOR_CONTRACTS.map(c => c.id));
    for (const rule of ACTION_SAFETY_RULES) {
      if (rule.enforcedBy.startsWith('tests/')) expect(fs.existsSync(path.join(ROOT, rule.enforcedBy)), rule.id).toBe(true);
      else expect(contracts.has(rule.enforcedBy), rule.id).toBe(true);
    }
  });

  it('uses no native browser dialog anywhere in the application (P3-07, P4-01)', () => {
    const native = /\b(?:window|globalThis|self)\.(?:confirm|alert|prompt)\s*\(/;
    expect(SRC.filter(file => native.test(read(file)))).toEqual([]);
  });
});

describe('AI send boundary (2.4.1A11 §8)', () => {
  it('sends to AI endpoints from the AI client only, through the shared decision', () => {
    const wirePaths = /\/api\/generate|\/api\/chat\b|\/chat\/completions|\/api\/tags/;
    expect(SRC.filter(file => wirePaths.test(read(file)))).toEqual([AI_SEND_BOUNDARY.file]);
    expect(SRC.filter(file => /fetch\([^)]*aiEndpoint/.test(read(file)))).toEqual([]);
    const client = read(AI_SEND_BOUNDARY.file);
    const body = (name: string) => client.slice(client.indexOf(`export async function ${name}(`), client.indexOf('\nexport ', client.indexOf(`export async function ${name}(`) + 10));
    for (const name of AI_SEND_BOUNDARY.personalText) expect(body(name), name).toContain(AI_SEND_BOUNDARY.decision);
    for (const name of AI_SEND_BOUNDARY.connectionTests) expect(body(name), name).toContain(AI_SEND_BOUNDARY.endpointRule);
  });
});

describe('presentation contract (2.4.1A11 §10, AL-001)', () => {
  it('records nine presentations: five delivered, two reserved ids and two future ones with no runtime id', () => {
    expect(PRESENTATION_CONTRACTS.map(p => p.id)).toEqual(['phone', 'simple', 'advanced', 'game_menu', 'computer', 'minimalist', 'custom', 'menu_pages', 'zoom_canvas']);
    const runtime = new Map(PRESENTATION_MODES.map(mode => [mode.id as string, mode.status]));
    for (const p of PRESENTATION_CONTRACTS) {
      expect(runtime.has(p.id), p.id).toBe(p.runtimeId);
      if (p.status === 'implemented') expect(runtime.get(p.id), p.id).toBe('delivered');
      else expect(p.owner, p.id).toBeTruthy();
      if (p.status === 'reserved') expect(runtime.get(p.id), p.id).toBe('planned');
    }
    expect(selectablePresentationModes().map(m => m.id).sort()).toEqual([...LIVE_PRESENTATIONS].sort());
  });

  it('adds no Menu Pages or Zoom Canvas code to the application', () => {
    expect(SRC.filter(file => file !== 'src/core/registry/sharedContracts.ts' && /menu_pages|zoom_canvas/.test(read(file)))).toEqual([]);
  });
});

describe('redesign batches carry no release number (DOC-004)', () => {
  it('leaves version assignment to the prompt index', () => {
    for (const batch of Object.values(REDESIGN_BATCHES)) expect(Object.keys(batch).sort()).toEqual(['title', 'views']);
    expect(read('src/core/registry/redesignCoverage.ts')).not.toMatch(/version:\s*'5\./);
    // The feature adoption plan follows the same rule; the generated plan shows no planned release numbers.
    for (const stage of ADOPTION_STAGES) expect(Object.keys(stage).sort()).toEqual(['modules', 'stage', 'title']);
    expect(read('scripts/features/behavior-tools.ts')).not.toMatch(/version:\s*'5\./);
    expect(read('docs/development-program/FEATURE_ADOPTION_PLAN.md')).not.toMatch(/\| 5\.1\.\d+ \||\(5\.1\.\d+\)/);
  });
});

describe('feature architecture declaration (OWNER-847–877, SUP-2.4.1A11-20)', () => {
  const ROOT_DIR = path.resolve(__dirname, '..');
  const declared = FEATURE_REGISTRY.filter(f => f.architecture);
  const changedNow = new Set(['actions.safeExecution', 'navigation.destinationAccess', 'ai.privacyConsent']);
  const withArchitecture = (id: string, change: (a: NonNullable<FeatureDefinition['architecture']>) => unknown) => {
    const feature = structuredClone(FEATURE_REGISTRY.find(f => f.id === id)!) as FeatureDefinition;
    change(feature.architecture as NonNullable<FeatureDefinition['architecture']>);
    return [feature];
  };

  it('every feature changed in this release declares all dimensions with real evidence', () => {
    expect(declared.map(f => f.id).sort()).toEqual([...changedNow].sort());
    for (const feature of declared) expect(Object.keys(feature.architecture!.dimensions).sort()).toEqual(Object.keys(ARCHITECTURE_DIMENSIONS).sort());
    expect(architectureProblems(FEATURE_REGISTRY, { changed: changedNow, root: ROOT_DIR })).toEqual([]);
  });

  it('refuses a new or changed feature without a declaration (fail-closed)', () => {
    const feature = { ...FEATURE_REGISTRY.find(f => f.id === 'ai.privacyConsent')!, architecture: undefined };
    expect(architectureProblems([feature], { changed: new Set([feature.id]), root: ROOT_DIR }).join('\n')).toMatch(/declares no shared architecture/);
    // An unchanged feature declares it when it next changes.
    expect(architectureProblems([feature], { changed: new Set(), root: ROOT_DIR })).toEqual([]);
    // Dependencies are listed explicitly; an empty list says there are none.
    const noDependencies = { ...FEATURE_REGISTRY.find(f => f.id === 'ai.privacyConsent')!, dependencies: undefined };
    expect(architectureProblems([noDependencies], { changed: new Set([noDependencies.id]), root: ROOT_DIR }).join('\n')).toMatch(/lists no dependencies/);
  });

  it('refuses a yes without existing evidence, a no without a reason, a planned answer without an owner and a missing dimension', () => {
    const run = (features: FeatureDefinition[]) => architectureProblems(features, { changed: changedNow, root: ROOT_DIR }).join('\n');
    expect(run(withArchitecture('ai.privacyConsent', a => { (a.dimensions as Record<string, unknown>).scope = { applies: 'yes', how: 'x', evidence: ['src/core/missing.ts'] }; })))
      .toMatch(/evidence src\/core\/missing.ts does not exist/);
    expect(run(withArchitecture('ai.privacyConsent', a => { (a.dimensions as Record<string, unknown>).scope = { applies: 'yes', how: 'x', evidence: ['src/core/aiClient.ts#noSuchSymbol'] }; })))
      .toMatch(/does not exist/);
    expect(run(withArchitecture('ai.privacyConsent', a => { (a.dimensions as Record<string, unknown>).comparison = { applies: 'no', reason: ' ' }; }))).toMatch(/not applicable needs a reason/);
    expect(run(withArchitecture('ai.privacyConsent', a => { (a.dimensions as Record<string, unknown>).environment = { applies: 'planned', owner: '', reason: 'later' }; }))).toMatch(/planned needs the owner/);
    expect(run(withArchitecture('ai.privacyConsent', a => { delete (a.dimensions as Record<string, unknown>).analytics; }))).toMatch(/declares nothing for analytics/);
  });

  it('refuses a delivered feature stored in a scope that is not built, and scopes that disagree with the scope answer', () => {
    const run = (features: FeatureDefinition[]) => architectureProblems(features, { changed: changedNow, root: ROOT_DIR }).join('\n');
    expect(run(withArchitecture('ai.privacyConsent', a => { (a as unknown as { scopes: string[] }).scopes = ['organization']; }))).toMatch(/organization scope, which is not built/);
    expect(run(withArchitecture('ai.privacyConsent', a => { (a as unknown as { scopes: string[] }).scopes = []; }))).toMatch(/lists scopes exactly when/);
  });
});

describe('interaction contracts and representative negative controls (2.4.1A11 Execute)', () => {
  const workflows = JSON.parse(read('release/quality/workflows.json')) as { negativeControls: { id: string }[] };
  const audit = read('scripts/design-audit.mjs');
  const mutants = new Set(BEHAVIOR_CONTRACTS.flatMap(contract => contract.mutants.map(mutant => mutant.id)));
  const resolves = (reference: string) => {
    const [kind, id] = [reference.slice(0, reference.indexOf(':')), reference.slice(reference.indexOf(':') + 1)];
    if (kind === 'design') return audit.includes(`'${id}'`);
    if (kind === 'mutant') return mutants.has(id);
    if (kind === 'control') return workflows.negativeControls.some(control => control.id === id);
    if (kind === 'test') return fs.existsSync(path.join(ROOT, id));
    return false;
  };

  it('every interaction rule names checks that exist, and an unfinished one names the batch that finishes it', () => {
    expect(INTERACTION_CONTRACTS.map(c => c.id)).toEqual(['labels', 'selected_state', 'validation', 'undo', 'trash', 'feedback', 'tokens', 'stacking', 'containers', 'route_recovery']);
    for (const contract of INTERACTION_CONTRACTS) {
      for (const reference of contract.enforcedBy) expect(resolves(reference), `${contract.id}: ${reference}`).toBe(true);
      if (contract.status !== 'planned') expect(contract.enforcedBy.length, contract.id).toBeGreaterThan(0);
      if (contract.status !== 'implemented') expect(contract.remaining?.owner.trim(), contract.id).toBeTruthy();
    }
  });

  it('each of the six representative faults is caught by a check that exists', () => {
    expect(NEGATIVE_CONTROLS.map(c => c.id)).toEqual(['remove_action', 'break_save', 'mislabel_stats', 'bypass_ownership', 'missing_help', 'optional_seeding']);
    for (const control of NEGATIVE_CONTROLS) {
      expect(control.caughtBy.length, control.id).toBeGreaterThan(0);
      for (const reference of control.caughtBy) expect(resolves(reference), `${control.id}: ${reference}`).toBe(true);
    }
    // A reference to a check that does not exist is refused.
    expect(resolves('mutant:no.such.mutant')).toBe(false);
    expect(resolves('control:no-such-control')).toBe(false);
    expect(resolves('design:no.such.rule')).toBe(false);
  });
});
