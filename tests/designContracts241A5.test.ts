// Prompt 2.4.1A5 (Checkpoint AD and rules contract.complete, contract.versioned and presentation.status-honest): every
// routed view has a complete, versioned module design contract, its resolved contract fills every §33.1 field in all
// seven presentations, and no presentation is claimed beyond the redesign ledger. Each check has a negative control
// that feeds a deliberately broken contract and requires the check to report it.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PHONE_MODULE_MATRIX } from '../src/core/phoneModeMatrix';
import { COMPOSITIONS } from '../src/core/layout/designContract';
import { ACTION_REGISTRY } from '../src/core/registry/actionRegistry';
import { DESIGN_RULES } from '../src/core/registry/designRules';
import {
  DESIGN_PRESENTATIONS, PRESENTATION_INTENT, designContractProblems, presentationClaimProblems, resolveAllModuleDesigns, resolveModuleDesign,
  type ResolvedModuleDesign,
} from '../src/core/registry/moduleDesign';
import { DESIGN_CONTRACT_SENTINEL, MODULE_DESIGN_CONTRACTS, type ModuleDesignContract } from '../src/core/registry/moduleDesignContracts';
import { LIVE_MODES, REDESIGN_STATUSES, redesignEntry } from '../src/core/registry/redesignCoverage';
// @ts-expect-error plain ESM module without types
import { compareDesign } from '../scripts/policy/capability-gate.mjs';

const VIEWS = Object.keys(PHONE_MODULE_MATRIX);
const CONTEXT = { views: VIEWS, actions: ACTION_REGISTRY.map(action => ({ id: action.id, view: action.view })), compositions: COMPOSITIONS.map(entry => entry.id) };
const ROOT = path.resolve(__dirname, '..');
const read = (file: string) => readFileSync(path.join(ROOT, file), 'utf8');
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const tasks = () => clone(MODULE_DESIGN_CONTRACTS.find(entry => entry.view === 'tasks')!);
const withChanged = (change: (contract: ModuleDesignContract) => void) => {
  const list = clone(MODULE_DESIGN_CONTRACTS) as ModuleDesignContract[];
  change(list.find(entry => entry.view === 'tasks')!);
  return designContractProblems(list, CONTEXT);
};

describe('module design contracts (2.4.1A5 Checkpoint AD)', () => {
  it('covers every routed view exactly once, with no problems', () => {
    expect(VIEWS).toHaveLength(62);
    expect(MODULE_DESIGN_CONTRACTS).toHaveLength(62);
    expect(designContractProblems(MODULE_DESIGN_CONTRACTS, CONTEXT)).toEqual([]);
  });

  it('names a registered primary action in the module’s own view, or says why there is none', () => {
    const withAction = MODULE_DESIGN_CONTRACTS.filter(entry => entry.primaryAction.action);
    expect(withAction.length).toBeGreaterThanOrEqual(45);
    for (const contract of MODULE_DESIGN_CONTRACTS) {
      if (contract.primaryAction.action) expect(ACTION_REGISTRY.find(action => action.id === contract.primaryAction.action)?.view, contract.id).toBe(contract.view);
      else expect(contract.primaryAction.reason?.length ?? 0, contract.id).toBeGreaterThan(10);
    }
  });

  it('links every contract to its accepted storyboard', () => {
    const storyboards = read('docs/development-program/REDESIGN_DIRECTIONS.md');
    for (const view of VIEWS) expect(storyboards, view).toContain(`### \`${view}\`:`);
  });

  it('resolves every §33.1 field in all seven presentations', () => {
    const designs = resolveAllModuleDesigns();
    expect(designs).toHaveLength(62);
    expect(DESIGN_PRESENTATIONS).toEqual(['simple', 'advanced', 'phone', 'game_menu', 'computer', 'minimalist', 'custom']);
    expect(presentationClaimProblems(designs)).toEqual([]);
    const today = resolveModuleDesign('today');
    expect(today.presentations.phone.primaryActionLocation).toMatch(/^Quick capture: /);
    expect(today.persistentConfiguration).toMatch(/Settings Center/);
    expect(today.presentations.computer.responsive).toMatch(/^Narrow: .+ Wide: /);
  });

  it('never presents Minimalist or Custom as delivered', () => {
    expect(PRESENTATION_INTENT.minimalist.delivered).toBe(false);
    expect(PRESENTATION_INTENT.custom.delivered).toBe(false);
    for (const design of resolveAllModuleDesigns()) {
      for (const future of ['minimalist', 'custom'] as const) {
        expect(design.presentations[future].status, design.contract.id).toBe('planned');
        expect(design.presentations[future].redesigned).toBe(false);
      }
    }
  });

  it('takes redesign status only from the redesign ledger', () => {
    for (const design of resolveAllModuleDesigns()) {
      for (const mode of LIVE_MODES) {
        const ledger = redesignEntry(design.contract.view, mode);
        expect(design.presentations[mode].status).toBe(ledger.status);
        expect(design.presentations[mode].redesigned).toBe(REDESIGN_STATUSES[ledger.status].complete);
      }
    }
  });

  it('keeps the contracts out of the application', () => {
    // The sentinel is development data; the production bundle check (verify-production-bundle.mjs) refuses a chunk
    // that carries it, and nothing under src/ outside the registry and its resolver imports the contracts.
    expect(read('scripts/verify-production-bundle.mjs')).toContain('planaday-module-design-contracts-v1');
    expect(DESIGN_CONTRACT_SENTINEL).toBe('planaday-module-design-contracts-v1');
  });

  it('gives every design rule a negative control and an enforcement', () => {
    expect(new Set(DESIGN_RULES.map(rule => rule.id)).size).toBe(DESIGN_RULES.length);
    for (const rule of DESIGN_RULES) {
      expect(['gate', 'ratchet', 'review'], rule.id).toContain(rule.enforcement);
      expect(rule.negativeControl, rule.id).toMatch(/^(audit:[a-z.-]+|tests\/[A-Za-z0-9]+\.test\.ts)$/);
      if (rule.negativeControl.startsWith('audit:')) expect(rule.negativeControl, rule.id).toBe(`audit:${rule.id}`);
    }
  });
});

