// Prompt 2.4.1A4 (Checkpoints O and AJ): parts added by an update, placement contracts at real container sizes, and
// the reconciliation foundation for custom layouts, with representative fixtures.
//
// In 5.1.11 a part added to a module screen appeared on every customized screen that showed its tier, wherever its
// default placement was (a header or toolbar included). The tests marked "5.1.11" fail when that is put back (mutant
// `layouts.restore5111.newPartsAppear`, behaviorContracts.ts).
//
// Behavioral contracts: [contract:layouts.newParts.discovery] [contract:layouts.placement.contracts]
// [contract:layouts.customReconciliation]
import { describe, expect, it } from 'vitest';
import {
  CONTAINER_CAPACITY, CUSTOM_LAYOUT_FORMAT, CUSTOM_LAYOUT_LIMITS, reconcileCustomLayout, validateCustomLayout,
  type ComponentSpec, type CustomLayout, type LayoutNode,
} from '../src/core/layout/customLayoutReconciliation';
import { type ModuleCustomization, type PlacementId } from '../src/core/layout/layoutPrefs';
import {
  actionContract, canPlace, CONTAINER_KINDS, PLACEMENT_CONTAINERS, resolvePlacement, RESPONSIVE_SIZES, surfaceContract, TEXT_SCALES,
  TOUCH_TARGET, widgetContract, type PlacementContract,
} from '../src/core/layout/placementContracts';
import {
  elementPlacement, isElementVisible, MODULE_SURFACES, planNewParts, settleNewParts, SURFACE_BASELINE, surfaceForModule,
  type SurfaceElement,
} from '../src/core/registry/moduleSurfaces';
import { ACTION_REGISTRY } from '../src/core/registry/actionRegistry';
import { WIDGET_REGISTRY } from '../src/core/registry/widgetRegistry';
import type { StableIdTables } from '../src/core/layout/stableIds';

const PRIMARY: readonly PlacementId[] = (Object.keys(PLACEMENT_CONTAINERS) as PlacementId[]).filter(id => PLACEMENT_CONTAINERS[id].primary);

/** Two parts a later release adds to Today, as a fixture (the registry itself is unchanged). */
const ADDED_ACTION: SurfaceElement = { id: 'today.action.fromTheFuture', module: 'today', kind: 'action', label: 'Future action', description: 'Added later.', tier: 'primary', placements: ['header', 'overflowMenu'], action: 'today.quickAdd', modes: ['phone'], since: '5.1.13' };
const ADDED_SECTION: SurfaceElement = { id: 'today.section.fromTheFuture', module: 'today', kind: 'section', label: 'Future section', description: 'Added later.', tier: 'recommended', placements: ['inline'], modes: ['phone'], since: '5.1.13' };
const WITH_ADDED = [...MODULE_SURFACES, ADDED_ACTION, ADDED_SECTION];

