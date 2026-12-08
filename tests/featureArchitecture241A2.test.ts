// Prompt 2.4.1A2 (Checkpoints B–F, M and the safeguards): the universal feature registry, its validator, the dependency
// graph and impact analysis, scaffolding, generated documents, and parity of actions and settings across placements.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  adoptionProblems, changedFeatureEntries, coverage, currentAdoption, dependencyCycles, impactOf, realRegistries, renderRegistryDoc,
  renderSettingsDoc, ROOT, runtimeAccess, scaffold, SCAFFOLD, sourceIndex, staleDocs, validateFeatures, type Registries,
} from '../scripts/features/feature-tools';
import { FEATURE_REGISTRY, FEATURE_STATUSES, FUTURE_PRESENTATIONS, LIVE_PRESENTATIONS, type FeatureDefinition } from '../src/core/registry/featureRegistry';
import { ACTION_REGISTRY, actionDefinition, executeAction, resetActionRequestsForTests, subscribeActionRequests, type ActionDefinition, type ActionRequest } from '../src/core/registry/actionRegistry';
import { planSettingWrite, settingDefinition, settingsForCategory, settingsForModule, SETTINGS_REGISTRY } from '../src/core/registry/settingsRegistry';
import { createDefaultSettings } from '../src/core/db';
import type { DeviceLocalPrefs } from '../src/core/db';

const index = sourceIndex();
const real = realRegistries();
const feature = (id: string) => structuredClone(FEATURE_REGISTRY.find(f => f.id === id)!) as FeatureDefinition & Record<string, unknown>;
const withFeatures = (features: FeatureDefinition[], extra: Partial<Registries> = {}): Registries => ({ ...real, features, ...extra });
const problemsFor = (features: FeatureDefinition[], extra: Partial<Registries> = {}) => validateFeatures(withFeatures(features, extra), { index });
const replace = (id: string, next: FeatureDefinition) => FEATURE_REGISTRY.map(f => (f.id === id ? next : f));

describe('the feature registry (Checkpoint B)', () => {
  it('validates with no problems, its generated documents are current, and the adoption baseline holds', () => {
    expect(validateFeatures(real, { index })).toEqual([]);
    expect(staleDocs()).toEqual([]);
    expect(adoptionProblems()).toEqual([]);
  });

  it('registers the stable IDs the assignment names, each with one owner and an honest status', () => {
    for (const id of ['chores.recurrence.calendarUnits', 'alarms.skipOccurrence', 'music.playback.offline', 'layouts.moduleOverride', 'settings.individualPlacement']) {
      expect(FEATURE_REGISTRY.some(f => f.id === id), id).toBe(true);
    }
    for (const f of FEATURE_REGISTRY) {
      expect(FEATURE_STATUSES[f.status], f.id).toBeDefined();
      expect(f.verification.physical, `${f.id}: physical-device acceptance is the owner's record`).not.toBe('passed');
    }
    // A registered identity is not completion: the reserved Minimalist presentation is registered and still planned.
    expect(FEATURE_REGISTRY.find(f => f.id === 'presentations.minimalist')!.status).toBe('planned');
  });

  it('rejects a duplicate ID and an ID that is not namespaced', () => {
    const copy = feature('alarms.pins');
    expect(problemsFor([...FEATURE_REGISTRY, copy])).toContain('alarms.pins: duplicate feature ID');
    const bad = { ...feature('alarms.pins'), id: 'Pins' };
    expect(problemsFor(replace('alarms.pins', bad)).some(p => p.startsWith('Pins: the ID is not a namespaced'))).toBe(true);
  });

  it('rejects unknown actions, settings, widgets, views, owners and dependencies, and a missing file', () => {
    const f = feature('alarms.pins');
    const broken = {
      ...f, owner: 'nowhere', actions: ['time.nothing'], settings: ['time_suite.nothing'], widgets: ['nothing'], views: ['nowhere'],
      dependencies: [{ feature: 'alarms.nothing', kind: 'requires' }], docs: ['docs/nothing.md'],
    } as unknown as FeatureDefinition;
    const problems = problemsFor(replace('alarms.pins', broken));
    for (const text of ['unknown owning module nowhere', 'unknown action time.nothing', 'unknown setting time_suite.nothing', 'unknown widget nothing',
      'unknown view nowhere', 'depends on unknown feature alarms.nothing', 'docs/nothing.md does not exist']) {
      expect(problems, text).toContain(`alarms.pins: ${text}`);
    }
  });

  it('rejects a status that needs a note without one, and retirement without the owner authorization', () => {
    const partial = { ...feature('chores.snooze'), status: 'partial', statusNote: undefined } as FeatureDefinition;
    expect(problemsFor(replace('chores.snooze', partial)).some(p => p.includes('needs a statusNote'))).toBe(true);
    const retired = { ...feature('chores.snooze'), status: 'deprecated', statusNote: 'Going.' } as FeatureDefinition;
    expect(problemsFor(replace('chores.snooze', retired))).toContain('chores.snooze: deprecated needs the owner authorization in deprecation.authorization');
  });

  it('rejects implemented_verified without evidence in a live presentation, and a developer claiming physical acceptance', () => {
    const f = feature('alarms.pins');
    const claimed = { ...f, status: 'implemented_verified', statusNote: undefined, verification: { ...f.verification, physical: 'passed' } } as unknown as FeatureDefinition;
    const problems = problemsFor(replace('alarms.pins', claimed));
    expect(problems).toContain('alarms.pins: physical-device acceptance is the owner’s record; a developer never sets it');
    const noEvidence = { ...f, status: 'implemented_verified', presentations: { ...f.presentations, computer: { ...f.presentations.computer, evidence: [] } } } as FeatureDefinition;
    expect(problemsFor(replace('alarms.pins', noEvidence))).toContain('alarms.pins: computer: implemented_verified needs evidence that a person reaches it in this presentation');
  });
});

