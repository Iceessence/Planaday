// @vitest-environment node
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { SyncDatabase } from '../server/db';
import { buildDayplanaServer } from '../server/index';

const directories: string[] = [];
const fixture = () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'planaday-migration-'));
  directories.push(directory);
  return { directory, file: path.join(directory, 'dayplana.sqlite') };
};

afterEach(() => {
  for (const directory of directories.splice(0)) fs.rmSync(directory, { recursive: true, force: true });
});

const created = '2026-12-01T08:00:00.000Z';
const removed = '2026-12-02T08:00:00.000Z';
const records = [
  { id: 'task-live', workspaceId: 'ws_personal', type: 'task', title: 'Read page 17', status: 'active',
    createdAt: created, updatedAt: created, deletedAt: null, deviceId: 'fixture-phone', rev: 1,
    payload: { attachmentIds: ['attachment-1'], minutes: 17 }, tags: ['reading'] },
  { id: 'task-retired', workspaceId: 'ws_personal', type: 'task', title: 'Read page 9', status: 'active',
    createdAt: created, updatedAt: removed, deletedAt: removed, deviceId: 'fixture-desktop', rev: 2, payload: {} },
];

function writeLegacyDatabase(file: string) {
  const database = new DatabaseSync(file);
  // These are the persisted columns from v5.0.0, before profile, account and deduplication metadata.
  database.exec(`
    CREATE TABLE records (
      id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, type TEXT NOT NULL, rev INTEGER NOT NULL,
      seq INTEGER NOT NULL, device_id TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT, json_data TEXT NOT NULL
    );
    CREATE TABLE applied_ops (op_id TEXT PRIMARY KEY, applied_at TEXT NOT NULL);
    CREATE TABLE sync_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    INSERT INTO sync_meta VALUES ('server_id', 'srv_migration_fixture'), ('seq', '2'), ('sync_epoch', '3');
    INSERT INTO applied_ops VALUES ('op-tombstone', '${removed}');
  `);
  const insert = database.prepare('INSERT INTO records VALUES (?,?,?,?,?,?,?,?,?)');
  records.forEach((row, index) => insert.run(row.id, row.workspaceId, row.type, row.rev, index + 1,
    row.deviceId, row.updatedAt, row.deletedAt, JSON.stringify(row)));
  return database;
}

function snapshot(database: DatabaseSync) {
  return {
    records: database.prepare('SELECT * FROM records ORDER BY id').all(),
    acknowledgement: database.prepare('SELECT * FROM applied_ops ORDER BY op_id').all(),
    metadata: database.prepare('SELECT * FROM sync_meta ORDER BY key').all(),
    schema: database.prepare('SELECT name FROM sqlite_schema ORDER BY name').all(),
  };
}

describe('A7 SQLite migration', () => {
  it('requires existing storage without leaving an empty database behind', () => {
    const { directory, file } = fixture();
    expect(() => new SyncDatabase(directory, true)).toThrow();
    expect(fs.existsSync(file)).toBe(false);
  });

  it.each([
    "DELETE FROM sync_meta WHERE key = 'server_id'",
    "UPDATE sync_meta SET value = '1' WHERE key = 'seq'",
    "UPDATE sync_meta SET value = 'invalid' WHERE key = 'sync_epoch'",
  ])('refuses existing metadata damage without rewriting the database (%s)', statement => {
    const { directory, file } = fixture();
    const legacy = writeLegacyDatabase(file);
    legacy.exec(statement);
    const before = snapshot(legacy);
    legacy.close();
    expect(() => new SyncDatabase(directory, true)).toThrow('invalid sync metadata');
    const retained = new DatabaseSync(file, { readOnly: true });
    try {
      expect(snapshot(retained)).toEqual(before);
    } finally {
      retained.close();
    }
  });

  it('refuses a valid SQLite file from another application without initializing it', async () => {
    const { directory, file } = fixture();
    const foreign = new DatabaseSync(file);
    foreign.exec("CREATE TABLE entries(value TEXT); INSERT INTO entries VALUES ('separate data')");
    foreign.close();
    fs.mkdirSync(path.join(directory, 'blobs'));
    const before = fs.readFileSync(file);
    await expect(buildDayplanaServer({ dataDir: directory, requireExistingDatabase: true })).rejects.toThrow('Planaday sync schema');
    expect(fs.readFileSync(file)).toEqual(before);
  });

  it('reports a startup storage failure without exposing the storage path in the server log', () => {
    const { directory } = fixture();
    const privateName = 'fictional-record-name.directory';
    const file = path.join(directory, privateName);
    fs.writeFileSync(file, 'fixture data');
    const started = spawnSync(process.execPath, ['--import', 'tsx', 'server/index.ts'], {
      env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, DATA_DIR: file },
      encoding: 'utf8', timeout: 4_000,
    });
    expect(started.status).toBe(1);
    expect(started.stderr).toContain('Failed to start Planaday server:');
    expect(started.stderr).toContain('Check the server configuration, storage and service permissions');
    expect(started.stdout + started.stderr).not.toContain(privateName);
    expect(fs.readFileSync(file, 'utf8')).toBe('fixture data');
  });

  it('rolls back an interrupted additive migration and keeps exact records and identity through retries', () => {
    const { directory, file } = fixture();
    const legacy = writeLegacyDatabase(file);
    legacy.exec('CREATE TABLE idx_records_dedupe (fixture TEXT)');
    const before = snapshot(legacy);
    legacy.close();

    // A controlled DDL failure after the new columns would have been created.
    expect(() => new SyncDatabase(directory, true)).toThrow(/idx_records_dedupe/);
    const stopped = new DatabaseSync(file);
    expect(snapshot(stopped)).toEqual(before);
    stopped.exec('DROP TABLE idx_records_dedupe');
    stopped.close();

    const upgraded = new SyncDatabase(directory, true);
    let first: ReturnType<typeof snapshot>;
    try {
      expect(upgraded.getServerIdentity()).toEqual({ serverId: 'srv_migration_fixture', syncEpoch: 3 });
      expect(upgraded.getCurrentSeq()).toBe(2);
      expect(records.map(record => upgraded.getRecordById(record.id))).toEqual(records);
      expect(upgraded.getRawDb().prepare('PRAGMA integrity_check').all()).toEqual([{ integrity_check: 'ok' }]);
      first = snapshot(upgraded.getRawDb());
      expect(first.acknowledgement).toEqual(before.acknowledgement);
    } finally {
      upgraded.getRawDb().close();
    }

    const retried = new SyncDatabase(directory, true);
    try {
      expect(snapshot(retried.getRawDb())).toEqual(first);
    } finally {
      retried.getRawDb().close();
    }
  });
});
