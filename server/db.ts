import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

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

function computeServerDedupeKey(rec: ServerLifeRecord): string | null {
  if (rec.deletedAt) return null;
  const payload = (rec.payload ?? {}) as Record<string, unknown>;
  const profile = rec.ownerProfileId ? String(rec.ownerProfileId) : 'shared';
  if (rec.type === 'note' && payload.isDailyNote && payload.dailyRole !== 'independent') {
    const dt = String(payload.sourcePlannerDate || payload.writtenForDate || '').trim();
    if (dt) return `journal:${profile}:${dt}`;
  }
  if (rec.type === 'period_reflection' && typeof payload.periodKey === 'string' && payload.periodKey) {
    return `prefl:${profile}:${payload.periodKey}`;
  }
  if (rec.type === 'receipt' && payload.status !== 'draft' && payload.status !== 'reversed') {
    const key = String(payload.importKey || payload.idempotencyKey || '').trim();
    if (key) return `receipt:${profile}:${key}`;
  }
  if (rec.type === 'music_artwork_override') {
    const lib = String(payload.logicalLibraryId || '').trim();
    const scope = String(payload.targetScope || '').trim();
    const target = String(payload.targetId || '').trim();
    if (lib && scope && target) return `music_artwork:${profile}:${lib}:${scope}:${target}`;
  }
  return null;
}

export interface IncomingOp {
  opId: string;
  recordId: string;
  operation: 'upsert' | 'delete';
  record?: ServerLifeRecord;
  baseRev: number;
}

export interface PushResult {
  acceptedOpIds: string[];
  conflicts: Array<{ recordId: string; serverRecord: ServerLifeRecord }>;
  seq: number;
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

    if (operation === 'upsert' && raw.record === undefined) {
      return { ok: false, code: 'INVALID_OPERATION', error: `Upsert operation "${opId}" requires a record object.` };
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

    normalized.push({
      opId,
      recordId,
      operation,
      baseRev,
      ...(validatedRecord ? { record: validatedRecord } : {}),
    });
  }

  return { ok: true, operations: normalized };
}

export class SyncDatabase {
  private db: DatabaseSync;
  public readonly dataDir: string;
  public readonly dbPath: string;

  constructor(dataDir: string) {
    this.dataDir = dataDir;
    fs.mkdirSync(dataDir, { recursive: true });
    this.dbPath = path.join(dataDir, 'dayplana.sqlite');
    this.db = new DatabaseSync(this.dbPath);
    try {
      this.initialize();
    } catch (error) {
      this.db.close();
      throw error;
    }
  }

