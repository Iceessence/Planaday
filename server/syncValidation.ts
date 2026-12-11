import { isMissedAlarmOccurrence, readAlarmRingingLimit } from './alarmOccurrenceState.js';

// Canonical validation of /api/sync/push payloads (moved from db.ts in Prompt 2.0 so the client can hold back an
// operation the server would refuse instead of letting it block the whole batch). It has no Node imports, so the
// browser bundle and the server use the same rules. Changing a rule here changes both.
export interface ServerLifeRecord {
  id: string;
  workspaceId: string;
  ownerProfileId?: string | null;
  ownerUserId?: string | null;
  sharedWithUserIds?: string[];
  sharePermission?: 'owner' | 'edit' | 'read';
  type: string;
  title: string;
  status: string;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  rev: number;
  deviceId: string;
  [key: string]: unknown;
}

export interface IncomingOp {
  opId: string;
  recordId: string;
  operation: 'upsert' | 'delete';
  record?: ServerLifeRecord;
  baseRev: number;
  restoreAlarm?: true;
}

export interface SyncValidationResult {
  ok: true;
  operations: IncomingOp[];
}

export interface SyncValidationError {
  ok: false;
  code: string;
  error: string;
}

const VALID_ID_RE = /^[^\u0000-\u001f\u007f]{1,200}$/;
const VALID_WORKSPACE_ID_RE = /^[a-zA-Z0-9._:-]{1,120}$/;
const VALID_RECORD_TYPE_RE = /^[a-z0-9_.-]{1,80}$/i;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isValidOptionalTimestamp(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed.length <= 64 && Number.isFinite(Date.parse(trimmed));
}

/**
 * Canonical server-side validation for incoming /api/sync/push payloads.
 * Preserves backward compatibility with older-format records that omit optional newer fields
 * (e.g. tags, links, deletedAt, fieldUpdatedAt, ownerProfileId, ownerUserId).
 */
