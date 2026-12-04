// Prompt 1.12 (section 23, S24.08): combined server backup, verification, staged restore into an isolated replacement
// data directory, and failure injection. Only temporary directories are used; nothing touches a real server.
import { createHash } from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  accessDenied,
  auditServerStorage,
  createCombinedServerBackup,
  isAccessError,
  listCombinedBackups,
  restoreCombinedServerBackup,
  verifyCombinedServerBackup,
} from '../server/disasterRecovery';
import { prepareServerStorage } from '../server/runtimeStorage';
import { buildFixtureServer } from './helpers/serverFixture';

const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const now = () => new Date().toISOString();

interface Live { dir: string; app: Awaited<ReturnType<typeof buildFixtureServer>>['app']; token: string; headers: Record<string, string>; serverId: string }

async function startOwnerServer(dir: string): Promise<Live> {
  const { app, setupCode, syncDb } = await buildFixtureServer({ dataDir: dir, requireAuth: true });
  const setup = await app.inject({ method: 'POST', url: '/api/auth/setup', payload: { setupCode, passphrase: 'fixture owner passphrase 112', deviceId: 'dr-phone' } });
  expect(setup.statusCode).toBe(200);
  const { token } = setup.json() as { token: string };
  return { dir, app, token, headers: { Authorization: `Bearer ${token}` }, serverId: syncDb.getServerIdentity().serverId };
}

function note(id: string, extra: Record<string, unknown> = {}) {
  const at = now();
  return { id, workspaceId: 'ws_personal', type: 'note', title: `Note ${id}`, status: 'active', rev: 1, deviceId: 'dr-phone', createdAt: at, updatedAt: at, payload: {}, ...extra };
}

async function push(live: Live, ops: Array<{ opId: string; record: ReturnType<typeof note> }>) {
  const res = await live.app.inject({ method: 'POST', url: '/api/sync/push', headers: live.headers, payload: {
    deviceId: 'dr-phone', operations: ops.map(({ opId, record }) => ({ opId, recordId: record.id, operation: 'upsert', baseRev: 0, record })) } });
  expect(res.statusCode).toBe(200);
  return res.json() as { acceptedOpIds: string[]; conflicts: unknown[] };
}

async function upload(live: Live, bytes: Buffer, name: string) {
  const hash = sha256(bytes);
  const res = await live.app.inject({ method: 'PUT', url: `/api/blobs/${hash}`, headers: { ...live.headers, 'content-type': 'image/png', 'x-blob-name': name }, payload: bytes });
  expect(res.statusCode).toBe(200);
  return hash;
}

