// Prompt 2.0 (KI-114-1): a restored, unsent alarm change is held for review instead of being replayed or turned into a
// sync conflict. The queued operation keeps its identity and the original alarm. Nothing is scheduled, enabled, sent or
// discarded until the person chooses. Approved changes are sent once, conditional on the revision the change was made
// against, so a newer, deleted or moved server copy is never overwritten.
import { computeNextAlarmTrigger, normalizeAlarmPayload, quietRestoredAlarm } from './alarmSchedule';
import { createId, db, getOrInitSettings } from './db';
import { alarmScheduleIssue, recordRenderIssue } from './recordValidation';
import type { AppSettings, LifeRecord, OutboxOp } from './types';

export const alarmRecoveryReceiptId = (opId: string) => `alarm-recovery:${opId}`;
export type AlarmRecoveryChoice = 'original' | 'disabled' | 'discard' | 'hold';

/** State that belongs to one ring on one device. A recovery never carries it to another device or a later day. */
const TRANSIENT_ALARM_FIELDS = ['completedAtMs', 'snoozeAtMs', 'snoozedUntilMs', 'snoozeUntilMs', 'snoozeCount', 'ringingSinceMs'] as const;

function withoutTransientState(payload: Record<string, unknown>): Record<string, unknown> {
  if (!TRANSIENT_ALARM_FIELDS.some(key => key in payload)) return payload;
  const next = { ...payload };
  for (const key of TRANSIENT_ALARM_FIELDS) delete next[key];
  return next;
}

/**
 * The local copy shown while a restored change waits. It is switched off and carries no ring state. Its switch time is
 * left as the backup had it, so an unrelated later merge cannot treat the hold itself as a newer cancellation.
 */
