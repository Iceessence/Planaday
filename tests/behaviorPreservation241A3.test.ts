// Prompt 2.4.1A3 (Checkpoints H and K): behavior that a registry entry cannot show. Each test drives the real
// implementation through a state transition and reads the result back from where it is stored; the expected values are
// the inputs the test chose or the requirement's own words, never values computed by the code under test. No module
// under test is mocked.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/core/db';
import { createRecord, performUndo, updateRecord } from '../src/core/repository';
import { ACTION_REGISTRY, actionAvailability, type ActionDefinition } from '../src/core/registry/actionRegistry';
import { createDefaultSettings } from '../src/core/db';
import {
  BUILTIN_LAYOUT_PROFILES, normalizeDeviceLayout, normalizeLayoutProfile, type DeviceLayoutPrefs, type ModuleCustomization,
} from '../src/core/layout/layoutPrefs';

async function clearAll() {
  await Promise.all(db.tables.map(table => table.clear()));
}

describe('a created task is stored, queued and can be undone [contract:tasks.create.persists:persistence,offline,sync,workflow]', () => {
  beforeEach(clearAll);
  afterEach(clearAll);

  it('stores the task with its title, status and workspace, without a connection', async () => {
    const created = await createRecord('task', 'Renew the passport', { priority: 'high' }, { status: 'active' });
    const stored = await db.records.get(created.id);
    expect(stored?.title).toBe('Renew the passport');
    expect(stored?.type).toBe('task');
    expect(stored?.status).toBe('active');
    expect(stored?.deletedAt ?? null).toBeNull();
    expect((stored?.payload as { priority?: string }).priority).toBe('high');
    expect(stored?.workspaceId).toBe(created.workspaceId);
  });

  it('Undo of the creation moves only that task out of view and queues the change', async () => {
    const keep = await createRecord('task', 'Book the dentist', {}, { status: 'active' });
    const created = await createRecord('task', 'Call the plumber', {}, { status: 'active' });
    const undone = await performUndo();
    expect(undone.ok).toBe(true);
    const stored = await db.records.get(created.id);
    expect(stored?.deletedAt).toBeTruthy();
    expect((await db.records.get(keep.id))?.deletedAt ?? null).toBeNull();
    // The queued operation for the record now carries the removal, so the server learns of the undo too.
    const queued = (await db.outbox.where('recordId').equals(created.id).toArray()).sort((a, b) => (a.record?.rev ?? 0) - (b.record?.rev ?? 0)).at(-1);
    expect(queued?.record?.deletedAt).toBeTruthy();
    expect(queued?.record?.rev).toBe(stored?.rev);
  });
});

describe('every change waits in the outbox until the server has it [contract:sync.outbox.queued:offline,sync]', () => {
  beforeEach(clearAll);
  afterEach(clearAll);

  it('queues a creation and an edit, each with the revision it wrote', async () => {
    const created = await createRecord('task', 'Pack for the trip', {}, { status: 'active' });
    const queuedCreation = await db.outbox.where('recordId').equals(created.id).toArray();
    expect(queuedCreation.map(op => op.record?.rev)).toEqual([created.rev]);
    expect(queuedCreation[0]?.record?.title).toBe('Pack for the trip');
    const updated = await updateRecord(created.id, { title: 'Pack for the trip on Friday' });
    const ops = await db.outbox.where('recordId').equals(created.id).toArray();
    const revisions = ops.map(op => op.record?.rev).sort();
    expect(ops.length).toBeGreaterThanOrEqual(1);
    expect(revisions).toContain(updated?.rev);
    expect(ops.every(op => typeof op.opId === 'string' && op.opId.length > 0)).toBe(true);
    const newest = ops.find(op => op.record?.rev === updated?.rev);
    expect(newest?.record?.title).toBe('Pack for the trip on Friday');
  });
});

