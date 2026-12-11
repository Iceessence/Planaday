// @vitest-environment node
// Prompt 2.0: one invalid queued operation must not block the rest of the sync queue, and a damaged record received
// from another device must not replace a usable copy or disappear. The server's validation stays strict. Runs against
// a live fixture server with two authorized devices of one account. All identities and values are synthetic fixtures.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildFixtureServer } from './helpers/serverFixture';
import { seedProtectedSettings } from './credentialFixtures';
import { resetCredentialStoreForTests } from '../src/core/credentialStore';
import { db, getOrInitSettings } from '../src/core/db';
import { createRecord, repairDamagedRecord, resolveHeldOperation, REPAIR_REVISION_LABEL, updateRecord } from '../src/core/repository';
import { runSyncCycle, stopSyncDaemon, SYNC_INVALID_REVISION_LABEL } from '../src/core/sync';
import { pendingOperationIssue, recordRenderIssue } from '../src/core/recordValidation';
import type { LifeRecord, OutboxOp } from '../src/core/types';

const PASSPHRASE = 'OwnerStrongPassword17!';
const WORKSPACE = 'ws_personal';
const cleanups: Array<() => Promise<void>> = [];
interface Account { token: string; userId: string; deviceId: string }
interface Env { base: string; serverId: string; a: Account; b: Account }