export function quietAlarmForReview(record: LifeRecord): LifeRecord {
  if (record.type !== 'alarm' || record.deletedAt) return record;
  const payload = withoutTransientState(record.payload as Record<string, unknown>);
  if (payload.enabled === false && payload === record.payload) return record;
  return { ...record, payload: { ...payload, enabled: false } };
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value as Record<string, unknown>).sort()
      .filter(key => (value as Record<string, unknown>)[key] !== undefined)
      .map(key => `${JSON.stringify(key)}:${stableJson((value as Record<string, unknown>)[key])}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

const sameSnapshot = (a: LifeRecord | undefined, b: LifeRecord) => Boolean(a) && stableJson(a) === stableJson(b);
const recoveryDestination = (settings: AppSettings) => settings.signedInServerId ?? settings.lastSyncServerId ?? undefined;
const usesServer = (settings: AppSettings) => settings.operatingMode === 'docker-sync';

function recoveryScopeMatches(op: OutboxOp, settings: AppSettings, record: LifeRecord): boolean {
  const source = op.record ?? op.alarmRecovery!.localSnapshot;
  const workspace = op.originWorkspaceId ?? source.workspaceId;
  return record.type === 'alarm' && source.workspaceId === workspace && record.workspaceId === workspace &&
    (settings.workspaces.some(item => item.id === workspace) || settings.activeWorkspaceId === workspace) &&
    (!settings.syncPolicy?.selectiveWorkspaceIds?.length || settings.syncPolicy.selectiveWorkspaceIds.includes(workspace)) &&
    [op.originUserId, source.ownerUserId, record.ownerUserId].every(owner => !owner || owner === settings.signedInUserId) &&
    record.sharePermission !== 'read' && record.sharePermission !== 'edit';
}

/** The alarm the person approved. Throws a readable reason when that choice cannot be made safely. */
function alarmForChoice(op: OutboxOp, choice: 'original' | 'disabled', now: Date): LifeRecord | undefined {
  if (op.operation === 'delete' || op.record?.deletedAt) {
    if (choice === 'disabled') throw new Error('This pending change deletes the alarm. Approve the deletion, keep it held, or discard it.');
    return op.record;
  }
  const source = op.record;
  if (!source || source.type !== 'alarm') throw new Error('The pending change has no alarm to restore. Discard it.');
  const payload = withoutTransientState(source.payload as Record<string, unknown>);
  const issue = alarmScheduleIssue(payload);
  if (issue) throw new Error(`${issue} Restore it later after correcting the alarm, keep it held, or discard the pending change.`);
  if (choice === 'disabled') {
    return payload.enabled === false && payload === source.payload ? source : {
      ...source,
      payload: { ...payload, enabled: false, enabledChangedAtMs: now.getTime() },
    };
  }
  if (payload.enabled !== false && !computeNextAlarmTrigger(payload, now)) {
    throw new Error('This one-time alarm has no future time left. Restore it switched off, keep it held, or discard the pending change.');
  }
  return payload === source.payload ? source : { ...source, payload };
}

async function finishRecovery(op: OutboxOp, outcome: 'applied' | 'discarded', record?: LifeRecord): Promise<void> {
  const recovery = op.alarmRecovery!;
  const latest = await db.records.get(op.recordId);
  if (record && (!latest || sameSnapshot(latest, recovery.localSnapshot))) await db.records.put(record);
  await db.syncConflicts.put({
    id: alarmRecoveryReceiptId(op.opId), recordId: op.recordId, localRecord: recovery.localSnapshot,
    remoteRecord: record ?? op.record ?? recovery.localSnapshot, createdAt: new Date().toISOString(), resolved: true,
    alarmRecoveryReceipt: outcome === 'discarded' && !recovery.importedLocally ? 'discarded-existing' : outcome,
  });
  await db.outbox.delete(op.opId);
}

/**
 * Record the person's decision. 'discard' and 'hold' are always allowed. 'original' and 'disabled' are checked against the
 * current local copy, account and workspace; on a device without a sync server they apply here at once, otherwise the
 * next sync sends them after checking the destination server's copy.
 */
export async function reviewRecoveredAlarm(opId: string, choice: AlarmRecoveryChoice, confirmReplacement = false): Promise<void> {
  const settings = await getOrInitSettings();
  await db.transaction('rw', [db.outbox, db.records, db.syncConflicts], async () => {
    const op = await db.outbox.get(opId);
    const recovery = op?.alarmRecovery;
    if (!op || !recovery) throw new Error('This restored alarm change was already resolved.');
    if (choice === 'discard') {
      await finishRecovery(op, 'discarded');
      return;
    }
    if (choice === 'hold') {
      await db.outbox.put({ ...op, alarmRecovery: { ...recovery, choice: undefined, targetServerId: undefined, submission: undefined, problem: undefined } });
      return;
    }
    if (recovery.submission) throw new Error('This change is being sent. Wait for the next sync, or keep it held to stop it.');
    const latest = await db.records.get(op.recordId);
    if (!latest || !sameSnapshot(latest, recovery.localSnapshot) || !recoveryScopeMatches(op, settings, latest)) {
      throw new Error('The alarm on this device, the account or the workspace changed since the restore. Keep the change held or discard it to protect the current alarm.');
    }
    if ((await db.outbox.where('recordId').equals(op.recordId).count()) !== 1) {
      throw new Error('This alarm has another unsent change. Keep the restored change held or discard it first.');
    }
    if ((await db.syncConflicts.where('recordId').equals(op.recordId).toArray()).some(row => !row.resolved)) {
      throw new Error('Resolve the open sync conflict for this alarm before approving the restored change.');
    }
    if (latest.deletedAt && !op.record?.deletedAt && op.operation !== 'delete') {
      throw new Error('This alarm was deleted. A restored change cannot bring it back; discard the change instead.');
    }
    const desired = alarmForChoice(op, choice, new Date());
    if (desired && recordRenderIssue(desired)) throw new Error('The restored alarm is incomplete. Keep it held or discard the pending change.');
    if (!usesServer(settings)) {
      // No sync server: this device is the only copy. Apply the choice here as a new local revision.
      const now = new Date().toISOString();
      const record = op.operation === 'delete' || desired?.deletedAt
        ? { ...latest, deletedAt: desired?.deletedAt ?? now }
        : desired!;
      await finishRecovery(op, 'applied', { ...record, rev: Math.max(record.rev, latest.rev) + 1, updatedAt: now, deviceId: settings.deviceId });
      return;
    }
    const targetServerId = recoveryDestination(settings);
    if (!targetServerId) throw new Error('Connect this device to its sync server before approving this change.');
    if (op.originServerId && op.originServerId !== targetServerId && !confirmReplacement) {
      throw new Error('This change was made for a different sync server. Confirm sending it to the current server.');
    }
    await db.outbox.put({ ...op, alarmRecovery: { ...recovery, choice, targetServerId, problem: undefined } });
  });
}

function sameAlarmIntent(actual: LifeRecord | undefined, desired: LifeRecord | undefined, op: OutboxOp): boolean {
  if (op.operation === 'delete' || desired?.deletedAt) return !actual || Boolean(actual.deletedAt);
  if (!actual || !desired || actual.type !== 'alarm' || actual.workspaceId !== desired.workspaceId || actual.deletedAt) return false;
  return actual.title === desired.title && actual.status === desired.status &&
    stableJson(withoutTransientState(actual.payload as Record<string, unknown>)) ===
    stableJson(withoutTransientState(desired.payload as Record<string, unknown>));
}

async function markRecoveryProblem(opId: string, problem: string, keepApproval = false) {
  await db.transaction('rw', db.outbox, async () => {
    const op = await db.outbox.get(opId);
    if (!op?.alarmRecovery || !op.alarmRecovery.choice) return;
    await db.outbox.put({ ...op, alarmRecovery: { ...op.alarmRecovery, problem,
      ...(keepApproval ? {} : { choice: undefined, targetServerId: undefined, submission: undefined }) } });
  });
}

/** Check the destination's complete copy, then send each approved alarm with a revision-conditional push. */
export async function replayApprovedAlarms(
  base: string,
  settings: AppSettings,
  ops: readonly OutboxOp[],
  fetchImpl: typeof fetch,
  headers: Record<string, string>,
  recoveryVersion: number | undefined,
): Promise<number> {
  const approved = ops.filter(op => op.alarmRecovery?.choice === 'original' || op.alarmRecovery?.choice === 'disabled');
  if (!approved.length) return 0;
  if (recoveryVersion !== 1) {
    for (const op of approved) await markRecoveryProblem(op.opId, 'The sync server must be updated to 5.1.1 or later before this change can be sent. The approval is kept.', true);
    return 0;
  }
  const pull = await fetchImpl(`${base}/api/sync/pull?since=0`, { headers });
  if (!pull.ok) return 0;
  const snapshot = await pull.json() as { serverId?: string; records?: LifeRecord[]; revokedRecordIds?: string[] };
  if (!snapshot.serverId || !Array.isArray(snapshot.records)) return 0;
  const byId = new Map(snapshot.records.filter(record => record && typeof record === 'object').map(record => [record.id, record]));
  let applied = 0;
  for (const listed of approved) {
    const op = await db.outbox.get(listed.opId);
    const recovery = op?.alarmRecovery;
    if (!op || !recovery || (recovery.choice !== 'original' && recovery.choice !== 'disabled')) continue;
    if (snapshot.serverId !== recovery.targetServerId || snapshot.serverId !== recoveryDestination(settings)) {
      await markRecoveryProblem(op.opId, 'This device now uses a different sync server. Review the change again.');
      continue;
    }
    const current = await db.records.get(op.recordId);
    const remote = byId.get(op.recordId);
    if (!current || !sameSnapshot(current, recovery.localSnapshot) || !recoveryScopeMatches(op, settings, current) ||
      (remote && !recoveryScopeMatches(op, settings, remote)) || snapshot.revokedRecordIds?.includes(op.recordId) ||
      (await db.outbox.where('recordId').equals(op.recordId).count()) !== 1) {
      await markRecoveryProblem(op.opId, 'The alarm, its workspace or account, or another unsent change for it changed. The restored change is still held.');
      continue;
    }
    let desired: LifeRecord | undefined;
    try {
      desired = recovery.submission ? recovery.submission.record : alarmForChoice(op, recovery.choice, new Date());
    } catch (error) {
      await markRecoveryProblem(op.opId, error instanceof Error ? error.message : 'The alarm can no longer be scheduled as it was.');
      continue;
    }
    if (sameAlarmIntent(remote, desired, op) && (remote || op.operation === 'delete' || desired?.deletedAt)) {
      // Already true on the server (for example the original device sent it before the backup was restored).
      const settled = remote ?? { ...current, deletedAt: current.deletedAt ?? new Date().toISOString() };
      await db.transaction('rw', [db.records, db.outbox, db.syncConflicts], () => finishRecovery(op, 'applied', settled));
      applied++;
      continue;
    }
    const replacement = Boolean(op.originServerId && op.originServerId !== snapshot.serverId);
    const expectedRev = replacement && !remote ? 0 : op.baseRev;
    if ((remote && (remote.rev !== expectedRev || replacement ||
      (remote.deletedAt && op.operation !== 'delete' && !op.record?.deletedAt))) || (!remote && expectedRev !== 0)) {
      await markRecoveryProblem(op.opId, 'The server has a newer, deleted or missing copy of this alarm, so the restored change was not sent. Discard it, then change the alarm directly if needed.');
      continue;
    }
    let submission = recovery.submission;
    if (!submission) {
      const unchanged = desired === op.record && expectedRev === op.baseRev;
      const record = desired && !unchanged ? {
        ...desired, rev: Math.max(desired.rev, expectedRev, current.rev) + 1,
        updatedAt: new Date().toISOString(), deviceId: settings.deviceId,
      } : desired;
      // A semantically identical replay keeps its operation identity; a changed intent is a new operation.
      submission = { opId: unchanged ? op.opId : createId('op'), baseRev: expectedRev, ...(record ? { record } : {}) };
      await db.outbox.put({ ...op, alarmRecovery: { ...recovery, submission, problem: undefined } });
    }
    const response = await fetchImpl(`${base}/api/sync/push`, {
      method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceId: settings.deviceId, recoveryServerId: snapshot.serverId, operations: [{
        opId: submission.opId, recordId: op.recordId, operation: op.operation, baseRev: submission.baseRev,
        ...(submission.record ? { record: submission.record } : {}), restoreAlarm: true,
      }] }),
    });
    if (!response.ok) {
      await markRecoveryProblem(op.opId, response.status >= 500 || response.status === 401
        ? 'The server did not accept the change yet. It will be retried at the next sync.'
        : 'The server refused this restored change. It is still held.', response.status >= 500 || response.status === 401);
      continue;
    }
    const result = await response.json() as { serverId?: string; acceptedOpIds?: string[]; recoveredAlarm?: LifeRecord };
    if (result.serverId !== snapshot.serverId || !result.acceptedOpIds?.includes(submission.opId) ||
      !sameAlarmIntent(result.recoveredAlarm, submission.record, op)) {
      await markRecoveryProblem(op.opId, 'The server copy changed before the restored change could be applied. It is still held.');
      continue;
    }
    await db.transaction('rw', [db.records, db.outbox, db.syncConflicts], () => finishRecovery(op, 'applied', result.recoveredAlarm));
    applied++;
  }
  return applied;
}

export interface AlarmRecoveryItem {
  opId: string;
  recordId: string;
  title: string;
  deletes: boolean;
  original: { time: string; schedule: string; enabled: boolean } | null;
  status: 'held' | 'approved' | 'sending';
  choice?: 'original' | 'disabled';
  problem?: string;
  createdAt: string;
  restoredAt: string | null;
  needsServerConfirmation: boolean;
  importedLocally: boolean;
}

function describeSchedule(payload: Record<string, unknown>): { time: string; schedule: string; enabled: boolean } {
  const p = normalizeAlarmPayload(payload);
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const schedule = p.scheduleType === 'once'
    ? `Once${p.scheduleDate ? ` on ${p.scheduleDate}` : ''}`
    : (p.repeatDays?.length === 7 ? 'Every day' : (p.repeatDays ?? []).map(day => days[day]).join(', ') || 'No days');
  return { time: typeof payload.time === 'string' ? payload.time : p.time, schedule: `${schedule}${p.skipNext ? ' (next one skipped)' : ''}`, enabled: p.enabled };
}

/** Plain view model for the review list. Holds no credentials. */
export function describeAlarmRecovery(op: OutboxOp, settings: Pick<AppSettings, 'signedInServerId' | 'lastSyncServerId'>): AlarmRecoveryItem {
  const recovery = op.alarmRecovery!;
  const source = op.record ?? recovery.localSnapshot;
  const destination = settings.signedInServerId ?? settings.lastSyncServerId ?? null;
  return {
    opId: op.opId,
    recordId: op.recordId,
    title: typeof source.title === 'string' && source.title ? source.title : 'Alarm',
    deletes: op.operation === 'delete' || Boolean(op.record?.deletedAt),
    original: op.record && !op.record.deletedAt ? describeSchedule(op.record.payload as Record<string, unknown>) : null,
    status: recovery.submission ? 'sending' : recovery.choice ? 'approved' : 'held',
    ...(recovery.choice ? { choice: recovery.choice } : {}),
    ...(recovery.problem ? { problem: recovery.problem } : {}),
    createdAt: op.createdAt,
    restoredAt: op.restoredFromBackupAt ?? null,
    needsServerConfirmation: Boolean(op.originServerId && destination && op.originServerId !== destination),
    importedLocally: recovery.importedLocally,
  };
}

export async function listAlarmRecoveries(): Promise<OutboxOp[]> {
  return db.outbox.filter(op => Boolean(op.alarmRecovery)).sortBy('createdAt');
}