describe('the presentation integration contract (Checkpoint C)', () => {
  it('every feature has a plan for all seven presentations; Minimalist and Custom stay future dependencies', () => {
    expect([...LIVE_PRESENTATIONS]).toEqual(['simple', 'advanced', 'phone', 'game_menu', 'computer']);
    expect([...FUTURE_PRESENTATIONS]).toEqual(['minimalist', 'custom']);
    for (const f of FEATURE_REGISTRY) {
      for (const mode of [...LIVE_PRESENTATIONS, ...FUTURE_PRESENTATIONS]) expect(f.presentations[mode], `${f.id} ${mode}`).toBeDefined();
      for (const mode of FUTURE_PRESENTATIONS) {
        expect(f.presentations[mode].kind, `${f.id} ${mode}`).toBe('future_dependency');
        expect(f.presentations[mode].dependsOn).toMatch(/Prompt 2\.[56]/);
      }
    }
  });

  it('rejects a feature without an integration plan for a presentation (a new feature without a plan)', () => {
    const f = feature('alarms.pins');
    const { computer: _computer, ...rest } = f.presentations;
    const problems = problemsFor(replace('alarms.pins', { ...f, presentations: rest } as unknown as FeatureDefinition));
    expect(problems).toContain('alarms.pins: no integration plan for the computer presentation');
  });

  it('rejects activating a reserved presentation, and a future dependency in a delivered one', () => {
    const f = feature('alarms.pins');
    const active = { ...f, presentations: { ...f.presentations, minimalist: { kind: 'primary_action', where: 'Minimalist home.' } } } as FeatureDefinition;
    expect(problemsFor(replace('alarms.pins', active))).toContain('alarms.pins: minimalist is not delivered; its plan must be future_dependency (it would activate a reserved mode)');
    const deferred = { ...f, presentations: { ...f.presentations, phone: { kind: 'future_dependency', where: 'Later.', justification: 'Later.', dependsOn: 'Prompt 9' } } } as FeatureDefinition;
    expect(problemsFor(replace('alarms.pins', deferred))).toContain('alarms.pins: phone is delivered; future_dependency is only for reserved modes');
  });

  it('rejects an invalid placement and an action the feature does not own', () => {
    const f = feature('tasks.create');
    expect(actionDefinition('tasks.create')!.placements).not.toContain('sidebar');
    const invalid = { ...f, presentations: { ...f.presentations, phone: { ...f.presentations.phone, actions: ['tasks.create'], placement: 'sidebar' } } } as FeatureDefinition;
    expect(problemsFor(replace('tasks.create', invalid)).some(p => p.startsWith('tasks.create: phone: tasks.create cannot be placed in sidebar (invalid placement'))).toBe(true);
    const foreign = { ...f, presentations: { ...f.presentations, phone: { ...f.presentations.phone, actions: ['time.createAlarm'], placement: 'fab' } } } as FeatureDefinition;
    expect(problemsFor(replace('tasks.create', foreign))).toContain('tasks.create: phone: offers time.createAlarm, which is not one of the feature’s actions');
  });

  it('requires a justification for unavailable and a condition where the presentation registry hides the module in Simple', () => {
    const f = feature('alarms.pins');
    const unjustified = { ...f, presentations: { ...f.presentations, simple: { kind: 'unavailable', where: 'Not in Simple.' } } } as FeatureDefinition;
    expect(problemsFor(replace('alarms.pins', unjustified))).toContain('alarms.pins: simple: unavailable needs a justification');
    expect(real.presentationStatus('time_suite', 'simple')).toBe('hidden_in_simple');
    const silent = { ...f, presentations: { ...f.presentations, simple: { ...f.presentations.simple, condition: undefined } } } as FeatureDefinition;
    expect(problemsFor(replace('alarms.pins', silent))).toContain('alarms.pins: simple: time_suite is hidden in Simple unless switched on; say so in condition, or mark it unavailable');
  });

  it('reports runtime access per feature and live presentation from an interaction audit report', () => {
    const report = {
      configs: [
        { label: 'phone@412x915:bottom', mode: 'phone', results: [{ view: '@alarm-ring', findings: [], ring: { seen: { rang: true }, back: { stillRinging: true } } }, { view: 'alarms', findings: [] }] },
        { label: 'computer@1920x1080:topbar', mode: 'computer', results: [{ view: '@alarm-ring', findings: [], ring: { seen: { rang: false }, back: { stillRinging: false } } }] },
      ],
    };
    const rows = runtimeAccess(report, FEATURE_REGISTRY.filter(f => f.id === 'alarms.ringing.backProtection'));
    expect(rows.find(r => r.mode === 'phone' && r.evidence === 'audit:@alarm-ring')).toMatchObject({ reached: true, configs: ['phone@412x915:bottom'] });
    // Negative control: the alarm did not ring in Computer, so the feature was not reached there.
    expect(rows.find(r => r.mode === 'computer' && r.evidence === 'audit:@alarm-ring')).toMatchObject({ reached: false, detail: '1 result(s)' });
    expect(rows.find(r => r.mode === 'simple')).toMatchObject({ reached: false, detail: 'not run in this report' });
  });
});