describe('Prompt 1.12 combined server disaster recovery', () => {
  let root: string;
  let live: Live;
  let photo: string;
  let doc: string;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'planaday-dr-112-'));
    live = await startOwnerServer(path.join(root, 'production'));
    photo = await upload(live, Buffer.from('photo bytes for disaster recovery'), 'photo.png');
    doc = await upload(live, Buffer.from('scan bytes for disaster recovery'), 'scan.png');
    await push(live, [
      { opId: 'op_note_a', record: note('note_a', { payload: { attachmentHash: photo } }) },
      { opId: 'op_note_b', record: note('note_b', { payload: { cover: `blob:${doc}` } }) },
    ]);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await live.app.close().catch(() => undefined);
    await fs.rm(root, { recursive: true, force: true });
  });

  it('backs up the database and every attachment together, verifies the set and restores a working replacement server', async () => {
    const created = await live.app.inject({ method: 'POST', url: '/api/storage/backup/combined', headers: live.headers });
    expect(created.statusCode).toBe(200);
    const summary = created.json() as { name: string; complete: boolean; attachments: number; serverId: string; records: number };
    expect(summary).toMatchObject({ complete: true, attachments: 2, serverId: live.serverId, records: 2 });
    const verified = await live.app.inject({ method: 'POST', url: '/api/storage/backup/verify', headers: live.headers, payload: { name: summary.name } });
    expect(verified.json()).toMatchObject({ ok: true, problems: [] });
    const setDir = path.join(live.dir, 'blobs', 'db-backups', 'combined', summary.name);
    const manifest = JSON.parse(await fs.readFile(path.join(setDir, 'manifest.json'), 'utf8'));
    expect(manifest.references).toMatchObject({ referenced: 2, missing: [], corruptedInSource: [] });
    expect(JSON.stringify(manifest)).not.toMatch(/fixture owner passphrase|Bearer/);
    expect(manifest.secrets.included).toBe(false);

    // A change made after the backup is lost with the volume and must be replayed by the client afterwards.
    await push(live, [{ opId: 'op_after_backup', record: note('note_after') }]);
    await live.app.close();

    const replacement = path.join(root, 'replacement');
    const restored = await restoreCombinedServerBackup({ setDir, targetDataDir: replacement });
    expect(restored).toMatchObject({ serverId: live.serverId, identityChanged: false, attachments: { restored: 2, alreadyPresent: 0, quarantined: 0 } });
    expect(fsSync.existsSync(path.join(replacement, '.planaday-restore.json'))).toBe(false);

    const { app } = await buildFixtureServer({ dataDir: replacement, requireAuth: true, requireExistingDatabase: true });
    try {
      // The owner's existing device sign-in keeps working, so clients reconnect without re-pairing.
      const health = await app.inject({ url: '/api/health' });
      expect(health.json()).toMatchObject({ serverId: live.serverId });
      const pull = await app.inject({ url: '/api/sync/pull?since=0', headers: live.headers });
      expect(pull.statusCode).toBe(200);
      const ids = (pull.json() as { records: Array<{ id: string }> }).records.map(r => r.id).sort();
      expect(ids).toEqual(['note_a', 'note_b']);
      for (const [hash, text] of [[photo, 'photo bytes for disaster recovery'], [doc, 'scan bytes for disaster recovery']] as const) {
        const blob = await app.inject({ url: `/api/blobs/${hash}`, headers: live.headers });
        expect(blob.statusCode).toBe(200);
        expect(sha256(blob.rawPayload)).toBe(hash);
        expect(blob.rawPayload.toString()).toBe(text);
      }
      // Pending outbox replay: an already applied operation is not applied twice; the lost one is applied once.
      const replay = await app.inject({ method: 'POST', url: '/api/sync/push', headers: live.headers, payload: { deviceId: 'dr-phone', operations: [
        { opId: 'op_note_a', recordId: 'note_a', operation: 'upsert', baseRev: 0, record: note('note_a', { title: 'Replayed copy' }) },
        { opId: 'op_after_backup', recordId: 'note_after', operation: 'upsert', baseRev: 0, record: note('note_after') },
      ] } });
      expect(replay.json()).toMatchObject({ acceptedOpIds: ['op_note_a', 'op_after_backup'], conflicts: [] });
      const after = (await app.inject({ url: '/api/sync/pull?since=0', headers: live.headers })).json() as { records: Array<{ id: string; title: string }> };
      expect(after.records.map(r => r.id).sort()).toEqual(['note_a', 'note_after', 'note_b']);
      expect(after.records.find(r => r.id === 'note_a')?.title).toBe('Note note_a');
    } finally {
      await app.close();
    }
  });

  it('can give an isolated test copy its own identity so existing clients never treat it as their server', async () => {
    const { path: setDir } = await createCombinedServerBackup({ dataDir: live.dir, version: 'test' });
    const restored = await restoreCombinedServerBackup({ setDir, targetDataDir: path.join(root, 'test-copy'), newIdentity: true });
    expect(restored.serverId).not.toBe(live.serverId);
    expect(restored.identityChanged).toBe(true);
    const original = await verifyCombinedServerBackup(setDir);
    expect(restored.syncEpoch).toBe((original.manifest?.syncEpoch ?? 0) + 1);
  });

  it('records missing and damaged attachments instead of hiding them, and still preserves everything else', async () => {
    await fs.rm(path.join(live.dir, 'blobs', `${doc}.bin`));
    await fs.writeFile(path.join(live.dir, 'blobs', `${photo}.bin`), 'bit rot');
    const audit = await auditServerStorage(live.dir);
    expect(audit).toMatchObject({ missing: [doc], corrupted: [photo] });
    const { manifest, path: setDir } = await createCombinedServerBackup({ dataDir: live.dir, version: 'test' });
    expect(manifest.complete).toBe(false);
    expect(manifest.references.missing).toEqual([doc]);
    expect(manifest.references.corruptedInSource).toEqual([photo]);
    expect(manifest.blobs).toHaveLength(0);
    const verification = await verifyCombinedServerBackup(setDir);
    expect(verification.ok).toBe(true);
    expect(verification.warnings.join(' ')).toMatch(/already missing|damaged/);
  });

  it('keeps the previous valid backup when publication fails, and retries cleanly', async () => {
    const first = await createCombinedServerBackup({ dataDir: live.dir, version: 'test' });
    await expect(createCombinedServerBackup({ dataDir: live.dir, version: 'test', beforePublish: async () => { throw new Error('share went away (simulated)'); } }))
      .rejects.toThrow(/simulated/);
    const directory = path.dirname(first.path);
    expect((await listCombinedBackups(directory)).map(set => set.name)).toEqual([first.name]);
    expect((await fs.readdir(directory)).filter(name => name.startsWith('.staging'))).toEqual([]);
    const retry = await createCombinedServerBackup({ dataDir: live.dir, version: 'test' });
    expect((await listCombinedBackups(directory)).map(set => set.name)).toEqual([retry.name, first.name]);
  });

  it('refuses a full copy that does not fit and leaves the previous backup in place', async () => {
    const first = await createCombinedServerBackup({ dataDir: live.dir, version: 'test' });
    vi.spyOn(fs, 'statfs').mockResolvedValue({ bavail: 1, bsize: 512 } as never);
    await expect(createCombinedServerBackup({ dataDir: live.dir, version: 'test', linkAttachments: false })).rejects.toMatchObject({ code: 'INSUFFICIENT_STORAGE' });
    expect((await listCombinedBackups(path.dirname(first.path))).map(set => set.name)).toEqual([first.name]);
  });

  it('backs up consistently while the live server keeps writing', async () => {
    const writes = Promise.all(Array.from({ length: 20 }, (_, i) => push(live, [{ opId: `op_busy_${i}`, record: note(`busy_${i}`) }])));
    const [a, b] = await Promise.all([
      live.app.inject({ method: 'POST', url: '/api/storage/backup/combined', headers: live.headers }),
      live.app.inject({ method: 'POST', url: '/api/storage/backup/combined', headers: live.headers }),
    ]);
    await writes;
    expect(a.statusCode).toBe(200);
    expect(b.statusCode).toBe(200);
    // Concurrent requests share one run.
    expect(a.json().name).toBe(b.json().name);
    const setDir = path.join(live.dir, 'blobs', 'db-backups', 'combined', a.json().name);
    expect((await verifyCombinedServerBackup(setDir)).ok).toBe(true);
  });

  it('refuses corrupted backups, invalid hashes and a target that already holds a database', async () => {
    const { path: setDir, manifest } = await createCombinedServerBackup({ dataDir: live.dir, version: 'test', linkAttachments: false });
    const damagedDb = path.join(root, 'damaged-db');
    await fs.cp(setDir, damagedDb, { recursive: true });
    const handle = await fs.open(path.join(damagedDb, 'dayplana.sqlite'), 'r+');
    await handle.write(Buffer.from('corrupt'), 0, 7, 200);
    await handle.close();
    expect((await verifyCombinedServerBackup(damagedDb)).problems.join(' ')).toMatch(/checksum/);
    await expect(restoreCombinedServerBackup({ setDir: damagedDb, targetDataDir: path.join(root, 't1') })).rejects.toMatchObject({ code: 'BACKUP_INVALID' });
    expect(fsSync.existsSync(path.join(root, 't1', 'dayplana.sqlite'))).toBe(false);

    const damagedBlob = path.join(root, 'damaged-blob');
    await fs.cp(setDir, damagedBlob, { recursive: true });
    await fs.writeFile(path.join(damagedBlob, 'blobs', `${manifest.blobs[0].hash}.bin`), 'tampered');
    expect((await verifyCombinedServerBackup(damagedBlob)).problems.join(' ')).toMatch(/does not match its checksum/);

    const badManifest = path.join(root, 'bad-manifest');
    await fs.cp(setDir, badManifest, { recursive: true });
    await fs.writeFile(path.join(badManifest, 'manifest.json'), JSON.stringify({ ...manifest, serverId: 'srv_forged' }));
    expect((await verifyCombinedServerBackup(badManifest)).problems.join(' ')).toMatch(/identity/);

    await expect(restoreCombinedServerBackup({ setDir, targetDataDir: live.dir })).rejects.toMatchObject({ code: 'TARGET_NOT_EMPTY' });
  });

  it('never starts a half-restored server and completes the restore when it is run again', async () => {
    const { path: setDir } = await createCombinedServerBackup({ dataDir: live.dir, version: 'test' });
    const target = path.join(root, 'interrupted');
    await expect(restoreCombinedServerBackup({ setDir, targetDataDir: target, afterPhase: async phase => { if (phase === 'database') throw new Error('power loss (simulated)'); } }))
      .rejects.toThrow(/simulated/);
    expect(fsSync.existsSync(path.join(target, 'dayplana.sqlite'))).toBe(false);
    expect(fsSync.existsSync(path.join(target, '.planaday-restore.json'))).toBe(true);
    expect(() => prepareServerStorage(target, false)).toThrow(/did not finish/);

    const second = await restoreCombinedServerBackup({ setDir, targetDataDir: target });
    expect(second.attachments).toMatchObject({ alreadyPresent: 2, restored: 0 });
    expect(second.resumed).toBe(true);
    expect(() => prepareServerStorage(target, false)).not.toThrow();
  });

  // Prompt 1.12 CI failure: the recovery tool ran as a user that could not read the backup or write the target. The
  // refusal looked like a missing manifest. A permission problem is now named as one, with what to do.
  it('names permission refusals as such and tells the owner which user to run as', () => {
    const denied = Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' });
    const readOnly = Object.assign(new Error('EROFS: read-only file system'), { code: 'EROFS' });
    expect(isAccessError(denied)).toBe(true);
    expect(isAccessError(Object.assign(new Error('gone'), { code: 'ENOENT' }))).toBe(false);
    expect(accessDenied('The backup', denied)).toMatchObject({ code: 'PERMISSION_DENIED', message: expect.stringMatching(/--user 3000:3000/) });
    expect(accessDenied('The restore target', readOnly)).toMatchObject({ code: 'READ_ONLY_TARGET' });
  });

  it('stops on a permission refusal part-way, keeps the server from starting, and finishes when rerun with access', async () => {
    const { path: setDir } = await createCombinedServerBackup({ dataDir: live.dir, version: 'test' });
    const target = path.join(root, 'permission');
    const refusal = Object.assign(new Error('EACCES: permission denied, open blobs'), { code: 'EACCES' });
    await expect(restoreCombinedServerBackup({ setDir, targetDataDir: target, afterPhase: async phase => { if (phase === 'attachments') throw refusal; } }))
      .rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    expect(fsSync.existsSync(path.join(target, 'dayplana.sqlite'))).toBe(false);
    expect(() => prepareServerStorage(target, false)).toThrow(/did not finish/);
    const rerun = await restoreCombinedServerBackup({ setDir, targetDataDir: target });
    expect(rerun).toMatchObject({ resumed: true, identityChanged: false });
    expect(() => prepareServerStorage(target, false)).not.toThrow();
  });

  it('restores without writing to the backup copy, so the copy may sit on a read-only mount', async () => {
    const { path: setDir } = await createCombinedServerBackup({ dataDir: live.dir, version: 'test' });
    const before = new Map<string, string>();
    for (const entry of await fs.readdir(setDir, { recursive: true, withFileTypes: true })) {
      if (entry.isFile()) before.set(path.join(entry.parentPath, entry.name), sha256(await fs.readFile(path.join(entry.parentPath, entry.name))));
    }
    const result = await restoreCombinedServerBackup({ setDir, targetDataDir: path.join(root, 'from-read-only') });
    expect(result.resumed).toBe(false);
    const after = new Map<string, string>();
    for (const entry of await fs.readdir(setDir, { recursive: true, withFileTypes: true })) {
      if (entry.isFile()) after.set(path.join(entry.parentPath, entry.name), sha256(await fs.readFile(path.join(entry.parentPath, entry.name))));
    }
    expect(after).toEqual(before);
  });

  it('repairs a damaged attachment on a surviving attachment volume without deleting it', async () => {
    const { path: setDir } = await createCombinedServerBackup({ dataDir: live.dir, version: 'test', linkAttachments: false });
    await live.app.close();
    // The database volume was lost; the attachment share survived with one damaged file.
    const target = path.join(root, 'db-lost');
    await fs.mkdir(path.join(target, 'blobs'), { recursive: true });
    await fs.cp(path.join(live.dir, 'blobs'), path.join(target, 'blobs'), { recursive: true });
    await fs.writeFile(path.join(target, 'blobs', `${photo}.bin`), 'damaged on share');
    const result = await restoreCombinedServerBackup({ setDir, targetDataDir: target });
    expect(result.attachments).toMatchObject({ alreadyPresent: 1, quarantined: 1, restored: 1 });
    expect(sha256(await fs.readFile(path.join(target, 'blobs', `${photo}.bin`)))).toBe(photo);
    expect((await fs.readdir(path.join(target, 'blobs', 'quarantine'))).length).toBe(1);
  });

  it('allows only the owner to create, list or verify server backups', async () => {
    await live.app.inject({ method: 'POST', url: '/api/auth/pairing-codes', headers: live.headers }).catch(() => undefined);
    for (const [method, url] of [['GET', '/api/storage/backup/combined'], ['POST', '/api/storage/backup/combined'], ['POST', '/api/storage/backup/verify'], ['GET', '/api/storage/audit']] as const) {
      const anonymous = await live.app.inject({ method, url });
      expect(anonymous.statusCode).toBe(401);
    }
  });
});
