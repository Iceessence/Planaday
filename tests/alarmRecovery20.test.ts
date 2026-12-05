// @vitest-environment node
// Prompt 2.0 (KI-114-1): restored, unsent alarm changes are held until the person decides, then replayed once and only
// against the revision they were made for. Runs against a live fixture server with two authorized devices of one
// account, a replacement device and a second account. All identities and values are synthetic fixtures.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildFixtureServer } from './helpers/serverFixture';
import { seedProtectedSettings } from './credentialFixtures';
import { resetCredentialStoreForTests } from '../src/core/credentialStore';
import { db, getOrInitSettings } from '../src/core/db';
import { createRecord, softDeleteRecord, updateRecord } from '../src/core/repository';
import { runSyncCycle, stopSyncDaemon } from '../src/core/sync';
import { exportFullJsonBackup } from '../src/core/backup';
import { restoreBackupFile } from '../src/core/restore';
import { alarmRecoveryReceiptId, describeAlarmRecovery, listAlarmRecoveries, reviewRecoveredAlarm } from '../src/core/alarmRecovery';
import type { LifeRecord, OutboxOp } from '../src/core/types';

const PASSPHRASE = 'OwnerStrongPassword17!';
const WORKSPACE = 'ws_personal';
const cleanups: Array<() => Promise<void>> = [];

interface Account { token: string; userId: string; deviceId: string }
interface Env { base: string; serverId: string; a: Account; b: Account; c: Account; other: Account }

const daily = (extra: Record<string, unknown> = {}) => ({
  time: '06:45', profile: 'Workday', enabled: true, scheduleType: 'recurring', repeatDays: [0, 1, 2, 3, 4, 5, 6],
  scheduleDate: null, ringtone: 'sunrise_harp', volume: 80, vibrate: true, challenge: 'none', volumeRampSec: 0,
  snoozeMin: 9, maxSnoozes: 3, skipNext: false, ...extra,
});