describe('actions and settings (Checkpoints D and E)', () => {
  it('every action the module performs has a handler in the source, and a missing handler is rejected', () => {
    for (const action of ACTION_REGISTRY.filter(a => a.handled)) expect(index.handlers.has(action.id), action.id).toBe(true);
    const ghost: ActionDefinition = { ...actionDefinition('tasks.create')!, id: 'tasks.ghostAction' };
    expect(problemsFor([...FEATURE_REGISTRY], { actions: [...ACTION_REGISTRY, ghost] }))
      .toContain('action tasks.ghostAction: performed by its module (handled), but no source file takes the request (missing handler)');
  });

  it('runs the same business path from every placement: executeAction has no placement input and delivers one request', async () => {
    resetActionRequestsForTests();
    const settings = createDefaultSettings();
    const received: ActionRequest[] = [];
    const stop = subscribeActionRequests(request => { received.push(request); return true; });
    const views: string[] = [];
    let checked = 0;
    try {
      for (const feature of FEATURE_REGISTRY.filter(f => FEATURE_STATUSES[f.status].delivered)) {
        for (const id of (feature.actions ?? []).filter(a => actionDefinition(a)!.handled)) {
          const action = actionDefinition(id)!;
          // The header button, the floating button, a Game Menu tile and a Computer toolbar all call this one function.
          const results = [];
          for (const _placement of action.placements) {
            results.push(await executeAction(id, { settings, online: true, setActiveView: v => views.push(v) }, { source: 'test' }));
          }
          expect(new Set(results.map(r => JSON.stringify(r))).size, id).toBe(1);
          const delivered = received.splice(0).map(r => ({ id: r.id, payload: r.payload }));
          expect(delivered.length, id).toBe(action.placements.length);
          expect(new Set(delivered.map(r => JSON.stringify(r))).size, id).toBe(1);
          checked += 1;
        }
      }
    } finally {
      stop();
      resetActionRequestsForTests();
    }
    expect(checked).toBeGreaterThanOrEqual(8);
    expect(executeAction.length).toBe(3);
  });

  it('a setting has one definition and one stored field wherever it is shown', () => {
    const settings = createDefaultSettings();
    const device = { id: 'device-prefs' } as DeviceLocalPrefs;
    for (const id of new Set(FEATURE_REGISTRY.flatMap(f => f.settings ?? []))) {
      const definition = settingDefinition(id)!;
      expect(settingsForCategory(definition.category).find(s => s.id === id), id).toBe(definition);
      if (definition.module !== 'app') expect(settingsForModule(definition.module).find(s => s.id === id), id).toBe(definition);
      if (definition.control.kind === 'toggle' && definition.write) {
        expect(planSettingWrite(definition, true, settings, device)).toEqual(planSettingWrite(definition, true, settings, device));
      }
    }
    const owners = new Map<string, string>();
    for (const setting of SETTINGS_REGISTRY) {
      for (const binding of setting.binding ?? []) {
        expect(owners.get(binding), `${binding} is bound by ${owners.get(binding)} and ${setting.id}`).toBeUndefined();
        owners.set(binding, setting.id);
      }
    }
  });

  it('the settings reference documents every registered setting with its binding, default, scope and search terms', () => {
    const doc = renderSettingsDoc();
    for (const setting of SETTINGS_REGISTRY) expect(doc, setting.id).toContain(`\`${setting.id}\``);
    expect(doc).toContain('## General (`general`)');
    expect(doc).toContain('| Setting | Owner | Control and validation | Default | Scope |');
    // The default is read through the setting's own reader from a new installation's values, not typed in.
    expect(doc).toMatch(/`accessibility\.fontSizePx`[^\n]*\| number 12–24 px \| \d+ px \|/);
  });

  it('rejects an inconsistent state binding: a preference no setting binds and nothing records, or one bound by an unlisted setting', () => {
    const f = feature('alarms.pins');
    const unbound = { ...f, preferences: ['device.notAField'] } as FeatureDefinition;
    expect(problemsFor(replace('alarms.pins', unbound))).toContain('alarms.pins: preference device.notAField is neither bound by a registered setting nor recorded in settingsCoverage.ts (inconsistent state binding)');
    const unlisted = { ...f, settings: [] } as FeatureDefinition;
    expect(problemsFor(replace('alarms.pins', unlisted))).toContain('alarms.pins: preference device.timeBar is bound by time_suite.bar, which the feature does not list (inconsistent state binding)');
  });

  it('the registry document lists every action and widget with the feature that owns it', () => {
    const doc = renderRegistryDoc();
    expect(doc).toMatch(/\| `time\.pinnedAlarms` — Pinned alarms \| time_suite \| `alarms\.pins` \| its module \|/);
    expect(doc).toMatch(/\| `calculator\.open` — [^|]+ \| [a-z_]+ \| not yet registered \|/);
    expect(doc).toMatch(/\| `next_alarm` — [^|]+ \| time_suite \| `alarms\.schedule` \|/);
  });
});