describe('[contract:layouts.newParts.discovery] parts added by an update never rearrange a customized screen', () => {
  it('the 5.1.12 baseline is frozen: every part without `since` is in it, every later part declares `since` [contract:layouts.newParts.discovery:validation]', () => {
    for (const element of MODULE_SURFACES) {
      if (SURFACE_BASELINE.has(element.id)) continue;
      expect(element.since, `${element.id} was added after 5.1.12 and must say when`).toMatch(/^\d+\.\d+\.\d+$/);
    }
    for (const id of SURFACE_BASELINE) expect(MODULE_SURFACES.some(element => element.id === id), `${id} is in the baseline`).toBe(true);
  });

  it('a screen nobody customized follows Planaday\'s design; nothing is "new" there', () => {
    expect(planNewParts('today', {}, 'discover', WITH_ADDED)).toEqual([]);
    expect(planNewParts('today', { known: ['today.section.summary'] }, 'discover', WITH_ADDED)).toEqual([]);
  });

  it('5.1.11: "discover" puts a new part in the screen\'s menu or lists it, never in a primary place [contract:layouts.newParts.discovery:presentation]', () => {
    const custom: ModuleCustomization = { preset: 'power' };
    const parts = planNewParts('today', custom, 'discover', WITH_ADDED);
    expect(parts.map(part => [part.element.id, part.outcome, part.visible, part.placement])).toEqual([
      ['today.action.fromTheFuture', 'menu', true, 'overflowMenu'],
      ['today.section.fromTheFuture', 'listed', false, 'inline'],
    ]);
    for (const part of parts) expect(part.visible && PRIMARY.includes(part.placement)).toBe(false);
  });

  it('"manual" and "hidden" show nothing; a decision the person made is never re-planned [contract:layouts.newParts.discovery:behavior]', () => {
    for (const policy of ['manual', 'hidden'] as const) {
      const parts = planNewParts('today', { preset: 'power' }, policy, WITH_ADDED);
      expect(parts.every(part => !part.visible)).toBe(true);
      expect(parts[0].outcome).toBe(policy === 'manual' ? 'listed' : 'hidden');
    }
    expect(planNewParts('today', { preset: 'power', hide: [ADDED_ACTION.id] }, 'discover', WITH_ADDED).map(part => part.element.id)).toEqual([ADDED_SECTION.id]);
    const seen = [...surfaceForModule('today').map(element => element.id), ADDED_ACTION.id, ADDED_SECTION.id];
    expect(planNewParts('today', { preset: 'power', known: seen }, 'discover', WITH_ADDED)).toEqual([]);
    // A `known` list is complete: a part missing from it is new, even one from 5.1.12.
    expect(planNewParts('today', { preset: 'power', known: seen.filter(id => id !== 'today.section.notes') }, 'discover', WITH_ADDED).map(part => part.element.id)).toEqual(['today.section.notes']);
  });

  it('"recommended" places a part only where the preset shows it and its container has room; otherwise discovery [contract:layouts.newParts.discovery:presentation]', () => {
    const placed = planNewParts('today', { preset: 'power' }, 'recommended', WITH_ADDED);
    expect(placed.find(part => part.element.id === ADDED_SECTION.id)).toMatchObject({ outcome: 'placed', visible: true, placement: 'inline' });
    // The header holds 3; when the person filled it, the new action goes to the menu instead.
    const full: ModuleCustomization = { preset: 'power', placement: { 'today.action.calendar': 'header', 'today.action.plannedActual': 'header' } };
    const action = planNewParts('today', full, 'recommended', WITH_ADDED).find(part => part.element.id === ADDED_ACTION.id)!;
    expect(action).toMatchObject({ outcome: 'menu', placement: 'overflowMenu' });
    expect(action.note).toMatch(/no room/);
    // A tier the preset does not show is listed, not placed.
    expect(planNewParts('today', { preset: 'clean' }, 'recommended', WITH_ADDED).find(part => part.element.id === ADDED_SECTION.id)).toMatchObject({ outcome: 'listed', visible: false });
  });

  it('saving a customized screen writes every outcome and records the parts as seen, so the screen does not change [contract:layouts.newParts.discovery:persistence]', () => {
    const ids = surfaceForModule('today').map(element => element.id);
    for (const policy of ['discover', 'manual', 'hidden', 'recommended'] as const) {
      const custom: ModuleCustomization = { preset: 'compact', known: ids.filter(id => id !== 'today.section.freeTime' && id !== 'today.action.calendar') };
      const saved = settleNewParts('today', custom, policy);
      for (const element of surfaceForModule('today')) {
        expect(isElementVisible(element, saved, policy), `${policy} ${element.id}`).toBe(isElementVisible(element, custom, policy));
        expect(elementPlacement(element, saved, policy)).toBe(elementPlacement(element, custom, policy));
      }
      expect(saved.known).toEqual(expect.arrayContaining(ids));
      expect(settleNewParts('today', saved, policy)).toEqual(saved);
    }
    expect(settleNewParts('today', {}, 'discover')).toEqual({});
  });
});

// ---------------------------------------------------------------------------------------------------------------

function checkContract(contract: PlacementContract) {
  expect(contract.containers.length, contract.id).toBeGreaterThan(0);
  expect(contract.accessibility.name).toBe(true);
  expect(contract.accessibility.minTarget).toBeGreaterThanOrEqual(TOUCH_TARGET);
  expect(contract.minWidth).toBeLessThanOrEqual(contract.preferred.width);
  expect(contract.minHeight).toBeLessThanOrEqual(contract.preferred.height);
  if (contract.max) {
    expect(contract.preferred.width).toBeLessThanOrEqual(contract.max.width);
    expect(contract.preferred.height).toBeLessThanOrEqual(contract.max.height);
  }
  for (const kind of contract.containers) expect(CONTAINER_KINDS.some(item => item.id === kind)).toBe(true);
}