describe('every placement runs the same checked action path [contract:actions.execution.safe:permission,offline,presentation]', () => {
  const settings = createDefaultSettings();
  const owned: ActionDefinition = { ...ACTION_REGISTRY.find(a => a.offline)!, id: 'fixture.ownerOnly', permission: 'owner' };

  it('refuses an owner-only action for a member and for a signed-out person, and allows the owner', () => {
    expect(actionAvailability(owned, { settings: { ...settings, signedInUserId: 'usr_member', signedInRole: 'member' }, online: true, previewing: false } as never))
      .toEqual({ available: false, reason: 'Only the server owner can do this.' });
    expect(actionAvailability(owned, { settings: { ...settings, signedInUserId: null, signedInRole: undefined }, online: true, previewing: false } as never).available).toBe(false);
    expect(actionAvailability(owned, { settings: { ...settings, signedInUserId: 'usr_owner', signedInRole: 'owner' }, online: true, previewing: false } as never))
      .toEqual({ available: true });
  });

  it('refuses an action that needs a connection while offline, from any placement, and runs it online', () => {
    const needsServer: ActionDefinition = { ...ACTION_REGISTRY[0], id: 'fixture.needsServer', requires: { online: true } };
    const notOffline: ActionDefinition = { ...ACTION_REGISTRY[0], id: 'fixture.notOffline', offline: false };
    for (const action of [needsServer, notOffline]) {
      for (const placement of action.placements) {
        expect(actionAvailability({ ...action, defaultPlacement: placement }, { settings, online: false, previewing: false } as never))
          .toEqual({ available: false, reason: 'Needs a connection.' });
      }
      expect(actionAvailability(action, { settings, online: true, previewing: false } as never)).toEqual({ available: true });
    }
  });

  it('refuses every registered action while a layout is previewed, and each online-only action offline', () => {
    for (const action of ACTION_REGISTRY) {
      expect(actionAvailability(action, { settings, online: true, previewing: true } as never).available).toBe(false);
      const offline = actionAvailability(action, { settings, online: false, previewing: false } as never);
      if (action.requires?.online || !action.offline) expect(offline).toEqual({ available: false, reason: 'Needs a connection.' });
    }
  });
});

describe('a saved custom layout keeps its placements [contract:layouts.profiles.placements:persistence,restart,import_export]', () => {
  const saved: ModuleCustomization = {
    preset: 'power',
    show: ['tasks.filters'],
    hide: ['tasks.summary'],
    placement: { 'tasks.create': 'primaryToolbar', 'tasks.search': 'header' },
    order: { primaryToolbar: ['tasks.create', 'tasks.sort'], header: ['tasks.search'] },
    density: 'compact',
  };

  it('reads back every saved placement, order, shown and hidden element after a restart', () => {
    const state: DeviceLayoutPrefs = normalizeDeviceLayout({
      version: 1,
      contexts: { default: { moduleOverrides: { tasks: 'computer' }, customizations: { 'tasks::computer': saved } } },
    });
    // A restart reads the stored JSON again.
    const reread = normalizeDeviceLayout(JSON.parse(JSON.stringify(state)));
    const kept = reread.contexts.default.customizations['tasks::computer'];
    expect(kept.preset).toBe('power');
    expect(kept.show).toEqual(['tasks.filters']);
    expect(kept.hide).toEqual(['tasks.summary']);
    expect(kept.placement).toEqual({ 'tasks.create': 'primaryToolbar', 'tasks.search': 'header' });
    expect(kept.order).toEqual({ primaryToolbar: ['tasks.create', 'tasks.sort'], header: ['tasks.search'] });
    expect(kept.density).toBe('compact');
    expect(reread.contexts.default.moduleOverrides.tasks).toBe('computer');
  });

  it('keeps the placements of an exported and imported profile', () => {
    const exported = JSON.stringify({
      id: 'profile_planning', name: 'Planning', version: 1, defaultMode: 'advanced', moduleOverrides: { tasks: 'computer' },
      customizations: { 'tasks::computer': saved }, deviceClass: 'desktop', createdAt: '2027-01-01T00:00:00.000Z', updatedAt: '2027-01-01T00:00:00.000Z',
    });
    const imported = normalizeLayoutProfile(JSON.parse(exported));
    expect(imported?.customizations['tasks::computer']?.placement).toEqual(saved.placement);
    expect(imported?.customizations['tasks::computer']?.order).toEqual(saved.order);
    expect(imported?.moduleOverrides).toEqual({ tasks: 'computer' });
  });

  it('offers the built-in profiles, each reading back unchanged', () => {
    expect(BUILTIN_LAYOUT_PROFILES.length).toBeGreaterThanOrEqual(7);
    for (const profile of BUILTIN_LAYOUT_PROFILES) {
      const reread = normalizeLayoutProfile(JSON.parse(JSON.stringify(profile)));
      expect(reread?.moduleOverrides).toEqual(profile.moduleOverrides);
      expect(Object.keys(reread?.customizations ?? {})).toEqual(Object.keys(profile.customizations));
    }
  });
});