describe('the dependency graph and impact analysis (Checkpoint F)', () => {
  it('has no cycles, and detects one', () => {
    expect(dependencyCycles(FEATURE_REGISTRY)).toEqual([]);
    const a = { ...feature('chores.snooze'), dependencies: [{ feature: 'chores.recurrence.calendarUnits', kind: 'requires' }] } as FeatureDefinition;
    const b = { ...feature('chores.recurrence.calendarUnits'), dependencies: [{ feature: 'chores.snooze', kind: 'requires' }] } as FeatureDefinition;
    const features = FEATURE_REGISTRY.map(f => (f.id === a.id ? a : f.id === b.id ? b : f));
    expect(dependencyCycles(features)).toEqual([['chores.recurrence.calendarUnits', 'chores.snooze', 'chores.recurrence.calendarUnits']]);
    expect(problemsFor(features)).toContain('dependency cycle: chores.recurrence.calendarUnits → chores.snooze → chores.recurrence.calendarUnits');
  });

  it('finds the features a change to the alarm schedule affects, directly and through dependencies, with what to check', () => {
    const { impacts, unmapped } = impactOf(['src/core/alarmSchedule.ts', 'README.md'], { index });
    const byId = new Map(impacts.map(i => [i.feature, i]));
    for (const id of ['alarms.schedule', 'alarms.schedule.daylightSaving', 'alarms.skipOccurrence']) expect(byId.get(id)?.reasons, id).toContain('src/core/alarmSchedule.ts (declared source)');
    // Transitive: pins read alarm records, ringing protection requires the schedule.
    expect(byId.get('alarms.pins')?.reasons).toContain('reads the records of alarms.schedule');
    expect(byId.get('alarms.ringing.backProtection')?.reasons).toContain('requires alarms.schedule');
    expect(byId.get('alarms.schedule')!.tests).toContain('tests/timeDeterminism241A2.test.ts');
    expect(byId.get('alarms.ringing.backProtection')!.audits).toContain('audit:@alarm-ring');
    // What to check comes with each affected feature: modules, settings, records, sync.
    expect(byId.get('alarms.pins')).toMatchObject({ modules: ['time_suite', 'today'], settings: ['time_suite.bar'], sync: 'device_only' });
    expect(byId.get('alarms.skipOccurrence')!.records).toEqual(['alarm (skippedOccurrences, unskippedOccurrences)']);
    expect(byId.has('chores.snooze')).toBe(false);
    expect(unmapped).toEqual(['README.md']);
  });

  it('a change to one registry entry affects that feature only, not every feature', () => {
    const source = fs.readFileSync(path.join(ROOT, 'src/core/registry/featureRegistry.ts'), 'utf8');
    const edited = source.replace("title: 'Skip one alarm occurrence'", "title: 'Skip one alarm occurrence (edited)'");
    expect(edited).not.toBe(source);
    const changed = changedFeatureEntries(source, edited);
    expect([...changed]).toEqual(['alarms.skipOccurrence']);
    const { impacts } = impactOf(['src/core/registry/featureRegistry.ts'], { index, changedFeatureIds: changed });
    expect(impacts.map(i => i.feature)).toEqual(['alarms.skipOccurrence']);
  });

  it('files that use a feature’s registered IDs link to it without being declared', () => {
    const { impacts } = impactOf(['src/modules/time/TimeSuiteView.tsx'], { index });
    expect(impacts.find(i => i.feature === 'alarms.pins')?.reasons.some(r => r.startsWith('src/modules/time/TimeSuiteView.tsx (uses time.pinnedAlarms)'))).toBe(true);
  });
});

