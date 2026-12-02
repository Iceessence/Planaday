// @vitest-environment node
// Prompt 1.5 independent review (Prompt 1.6 session): reproductions for defects found after 5.0.11.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildFixtureServer } from './helpers/serverFixture';

const sha256 = (buf: Buffer) => crypto.createHash('sha256').update(buf).digest('hex');

function note(id: string, workspaceId: string, overrides: Record<string, unknown> = {}) {
  const now = new Date().toISOString();
  return {
    id, workspaceId, type: 'note', title: `Note ${id}`, status: 'active', createdAt: now, updatedAt: now,
    deletedAt: null, tags: [], payload: { content: `Body ${id}` }, rev: 1, deviceId: 'client', ...overrides,
  };
}

describe('Prompt 1.5 independent review', () => {
  const cleanups: Array<() => Promise<void>> = [];
  afterEach(async () => { while (cleanups.length) await cleanups.pop()!(); });

  async function start(dataDir?: string) {
    const dir = dataDir ?? fs.mkdtempSync(path.join(os.tmpdir(), 'planaday-p15r-'));
    const srv = await buildFixtureServer({ dataDir: dir, requireAuth: true });
    await srv.app.listen({ host: '127.0.0.1', port: 0 });
    const addr = srv.app.server.address();
    const base = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
    let closed = false;
    const stop = async () => { if (closed) return; closed = true; srv.app.server.closeAllConnections(); await srv.app.close(); };
    cleanups.push(async () => { await stop(); if (!dataDir) fs.rmSync(dir, { recursive: true, force: true }); });
    return { ...srv, dir, base, stop };
  }

  async function people(base: string, setupCode: string | undefined) {
    const json = async (url: string, body: unknown, token?: string) => {
      const res = await fetch(`${base}${url}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify(body),
      });
      expect(res.status, url).toBe(200);
      return res.json() as Promise<any>;
    };
    const owner = await json('/api/auth/setup', { setupCode, ownerName: 'Owner', passphrase: 'OwnerStrongPassword99!', deviceId: 'dev_owner', deviceLabel: 'Owner PC' });
    const member = async (username: string, name: string) => {
      await json('/api/users/register', { username, displayName: name, passphrase: `${name}StrongPass99!` }, owner.token);
      return json('/api/users/signin', { username, passphrase: `${name}StrongPass99!`, deviceId: `dev_${username}`, deviceLabel: name });
    };
    return { owner, sarah: await member('sarah', 'Sarah'), bob: await member('bob', 'Bob') };
  }

  const push = (base: string, token: string, ops: unknown[]) => fetch(`${base}/api/sync/push`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ operations: ops }),
  });
  const upsert = (record: { id: string; [key: string]: unknown }, baseRev = 0) => ({ opId: `op_${record.id}_${crypto.randomUUID().slice(0, 8)}`, recordId: record.id, operation: 'upsert', baseRev, record });
  const pull = async (base: string, token: string, since = 0) => (await fetch(`${base}/api/sync/pull?since=${since}`, { headers: { Authorization: `Bearer ${token}` } })).json() as Promise<any>;
  const share = async (base: string, token: string, body: unknown) => {
    const res = await fetch(`${base}/api/shares`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
    expect(res.status).toBe(200);
    return (await res.json()).share as { shareId: string };
  };
  const upload = (base: string, token: string, bytes: Buffer, headers: Record<string, string> = {}) => fetch(`${base}/api/blobs/${sha256(bytes)}`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'image/png', 'x-blob-name': 'photo.png', ...headers },
    body: new Uint8Array(bytes),
  });

  it('R15-1: attachment access follows record bindings and uploads', async () => {
    const { base, setupCode } = await start();
    const { owner, sarah, bob } = await people(base, setupCode);
    const secret = Buffer.from(`sarah-private-scan-${crypto.randomUUID()}`);
    const hash = sha256(secret);
    expect((await upload(base, sarah.token, secret)).status).toBe(200);

    // A digest mentioned in Bob's own records is not a binding.
    const planted = note('rec_bob_plant', bob.user.privateWorkspaceId, { title: `see ${hash}`, payload: { attachments: [{ hash, name: 'x.png' }] } });
    expect((await push(base, bob.token, [upsert(planted)])).status).toBe(200);
    const bobRead = await fetch(`${base}/api/blobs/${hash}`, { headers: { Authorization: `Bearer ${bob.token}` } });
    expect(bobRead.status).toBe(403);

    // The owner of the account is not Sarah's workspace owner either.
    const ownerPlant = note('rec_owner_plant', 'ws_personal', { payload: { attachments: [{ hash }] } });
    expect((await push(base, owner.token, [upsert(ownerPlant)])).status).toBe(200);
    expect((await fetch(`${base}/api/blobs/${hash}`, { headers: { Authorization: `Bearer ${owner.token}` } })).status).toBe(403);

    // Legitimate access through a record Sarah shares keeps working.
    const sarahRec = note('rec_sarah_doc', sarah.user.privateWorkspaceId, { payload: { attachments: [{ hash }] } });
    expect((await push(base, sarah.token, [upsert(sarahRec)])).status).toBe(200);
    await share(base, sarah.token, { targetUserId: bob.user.userId, resourceType: 'record', resourceId: 'rec_sarah_doc', permission: 'read' });
    const shared = await fetch(`${base}/api/blobs/${hash}`, { headers: { Authorization: `Bearer ${bob.token}` } });
    expect(shared.status).toBe(200);
    expect(Buffer.from(await shared.arrayBuffer()).equals(secret)).toBe(true);

    // Uploading the full bytes proves possession and grants Bob his own access.
    const own = Buffer.from(`bob-own-${crypto.randomUUID()}`);
    expect((await upload(base, bob.token, own)).status).toBe(200);
    expect((await fetch(`${base}/api/blobs/${sha256(own)}`, { headers: { Authorization: `Bearer ${bob.token}` } })).status).toBe(200);
  });

  it('R15-2: verified uploads repair damaged stored bytes and restore missing metadata', async () => {
    const { base, dir, setupCode } = await start();
    const { owner } = await people(base, setupCode);
    const bytes = Buffer.from(`complete-attachment-${crypto.randomUUID()}`);
    const hash = sha256(bytes);
    const blobs = path.join(dir, 'blobs');
    // Simulate a crash during a non-atomic exclusive write: truncated bytes, no sidecar.
    fs.writeFileSync(path.join(blobs, `${hash}.bin`), bytes.subarray(0, 5));
    const res = await upload(base, owner.token, bytes);
    expect(res.status).toBe(200);
    const read = await fetch(`${base}/api/blobs/${hash}`, { headers: { Authorization: `Bearer ${owner.token}` } });
    expect(read.status).toBe(200);
    expect(Buffer.from(await read.arrayBuffer()).equals(bytes)).toBe(true);
    expect(read.headers.get('content-type')).toBe('image/png');

    // A complete .bin whose sidecar never got written recovers its metadata on an identical re-upload.
    const other = Buffer.from(`no-sidecar-${crypto.randomUUID()}`);
    fs.writeFileSync(path.join(blobs, `${sha256(other)}.bin`), other);
    expect((await upload(base, owner.token, other)).status).toBe(200);
    const meta = JSON.parse(fs.readFileSync(path.join(blobs, `${sha256(other)}.json`), 'utf8'));
    expect(meta.mimeType).toBe('image/png');
    expect(meta.name).toBe('photo.png');

    // A valid existing sidecar is never rewritten by a re-upload with different metadata.
    expect((await upload(base, owner.token, other, { 'Content-Type': 'image/jpeg', 'x-blob-name': 'renamed.jpg' })).status).toBe(200);
    expect(JSON.parse(fs.readFileSync(path.join(blobs, `${sha256(other)}.json`), 'utf8')).name).toBe('photo.png');
  });

  it('R15-3: stale temporary upload files from a crash are cleaned up on start; fresh ones are left alone', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'planaday-p15r-tmp-'));
    cleanups.push(async () => fs.rmSync(dir, { recursive: true, force: true }));
    const first = await start(dir);
    await first.stop();
    const blobs = path.join(dir, 'blobs');
    const stale = path.join(blobs, `.${'a'.repeat(64)}.0011223344556677.bin.tmp`);
    const fresh = path.join(blobs, `.${'b'.repeat(64)}.8899aabbccddeeff.bin.tmp`);
    const valid = path.join(blobs, `${'c'.repeat(64)}.bin`);
    fs.writeFileSync(stale, 'partial');
    fs.writeFileSync(fresh, 'in-flight');
    fs.writeFileSync(valid, 'kept');
    const old = new Date(Date.now() - 2 * 60 * 60 * 1000);
    fs.utimesSync(stale, old, old);
    fs.utimesSync(valid, old, old);
    await start(dir);
    expect(fs.existsSync(stale)).toBe(false);
    expect(fs.existsSync(fresh)).toBe(true);
    expect(fs.existsSync(valid)).toBe(true);
  });

  it('R15-4: a shared editor cannot change a record that is in the owner\'s Trash', async () => {
    const { base, setupCode } = await start();
    const { owner, sarah } = await people(base, setupCode);
    const rec = note('rec_trash_target', 'ws_personal');
    expect((await push(base, owner.token, [upsert(rec)])).status).toBe(200);
    await share(base, owner.token, { targetUserId: sarah.user.userId, resourceType: 'record', resourceId: rec.id, permission: 'edit' });
    const deletedAt = new Date().toISOString();
    expect((await push(base, owner.token, [upsert({ ...rec, rev: 2, deletedAt }, 1)])).status).toBe(200);
    const edit = await push(base, sarah.token, [upsert({ ...rec, rev: 3, deletedAt, title: 'Edited while trashed' }, 2)]);
    expect(edit.status).toBe(403);
    expect((await edit.json()).code).toBe('DELETE_FORBIDDEN');
  });

  it('R15-5: revoking one share keeps records still reachable through another share', async () => {
    const { base, setupCode } = await start();
    const { owner, sarah } = await people(base, setupCode);
    const kept = note('rec_overlap', 'ws_personal');
    const other = note('rec_only_record_share', 'ws_lab_overlap');
    expect((await push(base, owner.token, [upsert(kept), upsert(other)])).status).toBe(200);
    await share(base, owner.token, { targetUserId: sarah.user.userId, resourceType: 'workspace', resourceId: 'ws_personal', permission: 'read' });
    const recordShare = await share(base, owner.token, { targetUserId: sarah.user.userId, resourceType: 'record', resourceId: kept.id, permission: 'edit' });
    const otherShare = await share(base, owner.token, { targetUserId: sarah.user.userId, resourceType: 'record', resourceId: other.id, permission: 'read' });
    const before = await pull(base, sarah.token, 0);
    expect(before.records.map((r: any) => r.id)).toEqual(expect.arrayContaining([kept.id, other.id]));

    const revoke = await fetch(`${base}/api/shares/${recordShare.shareId}`, { method: 'DELETE', headers: { Authorization: `Bearer ${owner.token}` } });
    expect(revoke.status).toBe(200);
    const after = await pull(base, sarah.token, before.seq);
    expect(after.revokedRecordIds).not.toContain(kept.id);
    const full = await pull(base, sarah.token, 0);
    expect(full.records.find((r: any) => r.id === kept.id)?.sharePermission).toBe('read');

    // A share that was the only path still revokes.
    await fetch(`${base}/api/shares/${otherShare.shareId}`, { method: 'DELETE', headers: { Authorization: `Bearer ${owner.token}` } });
    const last = await pull(base, sarah.token, after.seq);
    expect(last.revokedRecordIds).toContain(other.id);
  });

  it('R15-7: upgrade binds existing shared attachments once', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'planaday-p15r-mig-'));
    cleanups.push(async () => fs.rmSync(dir, { recursive: true, force: true }));
    const first = await start(dir);
    const { owner, sarah, bob } = await people(first.base, first.setupCode);
    await share(first.base, owner.token, { targetUserId: sarah.user.userId, resourceType: 'workspace', resourceId: 'ws_personal', permission: 'edit' });
    await share(first.base, owner.token, { targetUserId: bob.user.userId, resourceType: 'workspace', resourceId: 'ws_personal', permission: 'read' });
    const photo = Buffer.from(`family-photo-${crypto.randomUUID()}`);
    const hash = sha256(photo);
    expect((await upload(first.base, sarah.token, photo)).status).toBe(200);
    expect((await push(first.base, sarah.token, [upsert(note('rec_family', 'ws_personal', { payload: { attachments: [{ hash }] } }))])).status).toBe(200);
    expect((await push(first.base, bob.token, [upsert(note('rec_bob_mig_plant', bob.user.privateWorkspaceId, { title: hash }))])).status).toBe(200);
    // Simulate a 5.0.11 database: no bindings and no migration marker.
    first.syncDb.getRawDb().exec("DELETE FROM blob_record_refs; DELETE FROM server_migrations WHERE name = 'p16_blob_record_refs_v1';");
    await first.stop();

    const second = await start(dir);
    const migrations = second.authStore.listServerMigrations();
    expect(migrations.find(m => m.name === 'p16_blob_record_refs_v1')?.detail).toBe('bound=1');
    for (const token of [owner.token, bob.token, sarah.token]) {
      expect((await fetch(`${second.base}/api/blobs/${hash}`, { headers: { Authorization: `Bearer ${token}` } })).status).toBe(200);
    }
    expect(second.authStore.isBlobBoundToRecord(hash, 'rec_bob_mig_plant')).toBe(false);
    await second.stop();
    // The migration runs once.
    const third = await start(dir);
    expect(third.authStore.listServerMigrations().filter(m => m.name === 'p16_blob_record_refs_v1')).toHaveLength(1);
  });

  it('R15-6: a record moved into a shared workspace is owned by that workspace, like a record created there', async () => {
    const { base, setupCode } = await start();
    const { owner, sarah } = await people(base, setupCode);
    await share(base, owner.token, { targetUserId: sarah.user.userId, resourceType: 'workspace', resourceId: 'ws_personal', permission: 'edit' });
    const rec = note('rec_moved_in', sarah.user.privateWorkspaceId);
    expect((await push(base, sarah.token, [upsert(rec)])).status).toBe(200);
    expect((await push(base, sarah.token, [upsert({ ...rec, rev: 2, workspaceId: 'ws_personal' }, 1)])).status).toBe(200);
    const ownerView = await pull(base, owner.token, 0);
    expect(ownerView.records.map((r: any) => r.id)).toContain(rec.id);
    const sarahView = await pull(base, sarah.token, 0);
    expect(sarahView.records.find((r: any) => r.id === rec.id)?.sharePermission).toBe('edit');
  });
});