export function validateIncomingSyncPayload(body: unknown): SyncValidationResult | SyncValidationError {
  if (!isPlainObject(body)) {
    return { ok: false, code: 'INVALID_SYNC_PAYLOAD', error: 'Sync push payload must be a JSON object.' };
  }
  const rawOps = body.operations;
  if (!Array.isArray(rawOps)) {
    return { ok: false, code: 'INVALID_SYNC_PAYLOAD', error: 'Sync push payload requires an operations array.' };
  }
  if (rawOps.length > 500) {
    return { ok: false, code: 'INVALID_SYNC_PAYLOAD', error: 'Sync push batch exceeds maximum allowed size (500 operations).' };
  }
  if (body.deviceId !== undefined && (typeof body.deviceId !== 'string' || body.deviceId.length > 200)) {
    return { ok: false, code: 'INVALID_SYNC_PAYLOAD', error: 'Invalid deviceId in sync push payload.' };
  }

  const normalized: IncomingOp[] = [];
  for (let i = 0; i < rawOps.length; i++) {
    const raw = rawOps[i];
    if (!isPlainObject(raw)) {
      return { ok: false, code: 'INVALID_OPERATION', error: `Operation at index ${i} must be an object.` };
    }
    const opId = typeof raw.opId === 'string' ? raw.opId.trim() : '';
    const recordId = typeof raw.recordId === 'string' ? raw.recordId.trim() : '';
    const operation = raw.operation;
    const baseRev = raw.baseRev;

    if (!opId || !VALID_ID_RE.test(opId)) {
      return { ok: false, code: 'INVALID_OPERATION', error: `Operation at index ${i} is missing a valid opId.` };
    }
    if (!recordId || !VALID_ID_RE.test(recordId)) {
      return { ok: false, code: 'INVALID_OPERATION', error: `Operation "${opId}" is missing a valid recordId.` };
    }
    if (operation !== 'upsert' && operation !== 'delete') {
      return { ok: false, code: 'INVALID_OPERATION', error: `Operation "${opId}" has unsupported operation type.` };
    }
    if (typeof baseRev !== 'number' || !Number.isInteger(baseRev) || baseRev < 0) {
      return { ok: false, code: 'INVALID_OPERATION', error: `Operation "${opId}" must include a non-negative integer baseRev.` };
    }

    if (operation === 'upsert' && raw.record == null) {
      return { ok: false, code: 'INVALID_OPERATION', error: `Upsert operation "${opId}" requires a record object.` };
    }
    if (raw.restoreAlarm !== undefined && (raw.restoreAlarm !== true || rawOps.length !== 1)) {
      return { ok: false, code: 'INVALID_OPERATION', error: 'An alarm recovery must be submitted by itself.' };
    }

    let validatedRecord: ServerLifeRecord | undefined;
    if (raw.record !== undefined && raw.record !== null) {
      if (!isPlainObject(raw.record)) {
        return { ok: false, code: 'INVALID_RECORD', error: `Operation "${opId}" record must be an object.` };
      }
      const rec = raw.record;
      const id = typeof rec.id === 'string' ? rec.id.trim() : '';
      if (!id || !VALID_ID_RE.test(id)) {
        return { ok: false, code: 'INVALID_RECORD', error: `Operation "${opId}" record has an invalid id.` };
      }
      if (id !== recordId) {
        return { ok: false, code: 'INVALID_RECORD', error: `Operation "${opId}" recordId does not match record.id.` };
      }
      if (rec.workspaceId !== undefined && typeof rec.workspaceId !== 'string') {
        return { ok: false, code: 'INVALID_RECORD', error: `Record "${id}" must have a valid workspaceId.` };
      }
      const workspaceId = typeof rec.workspaceId === 'string' ? rec.workspaceId.trim() : '';
      if (workspaceId && !VALID_WORKSPACE_ID_RE.test(workspaceId)) {
        return { ok: false, code: 'INVALID_RECORD', error: `Record "${id}" must have a valid workspaceId.` };
      }
      const type = typeof rec.type === 'string' ? rec.type.trim() : '';
      if (!type || !VALID_RECORD_TYPE_RE.test(type)) {
        return { ok: false, code: 'INVALID_RECORD', error: `Record "${id}" must have a valid type.` };
      }
      if (rec.title !== undefined && (typeof rec.title !== 'string' || rec.title.length > 20_000)) {
        return { ok: false, code: 'INVALID_RECORD', error: `Record "${id}" has an invalid title.` };
      }
      if (rec.status !== undefined && (typeof rec.status !== 'string' || rec.status.trim().length === 0 || rec.status.length > 64)) {
        return { ok: false, code: 'INVALID_RECORD', error: `Record "${id}" has an invalid status.` };
      }
      if (typeof rec.rev !== 'number' || !Number.isInteger(rec.rev) || rec.rev < 0) {
        return { ok: false, code: 'INVALID_RECORD', error: `Record "${id}" must have a non-negative integer rev.` };
      }
      if (!isValidOptionalTimestamp(rec.createdAt) || !isValidOptionalTimestamp(rec.updatedAt) || !isValidOptionalTimestamp(rec.deletedAt)) {
        return { ok: false, code: 'INVALID_RECORD', error: `Record "${id}" contains an invalid timestamp.` };
      }
      if (rec.payload !== undefined && !isPlainObject(rec.payload)) {
        return { ok: false, code: 'INVALID_RECORD', error: `Record "${id}" payload must be an object.` };
      }
      if (rec.tags !== undefined && !Array.isArray(rec.tags)) {
        return { ok: false, code: 'INVALID_RECORD', error: `Record "${id}" tags must be an array.` };
      }
      if (rec.links !== undefined && !Array.isArray(rec.links)) {
        return { ok: false, code: 'INVALID_RECORD', error: `Record "${id}" links must be an array.` };
      }
      if (rec.ownerUserId !== undefined && rec.ownerUserId !== null && (typeof rec.ownerUserId !== 'string' || rec.ownerUserId.length > 180)) {
        return { ok: false, code: 'INVALID_RECORD', error: `Record "${id}" has an invalid ownerUserId.` };
      }
      if (type === 'chore' && isPlainObject(rec.payload)) {
        const chorePayload = rec.payload;
        if (chorePayload.completions !== undefined && !Array.isArray(chorePayload.completions)) {
          return { ok: false, code: 'INVALID_RECORD', error: `Chore "${id}" completions must be an array.` };
        }
        if (chorePayload.deletedCompletions !== undefined && !Array.isArray(chorePayload.deletedCompletions)) {
          return { ok: false, code: 'INVALID_RECORD', error: `Chore "${id}" deletedCompletions must be an array.` };
        }
        const validUnits = new Set(['days', 'weeks', 'months', 'years']);
        const unitMax: Record<string, number> = { days: 3650, weeks: 520, months: 120, years: 10 };
        if (chorePayload.intervalUnit !== undefined && (typeof chorePayload.intervalUnit !== 'string' || !validUnits.has(chorePayload.intervalUnit))) {
          return { ok: false, code: 'INVALID_RECORD', error: `Chore "${id}" has an invalid intervalUnit.` };
        }
        if (chorePayload.intervalValue !== undefined) {
          const max = typeof chorePayload.intervalUnit === 'string' ? (unitMax[chorePayload.intervalUnit] ?? 3650) : 3650;
          if (typeof chorePayload.intervalValue !== 'number' || !Number.isInteger(chorePayload.intervalValue) || chorePayload.intervalValue < 1 || chorePayload.intervalValue > max) {
            return { ok: false, code: 'INVALID_RECORD', error: `Chore "${id}" has an invalid intervalValue.` };
          }
        }
        if (chorePayload.snoozeMode !== undefined && chorePayload.snoozeMode !== 'global' && chorePayload.snoozeMode !== 'custom') {
          return { ok: false, code: 'INVALID_RECORD', error: `Chore "${id}" has an invalid snoozeMode.` };
        }
        if (chorePayload.snoozeUnit !== undefined && chorePayload.snoozeUnit !== null && (typeof chorePayload.snoozeUnit !== 'string' || !validUnits.has(chorePayload.snoozeUnit))) {
          return { ok: false, code: 'INVALID_RECORD', error: `Chore "${id}" has an invalid snoozeUnit.` };
        }
        if (chorePayload.snoozeValue !== undefined && chorePayload.snoozeValue !== null) {
          const sMax = typeof chorePayload.snoozeUnit === 'string' ? (unitMax[chorePayload.snoozeUnit] ?? 3650) : 3650;
          if (typeof chorePayload.snoozeValue !== 'number' || !Number.isInteger(chorePayload.snoozeValue) || chorePayload.snoozeValue < 1 || chorePayload.snoozeValue > sMax) {
            return { ok: false, code: 'INVALID_RECORD', error: `Chore "${id}" has an invalid snoozeValue.` };
          }
        }
      }
      if (type === 'alarm' && isPlainObject(rec.payload)) {
        const alarmPayload = rec.payload;
        if (alarmPayload.skippedOccurrences !== undefined && !Array.isArray(alarmPayload.skippedOccurrences)) {
          return { ok: false, code: 'INVALID_RECORD', error: `Alarm "${id}" skippedOccurrences must be an array.` };
        }
        if (alarmPayload.unskippedOccurrences !== undefined && !Array.isArray(alarmPayload.unskippedOccurrences)) {
          return { ok: false, code: 'INVALID_RECORD', error: `Alarm "${id}" unskippedOccurrences must be an array.` };
        }
        if ((alarmPayload.ringingLimitV1 !== undefined && !readAlarmRingingLimit(alarmPayload.ringingLimitV1)) ||
            (alarmPayload.missedOccurrencesV1 !== undefined && (!Array.isArray(alarmPayload.missedOccurrencesV1) ||
              alarmPayload.missedOccurrencesV1.length > 64 || !alarmPayload.missedOccurrencesV1.every(isMissedAlarmOccurrence)))) {
          return { ok: false, code: 'INVALID_RECORD', error: `Alarm "${id}" has invalid occurrence state.` };
        }
      }
      validatedRecord = {
        ...(rec as ServerLifeRecord),
        id,
        workspaceId,
        type,
        title: typeof rec.title === 'string' ? rec.title : '',
        status: typeof rec.status === 'string' ? rec.status : 'active',
        deletedAt: rec.deletedAt === undefined ? null : (rec.deletedAt as string | null),
        payload: isPlainObject(rec.payload) ? rec.payload : {},
      };
    }

    if (raw.restoreAlarm && validatedRecord && validatedRecord.type !== 'alarm') {
      return { ok: false, code: 'INVALID_OPERATION', error: 'Recovery operation requires an alarm.' };
    }
    normalized.push({
      opId,
      recordId,
      operation,
      baseRev,
      ...(raw.restoreAlarm === true ? { restoreAlarm: true } : {}),
      ...(validatedRecord ? { record: validatedRecord } : {}),
    });
  }

  return { ok: true, operations: normalized };
}