describe('scaffolding (Checkpoint M)', () => {
  it('generates a planned entry, an 11-step checklist and todo tests, all visibly incomplete', () => {
    const out = scaffold({ id: 'tasks.example', owner: 'tasks', title: 'Example' });
    expect(out.entry).toContain("status: 'planned'");
    expect(out.entry).toContain(SCAFFOLD);
    expect(out.checklist.match(/^- \[ \] /gm)).toHaveLength(11);
    expect(out.test.match(/it\.todo\(/g)!.length).toBe(LIVE_PRESENTATIONS.length + 3);
    expect(() => scaffold({ id: 'alarms.pins', owner: 'time_suite', title: 'Again' })).toThrow(/already registered/);
    expect(() => scaffold({ id: 'Bad', owner: 'tasks', title: 'Bad' })).toThrow(/namespaced/);
  });

  it('a generated entry validates while planned and is refused the moment it claims a delivered status', () => {
    const { entry } = scaffold({ id: 'tasks.example', owner: 'tasks', title: 'Example' });
    const future = FEATURE_REGISTRY[0].presentations;
    const object = new Function('futurePresentations', `return (${entry.trim().replace(/,$/, '')});`)({ minimalist: future.minimalist, custom: future.custom }) as FeatureDefinition;
    expect(problemsFor([...FEATURE_REGISTRY, object]).filter(p => p.startsWith('tasks.example'))).toEqual([]);
    const claimed = { ...object, status: 'implemented' } as FeatureDefinition;
    expect(problemsFor([...FEATURE_REGISTRY, claimed])).toContain(`tasks.example: still has ${SCAFFOLD} placeholders but claims implemented; a generated entry stays planned until every placeholder is replaced`);
  });
});

describe('safeguards', () => {
  it('generation is deterministic and independent of registry order', () => {
    expect(renderRegistryDoc([...FEATURE_REGISTRY].reverse())).toBe(renderRegistryDoc());
    expect(renderSettingsDoc()).toBe(renderSettingsDoc());
  });

  it('the adoption baseline only shrinks: a new action without a feature is refused', () => {
    const baseline = currentAdoption();
    const ghost: ActionDefinition = { ...actionDefinition('notes.create')!, id: 'notes.brandNew' };
    expect(adoptionProblems({ ...real, actions: [...ACTION_REGISTRY, ghost] }, baseline))
      .toContain('action notes.brandNew is new and no registered feature claims it: add it to a feature with an integration plan (npm run features -- new)');
    const c = coverage();
    expect(c.features).toBe(FEATURE_REGISTRY.length);
  });

  it('the application does not load the feature registry at start-up (build-time analysis only)', () => {
    const importers = index.files.filter(file => file !== 'src/core/registry/featureRegistry.ts'
      && /registry\/featureRegistry['"]/.test(fs.readFileSync(path.join(ROOT, file), 'utf8')));
    expect(importers).toEqual([]);
  });
});