describe('[contract:layouts.placement.contracts] placement contracts at real container sizes', () => {
  it('every registered action, widget and screen part has a valid contract [contract:layouts.placement.contracts:validation]', () => {
    for (const action of ACTION_REGISTRY) checkContract(actionContract(action));
    for (const widget of WIDGET_REGISTRY) checkContract(widgetContract(widget));
    for (const element of MODULE_SURFACES) {
      const contract = surfaceContract(element);
      checkContract(contract);
      if (element.action) expect(contract.dependsOn).toEqual([element.action]);
    }
  });

  it('judges by the container\'s own width, not the window\'s [contract:layouts.placement.contracts:presentation]', () => {
    const section = surfaceContract(MODULE_SURFACES.find(element => element.kind === 'section')!);
    expect(canPlace(section, { kind: 'panel', width: 1200 }).ok).toBe(true);
    expect(canPlace(section, { kind: 'panel', width: 200 })).toMatchObject({ ok: false, fallback: 'secondary_page' });
    // 150% and 200% text need more room.
    expect(canPlace(section, { kind: 'panel', width: 400, textScale: 1 }).ok).toBe(true);
    expect(canPlace(section, { kind: 'panel', width: 400, textScale: 1.5 }).ok).toBe(false);
    expect(canPlace(actionContract({ id: 'x', placements: ['header'] }), { kind: 'toolbar', width: 400, occupied: 3, capacity: 3 })).toMatchObject({ ok: false, reason: 'The container is full.' });
  });

  it('at every responsive size and text size each part fits or falls back to its menu or page, never to something generic [contract:layouts.placement.contracts:accessibility]', () => {
    let fallbacks = 0;
    for (const size of RESPONSIVE_SIZES) {
      for (const textScale of TEXT_SCALES) {
        for (const element of MODULE_SURFACES) {
          const contract = surfaceContract(element);
          for (const requested of element.placements) {
            // The container is measured: a module screen, minus 32 px of padding, inside the window.
            const result = resolvePlacement(contract, requested, { width: size.width - 32, textScale });
            if (result.placement === requested && !result.fallback) continue;
            fallbacks += 1;
            expect(result.reason, `${element.id} at ${size.id} ${textScale}x`).toBeTruthy();
            expect(['overflowMenu', 'secondaryPage', requested]).toContain(result.placement);
            expect(['overflow_menu', 'secondary_page', 'sheet', 'discovery']).toContain(result.fallback);
          }
        }
      }
    }
    // The smallest phone at 200% text cannot hold a 280 px section inline; it falls back rather than overflowing.
    expect(fallbacks).toBeGreaterThan(0);
    const small = RESPONSIVE_SIZES.find(size => size.id === 'small_phone')!;
    const section = surfaceContract(MODULE_SURFACES.find(element => element.kind === 'section')!);
    expect(resolvePlacement(section, 'inline', { width: small.width - 32, textScale: 2 })).toMatchObject({ placement: 'secondaryPage', fallback: 'secondary_page' });
    expect(resolvePlacement(section, 'inline', { width: 1920 - 32, textScale: 2 })).toEqual({ placement: 'inline' });
  });

  it('covers every container kind the custom layout editor needs, with capacities for automatic placement', () => {
    expect(CONTAINER_KINDS.map(kind => kind.id).sort()).toEqual(Object.keys(CONTAINER_CAPACITY).sort());
    expect(CONTAINER_KINDS.find(kind => kind.id === 'toolbar')!.nests).toBe(false);
    expect(CONTAINER_KINDS.find(kind => kind.id === 'nested_menu')!.nests).toBe(true);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Custom layouts (the Prompt 2.6 editor will build them; these fixtures prove the foundation)

const contract = (id: string, kind: 'action' | 'widget' | 'section' = 'action'): PlacementContract => ({
  id, kind, containers: ['row', 'toolbar', 'panel', 'column', 'dropdown'], minWidth: 44, minHeight: 44, preferred: { width: 96, height: 44 },
  orientation: 'any', resizable: false, dependsOn: [], context: {}, accessibility: { name: true, focusable: true, minTarget: 44 }, fallback: 'discovery',
});

const SPECS: ComponentSpec[] = [
  { id: 'music.queue', since: '5.0.0', contract: contract('music.queue', 'section'), configVersion: 2, migrateConfig: (config, from) => (from === 1 ? { ...config, sort: config.order ?? 'added', order: undefined } : null) },
  { id: 'music.transport', since: '5.0.0', contract: contract('music.transport') },
  { id: 'updates.cancelInstall', since: '5.1.9', contract: contract('updates.cancelInstall'), mandatory: true },
  { id: 'admin.members', since: '5.1.0', contract: contract('admin.members'), requires: 'workspace.admin' },
  { id: 'music.lyrics', since: '5.1.13', contract: contract('music.lyrics'), recommended: 'toolbar' },
  { id: 'music.visualizer', since: '5.1.13', contract: contract('music.visualizer', 'section') },
];

const TABLES: StableIdTables = {
  aliases: [{ kind: 'component', from: 'music.playQueue', to: 'music.queue', since: '5.1.12', reason: 'Renamed' }],
  retirements: [{ kind: 'component', id: 'music.equalizerOld', since: '5.1.12', reason: 'Replaced by the system equalizer.', fallback: 'A note that links to the system equalizer.', replacement: 'music.transport' }],
};

function fixture(): CustomLayout {
  const desktop: LayoutNode = {
    id: 'root', type: 'container', container: 'row', children: [
      { id: 'side', type: 'container', container: 'sidebar', size: { width: 320 }, children: [
        { id: 'q', type: 'component', component: 'music.playQueue', config: { order: 'title' }, configVersion: 1, size: { width: 300, height: 600 } },
        { id: 'eq', type: 'component', component: 'music.equalizerOld' },
      ] },
      { id: 'tools', type: 'container', container: 'toolbar', size: { width: 900 }, children: [
        { id: 't', type: 'component', component: 'music.transport' },
        { id: 'menu', type: 'container', container: 'dropdown', children: [
          { id: 'sub', type: 'container', container: 'nested_menu', children: [{ id: 'x', type: 'component', component: 'from.a.newer.version', futureProp: 1 }] },
        ] },
      ] },
      { id: 'cancel', type: 'component', component: 'updates.cancelInstall', hidden: true },
      { id: 'adm', type: 'component', component: 'admin.members' },
    ],
  };
  const phone: LayoutNode = { id: 'root', type: 'container', container: 'column', children: [{ id: 't', type: 'component', component: 'music.transport' }] };
  return {
    format: CUSTOM_LAYOUT_FORMAT, version: 1, id: 'music-desk', name: 'Music desk', appliesTo: { kind: 'module', module: 'music' },
    variants: { desktop, phone }, discovery: [], hiddenUntilEnabled: [],
    known: ['music.playQueue', 'music.transport', 'updates.cancelInstall', 'admin.members', 'music.equalizerOld'], futureTopLevel: { keep: true },
  };
}

describe('[contract:layouts.customReconciliation] custom layouts survive renames, retirements, new parts and newer files', () => {
  it('renames keep the node and its place; configuration migrates only when its version rose [contract:layouts.customReconciliation:migration]', () => {
    const { saved, report, changed } = reconcileCustomLayout(fixture(), { specs: SPECS, tables: TABLES });
    const queue = saved.variants.desktop.children![0].children![0];
    expect(queue).toMatchObject({ id: 'q', component: 'music.queue', previousComponent: 'music.playQueue', configVersion: 2, config: { sort: 'title' }, size: { width: 300, height: 600 } });
    expect(report.renamed).toEqual([{ node: 'q', from: 'music.playQueue', to: 'music.queue' }]);
    expect(report.migrated).toEqual([{ node: 'q', component: 'music.queue', from: 1, to: 2 }]);
    expect(changed).toBe(true);
  });

  it('retired, unknown and unauthorized parts render a fallback, and the fallback is never saved [contract:layouts.customReconciliation:recovery]', () => {
    const original = fixture();
    const { saved, rendered, report } = reconcileCustomLayout(original, { specs: SPECS, tables: TABLES, authorized: () => false });
    expect(report.retired).toEqual([{ node: 'eq', component: 'music.equalizerOld', fallback: 'A note that links to the system equalizer.' }]);
    expect(report.unknown).toEqual([{ node: 'x', component: 'from.a.newer.version' }]);
    expect(report.unauthorized).toEqual([{ node: 'adm', component: 'admin.members' }]);
    expect(rendered.notes.eq).toMatchObject({ replacement: 'music.transport' });
    expect(rendered.notes.x.fallback).toMatch(/placeholder/);
    expect(rendered.notes.adm.fallback).toMatch(/cannot grant access/);
    // Saved keeps the original nodes, including the newer version's property and the nested menu structure.
    const sub = saved.variants.desktop.children![1].children![1].children![0];
    expect(sub.children![0]).toEqual({ id: 'x', type: 'component', component: 'from.a.newer.version', futureProp: 1 });
    expect(saved.variants.desktop.children![0].children![1]).toEqual(original.variants.desktop.children![0].children![1]);
    expect(saved.futureTopLevel).toEqual({ keep: true });
    expect((saved as unknown as { notes?: unknown }).notes).toBeUndefined();
  });

  it('a mandatory control is always rendered, even when a layout hid or lacks it, without changing the saved layout [contract:layouts.customReconciliation:permission]', () => {
    const { saved, rendered, report } = reconcileCustomLayout(fixture(), { specs: SPECS, tables: TABLES });
    expect(report.mandatory).toEqual([{ component: 'updates.cancelInstall', variant: 'desktop' }, { component: 'updates.cancelInstall', variant: 'phone' }]);
    for (const variant of ['desktop', 'phone']) {
      const area = rendered.variants[variant].children!.find(node => node.id === '__mandatory')!;
      expect(area.children!.map(node => node.component)).toEqual(['updates.cancelInstall']);
      expect(saved.variants[variant].children!.some(node => node.id === '__mandatory')).toBe(false);
    }
    expect(saved.variants.desktop.children!.find(node => node.id === 'cancel')!.hidden).toBe(true);
  });

  it('new components follow the policy: discovery by default, recommended placement only when permitted and it fits [contract:layouts.customReconciliation:presentation]', () => {
    const discover = reconcileCustomLayout(fixture(), { specs: SPECS, tables: TABLES });
    expect(discover.report.discovered).toEqual(['music.lyrics', 'music.visualizer']);
    expect(discover.saved.discovery).toEqual(['music.lyrics', 'music.visualizer']);
    expect(discover.report.placed).toEqual([]);
    // "Recommended" without the person's permission still only discovers.
    expect(reconcileCustomLayout(fixture(), { specs: SPECS, tables: TABLES, policy: 'recommended' }).report.placed).toEqual([]);
    const placed = reconcileCustomLayout(fixture(), { specs: SPECS, tables: TABLES, policy: 'recommended', permitted: true });
    expect(placed.report.placed).toEqual([{ component: 'music.lyrics', variant: 'desktop', container: 'tools' }]);
    expect(placed.report.discovered).toEqual(['music.visualizer']);
    // Undo restores the layout exactly.
    expect(placed.undo).toEqual(fixture());
    // A full toolbar is not used.
    const crowded = fixture();
    crowded.variants.desktop.children![1].children = Array.from({ length: CONTAINER_CAPACITY.toolbar }, (_, i) => ({ id: `b${i}`, type: 'component' as const, component: 'music.transport' }));
    expect(reconcileCustomLayout(crowded, { specs: SPECS, tables: TABLES, policy: 'recommended', permitted: true }).report.placed).toEqual([]);
    const hidden = reconcileCustomLayout(fixture(), { specs: SPECS, tables: TABLES, policy: 'hidden' });
    expect(hidden.saved.hiddenUntilEnabled).toEqual(['music.lyrics', 'music.visualizer']);
    expect(reconcileCustomLayout(fixture(), { specs: SPECS, tables: TABLES, policy: 'manual' }).saved.discovery).toEqual([]);
  });

  it('configuration it cannot migrate, or from a newer version, is kept unchanged and explained [contract:layouts.customReconciliation:validation]', () => {
    const layout = fixture();
    const queue = layout.variants.desktop.children![0].children![0];
    queue.configVersion = 3;
    const newer = reconcileCustomLayout(layout, { specs: SPECS, tables: TABLES });
    expect(newer.report.incompatible[0]).toMatchObject({ node: 'q', reason: expect.stringMatching(/newer version/) });
    expect(newer.saved.variants.desktop.children![0].children![0]).toMatchObject({ configVersion: 3, config: { order: 'title' } });
    const failing = reconcileCustomLayout(fixture(), { specs: SPECS.map(spec => spec.id === 'music.queue' ? { ...spec, migrateConfig: () => null } : spec), tables: TABLES });
    expect(failing.report.incompatible[0].reason).toMatch(/could not be updated/);
    expect(failing.saved.variants.desktop.children![0].children![0]).toMatchObject({ configVersion: 1, config: { order: 'title' } });
  });

  it('reconciling is idempotent [contract:layouts.customReconciliation:behavior]', () => {
    const once = reconcileCustomLayout(fixture(), { specs: SPECS, tables: TABLES, policy: 'recommended', permitted: true });
    const twice = reconcileCustomLayout(once.saved, { specs: SPECS, tables: TABLES, policy: 'recommended', permitted: true });
    expect(twice.saved).toEqual(once.saved);
    expect(twice.changed).toBe(false);
  });

  it('validates untrusted custom layouts: structure, IDs, bounds, privilege fields and newer formats [contract:layouts.customReconciliation:validation]', () => {
    expect(validateCustomLayout(fixture())).toMatchObject({ ok: true, readOnly: false });
    expect(validateCustomLayout({ ...fixture(), version: 3, compat: 2 })).toMatchObject({ ok: true, readOnly: true });
    expect(validateCustomLayout({ ...fixture(), version: 3, compat: 1 })).toMatchObject({ ok: true, readOnly: false });
    const withPrivilege = validateCustomLayout({ ...fixture(), permissions: ['admin'], token: 'x' });
    expect(withPrivilege).toMatchObject({ ok: true });
    expect(JSON.stringify(withPrivilege)).not.toContain('admin"]');
    const bad = (mutate: (layout: CustomLayout) => void) => { const layout = fixture(); mutate(layout); return validateCustomLayout(layout); };
    expect(bad(layout => { layout.variants.desktop.children![0].type = 'gadget' as never; })).toMatchObject({ ok: false });
    expect(bad(layout => { layout.variants.desktop.children![1].children![0].children = []; })).toMatchObject({ ok: false });
    expect(bad(layout => { layout.variants.desktop.children![1].children!.push({ id: 'nest', type: 'container', container: 'row' }); })).toMatchObject({ ok: false, errors: [expect.stringMatching(/toolbar cannot hold containers other than menus/)] });
    expect(bad(layout => { layout.variants.phone.children!.push({ id: 't', type: 'component', component: 'music.transport' }); })).toMatchObject({ ok: false, errors: [expect.stringMatching(/appears twice/)] });
    expect(bad(layout => { layout.variants.desktop.children![0].size = { width: -1 }; })).toMatchObject({ ok: false });
    expect(bad(layout => { layout.id = 'bad id with spaces'; })).toMatchObject({ ok: false });
    let deep: LayoutNode = { id: 'leaf', type: 'component', component: 'music.transport' };
    for (let i = 0; i < CUSTOM_LAYOUT_LIMITS.depth + 1; i += 1) deep = { id: `n${i}`, type: 'container', container: 'column', children: [deep] };
    expect(bad(layout => { layout.variants.phone = deep; })).toMatchObject({ ok: false, errors: [expect.stringMatching(/nested at most/)] });
    const wide: LayoutNode = { id: 'root', type: 'container', container: 'canvas', children: Array.from({ length: CUSTOM_LAYOUT_LIMITS.nodes + 5 }, (_, i) => ({ id: `c${i}`, type: 'component' as const, component: 'music.transport' })) };
    expect(bad(layout => { layout.variants.phone = wide; })).toMatchObject({ ok: false });
    expect(validateCustomLayout('nonsense')).toMatchObject({ ok: false });
  });
});