async function post(base: string, url: string, body: unknown, token?: string) {
  return fetch(`${base}${url}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
}

async function startServer(): Promise<Env> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'planaday-alarm-recovery-'));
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
  const signIn = async (deviceId: string, deviceLabel: string) => {
    const res = await post(base, '/api/auth/signin', { passphrase: PASSPHRASE, deviceId, deviceLabel });
    expect(res.status).toBe(200);
    return { ...(await res.json() as { token: string; userId: string }), deviceId };
  };
  const b = await signIn('dev_b', 'Windows B');
  const c = await signIn('dev_c', 'Replacement phone C');
  expect((await post(base, '/api/users/register', { username: 'robin', displayName: 'Robin', passphrase: 'RobinStrongPassword17!' }, a.token)).status).toBe(200);
  const otherRes = await post(base, '/api/users/signin', { username: 'robin', passphrase: 'RobinStrongPassword17!', deviceId: 'dev_robin', deviceLabel: 'Robin phone' });
  expect(otherRes.status).toBe(200);
  const otherJson = await otherRes.json() as { token: string; user: { userId: string } };
  const { serverId } = await (await fetch(`${base}/api/health`)).json() as { serverId: string };
  return {
    base, serverId, a: { ...a, deviceId: 'dev_a' }, b, c,
    other: { token: otherJson.token, userId: otherJson.user.userId, deviceId: 'dev_robin' },
  };
}

/** Switch this test's single local database to a device. Without `keepData` the device starts empty. */
async function useDevice(env: Env, account: Account, keepData = false) {
  stopSyncDaemon();
  if (!keepData) await Promise.all(db.tables.map(table => table.clear()));
  resetCredentialStoreForTests();
  const settings = await getOrInitSettings();
  await seedProtectedSettings({
    ...settings,
    deviceId: account.deviceId,
    onboardingCompleted: true,
    operatingMode: 'docker-sync',
    syncServerUrl: env.base,
    syncFallbackUrl: '',
    syncAuthToken: account.token,
    signedInUserId: account.userId,
    signedInServerId: env.serverId,
    lastSyncServerId: env.serverId,
    lastSyncSeq: keepData ? settings.lastSyncSeq : 0,
    activeWorkspaceId: WORKSPACE,
    workspaces: [{ id: WORKSPACE, name: 'Personal', emoji: '🏠', color: '#a97434' }],
    syncPolicy: { mode: 'manual', inactivityDelaySec: 1, maxDelaySec: 5, scheduledIntervalMin: 15, wifiOnly: false, chargingOnly: false, selectiveWorkspaceIds: [] },
  });
}

const sync = (fetchImpl: typeof fetch = fetch) => runSyncCycle(fetchImpl, { manual: true });

async function serverCopy(env: Env, id: string, token = env.a.token): Promise<LifeRecord | undefined> {
  const res = await fetch(`${env.base}/api/sync/pull?since=0`, { headers: { Authorization: `Bearer ${token}` } });
  expect(res.status).toBe(200);
  const json = await res.json() as { records: LifeRecord[] };
  return json.records.find(record => record.id === id);
}

const payloadOf = (record: LifeRecord | undefined) => record?.payload as Record<string, unknown> | undefined;
const heldOps = async (): Promise<OutboxOp[]> => listAlarmRecoveries();

/**
 * Device A creates an alarm and syncs it (server revision 1), then changes it without syncing and makes a backup.
 * The backup therefore carries one unsent alarm change made against revision 1.
 */
async function backupWithUnsentChange(env: Env, initial: Record<string, unknown>, change: Record<string, unknown>) {
  await useDevice(env, env.a);
  const alarm = await createRecord('alarm', 'Wake up', daily(initial));
  await sync();
  expect((await serverCopy(env, alarm.id))?.rev).toBe(1);
  await updateRecord(alarm.id, current => ({ ...current, payload: { ...current.payload, ...change } }));
  const backup = await exportFullJsonBackup();
  const pending = (JSON.parse(backup) as { pendingOutbox: { operations: OutboxOp[] } }).pendingOutbox.operations;
  expect(pending).toHaveLength(1);
  expect(pending[0]).toMatchObject({ recordId: alarm.id, baseRev: 1 });
  return { alarmId: alarm.id, backup, opId: pending[0].opId };
}

async function restoreOn(env: Env, account: Account, backup: string, keepData = false) {
  await useDevice(env, account, keepData);
  return restoreBackupFile(new Blob([backup]), { categories: ['records', 'outbox'] });
}

afterEach(async () => {
  stopSyncDaemon();
  while (cleanups.length) await cleanups.pop()!();
  await Promise.all(db.tables.map(table => table.clear()));
});

describe('Prompt 2.0 KI-114-1: restored alarm changes are held for a decision', () => {
  it('holds a restored, unsent enabled alarm change: nothing is switched on, sent or turned into a conflict', async () => {
    const env = await startServer();
    const { alarmId, backup, opId } = await backupWithUnsentChange(env, { enabled: false }, { enabled: true, time: '07:10' });
    const { report } = await restoreOn(env, env.a, backup);
    expect(report.outbox).toMatchObject({ restored: 1, awaitingAlarmReview: 1 });
    expect(report.warnings.join(' ')).toMatch(/held for your review/);

    const [held] = await heldOps();
    expect(held).toMatchObject({ opId, recordId: alarmId, baseRev: 1 });
    expect(held.alarmRecovery?.importedLocally).toBe(true);
    expect(payloadOf(await db.records.get(alarmId))?.enabled).toBe(false);
    expect(await db.syncConflicts.filter(row => !row.resolved).count()).toBe(0);
    const item = describeAlarmRecovery(held, await getOrInitSettings());
    expect(item).toMatchObject({ status: 'held', deletes: false, needsServerConfirmation: false, original: { time: '07:10', enabled: true } });

    // Hold without replay: repeated sync cycles leave the server, the local alarm and the held change untouched.
    await sync();
    await sync();
    const remote = await serverCopy(env, alarmId);
    expect(remote?.rev).toBe(1);
    expect(payloadOf(remote)).toMatchObject({ enabled: false, time: '06:45' });
    expect(payloadOf(await db.records.get(alarmId))?.enabled).toBe(false);
    expect((await heldOps()).map(op => op.opId)).toEqual([opId]);
  });

  it('holds a restored change that switched an alarm off, so another device is not disabled without a decision', async () => {
    const env = await startServer();
    const { alarmId, backup } = await backupWithUnsentChange(env, { enabled: true }, { enabled: false });
    const { report } = await restoreOn(env, env.a, backup);
    expect(report.outbox?.awaitingAlarmReview).toBe(1);
    await sync();
    expect(payloadOf(await serverCopy(env, alarmId))?.enabled).toBe(true);
    const [held] = await heldOps();
    expect(describeAlarmRecovery(held, await getOrInitSettings()).original?.enabled).toBe(false);

    await reviewRecoveredAlarm(held.opId, 'original');
    await sync();
    const remote = await serverCopy(env, alarmId);
    expect(remote?.rev).toBe(2);
    expect(payloadOf(remote)?.enabled).toBe(false);
    expect(await db.outbox.count()).toBe(0);
  });

  it('approving the original state sends it once, schedules it here and reaches the other device', async () => {
    const env = await startServer();
    const later = Date.now() + 3_600_000;
    const { alarmId, backup, opId } = await backupWithUnsentChange(env, { enabled: false },
      { enabled: true, time: '07:10', snoozedUntilMs: later, snoozeCount: 2, ringingSinceMs: Date.now() - 60_000 });
    await restoreOn(env, env.a, backup);
    await reviewRecoveredAlarm(opId, 'original');
    const approved = (await heldOps())[0];
    expect(describeAlarmRecovery(approved, await getOrInitSettings())).toMatchObject({ status: 'approved', choice: 'original' });

    await sync();
    const remote = await serverCopy(env, alarmId);
    expect(remote?.rev).toBe(3);
    expect(payloadOf(remote)).toMatchObject({ enabled: true, time: '07:10' });
    // Ring state from the backup (an old snooze, a ring in progress) is never carried to the server or a later day.
    for (const key of ['snoozedUntilMs', 'snoozeCount', 'ringingSinceMs']) expect(payloadOf(remote)).not.toHaveProperty(key);
    const local = await db.records.get(alarmId);
    expect(local?.rev).toBe(3);
    expect(payloadOf(local)).toMatchObject({ enabled: true, time: '07:10' });
    expect(await db.outbox.count()).toBe(0);
    expect((await db.syncConflicts.get(alarmRecoveryReceiptId(opId)))?.alarmRecoveryReceipt).toBe('applied');

    // No duplicate delivery: later cycles and a second restore of the same backup do not send or hold it again.
    await sync();
    expect((await serverCopy(env, alarmId))?.rev).toBe(3);
    const again = await restoreBackupFile(new Blob([backup]), { categories: ['outbox'] });
    expect(again.report.outbox).toMatchObject({ restored: 0, alreadyQueued: 1 });
    expect(await db.outbox.count()).toBe(0);

    // Cross-device: the other authorized device receives the approved alarm.
    await useDevice(env, env.b);
    await sync();
    expect(payloadOf(await db.records.get(alarmId))).toMatchObject({ enabled: true, time: '07:10' });
  });

  it('approving it switched off keeps the restored settings but leaves the alarm off on every device', async () => {
    const env = await startServer();
    const { alarmId, backup, opId } = await backupWithUnsentChange(env, { enabled: false }, { enabled: true, time: '05:30' });
    await restoreOn(env, env.a, backup);
    await reviewRecoveredAlarm(opId, 'disabled');
    await sync();
    const remote = await serverCopy(env, alarmId);
    expect(payloadOf(remote)).toMatchObject({ enabled: false, time: '05:30' });
    expect(payloadOf(await db.records.get(alarmId))).toMatchObject({ enabled: false, time: '05:30' });
    await useDevice(env, env.b);
    await sync();
    expect(payloadOf(await db.records.get(alarmId))).toMatchObject({ enabled: false, time: '05:30' });
  });

  it('discarding drops only the pending change, keeps the restored alarm and is not undone by restoring again', async () => {
    const env = await startServer();
    const { alarmId, backup, opId } = await backupWithUnsentChange(env, { enabled: false }, { enabled: true });
    await restoreOn(env, env.a, backup);
    await reviewRecoveredAlarm(opId, 'discard');
    expect(await db.outbox.count()).toBe(0);
    expect(await db.records.get(alarmId)).toBeTruthy();
    expect(payloadOf(await db.records.get(alarmId))?.enabled).toBe(false);
    expect((await db.syncConflicts.get(alarmRecoveryReceiptId(opId)))?.alarmRecoveryReceipt).toBe('discarded');
    await sync();
    expect((await serverCopy(env, alarmId))?.rev).toBe(1);
    const again = await restoreBackupFile(new Blob([backup]), { categories: ['outbox'] });
    expect(again.report.outbox).toMatchObject({ alreadyQueued: 1, restored: 0 });
    expect(await db.outbox.count()).toBe(0);
  });

  it('keeps the decision pending across an app restart, then keep-held and approve work', async () => {
    const env = await startServer();
    const { alarmId, backup, opId } = await backupWithUnsentChange(env, { enabled: false }, { enabled: true });
    await restoreOn(env, env.a, backup);
    await reviewRecoveredAlarm(opId, 'original');
    await reviewRecoveredAlarm(opId, 'hold');
    expect(describeAlarmRecovery((await heldOps())[0], await getOrInitSettings()).status).toBe('held');

    // Restart: close and reopen the database as a relaunch or reboot would.
    stopSyncDaemon();
    db.close();
    await db.open();
    expect((await heldOps()).map(op => op.opId)).toEqual([opId]);
    await sync();
    expect((await serverCopy(env, alarmId))?.rev).toBe(1);
    expect((await heldOps())[0].alarmRecovery?.choice).toBeUndefined();

    await reviewRecoveredAlarm(opId, 'original');
    await sync();
    expect(payloadOf(await serverCopy(env, alarmId))?.enabled).toBe(true);
  });

  it('restored while offline stays held, and reconnecting does not send it before a decision', async () => {
    const env = await startServer();
    const { alarmId, backup, opId } = await backupWithUnsentChange(env, { enabled: false }, { enabled: true });
    await restoreOn(env, env.a, backup);
    const offline = (async () => { throw new TypeError('Failed to fetch'); }) as unknown as typeof fetch;
    await sync(offline);
    expect((await heldOps()).map(op => op.opId)).toEqual([opId]);
    await sync();
    expect((await serverCopy(env, alarmId))?.rev).toBe(1);
    expect(payloadOf(await db.records.get(alarmId))?.enabled).toBe(false);
    await reviewRecoveredAlarm(opId, 'original');
    await sync(offline);
    expect((await heldOps())[0].alarmRecovery?.choice).toBe('original');
    await sync();
    expect(payloadOf(await serverCopy(env, alarmId))?.enabled).toBe(true);
  });

  it('restoring the same backup twice holds the change once', async () => {
    const env = await startServer();
    const { backup, opId } = await backupWithUnsentChange(env, { enabled: false }, { enabled: true });
    await restoreOn(env, env.a, backup);
    const second = await restoreBackupFile(new Blob([backup]), { categories: ['records', 'outbox'] });
    expect(second.report.outbox).toMatchObject({ restored: 0, alreadyQueued: 1 });
    expect((await heldOps()).map(op => op.opId)).toEqual([opId]);
  });

  it('settles a change the server already acknowledged without sending it again', async () => {
    const env = await startServer();
    const { alarmId, backup, opId } = await backupWithUnsentChange(env, { enabled: false }, { enabled: true, time: '07:20' });
    await sync(); // Device A sends the change after the backup was made.
    expect((await serverCopy(env, alarmId))?.rev).toBe(2);
    await restoreOn(env, env.a, backup);
    expect((await heldOps()).map(op => op.opId)).toEqual([opId]);
    await sync();
    expect(payloadOf(await db.records.get(alarmId))?.enabled).toBe(false); // still held, not merged
    await reviewRecoveredAlarm(opId, 'original');
    await sync();
    expect((await serverCopy(env, alarmId))?.rev).toBe(2);
    expect(payloadOf(await db.records.get(alarmId))).toMatchObject({ enabled: true, time: '07:20' });
    expect((await db.syncConflicts.get(alarmRecoveryReceiptId(opId)))?.alarmRecoveryReceipt).toBe('applied');
  });

  it('never overwrites a newer revision made on another device', async () => {
    const env = await startServer();
    const { alarmId, backup, opId } = await backupWithUnsentChange(env, { enabled: true }, { time: '07:30' });
    await useDevice(env, env.b);
    await sync();
    await updateRecord(alarmId, current => ({ ...current, payload: { ...current.payload, time: '08:15' } }));
    await sync();
    expect((await serverCopy(env, alarmId))?.rev).toBe(2);

    await restoreOn(env, env.a, backup);
    await reviewRecoveredAlarm(opId, 'original');
    await sync();
    const remote = await serverCopy(env, alarmId);
    expect(remote?.rev).toBe(2);
    expect(payloadOf(remote)?.time).toBe('08:15');
    const [held] = await heldOps();
    const item = describeAlarmRecovery(held, await getOrInitSettings());
    expect(item.status).toBe('held');
    expect(item.problem).toMatch(/newer, deleted or missing/);
    await reviewRecoveredAlarm(opId, 'discard');
    expect(await db.outbox.count()).toBe(0);
  });

  it('never resurrects an alarm that was deleted on another device', async () => {
    const env = await startServer();
    const { alarmId, backup, opId } = await backupWithUnsentChange(env, { enabled: true }, { time: '07:40' });
    await useDevice(env, env.b);
    await sync();
    await softDeleteRecord(alarmId);
    await sync();
    expect((await serverCopy(env, alarmId))?.deletedAt).toBeTruthy();

    await restoreOn(env, env.a, backup);
    await sync();
    expect((await db.records.get(alarmId))?.deletedAt).toBeTruthy();
    await expect(reviewRecoveredAlarm(opId, 'original')).rejects.toThrow(/changed since the restore|deleted/);
    await reviewRecoveredAlarm(opId, 'discard');
    await sync();
    expect((await serverCopy(env, alarmId))?.deletedAt).toBeTruthy();
    expect((await db.records.get(alarmId))?.deletedAt).toBeTruthy();
  });

  it('works on a replacement authorized device of the same account', async () => {
    const env = await startServer();
    const { alarmId, backup, opId } = await backupWithUnsentChange(env, { enabled: false }, { enabled: true, time: '06:05' });
    const { report } = await restoreOn(env, env.c, backup);
    expect(report.outbox?.awaitingAlarmReview).toBe(1);
    const [held] = await heldOps();
    expect(describeAlarmRecovery(held, await getOrInitSettings()).needsServerConfirmation).toBe(false);
    await reviewRecoveredAlarm(opId, 'original');
    await sync();
    expect(payloadOf(await serverCopy(env, alarmId))).toMatchObject({ enabled: true, time: '06:05' });
    expect(payloadOf(await db.records.get(alarmId))).toMatchObject({ enabled: true, time: '06:05' });
  });

  it('asks before sending a change made for a different server, then creates it on the new one', async () => {
    const original = await startServer();
    const { alarmId, backup: made, opId } = await backupWithUnsentChange(original, { enabled: false }, { enabled: true });
    const replacement = await startServer();
    // The account moved to a replacement server (as in Prompt 1.12): the backup's sign-in names the new server, while the
    // unsent change still names the server it was made for.
    const moved = JSON.parse(made) as { settings: Record<string, unknown> };
    moved.settings.signedInServerId = replacement.serverId;
    const backup = JSON.stringify(moved);
    await restoreOn(replacement, replacement.a, backup);
    const [held] = await heldOps();
    expect(describeAlarmRecovery(held, await getOrInitSettings()).needsServerConfirmation).toBe(true);
    await expect(reviewRecoveredAlarm(opId, 'original')).rejects.toThrow(/different sync server/);
    await reviewRecoveredAlarm(opId, 'original', true);
    await sync();
    expect(payloadOf(await serverCopy(replacement, alarmId))?.enabled).toBe(true);
    expect((await serverCopy(original, alarmId))?.rev).toBe(1);
  });

  it('keeps an approval while the server is too old to recover alarms, and sends it after the update', async () => {
    const env = await startServer();
    const { alarmId, backup, opId } = await backupWithUnsentChange(env, { enabled: false }, { enabled: true });
    await restoreOn(env, env.a, backup);
    await reviewRecoveredAlarm(opId, 'original');
    const oldServer = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const response = await fetch(input, init);
      if (!String(input).includes('/api/sync/pull')) return response;
      const json = await response.json() as Record<string, unknown>;
      delete json.alarmRecoveryVersion;
      return new Response(JSON.stringify(json), { status: response.status, headers: { 'content-type': 'application/json' } });
    }) as typeof fetch;
    await sync(oldServer);
    const [held] = await heldOps();
    expect(held.alarmRecovery?.choice).toBe('original');
    expect(held.alarmRecovery?.problem).toMatch(/5\.1\.1 or later/);
    expect((await serverCopy(env, alarmId))?.rev).toBe(1);
    await sync();
    expect(payloadOf(await serverCopy(env, alarmId))?.enabled).toBe(true);
  });

  it('a lost acknowledgement is retried with the same operation and applied once', async () => {
    const env = await startServer();
    const { alarmId, backup, opId } = await backupWithUnsentChange(env, { enabled: false }, { enabled: true });
    await restoreOn(env, env.a, backup);
    await reviewRecoveredAlarm(opId, 'original');
    let dropped = 0;
    const lossy = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const response = await fetch(input, init);
      if (String(input).includes('/api/sync/push') && String(init?.body).includes('"restoreAlarm":true') && dropped++ === 0) {
        throw new TypeError('connection reset after the server applied the change');
      }
      return response;
    }) as typeof fetch;
    await sync(lossy);
    expect(dropped).toBe(1);
    const [inFlight] = await heldOps();
    expect(inFlight.alarmRecovery?.submission?.opId).toBe(opId);
    expect(describeAlarmRecovery(inFlight, await getOrInitSettings()).status).toBe('sending');
    expect((await serverCopy(env, alarmId))?.rev).toBe(2);
    await sync();
    expect((await serverCopy(env, alarmId))?.rev).toBe(2);
    expect(await db.outbox.count()).toBe(0);
    expect(payloadOf(await db.records.get(alarmId))?.enabled).toBe(true);
  });

  it('refuses a recovery for an alarm in another account or workspace', async () => {
    const env = await startServer();
    const { backup } = await backupWithUnsentChange(env, { enabled: false }, { enabled: true });
    await useDevice(env, env.other);
    await expect(restoreBackupFile(new Blob([backup]), { categories: ['outbox'] })).rejects.toThrow(/Sign in to the account/);
    expect(await db.outbox.count()).toBe(0);

    // Same account, but the change belongs to a workspace this device does not have.
    const foreign = JSON.parse(backup) as { pendingOutbox: { operations: OutboxOp[] } };
    for (const op of foreign.pendingOutbox.operations) {
      op.originWorkspaceId = 'ws_family';
      op.record = { ...op.record!, workspaceId: 'ws_family' };
    }
    await useDevice(env, env.a);
    const { report } = await restoreBackupFile(new Blob([JSON.stringify(foreign)]), { categories: ['outbox'] });
    expect(report.outbox).toMatchObject({ restored: 0, skippedUnauthorized: 1 });
    expect(await db.outbox.count()).toBe(0);
  });
});

describe('Prompt 2.0 KI-114-1: server checks for alarm recovery pushes', () => {
  const recoveryPush = (env: Env, token: string | undefined, operations: unknown[], recoveryServerId = env.serverId) =>
    post(env.base, '/api/sync/push', { deviceId: 'dev_a', recoveryServerId, operations }, token);

  it('accepts only a single alarm recovery, for the named server, against the current revision', async () => {
    const env = await startServer();
    const { alarmId } = await backupWithUnsentChange(env, { enabled: false }, { enabled: true });
    const remote = (await serverCopy(env, alarmId))!;
    const desired = { ...remote, rev: 2, payload: { ...remote.payload, enabled: true } };
    const recovery = { opId: 'op_recovery_check', recordId: alarmId, operation: 'upsert', baseRev: 1, record: desired, restoreAlarm: true };

    expect((await recoveryPush(env, undefined, [recovery])).status).toBe(401);
    const batched = await recoveryPush(env, env.a.token, [recovery, { ...recovery, opId: 'op_other' }]);
    expect(batched.status).toBe(400);
    const notAlarm = await recoveryPush(env, env.a.token, [{ ...recovery, record: { ...desired, type: 'task' } }]);
    expect(notAlarm.status).toBe(400);
    expect((await recoveryPush(env, env.a.token, [recovery], 'srv_somewhere_else')).status).toBe(409);
    const stale = await recoveryPush(env, env.a.token, [{ ...recovery, opId: 'op_stale', baseRev: 0 }]);
    expect(stale.status).toBe(200);
    const staleJson = await stale.json() as { acceptedOpIds: string[]; conflicts: unknown[] };
    expect(staleJson.acceptedOpIds).not.toContain('op_stale');
    expect(staleJson.conflicts).toHaveLength(1);
    expect((await serverCopy(env, alarmId))?.rev).toBe(1);
    const foreign = await recoveryPush(env, env.other.token, [{ ...recovery, opId: 'op_foreign' }]);
    expect([403, 404]).toContain(foreign.status);
    expect((await serverCopy(env, alarmId))?.rev).toBe(1);

    const ok = await recoveryPush(env, env.a.token, [recovery]);
    expect(ok.status).toBe(200);
    const okJson = await ok.json() as { acceptedOpIds: string[]; recoveredAlarm: LifeRecord };
    expect(okJson.acceptedOpIds).toContain('op_recovery_check');
    expect(payloadOf(okJson.recoveredAlarm)?.enabled).toBe(true);
    // Idempotent replay of the same operation is acknowledged without a second write.
    const replay = await recoveryPush(env, env.a.token, [recovery]);
    expect((await replay.json() as { acceptedOpIds: string[] }).acceptedOpIds).toContain('op_recovery_check');
    expect((await serverCopy(env, alarmId))?.rev).toBe(2);
  });

  it('advertises alarm recovery support in the pull response', async () => {
    const env = await startServer();
    const res = await fetch(`${env.base}/api/sync/pull?since=0`, { headers: { Authorization: `Bearer ${env.a.token}` } });
    expect((await res.json() as { alarmRecoveryVersion?: number }).alarmRecoveryVersion).toBe(1);
  });
});