describe('negative controls: broken contracts are reported (2.4.1A5)', () => {
  it('a missing contract', () => {
    expect(designContractProblems(MODULE_DESIGN_CONTRACTS.filter(entry => entry.view !== 'habits'), CONTEXT)).toContain('habits: no design contract');
  });
  it('a duplicate contract and one for an unrouted view', () => {
    const extra = { ...tasks(), view: 'not_a_view', id: 'design.not_a_view' } as unknown as ModuleDesignContract;
    const problems = designContractProblems([...MODULE_DESIGN_CONTRACTS, tasks(), extra], CONTEXT);
    expect(problems).toContain('tasks: 2 design contracts');
    expect(problems).toContain('not_a_view: a design contract for a view that is not routed');
  });
  it('an unregistered or misplaced primary action, and a missing reason', () => {
    expect(withChanged(c => { c.primaryAction = { action: 'tasks.doesNotExist', label: 'Do it' }; })).toContain('design.tasks: the primary action tasks.doesNotExist is not registered');
    expect(withChanged(c => { c.primaryAction = { action: 'notes.create', label: 'New note' }; })).toContain('design.tasks: the primary action notes.create acts in notes, not tasks');
    expect(withChanged(c => { c.primaryAction = { action: null, label: 'None' }; })).toContain('design.tasks: a module without a primary action must say why');
  });
  it('an unknown composition (an unsupported layout claim)', () => {
    expect(withChanged(c => { (c as { composition: string }).composition = 'floating_cloud'; })).toContain('design.tasks: unknown composition floating_cloud');
  });
  it('a contract that claims a redesign status of its own', () => {
    expect(withChanged(c => { (c as unknown as Record<string, unknown>).status = 'verified'; })).toContain('design.tasks: a contract may not claim a redesign status (the redesign ledger owns it)');
  });
  it('a version without history, and a history that does not increase', () => {
    expect(withChanged(c => { c.version = 2; })).toContain('design.tasks: the history does not end at version 2');
    expect(withChanged(c => { c.version = 1; c.history = [{ version: 1, release: '5.1.13', change: 'a' }, { version: 1, release: '5.1.14', change: 'b' }]; })).toContain('design.tasks: the history versions do not increase');
  });
  it('refuses to discard or rewrite the published history when a contract version advances', () => {
    const before = { designContracts: [{ id: 'design.tasks', version: 1, digest: 'original', history: ['first'] }] };
    const change = (history: string[]) => ({ designContracts: [{ id: 'design.tasks', version: 2, digest: 'changed', history }] });
    expect(compareDesign(before, change(['first', 'second'])).failures).toEqual([]);
    expect(compareDesign(before, change(['second'])).failures).toContain('baseline: the design contract design.tasks removed or rewrote its history');
    expect(compareDesign(before, change(['edited-first', 'second'])).failures).toContain('baseline: the design contract design.tasks removed or rewrote its history');
  });
  it('an empty purpose, workflows or hierarchy', () => {
    const problems = withChanged(c => { c.purpose = ' '; c.primaryWorkflows = []; c.hierarchy = []; });
    expect(problems).toEqual(expect.arrayContaining(['design.tasks: no purpose', 'design.tasks: no primary workflows', 'design.tasks: no hierarchy']));
  });
  it('Minimalist marked as delivered, a status beyond the ledger, and an empty resolved field', () => {
    const designs = clone(resolveAllModuleDesigns()) as ResolvedModuleDesign[];
    const today = designs.find(design => design.contract.view === 'today')!;
    (today.presentations.minimalist as { status: string }).status = 'verified';
    const phoneLedger = redesignEntry('today', 'phone');
    const claimed = Object.entries(REDESIGN_STATUSES).find(([id, value]) => value.complete && id !== phoneLedger.status)![0];
    (today.presentations.phone as { status: string }).status = claimed;
    today.presentations.phone.redesigned = true;
    today.presentations.computer.accessibility = '';
    const problems = presentationClaimProblems(designs);
    expect(problems).toContain('design.today in minimalist: claimed before its presentation is delivered');
    expect(problems).toContain(`design.today in phone: status ${claimed} differs from the redesign ledger (${phoneLedger.status})`);
    expect(problems).toContain('design.today in computer: no accessibility');
    if (!REDESIGN_STATUSES[phoneLedger.status].complete) expect(problems).toContain('design.today in phone: called redesigned without a complete ledger entry');
  });
});