async function post(base: string, url: string, body: unknown, token?: string) {
  return fetch(`${base}${url}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
}

async function startServer(): Promise<Env> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'planaday-sync-batch-'));
  const server = await buildFixtureServer({ dataDir: dir, requireAuth: true });
  await server.app.listen({ host: '127.0.0.1', port: 0 });
  const address = server.app.server.address();
  const base = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
  cleanups.push(async () => {
    server.app.server.closeAllConnections();
    await server.app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const setup = await post(base, '/api/auth/setup', { setupCode: server.setupCode, ownerName: 'Owner', passphrase: PASSPHRASE, deviceId: 'dev_a', deviceLabel: 'Phone A' });
  expect(setup.status).toBe(200);
  const a = await setup.json() as { token: string; userId: string };
  const signB = await post(base, '/api/auth/signin', { passphrase: PASSPHRASE, deviceId: 'dev_b', deviceLabel: 'Windows B' });
  expect(signB.status).toBe(200);
  const b = await signB.json() as { token: string; userId: string };
  const { serverId } = await (await fetch(`${base}/api/health`)).json() as { serverId: string };
  return { base, serverId, a: { ...a, deviceId: 'dev_a' }, b: { ...b, deviceId: 'dev_b' } };
}

async function useDevice(env: Env, account: Account) {
  stopSyncDaemon();
  await Promise.all(db.tables.map(table => table.clear()));
  resetCredentialStoreForTests();
  const settings = await getOrInitSettings();
  await seedProtectedSettings({
    ...settings, deviceId: account.deviceId, onboardingCompleted: true, operatingMode: 'docker-sync', syncServerUrl: env.base,
    syncFallbackUrl: '', syncAuthToken: account.token, signedInUserId: account.userId, signedInServerId: env.serverId,
    lastSyncServerId: env.serverId, lastSyncSeq: 0, activeWorkspaceId: WORKSPACE,
    workspaces: [{ id: WORKSPACE, name: 'Personal', emoji: '🏠', color: '#a97434' }],
    syncPolicy: { mode: 'manual', inactivityDelaySec: 1, maxDelaySec: 5, scheduledIntervalMin: 15, wifiOnly: false, chargingOnly: false, selectiveWorkspaceIds: [] },
  });
}

const sync = () => runSyncCycle(fetch, { manual: true });

async function serverRecords(env: Env): Promise<Map<string, LifeRecord>> {
  const res = await fetch(`${env.base}/api/sync/pull?since=0`, { headers: { Authorization: `Bearer ${env.a.token}` } });
  expect(res.status).toBe(200);
  return new Map((await res.json() as { records: LifeRecord[] }).records.map(record => [record.id, record]));
}

const wire = (op: OutboxOp) => ({ opId: op.opId, recordId: op.recordId, operation: op.operation, baseRev: op.baseRev, ...(op.record ? { record: op.record } : {}) });

afterEach(async () => {
  stopSyncDaemon();
  while (cleanups.length) await cleanups.pop()!();
  await Promise.all(db.tables.map(table => table.clear()));
});

describe('Prompt 2.0: invalid pending operations', () => {
  it('holds an invalid operation and the later changes to the same item, while every other item syncs', async () => {
    const env = await startServer();
    await useDevice(env, env.a);
    const held = await createRecord('task', 'Held task', {});
    const first = await sync();
    expect(first.status).toBe('synced');
    expect((await serverRecords(env)).get(held.id)?.rev).toBe(1);

    // A queued copy the server would refuse (its details are not an object), then a later valid edit of the same task.
    const damagedCopy = { ...held, rev: 2, payload: 'damaged' as unknown as Record<string, unknown> };
    const bad: OutboxOp = { opId: 'op_damaged', recordId: held.id, operation: 'upsert', record: damagedCopy, baseRev: 1, createdAt: new Date().toISOString(), attempts: 0 };
    await db.outbox.put(bad);
    expect(pendingOperationIssue(bad)).toMatch(/incomplete or damaged/);
    await updateRecord(held.id, current => ({ ...current, title: 'Held task, edited' }));
    expect(await db.outbox.where('recordId').equals(held.id).count()).toBe(2);
    const other = await createRecord('task', 'Independent task', {});

    // The server keeps refusing such a batch as a whole.
    const refused = await post(env.base, '/api/sync/push', { deviceId: 'dev_a', operations: [wire((await db.outbox.where('recordId').equals(other.id).first())!), wire(bad)] }, env.a.token);
    expect(refused.status).toBe(400);
    expect((await serverRecords(env)).has(other.id)).toBe(false);

    expect(await sync()).toMatchObject({ status: 'deferred', pendingCount: 2, lastSyncAt: first.lastSyncAt });
    const remote = await serverRecords(env);
    expect(remote.get(other.id)?.title).toBe('Independent task');
    expect(remote.get(held.id)?.rev).toBe(1);
    expect(remote.get(held.id)?.title).toBe('Held task');
    const queued = await db.outbox.where('recordId').equals(held.id).toArray();
    expect(queued).toHaveLength(2);
    expect(queued.find(op => op.opId === 'op_damaged')?.lastError).toMatch(/incomplete or damaged/);
    expect(await db.outbox.where('recordId').equals(other.id).count()).toBe(0);

    // The person chooses to send this device's current copy instead. The held change is kept in History.
    await resolveHeldOperation('op_damaged', 'send-local');
    expect((await db.revisions.where('recordId').equals(held.id).toArray()).some(rev => rev.label === REPAIR_REVISION_LABEL && rev.content.includes('op_damaged'))).toBe(true);
    expect(await sync()).toMatchObject({ status: 'synced', pendingCount: 0 });
    expect((await serverRecords(env)).get(held.id)?.title).toBe('Held task, edited');
    expect(await db.outbox.count()).toBe(0);
  });

  it('holds an operation without a valid revision, and discarding it keeps a copy in History', async () => {
    const env = await startServer();
    await useDevice(env, env.a);
    const task = await createRecord('task', 'Queued task', {});
    const [op] = await db.outbox.where('recordId').equals(task.id).toArray();
    await db.outbox.put({ ...op, baseRev: 'one' as unknown as number });
    const fine = await createRecord('task', 'Fine task', {});
    await sync();
    const remote = await serverRecords(env);
    expect(remote.has(fine.id)).toBe(true);
    expect(remote.has(task.id)).toBe(false);
    expect((await db.outbox.get(op.opId))?.lastError).toMatch(/required field/);

    await resolveHeldOperation(op.opId, 'discard');
    expect(await db.outbox.get(op.opId)).toBeUndefined();
    expect((await db.revisions.where('recordId').equals(task.id).toArray()).some(rev => rev.content.includes(op.opId))).toBe(true);
    expect(await db.records.get(task.id)).toBeTruthy();
  });
});

describe('A7 sync delivery and confirmation', () => {
  it('keeps an unacknowledged change queued after the server commits and retries it without a second write', async () => {
    const env = await startServer();
    await useDevice(env, env.a);
    const existing = await createRecord('task', 'Unrelated confirmed task', { minutes: 7 });
    const confirmed = await sync();
    const queued = await createRecord('task', 'Unacknowledged task', { minutes: 21 });
    const originalOps = await db.outbox.toArray();
    const dropReply: typeof fetch = async (input, init) => {
      const response = await fetch(input, init);
      if (String(input).endsWith('/api/sync/push') && response.ok) {
        await response.arrayBuffer();
        throw new TypeError('Fixture lost the connection after the write');
      }
      return response;
    };

    const uncertain = await runSyncCycle(dropReply, { manual: true });
    expect(uncertain.status).not.toBe('synced');
    expect(uncertain).toMatchObject({ pendingCount: 1, lastSyncAt: confirmed.lastSyncAt });
    expect(await db.outbox.toArray()).toEqual(originalOps);
    const committed = await serverRecords(env);
    expect(committed.get(queued.id)).toMatchObject({ id: queued.id, rev: 1, title: queued.title, payload: queued.payload });

    expect(await sync()).toMatchObject({ status: 'synced', pendingCount: 0 });
    expect(await db.outbox.toArray()).toEqual([]);
    expect(await serverRecords(env)).toEqual(committed);
    expect((await db.records.get(existing.id))).toEqual(existing);
  });

  it.each(['missing acknowledgements', 'missing pull records', 'malformed pull entry', 'duplicate record identity'])('preserves the confirmed sync position after %s', async (fault) => {
    const env = await startServer();
    await useDevice(env, env.a);
    await createRecord('task', 'Previously confirmed task', {});
    const confirmed = await sync();
    const cursor = (await getOrInitSettings()).lastSyncSeq;
    const next = await createRecord('task', 'Still recoverable', { minutes: 17 });
    const damagedReply: typeof fetch = async (input, init) => {
      const url = new URL(String(input));
      if (url.pathname === '/api/sync/push' && fault === 'missing acknowledgements') {
        return Response.json({ seq: cursor });
      }
      if (url.pathname === '/api/sync/pull' && fault !== 'missing acknowledgements') {
        const reply = { seq: cursor + 40 };
        return Response.json(fault === 'missing pull records' ? reply : {
          ...reply, records: fault === 'malformed pull entry' ? [null] : [next, next],
        });
      }
      return fetch(input, init);
    };

    expect(await runSyncCycle(damagedReply, { manual: true })).toMatchObject({ status: 'error', lastSyncAt: confirmed.lastSyncAt });
    expect((await getOrInitSettings()).lastSyncSeq).toBe(cursor);
    expect(await db.records.get(next.id)).toEqual(next);
    expect(await db.outbox.count()).toBe(fault === 'missing acknowledgements' ? 1 : 0);
    expect(await sync()).toMatchObject({ status: 'synced', pendingCount: 0 });
    expect((await serverRecords(env)).get(next.id)).toMatchObject({ id: next.id, rev: 1, payload: next.payload });
  });
});

describe('Prompt 2.0: damaged records received through sync', () => {
  it('keeps a usable local copy, preserves the damaged one and stores a new damaged item apart for repair', async () => {
    const env = await startServer();
    await useDevice(env, env.a);
    const shared = await createRecord('chore', 'Shared chore', { room: 'Kitchen', intervalDays: 7, checklist: [], linkedSupplies: [], completions: [], nextDueDate: '2026-11-25' });
    await sync();

    // Another device (or an older release) sends copies without a due date. The server accepts them as before.
    const damagedShared = { ...(await serverRecords(env)).get(shared.id)!, rev: 2, deviceId: 'dev_b', payload: { room: 'Kitchen', intervalDays: 7 } };
    const newDamaged = { ...damagedShared, id: 'chore_from_b', title: 'New chore from B', rev: 1 };
    const pushed = await post(env.base, '/api/sync/push', { deviceId: 'dev_b', operations: [
      { opId: 'op_b_1', recordId: shared.id, operation: 'upsert', baseRev: 1, record: damagedShared },
      { opId: 'op_b_2', recordId: newDamaged.id, operation: 'upsert', baseRev: 0, record: newDamaged },
    ] }, env.b.token);
    expect(pushed.status).toBe(200);

    await sync();
    const local = await db.records.get(shared.id);
    expect(local?.rev).toBe(1);
    expect(recordRenderIssue(local)).toBeUndefined();
    const preserved = await db.revisions.where('recordId').equals(shared.id).toArray();
    expect(preserved.some(rev => rev.label === SYNC_INVALID_REVISION_LABEL && rev.content.includes('"rev":2'))).toBe(true);
    const stored = await db.records.get('chore_from_b');
    expect(stored).toBeTruthy();
    expect(recordRenderIssue(stored)).toMatch(/due date/);
    // Nothing damaged is pushed back.
    await sync();
    expect(await db.outbox.count()).toBe(0);

    // Repair on this device sends a usable copy to everyone.
    await repairDamagedRecord('chore_from_b', '2026-11-20');
    await sync();
    const repaired = (await serverRecords(env)).get('chore_from_b');
    expect(recordRenderIssue(repaired)).toBeUndefined();
    expect((repaired?.payload as { nextDueDate?: string }).nextDueDate).toBe('2026-11-20');
  });
});
