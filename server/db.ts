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

  public applyOperations(deviceId: string, operations: IncomingOp[]): PushResult {
    const acceptedOpIds: string[] = [];
    const conflicts: Array<{ recordId: string; serverRecord: ServerLifeRecord }> = [];

    // Coalesce duplicate ops targeting the same recordId within a single incoming batch
    // so older clients sending uncoalesced keystroke queues never stall SQLite!
    const coalesced: Array<{ op: IncomingOp; allOpIds: string[] }> = [];
    const byRecordIdx = new Map<string, number>();
    for (const op of operations) {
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
    this.db.exec('BEGIN IMMEDIATE');
    try {
      for (const { op, allOpIds } of coalesced) {
        // Idempotent opId check
        if (checkOp.get(op.opId)) {
          acceptedOpIds.push(...allOpIds);
          continue;
        }
        if (!op.record) {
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

        // A delayed request from the same device can arrive after a newer one. An older active copy of an alarm must not
        // bring back one that was deleted or switched off. The device receives the stored copy and decides.
        if (existing && existing.rev > op.baseRev && op.record.type === 'alarm' && !op.record.deletedAt) {
          const stored = JSON.parse(existing.json_data) as ServerLifeRecord;
          const on = (record: ServerLifeRecord) => !record.deletedAt && (record.payload as { enabled?: boolean } | undefined)?.enabled !== false;
          if (!on(stored) && on(op.record as ServerLifeRecord) && String(op.record.updatedAt ?? '') < String(stored.updatedAt ?? '')) {
            conflicts.push({ recordId: op.record.id, serverRecord: stored });
            for (const oid of allOpIds) markOp.run(oid, now);
            acceptedOpIds.push(...allOpIds);
            continue;
          }
        }

        const wsId = op.record.workspaceId || 'ws_personal';
        const dedupeKey = computeServerDedupeKey(op.record);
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
        const nextRev = existing ? Math.max(existing.rev + 1, op.record.rev) : op.record.rev;
        const stored: ServerLifeRecord = {
          ...op.record,
          rev: nextRev,
          deviceId: op.record.deviceId || deviceId,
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
          stored.updatedAt || now,
          stored.deletedAt ?? null,
          JSON.stringify(stored)
        );
        for (const oid of allOpIds) markOp.run(oid, now);
        acceptedOpIds.push(...allOpIds);
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }

    return { acceptedOpIds, conflicts, seq: this.getCurrentSeq() };
  }

  public pullSince(sinceSeq: number): { seq: number; records: ServerLifeRecord[] } {
    const rows = this.db
      .prepare('SELECT json_data FROM records WHERE seq > ? ORDER BY seq ASC')
      .all(sinceSeq) as Array<{ json_data: string }>;
    return {
      seq: this.getCurrentSeq(),
      records: rows.map((r) => JSON.parse(r.json_data) as ServerLifeRecord),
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
