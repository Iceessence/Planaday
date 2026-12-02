import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, it, vi } from 'vitest';
import { buildFixtureServer as buildDayplanaServer } from './helpers/serverFixture';

it('publishes a verified live SQLite backup and preserves the previous copy when publication fails', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'planaday-backup-test-'));
  const { app, syncDb, setupCode } = await buildDayplanaServer({ dataDir: dir, requireAuth: true });
  try {
    const setup = await app.inject({ method: 'POST', url: '/api/auth/setup',
      payload: { setupCode, passphrase: 'fixture owner passphrase', deviceId: 'backup-fixture' } });
    expect(setup.statusCode).toBe(200);
    const { token, tokenId } = setup.json();
    const headers = { Authorization: `Bearer ${token}` };
    const now = new Date().toISOString();
    const push = await app.inject({ method: 'POST', url: '/api/sync/push', headers, payload: {
      deviceId: 'backup-fixture', operations: [{ opId: 'note-op', recordId: 'backup-note', operation: 'upsert', baseRev: 0,
        record: { id: 'backup-note', workspaceId: 'ws_personal', type: 'note', title: 'Backed-up note',
          status: 'active', rev: 1, deviceId: 'backup-fixture', createdAt: now, updatedAt: now, payload: {} },
      }],
    } });
    expect(push.json().acceptedOpIds).toEqual(['note-op']);

    const directory = path.join(dir, 'blobs', 'db-backups');
    await fs.mkdir(directory, { recursive: true });
    const empty = 'planaday-sqlite-2026-01-01T00-00-00.sqlite';
    await fs.writeFile(path.join(directory, empty), '');
    const backup = await app.inject({ method: 'POST', url: '/api/storage/backup', headers });
    expect(backup.statusCode).toBe(200);
    const saved = backup.json();
    expect(saved.sizeBytes).toBeGreaterThan(0);
    const fileHash = createHash('sha256').update(await fs.readFile(saved.filePath)).digest('hex');
    expect(saved.sqliteSha256).toBe(fileHash);
    const manifest = JSON.parse(await fs.readFile(saved.manifestPath, 'utf8'));
    expect(manifest).toMatchObject({ ...syncDb.getServerIdentity(), stats: syncDb.getStats(), sqliteSha256: fileHash });
    const snapshot = new DatabaseSync(saved.filePath, { readOnly: true });
    try {
      expect(snapshot.prepare('PRAGMA integrity_check').get()?.integrity_check).toBe('ok');
      expect(snapshot.prepare('SELECT json_data FROM records WHERE id = ?').get('backup-note')?.json_data).toContain('Backed-up note');
      expect(snapshot.prepare('SELECT token_id FROM auth_device_tokens WHERE token_id = ?').get(tokenId)?.token_id).toBe(tokenId);
    } finally { snapshot.close(); }
    const volume = await app.inject({ url: '/api/storage/info', headers });
    expect(volume.json().backups.map(({ name }: { name: string }) => name)).toEqual([saved.name]);

    const rename = fs.rename.bind(fs);
    const failPublish = vi.spyOn(fs, 'rename').mockImplementation(async (from, to) => {
      if (String(to).endsWith('.sqlite')) throw new Error('fixture share rename failure');
      return rename(from, to);
    });
    try {
      const failure = await app.inject({ method: 'POST', url: '/api/storage/backup', headers });
      expect(failure.statusCode).toBe(500);
      expect(failure.json().error).toBe('fixture share rename failure');
    } finally { failPublish.mockRestore(); }
    expect((await fs.readdir(directory)).sort()).toEqual([empty, saved.name, path.basename(saved.manifestPath)].sort());
    const retry = await app.inject({ method: 'POST', url: '/api/storage/backup', headers });
    expect(retry.statusCode).toBe(200);
    expect(retry.json().name).not.toBe(saved.name);
  } finally {
    await app.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
});
