import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';
import { pipeline } from 'node:stream/promises';
import type { ServerBlobStore } from './blobs.js';

interface StoredSqliteBackup {
  name: string;
  sizeBytes: number;
  modifiedAt: string;
}

export async function listSqliteBackups(directory: string) {
  const files = await fs.readdir(directory, { withFileTypes: true });
  const backups = await Promise.all(files.filter((file) => file.isFile() && file.name.endsWith('.sqlite')).map(async ({ name }) => {
    const stat = await fs.stat(path.join(directory, name)).catch(() => null);
    return stat && { name, sizeBytes: stat.size, modifiedAt: stat.mtime.toISOString() };
  }));
  return backups.filter((file): file is StoredSqliteBackup => file !== null && file.sizeBytes > 0)
    .sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt) || b.name.localeCompare(a.name));
}

async function sha256(filePath: string) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(filePath)) hash.update(chunk);
  return hash.digest('hex');
}

export async function createSqliteBackup(options: {
  databasePath: string;
  directory: string;
  version: string;
  blobStore: ServerBlobStore;
}) {
  const { databasePath, directory, version, blobStore } = options;
  const stamp = new Date().toISOString();
  const name = `planaday-sqlite-${stamp.slice(0, 19).replaceAll(':', '-')}-${randomUUID()}.sqlite`;
  const filePath = path.join(directory, name);
  const manifestPath = `${filePath}.manifest.json`;
  const partialFile = `${filePath}.partial`;
  const partialManifest = `${manifestPath}.partial`;
  const stagingDir = await fs.mkdtemp(path.join(os.tmpdir(), 'planaday-sqlite-'));
  const staged = path.join(stagingDir, 'snapshot.sqlite');

  try {
    // SQLite only opens files on local storage. The network share receives the completed snapshot as bytes.
    const source = new DatabaseSync(databasePath, { readOnly: true, timeout: 5000 });
    try {
      await backup(source, staged);
    } finally {
      source.close();
    }

    const snapshot = new DatabaseSync(staged);
    let identity: { serverId: string; syncEpoch: number };
    let stats: { recordCount: number; seq: number };
    try {
      // Keep recovery copies self-contained, including when they are opened read-only.
      snapshot.exec('PRAGMA journal_mode = DELETE');
      const check = snapshot.prepare('PRAGMA quick_check').all();
      if (check.length !== 1 || check[0].quick_check !== 'ok') throw new Error('SQLite snapshot failed its integrity check.');
      const meta = snapshot.prepare('SELECT value FROM sync_meta WHERE key = ?');
      identity = { serverId: String(meta.get('server_id')?.value ?? 'srv_unknown'), syncEpoch: Number(meta.get('sync_epoch')?.value) || 1 };
      stats = { recordCount: Number(snapshot.prepare('SELECT COUNT(*) AS n FROM records').get()?.n), seq: Number(meta.get('seq')?.value) || 0 };
    } finally {
      snapshot.close();
    }

    const { size: sizeBytes } = await fs.stat(staged);
    const sqliteSha256 = await sha256(staged);
    const blobs = blobStore.listBlobChecksums();
    const manifest = {
      formatVersion: 2, appVersion: version, ...identity, createdAt: stamp,
      sqliteFile: name, sqliteSizeBytes: sizeBytes, sqliteSha256, stats, blobCount: blobs.length, blobs,
    };
    await fs.mkdir(directory, { recursive: true });
    await pipeline(createReadStream(staged), createWriteStream(partialFile, { flags: 'wx', mode: 0o600, flush: true }));
    if (await sha256(partialFile) !== sqliteSha256) throw new Error('SQLite backup copy failed checksum verification.');
    await fs.writeFile(partialManifest, JSON.stringify(manifest, null, 2), { flag: 'wx', mode: 0o600, flush: true });
    await fs.rename(partialManifest, manifestPath);
    try {
      await fs.rename(partialFile, filePath);
    } catch (error) {
      await fs.rm(manifestPath, { force: true }).catch(() => undefined);
      throw error;
    }

    // Retain ten app-created snapshots independently of manually saved recovery copies.
    const managed = (await listSqliteBackups(directory).catch(() => [])).filter((file) => /^planaday-sqlite-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}(?:-[a-f\d-]{36})?\.sqlite$/.test(file.name));
    await Promise.allSettled(managed.slice(10).map(async (old) => {
      const oldPath = path.join(directory, old.name);
      await fs.rm(oldPath, { force: true });
      await fs.rm(`${oldPath}.manifest.json`, { force: true });
    }));
    return { filePath, sizeBytes, name, sqliteSha256, manifestPath, blobCount: blobs.length };
  } finally {
    await Promise.allSettled([
      fs.rm(partialFile, { force: true }),
      fs.rm(partialManifest, { force: true }),
      fs.rm(stagingDir, { recursive: true, force: true }),
    ]);
  }
}
