// Prompt 2.4.1A4 (Checkpoints N and §17.1, Expanded safeguards): layout migration and customization protection.
//
// Fixtures are layouts as 5.1.11 and earlier stored them, layouts from a future version, incomplete and malformed ones.
// Until 5.1.11 every layout change rewrote the whole device layout from what this version could read, so fields,
// modules and entries it did not know were dropped at the first change. The tests marked "5.1.11" fail when the
// lossy write is put back (mutant `layouts.restore5111.lossyWrite`, behaviorContracts.ts).
//
// Behavioral contracts: [contract:layouts.preservation.write] [contract:layouts.preservation.history]
// [contract:layouts.preservation.import] [contract:layouts.preservation.stableIds]
import { readdirSync, readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { db, getDevicePrefs, saveDevicePrefs } from '../src/core/db';
import {
  appendQuarantine, inspectLayoutDocument, LAYOUT_DOCUMENT_LIMITS, LAYOUT_MIGRATIONS, layoutDocumentAccess, LayoutDocumentError,
  migrateLayoutDocument, planLayoutWrite, planProfilesWrite, preservingMerge, profileEntryEditable, profilesReadBackAs, quarantineEntry,
} from '../src/core/layout/layoutDocument';
import {
  appendLayoutHistory, commitLayoutChange, LAYOUT_HISTORY_LIMITS, planHistoryRestore, readLayoutHistory, recordLayoutSnapshot,
  type LayoutHistoryEntry,
} from '../src/core/layout/layoutHistory';
import { exportLayoutProfileFile, importLayoutProfileFile, LAYOUT_IMPORT_LIMITS, sanitizeUntrusted } from '../src/core/layout/layoutTransfer';
import { normalizeDeviceLayout, normalizeLayoutContext, normalizeLayoutProfiles, type LayoutContextState, type LayoutProfile } from '../src/core/layout/layoutPrefs';
import { canonicalId, checkIdTables, resolveStableId, STABLE_ID_TABLES, withStableIdTables, type StableIdTables } from '../src/core/layout/stableIds';
import { currentIds, isCurrentId } from '../src/core/layout/stableIdRegistry';

const NOW = '2026-12-08T10:00:00.000Z';

function frozen<T>(value: T): T {
  if (value && typeof value === 'object') {
    Object.freeze(value);
    for (const item of Object.values(value as Record<string, unknown>)) frozen(item);
  }
  return value;
}

/** A device layout as 5.1.11 stored it, with what a newer version might have added. */
function storedLegacy() {
  return {
    version: 1,
    futureRoot: { theme: 'aurora' },
    contexts: {
      default: {
        moduleOverrides: { music: 'phone', futureModule: 'game_menu', tasks: 'minimalist' },
        activeLayoutProfileId: null,
        customizations: {
          'today::phone': { preset: 'compact', hide: ['today.section.freeTime', 'today.section.fromTheFuture', 'today.section.chores'], futureKnob: 3 },
          'futureModule::phone': { preset: 'power' },
        },
        futureContextField: { a: 1 },
      },
      'profile:kid': { defaultMode: 'game_menu', moduleOverrides: { chores: 'phone' }, activeLayoutProfileId: null, customizations: {} },
    },
  };
}

const read = (raw: unknown, key = 'default'): LayoutContextState => normalizeDeviceLayout(raw).contexts[key] ?? normalizeLayoutContext(undefined);
const withOverride = (state: LayoutContextState, module: string, mode: string | null): LayoutContextState => {
  const moduleOverrides = { ...state.moduleOverrides };
  if (mode === null) delete moduleOverrides[module]; else moduleOverrides[module] = mode;
  return { ...state, moduleOverrides };
};

describe('[contract:layouts.preservation.write] a layout change keeps everything it did not change', () => {
  it('tells legacy, current, newer, absent and malformed documents apart [contract:layouts.preservation.write:migration]', () => {
    expect(layoutDocumentAccess(undefined)).toMatchObject({ state: 'absent', editable: true });
    expect(layoutDocumentAccess('text')).toMatchObject({ state: 'malformed', editable: true });
    expect(layoutDocumentAccess({ contexts: {} })).toMatchObject({ state: 'legacy', editable: true });
    expect(layoutDocumentAccess({ version: 1 })).toMatchObject({ state: 'legacy', version: 1 });
    expect(layoutDocumentAccess({ version: 2, compat: 1 })).toMatchObject({ state: 'current', editable: true });
    expect(layoutDocumentAccess({ version: 5, compat: 2 })).toMatchObject({ state: 'newer_editable', editable: true });
    expect(layoutDocumentAccess({ version: 5 })).toMatchObject({ state: 'newer_read_only', editable: false });
    expect(layoutDocumentAccess({ version: 5, compat: 3 }).readOnlyReason).toMatch(/newer version of Planaday/);
  });

  it('5.1.11: changing one override keeps unknown fields, unknown modules, unknown entries and other people\'s layouts [contract:layouts.preservation.write:persistence]', () => {
    const raw = frozen(storedLegacy());
    const base = read(raw);
    const result = planLayoutWrite(raw, 'default', base, withOverride(base, 'music', 'advanced'), NOW);
    const doc = result.document as ReturnType<typeof storedLegacy> & { version: number; compat: number };
    expect(read(doc).moduleOverrides.music).toBe('advanced');
    expect(doc.futureRoot).toEqual({ theme: 'aurora' });
    expect(doc.contexts.default.futureContextField).toEqual({ a: 1 });
    expect(doc.contexts.default.moduleOverrides.futureModule).toBe('game_menu');
    expect(doc.contexts.default.moduleOverrides.tasks).toBe('minimalist');
    expect(doc.contexts.default.customizations['futureModule::phone']).toEqual({ preset: 'power' });
    expect(doc.contexts.default.customizations['today::phone']).toEqual(raw.contexts.default.customizations['today::phone']);
    expect(doc.contexts['profile:kid']).toEqual(raw.contexts['profile:kid']);
    expect(result.quarantined).toEqual([]);
    expect(result.strict).toBe(false);
  });

  it('migrates format 1 to 2 at the first change, records it, and changes no choice [contract:layouts.preservation.write:migration]', () => {
    const raw = frozen(storedLegacy());
    const base = read(raw);
    const result = planLayoutWrite(raw, 'default', base, withOverride(base, 'notes', 'phone'), NOW);
    expect(result.document).toMatchObject({ version: 2, compat: 1 });
    expect(result.migrations).toEqual([expect.objectContaining({ from: 1, to: 2, at: NOW })]);
    expect((result.document as { migrations: unknown[] }).migrations).toHaveLength(1);
    // Every other choice reads back unchanged, in every context.
    expect(withOverride(read(result.document), 'notes', null)).toEqual(read(raw));
    expect(read(result.document, 'profile:kid')).toEqual(read(raw, 'profile:kid'));
  });

  it('migration is idempotent and refuses a step that would change a choice [contract:layouts.preservation.write:migration]', () => {
    const once = migrateLayoutDocument(storedLegacy(), NOW);
    const twice = migrateLayoutDocument(once.document, NOW);
    expect(twice.applied).toEqual([]);
    expect(twice.document).toEqual(once.document);
    const harmful = [{ ...LAYOUT_MIGRATIONS[0], apply: (doc: Record<string, unknown>) => ({ ...doc, version: 2, contexts: {} }) }];
    expect(() => migrateLayoutDocument(storedLegacy(), NOW, harmful)).toThrow(LayoutDocumentError);
    expect(() => migrateLayoutDocument({ version: 0.5, contexts: {} }, NOW, [])).toThrow(/cannot update layout format/);
  });

  it('a newer format that is not declared compatible is shown but never written, and never downgraded [contract:layouts.preservation.write:validation]', () => {
    const newer = frozen({ version: 4, contexts: { default: { moduleOverrides: { music: 'phone' }, activeLayoutProfileId: null, customizations: {} } }, hologram: true });
    const base = read(newer);
    expect(base.moduleOverrides.music).toBe('phone');
    expect(() => planLayoutWrite(newer, 'default', base, withOverride(base, 'music', 'advanced'), NOW))
      .toThrow(expect.objectContaining({ kind: 'read_only' }));
    const compatible = frozen({ ...newer, compat: 2 });
    const result = planLayoutWrite(compatible, 'default', base, withOverride(base, 'music', 'advanced'), NOW);
    expect(result.document).toMatchObject({ version: 4, compat: 2, hologram: true });
  });

  it('keeps unknown list entries in place when a known one is added or removed [contract:layouts.preservation.write:persistence]', () => {
    const merged = preservingMerge(
      ['today.section.freeTime', 'today.section.fromTheFuture', 'today.section.chores'],
      ['today.section.freeTime', 'today.section.chores'],
      ['today.section.freeTime', 'today.section.notes'],
    ).value;
    expect(merged).toEqual(['today.section.freeTime', 'today.section.fromTheFuture', 'today.section.notes']);
    // Hidden: unknown entries survive a customization change through the real write path.
    const raw = frozen(storedLegacy());
    const base = read(raw);
    const today = base.customizations['today::phone'];
    // The reader keeps the entry it does not recognize; the screen ignores it.
    expect(today.hide).toEqual(['today.section.freeTime', 'today.section.fromTheFuture', 'today.section.chores']);
    const next = { ...base, customizations: { ...base.customizations, 'today::phone': { ...today, hide: today.hide!.filter(id => id !== 'today.section.chores') } } };
    const doc = planLayoutWrite(raw, 'default', base, next, NOW).document as ReturnType<typeof storedLegacy>;
    expect(doc.contexts.default.customizations['today::phone'].hide).toEqual(['today.section.freeTime', 'today.section.fromTheFuture']);
    expect(doc.contexts.default.customizations['today::phone'].futureKnob).toBe(3);
  });

  it('keeps a replaced unreadable value in the quarantine, within its bounds [contract:layouts.preservation.write:recovery]', () => {
    const raw = frozen({ version: 1, contexts: { 'profile:kid': { defaultMode: 42, moduleOverrides: {}, activeLayoutProfileId: null, customizations: {} } } });
    const base = read(raw, 'profile:kid');
    expect(base.defaultMode).toBeUndefined();
    const result = planLayoutWrite(raw, 'profile:kid', base, { ...base, defaultMode: 'phone' }, NOW);
    expect(read(result.document, 'profile:kid').defaultMode).toBe('phone');
    expect(result.quarantined).toEqual([expect.objectContaining({ path: 'contexts.profile:kid.defaultMode', value: 42, at: NOW })]);
    expect((result.document as { quarantine: unknown[] }).quarantine).toHaveLength(1);
    // Bounded: the newest entries are kept, and a large value is described rather than copied.
    const many = appendQuarantine(Array.from({ length: 30 }, (_, i) => ({ path: `p${i}` })), [quarantineEntry('x', 'y', NOW, 'r')]);
    expect(many).toHaveLength(LAYOUT_DOCUMENT_LIMITS.quarantineEntries);
    expect(many[many.length - 1]).toMatchObject({ path: 'x' });
    const big = quarantineEntry('big', 'z'.repeat(LAYOUT_DOCUMENT_LIMITS.quarantineEntryBytes + 10), NOW, 'r');
    expect(big.value).toBeUndefined();
    expect(big.reason).toMatch(/layout history snapshot/);
  });

  it('a malformed stored layout is quarantined at the first change, never silently discarded [contract:layouts.preservation.write:recovery]', () => {
    const result = planLayoutWrite('not a layout', 'default', normalizeLayoutContext(undefined), withOverride(normalizeLayoutContext(undefined), 'music', 'phone'), NOW);
    expect(result.quarantined[0]).toMatchObject({ path: '', value: 'not a layout' });
    expect(read(result.document).moduleOverrides.music).toBe('phone');
    expect(inspectLayoutDocument('not a layout')).toMatchObject({ state: 'malformed', unreadableCount: 1 });
  });

  it('falls back to a strict write, quarantining the stored context, when values it cannot read would change the result [contract:layouts.preservation.write:recovery]', () => {
    const tables: StableIdTables = { aliases: [{ kind: 'module', from: 'tunes', to: 'music', since: '5.1.12', reason: 'test rename' }], retirements: [] };
    withStableIdTables(tables, () => {
      const raw = frozen({ version: 2, compat: 1, contexts: { default: { moduleOverrides: { tunes: 'phone' }, activeLayoutProfileId: null, customizations: {} } } });
      const base = read(raw);
      expect(base.moduleOverrides.music).toBe('phone');
      // Removing the override: keeping the old-ID entry would bring it back, so the stored context is quarantined.
      const result = planLayoutWrite(raw, 'default', base, withOverride(base, 'music', null), NOW);
      expect(result.strict).toBe(true);
      expect(read(result.document).moduleOverrides.music).toBeUndefined();
      expect(result.quarantined).toEqual([expect.objectContaining({ path: 'contexts.default', value: raw.contexts.default })]);
    });
  });

  it('lists what it cannot read for the recovery view', () => {
    const info = inspectLayoutDocument(storedLegacy());
    const paths = info.unreadable.map(item => item.path);
    expect(paths).toContain('futureRoot');
    expect(paths).toContain('contexts.default.futureContextField');
    expect(paths).toContain('contexts.default.moduleOverrides.futureModule');
    expect(paths).toContain('contexts.default.customizations.futureModule::phone');
    expect(info.state).toBe('legacy');
  });
});

describe('[contract:layouts.preservation.write] layout profiles keep what this version cannot read', () => {
  const profile = (id: string, name: string, over: Partial<LayoutProfile> = {}): LayoutProfile =>
    ({ id, name, version: 1, moduleOverrides: {}, customizations: {}, createdAt: NOW, updatedAt: NOW, ...over }) as LayoutProfile;

  it('keeps malformed, newer and unknown entries; merges changes; deletes only what the person deleted [contract:layouts.preservation.write:sync]', () => {
    const stored = frozen([
      { id: 'p1', name: 'Work', version: 1, moduleOverrides: { music: 'phone' }, customizations: {}, createdAt: NOW, updatedAt: NOW, futureField: 'keep' },
      'garbage',
      { id: 'p2', name: 'Future', version: 3, moduleOverrides: {}, customizations: {}, createdAt: NOW, updatedAt: NOW },
      { id: 'p3', name: 'Evening', version: 1, moduleOverrides: {}, customizations: {}, createdAt: NOW, updatedAt: NOW },
    ]);
    const base = normalizeLayoutProfiles(stored);
    const p1 = base.find(item => item.id === 'p1')!;
    const renamed = base.filter(item => item.id !== 'p3').map(item => (item.id === 'p1' ? { ...p1, name: 'Work days' } : item));
    const result = planProfilesWrite(stored, base, renamed, NOW);
    expect(result.list).toContain('garbage');
    expect(result.list.find(entry => (entry as { id?: string }).id === 'p1')).toMatchObject({ name: 'Work days', futureField: 'keep' });
    expect(result.list.find(entry => (entry as { id?: string }).id === 'p3')).toBeUndefined();
    expect(profilesReadBackAs(result.list, renamed)).toBe(true);
    expect(profileEntryEditable(stored[2])).toBe(false);
    expect(profileEntryEditable({ version: 3, compat: 1 })).toBe(true);
    expect(profileEntryEditable(stored[0])).toBe(true);
  });

  it('does not bring back a profile another device removed, unless it was changed here [contract:layouts.preservation.write:sync]', () => {
    const base = [profile('p1', 'Work'), profile('p2', 'Gone')];
    const remote = [{ ...base[0] }];
    expect(planProfilesWrite(remote, base, base, NOW).list.map(entry => (entry as LayoutProfile).id)).toEqual(['p1']);
    const changed = [base[0], { ...base[1], name: 'Back' }];
    expect(planProfilesWrite(remote, base, changed, NOW).list.map(entry => (entry as LayoutProfile).id)).toEqual(['p1', 'p2']);
  });
});

describe('[contract:layouts.preservation.history] history, restoration and interrupted changes', () => {
  beforeEach(async () => {
    await db.settings.delete('device-prefs');
    await db.settings.delete('layout-history');
  });

  const entry = (i: number, over: Partial<LayoutHistoryEntry> = {}): LayoutHistoryEntry => ({
    id: `e${i}`, at: new Date(Date.parse(NOW) + i * 60_000).toISOString(), kind: 'layout', summary: `change ${i}`, appVersion: '5.1.12',
    formatVersion: 2, layout: { i }, presentationMode: 'advanced', bytes: 100, ...over,
  });

  it('keeps a bounded history: count, bytes, no duplicates, spaced workspace snapshots [contract:layouts.preservation.history:persistence]', () => {
    let list: LayoutHistoryEntry[] = [];
    for (let i = 0; i < 20; i += 1) list = appendLayoutHistory(list, entry(i)) ?? list;
    expect(list).toHaveLength(LAYOUT_HISTORY_LIMITS.entries);
    expect(list[0].id).toBe('e8');
    expect(appendLayoutHistory(list, { ...entry(30), layout: list[list.length - 1].layout })).toBeNull();
    const heavy = appendLayoutHistory(list, entry(31, { bytes: LAYOUT_HISTORY_LIMITS.totalBytes - 150 }))!;
    expect(heavy.reduce((sum, item) => sum + item.bytes, 0)).toBeLessThanOrEqual(LAYOUT_HISTORY_LIMITS.totalBytes);
    expect(heavy[heavy.length - 1].id).toBe('e31');
    const ws = appendLayoutHistory([], entry(40, { kind: 'workspace' }))!;
    expect(appendLayoutHistory(ws, entry(41, { kind: 'workspace', layout: { other: true } }))).toBeNull();
  });

  it('stores the snapshot in the same transaction as the change [contract:layouts.preservation.history:persistence]', async () => {
    const before = storedLegacy();
    await saveDevicePrefs({ layout: before as never, presentationMode: 'advanced' });
    await commitLayoutChange({
      kind: 'layout', summary: 'Music uses Phone', now: NOW,
      plan: current => {
        const planned = planLayoutWrite(current.layout, 'default', read(current.layout), withOverride(read(current.layout), 'music', 'advanced'), NOW);
        return { patch: { layout: planned.document as never }, migrations: planned.migrations };
      },
    });
    const history = await readLayoutHistory();
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({ kind: 'layout', summary: 'Music uses Phone', formatVersion: 1, layout: before, presentationMode: 'advanced' });
    expect(history[0].migrations).toEqual([expect.objectContaining({ from: 1, to: 2 })]);
    expect(read((await getDevicePrefs()).layout).moduleOverrides.music).toBe('advanced');
  });

  it('an interrupted change writes nothing: neither the layout nor the snapshot, and a retry succeeds [contract:layouts.preservation.history:recovery]', async () => {
    const before = storedLegacy();
    await saveDevicePrefs({ layout: before as never });
    await expect(commitLayoutChange({ kind: 'layout', summary: 'fails', now: NOW, plan: () => { throw new LayoutDocumentError('stop', 'verification'); } })).rejects.toThrow('stop');
    expect((await getDevicePrefs()).layout).toEqual(before);
    expect(await readLayoutHistory()).toEqual([]);
    const plan = (current: { layout?: unknown }) => {
      const planned = planLayoutWrite(current.layout, 'default', read(current.layout), withOverride(read(current.layout), 'music', 'advanced'), NOW);
      return { patch: { layout: planned.document as never }, migrations: planned.migrations };
    };
    await commitLayoutChange({ kind: 'layout', summary: 'retry', now: NOW, plan });
    await commitLayoutChange({ kind: 'layout', summary: 'again', now: NOW, plan });
    // The repeated change is a no-op: no second write and no second snapshot.
    expect(await readLayoutHistory()).toHaveLength(1);
  });

  it('restores a snapshot and re-adds only profiles that no longer exist [contract:layouts.preservation.history:recovery]', async () => {
    const snapshot = entry(1, { kind: 'profiles', layout: storedLegacy(), profiles: [{ id: 'p1', name: 'Work', version: 1, moduleOverrides: {}, customizations: {} }, { id: 'p2', name: 'Kept', version: 1, moduleOverrides: {}, customizations: {} }] });
    const plan = planHistoryRestore(snapshot, normalizeLayoutProfiles([{ id: 'p2', name: 'Renamed later', version: 1, moduleOverrides: {}, customizations: {} }]));
    expect(plan.profilesToAdd.map(item => item.id)).toEqual(['p1']);
    expect(plan.layout).toEqual(storedLegacy());
    expect(plan.summary).toMatch(/1 deleted profile/);
    await saveDevicePrefs({ layout: { version: 2, compat: 1, contexts: {} } as never });
    await commitLayoutChange({ kind: 'restore', summary: plan.summary, now: NOW, plan: () => ({ patch: { layout: plan.layout as never } }) });
    expect((await getDevicePrefs()).layout).toEqual(storedLegacy());
    // The restore itself is undoable: the replaced layout is in the history.
    expect((await readLayoutHistory())[0]).toMatchObject({ kind: 'restore', layout: { version: 2, compat: 1, contexts: {} } });
  });

  it('records a profile snapshot on its own', async () => {
    await recordLayoutSnapshot('profiles', 'Deleted Work', [{ id: 'p1' }], NOW);
    expect((await readLayoutHistory())[0]).toMatchObject({ kind: 'profiles', profiles: [{ id: 'p1' }] });
  });
});

describe('[contract:layouts.preservation.import] imported layouts are untrusted', () => {
  const file = (profile: Record<string, unknown>, over: Record<string, unknown> = {}) => JSON.stringify({ format: 'planaday-layout-profile', version: 1, profile, ...over });
  const work = { id: 'x', name: 'Work', version: 1, moduleOverrides: { music: 'phone' }, customizations: {} };

  it('imports a valid profile with a new ID and keeps fields this version does not use [contract:layouts.preservation.import:import_export]', () => {
    const { profile, warnings } = importLayoutProfileFile(file({ ...work, futureField: { a: 1 } }), 'new-id', NOW);
    expect(profile.id).toBe('new-id');
    expect(profile.moduleOverrides.music).toBe('phone');
    expect((profile as unknown as { futureField: unknown }).futureField).toEqual({ a: 1 });
    expect(warnings).toEqual(['1 field this version does not use is kept with the profile.']);
    const exported = exportLayoutProfileFile(profile, { ...profile, anotherFuture: true }, NOW);
    expect(JSON.stringify(exported)).toContain('anotherFuture');
    expect(importLayoutProfileFile(JSON.stringify(exported), 'again', NOW).profile.moduleOverrides.music).toBe('phone');
  });

  it('drops privilege, cross-workspace and prototype fields and executable text, and says so [contract:layouts.preservation.import:permission]', () => {
    const { profile, warnings } = importLayoutProfileFile(file({
      ...work, permissions: ['admin'], roles: ['owner'], token: 'secret', serverUrl: 'https://evil.example', workspaceId: 'other', ownerId: 'u2',
      description: 'javascript:alert(1)', ['__proto__']: { polluted: true }, customizations: { 'today::phone': { preset: 'compact', onclick: 'x' } },
    }), 'n', NOW);
    const text = JSON.stringify(profile);
    for (const word of ['permissions', 'roles', 'secret', 'evil.example', 'workspaceId', 'ownerId', 'javascript:', 'polluted']) expect(text).not.toContain(word);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(warnings.join(' ')).toMatch(/left out/);
  });

  it('refuses oversized, deeply nested, wide or newer incompatible files [contract:layouts.preservation.import:validation]', () => {
    expect(() => importLayoutProfileFile('x'.repeat(LAYOUT_IMPORT_LIMITS.bytes + 1), 'n', NOW)).toThrow();
    let deep: Record<string, unknown> = {};
    const top = deep;
    for (let i = 0; i < LAYOUT_IMPORT_LIMITS.depth + 2; i += 1) { deep.next = {}; deep = deep.next as Record<string, unknown>; }
    expect(sanitizeUntrusted({ profile: top }).scan.ok).toBe(false);
    expect(sanitizeUntrusted(Array.from({ length: LAYOUT_IMPORT_LIMITS.nodes + 1 }, () => 1)).scan.ok).toBe(false);
    expect(() => importLayoutProfileFile(file(work, { version: 7 }), 'n', NOW)).toThrow(/newer/);
    expect(importLayoutProfileFile(file(work, { version: 7, compat: 1 }), 'n', NOW).profile.name).toBe('Work');
    expect(() => importLayoutProfileFile('{not json', 'n', NOW)).toThrow();
    expect(() => importLayoutProfileFile(JSON.stringify({ format: 'something-else', profile: work }), 'n', NOW)).toThrow();
  });
});

describe('[contract:layouts.preservation.stableIds] stable IDs, renames and retirements', () => {
  it('no current ID is shadowed and the shipped tables are consistent [contract:layouts.preservation.stableIds:validation]', () => {
    expect(checkIdTables(STABLE_ID_TABLES, isCurrentId)).toEqual([]);
    for (const kind of ['module', 'view', 'action', 'setting', 'widget', 'surface', 'placement', 'container'] as const) {
      const ids = currentIds(kind);
      expect(ids.length).toBeGreaterThan(0);
      expect(new Set(ids).size).toBe(ids.length);
    }
  });

  it('every ID in every recorded capability baseline is current, or reaches a current ID or a retirement through the tables [contract:layouts.preservation.stableIds:validation]', () => {
    // The recorded baselines (release/baselines/manifests) hold the IDs of published releases; a stored layout may name any of them.
    const KINDS = { modules: 'module', views: 'view', actions: 'action', settings: 'setting', widgets: 'widget', surfaces: 'surface' } as const;
    const files = readdirSync('release/baselines/manifests').filter(name => name.endsWith('.json'));
    expect(files.length).toBeGreaterThanOrEqual(5);
    const unresolved: string[] = [];
    let checked = 0;
    for (const file of files) {
      const manifest = JSON.parse(readFileSync(`release/baselines/manifests/${file}`, 'utf8')) as Record<string, Array<{ id: string }>>;
      for (const [key, kind] of Object.entries(KINDS)) {
        for (const { id } of manifest[key] ?? []) {
          checked += 1;
          // Current, renamed to a current ID, or retired (checkIdTables requires every retirement to state its fallback).
          if (resolveStableId(kind, id, isCurrentId).status === 'unknown') unresolved.push(`${file} ${kind} ${id}`);
        }
      }
    }
    expect(checked).toBeGreaterThan(1_000);
    expect(unresolved).toEqual([]);
  });

  it('follows rename chains, stops at cycles, and resolves retirements to their fallback [contract:layouts.preservation.stableIds:migration]', () => {
    const tables: StableIdTables = {
      aliases: [
        { kind: 'surface', from: 'a.old', to: 'a.mid', since: '5.1.12', reason: 'r' },
        { kind: 'surface', from: 'a.mid', to: 'today.section.summary', since: '5.1.13', reason: 'r' },
        { kind: 'surface', from: 'loop.1', to: 'loop.2', since: '5.1.12', reason: 'r' },
        { kind: 'surface', from: 'loop.2', to: 'loop.1', since: '5.1.12', reason: 'r' },
      ],
      retirements: [{ kind: 'surface', id: 'gone.part', since: '5.1.12', reason: 'Removed with authorization', fallback: 'A note in its place', replacement: 'today.section.notes' }],
    };
    expect(canonicalId('surface', 'a.old', tables)).toBe('today.section.summary');
    expect(canonicalId('surface', 'loop.1', tables)).toBe('loop.2');
    expect(resolveStableId('surface', 'a.old', isCurrentId, tables)).toMatchObject({ status: 'renamed', id: 'today.section.summary', chain: ['a.old', 'a.mid', 'today.section.summary'] });
    expect(resolveStableId('surface', 'gone.part', isCurrentId, tables)).toMatchObject({ status: 'retired', retirement: { fallback: 'A note in its place' } });
    expect(resolveStableId('surface', 'never.existed', isCurrentId, tables)).toMatchObject({ status: 'unknown' });
    expect(checkIdTables(tables, isCurrentId).join(' ')).toMatch(/loop\.1/);
  });

  it('a stored layout under a renamed ID reads under the new ID, and a current entry wins over an aliased one [contract:layouts.preservation.stableIds:migration]', () => {
    const tables: StableIdTables = {
      aliases: [
        { kind: 'module', from: 'tunes', to: 'music', since: '5.1.12', reason: 'r' },
        { kind: 'surface', from: 'today.section.overview', to: 'today.section.summary', since: '5.1.12', reason: 'r' },
      ],
      retirements: [],
    };
    withStableIdTables(tables, () => {
      const layout = normalizeDeviceLayout({ version: 1, contexts: { default: {
        moduleOverrides: { tunes: 'phone', music: 'advanced' }, activeLayoutProfileId: null,
        customizations: { 'tunes::phone': { preset: 'power' }, 'today::phone': { hide: ['today.section.overview'] } },
      } } }).contexts.default;
      expect(layout.moduleOverrides.music).toBe('advanced');
      expect(layout.moduleOverrides.tunes).toBeUndefined();
      expect(layout.customizations['music::phone']).toMatchObject({ preset: 'power' });
      expect(layout.customizations['today::phone'].hide).toEqual(['today.section.summary']);
    });
  });
});