  private initialize(): void {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA temp_store = MEMORY;
      PRAGMA cache_size = -16000;
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS records (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        type TEXT NOT NULL,
        rev INTEGER NOT NULL,
        seq INTEGER NOT NULL,
        device_id TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT,
        json_data TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_records_seq ON records(seq);
      CREATE INDEX IF NOT EXISTS idx_records_ws_type ON records(workspace_id, type, deleted_at);
      CREATE INDEX IF NOT EXISTS idx_records_type_del ON records(type, deleted_at);
      CREATE INDEX IF NOT EXISTS idx_records_updated ON records(updated_at);
      CREATE TABLE IF NOT EXISTS applied_ops (
        op_id TEXT PRIMARY KEY,
        applied_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS automation_runs (
        owner_user_id TEXT NOT NULL,
        rule_id TEXT NOT NULL,
        event_key TEXT NOT NULL,
        claimed_at TEXT NOT NULL,
        PRIMARY KEY (owner_user_id, rule_id, event_key)
      );
      CREATE TABLE IF NOT EXISTS sent_notification_occurrences (
        event_key TEXT PRIMARY KEY,
        expires_ms INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_sent_notification_expires ON sent_notification_occurrences(expires_ms);
      CREATE TABLE IF NOT EXISTS sync_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      INSERT OR IGNORE INTO sync_meta (key, value) VALUES ('seq', '0');
      INSERT OR IGNORE INTO sync_meta (key, value) VALUES ('sync_epoch', '1');
    `);
    // Safe additive schema upgrade for profile metadata & semantic dedupe key (backwards compatible with existing /data/dayplana.sqlite)
    const cols = this.db.prepare('PRAGMA table_info(records)').all() as Array<{ name: string }>;
    const colNames = new Set(cols.map((c) => c.name));
    if (!colNames.has('owner_profile_id')) {
      this.db.exec('ALTER TABLE records ADD COLUMN owner_profile_id TEXT');
    }
    if (!colNames.has('owner_user_id')) {
      this.db.exec('ALTER TABLE records ADD COLUMN owner_user_id TEXT');
    }
    if (!colNames.has('dedupe_key')) {
      this.db.exec('ALTER TABLE records ADD COLUMN dedupe_key TEXT');
    }
    this.db.exec('CREATE INDEX IF NOT EXISTS idx_records_dedupe ON records(workspace_id, type, dedupe_key, deleted_at)');
    this.db.exec('CREATE INDEX IF NOT EXISTS idx_records_owner_user ON records(owner_user_id, workspace_id)');
    // Prompt 1.8: additive index for the paged account-private music pull. Older servers ignore it.
    this.db.exec('CREATE INDEX IF NOT EXISTS idx_records_ws_type_seq ON records(workspace_id, type, seq)');
    this.db.prepare("INSERT OR IGNORE INTO sync_meta (key, value) VALUES ('server_id', ?)")
      .run(`srv_${crypto.randomUUID()}`);
  }

  public claimNotificationOccurrence(key: string, expiresMs: number): boolean {
    return this.db.prepare('INSERT OR IGNORE INTO sent_notification_occurrences VALUES (?, ?)').run(key, expiresMs).changes === 1;
  }

  public pruneNotificationOccurrences(nowMs: number): void {
    this.db.prepare('DELETE FROM sent_notification_occurrences WHERE expires_ms <= ?').run(nowMs);
  }

  public getRawDb(): DatabaseSync {
    return this.db;
  }

  public claimAutomationRun(ownerUserId: string, ruleId: string, eventKey: string): boolean {
    return this.db.prepare('INSERT OR IGNORE INTO automation_runs VALUES (?, ?, ?, ?)')
      .run(ownerUserId, ruleId, eventKey, new Date().toISOString()).changes === 1;
  }

  public getServerIdentity(): { serverId: string; syncEpoch: number } {
    return {
      serverId: this.getMeta('server_id') ?? 'srv_unknown',
      syncEpoch: Number(this.getMeta('sync_epoch') ?? '1') || 1,
    };
  }

  public getCurrentSeq(): number {
    const row = this.db.prepare('SELECT value FROM sync_meta WHERE key = ?').get('seq') as { value: string } | undefined;
    return row ? Number(row.value) : 0;
  }

  private nextSeq(): number {
    const next = this.getCurrentSeq() + 1;
    this.db.prepare('UPDATE sync_meta SET value = ? WHERE key = ?').run(String(next), 'seq');
    return next;
  }

  public advanceSeq(): number {
    return this.nextSeq();
  }

  public withTransaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // Ignore secondary rollback error when transaction already aborted
      }
      throw err;
    }
  }

  public applyOperations(
    deviceId: string,
    operations: IncomingOp[],
    onAfterApplyInTx?: (result: PushResult) => void
  ): PushResult {
    const acceptedOpIds: string[] = [];
    const conflicts: Array<{ recordId: string; serverRecord: ServerLifeRecord }> = [];

    const checkOp = this.db.prepare('SELECT 1 FROM applied_ops WHERE op_id = ?');
    const markOp = this.db.prepare('INSERT OR IGNORE INTO applied_ops (op_id, applied_at) VALUES (?, ?)');
    const getRec = this.db.prepare('SELECT rev, device_id, json_data FROM records WHERE id = ?');
    const getByDedupe = this.db.prepare(
      'SELECT id, device_id, json_data FROM records WHERE workspace_id = ? AND type = ? AND dedupe_key = ? AND deleted_at IS NULL AND id != ?'
    );
    const upsertRec = this.db.prepare(`
      INSERT INTO records (id, workspace_id, owner_profile_id, owner_user_id, dedupe_key, type, rev, seq, device_id, updated_at, deleted_at, json_data)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        workspace_id = excluded.workspace_id,
        owner_profile_id = excluded.owner_profile_id,
        owner_user_id = excluded.owner_user_id,
        dedupe_key = excluded.dedupe_key,
        type = excluded.type,
        rev = excluded.rev,
        seq = excluded.seq,
        device_id = excluded.device_id,
        updated_at = excluded.updated_at,
        deleted_at = excluded.deleted_at,
        json_data = excluded.json_data
    `);

    const now = new Date().toISOString();
    return this.withTransaction(() => {
      // Check applied_ops BEFORE coalescing so an out-of-order replayed opId in the same batch
      // can never swallow a newer unapplied mutation targeting the same record.
      const coalesced: Array<{ op: IncomingOp; allOpIds: string[] }> = [];
      const byRecordIdx = new Map<string, number>();
      for (const op of operations) {
        if (checkOp.get(op.opId)) {
          acceptedOpIds.push(op.opId);
          continue;
        }
        const key = op.record?.id ?? op.recordId;
        const prevIdx = byRecordIdx.get(key);
        if (prevIdx !== undefined) {
          const entry = coalesced[prevIdx];
          entry.allOpIds.push(op.opId);
          entry.op = { ...op, baseRev: Math.min(entry.op.baseRev, op.baseRev) };
        } else {
          byRecordIdx.set(key, coalesced.length);
          coalesced.push({ op, allOpIds: [op.opId] });
        }
      }

      for (const { op, allOpIds } of coalesced) {
        // Explicit delete without a record body: soft-delete existing record transactionally with conflict checks.
        if (!op.record) {
          if (op.operation === 'delete') {
            const existing = getRec.get(op.recordId) as
              | { rev: number; device_id: string; json_data: string }
              | undefined;
            if (!existing) {
              for (const oid of allOpIds) markOp.run(oid, now);
              acceptedOpIds.push(...allOpIds);
              continue;
            }
            const existingRec = JSON.parse(existing.json_data) as ServerLifeRecord;
            if (existing.rev > op.baseRev && existing.device_id !== deviceId) {
              conflicts.push({ recordId: op.recordId, serverRecord: existingRec });
              for (const oid of allOpIds) markOp.run(oid, now);
              acceptedOpIds.push(...allOpIds);
              continue;
            }
            const seq = this.nextSeq();
            const stored: ServerLifeRecord = {
              ...existingRec,
              deletedAt: existingRec.deletedAt || now,
              updatedAt: now,
              rev: existing.rev + 1,
              deviceId,
            };
            const wsId = stored.workspaceId || 'ws_personal';
            upsertRec.run(
              stored.id,
              wsId,
              stored.ownerProfileId ?? null,
              stored.ownerUserId ?? null,
              null,
              stored.type || 'note',
              stored.rev,
              seq,
              stored.deviceId,
              stored.updatedAt,
              stored.deletedAt ?? now,
              JSON.stringify(stored)
            );
          }
          for (const oid of allOpIds) markOp.run(oid, now);
          acceptedOpIds.push(...allOpIds);
          continue;
        }

        const existing = getRec.get(op.record.id) as
          | { rev: number; device_id: string; json_data: string }
          | undefined;

        if (existing && existing.rev > op.baseRev && existing.device_id !== deviceId) {
          const serverRecord = JSON.parse(existing.json_data) as ServerLifeRecord;
          conflicts.push({ recordId: op.record.id, serverRecord });
          for (const oid of allOpIds) markOp.run(oid, now);
          acceptedOpIds.push(...allOpIds);
          continue;
        }

        // A delayed or restored request from the same device can arrive after a newer revision or deletion.
        // Never allow an older pending operation to resurrect a deleted record or regress a newer server copy.
        if (existing && existing.rev > op.baseRev) {
          const stored = JSON.parse(existing.json_data) as ServerLifeRecord;
          const incomingUpdatedAt = String(op.record.updatedAt ?? '');
          const storedUpdatedAt = String(stored.updatedAt ?? '');
          // A deletion from the same device is always honoured, even when that device's clock went backwards: deleting is
          // the safe direction and must never be blocked by timestamps (alarm cancellation guarantee, ALARM-CANCEL-001).
          const isDeletion = op.operation === 'delete' || Boolean(op.record.deletedAt);
          const resurrectsDeleted = Boolean(stored.deletedAt) && !isDeletion && incomingUpdatedAt < storedUpdatedAt;
          const regressesNewer = !isDeletion && incomingUpdatedAt !== '' && storedUpdatedAt !== '' && incomingUpdatedAt < storedUpdatedAt;
          const reEnablesAlarm =
            op.record.type === 'alarm' &&
            !op.record.deletedAt &&
            ((stored.deletedAt || (stored.payload as { enabled?: boolean } | undefined)?.enabled === false) &&
              (op.record.payload as { enabled?: boolean } | undefined)?.enabled !== false &&
              incomingUpdatedAt < storedUpdatedAt);
          if (resurrectsDeleted || regressesNewer || reEnablesAlarm) {
            conflicts.push({ recordId: op.record.id, serverRecord: stored });
            for (const oid of allOpIds) markOp.run(oid, now);
            acceptedOpIds.push(...allOpIds);
            continue;
          }
        }

        const wsId = op.record.workspaceId || 'ws_personal';
        const effectiveDeletedAt = op.operation === 'delete' ? (op.record.deletedAt || now) : (op.record.deletedAt ?? null);
        const recordForDedupe: ServerLifeRecord = { ...op.record, deletedAt: effectiveDeletedAt };
        const dedupeKey = computeServerDedupeKey(recordForDedupe);
        if (!existing && dedupeKey) {
          const dupRow = getByDedupe.get(wsId, op.record.type || 'note', dedupeKey, op.record.id) as
            | { id: string; device_id: string; json_data: string }
            | undefined;
          if (dupRow && dupRow.device_id !== deviceId) {
            const serverRecord = JSON.parse(dupRow.json_data) as ServerLifeRecord;
            conflicts.push({ recordId: op.record.id, serverRecord });
            for (const oid of allOpIds) markOp.run(oid, now);
            acceptedOpIds.push(...allOpIds);
            continue;
          }
        }

        const seq = this.nextSeq();
        const nextRev = existing ? Math.max(existing.rev + 1, op.record.rev) : Math.max(1, op.record.rev);
        // Always stamp authoritative server-verified deviceId (AUDIT-014 prerequisite).
        const stored: ServerLifeRecord = {
          ...op.record,
          workspaceId: wsId,
          deletedAt: effectiveDeletedAt,
          createdAt: op.record.createdAt || now,
          updatedAt: op.record.updatedAt || now,
          rev: nextRev,
          deviceId,
        };

        upsertRec.run(
          stored.id,
          wsId,
          stored.ownerProfileId ?? null,
          stored.ownerUserId ?? null,
          dedupeKey,
          stored.type || 'note',
          stored.rev,
          seq,
          stored.deviceId,
          stored.updatedAt,
          stored.deletedAt ?? null,
          JSON.stringify(stored)
        );
        for (const oid of allOpIds) markOp.run(oid, now);
        acceptedOpIds.push(...allOpIds);
      }

      const result: PushResult = { acceptedOpIds, conflicts, seq: this.getCurrentSeq() };
      if (onAfterApplyInTx) {
        onAfterApplyInTx(result);
      }
      return result;
    });
  }

  public pullSince(sinceSeq: number, excludeTypes: string[] = []): { seq: number; records: ServerLifeRecord[] } {
    const safeTypes = excludeTypes.filter((t) => /^[a-z0-9_.-]{1,80}$/i.test(t));
    const filter = safeTypes.length ? ` AND type NOT IN (${safeTypes.map(() => '?').join(', ')})` : '';
    const rows = this.db
      .prepare(`SELECT json_data FROM records WHERE seq > ?${filter} ORDER BY seq ASC`)
      .all(sinceSeq, ...safeTypes) as Array<{ json_data: string }>;
    return {
      seq: this.getCurrentSeq(),
      records: rows.map((r) => JSON.parse(r.json_data) as ServerLifeRecord),
    };
  }

  /**
   * Prompt 1.8 (MUSIC-SYNC-001): one bounded page of account-private music records after `sinceSeq`.
   * `nextSince` is the last returned sequence while more rows remain, otherwise the current sequence.
   */
  public pullMusicSince(
    workspaceId: string | null,
    sinceSeq: number,
    limit: number,
    types: string[]
  ): { records: ServerLifeRecord[]; nextSince: number; hasMore: boolean; seq: number } {
    const safeTypes = types.filter((t) => /^[a-z0-9_.-]{1,80}$/i.test(t));
    if (!safeTypes.length) return { records: [], nextSince: this.getCurrentSeq(), hasMore: false, seq: this.getCurrentSeq() };
    const placeholders = safeTypes.map(() => '?').join(', ');
    const currentSeq = this.getCurrentSeq();
    const rows = (workspaceId
      ? this.db
          .prepare(`SELECT seq, json_data FROM records WHERE workspace_id = ? AND type IN (${placeholders}) AND seq > ? ORDER BY seq ASC LIMIT ?`)
          .all(workspaceId, ...safeTypes, sinceSeq, limit + 1)
      : this.db
          .prepare(`SELECT seq, json_data FROM records WHERE type IN (${placeholders}) AND seq > ? ORDER BY seq ASC LIMIT ?`)
          .all(...safeTypes, sinceSeq, limit + 1)) as Array<{ seq: number; json_data: string }>;
    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    return {
      records: page.map((r) => JSON.parse(r.json_data) as ServerLifeRecord),
      nextSince: hasMore ? page[page.length - 1].seq : Math.max(sinceSeq, currentSeq),
      hasMore,
      seq: currentSeq,
    };
  }

  public getStats(): { recordCount: number; seq: number } {
    const countRow = this.db.prepare('SELECT COUNT(*) as c FROM records').get() as { c: number };
    return { recordCount: countRow.c, seq: this.getCurrentSeq() };
  }

  public getRecordWorkspaceId(recordId: string): string | null {
    const row = this.db.prepare('SELECT workspace_id FROM records WHERE id = ?').get(recordId) as
      | { workspace_id: string }
      | undefined;
    return row ? row.workspace_id : null;
  }

  public getRecordById(recordId: string): ServerLifeRecord | null {
    const row = this.db.prepare('SELECT json_data FROM records WHERE id = ?').get(recordId) as
      | { json_data: string }
      | undefined;
    return row ? (JSON.parse(row.json_data) as ServerLifeRecord) : null;
  }

  public getAllRecords(): ServerLifeRecord[] {
    const rows = this.db.prepare('SELECT json_data FROM records').all() as Array<{ json_data: string }>;
    return rows.map((r) => JSON.parse(r.json_data) as ServerLifeRecord);
  }

  /**
   * AUDIT-036: Targeted indexed lookup for share revocation tombstones.
   * Queries ONLY the rows relevant to the specific share type/owner rather than loading the entire records table.
   */
  public getRecordIdsMatchingShare(
    share: { resourceType: 'record' | 'workspace' | 'calendar' | 'collection'; resourceId: string; ownerUserId: string },
    defaultOwnerUserId = 'usr_owner'
  ): string[] {
    const isDefaultOwner = share.ownerUserId === defaultOwnerUserId;
    const ownerClause = isDefaultOwner ? '(owner_user_id = ? OR owner_user_id IS NULL)' : 'owner_user_id = ?';

    if (share.resourceType === 'record') {
      const row = this.db
        .prepare(`SELECT id FROM records WHERE id = ? AND ${ownerClause}`)
        .get(share.resourceId, share.ownerUserId) as { id: string } | undefined;
      return row ? [row.id] : [];
    }

    if (share.resourceType === 'workspace') {
      const rows = this.db
        .prepare(`SELECT id FROM records WHERE workspace_id = ? AND ${ownerClause}`)
        .all(share.resourceId, share.ownerUserId) as Array<{ id: string }>;
      return rows.map((r) => r.id);
    }

    if (share.resourceType === 'calendar') {
      const rows = this.db
        .prepare(`SELECT id, json_data FROM records WHERE type IN ('event', 'timeblock') AND ${ownerClause}`)
        .all(share.ownerUserId) as Array<{ id: string; json_data: string }>;
      const matched: string[] = [];
      for (const row of rows) {
        try {
          const rec = JSON.parse(row.json_data) as ServerLifeRecord;
          const payload = (rec.payload ?? {}) as Record<string, unknown>;
          const calId = typeof payload.calendarId === 'string' ? payload.calendarId : '';
          if ((calId && calId === share.resourceId) || (share.resourceId === 'cal_family' && Boolean((rec as { sharedWithAll?: boolean }).sharedWithAll))) {
            matched.push(row.id);
          }
        } catch {
          // Ignore malformed row
        }
      }
      return matched;
    }

    if (share.resourceType === 'collection') {
      const target = share.resourceId.toLowerCase();
      let types: string[];
      if (target === 'shopping') types = ['grocery_item', 'shopping_session', 'shopping'];
      else if (target === 'groceries') types = ['grocery_item', 'groceries'];
      else if (target === 'calendar') types = ['event', 'timeblock', 'calendar'];
      else types = [target];
      const placeholders = types.map(() => '?').join(', ');
      const rows = this.db
        .prepare(`SELECT id FROM records WHERE type IN (${placeholders}) AND ${ownerClause}`)
        .all(...types, share.ownerUserId) as Array<{ id: string }>;
      return rows.map((r) => r.id);
    }

    return [];
  }

  public getRecordsByIds(ids: string[]): ServerLifeRecord[] {
    if (!ids.length) return [];
    const out: ServerLifeRecord[] = [];
    const stmt = this.db.prepare('SELECT json_data FROM records WHERE id = ?');
    for (const id of ids.slice(0, 5000)) {
      const row = stmt.get(id) as { json_data: string } | undefined;
      if (row) out.push(JSON.parse(row.json_data) as ServerLifeRecord);
    }
    return out;
  }

  public getRecordsReferencingBlob(hash: string): ServerLifeRecord[] {
    const clean = hash.toLowerCase();
    const rows = this.db
      .prepare('SELECT json_data FROM records WHERE deleted_at IS NULL AND lower(json_data) LIKE ?')
      .all(`%${clean}%`) as Array<{ json_data: string }>;
    return rows.map((r) => JSON.parse(r.json_data) as ServerLifeRecord);
  }

  public getRecordCountForWorkspaces(workspaceIds: string[]): number {
    if (!workspaceIds.length) return 0;
    const placeholders = workspaceIds.map(() => '?').join(', ');
    const row = this.db
      .prepare(`SELECT COUNT(*) as c FROM records WHERE workspace_id IN (${placeholders})`)
      .get(...workspaceIds) as { c: number };
    return row ? row.c : 0;
  }

  public getActiveRecordsByType(type: string): ServerLifeRecord[] {
    const rows = this.db
      .prepare('SELECT json_data FROM records WHERE type = ? AND deleted_at IS NULL')
      .all(type) as Array<{ json_data: string }>;
    return rows.map((r) => JSON.parse(r.json_data) as ServerLifeRecord);
  }

  public getMeta(key: string): string | null {
    const row = this.db.prepare('SELECT value FROM sync_meta WHERE key = ?').get(key) as { value: string } | undefined;
    return row ? row.value : null;
  }

  public setMeta(key: string, value: string): void {
    this.db
      .prepare('INSERT INTO sync_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run(key, value);
  }

  public getSqliteSizeBytes(): number {
    try {
      return fs.statSync(this.dbPath).size;
    } catch {
      return 0;
    }
  }

  public close(): void {
    this.db.close();
  }
}
